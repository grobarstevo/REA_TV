// The ICT indicators (custom/ict-killzones.js, custom/smt-divergence.js) on candles whose answers
// are known: zones and the midnight open on New York time in winter and summer, the opening gaps,
// and highs and lows one market makes and the other doesn't.
import { test } from "node:test";
import assert from "node:assert/strict";
import { compute, registerIndicator, indicatorProblems, withSession } from "../public/lib/indicators.js";
import { nyOffsetSeconds, sessionOf, isMarketOpen } from "../public/lib/sessions.js";

const ict = (await import("../custom/ict-killzones.js")).default;
const smt = (await import("../custom/smt-divergence.js")).default;
registerIndicator({ ...ict, id: "custom:ict-killzones" });
registerIndicator({ ...smt, id: "custom:smt-divergence" });
const NQ = "CME:NQ1!";
const run = (id, bars, params = {}, pair = null, symbol = NQ) => withSession(sessionOf(symbol), () => compute(id, bars, params), { symbol, pair });
// 2027-01-12 09:30 in New York as UTC seconds
const ny = (y, m, d, h, min = 0) => {
  const t = Date.UTC(y, m - 1, d, h, min) / 1000;
  return t - nyOffsetSeconds(t + 5 * 3600);
};
// CME bars from a to b, only while the market is open; price(t) for each
const cme = (a, b, step, price) => {
  const out = [];
  for (let t = a; t < b; t += step) if (isMarketOpen(NQ, t * 1000)) out.push({ time: t, open: price(t), high: price(t) + 2, low: price(t) - 2, close: price(t), volume: 1 });
  return out;
};

test("both pass the indicator checks", () => {
  assert.deepEqual(indicatorProblems(ict), []);
  assert.deepEqual(indicatorProblems(smt), []);
});

for (const [name, y, m, d] of [["winter", 2027, 1, 12], ["summer", 2027, 7, 13]])
  test(`killzones and the midnight open on New York time, ${name}`, () => {
    const from = ny(y, m, d - 1, 18),
      to = ny(y, m, d, 16, 30);
    const bars = cme(from, to, 300, (t) => 20000 + (t - from) / 300);
    const { shapes, midnightOpen } = run("custom:ict-killzones", bars, { dayGaps: 0, weekGaps: 0 });
    const box = (n) => shapes.boxes.find((b) => b.name === n);
    assert.deepEqual([box("Asia").from, box("Asia").to], [ny(y, m, d - 1, 20), ny(y, m, d, 0)]);
    assert.deepEqual([box("London").from, box("London").to], [ny(y, m, d, 2), ny(y, m, d, 5)]);
    assert.deepEqual([box("NY AM").from, box("NY AM").to], [ny(y, m, d, 8, 30), ny(y, m, d, 11)]);
    assert.deepEqual([box("NY PM").from, box("NY PM").to], [ny(y, m, d, 13, 30), ny(y, m, d, 16)]);
    const inLondon = bars.filter((b) => b.time >= box("London").from && b.time < box("London").to);
    assert.equal(box("London").top, Math.max(...inLondon.map((b) => b.high)));
    assert.equal(box("London").bottom, Math.min(...inLondon.map((b) => b.low)));
    const mid = bars.find((b) => b.time === ny(y, m, d, 0));
    assert.equal(midnightOpen[bars.length - 1], mid.open);
    assert.ok(Number.isNaN(midnightOpen[bars.indexOf(mid) - 1]));
    const line = shapes.lines.find((l) => l.from === mid.time);
    assert.equal(line.p1, mid.open);
  });

test("each part switches off, a zone can run past midnight, and an hourly chart has gaps only", () => {
  const from = ny(2027, 1, 11, 18);
  const bars = cme(from, ny(2027, 1, 12, 12), 300, () => 20000);
  const off = run("custom:ict-killzones", bars, { asia: "No", london: "No", nyam: "No", nypm: "No", midnight: "No", dayGaps: 0, weekGaps: 0 }).shapes;
  assert.deepEqual([off.boxes.length, off.lines.length, off.labels.length], [0, 0, 0]);
  const late = run("custom:ict-killzones", bars, { asiaFrom: 2000, asiaTo: 200, london: "No", nyam: "No", midnight: "No" }).shapes.boxes.filter((b) => b.name === "Asia");
  assert.deepEqual(late.map((b) => [b.from, b.to]), [[ny(2027, 1, 11, 20), ny(2027, 1, 12, 2)]], "one box, not two");
  assert.equal(run("custom:ict-killzones", cme(from, from + 86400, 3600, () => 1)).shapes.boxes.length, 0);
});

test("opening gaps: daily from the 5 PM close to the 6 PM open, weekly over the weekend, only on CME", () => {
  const jumps = [ny(2027, 1, 12, 17), ny(2027, 1, 13, 17), ny(2027, 1, 16, 0)]; // Tuesday, Wednesday, the weekend
  const bars = cme(ny(2027, 1, 12, 9), ny(2027, 1, 17, 20), 900, (t) => 20000 + 10 * jumps.filter((j) => t >= j).length);
  const gaps = run("custom:ict-killzones", bars, { zoneDays: 1, asia: "No", london: "No", nyam: "No", nypm: "No", midnight: "No" }).shapes;
  const of = (n) => gaps.labels.filter((l) => l.text === n).length;
  assert.deepEqual([of("NDOG"), of("NWOG")], [1, 1], "a day with no gap draws none: of the last two only Wednesday's moved");
  const week = gaps.boxes.at(-1);
  assert.deepEqual([week.from, week.bottom, week.top], [ny(2027, 1, 17, 18), 20020, 20030]);
  assert.ok(gaps.lines.some((l) => l.p1 === 20025), "its middle");
  assert.equal(run("custom:ict-killzones", bars, {}, null, "BINANCE:BTCUSDT").shapes.labels.filter((l) => /OG/.test(l.text)).length, 0);
});

test("SMT: a higher high in one and a lower high in the other, and the same for lows", () => {
  const T = ny(2026, 1, 13, 9, 30); // past: every bar has closed
  const zig = (points) => {
    const out = [];
    for (let i = 0; i + 1 < points.length; i++) for (let k = 0; k < 6; k++) out.push(points[i] + ((points[i + 1] - points[i]) * k) / 6);
    return out.map((v, i) => ({ time: T + i * 300, open: v, high: v + 1, low: v - 1, close: v, volume: 1 }));
  };
  const a = zig([100, 120, 105, 125, 90, 110, 95]); // highs 120 → 125, lows 105 → 90
  const b = zig([50, 60, 52, 58, 53, 57, 54]); // highs 60 → 58, lows 52 → 53
  const pair = { symbol: "CME:ES1!", bars: b };
  const { shapes } = run("custom:smt-divergence", a, {}, pair);
  assert.deepEqual(shapes.lines.map((l) => [l.p1, l.p2]), [[121, 126], [104, 89]]);
  assert.deepEqual(shapes.labels.map((l) => [l.text, l.position]), [["SMT ES", "above"], ["SMT ES", "below"]]);
  assert.equal(run("custom:smt-divergence", a, {}, { symbol: "CME:ES1!", bars: a }).shapes.lines.length, 0, "moving together: nothing");
  assert.equal(run("custom:smt-divergence", a).shapes.lines.length, 0, "the other market isn't loaded yet");
  // nothing from the future: the second high shows only once 3 bars after it have closed
  const top = a.findIndex((x) => x.high === 126);
  assert.equal(run("custom:smt-divergence", a.slice(0, top + 3), {}, pair).shapes.lines.length, 0);
  assert.equal(run("custom:smt-divergence", a.slice(0, top + 4), {}, pair).shapes.lines.length, 1);
  assert.equal(run("custom:smt-divergence", a, { show: 1 }, pair).shapes.lines.length, 1);
  // for alerts: on the bar that confirms it, and on the live bar right after it
  const at = (r, k) => r[k].map((v, i) => (v ? i : -1)).filter((i) => i >= 0);
  const all = run("custom:smt-divergence", a, {}, pair);
  assert.deepEqual([at(all, "bearish"), at(all, "bullish").length], [[top + 3], 1]);
  assert.deepEqual(at(run("custom:smt-divergence", a.slice(0, top + 5), {}, pair), "bearish"), [top + 3, top + 4]);
  assert.ok(run("custom:smt-divergence", a).bearish.every(Number.isNaN), "nothing to say without the other market");
});

test("SMT compares with the right market", () => {
  const p = (s, w) => smt.pairSymbol(s, { with: w });
  assert.deepEqual([p("CME:NQ1!"), p("CME:MNQH2027", "Auto"), p("CME:ES1!"), p("CME:GC1!"), p("CME:NQ1!", "YM")], ["CME:ES1!", "CME:MES1!", "CME:NQ1!", "CME:SI1!", "CME:YM1!"]);
  assert.equal(p("CME:NQ1!", "NQ"), null);
  assert.equal(p("BINANCE:BTCUSDT"), null);
  assert.equal(p("CME:ZB1!"), null);
});

test("an alert on SMT gets the other market's candles, at the alert's own symbol", async () => {
  process.env.QT_DATA_DIR ||= (await import("node:fs")).mkdtempSync((await import("node:path")).join((await import("node:os")).tmpdir(), "qt-ict-"));
  const { pairOf } = await import("../lib/alerts.js");
  const asked = [];
  const load = async (s) => (asked.push(s), { candles: [{ time: 1 }] });
  assert.deepEqual(await pairOf({ indicators: { a: { id: "ema", params: {} }, b: { id: "custom:smt-divergence", params: { with: "Auto" } } } }, "CME:MNQ1!", load), { symbol: "CME:MES1!", bars: [{ time: 1 }] });
  assert.equal(await pairOf({ indicators: { a: { id: "ema", params: {} } } }, "CME:NQ1!", load), null);
  assert.equal(await pairOf({}, "CME:NQ1!", load), null);
  assert.deepEqual(asked, ["CME:MES1!"]);
});
