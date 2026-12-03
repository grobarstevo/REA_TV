// The rest of my TradingView scripts (pine/README.md), rewritten: each checked against its Pine
// script's rules on NQ-like bars.
import { test } from "node:test";
import assert from "node:assert/strict";
import { compute, registerIndicator, indicatorProblems, ta } from "../public/lib/indicators.js";

const load = async (file) => {
  const def = (await import(`../custom/${file}.js`)).default;
  registerIndicator({ ...def, id: `custom:${file}` });
  return def;
};
// NQ-like 5-minute bars on the 0.25 tick, trending and turning
function nqBars(count = 2500, step = 300, seed = 11) {
  let s = seed,
    price = 21000;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const q = (v) => Math.round(v * 4) / 4;
  return Array.from({ length: count }, (_, i) => {
    const o = price,
      c = q(o + 6 * Math.sin(i / 90) + (rnd() - 0.5) * 30);
    price = c;
    return { time: 1_790_000_000 + i * step, open: o, high: q(Math.max(o, c) + rnd() * 12), low: q(Math.min(o, c) - rnd() * 12), close: c, volume: Math.round(500 + rnd() * 1500) };
  });
}
const nq = nqBars();
const total = (a) => a.reduce((s, x) => s + x, 0);
const defaults = (def) => Object.fromEntries(def.inputs.map((i) => [i.key, i.default]));
const close = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(b));

test("ADX and DI: the script's own smoothing from zero, ADX the 14-bar average of DX, threshold 20", async () => {
  const def = await load("adx-di");
  assert.deepEqual(indicatorProblems(def), []);
  assert.deepEqual(defaults(def), { len: 14, th: 20 });
  const r = compute("custom:adx-di", nq, {});
  assert.equal(r.diPlus[0], 100, "Pine's nz(close[1]) makes the first bar's range its high, all of it up-move");
  // the smoothing, written out once more
  let str = 0, sp = 0;
  for (let i = 1; i < 60; i++) {
    const b = nq[i], pb = nq[i - 1];
    const tr = Math.max(b.high - b.low, Math.abs(b.high - pb.close), Math.abs(b.low - pb.close));
    const up = b.high - pb.high, down = pb.low - b.low;
    if (i === 1) { str = nq[0].high; sp = nq[0].high; }
    str += tr - str / 14;
    sp += (up > down ? Math.max(up, 0) : 0) - sp / 14;
    assert.ok(close(r.diPlus[i], (sp / str) * 100), `DI+ at ${i}`);
  }
  for (let i = 400; i < 420; i++) {
    const dx = (k) => (Math.abs(r.diPlus[k] - r.diMinus[k]) / (r.diPlus[k] + r.diMinus[k])) * 100;
    let s = 0;
    for (let k = i - 13; k <= i; k++) s += dx(k);
    assert.ok(close(r.adx[i], s / 14), `ADX at ${i}`);
  }
  assert.ok(r.threshold.every((v) => v === 20));
});

test("Chandelier Exit: a ratcheting ATR stop, Buy and Sell where it flips, alerts on closed bars", async () => {
  const def = await load("chandelier-exit");
  assert.deepEqual(indicatorProblems(def), []);
  assert.deepEqual([defaults(def).length, defaults(def).mult, defaults(def).useClose, defaults(def).awaitBarConfirmation], [22, 3, "Yes", "Yes"]);
  const r = compute("custom:chandelier-exit", nq, {});
  const atr = ta.atr(nq, 22), hc = ta.highest(nq.map((b) => b.close), 22);
  let flips = 0;
  for (let i = 30; i < nq.length; i++) {
    const up = Number.isFinite(r.longStop[i]);
    assert.notEqual(up, Number.isFinite(r.shortStop[i]), "one stop at a time");
    if (up && Number.isFinite(r.longStop[i - 1]) && nq[i - 1].close > r.longStop[i - 1])
      assert.ok(r.longStop[i] >= r.longStop[i - 1], "the long stop only rises while price holds above it");
    if (up && !Number.isFinite(r.longStop[i - 1])) {
      flips++;
      assert.equal(r.buy[i], 1);
      assert.ok(nq[i].close > r.shortStop[i - 1], "a buy closes above the last short stop");
    }
    if (up) assert.ok(r.longStop[i] >= hc[i] - 3 * atr[i] - 1e-9, "never below highest close minus 3 ATR");
  }
  assert.ok(flips > 5);
  assert.equal(total(r.buy) + total(r.sell), total(r.dirChange));
  assert.equal(r.shapes.labels.length, total(r.buy) + total(r.sell) + (r.dirChange.at(-1) ? 0 : 0));
  assert.ok(r.shapes.labels.every((l) => (l.text === "Buy" ? l.position === "below" : l.position === "above")));
  assert.equal(r.fills.length, 2, "shading on");
  // the forming bar doesn't alert until it closes
  const live = nq.slice(0, 1200).map((b) => ({ ...b }));
  const T = Math.floor(Date.now() / 1000);
  live.forEach((b, i) => (b.time = T - (live.length - 1 - i) * 300 - 10));
  const lr = compute("custom:chandelier-exit", live, {});
  assert.equal(lr.dirChange.at(-1), 0);
});

test("Supertrend: the up line in an up-trend, the down line in a down-trend, flips on a close through the last band", async () => {
  const def = await load("supertrend-kivanc");
  assert.deepEqual(indicatorProblems(def), []);
  assert.deepEqual([defaults(def).periods, defaults(def).source, defaults(def).multiplier, defaults(def).changeATR], [10, "hl2", 3, "Yes"]);
  const r = compute("custom:supertrend-kivanc", nq, {});
  let checked = 0;
  for (let i = 20; i < nq.length; i++) {
    if (Number.isFinite(r.dn[i - 1]) && !Number.isFinite(r.dn[i])) {
      assert.ok(nq[i].close > r.dn[i - 1], "turns up on a close above the previous down band");
      assert.equal(r.buy[i], 1);
      checked++;
    }
    if (Number.isFinite(r.up[i - 1]) && Number.isFinite(r.up[i])) assert.ok(nq[i].close >= r.up[i - 1], "stays up while the close holds the band");
  }
  assert.ok(checked >= 3);
  assert.equal(total(r.change), total(r.buy) + total(r.sell));
  const sma = compute("custom:supertrend-kivanc", nq, { changeATR: "No" });
  assert.notDeepEqual(sma.up, r.up, "the other ATR method gives other bands");
});

test("Simple Moving Averages: ten of them, coloured by the close above or below", async () => {
  const def = await load("smas");
  assert.deepEqual(indicatorProblems(def), []);
  const d = defaults(def);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((k) => d[`len${k}`]), [20, 50, 100, 150, 200, 250, 300, 400, 500, 600]);
  const r = compute("custom:smas", nq, {});
  const s20 = ta.sma(nq.map((b) => b.close), 20);
  assert.deepEqual(r.sma1, s20);
  for (let i = 700; i < 720; i++) {
    assert.equal(r.lineColors.sma1[i], nq[i].close >= r.sma1[i] ? "#2196f3" : "#ff9800");
    assert.equal(r.lineColors.sma10[i], nq[i].close >= r.sma10[i] ? "#4caf50" : "#ff5252");
  }
  assert.deepEqual(def.outputs.map((o) => o.lineWidth), [1, 2, 1, 1, 4, 1, 2, 1, 1, 4]);
});

test("LinReg Candles: each price's 11-bar regression, green when the close beats the open", async () => {
  const def = await load("linreg-candles");
  assert.deepEqual(indicatorProblems(def), []);
  const r = compute("custom:linreg-candles", nq, {});
  const lr = (k) => ta.linreg(nq.map((b) => b[k]), 11, 0);
  assert.deepEqual(r.candles.close, lr("close"));
  assert.deepEqual(r.candles.high, lr("high"));
  for (let i = 20; i < 40; i++) assert.equal(r.candles.colors[i], r.candles.open[i] < r.candles.close[i] ? "#4caf50" : "#ff5252");
  assert.deepEqual(r.signal, ta.sma(lr("close"), 11));
});

test("CM MACD: a simple-average signal line, 4-colour histogram, lime/red MACD and dots at crosses", async () => {
  const def = await load("cm-macd");
  assert.deepEqual(indicatorProblems(def), []);
  const r = compute("custom:cm-macd", nq, {});
  const c = nq.map((b) => b.close);
  const macd = ta.ema(c, 12).map((v, i) => v - ta.ema(c, 26)[i]);
  const signal = ta.sma(macd, 9);
  for (let i = 100; i < 160; i++) {
    assert.ok(close(r.macd[i], macd[i]) && close(r.signal[i], signal[i]));
    const h = macd[i] - signal[i], h1 = macd[i - 1] - signal[i - 1];
    const want = h > h1 && h > 0 ? "#00bcd4" : h < h1 && h > 0 ? "#2196f3" : h < h1 && h <= 0 ? "#ff5252" : h > h1 && h <= 0 ? "#880e4f" : "#ffeb3b";
    assert.equal(r.colors[i], want, `histogram colour at ${i}`);
    assert.equal(r.lineColors.macd[i], macd[i] >= signal[i] ? "#00e676" : "#ff5252");
    const crossed = Math.sign(h) !== Math.sign(h1) && h !== 0;
    assert.equal(Number.isFinite(r.cross[i]), crossed, `dot at ${i}`);
    if (crossed) assert.equal(r.cross[i], r.signal[i], "the dot sits on the signal line");
  }
  const off = compute("custom:cm-macd", nq, { histColorChange: "No", sh: "No" });
  assert.ok(off.colors.every((x) => x === "#787b86") && off.hist.every((v) => Number.isNaN(v)));
});

test("STC: two smoothed stochastics of the 26/50 MACD, alerts on turns above 75 and below 25", async () => {
  const def = await load("stc");
  assert.deepEqual(indicatorProblems(def), []);
  assert.deepEqual(defaults(def), { length: 12, fastLength: 26, slowLength: 50, factor: 0.5 });
  const r = compute("custom:stc", nq, {});
  const v = r.stc.slice(100);
  assert.ok(v.every((x) => x >= 0 && x <= 100), "stays between 0 and 100");
  assert.ok(Math.max(...v) > 95 && Math.min(...v) < 5, "and swings across the range");
  for (let i = 100; i < nq.length; i++) {
    assert.equal(r.red[i], r.stc[i - 3] <= r.stc[i - 2] && r.stc[i - 2] > r.stc[i - 1] && r.stc[i] > 75 ? 1 : 0);
    assert.equal(r.lineColors.stc[i].startsWith("rgba(76"), r.stc[i] > r.stc[i - 1]);
  }
  assert.ok(total(r.red) > 0 && total(r.green) > 0);
  assert.equal(r.fills[0].a, "lower");
});

test("SOTT: the stochastic smoothed by VIDYA (+1000) and its OTT two bars back, with cross alerts", async () => {
  const def = await load("sott");
  assert.deepEqual(indicatorProblems(def), []);
  assert.deepEqual([defaults(def).periodK, defaults(def).smoothK, defaults(def).length, defaults(def).percent], [500, 200, 2, 0.5]);
  const long = nqBars(4000, 300, 5);
  const r = compute("custom:sott", long, {});
  assert.ok(r.k.slice(0, 499).every((x) => x === 1000), "no stochastic before 500 bars: VIDYA stays at 0");
  assert.ok(r.k.slice(1500).every((x) => x > 1000 && x < 1100));
  assert.equal(r.ott[0], 0, "nz(OTT[2]) on the first bars");
  for (let i = 1500; i < long.length; i++) {
    const over = r.k[i] > r.ott[i] && r.k[i - 1] <= r.ott[i - 1];
    assert.equal(r.crossover[i], over ? 1 : 0, `bar ${i}`);
  }
  assert.ok(total(r.crossover) > 0 && total(r.crossunder) > 0);
  assert.ok(r.support.every((x) => Number.isNaN(x)), "support line off");
});

test("Ripster EMA Clouds: clouds 1-3 between EMA pairs of hl2, coloured by which is on top", async () => {
  const def = await load("ripster-ema-clouds");
  assert.deepEqual(indicatorProblems(def), []);
  const d = defaults(def);
  assert.deepEqual([d.short1, d.long1, d.short2, d.long2, d.short3, d.long3, d.short4, d.long4, d.short5, d.long5], [8, 9, 5, 12, 34, 50, 72, 89, 180, 200]);
  assert.deepEqual([d.cloud1, d.cloud2, d.cloud3, d.cloud4, d.cloud5, d.showLine, d.source], ["Yes", "Yes", "Yes", "No", "No", "No", "hl2"]);
  const r = compute("custom:ripster-ema-clouds", nq, {});
  assert.equal(r.fills.length, 3, "three clouds");
  const hl2 = nq.map((b) => (b.high + b.low) / 2);
  assert.deepEqual(r.fills[2].a, ta.ema(hl2, 34));
  assert.deepEqual(r.fills[2].b, ta.ema(hl2, 50));
  for (let i = 300; i < 320; i++) assert.equal(r.fills[0].colors[i], r.fills[0].a[i] >= r.fills[0].b[i] ? "rgba(3,97,3,0.55)" : "rgba(136,14,79,0.55)");
  assert.ok(r.s1.every((v) => Number.isNaN(v)), "no lines unless asked");
  const lines = compute("custom:ripster-ema-clouds", nq, { showLine: "Yes", leading: 3 });
  assert.equal(lines.l3[400], ta.ema(hl2, 50)[397], "the leading offset moves it forward");
});

test("Rolling POC: the busiest row of a 40-bar profile, smoothed, with its profile drawn on the right", async () => {
  const def = await load("rolling-poc");
  assert.deepEqual(indicatorProblems(def), []);
  const r = compute("custom:rolling-poc", nq, {});
  const n = nq.length;
  for (let i = 100; i < n; i++) {
    assert.ok(r.poc[i] <= r.rangeHigh[i] + 30 && r.poc[i] >= r.rangeLow[i] - 30, "inside (or near) the 40-bar range");
    assert.equal(r.crossOver[i], nq[i].close > r.poc[i] && nq[i - 1].close <= r.poc[i - 1] ? 1 : 0);
  }
  const { boxes, lines } = r.shapes;
  assert.equal(boxes.length, 15, "15 rows");
  const yellow = boxes.filter((b) => b.fill === "#ffeb3b");
  assert.equal(yellow.length, 1, "one POC row");
  assert.ok(boxes.every((b) => b.to === nq[n - 1].time + 37 * 300), "37 bars right of the last bar");
  const widest = boxes.reduce((a, b) => (b.to - b.from > a.to - a.from ? b : a));
  assert.equal(widest, yellow[0], "the POC row is the widest");
  const rawPoc = lines[0].p1;
  assert.equal(rawPoc, (yellow[0].top + yellow[0].bottom) / 2, "the POC line is the middle of the busiest row");
  // with volume left out (Price Profile), rows count bars instead
  const price = compute("custom:rolling-poc", nq, { ptype: "Price Profile" });
  assert.notDeepEqual(price.poc.slice(100), r.poc.slice(100));
  assert.ok(total(r.cross) > 0 && r.fills.length === 1 && r.fills[0].colorsA.length === n);
});
