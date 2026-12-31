// Yahoo's delayed futures charts (NQ=F) held against the candles of the contract they're on
// (NQH27.CME), with a fake Yahoo: the faults are the ones found in its real data in December 2026.
import { test } from "node:test";
import assert from "node:assert/strict";

const { nyOffsetSeconds, sessionStart, BAR_ANCHORS } = await import("../public/lib/sessions.js");
const ny = (s) => {
  const t = Date.parse(`${s}:00Z`) / 1000;
  return t - nyOffsetSeconds(t);
};
const mid = (t) => 7100 + 10 * Math.sin(t / 9000);
const candle = (t, by = 0) => ({ time: t, open: mid(t) + by, high: mid(t) + by + 3, low: mid(t) + by - 3, close: mid(t + 300) + by, volume: 1000 });
// 5-minute candles from one New York time to another, 5 PM to 6 PM left out
const list = (from, to, by = 0) => {
  const out = [];
  for (let t = ny(from); t < ny(to); t += 300) if (t < sessionStart(t, BAR_ANCHORS.cme) + 23 * 3600) out.push(candle(t, by));
  return out;
};
const answers = {}; // "ES=F 5m" -> { bars, name } or a status
const asked = [];
globalThis.fetch = async (url) => {
  const u = new URL(url);
  const symbol = decodeURIComponent(u.pathname.split("/").at(-1));
  const interval = u.searchParams.get("interval");
  if (u.host === "query1.finance.yahoo.com" && u.pathname.includes("/chart/")) asked.push(`${symbol} ${interval}`);
  const a = answers[`${symbol} ${interval}`];
  if (!a) return new Response(JSON.stringify({ chart: { result: null, error: { description: "No data found" } } }), { status: 404 });
  const col = (k) => a.bars.map((b) => b[k]);
  const quote = { open: col("open"), high: col("high"), low: col("low"), close: col("close"), volume: col("volume") };
  return Response.json({ chart: { result: [{ meta: { shortName: a.name, exchangeTimezoneName: "America/New_York", gmtoffset: -18000, regularMarketTime: a.bars.at(-1).time + 200 }, timestamp: col("time"), indicators: { quote: [quote] } }] } });
};
const { joinNamed, yahooFront, outsideMinutes, getCandles } = await import("../lib/providers.js");

test("a contract change in the middle of a session: that session comes from the new contract", () => {
  // ES on 14 December 2026: the old contract, 64 points lower, until 4:30 AM Chicago
  const [open, change] = [ny("2026-12-13T18:00"), ny("2026-12-14T05:30")];
  const named = list("2026-12-09T18:00", "2026-12-15T12:00");
  const bars = named.map((b) => (b.time < change ? candle(b.time, -64) : b));
  const k = bars.findIndex((b) => b.time === change);
  bars[k] = { ...bars[k], open: bars[k].open - 64, low: bars[k].low - 64 };
  const out = joinNamed(bars, named);
  assert.deepEqual(out.filter((b) => b.time >= open), named.filter((b) => b.time >= open));
  assert.deepEqual(out.filter((b) => b.time < open), bars.filter((b) => b.time < open), "the days on the old contract stay");
  assert.ok(Math.max(...out.map((b) => b.high - b.low)) < 10);
});

test("candles that lack trades are filled in, a spike or another contract isn't taken over, and the newest is left", () => {
  const named = list("2026-12-14T18:00", "2026-12-16T12:00");
  const at = (s) => named.findIndex((b) => b.time === ny(s));
  const bars = named.map((b) => ({ ...b }));
  const [short, none, spike] = [at("2026-12-15T08:30"), at("2026-12-15T10:00"), at("2026-12-15T11:00")];
  bars[short] = { ...bars[short], open: bars[short].low + 1, high: bars[short].low + 2 };
  const theirs = named.map((b, i) => (i === spike ? { ...b, high: b.high + 90 } : b));
  const have = bars.filter((b, i) => i !== none);
  assert.deepEqual(joinNamed(have, theirs), named);
  // the newest candle still moves: whatever the other says about it
  const moving = [...have.slice(0, -1), { ...have.at(-1), high: have.at(-1).high - 1 }];
  assert.deepEqual(joinNamed(moving, theirs).at(-1), moving.at(-1));
  // on the old contract to the end, or a contract that has no such prices: nothing is touched
  for (const by of [-64, 900]) {
    const other = list("2026-12-14T18:00", "2026-12-16T12:00", by);
    assert.deepEqual(joinNamed(have, other), have);
  }
  assert.deepEqual(joinNamed([], named), []);
});

test("which contract a continuous chart is on, by Yahoo's name for it or CME's roll date", () => {
  const now = Date.UTC(2026, 11, 31);
  for (const [root, name, want] of [
    ["NQ", "Nasdaq 100 Mar 27", "NQH27.CME"],
    ["ES", "E-Mini S&P 500 Mar 27", "ESH27.CME"],
    ["GC", "Gold Feb 27", "GCG27.CMX"],
    ["MGC", "Micro Gold Futures,Feb-2027", "MGCG27.CMX"],
    ["CL", "Crude Oil Feb 27", "CLG27.NYM"],
    ["ZN", "10-Year T-Note Futures,Mar-2027", "ZNH27.CBT"],
    ["MNQ", "Micro E-mini Nasdaq-100 Index F", "MNQH27.CME"],
    ["RTY", undefined, "RTYH27.CME"],
    ["GC", "Gold", null],
  ])
    assert.equal(yahooFront(root, name, now), want, `${root} ${name}`);
  assert.equal(yahooFront("MES", "", Date.UTC(2029, 11, 31)), "MESH30.CME");
});

test("a delayed futures chart is checked with it, once in ten minutes; without it the chart comes as it was", async () => {
  // (Yahoo's own clock: candles up to now)
  const end = Math.floor(Date.now() / 300000) * 300 - 1200;
  const bars = Array.from({ length: 400 }, (_, i) => candle(end - (399 - i) * 300));
  const cut = bars.map((b, i) => (i === 300 ? { ...b, high: b.high - 2.5 } : b));
  const all = (r) => r.candles.map((b) => [b.time, b.high]);
  const want = (l) => l.map((b) => [b.time, b.high]);
  answers["ES=F 5m"] = { bars: cut, name: "E-Mini S&P 500 Mar 27" };
  answers["ESH27.CME 5m"] = { bars, name: "E-Mini S&P 500 Mar 27" };
  assert.deepEqual(all(await getCandles("CME:ES1!", "5m", 400)), want(bars));
  await getCandles("CME:ES1!", "5m", 399);
  assert.deepEqual(asked, ["ES=F 5m", "ESH27.CME 5m", "ES=F 5m"]);
  // bigger ones built from them too
  answers["ES=F 60m"] = answers["ES=F 5m"];
  const ten = await getCandles("CME:ES1!", "10m", 150);
  assert.ok(ten.candles.length > 100);
  // no such contract there
  answers["GC=F 5m"] = { bars: cut, name: "Gold Feb 27" };
  assert.deepEqual(all(await getCandles("CME:GC1!", "5m", 400)), want(cut));
  // a named contract's own chart asks for nothing else
  const n = asked.length;
  await getCandles("CME:ESH2027", "5m", 400);
  assert.deepEqual(asked.slice(n), ["ESH27.CME 5m"]);
});

test("the candle guard gets the minutes of the contract NinjaTrader is on", async () => {
  const end = Math.floor(Date.now() / 60000) * 60 - 3600;
  answers["NQH27.CME 1m"] = { bars: Array.from({ length: 300 }, (_, i) => candle(end - (299 - i) * 60)), name: "Nasdaq 100 Mar 27" };
  const got = await outsideMinutes("NQ 03-27");
  assert.equal(got.length, 300);
  assert.equal(got.last, end + 60);
  const n = asked.length;
  await outsideMinutes("NQ 03-27");
  // NinjaTrader 8.1 writes the month's name, and every month is known by it
  assert.deepEqual(await outsideMinutes("NQ MAR27"), got);
  assert.equal(asked.length, n, "kept for a few minutes");
  for (const name of ["", null, "NQ", "NQ 13-27", "XX 03-27", "NQ1!", "NQ ABC27", "NQ ARA27"]) assert.equal(outsideMinutes(name), null);
});
