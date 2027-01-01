// The PC and the always-on cloud copy, as two real servers: changes reach the other side, the cloud
// copy's alerts wait while the PC is up and take over when it's off, changes made while the PC was
// off reach it when it's back, and nothing gets in without the shared secret.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { portPair } from "./helpers.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15000) => {
  const end = Date.now() + ms;
  for (;;) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {
      /* not yet */
    }
    if (Date.now() > end) throw new Error("timed out");
    await wait(250);
  }
};

const token = "t".repeat(48);
// the cloud copy on the very next port, as Windows gives them out: the PC starting again mustn't
// take it (another copy of this folder, with its own data) for itself already running
const [pcPort, cloudPort] = await portPair();
const dir = (name, role, peerPort) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), `qt-peer-${name}-`));
  fs.writeFileSync(path.join(d, "peer.json"), JSON.stringify({ role, peer: `http://127.0.0.1:${peerPort}`, token }));
  return d;
};
const pcDir = dir("pc", "primary", cloudPort);
const cloudDir = dir("cloud", "standby", pcPort);
const procs = new Set();
function run(dataDir, port) {
  const p = spawn(process.execPath, [path.join(root, "server.js")], {
    env: { ...process.env, QT_DATA_DIR: dataDir, PORT: String(port), QT_OFFLINE: "1", QT_PEER_ALLOW_LOCAL: "1", QT_PEER_TTL_MS: "300", QT_PEER_PULL_MS: "1000" },
    stdio: "ignore",
  });
  procs.add(p);
  p.on("exit", () => procs.delete(p));
  return p;
}
after(() => procs.forEach((p) => p.kill()));
const H = { "x-qt": "1", "Content-Type": "application/json" };
const get = async (port, p, headers = {}) => (await fetch(`http://127.0.0.1:${port}${p}`, { headers })).json();
const put = (port, p, body) => fetch(`http://127.0.0.1:${port}${p}`, { method: "PUT", headers: H, body: JSON.stringify(body) });

let pc = run(pcDir, pcPort);
run(cloudDir, cloudPort);
await until(() => get(pcPort, "/api/health"));
await until(() => get(cloudPort, "/api/health"));

test("a change on the PC reaches the cloud copy", async () => {
  await put(pcPort, "/api/state", { savedAt: Date.now(), activeView: "NQ scalping", views: { "NQ scalping": { layout: "1", panes: [] } } });
  const s = await until(async () => {
    const st = await get(cloudPort, "/api/state");
    return st.activeView === "NQ scalping" && st;
  });
  assert.ok(s.views["NQ scalping"]);
});

test("the cloud copy's alerts wait while the PC is up", async () => {
  const h = await until(async () => {
    const x = await get(cloudPort, "/api/health");
    return x.peer?.alertsRunning === false && x;
  });
  assert.equal(h.peer.role, "standby");
  assert.equal((await get(pcPort, "/api/health")).peer.role, "primary");
});

test("nothing gets in without the shared secret", async () => {
  assert.equal((await fetch(`http://127.0.0.1:${cloudPort}/api/peer/workspace`)).status, 403);
  assert.equal((await fetch(`http://127.0.0.1:${cloudPort}/api/peer/workspace`, { headers: { "x-qt-peer": "x".repeat(48) } })).status, 403);
  assert.equal((await fetch(`http://127.0.0.1:${cloudPort}/api/peer/ping`, { headers: { "x-qt-peer": token } })).status, 200);
});

test("the workspace goes again only when it changed, and the other copy's comes compressed", async () => {
  const url = `http://127.0.0.1:${cloudPort}/api/peer/workspace`;
  const P = { "x-qt": "1", "x-qt-peer": token };
  const first = await fetch(url, { headers: P });
  const tag = first.headers.get("etag");
  const doc = await first.json();
  assert.ok(tag && doc.state);
  const same = await fetch(url, { headers: { ...P, "If-None-Match": tag } });
  assert.equal(same.status, 304, "unchanged: nothing but the headers");
  assert.equal((await same.text()).length, 0);
  // a change from the other copy, compressed as peer.pushSoon sends it
  const newer = { ...doc, savedAt: Date.now() + 500, state: { ...doc.state, savedAt: Date.now() + 500, activeView: "Packed", views: { Packed: { layout: "1", panes: [] } } } };
  const r = await fetch(url, { method: "PUT", headers: { ...P, "Content-Type": "application/json", "Content-Encoding": "gzip" }, body: zlib.gzipSync(JSON.stringify(newer)) });
  assert.equal(r.status, 200);
  assert.equal((await get(cloudPort, "/api/state")).activeView, "Packed");
  const changed = await fetch(url, { headers: { ...P, "If-None-Match": tag } });
  assert.equal(changed.status, 200, "changed: the whole of it");
  assert.notEqual(changed.headers.get("etag"), tag);
  assert.equal((await changed.json()).state.activeView, "Packed");
  const bomb = await fetch(url, { method: "PUT", headers: { ...P, "Content-Type": "application/json", "Content-Encoding": "gzip" }, body: Buffer.from("not gzip") });
  assert.equal(bomb.status, 400);
});

const post = async (port, p, body = {}) => (await fetch(`http://127.0.0.1:${port}${p}`, { method: "POST", headers: H, body: JSON.stringify(body) })).json();
const alertOn = async (port, id) => (await get(port, "/api/alerts")).find((a) => a.id === id);
// true or never true on the test's daily Bitcoin bars
const onceAlert = (right) => ({ symbol: "BINANCE:BTCUSDT", tf: "1D", left: "close", op: ">", right, trigger: "once" });

let sentByPc = null;
let sentWhileOff = null;
test("an 'Only once' alert that went out from the PC is stopped on the cloud copy too", async () => {
  // the PC has the cloud copy's newer workspace from the test above by now (a little ahead of the clock)
  await until(async () => (await get(pcPort, "/api/state")).activeView === "Packed");
  await wait(600);
  const a = await post(pcPort, "/api/alerts", onceAlert(1));
  sentByPc = a.id;
  // the cloud copy already has it, from before it went out: it then joins the two itself, and the
  // test after this one checks that what it has still counts as the same
  await until(() => alertOn(cloudPort, a.id));
  await post(pcPort, "/api/alerts/check");
  assert.equal((await alertOn(pcPort, a.id)).fired, 1);
  const there = await until(async () => {
    const x = await alertOn(cloudPort, a.id);
    return x?.active === false && x;
  });
  assert.equal(there.fired, 1);
  const stamps = await Promise.all([pcPort, cloudPort].map((port) => get(port, "/api/state/stamp")));
  assert.equal(stamps[0].savedAt, stamps[1].savedAt);
});

test("what the PC has just sent isn't fetched back whole", async () => {
  const doc = await get(pcPort, "/api/peer/workspace", { "x-qt-peer": token });
  const r = await fetch(`http://127.0.0.1:${cloudPort}/api/peer/workspace`, { method: "PUT", headers: { ...H, "x-qt-peer": token }, body: JSON.stringify(doc) });
  const { tag } = await r.json();
  const again = await fetch(`http://127.0.0.1:${cloudPort}/api/peer/workspace`, { headers: { "x-qt-peer": token, "If-None-Match": tag } });
  assert.equal(again.status, 304);
  const other = await fetch(`http://127.0.0.1:${cloudPort}/api/peer/workspace`, { method: "PUT", headers: { ...H, "x-qt-peer": token }, body: JSON.stringify({ ...doc, savedAt: 1, state: { savedAt: 1 } }) });
  assert.equal((await other.json()).tag, null, "it has something the sender doesn't: no tag, so the next check brings it");
});

test("with the PC off, the cloud copy's alerts take over", async () => {
  const a = await post(pcPort, "/api/alerts", onceAlert(2));
  await until(() => alertOn(cloudPort, a.id));
  pc.kill();
  await until(async () => (await get(cloudPort, "/api/health")).peer?.alertsRunning === true);
  // it sends the ones still waiting, not the one the PC sent before it went off
  await until(async () => (await alertOn(cloudPort, a.id)).active === false, 30000);
  for (const id of [sentByPc, a.id]) assert.equal((await alertOn(cloudPort, id)).fired, 1, "each went out once");
  sentWhileOff = a.id;
});

test("a change made while the PC was off reaches it when it's back", async () => {
  await put(cloudPort, "/api/state", { savedAt: Date.now() + 1000, activeView: "Gold from the phone", views: { "Gold from the phone": { layout: "1", panes: [] } } });
  pc = run(pcDir, pcPort);
  const s = await until(async () => {
    const st = await get(pcPort, "/api/state");
    return st.activeView === "Gold from the phone" && st;
  });
  assert.ok(s.views["Gold from the phone"]);
  await until(async () => (await get(cloudPort, "/api/health")).peer?.alertsRunning === false);
  // an alert the cloud copy sent meanwhile isn't sent again by the PC
  const back = await alertOn(pcPort, sentWhileOff);
  assert.equal(back.active, false);
  await post(pcPort, "/api/alerts/check");
  assert.equal((await alertOn(pcPort, sentWhileOff)).fired, 1);
});

test("the phone learns where the cloud copy is from the PC, and from the cloud copy when the PC is back", async () => {
  assert.deepEqual(await get(pcPort, "/api/peer/public"), { standby: `http://127.0.0.1:${cloudPort}` });
  assert.deepEqual(await get(cloudPort, "/api/peer/public"), { primary: `http://127.0.0.1:${pcPort}`, primaryUp: true });
  assert.equal((await get(cloudPort, "/api/bridge")).standby, true);
  assert.equal((await get(pcPort, "/api/bridge")).standby, false);
});

test("your name and password, and the people you add, work on the cloud copy too", async () => {
  const PW = "correct horse battery";
  const login = (port, name, password) => fetch(`http://127.0.0.1:${port}/api/login`, { method: "POST", headers: H, body: JSON.stringify({ name, password }) });
  const ping = () => get(cloudPort, "/api/peer/ping", { "x-qt-peer": token });
  assert.equal((await ping()).signIn, false);
  assert.equal((await fetch(`http://127.0.0.1:${pcPort}/api/people/owner`, { method: "PUT", headers: H, body: JSON.stringify({ name: "Stevo", password: PW }) })).status, 200);
  await until(async () => (await ping()).signIn === true);
  const r = await login(cloudPort, "Stevo", PW);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("set-cookie") || "", /qt_session=/);
  // someone you add on the PC can sign in there; once removed, they can't
  const added = await (await fetch(`http://127.0.0.1:${pcPort}/api/people`, { method: "POST", headers: H, body: JSON.stringify({ name: "Alice", password: PW }) })).json();
  assert.ok(added.id);
  await until(async () => (await (await login(cloudPort, "Alice", PW)).json()).mustChange === true);
  const pcCookie = (await login(pcPort, "Stevo", PW)).headers.get("set-cookie").split(";")[0];
  assert.equal((await fetch(`http://127.0.0.1:${pcPort}/api/people/${added.id}`, { method: "DELETE", headers: { ...H, Cookie: pcCookie } })).status, 200);
  await until(async () => (await login(cloudPort, "Alice", PW)).status === 401);
  assert.equal((await ping()).public, false, "the cloud copy is for your own devices until `cloud.js public`");
});
