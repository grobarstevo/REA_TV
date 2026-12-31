// NinjaTrader busy loading history answers slowly for a while. That must not show as BRIDGE OFF,
// and a chart's live refresh must not swap to Yahoo's delayed prices and back. NinjaTrader closed
// (connection refused) is off at once, as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.QT_TIMEOUT_MS = "200";
process.env.QT_NT_TIMEOUT_MS = "200";
process.env.QT_NT_HEALTH_MS = "200";
process.env.QT_NT_STATUS_MS = "0"; // no two-second memo here: every check asks
process.env.QT_NT_GRACE_MS = "1500";
process.env.QT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qt-steady-"));
fs.writeFileSync(path.join(process.env.QT_DATA_DIR, "feeds.json"), JSON.stringify({ ninjatrader: { url: "http://127.0.0.1:8789" } }));

const NT = "127.0.0.1:8789";
const MON = Date.UTC(2026, 10, 2) / 1000;
let start = MON + 14 * 3600; // the first candle of both stand-ins
let mode = "ok"; // ok | slow (answers after the timeout) | loading (504 from the add-on) | closed
const yahooAsked = [];
let yahooLater = 0; // seconds: the delayed candles moved on by this much
// Waits until the caller gives up, like an add-on whose threads are all busy. (The timeout's own
// timer doesn't keep Node running; a real server does, and the timer here stands in for it.)
const hang = (signal) =>
  new Promise((_, reject) => {
    const alive = setTimeout(() => {}, 10000);
    const stop = () => (clearTimeout(alive), reject(signal.reason));
    if (signal.aborted) return stop();
    signal.addEventListener("abort", stop, { once: true });
  });
globalThis.fetch = async (url, opts = {}) => {
  const u = new URL(url);
  if (u.host === NT) {
    if (mode === "closed") throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
    if (mode === "slow") return hang(opts.signal);
    if (mode === "loading" && u.pathname !== "/health")
      return Response.json({ error: "NinjaTrader took too long to load NQ 03-27. Is your data connection on?" }, { status: 504 });
    if (u.pathname === "/health") return Response.json({ ok: true, app: "QuantTerminalBridge" });
    if (u.pathname === "/bars") {
      const step = Number(u.searchParams.get("value")) * 60;
      const count = Math.min(Number(u.searchParams.get("count")), 400);
      const bars = Array.from({ length: count }, (_, i) => [start + i * step, 21000 + i, 21002 + i, 20999 + i, 21001 + i, 10]);
      return Response.json({ instrument: "NQ 03-27", type: "minute", value: step / 60, bars });
    }
    return Response.json({ error: "Unknown path" }, { status: 404 });
  }
  if (u.host === "query1.finance.yahoo.com") {
    yahooAsked.push(u.pathname);
    const ts = Array.from({ length: 60 }, (_, i) => start + yahooLater + i * 300);
    return Response.json({
      chart: { result: [{ meta: { gmtoffset: -18000 }, timestamp: ts, indicators: { quote: [{ open: ts.map(() => 25000), high: ts.map(() => 25010), low: ts.map(() => 24990), close: ts.map(() => 25005), volume: ts.map(() => 7) }] } }] },
    });
  }
  return new Response("not mocked", { status: 404 });
};
const P = await import("../lib/providers.js");
const F = await import("../lib/feeds.js");
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 10; // a fresh bar count each time, so no answer comes from the short cache
const live = () => P.getCandles("NQ1!", "5m", n++, { live: true });

test("NinjaTrader busy loading history stays on, marked busy, for up to half a minute", async () => {
  mode = "ok";
  assert.equal((await F.ninjaTraderStatus()).connected, true);
  mode = "slow";
  const s = await F.ninjaTraderStatus();
  assert.equal(s.connected, true, "a slow answer isn't BRIDGE OFF");
  assert.equal(s.busy, true);
  mode = "loading"; // the add-on answers health, its history load says 504
  assert.equal((await F.ninjaTraderStatus()).busy, undefined);
  assert.equal((await F.ninjaTraderStatus()).connected, true);
});

test("a live refresh while NinjaTrader is busy fails quietly instead of swapping to Yahoo", async () => {
  mode = "ok";
  assert.equal((await live()).provider, "NinjaTrader");
  yahooAsked.length = 0;
  for (const m of ["slow", "loading"]) {
    mode = m;
    await assert.rejects(live(), /NinjaTrader/, m);
  }
  assert.equal(yahooAsked.length, 0, "Yahoo isn't asked for a live refresh while NinjaTrader is on");
  mode = "ok";
  assert.equal((await live()).provider, "NinjaTrader", "and the next refresh carries on");
});

test("a whole chart load still falls back to Yahoo, so a busy NinjaTrader never leaves a chart empty", async () => {
  mode = "loading";
  const r = await P.getCandles("NQ1!", "5m", n++);
  assert.equal(r.provider, "Yahoo (delayed)");
});

test("NinjaTrader closed is off at once, and live refreshes fall back to Yahoo", async () => {
  mode = "ok";
  await F.ninjaTraderStatus();
  mode = "closed";
  const s = await F.ninjaTraderStatus();
  assert.equal(s.connected, false);
  assert.match(s.reason, /isn't running/);
  assert.equal(F.ninjaTraderUp(), false);
  assert.equal((await live()).provider, "Yahoo (delayed)");
});

test("silent for longer than the grace period: off", async () => {
  mode = "ok";
  await F.ninjaTraderStatus();
  mode = "slow";
  assert.equal((await F.ninjaTraderStatus()).connected, true);
  await pause(1600);
  const s = await F.ninjaTraderStatus();
  assert.equal(s.connected, false);
  assert.match(s.reason, /didn't answer in time/);
  assert.equal((await live()).provider, "Yahoo (delayed)");
});

test("the feed test lists NinjaTrader without errors", async () => {
  mode = "ok";
  const probes = F.probes();
  assert.ok(probes["NinjaTrader (your add-on)"]);
  assert.equal(Object.keys(probes).some((k) => /Cloud API/.test(k)), false);
});

// Alerts: NinjaTrader busy skips a check (never judged on delayed prices), and the first check after
// the prices change source is skipped too, so live and delayed prices side by side can't fire one.
const { isMarketOpen } = await import("../public/lib/sessions.js");
test("alerts wait out a busy NinjaTrader and a change of source", { skip: !isMarketOpen("CME:NQ1!") && "CME is closed right now" }, async () => {
  const A = await import("../lib/alerts.js");
  const fired = [];
  const off = A.onFire((e) => fired.push(e));
  const a = A.add({ symbol: "CME:NQ1!", tf: "5m", conditions: [{ left: "close", op: ">", right: 1 }], trigger: "oncePerBar", quiet: true });
  // today's prices, because alerts wait on old ones: NinjaTrader's last candle, of 400, started 10 to 15
  // minutes ago, and Yahoo's last, of 60, is the one before it
  start = Math.floor(Date.now() / 300e3) * 300 - 600 - 399 * 300;
  yahooLater = 339 * 300;
  const step = async (m) => {
    mode = m;
    await pause(450); // past the short cache for NinjaTrader charts
    await A.evaluate();
  };
  try {
    await step("ok");
    assert.equal(fired.length, 1, "fires on NinjaTrader's prices");
    yahooAsked.length = 0;
    await step("slow");
    assert.equal(fired.length, 1);
    assert.equal(yahooAsked.length, 0, "a busy NinjaTrader doesn't send alerts to the delayed prices");
    await F.ninjaTraderStatus(); // still within the grace period: on
    mode = "closed";
    await F.ninjaTraderStatus(); // closed: off at once
    await step("closed");
    assert.equal(fired.length, 1, "the first check on the delayed prices only takes note of them");
    await step("closed");
    assert.equal(fired.length, 1, "a delayed candle older than the one it fired on doesn't fire it again");
    yahooLater = 341 * 300; // and now the one after it
    await pause(4000); // past the cache for delayed charts
    await step("closed");
    assert.equal(fired.length, 2, "the next new candle counts as usual");
  } finally {
    off();
    A.remove(a.id);
  }
});
