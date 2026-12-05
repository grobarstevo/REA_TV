// NinjaTrader on another computer (the laptop): its relay (lib/ntshare.js) passes only your own
// Quant Terminal's read-only requests on, and this Quant Terminal (lib/feeds.js) uses whichever
// computer's NinjaTrader has live prices: its own first.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

process.env.QT_OFFLINE = "1";
process.env.QT_NT_ALLOW_LOCAL_OTHERS = "1"; // the "laptop" is on 127.0.0.1 here, not Tailscale
process.env.QT_NT_PICK_MS = "200";
const DATA = (process.env.QT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qt-ntshare-")));
const ntshare = await import("../lib/ntshare.js");
const feeds = await import("../lib/feeds.js");
const listen = (server) => new Promise((r) => server.listen(0, "127.0.0.1", () => r(server.address().port)));
const servers = [];
after(() => servers.forEach((s) => s.close()));

// A stand-in for NinjaTrader's add-on: `fresh` says whether NQ prices are coming in.
function fakeBridge(label) {
  const b = { label, fresh: true, up: true, seen: [] };
  b.server = http.createServer((req, res) => {
    b.seen.push(req.url);
    const send = (o, status = 200) => (res.writeHead(status, { "Content-Type": "application/json" }), res.end(JSON.stringify(o)));
    if (req.url.startsWith("/health")) return send({ ok: true, app: "QuantTerminalBridge", from: label });
    if (req.url.startsWith("/quote")) return send({ instrument: "NQ 03-27", last: 21000, time: b.fresh ? Math.floor(Date.now() / 1000) - 3 : Math.floor(Date.now() / 1000) - 3600 });
    send({ error: "Unknown path" }, 404);
  });
  servers.push(b.server);
  return b;
}

const TOKEN = ntshare.newShareToken();
const laptop = fakeBridge("laptop");
const laptopBridgePort = await listen(laptop.server);
const relay = ntshare.relayServer({ token: TOKEN, bridge: `http://127.0.0.1:${laptopBridgePort}` });
servers.push(relay);
const relayPort = await listen(relay);
const R = `http://127.0.0.1:${relayPort}`;

test("the relay passes on only your own Quant Terminal's read-only requests", async () => {
  const ok = await fetch(`${R}/health`, { headers: { "x-qt-bridge": TOKEN } });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).from, "laptop");
  assert.equal((await fetch(`${R}/health`)).status, 403, "no token");
  assert.equal((await fetch(`${R}/health`, { headers: { "x-qt-bridge": ntshare.newShareToken() } })).status, 403, "someone else's token");
  assert.equal((await fetch(`${R}/health`, { headers: { "x-qt-bridge": TOKEN, Origin: "https://evil.example" } })).status, 403, "never a web page");
  assert.equal((await fetch(`${R}/health`, { method: "POST", headers: { "x-qt-bridge": TOKEN } })).status, 405);
  assert.equal((await fetch(`${R}/orders`, { headers: { "x-qt-bridge": TOKEN } })).status, 404, "only health, bars, quote and depth");
  assert.equal((await fetch(`${R}/quote?root=NQ`, { headers: { "x-qt-bridge": TOKEN } })).status, 200);
  assert.ok(laptop.seen.includes("/quote?root=NQ"), "the query goes through as it was");
});

test("with NinjaTrader closed there, the relay says so", async () => {
  const dead = ntshare.relayServer({ token: TOKEN, bridge: "http://127.0.0.1:9" });
  servers.push(dead);
  const port = await listen(dead);
  const r = await fetch(`http://127.0.0.1:${port}/health`, { headers: { "x-qt-bridge": TOKEN } });
  assert.equal(r.status, 502);
  assert.match((await r.json()).error, /NinjaTrader isn't open on this computer/);
});

test("the code carries the name, address and token, and nothing else gets in", () => {
  const code = ntshare.shareCode({ name: "laptop", url: "https://laptop.tail1234.ts.net:8443", token: TOKEN });
  assert.match(code, /^QTNT-[A-Za-z0-9_-]+$/);
  assert.deepEqual(feeds.parseShareCode(`  ${code}\n`), { name: "laptop", url: "https://laptop.tail1234.ts.net:8443", token: TOKEN });
  assert.throws(() => feeds.parseShareCode("hello"), /isn't a code from share-ninjatrader/);
  const notTailscale = ntshare.shareCode({ name: "x", url: "https://evil.example.com", token: TOKEN });
  assert.throws(() => feeds.parseShareCode(notTailscale), /isn't a code/, "only addresses on your Tailscale network");
  const odd = feeds.parseShareCode(ntshare.shareCode({ name: "<b>lap</b>top", url: "https://laptop.tail1234.ts.net:8443", token: TOKEN }));
  assert.equal(odd.name, "blapbtop", "a plain name only: letters, digits, spaces, dots, dashes");
});

// ---------- this Quant Terminal using them ----------
const pc = fakeBridge("pc");
const pcPort = await listen(pc.server);
const write = (o) => fs.writeFileSync(path.join(DATA, "feeds.json"), JSON.stringify(o));
const code = (port, token = TOKEN, name = "laptop") => ntshare.shareCode({ name, url: `http://127.0.0.1:${port}`, token });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test("adding the laptop from its code: a wrong token is refused, an asleep laptop is kept for later", async () => {
  write({ ninjatrader: { url: `http://127.0.0.1:${pcPort}` } });
  await assert.rejects(feeds.addOtherNinjaTrader(code(relayPort, ntshare.newShareToken())), /refused that code/);
  const asleep = await feeds.addOtherNinjaTrader(code(9, TOKEN, "old-laptop"));
  assert.equal(asleep.answering, false);
  feeds.removeOtherNinjaTrader("http://127.0.0.1:9");
  const r = await feeds.addOtherNinjaTrader(code(relayPort));
  assert.deepEqual(r, { name: "laptop", url: `http://127.0.0.1:${relayPort}`, answering: true });
  const saved = JSON.parse(fs.readFileSync(path.join(DATA, "feeds.json"), "utf8"));
  assert.equal(saved.ninjatrader.url, `http://127.0.0.1:${pcPort}`, "the PC's own stays");
  assert.equal(saved.ninjatrader.others.length, 1);
  const shown = await feeds.otherNinjaTraders();
  assert.deepEqual(shown, [{ name: "laptop", url: `http://127.0.0.1:${relayPort}`, answering: true }]);
  assert.ok(!JSON.stringify(shown).includes(TOKEN), "the token is never shown again");
});

test("the PC's own NinjaTrader comes first while it has prices", async () => {
  pc.fresh = true;
  laptop.fresh = true;
  await wait(250);
  const s = await feeds.ninjaTraderStatus();
  assert.equal(s.connected, true);
  assert.equal(s.via, null);
});

test("logged in on the laptop instead: the charts follow it", async () => {
  pc.fresh = false; // still open on the PC, but the login moved to the laptop
  laptop.fresh = true;
  await wait(2300); // the status is kept 2 seconds
  const s = await feeds.ninjaTraderStatus();
  assert.equal(s.connected, true);
  assert.equal(s.via, "laptop");
  laptop.seen.length = 0;
  await feeds.ninjaTraderQuote("NQ");
  assert.ok(laptop.seen.some((u) => u.startsWith("/quote")), "quotes come from the laptop");
});

test("NinjaTrader closed on the PC: straight to the laptop", async () => {
  write({ ninjatrader: { url: "http://127.0.0.1:9", others: [{ name: "laptop", url: `http://127.0.0.1:${relayPort}`, token: TOKEN }] } });
  laptop.seen.length = 0;
  const q = await feeds.ninjaTraderQuote("NQ");
  assert.equal(q.last, 21000);
  await wait(2100);
  assert.equal((await feeds.ninjaTraderStatus()).via, "laptop");
});

test("the cloud copy takes the PC's list, with no NinjaTrader of its own", () => {
  write({});
  assert.equal(feeds.adoptOthers([{ name: "laptop", url: `http://127.0.0.1:${relayPort}`, token: TOKEN }]), true);
  const saved = JSON.parse(fs.readFileSync(path.join(DATA, "feeds.json"), "utf8"));
  assert.equal(saved.ninjatrader.local, false);
  assert.equal(saved.ninjatrader.others[0].name, "laptop");
  assert.equal(feeds.hasNinjaTrader(), true);
  assert.equal(feeds.adoptOthers([{ name: "laptop", url: `http://127.0.0.1:${relayPort}`, token: TOKEN }]), false, "nothing new");
  assert.equal(feeds.adoptOthers([]), true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(DATA, "feeds.json"), "utf8")).ninjatrader, undefined);
  assert.equal(feeds.hasNinjaTrader(), false);
});

test("people you let in never reach it", async () => {
  const people = await import("../lib/people.js");
  write({ ninjatrader: { local: false, others: [{ name: "laptop", url: `http://127.0.0.1:${relayPort}`, token: TOKEN }] } });
  await people.runAs({ id: "x", guest: true }, async () => {
    assert.equal(feeds.hasNinjaTrader(), false);
    assert.equal((await feeds.ninjaTraderStatus()).setUp, false);
  });
});
