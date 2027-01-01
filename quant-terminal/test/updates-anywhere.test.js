// Settings > Updates, the same on every device and link. Opened on the cloud copy (the public link),
// the page's requests go to the PC, which has the git copy and does the updating, and its answer comes
// back as it was, with the cloud copy's own version; with the PC off it says so plainly. A stand-in
// PC answers here, with the shared secret only.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { tidy } from "./helpers.js";

process.env.QT_OFFLINE = "1";
process.env.QT_PEER_ALLOW_LOCAL = "1";
const DATA = (process.env.QT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qt-updates-anywhere-")));
const token = "u".repeat(48);

const PC_STATUS = {
  ok: true,
  current: { sha: "a".repeat(40), short: "aaaaaaa", subject: "On the PC" },
  behind: 2,
  commits: ["Faster charts", "Laptop link"],
  latest: { sha: "b".repeat(40), short: "bbbbbbb" },
  canUpdate: true,
  previous: "9".repeat(40),
  auto: { on: true },
};
const asked = [];
let answer = () => ({ status: 200, body: PC_STATUS });
// what the page asked last; the cloud copy also asks by itself now and then whether the PC is there
const last = () => asked.filter((x) => !x.url.startsWith("/api/peer/ping")).at(-1);
const pc = http.createServer(async (req, res) => {
  let text = "";
  for await (const c of req) text += c;
  const body = text ? JSON.parse(text) : null;
  asked.push({ method: req.method, url: req.url, body });
  const r = req.headers["x-qt-peer"] === token ? answer(req, body) : { status: 403, body: { error: "Not from your other Quant Terminal" } };
  res.writeHead(r.status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(r.body));
});
await new Promise((ok) => pc.listen(0, "127.0.0.1", ok));
const pcPort = pc.address().port;
const link = (role) => {
  const f = path.join(DATA, "peer.json");
  fs.writeFileSync(f, JSON.stringify({ role, peer: `http://127.0.0.1:${pcPort}`, token }));
  fs.utimesSync(f, new Date(), new Date(Date.now() + Math.random() * 1e9)); // read again however fast
};
link("standby");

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
  pc.close();
  tidy(DATA);
});
const H = { "x-qt": "1", "Content-Type": "application/json" };
const call = async (method, p, body) => {
  const r = await fetch(`${base}${p}`, { method, headers: H, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json() };
};

test("on the cloud copy, the Updates page shows what the PC says, and what this link runs", async () => {
  const r = await call("GET", "/api/update");
  assert.equal(r.status, 200);
  assert.equal(r.body.via, "cloud");
  assert.equal(r.body.behind, 2);
  assert.deepEqual(r.body.commits, ["Faster charts", "Laptop link"]);
  assert.equal(r.body.current.sha, "a".repeat(40), "the PC's version");
  assert.ok(r.body.here?.sha, "and this copy's own");
  assert.equal(last().url, "/api/peer/update");
});

test("the app's own check as it opens goes to the PC too, which may answer from its last look", async () => {
  const r = await call("GET", "/api/update?startup=1");
  assert.equal(r.status, 200);
  assert.equal(r.body.behind, 2, "so the app can say a newer version is ready");
  assert.equal(last().url, "/api/peer/update?startup=1");
});

test("Update now, Go back and the switch on the cloud copy are done by the PC", async () => {
  answer = (req, body) => ({ status: 200, body: body.action === "auto" ? { on: body.on } : { ok: true, to: "bbbbbbb", sha: "b".repeat(40), restarting: true } });
  let r = await call("POST", "/api/update?skipTests=1");
  assert.equal(r.status, 200);
  assert.deepEqual(last(), { method: "POST", url: "/api/peer/update", body: { action: "update", skipTests: true } });
  assert.equal(r.body.sha, "b".repeat(40));
  assert.equal(r.body.via, "cloud");
  r = await call("POST", "/api/update/undo");
  assert.equal(last().body.action, "undo");
  r = await call("POST", "/api/update/auto", { on: false });
  assert.deepEqual(last().body, { action: "auto", on: false });
  assert.deepEqual(r.body, { on: false, via: "cloud" });
  await call("POST", "/api/update/addon");
  assert.equal(last().body.action, "addon", "NinjaTrader's add-on, tried again on the PC");
});

test("what the PC refused comes back in its own words", async () => {
  answer = () => ({ status: 400, body: { error: "The new version failed its own tests, so nothing changed: two is two." } });
  const r = await call("POST", "/api/update");
  assert.equal(r.status, 400);
  assert.equal(r.body.error, "The new version failed its own tests, so nothing changed: two is two.");
  answer = () => ({ status: 404, body: { error: "Unknown endpoint" } });
  const old = await call("GET", "/api/update");
  assert.equal(old.body.ok, false);
  assert.match(old.body.reason, /older Quant Terminal that can't be updated from here yet/, "a PC on a version from before this");
});

test("with the PC off, it says so, and nothing pretends to update", async () => {
  const closed = http.createServer();
  await new Promise((ok) => closed.listen(0, "127.0.0.1", ok));
  const off = closed.address().port;
  await new Promise((ok) => closed.close(ok));
  const f = path.join(DATA, "peer.json");
  fs.writeFileSync(f, JSON.stringify({ role: "standby", peer: `http://127.0.0.1:${off}`, token }));
  fs.utimesSync(f, new Date(), new Date(Date.now() + 2e9));
  const st = await call("GET", "/api/update");
  assert.equal(st.body.ok, false);
  assert.equal(st.body.pcOff, true);
  assert.match(st.body.reason, /Your PC is off or not answering, so updates wait until it's back on/);
  const r = await call("POST", "/api/update");
  assert.equal(r.status, 503);
  assert.match(r.body.error, /PC is off/);
  link("standby");
});

test("on the PC, the cloud copy may ask about updates only with the shared secret", async () => {
  link("primary");
  const r = await fetch(`${base}/api/peer/update`, { method: "POST", headers: H, body: JSON.stringify({ action: "auto", on: false }) });
  assert.equal(r.status, 403);
  const ok = await fetch(`${base}/api/peer/update`, { method: "POST", headers: { ...H, "x-qt-peer": token }, body: JSON.stringify({ action: "auto", on: false }) });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).on, false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(DATA, "autoupdate.json"), "utf8")).on, false, "the PC's own switch");
  const odd = await fetch(`${base}/api/peer/update`, { method: "POST", headers: { ...H, "x-qt-peer": token }, body: JSON.stringify({ action: "rm -rf" }) });
  assert.equal(odd.status, 400);
  link("standby");
});
