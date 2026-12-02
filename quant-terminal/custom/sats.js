// SATS: Self-Aware Trend System, rewritten from my TradingView script by WillyAlgoTrader (v1.17.3).
// An adaptive SuperTrend whose band width follows a Trend Quality Index (TQI); a BUY or SELL label
// with a 0-100 score when the trend flips; and a model trade for each signal: ENTRY, SL and TP1-TP3
// lines that mark the targets hit and end with the result, like "TP3 | +2.00R".
//
// My settings are the defaults: the script's own, with Auto-Calibration on and, like my Style tab,
// the SuperTrend line hidden and no dashboard, trader card or watermark. Preset "Auto" works as in
// the script: Scalping up to 5-minute charts (ATR 10, band 1.5, efficiency 14, RSI 9, SL buffer 1.0),
// Default up to 4 hours, Swing above. The ATR length, band width, efficiency window, RSI length and
// SL buffer settings below only count with the Custom preset.
//
// Follows the Pine script bar by bar: signals and trade events only on finished bars, the stop first
// on a bar that reaches both the stop and a target, a third of the position at each target, prices on
// the tick (0.25 on NQ), and the self-learning Quality Influence. Its alerts are hidden outputs here:
// Buy and Sell (also by score or TQI grade A+, A or better, B or better), TP1-TP3 hit, SL hit, timeout,
// flip exit, entry cancelled and character flip.
const BULL = "#00E676",
  BEAR = "#FF5252",
  SL_COLOR = "#FF1744",
  TP_COLOR = "#00E676",
  GRAY = "#787B86", // Pine's color.gray
  HIT = "#40E0D0",
  WHITE = "#ffffff";
const tint = (hex, a) => {
  const v = parseInt(hex.slice(1), 16);
  return `rgba(${v >> 16},${(v >> 8) & 255},${v & 255},${a})`;
};

// Pine's constants in the script
const WARMUP_FLOOR = 50,
  CALIB_SE_MULT = 1,
  GRADE_HIST = 100,
  GRADE_MIN_SAMPLE = 20,
  REBASE_MIN_RISK = 0.25,
  LEG_FULL_BARS = 5,
  MULT_SMOOTH_ALPHA = 0.15,
  TQI_MULT_FLOOR = 0.6,
  TQI_MULT_RANGE = 0.8,
  ASYM_TIGHTEN_MAX = 0.3,
  ASYM_WIDEN_MAX = 0.4;
// ATR length, band width, efficiency window, RSI length, SL buffer for each preset
const PRESETS = {
  Scalping: [10, 1.5, 14, 9, 1.0],
  Default: [14, 2.0, 20, 14, 1.5],
  Swing: [21, 2.5, 30, 21, 2.0],
  "Crypto 24/7": [14, 2.8, 20, 14, 2.5],
};

const YN = ["Yes", "No"];
const yes = (v) => v === "Yes";
const G = {
  main: "Main settings",
  adapt: "Adaptive engine",
  tqi: "Trend quality engine",
  score: "Score components",
  risk: "Risk management",
  dyn: "Dynamic TP settings",
  learn: "Self-learning",
  model: "Model",
  visual: "Visual",
  alerts: "Alerts",
};

const fin = Number.isFinite;
const nz = (v, d = 0) => (fin(v) ? v : d);
const safeDiv = (num, den, fb = 0) => (den !== 0 && fin(num) && fin(den) ? num / den : fb);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const mapClamp = (v, inLo, inHi, outLo, outHi) => outLo + clamp(safeDiv(v - inLo, inHi - inLo, 0), 0, 1) * (outHi - outLo);
const signedR = (v) => (fin(v) ? (v > 0 ? "+" : "") + v.toFixed(2) : "—");

const OUTPUTS = [
  { key: "stUp", label: "SuperTrend Up", color: BULL, lineWidth: 2 },
  { key: "stDown", label: "SuperTrend Down", color: BEAR, lineWidth: 2 },
  // Worked out for alerts and the strategy tester, not drawn.
  { key: "trend", label: "Trend (1 up, -1 down)", kind: "histogram", color: BULL, hidden: true },
  { key: "tqi", label: "TQI (band)", kind: "histogram", color: "#2962ff", hidden: true },
  { key: "dirTqi", label: "TQI (direction)", kind: "histogram", color: "#2962ff", hidden: true },
  { key: "score", label: "Score", kind: "histogram", color: "#2962ff", hidden: true },
  { key: "buy", label: "Buy Signal", kind: "histogram", color: BULL, hidden: true },
  { key: "sell", label: "Sell Signal", kind: "histogram", color: BEAR, hidden: true },
  { key: "buyAPlus", label: "Buy Signal (Score grade A+)", kind: "histogram", color: BULL, hidden: true },
  { key: "sellAPlus", label: "Sell Signal (Score grade A+)", kind: "histogram", color: BEAR, hidden: true },
  { key: "buyA", label: "Buy Signal (Score grade A or better)", kind: "histogram", color: BULL, hidden: true },
  { key: "sellA", label: "Sell Signal (Score grade A or better)", kind: "histogram", color: BEAR, hidden: true },
  { key: "buyB", label: "Buy Signal (Score grade B or better)", kind: "histogram", color: BULL, hidden: true },
  { key: "sellB", label: "Sell Signal (Score grade B or better)", kind: "histogram", color: BEAR, hidden: true },
  { key: "buyTqiAPlus", label: "Buy Signal (TQI grade A+)", kind: "histogram", color: BULL, hidden: true },
  { key: "sellTqiAPlus", label: "Sell Signal (TQI grade A+)", kind: "histogram", color: BEAR, hidden: true },
  { key: "buyTqiA", label: "Buy Signal (TQI grade A or better)", kind: "histogram", color: BULL, hidden: true },
  { key: "sellTqiA", label: "Sell Signal (TQI grade A or better)", kind: "histogram", color: BEAR, hidden: true },
  { key: "buyTqiB", label: "Buy Signal (TQI grade B or better)", kind: "histogram", color: BULL, hidden: true },
  { key: "sellTqiB", label: "Sell Signal (TQI grade B or better)", kind: "histogram", color: BEAR, hidden: true },
  { key: "tp1", label: "TP1 Hit", kind: "histogram", color: TP_COLOR, hidden: true },
  { key: "tp2", label: "TP2 Hit", kind: "histogram", color: TP_COLOR, hidden: true },
  { key: "tp3", label: "TP3 Hit", kind: "histogram", color: TP_COLOR, hidden: true },
  { key: "sl", label: "SL Hit", kind: "histogram", color: SL_COLOR, hidden: true },
  { key: "timeout", label: "Timeout Exit", kind: "histogram", color: GRAY, hidden: true },
  { key: "flipExit", label: "Flip Exit", kind: "histogram", color: GRAY, hidden: true },
  { key: "entryCancelled", label: "Entry Cancelled", kind: "histogram", color: GRAY, hidden: true },
  { key: "charFlip", label: "Character-Flip", kind: "histogram", color: "#2962ff", hidden: true },
  { key: "anySignal", label: "Any Signal (Buy or Sell)", kind: "histogram", color: "#2962ff", hidden: true },
];

export default {
  name: "Self-Aware Trend System (SATS)",
  overlay: true,
  inputs: [
    { key: "preset", label: "Preset", type: "select", options: ["Auto", "Custom", "Scalping", "Default", "Swing", "Crypto 24/7"], default: "Auto", group: G.main },
    { key: "atrLen", label: "ATR length", type: "int", default: 13, min: 5, max: 100, group: G.main },
    { key: "baseMult", label: "Base band width (x ATR)", type: "float", default: 2.0, min: 0.5, max: 5, group: G.main },
    { key: "source", label: "Source", type: "source", default: "close", group: G.main },

    { key: "useAdaptive", label: "Vol-adaptive bands (legacy ER)", type: "select", options: YN, default: "No", group: G.adapt },
    { key: "erLength", label: "Efficiency window", type: "int", default: 20, min: 5, max: 100, group: G.adapt },
    { key: "adaptStrength", label: "Adaptation strength", type: "float", default: 0.5, min: 0, max: 1, group: G.adapt },
    { key: "atrBaselineLen", label: "ATR baseline length", type: "int", default: 100, min: 20, max: 500, group: G.adapt },

    { key: "useTqi", label: "Trend quality engine", type: "select", options: YN, default: "Yes", group: G.tqi },
    { key: "qualityStrength", label: "Quality influence", type: "float", default: 0.4, min: 0, max: 1, group: G.tqi },
    { key: "qualityCurve", label: "Quality curve power", type: "float", default: 1.5, min: 1, max: 3, group: G.tqi },
    { key: "multSmooth", label: "Smooth adaptive multipliers", type: "select", options: YN, default: "Yes", group: G.tqi },
    { key: "ratchetRelax", label: "Ratchet width relaxation", type: "float", default: 0.5, min: 0, max: 1, group: G.tqi },
    { key: "asymBands", label: "Asymmetric bands", type: "select", options: YN, default: "Yes", group: G.tqi },
    { key: "asymStrength", label: "Asymmetry strength", type: "float", default: 0.5, min: 0, max: 1, group: G.tqi },
    { key: "effAtrMode", label: "Efficiency-weighted ATR (bands only)", type: "select", options: ["Off", "Widen in noise", "Tighten in noise (legacy)"], default: "Off", group: G.tqi },
    { key: "charFlip", label: "Character-flip detection", type: "select", options: YN, default: "Yes", group: G.tqi },
    { key: "charFlipMinAge", label: "Char-flip: min trend age / window", type: "int", default: 5, min: 1, max: 50, group: G.tqi },
    { key: "charFlipHigh", label: "Char-flip: min counter-trend TQI", type: "float", default: 0.55, min: 0.3, max: 0.9, group: G.tqi },
    { key: "charFlipLow", label: "Char-flip: max trend TQI", type: "float", default: 0.25, min: 0, max: 0.5, group: G.tqi },
    { key: "wEr", label: "Weight: efficiency", type: "float", default: 0.35, min: 0, max: 1, group: G.tqi },
    { key: "wVol", label: "Weight: selected vol factor", type: "float", default: 0.2, min: 0, max: 1, group: G.tqi },
    { key: "wStruct", label: "Weight: structure", type: "float", default: 0.25, min: 0, max: 1, group: G.tqi },
    { key: "wMom", label: "Weight: momentum persist", type: "float", default: 0.2, min: 0, max: 1, group: G.tqi },
    { key: "structLen", label: "Structure window", type: "int", default: 20, min: 5, max: 100, group: G.tqi },
    { key: "momLen", label: "Momentum persist window", type: "int", default: 10, min: 3, max: 50, group: G.tqi },
    { key: "tqiVolMode", label: "TQI volatility factor", type: "select", options: ["ATR balance", "ATR regime", "Volume activity"], default: "ATR balance", group: G.tqi },

    { key: "useStructure", label: "Use structure in score", type: "select", options: YN, default: "Yes", group: G.score },
    { key: "pivotLen", label: "Pivot strength", type: "int", default: 3, min: 2, max: 10, group: G.score },
    { key: "useRsi", label: "Use RSI in score", type: "select", options: YN, default: "Yes", group: G.score },
    { key: "rsiLen", label: "RSI length", type: "int", default: 14, min: 5, max: 50, group: G.score },
    { key: "rsiOB", label: "RSI overbought", type: "int", default: 70, min: 55, max: 90, group: G.score },
    { key: "rsiOS", label: "RSI oversold", type: "int", default: 30, min: 10, max: 45, group: G.score },
    { key: "useVol", label: "Use volume in score", type: "select", options: YN, default: "Yes", group: G.score },
    { key: "volLen", label: "Volume Z window", type: "int", default: 20, min: 5, max: 100, group: G.score },
    { key: "gradeMode", label: "Grade mode", type: "select", options: ["Adaptive percentiles", "Fixed thresholds"], default: "Adaptive percentiles", group: G.score },
    { key: "gradeScoreAPlus", label: "Score cut-off A+", type: "float", default: 80, min: 1, max: 100, group: G.score },
    { key: "gradeScoreA", label: "Score cut-off A", type: "float", default: 60, min: 1, max: 100, group: G.score },
    { key: "gradeScoreB", label: "Score cut-off B", type: "float", default: 40, min: 1, max: 100, group: G.score },
    { key: "gradeTqiAPlus", label: "TQI cut-off A+", type: "float", default: 0.7, min: 0.01, max: 1, group: G.score },
    { key: "gradeTqiA", label: "TQI cut-off A", type: "float", default: 0.5, min: 0.01, max: 1, group: G.score },
    { key: "gradeTqiB", label: "TQI cut-off B", type: "float", default: 0.35, min: 0.01, max: 1, group: G.score },

    { key: "showRisk", label: "Show TP/SL levels", type: "select", options: YN, default: "Yes", group: G.risk },
    { key: "slAtrMult", label: "SL buffer (x ATR)", type: "float", default: 1.5, min: 0.3, max: 5, group: G.risk },
    { key: "slMaxDist", label: "Max SL distance (x ATR)", type: "float", default: 4, min: 1, max: 15, group: G.risk },
    { key: "tpMode", label: "TP mode", type: "select", options: ["Fixed", "Dynamic"], default: "Fixed", group: G.risk },
    { key: "tp1R", label: "TP1 (R-multiple)", type: "float", default: 1, min: 0.5, max: 10, group: G.risk },
    { key: "tp2R", label: "TP2 (R-multiple)", type: "float", default: 2, min: 0.5, max: 10, group: G.risk },
    { key: "tp3R", label: "TP3 (R-multiple)", type: "float", default: 3, min: 0.5, max: 10, group: G.risk },
    { key: "labelOffset", label: "Label offset (bars)", type: "int", default: 10, min: 10, max: 100, group: G.risk },
    { key: "showHits", label: "Mark TP hits", type: "select", options: YN, default: "Yes", group: G.risk },
    { key: "tradeMaxAge", label: "Trade timeout (bars)", type: "int", default: 100, min: 10, max: 500, group: G.risk },
    { key: "breakeven", label: "Move SL to entry after TP1", type: "select", options: YN, default: "No", group: G.risk },
    { key: "minScore", label: "Min score for entry (0 = off)", type: "float", default: 0, min: 0, max: 100, group: G.risk },
    { key: "minTqi", label: "Min directional TQI for entry (0 = off)", type: "float", default: 0, min: 0, max: 1, group: G.risk },
    { key: "minGrade", label: "Min score grade for entry", type: "select", options: ["Off", "B", "A", "A+"], default: "Off", group: G.risk },
    { key: "reentry", label: "Trend re-entry after SL/TP3/timeout", type: "select", options: YN, default: "No", group: G.risk },
    { key: "reentryLen", label: "Re-entry breakout length (bars)", type: "int", default: 10, min: 2, max: 100, group: G.risk },
    { key: "reentryCooldown", label: "Re-entry cooldown (bars)", type: "int", default: 3, min: 1, max: 100, group: G.risk },
    { key: "maxReentries", label: "Max re-entries per trend", type: "int", default: 1, min: 1, max: 10, group: G.risk },

    { key: "dynTqiWeight", label: "TQI influence on TP", type: "float", default: 0.6, min: 0, max: 1, group: G.dyn },
    { key: "dynVolWeight", label: "Volatility influence on TP", type: "float", default: 0, min: 0, max: 1, group: G.dyn },
    { key: "dynMinScale", label: "Min TP scale", type: "float", default: 0.5, min: 0.2, max: 1, group: G.dyn },
    { key: "dynMaxScale", label: "Max TP scale", type: "float", default: 2, min: 1, max: 4, group: G.dyn },
    { key: "dynFloorR1", label: "TP1 absolute floor (R)", type: "float", default: 0.5, min: 0.2, max: 2, group: G.dyn },
    { key: "dynCeilR3", label: "TP absolute ceiling (R)", type: "float", default: 8, min: 2, max: 20, group: G.dyn },

    { key: "autoCalib", label: "Auto-calibration (experimental)", type: "select", options: YN, default: "Yes", group: G.learn },
    { key: "calibWindow", label: "Calibration window", type: "int", default: 30, min: 5, max: 100, group: G.learn },
    { key: "calibBadR", label: "Bad-edge threshold (R)", type: "float", default: 0, min: -2, max: 1, group: G.learn },
    { key: "calibGoodR", label: "Good-edge threshold (R)", type: "float", default: 0.7, min: 0, max: 5, group: G.learn },
    { key: "calibStepQ", label: "Quality step", type: "float", default: 0.05, min: 0.01, max: 0.3, group: G.learn },
    { key: "calibMinQ", label: "Quality floor", type: "float", default: 0.1, min: 0, max: 1, group: G.learn },
    { key: "calibMaxQ", label: "Quality ceiling", type: "float", default: 0.9, min: 0, max: 1, group: G.learn },

    { key: "feePct", label: "Commission per fill (%)", type: "float", default: 0, min: 0, max: 5, group: G.model },
    { key: "entryModel", label: "Entry fill model", type: "select", options: ["Signal close", "Next bar open"], default: "Signal close", group: G.model },
    { key: "slippageTicks", label: "Market slippage (ticks)", type: "int", default: 0, min: 0, max: 1000, group: G.model },
    { key: "minRiskTicks", label: "Minimum initial risk (ticks)", type: "int", default: 2, min: 1, max: 10000, group: G.model },
    { key: "tpThroughTicks", label: "TP fill requires trade-through (ticks)", type: "int", default: 0, min: 0, max: 1000, group: G.model },
    { key: "pivotMaxAge", label: "Maximum pivot age (bars)", type: "int", default: 100, min: 5, max: 5000, group: G.model },

    { key: "showBands", label: "Show SuperTrend line", type: "select", options: YN, default: "No", group: G.visual },
    { key: "tqiColor", label: "Colour line by TQI", type: "select", options: YN, default: "Yes", group: G.visual },
    { key: "showSignals", label: "Show signal labels", type: "select", options: YN, default: "Yes", group: G.visual },

    { key: "alerts", label: "Enable alert signals", type: "select", options: YN, default: "Yes", group: G.alerts },
  ],
  outputs: OUTPUTS,
  calc(bars, p, ta) {
    const n = bars.length;
    const chart = ta.chartInfo(bars);
    const tick = chart.tick;
    const dec = decimals(tick);
    const fmt = (v) => (fin(v) ? v.toFixed(dec) : "—");
    const onTick = (v) => Number((Math.round(v / tick) * tick).toFixed(10)); // math.round_to_mintick
    const downTick = (v) => {
      const t = v / tick,
        r = Math.round(t);
      return Number(((Math.abs(t - r) < 1e-6 ? r : Math.floor(t)) * tick).toFixed(10));
    };
    const upTick = (v) => {
      const t = v / tick,
        r = Math.round(t);
      return Number(((Math.abs(t - r) < 1e-6 ? r : Math.ceil(t)) * tick).toFixed(10));
    };

    // ---- settings ----
    const tfMinutes = chart.tfSeconds / 60;
    const preset = p.preset === "Auto" ? (tfMinutes <= 5 ? "Scalping" : tfMinutes <= 240 ? "Default" : "Swing") : p.preset;
    const [atrLen, baseMult, erLen, rsiLen, slMult] = PRESETS[preset] || [p.atrLen, p.baseMult, p.erLength, p.rsiLen, p.slAtrMult];
    const useTqi = yes(p.useTqi),
      useRsi = yes(p.useRsi),
      useVol = yes(p.useVol),
      useStructure = yes(p.useStructure),
      autoCalib = yes(p.autoCalib),
      reentryOn = yes(p.reentry),
      useDynTp = p.tpMode === "Dynamic",
      alertsOn = yes(p.alerts);
    const tps = [p.tp1R, p.tp2R, p.tp3R];
    const fixedTp1R = Math.min(...tps),
      fixedTp3R = Math.max(...tps),
      fixedTp2R = tps[0] + tps[1] + tps[2] - fixedTp1R - fixedTp3R;
    const wEr = p.wEr,
      wVol = p.wVol,
      wStruct = p.wStruct,
      wMom = p.wMom;

    // ---- series (section 6) ----
    const H = bars.map((b) => b.high),
      L = bars.map((b) => b.low),
      O = bars.map((b) => b.open),
      C = bars.map((b) => b.close),
      V = bars.map((b) => (fin(b.volume) ? b.volume : NaN));
    const src = ta.source(bars, p.source || "close");
    const at = (a, i, k) => (i - k >= 0 ? a[i - k] : NaN); // a[k] in Pine, on bar i

    const warmupBars = Math.max(WARMUP_FLOOR, atrLen + p.atrBaselineLen - 2, rsiLen + 1, erLen, p.momLen, p.structLen);
    const rawAtr = ta.atr(bars, atrLen);
    const atrBase = ta.sma(rawAtr, p.atrBaselineLen);
    const rsi = ta.rsi(C, rsiLen);
    const volRatio = rawAtr.map((a, i) => safeDiv(a, atrBase[i], 1));
    const pairOk = src.map((v, i) => (fin(v) && fin(at(src, i, 1)) ? 1 : 0));
    const validPairs = ta.sum(pairOk, erLen);
    const absMove = src.map((v, i) => Math.abs(v - at(src, i, 1)));
    const erVol = ta.sum(absMove, erLen);
    const er = src.map((v, i) => safeDiv(Math.abs(v - at(src, i, erLen)), erVol[i], 0));

    // volume z-score (Pine's population stdev)
    const volValid = ta.sum(V.map((v) => (fin(v) ? 1 : 0)), p.volLen);
    const volSma = ta.sma(V, p.volLen);
    const volStd = V.map((_, i) => {
      const m = volSma[i];
      if (!fin(m)) return NaN;
      let s = 0;
      for (let j = 0; j < p.volLen; j++) {
        const d = V[i - j] - m;
        s += Math.abs(d) <= 1e-10 ? 0 : d * d;
      }
      return Math.sqrt(s / p.volLen);
    });
    const hasVolume = V.map((_, i) => volValid[i] === p.volLen && volStd[i] > 0);
    const volZRaw = V.map((v, i) => safeDiv(v - volSma[i], volStd[i], 0));

    const structHi = ta.highest(H, p.structLen),
      structLo = ta.lowest(L, p.structLen);
    const upMovesSum = ta.sum(C.map((c, i) => (c > at(C, i, 1) ? 1 : 0)), p.momLen),
      downMovesSum = ta.sum(C.map((c, i) => (c < at(C, i, 1) ? 1 : 0)), p.momLen);
    const pathCum = ta.cum(absMove.map((v) => nz(v, 0)));
    const lowBars = ta.lowestbars(src, erLen + 1),
      highBars = ta.highestbars(src, erLen + 1);
    const pivH = ta.pivothigh(H, p.pivotLen, p.pivotLen),
      pivL = ta.pivotlow(L, p.pivotLen, p.pivotLen);
    const reHigh = ta.highest(H, p.reentryLen),
      reLow = ta.lowest(L, p.reentryLen);

    // ---- state (Pine's var) ----
    const learn = { effQ: autoCalib ? clamp(p.qualityStrength, p.calibMinQ, p.calibMaxQ) : p.qualityStrength, epoch: 0, count: 0, sum: 0, sumSq: 0, lastDir: 0, shiftedPrev: false, prevAvg: NaN };
    let activeSm = NaN,
      passiveSm = NaN,
      lowerBand = NaN,
      upperBand = NaN,
      lowerCore = NaN,
      upperCore = NaN,
      lowerAnchorW = NaN,
      upperAnchorW = NaN,
      trendStartBar = 0,
      lastPivotHigh = NaN,
      lastPivotLow = NaN,
      lastPivotHighBar = NaN,
      lastPivotLowBar = NaN,
      lastExitReason = "",
      lastExitR = NaN,
      lastExitBar = NaN,
      reentriesThisTrend = 0;
    const trade = { active: false, side: 0, entryBar: 0, entry: NaN, sl: NaN, risk: NaN, tp1: NaN, tp2: NaN, tp3: NaN, r1: NaN, r2: NaN, r3: NaN, hit1: false, hit2: false, hit3: false, takenR: 0, costR: 0, remaining: 0, epoch: 0, beMoved: false, pendingRebase: false, reentry: false };
    const scoreHist = [],
      tqiHist = [];
    const st = new Array(n).fill(NaN);
    const out = {};
    for (const o of OUTPUTS) out[o.key] = new Array(n).fill(o.kind === "histogram" ? 0 : NaN);
    out.tqi.fill(NaN);
    out.dirTqi.fill(NaN);
    out.score.fill(NaN);
    const lineAlpha = new Array(n).fill(1);
    const signalLabels = [];
    let vis = null; // the latest trade's ENTRY / SL / TP lines and labels

    const takeFill = (fill, fraction) => {
      trade.takenR += (fraction * trade.side * (fill - trade.entry)) / trade.risk;
      trade.costR += (fraction * Math.abs(fill) * p.feePct) / 100 / trade.risk;
      trade.remaining = Math.max(0, trade.remaining - fraction);
    };
    // learn.record(): only the calibration part changes what's drawn (the dashboard's statistics are off)
    const record = (r, entryEpoch) => {
      if (!(autoCalib && useTqi && entryEpoch === learn.epoch)) return;
      learn.count += 1;
      learn.sum += r;
      learn.sumSq += r * r;
      if (learn.count < p.calibWindow) return;
      const avg = learn.sum / learn.count;
      const se = Math.sqrt(Math.max(0, learn.sumSq / learn.count - avg * avg) / learn.count);
      let shifted = false;
      if (avg + CALIB_SE_MULT * se < p.calibBadR) {
        const worse = learn.shiftedPrev && fin(learn.prevAvg) && avg < learn.prevAvg - CALIB_SE_MULT * se;
        let dir = learn.lastDir === 0 ? 1 : worse ? -learn.lastDir : learn.lastDir;
        if ((dir > 0 && learn.effQ >= p.calibMaxQ) || (dir < 0 && learn.effQ <= p.calibMinQ)) dir = -dir;
        learn.effQ = clamp(learn.effQ + dir * p.calibStepQ, p.calibMinQ, p.calibMaxQ);
        shifted = true;
        learn.lastDir = dir;
      } else if (avg > p.calibGoodR) learn.lastDir = 0;
      learn.shiftedPrev = shifted;
      learn.prevAvg = avg;
      learn.count = 0;
      learn.sum = 0;
      learn.sumSq = 0;
      learn.epoch += 1;
    };
    const pctRank = (hist, v) => {
      if (!hist.length) return 50;
      let below = 0;
      for (const h of hist) below += h < v ? 1 : h === v ? 0.5 : 0;
      return (100 * below) / hist.length;
    };
    const gradeIdx = (s) => (s >= p.gradeScoreAPlus ? 0 : s >= p.gradeScoreA ? 1 : s >= p.gradeScoreB ? 2 : 3);

    for (let i = 0; i < n; i++) {
      const confirmed = i < n - 1 || chart.lastClosed; // barstate.isconfirmed
      const c = C[i];
      // ---- 6. base calculations ----
      const atrV = rawAtr[i] * (p.effAtrMode === "Widen in noise" ? 1.5 - 0.5 * clamp(er[i], 0, 1) : p.effAtrMode === "Tighten in noise (legacy)" ? 0.5 + 0.5 * clamp(er[i], 0, 1) : 1);
      let warmed =
        i >= warmupBars &&
        fin(atrBase[i]) &&
        rawAtr[i] > 0 &&
        atrBase[i] > 0 &&
        fin(src[i]) &&
        fin(at(src, i, erLen)) &&
        (!useRsi || fin(rsi[i])) &&
        validPairs[i] === erLen;

      // 6.1 trend quality index
      const tqiEr = clamp(er[i], 0, 1);
      const vr = volRatio[i];
      const atrBalance = vr < 1 ? mapClamp(vr, 0.5, 1, 0, 1) : mapClamp(vr, 1.3, 2.2, 1, 0);
      const tqiVol = p.tqiVolMode === "ATR balance" ? atrBalance : p.tqiVolMode === "ATR regime" ? mapClamp(vr, 0.6, 1.8, 0, 1) : hasVolume[i] ? mapClamp(volZRaw[i], -1, 2, 0, 1) : 0;
      const pricePos = safeDiv(c - structLo[i], structHi[i] - structLo[i], 0.5);
      const tqiStruct = clamp(Math.abs(pricePos - 0.5) * 2, 0, 1);
      const windowChange = c - at(C, i, p.momLen);
      const upMoves = nz(upMovesSum[i], 0),
        downMoves = nz(downMovesSum[i], 0);
      const tqiMom = windowChange > 0 ? upMoves / p.momLen : windowChange < 0 ? downMoves / p.momLen : 0;
      const volAvail = p.tqiVolMode !== "Volume activity" || hasVolume[i];
      const availVolW = volAvail ? wVol : 0;
      const wSum = wEr + availVolW + wStruct + wMom;
      warmed = warmed && (!useTqi || wSum > 0);
      const wDen = wSum > 0 ? wSum : 1;
      const tqi = clamp(useTqi ? (tqiEr * wEr + tqiVol * availVolW + tqiStruct * wStruct + tqiMom * wMom) / wDen : 0.5, 0, 1);

      const tqiVolPart = tqiVol * availVolW;
      const dirW = wEr + wStruct + wMom;
      const upStructPart = clamp(pricePos, 0, 1) * wStruct + (upMoves / p.momLen) * wMom;
      const downStructPart = clamp(1 - pricePos, 0, 1) * wStruct + (downMoves / p.momLen) * wMom;
      const netChange = src[i] - at(src, i, erLen);
      const upDirQ = useTqi && dirW > 0 ? clamp(((netChange > 0 ? tqiEr : 0) * wEr + upStructPart) / dirW, 0, 1) : 0.5;
      const downDirQ = useTqi && dirW > 0 ? clamp(((netChange < 0 ? tqiEr : 0) * wEr + downStructPart) / dirW, 0, 1) : 0.5;
      const upLegBars = Math.max(0, nz(-lowBars[i], 0)),
        downLegBars = Math.max(0, nz(-highBars[i], 0));
      const upLegEr = upLegBars > 0 ? safeDiv(src[i] - src[i - upLegBars], pathCum[i] - pathCum[i - upLegBars], 0) : 0;
      const downLegEr = downLegBars > 0 ? safeDiv(src[i - downLegBars] - src[i], pathCum[i] - pathCum[i - downLegBars], 0) : 0;
      const upLegQ = clamp(upLegEr, 0, 1) * Math.min(1, upLegBars / LEG_FULL_BARS),
        downLegQ = clamp(downLegEr, 0, 1) * Math.min(1, downLegBars / LEG_FULL_BARS);
      const upSigTqi = useTqi ? clamp((upLegQ * wEr + tqiVolPart + upStructPart) / wDen, 0, 1) : 0.5;
      const downSigTqi = useTqi ? clamp((downLegQ * wEr + tqiVolPart + downStructPart) / wDen, 0, 1) : 0.5;

      // 6.2 adaptive multipliers
      const legacy = yes(p.useAdaptive) ? 1 + p.adaptStrength * (0.5 - er[i]) : 1;
      if (!autoCalib) learn.effQ = p.qualityStrength;
      const q = learn.effQ;
      const qualityDev = useTqi ? Math.pow(1 - tqi, p.qualityCurve) : 0.5;
      const symMult = baseMult * legacy * (1 - q + q * (TQI_MULT_FLOOR + TQI_MULT_RANGE * qualityDev));
      let activeRaw = symMult,
        passiveRaw = symMult;
      if (useTqi && yes(p.asymBands)) {
        activeRaw = symMult * (1 - p.asymStrength * tqi * ASYM_TIGHTEN_MAX);
        passiveRaw = symMult * (1 + p.asymStrength * tqi * ASYM_WIDEN_MAX);
      }
      const smooth = yes(p.multSmooth);
      activeSm = !fin(activeSm) ? activeRaw : smooth ? activeSm * (1 - MULT_SMOOTH_ALPHA) + activeRaw * MULT_SMOOTH_ALPHA : activeRaw;
      passiveSm = !fin(passiveSm) ? passiveRaw : smooth ? passiveSm * (1 - MULT_SMOOTH_ALPHA) + passiveRaw * MULT_SMOOTH_ALPHA : passiveRaw;

      // 6.3 adaptive SuperTrend
      const prevTrend = i === 0 ? 1 : st[i - 1];
      const lowerMult = prevTrend === 1 ? activeSm : passiveSm,
        upperMult = prevTrend === 1 ? passiveSm : activeSm;
      const lowerRaw = src[i] - lowerMult * atrV,
        upperRaw = src[i] + upperMult * atrV;
      const lowerWidth = lowerMult * atrV,
        upperWidth = upperMult * atrV;
      const lowerLive = i >= 2 && st[i - 1] === 1 && st[i - 2] === 1,
        upperLive = i >= 2 && st[i - 1] === -1 && st[i - 2] === -1;
      const prevLowerBand = lowerBand,
        prevUpperBand = upperBand;
      const lowerHold = fin(lowerCore) && fin(prevLowerBand) && at(C, i, 1) > prevLowerBand && lowerRaw <= lowerCore;
      const upperHold = fin(upperCore) && fin(prevUpperBand) && at(C, i, 1) < prevUpperBand && upperRaw >= upperCore;
      lowerCore = lowerHold ? lowerCore : lowerRaw;
      upperCore = upperHold ? upperCore : upperRaw;
      lowerAnchorW = lowerHold && lowerLive ? lowerAnchorW : lowerWidth;
      upperAnchorW = upperHold && upperLive ? upperAnchorW : upperWidth;
      const lowerRelax = lowerLive ? p.ratchetRelax * Math.max(0, nz(lowerWidth - lowerAnchorW, 0)) : 0;
      const upperRelax = upperLive ? p.ratchetRelax * Math.max(0, nz(upperWidth - upperAnchorW, 0)) : 0;
      lowerBand = Math.max(lowerRaw, lowerCore - lowerRelax);
      upperBand = Math.min(upperRaw, upperCore + upperRelax);

      const priceFlipUp = prevTrend === -1 && c > prevUpperBand,
        priceFlipDown = prevTrend === 1 && c < prevLowerBand;
      const trendAge = i - trendStartBar;
      const cfw = Math.max(p.charFlipMinAge, 3);
      const trendSideTqi = prevTrend === 1 ? upDirQ : downDirQ,
        counterSideTqi = prevTrend === 1 ? downDirQ : upDirQ;
      const cfBase = yes(p.charFlip) && useTqi && trendAge >= p.charFlipMinAge && counterSideTqi > p.charFlipHigh && trendSideTqi < p.charFlipLow;
      const charFlipDown = cfBase && prevTrend === 1 && c < at(C, i, cfw),
        charFlipUp = cfBase && prevTrend === -1 && c > at(C, i, cfw);
      st[i] = i === 0 ? 1 : priceFlipUp || charFlipUp ? 1 : priceFlipDown || charFlipDown ? -1 : prevTrend;
      if (st[i] !== prevTrend) trendStartBar = i;
      const flipUp = i > 0 && st[i] === 1 && st[i - 1] === -1,
        flipDown = i > 0 && st[i] === -1 && st[i - 1] === 1;
      const charFlipFired = (charFlipUp && !priceFlipUp && flipUp) || (charFlipDown && !priceFlipDown && flipDown);

      // 6.32 / 6.35 directional TQI and dynamic TP
      const dirTqi = st[i] === 1 ? upSigTqi : downSigTqi;
      let dynScale = 1;
      if (useDynTp) {
        const wS = p.dynTqiWeight + p.dynVolWeight;
        const raw = (clamp(dirTqi, 0, 1) * p.dynTqiWeight + mapClamp(vr, 0.5, 2, 0, 1) * p.dynVolWeight) / (wS > 0 ? wS : 1);
        dynScale = wS > 0 ? p.dynMinScale + raw * (p.dynMaxScale - p.dynMinScale) : 1;
      }
      const tp1Floor = Math.min(p.dynFloorR1, p.dynCeilR3),
        tp2Floor = Math.min(p.dynFloorR1 * (fixedTp2R / Math.max(fixedTp1R, 0.01)), p.dynCeilR3),
        tp3Floor = Math.min(p.dynFloorR1 * (fixedTp3R / Math.max(fixedTp1R, 0.01)), p.dynCeilR3);
      const liveTp1R = useDynTp ? clamp(fixedTp1R * dynScale, tp1Floor, p.dynCeilR3) : fixedTp1R,
        liveTp2R = useDynTp ? clamp(fixedTp2R * dynScale, tp2Floor, p.dynCeilR3) : fixedTp2R,
        liveTp3R = useDynTp ? clamp(fixedTp3R * dynScale, tp3Floor, p.dynCeilR3) : fixedTp3R;

      // 6.4 pivots and signal score
      const volZ = hasVolume[i] ? volZRaw[i] : 0;
      if (fin(pivH[i])) {
        lastPivotHigh = pivH[i];
        lastPivotHighBar = i - p.pivotLen;
      }
      if (fin(pivL[i])) {
        lastPivotLow = pivL[i];
        lastPivotLowBar = i - p.pivotLen;
      }
      const validLowPivot = fin(lastPivotLow) && i - lastPivotLowBar <= p.pivotMaxAge && lastPivotLow < c;
      const validHighPivot = fin(lastPivotHigh) && i - lastPivotHighBar <= p.pivotMaxAge && lastPivotHigh > c;
      const reentryHigh = at(reHigh, i, 1),
        reentryLow = at(reLow, i, 1);
      const isBuy = st[i] === 1;
      const dirMove = isBuy ? c - at(C, i, 3) : at(C, i, 3) - c;
      const bdMom = mapClamp(safeDiv(dirMove, rawAtr[i], 0), 0.2, 1.5, 0, 17);
      const bdEr = mapClamp(er[i], 0.1, 0.5, 0, 17);
      const bdVol = useVol && hasVolume[i] ? mapClamp(volZ, 0, 2, 0, 17) : 0;
      const rsiAligned = isBuy ? rsi[i] : 100 - rsi[i];
      const rsiLimit = isBuy ? p.rsiOB : 100 - p.rsiOS;
      const bdRsi = useRsi ? mapClamp(rsiAligned, 45, 60, 0, 17) * mapClamp(rsiAligned, rsiLimit - 5, rsiLimit, 1, 0) : 0;
      const pivDist = isBuy && fin(lastPivotLow) ? Math.abs(c - lastPivotLow) : !isBuy && fin(lastPivotHigh) ? Math.abs(lastPivotHigh - c) : 0;
      const pivotAvailable = isBuy ? validLowPivot : validHighPivot;
      const bdStruct = useStructure && pivotAvailable ? mapClamp(safeDiv(pivDist, rawAtr[i], 0), 0, 1.5, 16, 6) : 0;
      const bandBreak = isBuy ? c - prevUpperBand : prevLowerBand - c;
      const reentryBreak = reentryOn ? (isBuy ? c - reentryHigh : reentryLow - c) : 0;
      const breakDepth = Math.max(0, nz(flipUp || flipDown ? bandBreak : reentryBreak, 0));
      const bdBreak = mapClamp(safeDiv(breakDepth, rawAtr[i], 0), 0, 1, 0, 16);
      const scoreMax = 50 + (useVol && hasVolume[i] ? 17 : 0) + (useRsi ? 17 : 0) + (useStructure && pivotAvailable ? 16 : 0);
      const score = (100 * (bdMom + bdEr + bdVol + bdRsi + bdStruct + bdBreak)) / scoreMax;

      // ---- 7. signal logic ----
      let confirmedBuy = false,
        confirmedSell = false,
        tp1Event = false,
        tp2Event = false,
        tp3Event = false,
        slEvent = false,
        beMovedEvent = false,
        rebasedEvent = false,
        cancelledEvent = false,
        timeoutFlag = false,
        flipExitFlag = false,
        closedThisBar = false;
      const rawBuy = flipUp && confirmed && warmed,
        rawSell = flipDown && confirmed && warmed;
      const confirmedCharFlip = charFlipFired && confirmed && warmed;
      const calculationEpoch = learn.epoch;
      const slip = p.slippageTicks * tick,
        through = p.tpThroughTicks * tick;
      if (st[i] !== prevTrend) reentriesThisTrend = 0;

      // next-bar-open model: re-base the plan to this bar's open first
      if (trade.active && trade.pendingRebase && confirmed && i > trade.entryBar) {
        trade.pendingRebase = false;
        const fillPrice = onTick(O[i] + trade.side * slip);
        const fillRisk = trade.side * (fillPrice - trade.sl);
        if (fillRisk >= Math.max(p.minRiskTicks * tick * (1 - 1e-6), REBASE_MIN_RISK * trade.risk)) {
          const d1 = Math.max(tick, downTick(fillRisk * trade.r1));
          const d2 = Math.max(d1, downTick(fillRisk * trade.r2));
          const d3 = Math.max(d2, downTick(fillRisk * trade.r3));
          trade.entry = fillPrice;
          trade.risk = fillRisk;
          trade.tp1 = onTick(fillPrice + trade.side * d1);
          trade.tp2 = onTick(fillPrice + trade.side * d2);
          trade.tp3 = onTick(fillPrice + trade.side * d3);
          trade.r1 = d1 / fillRisk;
          trade.r2 = d2 / fillRisk;
          trade.r3 = d3 / fillRisk;
          trade.costR = (Math.abs(fillPrice) * p.feePct) / 100 / fillRisk;
          rebasedEvent = true;
        } else {
          trade.active = false;
          trade.remaining = 0;
          trade.costR = 0;
          closedThisBar = true;
          cancelledEvent = true;
          lastExitReason = "CANCELLED";
          lastExitR = 0;
        }
      }

      // settle the open trade with this bar's high and low; the stop wins a bar that reaches both
      if (trade.active && confirmed && i > trade.entryBar) {
        const s = trade.side;
        const stopHit = s === 1 ? L[i] <= trade.sl : H[i] >= trade.sl;
        const opposite = s !== st[i];
        const timedOut = i - trade.entryBar >= p.tradeMaxAge;
        let exitReason = "";
        if (stopHit) {
          const exitFill = (s === 1 ? Math.min(O[i], trade.sl) : Math.max(O[i], trade.sl)) - s * slip;
          takeFill(exitFill, trade.remaining);
          slEvent = true;
          exitReason = trade.beMoved ? "BE" : "SL";
        } else {
          if (!trade.hit1 && (s === 1 ? H[i] >= trade.tp1 + through : L[i] <= trade.tp1 - through)) {
            trade.hit1 = true;
            takeFill(trade.tp1, 1 / 3);
            tp1Event = true;
          }
          if (!trade.hit2 && (s === 1 ? H[i] >= trade.tp2 + through : L[i] <= trade.tp2 - through)) {
            trade.hit2 = true;
            takeFill(trade.tp2, 1 / 3);
            tp2Event = true;
          }
          if (!trade.hit3 && (s === 1 ? H[i] >= trade.tp3 + through : L[i] <= trade.tp3 - through)) {
            trade.hit3 = true;
            takeFill(trade.tp3, trade.remaining);
            tp3Event = true;
            exitReason = "TP3";
          } else if (opposite || timedOut) {
            takeFill(c - s * slip, trade.remaining);
            flipExitFlag = opposite;
            timeoutFlag = !opposite;
            exitReason = opposite ? "FLIP" : "TIMEOUT";
          }
          if (tp1Event && yes(p.breakeven) && exitReason === "") {
            trade.sl = trade.entry;
            trade.beMoved = true;
            beMovedEvent = true;
          }
        }
        if (exitReason) {
          lastExitReason = exitReason;
          lastExitR = trade.takenR - trade.costR;
          lastExitBar = i;
          record(lastExitR, trade.epoch);
          trade.active = false;
          closedThisBar = true;
        }
      }

      // optional continuation entry after a trade of this trend leg closed
      const reentryReady =
        reentryOn && confirmed && warmed && !trade.active && !closedThisBar && !(flipUp || flipDown) && fin(lastExitBar) && lastExitBar > trendStartBar && i - lastExitBar >= p.reentryCooldown && reentriesThisTrend < p.maxReentries;
      const reBuy = reentryReady && st[i] === 1 && c > reentryHigh,
        reSell = reentryReady && st[i] === -1 && c < reentryLow;
      const wantLong = rawBuy || reBuy,
        wantShort = rawSell || reSell;
      let sigGradeScore = NaN,
        sigGradeTqi = NaN;

      if ((wantLong || wantShort) && !trade.active) {
        const d = wantLong ? 1 : -1;
        const isReentry = reBuy || reSell;
        const adaptive = p.gradeMode === "Adaptive percentiles";
        const ready = scoreHist.length >= GRADE_MIN_SAMPLE;
        sigGradeScore = adaptive ? (ready ? pctRank(scoreHist, score) : NaN) : score;
        sigGradeTqi = adaptive ? (ready ? pctRank(tqiHist, dirTqi) / 100 : NaN) : dirTqi;
        const grade = fin(sigGradeScore) ? gradeIdx(sigGradeScore) : -1;
        const minGradeIdx = p.minGrade === "A+" ? 0 : p.minGrade === "A" ? 1 : p.minGrade === "B" ? 2 : 3;
        const passGrade = grade < 0 || grade <= minGradeIdx;
        if (!isReentry) {
          scoreHist.push(score);
          tqiHist.push(dirTqi);
          if (scoreHist.length > GRADE_HIST) {
            scoreHist.shift();
            tqiHist.shift();
          }
        }
        const entry = onTick(c + d * slip);
        const pivotUsable = d === 1 ? validLowPivot : validHighPivot;
        const pivotBase = d === 1 ? (pivotUsable ? lastPivotLow : L[i]) : pivotUsable ? lastPivotHigh : H[i];
        const buffer = slMult * rawAtr[i];
        const cap = Math.max(p.slMaxDist, slMult) * rawAtr[i];
        const rawStop = d === 1 ? Math.max(Math.min(pivotBase - buffer, entry - buffer), entry - cap) : Math.min(Math.max(pivotBase + buffer, entry + buffer), entry + cap);
        const stop = d === 1 ? downTick(rawStop) : upTick(rawStop);
        const risk = d * (entry - stop);
        const d1 = Math.max(tick, Math.max(downTick(risk * liveTp1R), useDynTp ? upTick(risk * tp1Floor) : 0));
        const d2 = Math.max(d1, Math.max(downTick(risk * liveTp2R), useDynTp ? upTick(risk * tp2Floor) : 0));
        const d3 = Math.max(d2, Math.max(downTick(risk * liveTp3R), useDynTp ? upTick(risk * tp3Floor) : 0));
        const tp1 = onTick(entry + d * d1),
          tp2 = onTick(entry + d * d2),
          tp3 = onTick(entry + d * d3);
        const tol = tick * 1e-6;
        const ceilingValid = !useDynTp || d3 <= risk * p.dynCeilR3 + tol;
        const stopLive = fin(stop) && d * (c - stop) > tol;
        const levelsValid = stopLive && fin(risk) && risk >= p.minRiskTicks * tick - tol && d * (tp1 - entry) >= tick - tol && ceilingValid;
        const passScore = p.minScore <= 0 || score >= p.minScore;
        const passTqi = p.minTqi <= 0 || !useTqi || dirTqi >= p.minTqi;
        if (levelsValid && passScore && passTqi && passGrade) {
          Object.assign(trade, {
            active: true,
            side: d,
            entryBar: i,
            entry,
            sl: stop,
            risk,
            tp1,
            tp2,
            tp3,
            r1: (d * (tp1 - entry)) / risk,
            r2: (d * (tp2 - entry)) / risk,
            r3: (d * (tp3 - entry)) / risk,
            hit1: false,
            hit2: false,
            hit3: false,
            beMoved: false,
            pendingRebase: p.entryModel === "Next bar open",
            reentry: isReentry,
            takenR: 0,
            costR: (Math.abs(entry) * p.feePct) / 100 / risk,
            remaining: 1,
            epoch: calculationEpoch,
            score,
          });
          if (isReentry) reentriesThisTrend += 1;
          confirmedBuy = d === 1;
          confirmedSell = d === -1;
        }
      }
      const gradeValue = confirmedBuy || confirmedSell ? nz(sigGradeScore, 0) : 0;

      // ---- outputs ----
      const showLine = yes(p.showBands) && warmed;
      out.stUp[i] = showLine && st[i] === 1 ? lowerBand : NaN;
      out.stDown[i] = showLine && st[i] === -1 ? upperBand : NaN;
      if (yes(p.tqiColor) && useTqi) lineAlpha[i] = 1 - clamp(Math.round(mapClamp(tqi, 0.1, 0.9, 70, 0)), 0, 100) / 100;
      out.trend[i] = st[i];
      out.tqi[i] = tqi;
      out.dirTqi[i] = dirTqi;
      out.score[i] = score;
      if (alertsOn) {
        const b = confirmedBuy,
          s = confirmedSell;
        out.buy[i] = +b;
        out.sell[i] = +s;
        out.buyAPlus[i] = +(b && gradeValue >= p.gradeScoreAPlus);
        out.sellAPlus[i] = +(s && gradeValue >= p.gradeScoreAPlus);
        out.buyA[i] = +(b && gradeValue >= p.gradeScoreA);
        out.sellA[i] = +(s && gradeValue >= p.gradeScoreA);
        out.buyB[i] = +(b && gradeValue >= p.gradeScoreB);
        out.sellB[i] = +(s && gradeValue >= p.gradeScoreB);
        out.buyTqiAPlus[i] = +(useTqi && b && sigGradeTqi >= p.gradeTqiAPlus);
        out.sellTqiAPlus[i] = +(useTqi && s && sigGradeTqi >= p.gradeTqiAPlus);
        out.buyTqiA[i] = +(useTqi && b && sigGradeTqi >= p.gradeTqiA);
        out.sellTqiA[i] = +(useTqi && s && sigGradeTqi >= p.gradeTqiA);
        out.buyTqiB[i] = +(useTqi && b && sigGradeTqi >= p.gradeTqiB);
        out.sellTqiB[i] = +(useTqi && s && sigGradeTqi >= p.gradeTqiB);
        out.tp1[i] = +tp1Event;
        out.tp2[i] = +tp2Event;
        out.tp3[i] = +tp3Event;
        out.sl[i] = +slEvent;
        out.timeout[i] = +timeoutFlag;
        out.flipExit[i] = +flipExitFlag;
        out.entryCancelled[i] = +cancelledEvent;
        out.charFlip[i] = +confirmedCharFlip;
        out.anySignal[i] = +(b || s);
      }

      // ---- 9. labels and the trade's lines ----
      const signal = confirmedBuy || confirmedSell;
      if (yes(p.showSignals) && signal) {
        const side = (trade.reentry ? "RE-" : "") + (confirmedBuy ? "BUY" : "SELL");
        signalLabels.push({
          time: i,
          price: confirmedBuy ? L[i] : H[i],
          text: `${confirmedBuy ? "▲" : "▼"} ${side}  ${Math.round(trade.score)}`,
          color: WHITE,
          background: confirmedBuy ? BULL : BEAR,
          position: confirmedBuy ? "below" : "above",
          size: "small",
        });
      }
      if (yes(p.showRisk)) {
        if (signal && fin(trade.sl)) {
          const tpText = (k) => `TP${k} ${fmt(trade[`tp${k}`])}${useDynTp ? ` (${trade[`r${k}`].toFixed(1)}R)` : ""}`;
          vis = {
            from: i,
            end: i + p.labelOffset,
            labelAt: i + p.labelOffset + 2,
            rows: {
              entry: { price: trade.entry, color: GRAY, width: 2, style: "solid", text: `ENTRY ${fmt(trade.entry)}`, bg: tint(GRAY, 0.4) },
              sl: { price: trade.sl, color: SL_COLOR, width: 2, style: "solid", text: `SL ${fmt(trade.sl)}`, bg: tint(SL_COLOR, 0.4) },
              tp1: { price: trade.tp1, color: TP_COLOR, width: 1, style: "dashed", text: tpText(1), bg: tint(TP_COLOR, 0.4) },
              tp2: { price: trade.tp2, color: TP_COLOR, width: 1, style: "dashed", text: tpText(2), bg: tint(TP_COLOR, 0.4) },
              tp3: { price: trade.tp3, color: TP_COLOR, width: 2, style: "dashed", text: tpText(3), bg: tint(TP_COLOR, 0.4) },
            },
          };
        } else if (trade.active && vis) {
          vis.end = i + p.labelOffset;
          vis.labelAt = i + p.labelOffset + 2;
        }
        if (vis && !signal) {
          const r = vis.rows;
          if (rebasedEvent) {
            for (const k of ["entry", "tp1", "tp2", "tp3"]) r[k].price = trade[k];
            r.entry.text = `ENTRY ${fmt(trade.entry)}`;
            for (const k of [1, 2, 3]) r[`tp${k}`].text = `TP${k} ${fmt(trade[`tp${k}`])}${useDynTp ? ` (${trade[`r${k}`].toFixed(1)}R)` : ""}`;
          }
          if (beMovedEvent) {
            r.sl.price = trade.sl;
            r.sl.text = `SL (BE) ${fmt(trade.sl)}`;
          }
          if (yes(p.showHits))
            [tp1Event, tp2Event, tp3Event].forEach((hit, k) => {
              if (!hit) return;
              r[`tp${k + 1}`].color = HIT;
              r[`tp${k + 1}`].text = `TP${k + 1} HIT`;
            });
          if (closedThisBar) {
            r.entry.text = `${lastExitReason} | ${signedR(lastExitR)}R`;
            r.entry.bg = tint(GRAY, 0.4);
            for (const k of Object.keys(r)) r[k].color = GRAY;
          }
        }
      }
    }

    // bar index (past the latest bar too) to time
    const step = n > 1 ? bars[n - 1].time - bars[n - 2].time : 60;
    const t = (k) => (k < n ? bars[Math.max(0, k)].time : bars[n - 1].time + (k - (n - 1)) * step);
    const lines = [],
      labels = signalLabels.slice(-495).map((l) => ({ ...l, time: t(l.time) }));
    if (vis)
      for (const row of Object.values(vis.rows)) {
        lines.push({ from: t(vis.from), p1: row.price, to: t(vis.end), p2: row.price, color: row.color, width: row.width, style: row.style });
        labels.push({ time: t(vis.labelAt), price: row.price, text: row.text, color: WHITE, background: row.bg, position: "right", size: "small" });
      }
    return { ...out, lineAlpha: { stUp: lineAlpha, stDown: lineAlpha }, shapes: { lines, labels } };
  },
};

// Decimal places of a tick size, for prices shown like Pine's format.mintick (NQ: 2).
function decimals(tick) {
  for (let d = 0; d <= 8; d++) if (Math.abs(tick * 10 ** d - Math.round(tick * 10 ** d)) < 1e-9) return d;
  return 8;
}
