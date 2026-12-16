// Live futures on every link. The cloud copy (behind the public link) has no NinjaTrader of its own:
// it reads your PC's through the PC while the PC is on, the linked laptop's through the laptop when
// you're logged in there instead, and falls back to the delayed data only when neither answers. A
// real PC copy runs here as its own program, with a stand-in for NinjaTrader's add-on; the laptop is
// a stand-in for its Quant Terminal (test/laptop-link.test.js runs a real one); this test is the
// cloud copy.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tidy, portPair } from "./helpers.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
process.env.QT_OFFLINE = "1";
process.env.QT_PEER_ALLOW_LOCAL = "1";
process.env.QT_PEER_TTL_MS = "300";
process.env.QT_NT_PICK_MS = "200";
process.env.QT_NT_STATUS_MS = "0";
const CLOUD = (process.env.QT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qt-live-cloud-")));
const PC = fs.mkdtempSync(path.join(os.tmpdir(), "qt-live-pc-"));
const token = "n".repeat(48);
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
    await wait(150);
  }
};

const feeds = await import("../lib/feeds.js");
const people = await import("../lib/people.js");
// this version's add-on, so the PC copy here never thinks NinjaTrader's needs updating
const ADDON = (await import("../lib/ntaddon.js")).versionOf(fs.readFileSync(path.join(root, "ninjatrader", "QuantTerminalBridge.cs"), "utf8"));

// A stand-in for NinjaTrader's add-on: `fresh` says whether NQ prices are coming in (you're logged in there).
function addon(label) {
  const a = { label, fresh: true, seen: [] };
  a.server = http.createServer((req, res) => {
    a.seen.push(req.url);
    const u = new URL(req.url, "http://x");
    const send = (o, status = 200) => (res.writeHead(status, { "Content-Type": "application/json" }), res.end(JSON.stringify(o)));
    const now = Math.floor(Date.now() / 1000);
    if (u.pathname === "/health") return send({ ok: true, app: "QuantTerminalBridge", version: ADDON, from: label });
    if (u.pathname === "/quote") return send({ instrument: "NQ 03-27", last: 21000, time: a.fresh ? now - 3 : now - 3600, from: label });
    if (u.pathname === "/depth") return send({ instrument: "NQ 03-27", bids: [[20999.75, 5]], asks: [[21000, 4]], from: label });
    if (u.pathname === "/bars") {
      const bars = Array.from({ length: 30 }, (_, i) => [now - (30 - i) * 300, 21000 + i, 21002 + i, 20999 + i, 21001 + i, 10]);
      return send({ instrument: "NQ 03-27", type: "minute", value: 5, bars, from: label });
    }
    send({ error: "Unknown path" }, 404);
  });
  return a;
}
const listen = (server, port = 0) => new Promise((r) => server.listen(port, "127.0.0.1", () => r(server.address().port)));

const pcAddon = addon("pc");
const pcAddonPort = await listen(pcAddon.server);
const laptop = addon("laptop");
const laptopAddonPort = await listen(laptop.server);
// The linked laptop's Quant Terminal, as your other copies see it: it answers them (with the key your
// copies share) and passes reads of its NinjaTrader on to its own add-on (/api/peer/nt).
const laptopCopy = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  const send = (o, status = 200) => (res.writeHead(status, { "Content-Type": "application/json" }), res.end(JSON.stringify(o)));
  if (req.headers["x-qt-peer"] !== token) return send({ error: "Not your copy" }, 403);
  if (u.pathname === "/api/peer/ping") return send({ ok: true });
  if (!u.pathname.startsWith("/api/peer/nt/")) return send({ error: "Unknown path" }, 404);
  try {
    const r = await fetch(`http://127.0.0.1:${laptopAddonPort}${u.pathname.slice("/api/peer/nt".length)}${u.search}`);
    res.writeHead(r.status, { "Content-Type": "application/json" });
    res.end(await r.text());
  } catch {
    send({ error: "NinjaTrader isn't running there, or its Quant Terminal add-on is off" }, 502);
  }
});
const LAPTOP = `http://127.0.0.1:${await listen(laptopCopy)}`;

const [pcPort] = await portPair();
fs.writeFileSync(path.join(CLOUD, "peer.json"), JSON.stringify({ role: "standby", peer: `http://127.0.0.1:${pcPort}`, token }));
// no NinjaTrader of its own; an "others" list left from the old QTNT- share codes is ignored
fs.writeFileSync(path.join(CLOUD, "feeds.json"), JSON.stringify({ ninjatrader: { local: false, others: [{ name: "old", url: "https://old.tail1234.ts.net:8443", token: "o".repeat(43) }] } }));
// where the linked laptop is (the cloud copy learns it from the laptop, the PC from the cloud copy)
for (const d of [CLOUD, PC]) fs.writeFileSync(path.join(d, "peer-links.json"), JSON.stringify({ laptop: LAPTOP }));
// the PC's own NinjaTrader, with its history joining and a pinned gold contract
fs.writeFileSync(path.join(PC, "feeds.json"), JSON.stringify({ ninjatrader: { url: `http://127.0.0.1:${pcAddonPort}`, merge: "adjusted", contracts: { GC: "GC 04-27" } } }));

const { start } = await import("../server.js");
let server, base, pc;
before(async () => {
  const s = await start(0);
  server = s.server;
  base = `http://127.0.0.1:${s.port}`;
  fs.writeFileSync(path.join(PC, "peer.json"), JSON.stringify({ role: "primary", peer: base, token }));
  pc = spawn(process.execPath, [path.join(root, "server.js")], {
    env: { ...process.env, QT_DATA_DIR: PC, PORT: String(pcPort) },
    stdio: "ignore",
  });
  await until(async () => (await fetch(`http://127.0.0.1:${pcPort}/api/health`)).ok, 30000);
});
after(() => {
  pc?.kill();
  server.close();
  server.closeAllConnections?.();
  for (const s of [pcAddon.server, laptop.server, laptopCopy]) {
    s.close();
    s.closeAllConnections?.();
  }
  tidy(CLOUD);
  tidy(PC);
});
const bridge = async () => (await fetch(`${base}/api/bridge`)).json();
const fromPc = (pathname, headers = { "x-qt-peer": token }) => fetch(`http://127.0.0.1:${pcPort}${pathname}`, { headers });

test("the PC is on and logged in: the cloud copy's charts are live from the PC's NinjaTrader", async () => {
  const s = await until(async () => {
    const b = await bridge();
    return b.connected && b.via === "your PC" && b;
  });
  assert.equal(s.standby, true);
  pcAddon.seen.length = 0;
  const bars = await feeds.ninjaTraderCandles("NQ", "5m", 20);
  assert.ok(bars.length > 0, "bars came through");
  const asked = pcAddon.seen.find((u) => u.startsWith("/bars"));
  assert.ok(asked, "asked the PC's NinjaTrader");
  assert.match(asked, /merge=adjusted/, "the PC's own history joining, so charts look the same on every link");
  assert.equal((await feeds.ninjaTraderDepth("NQ")).from, "pc", "the order book too");
  await feeds.ninjaTraderQuote("GC");
  assert.ok(pcAddon.seen.some((u) => u.startsWith("/quote") && u.includes("instrument=GC+04-27")), "the PC's pinned contract");
});

test("people you let in still get the delayed data only", async () => {
  await people.runAs({ id: "x", guest: true }, async () => {
    assert.equal(feeds.hasNinjaTrader(), false);
    assert.equal((await feeds.ninjaTraderStatus()).setUp, false);
  });
});

test("the PC lets only your cloud copy read its NinjaTrader, and only read it", async () => {
  assert.equal((await fromPc("/api/peer/nt/health", {})).status, 403, "no shared secret");
  assert.equal((await fromPc("/api/peer/nt/health", { "x-qt-peer": "x".repeat(48) })).status, 403, "the wrong one");
  assert.equal((await fromPc("/api/peer/nt/health")).status, 200);
  assert.equal((await fromPc("/api/peer/nt/orders")).status, 404, "only health, bars, quote and depth");
  const post = await fetch(`http://127.0.0.1:${pcPort}/api/peer/nt/health`, { method: "POST", headers: { "x-qt": "1", "x-qt-peer": token } });
  assert.notEqual(post.status, 200, "nothing but reading");
});

test("the old QTNT- share codes are gone: no routes, and an old list in feeds.json is never asked", async () => {
  for (const [method, p] of [["GET", "/api/ninjatrader/others"], ["POST", "/api/ninjatrader/others"], ["POST", "/api/share-ninjatrader"]]) {
    const r = await fetch(`${base}${p}`, { method, headers: { "x-qt": "1", "Content-Type": "application/json" }, ...(method === "POST" ? { body: "{}" } : {}) });
    assert.equal(r.status, 404, `${method} ${p}`);
  }
  await until(async () => (await bridge()).connected);
  const asked = Object.keys(feeds.probes()).filter((k) => k.startsWith("NinjaTrader"));
  assert.ok(asked.includes("NinjaTrader on your PC"), asked.join(", "));
  assert.ok(!asked.some((k) => /old/.test(k)), asked.join(", "));
});

test("logged in on the laptop instead: the cloud copy follows it", async () => {
  pcAddon.fresh = false;
  await until(async () => (await bridge()).via === "your laptop");
  assert.equal((await feeds.ninjaTraderDepth("NQ")).from, "laptop");
  pcAddon.fresh = true;
  await until(async () => (await bridge()).via === "your PC");
});

test("NinjaTrader closed on the PC: straight to the laptop", async () => {
  pcAddon.server.close();
  pcAddon.server.closeAllConnections?.();
  const s = await until(async () => {
    const b = await bridge();
    return b.connected && b.via === "your laptop" && b;
  });
  assert.equal(s.standby, true);
  const r = await fromPc("/api/peer/nt/health");
  assert.equal(r.status, 502);
  assert.match((await r.json()).error, /isn't running there/);
});

test("the PC off: the laptop, without waiting on the PC", async () => {
  pc.kill();
  await until(async () => (await fetch(`http://127.0.0.1:${pcPort}/api/health`).then(() => false, () => true)));
  await until(async () => (await bridge()).via === "your laptop");
  const t = Date.now();
  const bars = await feeds.ninjaTraderCandles("NQ", "5m", 20);
  assert.ok(bars.length > 0);
  assert.ok(Date.now() - t < 3000, `answered in ${Date.now() - t} ms`);
});

test("no NinjaTrader anywhere: delayed, and it says so", async () => {
  laptop.server.close();
  laptop.server.closeAllConnections?.();
  const s = await until(async () => {
    const b = await bridge();
    return b.connected === false && b;
  });
  assert.equal(s.standby, true);
});
