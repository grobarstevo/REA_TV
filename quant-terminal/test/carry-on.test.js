// NinjaTrader open while its data connection is down: its charts carry on with Yahoo's delayed candles
// and say so, the bridge button knows, and alerts wait when even those are old. A fake NinjaTrader and
// a fake Yahoo, on a Wednesday the market is open.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.QT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qt-carry-"));
process.env.QT_NT_STATUS_MS = "0";
fs.writeFileSync(path.join(process.env.QT_DATA_DIR, "feeds.json"), JSON.stringify({ ninjatrader: { url: "http://127.0.0.1:8789" } }));
const T0 = Date.UTC(2027, 1, 10, 16, 0) / 1000; // 11 AM New York
mock.timers.enable({ apis: ["Date"], now: T0 * 1000 });
const clock = () => Math.floor(Date.now() / 1000);

const price = (t) => 21000 + 20 * Math.sin(t / 4000) + 5 * Math.sin(t / 300);
const START = Date.UTC(2027, 1, 8, 23, 0) / 1000; // Monday 6 PM New York
const closed = (t) => (((t - START) % 86400) + 86400) % 86400 >= 23 * 3600;
const candles = (step, upto) => {
  const out = [];
  for (let t = START; t < upto; t += step) {
    if (closed(t)) continue;
    const marks = [];
    for (let x = t; x < Math.min(t + step, upto); x += 20) marks.push(price(x));
    out.push([t, marks[0], Math.max(...marks), Math.min(...marks), marks.at(-1), marks.length]);
  }
  return out;
};
let cut = Infinity; // when NinjaTrader lost its prices
let late = 900; // how far Yahoo is behind
globalThis.fetch = async (url) => {
  const u = new URL(url);
  const now = clock();
  if (u.host === "127.0.0.1:8789") {
    const instrument = "NQ MAR27"; // (as NinjaTrader 8.1 writes it)
    if (u.pathname === "/health") return Response.json({ ok: true, app: "QuantTerminalBridge", version: "1.3.2" });
    const upto = Math.min(now, cut);
    if (u.pathname === "/quote") return Response.json({ instrument, last: price(upto - 1), time: upto - 1 });
    const step = Number(u.searchParams.get("value")) * (u.searchParams.get("type") === "minute" ? 60 : 1);
    return Response.json({ instrument, bars: candles(step, upto).slice(-Number(u.searchParams.get("count"))) });
  }
  if (u.host === "query1.finance.yahoo.com") {
    const rows = candles(60, now - late);
    const col = (i) => rows.map((r) => r[i]);
    return Response.json({ chart: { result: [{ meta: { shortName: "Nasdaq 100 Mar 27", exchangeTimezoneName: "America/New_York", gmtoffset: -18000, regularMarketTime: now - late }, timestamp: col(0), indicators: { quote: [{ open: col(1), high: col(2), low: col(3), close: col(4), volume: col(5) }] } }] } });
  }
  return new Response("not mocked", { status: 404 });
};
const P = await import("../lib/providers.js");
const F = await import("../lib/feeds.js");
const { oldBy } = await import("../public/lib/sessions.js");
const chart = (tf = "5m", limit = 200, live = false) => P.getCandles("CME:NQ1!", tf, limit, { live });
const later = (s) => mock.timers.setTime(Date.now() + s * 1000);

test("a NinjaTrader that loses its prices: the chart carries on delayed, says so, and comes back live by itself", async () => {
  let r = await chart();
  assert.equal(r.provider, "NinjaTrader");
  assert.equal(r.last, undefined);
  assert.equal((await F.ninjaTraderStatus()).pricesSince, undefined);

  cut = clock();
  later(45 * 60);
  for (const [tf, limit, live] of [["1m", 200, false], ["5m", 200, false], ["5m", 5, true], ["1h", 30, false]]) {
    r = await chart(tf, limit, live);
    assert.equal(r.provider, "Yahoo (delayed)", tf);
    assert.ok(Math.abs(clock() - r.last - late) <= 120, `${tf}: the newest price is from ${clock() - r.last} s ago`);
    assert.ok(r.candles.at(-1).time > cut - 3600 && r.candles.at(-1).time <= r.last);
    assert.equal(r.candles.length, limit === 200 ? 200 : r.candles.length);
    assert.match(r.notes.join(" "), /NinjaTrader is open but isn't getting prices/);
    assert.doesNotMatch(r.notes.join(" "), /Live from your NinjaTrader/);
    assert.equal(oldBy("CME:NQ1!", r.last), 0, "15 minutes late is how it is: alerts go on");
  }
  // the candles after the cut are the market's
  r = await chart("5m", 200);
  const want = new Map(candles(300, clock()).map((b) => [b[0], b]));
  for (const b of r.candles.filter((x) => x.time + 300 <= r.last - 60)) assert.deepEqual([b.high, b.low, b.close], want.get(b.time).slice(2, 5), new Date(b.time * 1000).toISOString());
  assert.equal((await F.ninjaTraderStatus()).pricesSince, cut - 1, "the bridge button knows");

  // Yahoo stands still as well: the chart says how old it is, and alerts wait
  late += 35 * 60;
  later(35 * 60);
  r = await chart("5m", 200);
  assert.ok(oldBy("CME:NQ1!", r.last) >= 1200, `${clock() - r.last}`);
  // a chart in seconds has nothing to go on with, and says so too
  r = await chart("30s", 100);
  assert.equal(r.provider, "NinjaTrader");
  assert.ok(oldBy("CME:NQ1!", r.last) >= 1200);

  cut = Infinity;
  later(70);
  r = await chart("5m", 200);
  assert.equal(r.provider, "NinjaTrader");
  assert.equal(r.last, undefined);
  await chart("30s", 100);
  assert.equal((await F.ninjaTraderStatus()).pricesSince, undefined);
});
