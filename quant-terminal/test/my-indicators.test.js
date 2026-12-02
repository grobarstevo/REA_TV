// My TradingView indicators, rewritten: UT Bot (custom/ut-bot.js) against a line-by-line copy of the
// Pine script, the Clock + Bar Countdown + % Change panel, MSB-OB, Support & Resistance and SATS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { compute, registerIndicator, indicatorProblems, INDICATORS, atr, withSession, ta } from "../public/lib/indicators.js";

const ut = (await import("../custom/ut-bot.js")).default;
registerIndicator({ ...ut, id: "custom:ut-bot" });

// Prices that trend, chop and reverse.
const bars = Array.from({ length: 900 }, (_, i) => {
  const c = 100 + 12 * Math.sin(i / 23) + 3 * Math.sin(i / 4.1) + ((i * 7919) % 13) / 10;
  return { time: 1_790_000_000 + i * 300, open: c - 0.4, high: c + 0.9, low: c - 0.9, close: c, volume: 10 };
});

// The Pine script, as literally as JavaScript allows: iff(), nz(), na arithmetic.
function pineUtBot(b, keyvalue, atrperiod) {
  const nz = (v, d = 0) => (Number.isNaN(v) || v === undefined ? d : v);
  const xATR = atr(b, atrperiod);
  const stop = [],
    pos = [];
  for (let i = 0; i < b.length; i++) {
    const src = b[i].close,
      src1 = i ? b[i - 1].close : NaN,
      nLoss = keyvalue * xATR[i],
      p = nz(stop[i - 1], 0);
    const max = (x, y) => (Number.isNaN(x) || Number.isNaN(y) ? NaN : Math.max(x, y));
    const min = (x, y) => (Number.isNaN(x) || Number.isNaN(y) ? NaN : Math.min(x, y));
    stop[i] = src > p && src1 > p ? max(p, src - nLoss) : src < p && src1 < p ? min(p, src + nLoss) : src > p ? src - nLoss : src + nLoss;
    pos[i] = src1 < p && src > p ? 1 : src1 > p && src < p ? -1 : nz(pos[i - 1], 0);
  }
  const buy = b.map((x, i) => (i > 0 && x.close > stop[i] && b[i - 1].close <= stop[i - 1] ? 1 : 0));
  const sell = b.map((x, i) => (i > 0 && x.close < stop[i] && b[i - 1].close >= stop[i - 1] ? 1 : 0));
  return { stop, pos, buy, sell };
}

test("UT Bot follows the format, and its alert signals are hidden from the chart", () => {
  assert.deepEqual(indicatorProblems(ut), []);
  assert.deepEqual(ut.outputs.filter((o) => o.hidden).map((o) => o.label), ["UT BOT Buy", "UT BOT Sell"]);
  assert.deepEqual([ut.inputs[0].default, ut.inputs[1].default], [2, 1], "my settings are the defaults");
});

for (const [k, a] of [[2, 1], [2, 300], [3, 10]]) {
  test(`UT Bot ${k}/${a} matches the Pine script bar for bar`, () => {
    const ours = compute("custom:ut-bot", bars, { keyValue: k, atrPeriod: a, stopLine: "Show" }); // line shown to compare it
    const pine = pineUtBot(bars, k, a);
    assert.deepEqual(ours.buy, pine.buy);
    assert.deepEqual(ours.sell, pine.sell);
    bars.forEach((_, i) => {
      const v = Number.isFinite(ours.stopLong[i]) ? ours.stopLong[i] : ours.stopShort[i];
      if (pine.pos[i] !== 0 && Number.isFinite(pine.stop[i])) assert.ok(Math.abs(v - pine.stop[i]) < 1e-9, `stop at ${i}`);
    });
    // my 2/1 copy shows Sell labels only (the default); with both on, one label per signal
    assert.equal(ours.markers.length, pine.sell.reduce((s, x) => s + x, 0));
    const both = compute("custom:ut-bot", bars, { keyValue: k, atrPeriod: a, buyLabels: "Show", sellLabels: "Show" });
    assert.equal(both.markers.length, pine.buy.reduce((s, x) => s + x, 0) + pine.sell.reduce((s, x) => s + x, 0));
    assert.ok(ours.buy.some(Boolean) && ours.sell.some(Boolean), "it signals both ways on these prices");
  });
}

test("the clock panel knows the trading day's open (5pm Chicago on futures)", () => {
  const t0 = Date.parse("2026-12-01T22:00:00Z") / 1000; // 4pm Chicago: the last hour of Monday's session
  const h = Array.from({ length: 4 }, (_, i) => ({ time: t0 + i * 3600, open: 100 + i, high: 101 + i, low: 99 + i, close: 100.5 + i, volume: 1 }));
  const r = withSession("cme", () => compute("clockbar", h, {}));
  assert.equal(r.clockPanel.dayOpen, 101, "the bar at 5pm Chicago opened Tuesday's session");
  assert.equal(r.clockPanel.zone, "Chicago");
  assert.ok(INDICATORS.find((d) => d.id === "clockbar"));
});

test("pivots go to S5 and R5 with TradingView's Traditional formulas, all orange like my chart", async () => {
  const { INDICATORS: list } = await import("../public/lib/indicators.js");
  const def = list.find((d) => d.id === "pivots");
  assert.deepEqual(def.outputs.map((o) => o.key), ["r5", "r4", "r3", "r2", "r1", "p", "s1", "s2", "s3", "s4", "s5"]);
  assert.ok(def.outputs.every((o) => o.color === "#ff9800"));
  // Daily bars across two months: March's levels come from February.
  const days = Array.from({ length: 70 }, (_, i) => {
    const c = 100 + (i % 9);
    return { time: Date.UTC(2026, 1, 1) / 1000 + i * 86400, open: c, high: c + 3, low: c - 2, close: c + 1, volume: 1 };
  });
  const r = compute("pivots", days, { period: "month" });
  const feb = days.filter((b) => new Date(b.time * 1000).getUTCMonth() === 1);
  const H = Math.max(...feb.map((b) => b.high)), L = Math.min(...feb.map((b) => b.low)), C = feb.at(-1).close;
  const P = (H + L + C) / 3, i = days.findIndex((b) => new Date(b.time * 1000).getUTCMonth() === 2);
  assert.ok(Math.abs(r.r4[i] - (P * 3 + (H - 3 * L))) < 1e-9);
  assert.ok(Math.abs(r.s4[i] - (P * 3 - (3 * H - L))) < 1e-9);
  assert.ok(Math.abs(r.r5[i] - (P * 4 + (H - 4 * L))) < 1e-9);
  assert.ok(Math.abs(r.s5[i] - (P * 4 - (4 * H - L))) < 1e-9);
});

// ---------- Pine building blocks, MSB-OB and Support & Resistance with Breaks ----------
import { pivothigh, pivotlow, fixnan, barssince, valuewhen } from "../public/lib/indicators.js";

test("the Pine building blocks behave like ta.pivothigh, fixnan, ta.barssince and ta.valuewhen", () => {
  const s = [1, 3, 2, 5, 4, 4, 6, 1, 2];
  assert.deepEqual(pivothigh(s, 1, 1).map((v) => (Number.isNaN(v) ? null : v)), [null, null, 3, null, 5, null, null, 6, null]);
  assert.deepEqual(pivotlow([5, 3, 4, 2, 2, 6], 1, 1).map((v) => (Number.isNaN(v) ? null : v)), [null, null, 3, null, 2, null], "a tie with the bar after still counts");
  assert.deepEqual(fixnan([NaN, 1, NaN, NaN, 2, NaN]).map((v) => (Number.isNaN(v) ? null : v)), [null, 1, 1, 1, 2, 2]);
  assert.deepEqual(barssince([false, true, false, false, true, false]).map((v) => (Number.isNaN(v) ? null : v)), [null, 0, 1, 2, 0, 1]);
  assert.deepEqual(valuewhen([false, true, false, true, false], [10, 20, 30, 40, 50], 1).map((v) => (Number.isNaN(v) ? null : v)), [null, null, null, 20, 20]);
});

const msb = (await import("../custom/msb-ob.js")).default;
const snr = (await import("../custom/sr-breaks.js")).default;
registerIndicator({ ...msb, id: "custom:msb-ob" });
registerIndicator({ ...snr, id: "custom:sr-breaks" });

test("MSB-OB follows the format, with my settings as defaults", () => {
  assert.deepEqual(indicatorProblems(msb), []);
  assert.deepEqual(msb.inputs.map((i) => i.default), [9, "Yes", 0.33, "tiny", "Yes"]);
});

test("MSB-OB marks structure breaks with a line, a label and two boxes from real candles", () => {
  const r = compute("custom:msb-ob", bars, {});
  const breaks = r.msb.reduce((s, x) => s + x, 0);
  assert.ok(breaks > 0, "the prices above break structure");
  assert.equal(breaks, r.msbUp.reduce((s, x) => s + x, 0) + r.msbDown.reduce((s, x) => s + x, 0));
  assert.equal(r.shapes.labels.length, Math.min(50, breaks));
  assert.ok(r.shapes.labels.every((l) => l.text === "MSB"));
  for (const b of r.shapes.boxes) {
    const bar = bars.find((x) => x.time === b.from);
    assert.ok(bar, "a box starts on a real candle");
    assert.equal(b.top, bar.high);
    assert.equal(b.bottom, bar.low);
    assert.ok(["Bu-OB", "Be-OB", "Bu-BB", "Bu-MB", "Be-BB", "Be-MB"].includes(b.text));
    assert.ok(b.to > b.from);
  }
  const kept = compute("custom:msb-ob", bars, { deleteBoxes: "No" });
  assert.ok(kept.shapes.boxes.length >= r.shapes.boxes.length, "keeping old boxes keeps at least as many");
  assert.equal(compute("custom:msb-ob", bars, { showZigzag: "No" }).shapes.lines.length, r.shapes.lines.length - r.shapes.lines.filter((l) => l.color === "#2962ff").length);
});

test("Support & Resistance draws each level from its pivot bar, with my settings 8 / 5 / 30", () => {
  assert.deepEqual(indicatorProblems(snr), []);
  assert.deepEqual(snr.inputs.map((i) => i.default), ["Show", 8, 5, 30]);
  const r = compute("custom:sr-breaks", bars, {});
  const ph = pivothigh(bars.map((b) => b.high), 8, 5);
  // the resistance a bar sees is the pivot high confirmed on an earlier bar
  const i = r.resistance.findIndex((v, k) => Number.isFinite(v) && k > 50);
  const confirmed = ph.slice(0, i).filter(Number.isFinite).at(-1);
  assert.equal(r.resistance[i], confirmed);
  const seg = r.shapes.lines.find((l) => l.p1 === confirmed && l.color === "#ff0000");
  assert.ok(seg, "drawn as a red line");
  const pivotBar = bars.find((b) => b.high === confirmed);
  assert.ok(seg.from <= pivotBar.time + 300 * 2, "starting back at its pivot bar");
  assert.ok(r.markers.every((m) => ["B", "Bull Wick", "Bear Wick"].includes(m.text)));
});

// ---------- SATS (Self-Aware Trend System) ----------
const sats = (await import("../custom/sats.js")).default;
registerIndicator({ ...sats, id: "custom:sats" });

// NQ-like 5-minute bars on the 0.25 tick, with volume.
function nqBars(count = 2500, step = 300, seed = 7) {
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
const SIGNALS = ["buy", "sell", "tp1", "tp2", "tp3", "sl", "timeout", "flipExit", "charFlip", "buyA", "sellA", "buyTqiB", "sellTqiB"];

test("SATS follows the format, with my settings as defaults (Auto-Calibration on, no SuperTrend line)", () => {
  assert.deepEqual(indicatorProblems(sats), []);
  const d = Object.fromEntries(sats.inputs.map((i) => [i.key, i.default]));
  assert.equal(d.preset, "Auto");
  assert.equal(d.autoCalib, "Yes");
  assert.equal(d.showBands, "No");
  assert.deepEqual([d.atrLen, d.baseMult, d.source, d.erLength, d.qualityStrength, d.tpMode, d.tp1R, d.tp2R, d.tp3R], [13, 2, "close", 20, 0.4, "Fixed", 1, 2, 3]);
  assert.ok(sats.outputs.filter((o) => !o.hidden).every((o) => o.key.startsWith("st")), "only the SuperTrend line is drawable; alert signals are hidden");
  const r = compute("custom:sats", nq, {});
  assert.ok(r.stUp.every((v) => Number.isNaN(v)) && r.stDown.every((v) => Number.isNaN(v)), "line hidden, like my Style tab");
});

test("SATS reads the chart: timeframe, tick (0.25 on NQ) and the CME contract's tick", () => {
  const info = ta.chartInfo(nq);
  assert.equal(info.tfSeconds, 300);
  assert.equal(info.tick, 0.25);
  assert.equal(info.lastClosed, true);
  assert.equal(withSession(null, () => ta.chartInfo(nq), { symbol: "CME:GC1!" }).tick, 0.1, "a known CME contract's tick wins");
});

test("SATS preset Auto: Scalping up to 5 minutes, Default up to 4 hours, Swing above", () => {
  const same = (a, b) => SIGNALS.every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k])) && JSON.stringify(a.trend) === JSON.stringify(b.trend);
  assert.ok(same(compute("custom:sats", nq, {}), compute("custom:sats", nq, { preset: "Scalping" })));
  const m15 = nqBars(2500, 900);
  assert.ok(same(compute("custom:sats", m15, {}), compute("custom:sats", m15, { preset: "Default" })));
  const d1 = nqBars(600, 86400);
  assert.ok(same(compute("custom:sats", d1, {}), compute("custom:sats", d1, { preset: "Swing" })));
  assert.ok(!same(compute("custom:sats", nq, {}), compute("custom:sats", nq, { preset: "Swing" })), "presets do change the result");
});

test("SATS signals BUY and SELL with a score, and every trade ends once: SL, TP3, flip or timeout", () => {
  const r = compute("custom:sats", nq, {});
  const buys = total(r.buy),
    sells = total(r.sell);
  assert.ok(buys > 5 && sells > 5, "it trades both ways on these prices");
  assert.ok(Math.abs(buys - sells) <= 1, "signals alternate with the trend");
  const closes = total(r.sl) + total(r.tp3) + total(r.flipExit) + total(r.timeout);
  assert.ok(closes === buys + sells || closes === buys + sells - 1, "one exit per trade (the last may still be open)");
  assert.ok(total(r.tp1) >= total(r.tp2) && total(r.tp2) >= total(r.tp3), "TP2 only after TP1, TP3 only after TP2");
  assert.ok(r.score.every((v) => !Number.isFinite(v) || (v >= 0 && v <= 100)));
  const labels = r.shapes.labels.filter((l) => /BUY|SELL/.test(l.text));
  assert.equal(labels.length, buys + sells);
  for (const l of labels) {
    const i = nq.findIndex((b) => b.time === l.time);
    assert.equal(l.text, `${r.buy[i] ? "▲ BUY" : "▼ SELL"}  ${Math.round(r.score[i])}`);
    assert.equal(l.price, r.buy[i] ? nq[i].low : nq[i].high);
  }
  // grades: "A or better" is a subset of "B or better"
  r.buyA.forEach((v, i) => assert.ok(!v || r.buyB[i]));
});

test("SATS draws the latest trade: ENTRY at the signal close, SL beyond it, TP1-TP3 at 1R, 2R, 3R on the tick", () => {
  const r = compute("custom:sats", nq, {});
  const byText = (re) => r.shapes.labels.find((l) => l.position === "right" && re.test(l.text));
  const lines = r.shapes.lines;
  assert.equal(lines.length, 5);
  const signalTime = lines[0].from;
  const i = nq.findIndex((b) => b.time === signalTime);
  assert.ok(r.buy[i] || r.sell[i], "the lines start on the signal bar");
  const side = r.buy[i] ? 1 : -1;
  const [entry, sl, tp1, tp2, tp3] = lines.map((l) => l.p1);
  assert.equal(entry, nq[i].close);
  assert.ok(side * (entry - sl) > 0, "the stop is on the losing side");
  const risk = side * (entry - sl);
  const down = (v) => Math.floor(v / 0.25 + 1e-6) * 0.25;
  assert.deepEqual([tp1, tp2, tp3].map((t) => side * (t - entry)), [down(risk), down(risk * 2), down(risk * 3)]);
  for (const v of [entry, sl, tp1, tp2, tp3]) assert.equal(v % 0.25, 0, "on the tick");
  assert.ok(lines.every((l) => l.to === nq[Math.min(i + 10, nq.length - 1)].time || l.to > signalTime), "lines run ahead of the bar");
  assert.ok(byText(/^(ENTRY|SL|TP3|FLIP|TIMEOUT|BE) /) || byText(/\| [+-]?\d/), "the ENTRY tag, or the result once closed");
});

test("SATS never looks ahead: a shorter history gives the same signals on the bars it has", () => {
  const full = compute("custom:sats", nq, {});
  for (const cut of [900, 1600]) {
    const part = compute("custom:sats", nq.slice(0, cut), {});
    for (const k of [...SIGNALS, "trend", "score"]) assert.deepEqual(part[k], full[k].slice(0, cut), `${k} up to bar ${cut}`);
  }
});

test("SATS waits for the bar to close: no signal on a bar still forming", () => {
  const full = compute("custom:sats", nq, {});
  const k = full.buy.findIndex((v, i) => v && i > 600);
  assert.ok(k > 0);
  const closed = nq.slice(0, k + 1);
  assert.equal(compute("custom:sats", closed, {}).buy[k], 1);
  // the same bars, but the last one started a minute ago
  const shift = Math.floor(Date.now() / 1000) - 60 - closed[k].time;
  const live = closed.map((b) => ({ ...b, time: b.time + shift }));
  const r = compute("custom:sats", live, {});
  assert.equal(r.buy[k], 0);
  assert.equal(r.trend[k], 1, "the trend line itself still turns on the live bar, as in TradingView");
});

test("SATS flips on a close beyond the previous bar's band (character flip off)", () => {
  const r = compute("custom:sats", nq, { showBands: "Yes", charFlip: "No" });
  let checked = 0;
  for (let i = 400; i < nq.length; i++) {
    if (r.trend[i - 1] === -1 && Number.isFinite(r.stDown[i - 1])) {
      assert.equal(r.trend[i] === 1, nq[i].close > r.stDown[i - 1], `bar ${i}`);
      checked++;
    }
    if (r.trend[i - 1] === 1 && Number.isFinite(r.stUp[i - 1])) assert.equal(r.trend[i] === -1, nq[i].close < r.stUp[i - 1], `bar ${i}`);
  }
  assert.ok(checked > 100);
  assert.ok(r.lineAlpha.stUp.every((a) => a >= 0.3 && a <= 1), "the line fades with low trend quality, at most to 70% transparent");
});

test("SATS auto-calibration only steps in after a full window of 30 closed trades", () => {
  const on = compute("custom:sats", nq, {}),
    off = compute("custom:sats", nq, { autoCalib: "No" });
  const exits = on.sl.map((v, i) => v + on.tp3[i] + on.flipExit[i] + on.timeout[i]);
  let count = 0,
    epochEnd = nq.length;
  for (let i = 0; i < nq.length; i++) if ((count += exits[i]) >= 30) {
    epochEnd = i;
    break;
  }
  for (const k of ["trend", ...SIGNALS]) assert.deepEqual(on[k].slice(0, epochEnd + 1), off[k].slice(0, epochEnd + 1), k);
});
