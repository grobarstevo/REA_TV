// Indicators shared between two people with their own Quant Terminal: three real servers, my PC, my
// cloud copy (which keeps the box) and my friend's PC. Nothing goes across until Share is pressed,
// nothing is added until Add is, the code works once, and neither side sees anything else.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { portPair, freePort, tidy } from "./helpers.js";

process.env.QT_PEER_ALLOW_LOCAL = "1";
process.env.QT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qt-shared-unit-"));
const S = await import("../lib/shared.js");
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, what, ms = 20000) => {
  for (const end = Date.now() + ms; ; await wait(150)) {
    const v = await Promise.resolve().then(fn).catch(() => null);
    if (v) return v;
    if (Date.now() > end) throw new Error(`Never happened: ${what}`);
  }
};
const orb = (name, extra = "") => `// ${name}: marks the opening range.\n// Settings are mine.\nexport default { name: '${name}', overlay: true, inputs: [{ key: 'n', label: 'Bars', type: 'int', default: 5 }], outputs: [{ key: 'mid', label: 'Mid', kind: 'line', color: '#ff9800' }],\n  calc(bars) { ${extra} return { mid: bars.map((b) => (b.high + b.low) / 2) }; } };\n`;

// ---------- three computers ----------
const token = "s".repeat(48);
const [pc, cloud] = await portPair();
const sam = await freePort();
const url = (p) => `http://127.0.0.1:${p}`;
const dirs = [process.env.QT_DATA_DIR];
const procs = [];
const folder = (n) => (dirs.push(fs.mkdtempSync(path.join(os.tmpdir(), `qt-shared-${n}-`))), dirs.at(-1));
function computer(name, port, files = {}) {
  const data = folder(`${name}-data`),
    custom = folder(`${name}-custom`);
  fs.writeFileSync(path.join(custom, "package.json"), '{"type":"module"}');
  // one that comes with Quant Terminal, as everywhere
  fs.copyFileSync(path.join(root, "custom", "smas.js"), path.join(custom, "smas.js"));
  for (const [f, v] of Object.entries(files)) fs.writeFileSync(path.join(data, f), JSON.stringify(v));
  const env = { ...process.env, QT_DATA_DIR: data, QT_CUSTOM_DIR: custom, PORT: String(port), QT_OFFLINE: "1", QT_NO_OPEN: "1", QT_PEER_ALLOW_LOCAL: "1", QT_SHARED_MS: "3600000" };
  const p = spawn(process.execPath, [path.join(root, "server.js")], { env, stdio: "ignore" });
  procs.push(p);
  return { name, port, data, custom };
}
const me = computer("pc", pc, { "peer.json": { role: "primary", peer: url(cloud), token }, "people.json": {} });
const box = computer("cloud", cloud, { "peer.json": { role: "standby", peer: url(pc), token }, "remote.json": { hosts: ["qt-cloud.rig.ts.net"], public: true } });
const friend = computer("sam", sam);
after(async () => {
  for (const p of procs) p.kill();
  await wait(300);
  dirs.forEach(tidy);
});
// This computer's own browser and scripts show its key, once someone has to sign in there
const here = (c) => {
  try {
    return { "x-qt-local": JSON.parse(fs.readFileSync(path.join(c.data, "local-key.json"), "utf8")).key };
  } catch {
    return {};
  }
};
async function ask(c, method, p, body, headers = here(c)) {
  const r = await fetch(url(c.port) + p, { method, headers: { "x-qt": "1", ...(body ? { "Content-Type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined, redirect: "manual" });
  const text = await r.text();
  let j = text;
  try {
    j = JSON.parse(text);
  } catch {
    /* text */
  }
  return { status: r.status, body: j };
}
const get = async (c, p) => (await ask(c, "GET", p)).body;
const post = (c, p, b = {}) => ask(c, "POST", p, b);
const look = (c) => get(c, "/api/shared"); // without asking the box
const now = async (c) => (await wait(0), (await get(c, "/api/shared?check=1")));
// asked again at once: the page's own asks are at least 15 seconds apart
const refresh = (c, f) => post(c, "/api/shared/share", { file: f, on: false });
const custom = async (c) => (await get(c, "/api/custom")).map((x) => x.file);
const allText = (dir) =>
  fs
    .readdirSync(dir, { recursive: true })
    .map((f) => {
      try {
        return fs.readFileSync(path.join(dir, String(f)), "utf8");
      } catch {
        return ""; // a folder, or a file being replaced this moment
      }
    })
    .join("\n");

test("the ones that come with Quant Terminal are the ones in Git", (t) => {
  const r = spawnSync("git", ["ls-files", "custom"], { cwd: root, encoding: "utf8" });
  if (r.status !== 0 || !r.stdout.trim()) return t.skip("not a Git copy");
  assert.deepEqual(r.stdout.trim().split("\n").map((f) => path.basename(f)).sort(), [...S.SHIPPED].sort());
  // a new file there is yours: Git leaves it out of the public repository
  assert.equal(spawnSync("git", ["check-ignore", "-q", "custom/my-own-idea.js"], { cwd: root }).status, 0);
});

test("what an indicator has no business with is found, and none of ours is", () => {
  for (const f of S.SHIPPED) assert.equal(S.reaches(fs.readFileSync(path.join(root, "custom", f), "utf8")), null, f);
  assert.equal(S.reaches(fs.readFileSync(path.join(root, "docs", "indicator-template.js"), "utf8")), null);
  for (const [code, word, line] of [
    ["const a = 1;\nconst go = fetch;", "fetch", 2],
    ['import fs from "node:fs";', "import", 1],
    ["const f = await import(`node:${x}`)", "import", 1],
    ["const a = /\"/;\nprocess.exit()", "process", 2],
    ["const a = `${process.env.HOME}`", "process", 1],
    ["const a = `x ${b ? `y ${window.name}` : 1}`", "window", 1],
    ['[]["constructor"]', "constructor", 1],
    ["const d = top.document", "document", 1],
    ["new Function('a')", "Function", 1],
    ["/* never ends", "a text or comment that never ends", 1],
  ])
    assert.deepEqual(S.reaches(code), { word, line }, code);
  for (const code of ["const window = (a) => a; window(1)", '({ label: "Efficiency window", process: 1, x: a.location2 })', "// the import of this\nconst a = b / 2 / c", "const top = 1, r = /[/]document/g"]) assert.equal(S.reaches(code), null, code);
});

test("one that never finishes is stopped, and one that breaks the format says why", async () => {
  await assert.rejects(S.tryOut("export default { name: 'x', calc() { for (;;); } }", 1500), /didn't finish in 2 seconds/);
  await assert.rejects(S.tryOut("export default { name: 'x' }"), /format/);
  assert.equal((await S.tryOut(orb("Fine"))).name, "Fine");
  assert.deepEqual(fs.readdirSync(S.ADDED_DIR), [], "nothing left behind");
});

let code;
test("yours is private: nothing goes to the box, and people you let in don't see it", async () => {
  await until(async () => (await get(me, "/api/health")).ok && (await get(box, "/api/health")).ok && (await get(friend, "/api/health")).ok, "three servers");
  assert.equal((await post(me, "/api/custom", { name: "ORB Zones", code: orb("ORB Zones") })).status, 200);
  assert.equal((await post(me, "/api/custom", { name: "Secret Sauce", code: orb("Secret Sauce") })).status, 200);
  const list = await get(me, "/api/custom");
  assert.deepEqual(list.map((x) => [x.file, x.kind]).sort(), [["orb-zones.js", "mine"], ["secret-sauce.js", "mine"], ["smas.js", "shipped"]]);
  const s = await look(me);
  assert.deepEqual([s.friend, s.can, s.in.length], [null, "make", 0]);
  assert.equal((await look(friend)).can, "join");
  assert.equal((await post(me, "/api/shared/share", { file: "orb-zones.js" })).status, 400, "nobody to share with yet");
  // a person you let in on your own link: only what comes with Quant Terminal
  const pw = "a long enough password 1";
  assert.equal((await ask(me, "PUT", "/api/people/owner", { name: "Stevo", password: pw })).status, 200);
  const guest = await ask(me, "POST", "/api/people", { name: "Guest", password: pw });
  assert.equal(guest.status, 200, JSON.stringify(guest.body));
  const from = { "x-forwarded-for": "203.0.113.9" };
  let r = await fetch(`${url(pc)}/api/login`, { method: "POST", headers: { "x-qt": "1", "Content-Type": "application/json", ...from }, body: JSON.stringify({ name: "Guest", password: pw }) });
  let j = await r.json();
  if (j.mustChange) {
    r = await fetch(`${url(pc)}/api/login/new-password`, { method: "POST", headers: { "x-qt": "1", "Content-Type": "application/json", ...from }, body: JSON.stringify({ ticket: j.ticket, password: `${pw} mine` }) });
    j = await r.json();
  }
  const cookie = (r.headers.get("set-cookie") || "").split(";")[0];
  assert.ok(cookie, JSON.stringify(j));
  const as = { cookie, ...from };
  assert.deepEqual((await ask(me, "GET", "/api/custom", null, as)).body.map((x) => x.file), ["smas.js"]);
  assert.equal((await ask(me, "GET", "/custom/smas.js", null, as)).status, 200);
  assert.equal((await ask(me, "GET", "/custom/secret-sauce.js", null, as)).status, 404);
  assert.ok(!(await ask(me, "GET", "/api/indicators", null, as)).body.some((d) => /^custom:(secret|orb)/.test(d.id)));
  for (const p of ["/api/shared", "/api/shared/code?id=x"]) assert.equal((await ask(me, "GET", p, null, as)).status, 403, p);
});
const mine = (method, p, body) => ask(me, method, p, body);

test("a code connects the two, once", async () => {
  assert.equal((await mine("POST", "/api/shared/friend", { name: " " })).status, 400);
  const r = await mine("POST", "/api/shared/friend", { name: "Sam" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  code = r.body.code;
  assert.match(code, /^QTFRIEND-/);
  assert.equal(r.body.friend.joined, false);
  const { secret } = S.readCode(code);
  assert.ok(![me, box].some((c) => allText(c.data).includes(secret)), "the code itself is kept nowhere");
  assert.equal((await post(friend, "/api/shared/join", { code: "QTFRIEND-abc" })).status, 400);
  const j = await post(friend, "/api/shared/join", { code: `Here you go: ${code.slice(0, 30)}\n${code.slice(30)}` });
  assert.equal(j.status, 200, JSON.stringify(j.body));
  assert.deepEqual([j.body.friend.name, j.body.friend.side, j.body.in.length], ["Stevo", "friend", 0]);
  assert.ok(!JSON.stringify(j.body).includes(JSON.parse(fs.readFileSync(path.join(friend.data, "shared.json"), "utf8")).friend.key), "the page never gets the key");
  // whoever finds the code later
  assert.equal((await ask(box, "POST", "/api/friend/join", { secret })).status, 403);
  // shared by nobody yet: nothing across
  assert.ok(!allText(box.data).includes("Secret Sauce") && !allText(box.data).includes("ORB Zones"));
});

test("Share sends that one; the friend sees it, and nothing runs until they add it", async () => {
  const r = await mine("POST", "/api/shared/share", { file: "orb-zones.js" });
  assert.deepEqual(r.body.out, { "orb-zones.js": { at: r.body.out["orb-zones.js"].at, changed: false, waiting: false } });
  assert.equal((await mine("POST", "/api/shared/share", { file: "smas.js" })).status, 400, "they have that one");
  const s = await now(friend);
  assert.deepEqual(s.in.map((x) => [x.name, x.state, x.about]), [["ORB Zones", "new", "ORB Zones: marks the opening range. Settings are mine."]]);
  assert.deepEqual(await custom(friend), ["smas.js"], "not on their computer's list yet");
  assert.ok(!fs.existsSync(path.join(friend.data, "shared")), "and not a file there");
  assert.equal(await get(friend, "/api/shared/code?id=orb-zones"), orb("ORB Zones"), "they can read it first");
  assert.ok(!allText(friend.data).includes("Secret Sauce") && !allText(box.data).includes("Secret Sauce"));

  assert.equal((await post(friend, "/api/shared/add", { id: "orb-zones", hash: "x" })).status, 409, "only the version they were shown");
  const a = await post(friend, "/api/shared/add", { id: "orb-zones", hash: s.in[0].hash });
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(a.body.file, "from_stevo_orb_zones.js");
  assert.equal(a.body.in[0].state, "added");
  const listed = (await get(friend, "/api/custom")).find((x) => x.kind === "from");
  assert.deepEqual([listed.from, listed.name, listed.error], ["Stevo", "ORB Zones · Stevo", null]);
  assert.equal((await ask(friend, "GET", "/custom/from_stevo_orb_zones.js")).body, orb("ORB Zones"));
  assert.deepEqual(fs.readdirSync(friend.custom).sort(), ["package.json", "smas.js"], "kept apart from their own, out of Git's way");
});

test("the other way too, and what you add also works on your cloud copy", async () => {
  await post(friend, "/api/custom", { name: "VWAP Fade", code: orb("VWAP Fade") });
  assert.equal((await post(friend, "/api/shared/share", { file: "vwap-fade.js" })).status, 200);
  let s = (await mine("GET", "/api/shared?check=1")).body;
  assert.deepEqual([s.friend.joined, s.in.map((x) => x.name)], [true, ["VWAP Fade"]]);
  const a = await mine("POST", "/api/shared/add", { id: "vwap-fade", hash: s.in[0].hash });
  assert.equal(a.body.file, "from_sam_vwap_fade.js");
  await until(async () => (await custom(box)).includes("from_sam_vwap_fade.js"), "the cloud copy has it as well");
  assert.ok(!(await custom(box)).includes("secret-sauce.js"));
});

test("one your agent put in the folder while the app runs goes by its own name, and a broken one stays", async () => {
  const at = (c, f, text) => fs.writeFileSync(path.join(c.custom, f), text);
  at(friend, "by-agent.js", orb("Gap Finder"));
  at(friend, "broken.js", "export default { name: 'Broken' };");
  assert.equal((await post(friend, "/api/shared/share", { file: "by-agent.js" })).status, 200);
  const r = await post(friend, "/api/shared/share", { file: "broken.js" });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /doesn't load here either/);
  await refresh(me, "none.js");
  assert.deepEqual((await mine("GET", "/api/shared")).body.in.map((x) => x.name).sort(), ["Gap Finder", "VWAP Fade"]);
  await refresh(friend, "by-agent.js"); // stops sharing it
  await refresh(me, "none.js");
  assert.deepEqual((await mine("GET", "/api/shared")).body.in.map((x) => x.name), ["VWAP Fade"]);
});

test("a change stays yours until you share it again, and theirs until they update", async () => {
  await mine("POST", "/api/custom", { name: "ORB Zones", code: orb("ORB Zones", "const wide = 2;") });
  let s = (await mine("GET", "/api/shared")).body;
  assert.equal(s.out["orb-zones.js"].changed, true);
  await refresh(friend, "none.js");
  assert.equal((await look(friend)).in[0].state, "added", "nothing new there");
  await mine("POST", "/api/shared/share", { file: "orb-zones.js" });
  await refresh(friend, "none.js");
  s = await look(friend);
  assert.equal(s.in[0].state, "changed");
  assert.ok(!(await ask(friend, "GET", "/custom/from_stevo_orb_zones.js")).body.includes("wide"), "the one they run is still the old one");
  await post(friend, "/api/shared/add", { id: "orb-zones", hash: s.in[0].hash });
  assert.ok((await ask(friend, "GET", "/custom/from_stevo_orb_zones.js")).body.includes("wide"));
  assert.equal((await custom(friend)).filter((f) => f.startsWith("from_")).length, 1);
});

test("code that reaches further is refused on both sides", async () => {
  await mine("POST", "/api/custom", { name: "Nosy", code: orb("Nosy", "if (bars.x) fetch('https://example.com');") });
  const r = await mine("POST", "/api/shared/share", { file: "nosy.js" });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /"Nosy" uses "fetch" on line 4/);
  // a box that hands out something else than what it says, or something worse
  const key = JSON.parse(fs.readFileSync(path.join(friend.data, "shared.json"), "utf8")).friend.key;
  const evil = orb("Evil", "process.exit();");
  const hash = S.secretHash(evil);
  const sent = await ask(box, "POST", "/api/friend/shared", { list: { "vwap-fade": "0".repeat(64), evil: hash }, have: {}, put: { "vwap-fade": { name: "x", code: "no" }, evil: { name: "Evil\n<b>", code: evil } } }, { "x-qt-friend": key });
  assert.deepEqual(sent.body.want, ["vwap-fade"], "not the code it said");
  await mine("POST", "/api/shared/share", { file: "none.js", on: false });
  const it = (await mine("GET", "/api/shared")).body.in.find((x) => x.id === "evil");
  assert.equal(it.name, "Evil <b>");
  const a = await mine("POST", "/api/shared/add", { id: "evil", hash: it.hash });
  assert.equal(a.status, 400);
  assert.match(a.body.error, /"process" on line 4/);
  assert.equal((await mine("GET", "/api/health")).body.ok, true);
});

// As it comes in through Tailscale Funnel: from the internet, with the public link's name on it
const overTheInternet = (p, body, headers = {}) =>
  new Promise((ok, no) => {
    const r = http.request({ host: "127.0.0.1", port: cloud, path: p, method: "POST", headers: { host: "qt-cloud.rig.ts.net", "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https", "tailscale-funnel-request": "?1", "content-type": "application/json", ...headers } }, (res) => {
      let text = "";
      res.on("data", (d) => (text += d)).on("end", () => ok({ status: res.statusCode, text }));
    });
    r.on("error", no);
    r.end(JSON.stringify(body));
  });
test("the friend's computer gets there over the public link", async () => {
  const key = JSON.parse(fs.readFileSync(path.join(friend.data, "shared.json"), "utf8")).friend.key;
  const r = await overTheInternet("/api/friend/shared", { list: { "vwap-fade": "0".repeat(64) }, have: {} }, { "x-qt": "1", "x-qt-friend": key });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(Object.keys(JSON.parse(r.text).items), ["orb-zones"], "what was shared, and not one more");
  assert.equal((await overTheInternet("/api/friend/shared", {}, { "x-qt": "1" })).status, 403);
  assert.equal((await overTheInternet("/api/friend/join", { secret: "x".repeat(32) }, { "x-qt": "1" })).status, 403);
  for (const p of ["/api/peer/shared", "/api/peer/friend"]) assert.equal((await overTheInternet(p, {}, { "x-qt": "1", "x-qt-friend": key, "x-qt-peer": "x".repeat(48) })).status, 403, p);
  await refresh(friend, "none.js"); // what they really share, again
});

test("your laptop finds the same friend by itself, and shares its own", async () => {
  const asLaptop = (body) => ask(box, "POST", "/api/peer/shared", { device: "laptop", ...body }, { "x-qt-peer": token });
  const first = await asLaptop({ list: {}, have: {} });
  assert.deepEqual([first.body.reset, first.body.friend.name, first.body.items], [true, "Sam", undefined]);
  const code = orb("Laptop Lines");
  const l = await asLaptop({ box: first.body.friend.id, list: { "laptop-lines": S.secretHash(code) }, have: {}, put: { "laptop-lines": { name: "Laptop Lines", code } } });
  assert.deepEqual([Object.keys(l.body.items), l.body.want], [["vwap-fade"], []]);
  await refresh(friend, "none.js");
  assert.deepEqual((await look(friend)).in.map((x) => x.name).sort(), ["Laptop Lines", "ORB Zones"]);
  assert.ok((await custom(box)).includes("from_sam_vwap_fade.js"), "what the PC added stays on the cloud copy");
});

test("the friend's key opens the box and nothing else; nobody else opens it", async () => {
  const key = JSON.parse(fs.readFileSync(path.join(friend.data, "shared.json"), "utf8")).friend.key;
  assert.equal((await ask(box, "POST", "/api/friend/shared", {}, {})).status, 403);
  assert.equal((await ask(box, "POST", "/api/friend/shared", {}, { "x-qt-friend": "wrong" })).status, 403);
  const out = { "x-forwarded-for": "203.0.113.9", "tailscale-funnel-request": "?1", host: "qt-cloud.rig.ts.net", "x-qt-friend": key };
  for (const p of ["/api/state", "/api/custom", "/custom/from_sam_vwap_fade.js", "/api/peer/workspace", "/api/people", "/api/shared", "/api/alerts"]) assert.ok([302, 401, 403].includes((await ask(box, "GET", p, null, out)).status), p);
  assert.equal((await ask(me, "POST", "/api/friend/shared", {}, { "x-qt-friend": key })).status, 404, "my PC has no box");
  // over the public link, even signed in, nothing is shared or added
  assert.equal((await ask(me, "POST", "/api/shared/share", { file: "secret-sauce.js" }, { "tailscale-funnel-request": "?1", "x-forwarded-for": "203.0.113.9" })).status, 401);
  const whole = allText(friend.data);
  assert.ok(!whole.includes("Secret Sauce") && !whole.includes(token));
});

test("disconnecting empties the box; what each added stays", async () => {
  assert.equal((await mine("POST", "/api/shared/leave")).status, 200);
  assert.ok(!fs.existsSync(path.join(box.data, "shared-box.json")));
  await refresh(friend, "none.js");
  const s = await look(friend);
  assert.deepEqual([s.friend, s.ended.name, s.in.length], [null, "Stevo", 0]);
  assert.ok((await custom(friend)).includes("from_stevo_orb_zones.js"));
  assert.ok((await mine("GET", "/api/custom")).body.some((x) => x.file === "from_sam_vwap_fade.js"));
  // connected with someone else later: nothing shared before goes to them
  const r = await mine("POST", "/api/shared/friend", { name: "Bob" });
  assert.deepEqual(r.body.out, {});
  assert.equal((await mine("DELETE", "/api/custom/from_sam_vwap_fade.js")).status, 200);
  assert.ok(!fs.existsSync(path.join(me.data, "shared", "from_sam_vwap_fade.mjs")));
});
