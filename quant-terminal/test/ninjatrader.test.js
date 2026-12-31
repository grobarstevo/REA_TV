// CME futures and the order book from your own NinjaTrader 8, through the add-on in ninjatrader/.
// A fake network stands in for the add-on here; test/ninjatrader-bridge.test.js runs the demo bridge.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.QT_TIMEOUT_MS = "300";
process.env.QT_NT_TIMEOUT_MS = "300";
process.env.QT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qt-nt-"));
const FILE = path.join(process.env.QT_DATA_DIR, "feeds.json");
let stamp = Date.now() / 1000;
function writeFeeds(obj) {
  if (obj == null) fs.rmSync(FILE, { force: true });
  else {
    fs.writeFileSync(FILE, JSON.stringify(obj));
    stamp += 5;
    fs.utimesSync(FILE, stamp, stamp);
  }
}

const NT = "127.0.0.1:8789";
const MON = Date.UTC(2026, 10, 2) / 1000; // Monday 2 Nov 2026
let ntDown = false;
let frontMonth = "03-27"; // the contract NinjaTrader calls the front month
let ntDemo = false;
const calls = [];
const yahooAsked = [];
globalThis.fetch = async (url, opts = {}) => {
  const u = new URL(url);
  calls.push({ host: u.host, path: u.pathname, q: Object.fromEntries(u.searchParams), headers: opts.headers || {} });
  if (u.host === NT) {
    if (ntDown) throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
    const instrument = u.searchParams.get("instrument") || `${u.searchParams.get("root")} ${frontMonth}`;
    if (u.pathname === "/health") return Response.json({ ok: true, app: "QuantTerminalBridge" });
    if (u.pathname === "/bars") {
      const type = u.searchParams.get("type");
      const step = type === "day" ? 86400 : Number(u.searchParams.get("value")) * (type === "minute" ? 60 : 1);
      const count = Math.min(Number(u.searchParams.get("count")), 400);
      const start = type === "day" ? MON - 60 * 86400 : MON + 14 * 3600;
      const bars = Array.from({ length: count }, (_, i) => [start + i * step, 21000 + i, 21002 + i, 20999 + i, 21001 + i, 10 + i]);
      return Response.json({ instrument, type, value: Number(u.searchParams.get("value")), bars, ...(ntDemo ? { demo: true } : {}) });
    }
    if (u.pathname === "/quote")
      return Response.json({ instrument, last: 21000.25, bid: 21000, ask: 21000.25, bidSize: 12, askSize: 9, time: MON });
    if (u.pathname === "/depth")
      return Response.json({
        instrument,
        tickSize: 0.25,
        // Out of order on purpose, with a bad row: the server sorts, cleans and trims.
        bids: [[20999.5, 7], [21000, 12], ["x", 3], [20999.75, 4]],
        asks: [[21000.5, 8], [21000.25, 9], [21000.75, 0]],
        last: 21000.25,
        time: MON,
      });
    return Response.json({ error: "Unknown path" }, { status: 404 });
  }
  if (u.host === "query1.finance.yahoo.com") {
    yahooAsked.push(decodeURIComponent(u.pathname.split("/").pop()));
    const ts = Array.from({ length: 60 }, (_, i) => MON + 14 * 3600 + i * 300);
    return Response.json({
      chart: { result: [{ meta: { gmtoffset: -18000 }, timestamp: ts, indicators: { quote: [{ open: ts.map(() => 25000), high: ts.map(() => 25010), low: ts.map(() => 24990), close: ts.map(() => 25005), volume: ts.map(() => 7) }] } }] },
    });
  }
  if (u.host === "api.massive.com" && u.pathname.startsWith("/futures/")) {
    const rows = Array.from({ length: 60 }, (_, i) => ({ window_start: (MON + 14 * 3600 + i * 300) * 1e9, open: 1, high: 2, low: 0.5, close: 1.5, volume: 3 })).reverse();
    return Response.json({ results: rows, status: "OK" });
  }
  return new Response("not mocked", { status: 404 });
};
const P = await import("../lib/providers.js");
const F = await import("../lib/feeds.js");
// (the last price is asked for beside each chart. The one here is newer than the candles, so the seconds
// are asked for too, and minutes: how far Yahoo can carry on)
const ntCalls = () => calls.filter((c) => c.host === NT && c.path !== "/quote" && !(c.q.value === "1" && c.q.count === "1500") && !(c.q.type === "second" && c.q.count !== "30"));

test("CME symbols beyond the index futures resolve, with TradingView's exchange names", async () => {
  for (const [typed, id] of [
    ["CL1!", "CME:CL1!"],
    ["NYMEX:CL1!", "CME:CL1!"],
    ["COMEX:GC1!", "CME:GC1!"],
    ["CBOT:ZN1!", "CME:ZN1!"],
    ["CBOT_MINI:YM1!", "CME:YM1!"],
    ["6E1!", "CME:6E1!"],
    ["M2K", "CME:M2K1!"],
    ["MGC1!", "CME:MGC1!"],
  ])
    assert.equal((await P.resolve(typed)).id, id, typed);
  assert.equal((await P.search("NYMEX:MCL"))[0].symbol, "CME:MCL1!");
});

test("with NinjaTrader on, CME charts come from it at the chart's own bar size", async () => {
  writeFeeds({ ninjatrader: { url: "http://127.0.0.1:8789" } });
  calls.length = 0;
  const r = await P.getCandles("NQ1!", "5m", 50);
  assert.equal(r.provider, "NinjaTrader");
  assert.equal(r.candles.length, 50);
  assert.ok(r.notes.includes("Live from your NinjaTrader connection, contract NQ 03-27. For your own screen only."), r.notes.join(" | "));
  assert.deepEqual(ntCalls()[0].q, { root: "NQ", type: "minute", value: "5", count: "50", merge: "plain" });
  await P.getCandles("CL1!", "4h", 30);
  assert.deepEqual(ntCalls()[1].q, { root: "CL", type: "minute", value: "240", count: "30", merge: "plain" });
  await P.getCandles("GC1!", "15s", 30);
  assert.deepEqual(ntCalls()[2].q, { root: "GC", type: "second", value: "15", count: "30", merge: "plain" });
  const n90 = await P.getCandles("NQ1!", "90m", 30);
  assert.deepEqual(ntCalls()[3].q, { root: "NQ", type: "minute", value: "90", count: "30", merge: "plain" });
  assert.equal(n90.provider, "NinjaTrader");
  const d = await P.getCandles("ES1!", "1D", 20);
  assert.deepEqual(ntCalls()[4].q, { root: "ES", type: "day", value: "1", count: "20", merge: "plain" });
  assert.equal(d.candles.at(-1).time % 86400, 0, "daily bars sit on UTC midnight");
  // (its last price here is months old, so Yahoo is asked whether the contract has newer ones)
  assert.ok(!calls.some((c) => c.host === "query1.finance.yahoo.com" && /=F$/.test(decodeURIComponent(c.path))), "Yahoo isn't asked for the chart when NinjaTrader answers");
});

test("weekly charts are built from NinjaTrader's daily bars, Monday to Monday", async () => {
  calls.length = 0;
  const r = await P.getCandles("NQ1!", "1W", 10); // 10 is the fewest bars a chart asks for
  const q = ntCalls()[0].q;
  assert.equal(q.type, "day");
  assert.ok(Number(q.count) >= 50, q.count);
  assert.ok(r.candles.length > 0 && r.candles.length <= 10);
  for (const b of r.candles) assert.equal(new Date(b.time * 1000).getUTCDay(), 1);
});

test("a contract pinned in feeds.json is asked for by name", async () => {
  writeFeeds({ ninjatrader: { contracts: { NQ: "NQ 06-27" } } });
  calls.length = 0;
  const r = await P.getCandles("NQ1!", "1m", 40);
  assert.deepEqual(ntCalls()[0].q, { instrument: "NQ 06-27", type: "minute", value: "1", count: "40", merge: "plain" });
  assert.ok(r.notes.some((n) => n.includes("contract NQ 06-27")), r.notes.join(" | "));
  writeFeeds({ ninjatrader: true });
});

test("NinjaTrader closed: index futures fall back to Polygon, the others to Yahoo, in plain words", async () => {
  ntDown = true;
  writeFeeds({ ninjatrader: true, polygon: { apiKey: "POLYTESTKEY" } });
  const nq = await P.getCandles("NQ1!", "5m", 41);
  assert.equal(nq.provider, `Polygon ${F.frontContract("NQ")}`);
  assert.ok(nq.notes.some((n) => n.startsWith("NinjaTrader isn't running, or its Quant Terminal add-on is off, so this chart uses Polygon")), nq.notes.join(" | "));
  calls.length = 0;
  const cl = await P.getCandles("CL1!", "5m", 42);
  assert.equal(cl.provider, "Yahoo (delayed)");
  assert.ok(!calls.some((c) => c.host === "api.massive.com"), "Polygon's contract code is only for the quarterly index futures");
  assert.ok(cl.notes.some((n) => /^Delayed 10 minutes or more/.test(n)), cl.notes.join(" | "));
  ntDown = false;
  writeFeeds({ ninjatrader: true });
});

test("the demo bridge's charts say they're practice data", async () => {
  ntDemo = true;
  const r = await P.getCandles("MES1!", "5m", 43);
  assert.ok(r.notes.some((n) => n.startsWith("PRACTICE DATA")), r.notes.join(" | "));
  ntDemo = false;
});

test("the order book comes back sorted best first, cleaned and trimmed", async () => {
  const d = await P.getDepth("CME_MINI:NQ1!", 2);
  assert.equal(d.instrument, "NQ 03-27");
  assert.deepEqual(d.bids, [[21000, 12], [20999.75, 4]]);
  assert.deepEqual(d.asks, [[21000.25, 9], [21000.5, 8]]);
  assert.equal(d.tickSize, 0.25);
  assert.equal(d.last, 21000.25);
  assert.equal(d.demo, false);
});

test("the order book says what it needs for other markets or without NinjaTrader", async () => {
  await assert.rejects(P.getDepth("BINANCE:BTCUSDT"), /CME futures/);
  writeFeeds(null);
  await assert.rejects(P.getDepth("NQ1!"), /needs NinjaTrader/);
  writeFeeds({ ninjatrader: true });
});

test("the tester's live spread reads NinjaTrader's bid and ask for CME futures", async () => {
  const s = await P.getSpread("ES1!");
  assert.equal(s.bid, 21000);
  assert.equal(s.ask, 21000.25);
  assert.match(s.source, /^NinjaTrader /);
});

test("NinjaTrader is only ever reached on this computer", async () => {
  writeFeeds({ ninjatrader: { url: "http://example.com:8789" } });
  assert.equal(F.hasNinjaTrader(), false);
  calls.length = 0;
  const r = await P.getCandles("NQ1!", "5m", 44);
  assert.equal(r.provider, "Yahoo (delayed)");
  assert.ok(!calls.some((c) => c.host.startsWith("example.com")));
  writeFeeds({ ninjatrader: { url: "http://localhost:9000" } });
  assert.equal(F.hasNinjaTrader(), true);
  writeFeeds({ ninjatrader: { enabled: false } });
  assert.equal(F.hasNinjaTrader(), false);
  writeFeeds(null);
});

test("alerts on CME futures get the quick checks only while NinjaTrader is on", async () => {
  const A = await import("../lib/alerts.js");
  writeFeeds({ ninjatrader: true });
  assert.equal(await A.isFastSymbol("CME:NQ1!"), true);
  assert.equal(await A.isFastSymbol("NQ1!"), true, "saved the way it was typed");
  assert.equal(await A.isFastSymbol("BINANCE:BTCUSDT"), false);
  writeFeeds(null);
  assert.equal(await A.isFastSymbol("CME:NQ1!"), false);
});

test("named contracts like GCG2026 and NQH2027 resolve, chart from NinjaTrader, and fall back to Yahoo's same contract", async () => {
  for (const [typed, id] of [["GCG2026", "CME:GCG2026"], ["COMEX:GCG2027", "CME:GCG2027"], ["NQH2027", "CME:NQH2027"], ["CME_MINI:MNQH2027", "CME:MNQH2027"], ["6EH2027", "CME:6EH2027"]])
    assert.equal((await P.resolve(typed)).id, id, typed);
  writeFeeds({ ninjatrader: true });
  calls.length = 0;
  const r = await P.getCandles("COMEX:GCG2027", "5m", 45);
  assert.equal(r.provider, "NinjaTrader");
  assert.equal(ntCalls()[0].q.instrument, "GC 02-27");
  assert.equal(r.contract, "GC 02-27");
  ntDown = true;
  yahooAsked.length = 0;
  const y = await P.getCandles("NQH2027", "5m", 46);
  assert.equal(y.provider, "Yahoo (delayed)");
  assert.deepEqual(yahooAsked, ["NQH27.CME"]);
  assert.equal(y.contract, "NQH2027");
  ntDown = false;
});

test("older contracts join NQ1!'s history plainly, like TradingView, unless feeds.json says otherwise", async () => {
  writeFeeds({ ninjatrader: true });
  calls.length = 0;
  await P.getCandles("NQ1!", "15m", 47);
  assert.equal(ntCalls()[0].q.merge, "plain");
  writeFeeds({ ninjatrader: { merge: "adjusted" } });
  calls.length = 0;
  await P.getCandles("NQ1!", "15m", 48);
  assert.equal(ntCalls()[0].q.merge, "adjusted");
  writeFeeds({ ninjatrader: true });
});

test("when NinjaTrader moves NQ1! to the next contract, the chart's contract changes with it", async () => {
  writeFeeds({ ninjatrader: true });
  frontMonth = "12-26";
  const before = await P.getCandles("NQ1!", "30m", 49);
  frontMonth = "03-27";
  await new Promise((r) => setTimeout(r, 800)); // past the 750 ms the server keeps a live chart
  const after = await P.getCandles("NQ1!", "30m", 49);
  assert.equal(before.contract, "NQ 12-26");
  assert.equal(after.contract, "NQ 03-27");
});

test("paper trading knows the contract size of a named contract", async () => {
  const { contractOf } = await import("../public/lib/contracts.js");
  assert.equal(contractOf("CME:GCG2027").pointValue, 100);
  assert.equal(contractOf("CME:MNQH2027").pointValue, 2);
  assert.equal(contractOf("US:AAPL"), null);
});
