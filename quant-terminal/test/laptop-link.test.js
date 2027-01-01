// The laptop as a second private link: three real servers, the PC, the always-on cloud copy and the
// laptop, with stand-ins for the PC's and the laptop's NinjaTrader. Linked with scripts/laptop.js,
// the laptop takes the PC's workspace and sign-ins (whatever it had before, newer or not), changes
// go both ways through the cloud copy, each copy knows where the others are, the PC and the laptop
// are each live from either one's NinjaTrader, the laptop never runs alerts, the link code never
// goes over the public link, and unlinking makes it a Quant Terminal of its own again.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { portPair, tidy } from "./helpers.js";
import { decode } from "../scripts/laptop.js";
import { versionOf } from "../lib/ntaddon.js";
import { quietNow } from "../lib/autoupdate.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 20000) => {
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

const token = "k".repeat(48);
const PW = "the PC's own password 1";
const [pcPort, cloudPort] = await portPair();
const [laptopPort] = await portPair();
const url = (port) => `http://127.0.0.1:${port}`;
const dirs = [];
const dir = (name, peerJson) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), `qt-link-${name}-`));
  dirs.push(d);
  if (peerJson) fs.writeFileSync(path.join(d, "peer.json"), JSON.stringify({ ...peerJson, token }));
  return d;
};
const pcDir = dir("pc", { role: "primary", peer: url(cloudPort) });
const cloudDir = dir("cloud", { role: "standby", peer: url(pcPort) });
const laptopDir = dir("laptop");
// the laptop, used on its own before: a newer workspace than the PC's, and its own password
fs.writeFileSync(path.join(laptopDir, "state.json"), JSON.stringify({ savedAt: Date.now() + 3600e3, activeView: "Laptop on its own", views: { "Laptop on its own": { layout: "1", panes: [] } } }));

// Stand-ins for NinjaTrader's add-on on the PC and on the laptop: `fresh` says whether NQ prices are
// coming in (you're logged in there). This version's add-on, so nothing tries to update it.
const ADDON = versionOf(fs.readFileSync(path.join(root, "ninjatrader", "QuantTerminalBridge.cs"), "utf8"));
function addon(label) {
  const a = { label, fresh: true, fills: [], version: ADDON };
  a.server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    const send = (o, status = 200) => (res.writeHead(status, { "Content-Type": "application/json" }), res.end(JSON.stringify(o)));
    const now = Math.floor(Date.now() / 1000);
    if (u.pathname === "/health") return send({ ok: true, app: "QuantTerminalBridge", version: a.version, from: label });
    if (u.pathname === "/quote") return send({ instrument: "NQ 03-27", last: 21000, time: a.fresh ? now - 3 : now - 3600, from: label });
    if (u.pathname === "/fills") return send({ fills: a.fills });
    if (u.pathname === "/depth") return send({ instrument: "NQ 03-27", bids: [[20999.75, 5]], asks: [[21000, 4]], from: label });
    send({ error: "Unknown path" }, 404);
  });
  return a;
}
const listen = (server) => new Promise((r) => server.listen(0, "127.0.0.1", () => r(server.address().port)));
const pcNt = addon("pc");
const laptopNt = addon("laptop");
fs.writeFileSync(path.join(pcDir, "feeds.json"), JSON.stringify({ ninjatrader: { url: url(await listen(pcNt.server)) } }));
fs.writeFileSync(path.join(laptopDir, "feeds.json"), JSON.stringify({ ninjatrader: { url: url(await listen(laptopNt.server)) } }));

// each has a NinjaTrader folder, with the add-on from before this one in it
const ownCopy = (d) => path.join(d, "home", "Documents", "NinjaTrader 8", "bin", "Custom", "AddOns", "QuantTerminalBridge.cs");
for (const d of [pcDir, laptopDir]) {
  fs.mkdirSync(path.dirname(ownCopy(d)), { recursive: true });
  fs.writeFileSync(ownCopy(d), 'public const string Version = "1.3.2";\n');
}
const env = (dataDir, port) => ({ ...process.env, QT_NT_HOME: path.join(dataDir, "home"), QT_DATA_DIR: dataDir, PORT: String(port), QT_OFFLINE: "1", QT_PEER_ALLOW_LOCAL: "1", QT_PEER_TTL_MS: "300", QT_PEER_PULL_MS: "1000", QT_PEER_SELF: url(laptopPort), QT_NT_PICK_MS: "200", QT_NT_STATUS_MS: "0", QT_TRADES_MS: "300" });
const procs = new Set();
function run(port, dataDir) {
  const p = spawn(process.execPath, [path.join(root, "server.js")], { env: env(dataDir, port), stdio: "ignore" });
  procs.add(p);
  p.on("exit", () => procs.delete(p));
  return p;
}
after(() => {
  procs.forEach((p) => p.kill());
  for (const s of [pcNt.server, laptopNt.server]) {
    s.close();
    s.closeAllConnections?.();
  }
  setTimeout(() => dirs.forEach(tidy), 500).unref();
});
// this copy's own scripts show its local key (once anyone signs in, everything else must)
const local = (d) => {
  try {
    return { "x-qt-local": JSON.parse(fs.readFileSync(path.join(d, "local-key.json"), "utf8")).key };
  } catch {
    return {};
  }
};
const req = (port, d, p, { method = "GET", body, headers = {} } = {}) =>
  fetch(`${url(port)}${p}`, { method, headers: { "x-qt": "1", ...local(d), ...(body ? { "Content-Type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
const get = async (port, d, p, o) => (await req(port, d, p, o)).json();
const PC = [pcPort, pcDir];
const CLOUD = [cloudPort, cloudDir];
const LAPTOP = [laptopPort, laptopDir];
// through Tailscale from your own device, or from the internet through the public link
const TAILNET = { "x-forwarded-for": "100.64.0.9", "tailscale-user-login": "you@example.com" };
const FUNNEL = { "x-forwarded-for": "203.0.113.9", "tailscale-funnel-request": "1" };

run(...PC);
run(...CLOUD);
run(...LAPTOP);
for (const [port, d] of [PC, CLOUD, LAPTOP]) await until(() => get(port, d, "/api/health"));
// your password, set on the PC; the laptop had one of its own, set later
assert.equal((await req(...PC, "/api/people/owner", { method: "PUT", body: { name: "Stevo", password: PW } })).status, 200);
await wait(20);
assert.equal((await req(...LAPTOP, "/api/people/owner", { method: "PUT", body: { name: "Stevo", password: "the laptop's old one 2" } })).status, 200);
await put(PC, { savedAt: Date.now(), activeView: "NQ from the PC", views: { "NQ from the PC": { layout: "1", panes: [] } } });
await until(async () => (await get(...CLOUD, "/api/state")).activeView === "NQ from the PC");
async function put([port, d], state) {
  assert.equal((await req(port, d, "/api/state", { method: "PUT", body: state })).status, 200);
}

test("each copy says which it is, to any page", async () => {
  for (const [port, copy] of [[pcPort, "pc"], [cloudPort, "cloud"], [laptopPort, "pc"]]) {
    const r = await fetch(`${url(port)}/api/here`, { headers: { Origin: "https://somewhere.example" } });
    assert.equal(r.headers.get("access-control-allow-origin"), "*");
    assert.deepEqual(await r.json(), { ok: true, app: "quant-terminal", copy });
  }
  assert.equal((await get(...PC, "/api/bridge")).copy, "pc");
  assert.equal((await get(...CLOUD, "/api/bridge")).copy, "cloud");
});

let code;
test("the link code comes from the PC, never over the public link", async () => {
  const r = await get(...PC, "/api/link-laptop");
  code = r.code;
  assert.match(code, /^QTLINK-[A-Za-z0-9_-]+$/);
  process.env.QT_PEER_ALLOW_LOCAL = "1"; // these tests' copies are on 127.0.0.1, not Tailscale
  assert.deepEqual(decode(code), { peer: url(cloudPort), token });
  assert.equal(decode("QTLINK-bm9wZQ"), null);
  assert.equal(decode(`QTLINK-${Buffer.from(JSON.stringify({ p: "https://evil.example.com", t: token })).toString("base64url")}`), null);
  // the cloud copy has none to give
  assert.equal((await req(...CLOUD, "/api/link-laptop")).status, 409);
  // over the public link, even signed in as you
  const login = await fetch(`${url(pcPort)}/api/login`, { method: "POST", headers: { "x-qt": "1", "Content-Type": "application/json", ...FUNNEL }, body: JSON.stringify({ name: "Stevo", password: PW }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const far = await fetch(`${url(pcPort)}/api/link-laptop`, { headers: { ...FUNNEL, cookie } });
  assert.equal(far.status, 403);
  assert.doesNotMatch(await far.text(), /QTLINK/);
  // from your own device over Tailscale, signed in: yes
  const mine = await fetch(`${url(pcPort)}/api/login`, { method: "POST", headers: { "x-qt": "1", "Content-Type": "application/json", ...TAILNET }, body: JSON.stringify({ name: "Stevo", password: PW }) });
  const near = await fetch(`${url(pcPort)}/api/link-laptop`, { headers: { ...TAILNET, cookie: mine.headers.get("set-cookie").split(";")[0] } });
  assert.equal(near.status, 200);
});

test("linked, the laptop takes the PC's workspace and sign-ins, whatever it had", async () => {
  // it shared its NinjaTrader with a QTNT- code before: linking turns that off, it isn't needed
  // and it knew another PC's key: linking asks the PC it's linked with now
  fs.writeFileSync(path.join(laptopDir, "machines.json"), JSON.stringify({ pcKey: "another PC's" }));
  fs.writeFileSync(path.join(laptopDir, "share-ninjatrader.json"), JSON.stringify({ token: "s".repeat(43), port: 8790 }));
  const r = spawnSync(process.execPath, [path.join(root, "scripts", "laptop.js"), "link", code], { env: env(laptopDir, laptopPort), encoding: "utf8", timeout: 60000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^READY/m);
  assert.match(r.stdout, new RegExp(url(laptopPort).replace(/[.]/g, "\\.")));
  assert.doesNotMatch(r.stdout, new RegExp(token), "the key isn't shown");
  assert.match(r.stdout, /Turned off the old NinjaTrader sharing/);
  assert.equal(fs.existsSync(path.join(laptopDir, "share-ninjatrader.json")), false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(laptopDir, "peer.json"), "utf8")).role, "laptop");
  assert.notEqual(JSON.parse(fs.readFileSync(path.join(laptopDir, "machines.json"), "utf8")).pcKey, "another PC's");
  assert.equal((await get(...LAPTOP, "/api/state")).activeView, "NQ from the PC");
  const signIn = (password) =>
    fetch(`${url(laptopPort)}/api/login`, { method: "POST", headers: { "x-qt": "1", "Content-Type": "application/json", ...TAILNET }, body: JSON.stringify({ name: "Stevo", password }) });
  assert.equal((await signIn(PW)).status, 200, "the PC's password works on the laptop");
  assert.notEqual((await signIn("the laptop's old one 2")).status, 200, "the laptop's old one doesn't");
  // and nothing of the laptop's own went the other way
  await wait(1500);
  assert.equal((await get(...PC, "/api/state")).activeView, "NQ from the PC");
  // its own name, here and in its bridge answer
  assert.equal((await (await fetch(`${url(laptopPort)}/api/here`)).json()).copy, "laptop");
  assert.equal((await get(...LAPTOP, "/api/bridge")).copy, "laptop");
});

test("a change on the laptop reaches the PC, through the cloud copy", async () => {
  await put(LAPTOP, { savedAt: Date.now(), activeView: "Gold on the laptop", views: { "Gold on the laptop": { layout: "1", panes: [] } } });
  await until(async () => (await get(...CLOUD, "/api/state")).activeView === "Gold on the laptop");
  await until(async () => (await get(...PC, "/api/state")).activeView === "Gold on the laptop");
});

test("a change on the PC reaches the laptop", async () => {
  await put(PC, { savedAt: Date.now(), activeView: "Back at the PC", views: { "Back at the PC": { layout: "1", panes: [] } } });
  await until(async () => (await get(...LAPTOP, "/api/state")).activeView === "Back at the PC");
});

test("each copy knows where the others are, for your devices to switch", async () => {
  const cloud = await until(async () => {
    const j = await get(...CLOUD, "/api/peer/public");
    return j.laptop && j;
  });
  assert.equal(cloud.primary, url(pcPort));
  assert.equal(cloud.laptop, url(laptopPort));
  assert.ok(!("laptopUp" in cloud) && !("now" in cloud), "the laptop isn't asked each time");
  // a page about to open one without reaching it first: does each answer right now?
  const now = await get(...CLOUD, "/api/peer/public?now=17");
  assert.deepEqual([now.now, now.primaryUp, now.laptopUp], ["17", true, true]);
  const pc = await until(async () => {
    const j = await get(...PC, "/api/peer/public");
    return j.laptop && j;
  });
  assert.deepEqual(pc, { standby: url(cloudPort), laptop: url(laptopPort) });
  const lap = await until(async () => {
    const j = await get(...LAPTOP, "/api/peer/public");
    return j.primary && j;
  });
  assert.deepEqual(lap, { standby: url(cloudPort), primary: url(pcPort) });
  // the PC's settings show the laptop as linked
  assert.equal((await get(...PC, "/api/link-laptop")).laptop, url(laptopPort));
  // nothing for people who aren't you
  assert.deepEqual(await (await fetch(`${url(laptopPort)}/api/peer/public`, { headers: TAILNET })).json().catch(() => ({})), {});
});

test("the laptop takes a version from the PC only: the key all three share isn't enough", async () => {
  const peerH = { "x-qt-peer": token, "x-qt-copy": "pc" };
  // it says it can be sent versions; the PC lists it and the cloud copy, all on this version
  assert.equal((await get(...LAPTOP, "/api/peer/ping", { headers: peerH })).direct, 1);
  const { list } = await until(async () => {
    const r = await get(...PC, "/api/machines");
    return r.list?.length === 3 && r.list[1].on && r.list[2].on && r;
  });
  assert.deepEqual(list.map((m) => [m.id, m.state, m.want]), [["pc", "same", true], ["laptop", "same", true], ["cloud", "same", true]]);
  // only the PC has the key to ask for, and it gives the public half
  const { key } = await get(...PC, "/api/peer/key", { headers: peerH });
  assert.match(key, /^-----BEGIN PUBLIC KEY-----/);
  assert.equal((await req(...CLOUD, "/api/peer/key", { headers: peerH })).status, 404);

  const bundle = Buffer.from("not a real update");
  const [sha, have] = ["e".repeat(40), "f".repeat(40)];
  const said = Buffer.from(`quant-terminal update\n${sha}\n${have}\n${crypto.createHash("sha256").update(bundle).digest("hex")}`);
  const install = async (where, privateKey, headers = {}) => {
    const r = await req(...where, "/api/peer/install", { method: "POST", headers: { ...peerH, ...headers }, body: { sha, have, bundle: bundle.toString("base64"), signature: crypto.sign(null, said, privateKey).toString("base64") } });
    return [r.status, (await r.json()).error];
  };
  const mine = JSON.parse(fs.readFileSync(path.join(pcDir, "update-key.json"), "utf8")).private;
  const forged = await install(LAPTOP, crypto.generateKeyPairSync("ed25519").privateKey);
  assert.equal(forged[0], 403);
  assert.match(forged[1], /only takes versions from your PC/);
  assert.equal((await install(LAPTOP, mine, FUNNEL))[0], 403, "never over the public link");
  assert.equal((await install(LAPTOP, mine, { "x-qt-peer": "x".repeat(48) }))[0], 403, "nor without the shared key");
  assert.equal((await install(PC, mine))[0], 403);
  assert.equal((await install(CLOUD, mine))[0], 403);
  // signed by the PC it gets as far as reading the update, which here isn't one: nothing changes
  const signed = await install(LAPTOP, mine);
  assert.equal(signed[0], 400);
  assert.match(signed[1], /couldn't be read/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(laptopDir, "machines.json"), "utf8")).pcKey, key, "the PC's key, kept");
});

test("the laptop's Updates page is the PC's: the same list, ticks and files, asked with the laptop's own key", async () => {
  const st = await get(...LAPTOP, "/api/update");
  assert.equal(st.via, "laptop");
  assert.equal(st.canFile, true);
  assert.deepEqual(st.machines.map((m) => m.id), ["pc", "laptop", "cloud"]);
  assert.ok(st.here?.sha, "and the version this laptop runs");
  // a tick on the laptop's page is the PC's
  const r = await get(...LAPTOP, "/api/machines", { method: "POST", body: { with: { cloud: false } } });
  assert.equal(r.list.find((m) => m.id === "cloud").want, false);
  assert.equal((await get(...PC, "/api/machines")).list.find((m) => m.id === "cloud").want, false);
  await get(...LAPTOP, "/api/machines", { method: "POST", body: { with: { cloud: true } } });
  // a file goes to the PC, and what the PC says about it comes back
  const bad = await req(...LAPTOP, "/api/update/file", { method: "POST", body: { text: "hello" } });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /isn't a Quant Terminal update file/);
  assert.equal((await (await req(...LAPTOP, "/api/update/file/install", { method: "POST", body: {} })).json()).error, "Choose an update file first.");
  // over the public link, no files or ticks there either
  const far = { headers: FUNNEL, method: "POST", body: { with: { cloud: false } } };
  assert.ok([401, 403].includes((await fetch(`${url(laptopPort)}/api/machines`, { ...far, headers: { "x-qt": "1", "Content-Type": "application/json", ...FUNNEL }, body: "{}" })).status));
  // the key all three share isn't enough to ask the PC, and the cloud copy can't at all
  const asIfLaptop = { "x-qt-peer": token, "x-qt-copy": "laptop" };
  const payload = JSON.stringify({ what: "with", with: { laptop: false } });
  const forged = crypto.sign(null, Buffer.from(`quant-terminal from the laptop\n${payload}`), crypto.generateKeyPairSync("ed25519").privateKey).toString("base64");
  const no = await req(...PC, "/api/peer/from-laptop", { method: "POST", headers: asIfLaptop, body: { payload, signature: forged } });
  assert.equal(no.status, 403);
  const mine = JSON.parse(fs.readFileSync(path.join(laptopDir, "update-key.json"), "utf8")).private;
  const signature = crypto.sign(null, Buffer.from(`quant-terminal from the laptop\n${payload}`), mine).toString("base64");
  assert.equal((await req(...PC, "/api/peer/from-laptop", { method: "POST", headers: { ...asIfLaptop, ...FUNNEL }, body: { payload, signature } })).status, 403, "never over the public link");
  assert.equal((await req(...CLOUD, "/api/peer/from-laptop", { method: "POST", headers: asIfLaptop, body: { payload, signature } })).status, 403);
  assert.equal((await get(...PC, "/api/machines")).list.find((m) => m.id === "laptop").want, true);
  assert.equal((await req(...CLOUD, "/api/machines", { method: "POST", body: { with: {} } })).status, 409);
});

test("both computers' NinjaTrader add-ons are on the Updates page, and its button reaches the right one", async () => {
  laptopNt.version = "1.3.2";
  const rows = async (who) => Object.fromEntries((await get(...who, "/api/machines")).list.map((m) => [m.id, m.addon]));
  const quiet = quietNow();
  for (const who of [PC, LAPTOP]) {
    const r = await until(async () => {
      const x = await rows(who);
      return x.laptop?.runs === "1.3.2" && x;
    });
    assert.equal(r.pc.state, "same", `${r.pc.text}`);
    assert.match(r.pc.text, new RegExp(ADDON.replace(/\./g, "\\.")));
    assert.match(r.laptop.text, /add-on 1\.3\.2\..*this once/);
    assert.equal(r.laptop.button, quiet ? "Load it now" : "");
    assert.equal(r.cloud, undefined, "the cloud copy has no NinjaTrader");
  }
  assert.equal(versionOf(fs.readFileSync(ownCopy(laptopDir), "utf8")), "1.3.2");
  // pressed on the laptop's page, on the PC's and on the public link, for the laptop: each time the laptop's, never the PC's
  for (const who of [LAPTOP, PC, CLOUD]) {
    const res = await req(...who, "/api/update/addon", { method: "POST", body: { machine: "laptop" } });
    const j = await res.json();
    if (quiet) {
      assert.equal(res.status, 200, j.error);
      assert.equal(j.addon.waiting, ADDON);
      assert.equal(versionOf(fs.readFileSync(ownCopy(laptopDir), "utf8")), ADDON, "copied in there");
      assert.equal((await rows(PC)).laptop.state, "working");
    } else {
      assert.equal(res.status, 409);
      assert.match(j.error, /Futures are open/);
    }
    assert.equal(versionOf(fs.readFileSync(ownCopy(pcDir), "utf8")), "1.3.2", "the PC's is left alone");
  }
  laptopNt.version = ADDON;
  await until(async () => (await rows(PC)).laptop.state === "same");
});

test("the laptop never runs alerts: the PC or the cloud copy sends them", async () => {
  const h = await until(async () => {
    const x = await get(...LAPTOP, "/api/health");
    return x.peer?.role === "laptop" && x;
  });
  assert.equal(h.peer.alertsRunning, false);
  assert.equal((await get(...PC, "/api/health")).peer.alertsRunning, true);
});

test("a trade removed from the day on the PC or the laptop is out on both, and the cloud copy hears nothing", async () => {
  const t = Date.now() - 1000; // over within the second, so it's today's whatever the time
  const f = (id, account, side, price, at) => ({ id, account, sim: true, instrument: "NQ 03-27", side, qty: 1, price, time: at });
  pcNt.fills = [f("a", "Made-up-1", "B", 100, t), f("b", "Made-up-1", "S", 110, t + 200), f("c", "Made-up-1", "S", 110, t + 300), f("d", "Made-up-1", "B", 115, t + 400)];
  const day = (where) => get(...where, "/api/trades");
  for (const where of [PC, LAPTOP]) await until(async () => (await day(where)).trades.length === 2);
  const [won, lost] = (await day(PC)).trades.map((x) => x.id);
  const move = (where, id, removed) => req(...where, "/api/trades/removed", { method: "PUT", body: { id, removed } });
  assert.equal((await move(PC, lost, true)).status, 200);
  await until(async () => (await day(LAPTOP)).removed.length === 1);
  assert.deepEqual((await day(LAPTOP)).trades.map((x) => x.id), [won]);
  assert.equal((await move(LAPTOP, won, true)).status, 200);
  await until(async () => (await day(PC)).removed.length === 2);
  assert.equal((await move(PC, won, false)).status, 200);
  await until(async () => (await day(LAPTOP)).trades.some((x) => x.id === won));
  assert.equal((await req(...CLOUD, "/api/trades")).status, 403);
  assert.equal(fs.existsSync(path.join(cloudDir, "trades.json")) && /[0-9a-f]{16}\.\d/.test(fs.readFileSync(path.join(cloudDir, "trades.json"), "utf8")), false);
  pcNt.fills = [];
});

test("the PC and the laptop are each live from either one's NinjaTrader", async () => {
  const bridge = async ([port, d]) => get(port, d, "/api/bridge");
  const is = (where, via) => until(async () => {
    const b = await bridge(where);
    return b.connected && b.via === via && b;
  });
  // logged in on both: each its own
  assert.equal((await is(PC, null)).partner, "laptop");
  assert.equal((await is(LAPTOP, null)).partner, "PC");
  // logged in on the laptop only: the PC (and the public link) follow it
  pcNt.fresh = false;
  await is(PC, "your laptop");
  await is(LAPTOP, null);
  await is(CLOUD, "your laptop");
  // and the other way round
  pcNt.fresh = true;
  laptopNt.fresh = false;
  await is(LAPTOP, "your PC");
  await is(PC, null);
  await is(CLOUD, "your PC");
  // NinjaTrader closed on the laptop altogether: still live there, from the PC
  laptopNt.server.close();
  laptopNt.server.closeAllConnections?.();
  await is(LAPTOP, "your PC");
  // and the order book with it
  const depth = await until(async () => {
    const r = await req(...LAPTOP, "/api/depth?symbol=CME:NQ1!");
    return r.ok && r.json();
  });
  assert.ok(depth, "order book on the laptop");
  // the PC's NinjaTrader closed too: delayed everywhere, and the button says why
  pcNt.server.close();
  pcNt.server.closeAllConnections?.();
  const off = await until(async () => {
    const b = await bridge(LAPTOP);
    return b.connected === false && b;
  });
  assert.equal(off.partner, "PC");
});

test("unlinked, the laptop is a Quant Terminal of its own again", async () => {
  const r = spawnSync(process.execPath, [path.join(root, "scripts", "laptop.js"), "off"], { env: env(laptopDir, laptopPort), encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Unlinked/);
  assert.equal(fs.existsSync(path.join(laptopDir, "peer.json")), false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(laptopDir, "machines.json"), "utf8")).pcKey, undefined, "and forgets the PC's key");
  await until(async () => (await (await fetch(`${url(laptopPort)}/api/here`)).json()).copy === "pc");
  // and it sends nothing more
  await put(LAPTOP, { savedAt: Date.now() + 5000, activeView: "Laptop alone again", views: { "Laptop alone again": { layout: "1", panes: [] } } });
  await wait(2500);
  assert.equal((await get(...PC, "/api/state")).activeView, "Back at the PC");
  // run on the PC, it leaves the PC's link alone
  const onPc = spawnSync(process.execPath, [path.join(root, "scripts", "laptop.js"), "link", code], { env: env(pcDir, pcPort), encoding: "utf8" });
  assert.notEqual(onPc.status, 0);
  assert.match(onPc.stdout, /this is your PC/);
});
