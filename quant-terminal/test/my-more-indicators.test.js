// The rest of my TradingView scripts (pine/README.md), rewritten: each checked against its Pine
// script's rules on NQ-like bars.
import { test } from "node:test";
import assert from "node:assert/strict";
import { compute, registerIndicator, indicatorProblems, ta, withSession, periodKey } from "../public/lib/indicators.js";
import { nyOffsetSeconds } from "../public/lib/sessions.js";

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

// CME-like 5-minute NQ bars on the 0.25 tick: Sunday 6pm to Friday 5pm New York, with the daily
// 5pm-6pm break, from `from` until `to` (UTC seconds).
function cmeBars(from, to, seed = 5) {
  let s = seed,
    price = 21000;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const q = (v) => Math.round(v * 4) / 4;
  const out = [];
  for (let t = from; t < to; t += 300) {
    const ny = t + nyOffsetSeconds(t);
    const h = (((ny % 86400) + 86400) % 86400) / 3600,
      dow = new Date(ny * 1000).getUTCDay();
    if ((h >= 17 && h < 18) || dow === 6 || (dow === 5 && h >= 17) || (dow === 0 && h < 18)) continue;
    const o = price,
      c = q(o + 4 * Math.sin(out.length / 400) + (rnd() - 0.5) * 24);
    price = c;
    out.push({ time: t, open: o, high: q(Math.max(o, c) + rnd() * 8), low: q(Math.min(o, c) - rnd() * 8), close: c, volume: Math.round(400 + rnd() * 2000) });
  }
  return out;
}
const cme = (id, bars, params, ctx = {}) => withSession("cme", () => compute(id, bars, params), { symbol: "CME:NQ1!", ...ctx });
// Bars grouped into CME periods: [{ key, open, high, low, time }], oldest first.
function periods(bars, period) {
  const out = [];
  for (const b of bars) {
    const k = period === "quarter" ? periodKey(b.time, "month", "cme").replace(/-(\d+)$/, (_, m) => `-q${Math.floor(m / 3)}`) : periodKey(b.time, period, "cme");
    const g = out[out.length - 1];
    if (g && g.key === k) {
      g.high = Math.max(g.high, b.high);
      g.low = Math.min(g.low, b.low);
      g.close = b.close;
    } else out.push({ key: k, time: b.time, open: b.open, high: b.high, low: b.low, close: b.close });
  }
  return out;
}

test("Key Levels: opens and previous highs and lows on CME sessions, daily bars further back, merged names", async () => {
  const def = await load("key-levels");
  assert.deepEqual(indicatorProblems(def), []);
  const d = defaults(def);
  assert.deepEqual(
    [d.displayStyle, d.merge, d.distance, d.dailyOpen, d.dailyRange, d.mondayRange, d.weeklyRange, d.monthlyMid, d.quarterlyRange, d.quarterlyMid, d.yearlyRange, d.intraOpen, d.london],
    ["Standard", "Yes", 30, "Yes", "No", "Yes", "Yes", "Yes", "No", "Yes", "No", "No", "No"],
  );
  // from mid-December to a Monday morning in March (the week's first session)
  const all = cmeBars(Date.UTC(2025, 11, 15) / 1000, Date.UTC(2026, 2, 16, 15) / 1000);
  const chart = all.slice(-3000);
  const daily = periods(all, "day").map((x) => ({ time: x.time, open: x.open, high: x.high, low: x.low, close: x.close }));
  const by = (r) => Object.fromEntries(r.shapes.labels.map((l) => [l.text, l]));
  const priceOf = (r, name) => r.shapes.labels.find((l) => l.text.split(" / ").includes(name))?.price;

  // the chart alone, starting part-way through March's first session: no monthly, quarterly or
  // yearly levels, since it doesn't reach their start
  const own = cme("custom:key-levels", all.slice(-2900), {});
  assert.equal(periodKey(all.at(-2900).time, "day", "cme"), periodKey(all.at(-2901).time, "day", "cme"));
  const names = own.shapes.labels.flatMap((l) => l.text.split(" / "));
  assert.ok(names.includes("Daily Open") && names.includes("Weekly Open") && names.includes("Prev Week High"));
  assert.ok(!names.some((x) => /Month|Quarter|Year/.test(x)), names.join(", "));

  // with the daily bars every default level is there, at the full history's prices
  const r = cme("custom:key-levels", chart, {}, { daily });
  const [month, prevMonth] = periods(all, "month").reverse();
  const [week, prevWeek] = periods(all, "week").reverse();
  const year = periods(all, "year").at(-1),
    quarter = periods(all, "quarter").at(-1),
    day = periods(all, "day").at(-1);
  assert.equal(priceOf(r, "Monthly Open"), month.open);
  assert.equal(priceOf(r, "Prev Month High"), prevMonth.high);
  assert.equal(priceOf(r, "Prev Month Low"), prevMonth.low);
  assert.equal(priceOf(r, "Prev Month Mid"), (prevMonth.high + prevMonth.low) / 2);
  assert.equal(priceOf(r, "Quarterly Open"), quarter.open);
  assert.equal(priceOf(r, "Yearly Open"), year.open);
  assert.equal(priceOf(r, "Current Year Mid"), (year.high + year.low) / 2);
  assert.equal(priceOf(r, "Prev Week High"), prevWeek.high);
  assert.equal(priceOf(r, "Prev Week Mid"), (prevWeek.high + prevWeek.low) / 2);
  assert.equal(priceOf(r, "Monday High"), day.high, "on the week's first session, Monday's range is today's");
  assert.equal(priceOf(r, "Prev Quarter Mid"), undefined, "the history starts part-way through last quarter");
  assert.equal(week.time, day.time, "this is the week's first session");
  assert.equal(week.open, day.open);
  // the weekly and daily opens are one price: one name, in the weekly colour, as the script merges them
  const merged = by(r)["Weekly Open / Daily Open"];
  assert.ok(merged, Object.keys(by(r)).join(" | "));
  assert.equal(merged.color, "#fffcbc");
  const apart = cme("custom:key-levels", chart, { merge: "No" }, { daily });
  assert.ok(by(apart)["Weekly Open"] && by(apart)["Daily Open"]);
  assert.equal(apart.shapes.lines.length, r.shapes.lines.length, "merging joins names, not lines");
  // lines from where the level formed to 30 bars past the last bar, names at their right end
  const last = chart.at(-1).time;
  assert.ok(r.shapes.lines.every((l) => l.to === last + 30 * 300 && l.p1 === l.p2 && l.width === 1 && l.style === "solid"));
  assert.equal(r.shapes.lines.find((l) => l.p1 === month.open).from, month.time);
  assert.ok(r.shapes.labels.every((l) => l.time === last + 30 * 300 && l.position === "center" && l.size === "normal"));
  // shorthand names, and the sessions and 4-hour levels when they're on
  const more = cme("custom:key-levels", chart, { globalShort: "Yes", intraOpen: "Yes", intraRange: "Yes", london: "Yes", newYork: "Yes", asia: "Yes" }, { daily });
  const short = more.shapes.labels.flatMap((l) => l.text.split(" / "));
  for (const x of ["DO", "WO", "MO", "PMH", "YO", "4H-O", "P-4H-H", "Lon-H", "NY-O", "AS-L", "MDAY-M"]) assert.ok(short.includes(x), x);
  const h4 = periods(all, "4h");
  assert.equal(priceOf(more, "4H-O"), h4.at(-1).open);
  assert.equal(priceOf(more, "P-4H-H"), h4.at(-2).high);
  // the hidden daily open, for alerts
  assert.ok(r.dayOpen.at(-1) === day.open && Number.isNaN(r.dayOpen[0]));
});

test("Dynamic S/R: higher-timeframe pivots without look-ahead, kept by touches, strength and spacing", async () => {
  const def = await load("dynamic-sr");
  assert.deepEqual(indicatorProblems(def), []);
  const d = defaults(def);
  assert.deepEqual([d.pivotLeft, d.pivotRight, d.minTouches, d.touchPct, d.strong, d.spacingPct, d.maxPerTF, d.lineWidth, d.extend, d.labelEvery], [10, 10, 4, 0.2, "Yes", 0.5, 4, 2, "Right", 30]);
  const n = nq.length,
    e = n - 1,
    T = nq.map((b) => b.time);
  // the 15-minute candles' pivot highs, written out once more: each counts from the 5-minute bar its candle closes on
  const candles = [];
  nq.forEach((b, i) => {
    const k = Math.floor(b.time / 900);
    const c = candles.at(-1);
    if (c && c.k === k) {
      c.h = Math.max(c.h, b.high);
      c.end = i;
    } else candles.push({ k, h: b.high, end: i });
  });
  const ph = ta.pivothigh(candles.map((c) => c.h), 10, 10);
  const seen = (i) => {
    let k = -1;
    while (k + 1 < candles.length && candles[k + 1].end <= i) k++;
    return k < 0 ? NaN : ph[k];
  };
  const levels = [];
  for (let i = 0; i < 500; i++) {
    const v = seen(e - i);
    if (Number.isFinite(v) && !levels.includes(v)) levels.push(v);
  }
  const raw = compute("custom:dynamic-sr", nq, { raw: "Yes", maxPerTF: 20 });
  const now = (r, color) => r.shapes.lines.filter((l) => l.to === T[e] && l.color === color).map((l) => l.p1);
  const RED80 = "rgba(255,82,82,0.8)";
  assert.deepEqual(now(raw, RED80), levels.reverse().slice(0, 20), "every 15m pivot high of the last 500 bars, oldest first");
  // with the filters: at least 4 touches within 0.20%, 2 of them strong, levels 0.5% apart
  const r = compute("custom:dynamic-sr", nq, {});
  const atr = ta.atr(nq, 14);
  const lastLines = r.shapes.lines.filter((l) => l.to === T[e]);
  assert.ok(lastLines.length > 0, "some levels pass on these bars");
  for (const l of lastLines) {
    let t = 0,
      s = 0;
    for (let i = 0; i < 500; i++) {
      const j = e - i,
        thr = l.p1 * 0.002;
      if (Math.abs(nq[j].high - l.p1) <= thr || Math.abs(nq[j].low - l.p1) <= thr) {
        t++;
        if (i >= 2 && Math.abs(nq[j + 2].close - nq[j].close) > atr[j] * 0.5) s++;
      }
    }
    assert.ok(t >= 4 && s >= 2, `${l.p1}: ${t} touches, ${s} strong`);
    for (const o of lastLines) if (o !== l && o.color === l.color) assert.ok(Math.abs(o.p1 - l.p1) / Math.max(o.p1, l.p1) >= 0.005);
    assert.ok(l.extend === "right" && l.width === 2 && l.from === T[e - 500]);
  }
  for (const color of new Set(lastLines.map((l) => l.color))) assert.ok(lastLines.filter((l) => l.color === color).length <= 4);
  // what TradingView keeps: the newest 500 lines and 500 labels, labels on every 30th bar
  assert.ok(r.shapes.lines.length <= 500 && r.shapes.labels.length <= 500);
  assert.ok(r.shapes.labels.every((l) => T.indexOf(l.time) % 30 === 0 && /^(15m|30m|1H|4H) [RS]$/.test(l.text)));
  // on a 1-hour chart the 15m and 30m levels are left out
  const hourly = compute("custom:dynamic-sr", nqBars(2500, 3600), {});
  assert.ok(hourly.shapes.labels.every((l) => /^(1H|4H)/.test(l.text)));
});

test("Liquidity Zones: volume-filtered pivot zones one ATR deep, Active, Tested or Taken, with the panel", async () => {
  const def = await load("liquidity-zones");
  assert.deepEqual(indicatorProblems(def), []);
  const d = defaults(def);
  assert.deepEqual([d.pivotLen, d.maxZones, d.volFilter, d.opacity, d.panelPos], [10, 10, "Mid", 70, "Top Right"]);
  const n = nq.length,
    T = nq.map((b) => b.time);
  const atr = ta.atr(nq, 200);
  for (const filter of ["Mid", "Off"]) {
    const r = compute("custom:liquidity-zones", nq, { volFilter: filter });
    const { boxes, labels } = r.shapes;
    assert.ok(boxes.length > 0 && boxes.length <= 10, `${filter}: ${boxes.length} zones`);
    const states = labels.filter((l) => l.position === "center");
    boxes.forEach((b, z) => {
      const pivotBar = T.indexOf(b.from),
        made = pivotBar + 8;
      assert.equal(b.to, T[made], "8 bars wide");
      const isHigh = b.bottom === nq[pivotBar].high;
      assert.ok(isHigh || b.top === nq[pivotBar].low, "the zone sits on the pivot");
      assert.ok(Math.abs(b.top - b.bottom - atr[made]) < 1e-9, "one ATR(200) deep, from when it formed");
      // its state, worked out again from the bars since
      let state = "Active";
      for (let i = made; i < n; i++) {
        if (isHigh ? nq[i].close > b.top : nq[i].close < b.bottom) {
          state = "Taken";
          break;
        }
        if (nq[i].high > b.bottom && nq[i].low < b.top) state = "Tested";
      }
      assert.equal(states[z].text.split("\n")[0], state);
      assert.ok(states[z].text.endsWith(`$${(isHigh ? b.bottom : b.top).toFixed(2)}`));
    });
    // the panel's counts and nearest zones, and the hidden outputs alerts use
    const rows = r.panel.rows;
    assert.equal(rows[0][0].text, "EDO LIQUIDITY ZONES");
    const count = (w) => states.filter((l) => l.text.startsWith(w)).length;
    assert.deepEqual([rows[1][1].text, rows[2][1].text, rows[3][1].text], [count("Active"), count("Tested"), count("Taken")].map(String));
    // the nearest resistance: the lowest bottom of the high zones not yet taken
    const highs = boxes.filter((b, z) => !states[z].text.startsWith("Taken") && b.bottom === nq[T.indexOf(b.from)].high);
    const nearest = Math.min(...highs.map((b) => b.bottom));
    if (highs.length) {
      assert.equal(r.nearestRes.at(-1), nearest);
      assert.equal(rows[5][0].text, `$${nearest.toFixed(2)}`);
    } else assert.equal(rows[5][0].text, "—");
  }
  // with the Mid filter no zone can form before the 500-bar volume deviation exists
  const mid = compute("custom:liquidity-zones", nq, {});
  assert.ok(mid.shapes.boxes.every((b) => T.indexOf(b.from) + 8 >= 506));
});

test("Watermark: symbol and timeframe, the daily 150 MA position and the daily ATR from daily bars", async () => {
  const def = await load("watermark");
  assert.deepEqual(indicatorProblems(def), []);
  const all = cmeBars(Date.UTC(2025, 5, 2) / 1000, Date.UTC(2026, 2, 16, 15) / 1000, 9);
  const chart = all.slice(-3000);
  const days = periods(all, "day");
  const daily = days.map((x) => ({ time: x.time, open: x.open, high: x.high, low: x.low, close: x.close }));
  const text = (r) => r.panel.rows.map((row) => row[0].text);
  // before the daily bars arrive, the 150-day average isn't known: no row rather than a wrong one
  assert.deepEqual(text(cme("custom:watermark", chart, {})), ["NQ1!, 5m"]);
  const r = cme("custom:watermark", chart, { showATR: "Yes" }, { daily });
  const closes = days.map((x) => x.close);
  const ma = closes.slice(-150).reduce((a, b) => a + b, 0) / 150;
  assert.ok(Math.abs(r.dailyMA.at(-1) - ma) < 1e-6);
  const atr = ta.atr(days, 14).at(-1);
  const pct = (atr / closes.at(-1)) * 100;
  assert.deepEqual(text(r), [
    "NQ1!, 5m",
    `ATR (Daily): ${+atr.toFixed(2)} (${+pct.toFixed(2)}%) ${pct >= 6 ? "🔴" : pct >= 3 ? "🟡" : "🟢"}`,
    chart.at(-1).close > ma ? "Above Daily 150 MA 🟢" : "Below Daily 150 MA 🔴",
  ]);
  assert.deepEqual([r.panel.position, r.panel.plain, r.panel.rows[0][0].size, r.panel.rows[0][0].color], ["top_left", true, "huge", "rgba(164,167,180,0.7)"]);
  // the script's timeframe names
  const tfOf = (step) => text(withSession(null, () => compute("custom:watermark", nqBars(300, step), { showMA: "No" }), { symbol: "CME:NQ1!" }))[0];
  assert.deepEqual([300, 900, 3600, 5400, 14400, 86400].map(tfOf), ["NQ1!, 5m", "NQ1!, 15m", "NQ1!, 1H", "NQ1!, 1H", "NQ1!, 4H", "NQ1!, 1D"]);
});
