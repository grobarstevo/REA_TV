// HTF Power of Three builds the trading day's candle (on CME futures 6pm to 5pm New York, Sunday
// evening opening Monday's), and the ORB is always the NY stock exchange's first 15 minutes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { compute, htfCandles, nyOpeningRange, withSession, INDICATORS } from "../public/lib/indicators.js";

const utc = (s) => Date.parse(`${s}Z`) / 1000;
const bar = (t, o, h, l, c) => ({ time: t, open: o, high: h, low: l, close: c, volume: 1 });
// 1-hour bars from start for n hours, price rising by 1 each hour.
const hourly = (start, n) => Array.from({ length: n }, (_, i) => bar(utc(start) + i * 3600, 100 + i, 100.5 + i, 99.5 + i, 100.2 + i));

test("the PO3 daily candle on futures runs 6pm to 5pm New York; Sunday evening opens Monday's", () => {
  // Sunday 30 Nov 2026 23:00 UTC (6pm EST) to Tuesday: Monday's candle starts Sunday evening.
  const bars = hourly("2026-11-30T23:00:00", 30);
  const days = withSession("cme", () => htfCandles(bars, "1D", 3));
  assert.equal(days.length, 2);
  assert.equal(days[0].start, utc("2026-11-30T23:00:00"), "Sunday 6pm New York opens Monday's candle");
  assert.equal(days[1].start, utc("2026-12-01T23:00:00"), "the next opens Monday 6pm New York");
  assert.equal(days[0].open, 100);
  assert.equal(days[0].close, 100.2 + 23);
  assert.equal(days[0].high, 100.5 + 23);
});

test("PO3 on crypto uses the UTC day, and 4-hour candles follow the session", () => {
  const bars = hourly("2026-12-01T20:00:00", 8);
  assert.equal(htfCandles(bars, "1D", 5)[1].start, utc("2026-12-02T00:00:00"));
  const fourH = withSession("cme", () => htfCandles(hourly("2026-12-01T23:00:00", 8), "4H", 5));
  assert.deepEqual(fourH.map((c) => new Date(c.start * 1000).toISOString().slice(11, 16)), ["23:00", "03:00"], "6pm and 10pm New York");
  const out = withSession("cme", () => compute("po3", bars, { count: 2 }));
  assert.equal(out.po3.candles.length, 2);
  assert.equal(out.po3.tf, "1D");
});

test("the ORB is 9:30 to 9:45 New York in winter and in summer, whatever else", () => {
  const fiveMin = (start, n) => Array.from({ length: n }, (_, i) => bar(utc(start) + i * 300, 100 + i, 101 + i, 99 + i, 100 + i));
  // Winter: 9:30 New York is 14:30 UTC. Bars from 14:00 UTC.
  const w = fiveMin("2026-12-02T14:00:00", 24);
  const rw = nyOpeningRange(w);
  const at = (b, s) => b.findIndex((x) => x.time === utc(s));
  assert.ok(Number.isNaN(rw.high[at(w, "2026-12-02T14:40:00")]), "not finished at 9:40");
  const i = at(w, "2026-12-02T14:45:00");
  assert.equal(rw.high[i], 101 + 8, "highest of the 14:30, 14:35 and 14:40 bars");
  assert.equal(rw.low[i], 99 + 6);
  assert.equal(rw.breaks[i], true);
  // Summer: 9:30 New York is 13:30 UTC.
  const s = fiveMin("2026-07-01T13:00:00", 24);
  const rs = nyOpeningRange(s);
  assert.equal(rs.high[at(s, "2026-07-01T13:45:00")], 101 + 8);
});

test("the ORB carries on until the next one, and labels its lines on the price scale", () => {
  const bars = Array.from({ length: 12 * 30 }, (_, i) => bar(utc("2026-12-02T14:30:00") + i * 300, 100, 101, 99, 100));
  const r = compute("orbny", bars, {});
  const next = bars.findIndex((b) => b.time === utc("2026-12-03T14:30:00"));
  assert.equal(r.high[next - 1], 101, "still yesterday's range overnight");
  const def = INDICATORS.find((d) => d.id === "orbny");
  assert.deepEqual(def.outputs.map((o) => [o.label, o.axisLabel]), [["ORB High", true], ["ORB Low", true]]);
});
