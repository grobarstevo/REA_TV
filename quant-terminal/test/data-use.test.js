// Less data on every link: answers of 1 KB or more go compressed to browsers that take it, the app's
// own files are sent again only when they changed, and the cloud copy tells the page to slow live
// charts when it's near Google Cloud's free data allowance for the month.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { tidy, deadPort } from "./helpers.js";

process.env.QT_OFFLINE = "1";
process.env.QT_PEER_ALLOW_LOCAL = "1";
const DATA = (process.env.QT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qt-data-use-")));
process.env.QT_NETDEV_FILE = path.join(DATA, "netdev");
process.env.QT_UPTIME_FILE = path.join(DATA, "uptime");
process.env.QT_DATA_BUDGET_MB = "1";

const meter = await import("../lib/datameter.js");
const { start } = await import("../server.js");
let server, port;
const pcOff = await deadPort();
before(async () => {
  const s = await start(0);
  server = s.server;
  port = s.port;
});
after(() => {
  server.close();
  server.closeAllConnections?.();
  pcOff.close();
  tidy(DATA);
});

// A plain request, with only the headers given, and the bytes as they came.
const raw = (pathname, headers = {}) =>
  new Promise((ok, fail) => {
    http
      .get({ host: "127.0.0.1", port, path: pathname, headers }, (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      })
      .on("error", fail);
  });

test("a chart's history goes compressed to a browser that takes it, and plain to one that doesn't", async () => {
  const p = "/api/candles?symbol=BINANCE%3ABTCUSDT&tf=1D&limit=500";
  const zipped = await raw(p, { "Accept-Encoding": "gzip, deflate, br" });
  assert.equal(zipped.status, 200);
  assert.equal(zipped.headers["content-encoding"], "gzip");
  assert.equal(zipped.headers.vary, "Accept-Encoding");
  const plain = await raw(p);
  assert.equal(plain.headers["content-encoding"], undefined);
  const a = JSON.parse(zlib.gunzipSync(zipped.body));
  assert.deepEqual(a, JSON.parse(plain.body), "the same answer");
  assert.ok(a.candles.length > 100);
  assert.ok(zipped.body.length * 3 < plain.body.length, `${zipped.body.length} vs ${plain.body.length} bytes`);
});

test("small answers aren't worth compressing", async () => {
  const r = await raw("/api/state/stamp", { "Accept-Encoding": "gzip" });
  assert.equal(r.headers["content-encoding"], undefined);
  assert.ok(JSON.parse(r.body));
});

test("the app's own files are sent again only when they changed", async () => {
  const first = await raw("/js/app.js", { "Accept-Encoding": "gzip" });
  assert.equal(first.status, 200);
  assert.equal(first.headers["content-encoding"], "gzip");
  const tag = first.headers.etag;
  assert.match(tag, /^W\/"/);
  const code = zlib.gunzipSync(first.body).toString();
  assert.equal(code, fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public", "js", "app.js"), "utf8"));
  const again = await raw("/js/app.js", { "Accept-Encoding": "gzip", "If-None-Match": tag });
  assert.equal(again.status, 304);
  assert.equal(again.body.length, 0, "nothing sent the second time");
  const other = await raw("/js/app.js", { "If-None-Match": 'W/"old"' });
  assert.equal(other.status, 200, "an older copy gets the file");
  assert.equal(other.headers["content-encoding"], undefined);
  const page = await raw("/login.html", { "Accept-Encoding": "gzip" });
  assert.ok(page.headers["content-security-policy"], "the page keeps its script rule");
});

test("on the cloud copy near the free data allowance, the page is told to slow live charts", async () => {
  assert.equal((await (await fetch(`http://127.0.0.1:${port}/api/bridge`)).json()).saver, undefined, "not the cloud copy");
  const f = path.join(DATA, "peer.json");
  fs.writeFileSync(f, JSON.stringify({ role: "standby", peer: `http://127.0.0.1:${pcOff.port}`, token: "d".repeat(48) }));
  fs.utimesSync(f, new Date(), new Date(Date.now() + 5e6));
  fs.writeFileSync(process.env.QT_UPTIME_FILE, "1.0 1.0\n"); // started a moment ago
  fs.writeFileSync(process.env.QT_NETDEV_FILE, "h\nh\n  ens4: 1 1 0 0 0 0 0 0 500000 5 0 0 0 0 0 0\n");
  meter.look();
  let b = await (await fetch(`http://127.0.0.1:${port}/api/bridge`)).json();
  assert.equal(b.standby, true);
  assert.equal(b.saver, undefined, "half the allowance: full speed");
  fs.writeFileSync(process.env.QT_NETDEV_FILE, "h\nh\n  ens4: 1 1 0 0 0 0 0 0 1200000 5 0 0 0 0 0 0\n");
  meter.look();
  b = await (await fetch(`http://127.0.0.1:${port}/api/bridge`)).json();
  assert.equal(b.saver, 1);
  const h = await (await fetch(`http://127.0.0.1:${port}/api/health`)).json();
  assert.equal(h.peer.dataSent.used, 1200000, "Settings and cloud.js status can show it");
  // the people you let in slow down too: their pages use the same allowance
  const people = await import("../lib/people.js");
  people.setOwner({ name: "Me", password: "owner-pass-1" });
  const sam = people.addPerson({ name: "Sam", password: "sam-pass-12" });
  const asSam = { headers: { Cookie: `qt_session=${people.startSession(sam.id)}` } };
  b = await (await fetch(`http://127.0.0.1:${port}/api/bridge`, asSam)).json();
  assert.equal(b.guest, true);
  assert.equal(b.saver, 1);
  // and near the very end of it, everything every 5 minutes
  fs.writeFileSync(process.env.QT_NETDEV_FILE, "h\nh\n  ens4: 1 1 0 0 0 0 0 0 172000000 5 0 0 0 0 0 0\n");
  meter.look();
  assert.equal((await (await fetch(`http://127.0.0.1:${port}/api/bridge`, asSam)).json()).saver, 3);
});
