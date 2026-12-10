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

// 5-minute NQ bars over a CME evening: the 5pm to 6pm New York break leaves an hour's gap.
const withBreak = () => {
  const out = [];
  // Tuesday 1 Dec 2026, 4:50pm and 4:55pm New York (21:50, 21:55 UTC), then from 6pm (23:00 UTC) to Wednesday 11am
  for (const t of ["2026-12-01T21:50:00", "2026-12-01T21:55:00"]) out.push(bar(utc(t), 100, 101, 99, 100));
  for (let t = utc("2026-12-01T23:00:00"); t < utc("2026-12-02T16:00:00"); t += 300) out.push(bar(t, 100, t === utc("2026-12-02T14:35:00") ? 110 : 101, 99, 100));
  return out;
};

test("a chart whose first bars straddle the daily break still gets its ORB", () => {
  const bars = withBreak();
  assert.ok(bars[1].time - bars[0].time === 300 && bars[2].time - bars[1].time > 900, "the gap is where the chart's history starts");
  const r = compute("orbny", bars.slice(1), {}); // history starting just before the break
  const i = bars.slice(1).findIndex((b) => b.time === utc("2026-12-02T14:45:00"));
  assert.equal(r.high[i], 110, "9:30 to 9:45 New York, the 9:35 bar's high included");
});

test("the ORB says so on charts that can't show exactly 9:30 to 9:45", () => {
  const every = (sec) => Array.from({ length: 200 }, (_, i) => bar(utc("2026-12-02T12:00:00") + i * sec, 100, 101, 99, 100));
  assert.throws(() => compute("orbny", every(1800), {}), /15 minutes or less/);
  assert.throws(() => compute("orbny", every(600), {}), /fit 9:30 to 9:45 exactly/);
  assert.throws(() => compute("orbny", every(120), {}), /fit 9:30 to 9:45 exactly/);
  for (const sec of [60, 180, 300, 900]) assert.doesNotThrow(() => compute("orbny", every(sec), {}), `${sec / 60} minutes`);
});

test("the ORB is the same whatever time zone the computer is set to", async () => {
  const { execFileSync } = await import("node:child_process");
  const here = JSON.stringify(compute("orbny", withBreak(), {}));
  const script = `import("${new URL("../public/lib/indicators.js", import.meta.url).href}").then(({ compute }) => process.stdout.write(JSON.stringify(compute("orbny", ${JSON.stringify(withBreak())}, {}))))`;
  for (const TZ of ["Asia/Tokyo", "Europe/Belgrade", "America/Los_Angeles", "UTC"])
    assert.equal(execFileSync(process.execPath, ["-e", script], { env: { ...process.env, TZ }, encoding: "utf8" }), here, TZ);
});
