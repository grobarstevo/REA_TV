// The phone keeps the app's files between visits, and a new version still loads by itself (lib/assets.js).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { tidy } from "./helpers.js";
import { assets, modulesOf } from "../lib/assets.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qt-assets-"));
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "qt-assets-data-"));
process.env.QT_DATA_DIR = DATA;
process.env.QT_OFFLINE = "1";
process.env.QT_NO_OPEN = "1";
const { start } = await import("../server.js");
let server, base;
before(async () => {
  const s = await start(0);
  server = s.server;
  base = `http://127.0.0.1:${s.port}`;
});
after(() => {
  server.closeAllConnections?.();
  server.close();
  tidy(dir);
  tidy(DATA);
});

const HTML = '<head><link rel="stylesheet" href="/css/a.css" /><link href="https://x.example/css/b.css" /></head><script src="/js/app.js"></script><img src="/icons/i.png">';
const put = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};
const st = (rel) => fs.statSync(path.join(dir, rel));
const addr = (html, rel) => html.match(new RegExp(`"(/v/[0-9a-f]{16}/${rel.replace(".", "\\.")})"`))[1];

test("a change to any file gives every file a new address; no change, the same one", () => {
  put("css/a.css", "a{}");
  put("js/app.js", 'import { x } from "./b.js";\nimport {\n  y,\n} from "../lib/c.js";\n');
  put("js/b.js", "export const x = 1;");
  put("lib/c.js", 'export { x as y } from "../js/b.js";');
  const a = assets(dir);
  const one = a.page(HTML);
  assert.equal(a.page(HTML), one);
  assert.match(one, /"https:\/\/x\.example\/css\/b\.css"/, "somewhere else's file is left alone");
  assert.match(one, /src="\/icons\/i\.png"/);
  assert.equal([...one.matchAll(/rel="modulepreload"/g)].length, 3, "every module is asked for at once");
  const old = addr(one, "js/app.js");
  assert.equal(a.find(old).keep(st("js/app.js")), true);

  put("lib/c.js", 'export { x as y } from "../js/b.js"; // new version');
  // a page opened just before the update, asking after it: today's file, but not kept under the old address
  assert.equal(a.find(old.replace("js/app.js", "lib/c.js")).keep(st("lib/c.js")), false);
  const two = a.page(HTML);
  assert.notEqual(addr(two, "js/app.js"), old);
  assert.equal(a.find(old).keep(st("js/app.js")), false);
  assert.equal(a.find(addr(two, "js/app.js")).keep(st("js/app.js")), true);
});

test("only the app's own files have such an address", () => {
  const a = assets(dir);
  for (const p of ["/v/0123456789abcdef/index.html", "/v/0123456789abcdef/js/../../server.js", "/v/0123456789abcdef/custom/x.js", "/v/xyz/js/app.js", "/js/app.js"]) assert.equal(a.find(p), null, p);
});

test("the page names every module it starts with, and each is there to keep for good", async () => {
  const r = await fetch(`${base}/`);
  assert.equal(r.headers.get("cache-control"), "no-cache", "the page itself is asked for every time");
  const tag = r.headers.get("etag");
  const html = await r.text();
  const list = [...html.matchAll(/"(\/v\/[^"]+)"/g)].map((m) => m[1]);
  const mine = modulesOf("js/app.js", (rel) => fs.readFileSync(new URL(`../public/${rel}`, import.meta.url), "utf8"));
  assert.ok(mine.length > 25);
  for (const m of mine) assert.ok(list.some((u) => u.endsWith(`/${m}`)), m);
  assert.ok(!/(src|href)="\/?(js|css|lib|vendor)\//.test(html), "none at its plain address");
  await Promise.all(
    [...new Set(list)].map(async (u) => {
      const f = await fetch(base + u);
      await f.arrayBuffer();
      assert.equal(f.status, 200, u);
      assert.match(f.headers.get("cache-control"), /immutable/, u);
    }),
  );
  assert.equal((await fetch(`${base}/`, { headers: { "if-none-match": tag } })).status, 304, "and it's only sent again when it changed");
});

test("a file asked for under an old version's address, or its plain one, still comes, not to keep", async () => {
  for (const u of ["/v/0123456789abcdef/js/app.js", "/js/app.js", "/vendor/lightweight-charts.standalone.production.js"]) {
    const r = await fetch(base + u);
    await r.arrayBuffer();
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("cache-control"), "no-cache", u);
  }
});
