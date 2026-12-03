// Dynamic S/R Levels - MTF (1-Week, Strong/Spaced), rewritten from my TradingView script.
// Pivot highs and lows (10 bars each side) on the 15-minute, 30-minute, 1-hour and 4-hour candles
// over the chart's last week (50 to 500 bars) become resistance and support. A level is drawn
// only if price touched it (within 0.20%) at least 4 times, at least 2 of them followed by a
// strong move (more than half an ATR(14) within 2 bars), and it is at least 0.5% from levels
// already kept for that timeframe; at most 4 per timeframe and side.
//
// Like the script, it works the levels out again on every bar and adds new lines each time
// (TradingView keeps the newest 500 lines and 500 labels), each from a week before that bar,
// extended to the right. Labels ("15m R", "4H S") go on every 30th bar.
//
// The higher-timeframe candles are built from the chart's own bars, and each one's pivot counts
// from the bar where that candle closes, as request.security does without look-ahead. 4-hour
// candles start with the trading session (6pm New York on CME futures). A timeframe below the
// chart's own isn't shown (that needs lower-timeframe data), so on a daily chart nothing is.
//
// My settings are the defaults: all four timeframes, pivots 10/10, 4 touches, 0.20%, strong
// reactions on, spacing 0.50%, 4 per timeframe, width 2, extend right, labels every 30 bars.
const YN = ["Yes", "No"];
const yes = (v) => v === "Yes";
const rgba = (hex, a) => {
  const v = parseInt(hex.slice(1), 16);
  return `rgba(${v >> 16},${(v >> 8) & 255},${v & 255},${a})`;
};
// color.new(color.X, transparency)
const TIMEFRAMES = [
  { name: "15m", seconds: 900, show: "show15m", res: rgba("#FF5252", 0.8), sup: rgba("#4CAF50", 0.8) },
  { name: "30m", seconds: 1800, show: "show30m", res: rgba("#FF9800", 0.8), sup: rgba("#2196F3", 0.8) },
  { name: "1H", seconds: 3600, show: "show1h", res: rgba("#FF5252", 0.9), sup: rgba("#4CAF50", 0.9) },
  { name: "4H", seconds: 14400, show: "show4h", res: rgba("#E040FB", 0.9), sup: rgba("#00897B", 0.9) },
];
const MAX_LINES = 500, // max_lines_count
  MAX_LABELS = 500, // max_labels_count
  MAX_SCAN = 500; // the script's loop limits
const tfs = (x) => ({ ...x, group: "Timeframes" });
const det = (x) => ({ ...x, group: "Detection" });
const filt = (x) => ({ ...x, group: "Filtering / Limits" });
const vis = (x) => ({ ...x, group: "Visuals" });

export default {
  name: "Dynamic S/R Levels - MTF",
  overlay: true,
  inputs: [
    tfs({ key: "show15m", label: "Show 15m levels", type: "select", options: YN, default: "Yes" }),
    tfs({ key: "show30m", label: "Show 30m levels", type: "select", options: YN, default: "Yes" }),
    tfs({ key: "show1h", label: "Show 1H levels", type: "select", options: YN, default: "Yes" }),
    tfs({ key: "show4h", label: "Show 4H levels", type: "select", options: YN, default: "Yes" }),
    det({ key: "pivotLeft", label: "Pivot left bars", type: "int", default: 10, min: 1 }),
    det({ key: "pivotRight", label: "Pivot right bars", type: "int", default: 10, min: 1 }),
    det({ key: "minTouches", label: "Minimum touches (strength)", type: "int", default: 4, min: 1, max: 20 }),
    det({ key: "touchPct", label: "Touch threshold %", type: "float", default: 0.2, min: 0.05, max: 5, step: 0.05 }),
    det({ key: "strong", label: "Require strong reactions (ATR-scaled)", type: "select", options: YN, default: "Yes" }),
    filt({ key: "spacingPct", label: "Minimum spacing between levels (%)", type: "float", default: 0.5, min: 0.05, max: 5, step: 0.05 }),
    filt({ key: "maxPerTF", label: "Max levels per timeframe", type: "int", default: 4, min: 1, max: 20 }),
    filt({ key: "raw", label: "Bypass filters (debug: draw raw MTF pivots)", type: "select", options: YN, default: "No" }),
    vis({ key: "lineWidth", label: "Line width", type: "int", default: 2, min: 1, max: 5 }),
    vis({ key: "extend", label: "Extend lines", type: "select", options: ["None", "Right", "Both"], default: "Right" }),
    vis({ key: "showLabels", label: "Show labels", type: "select", options: YN, default: "Yes" }),
    vis({ key: "labelEvery", label: "Label every N bars", type: "int", default: 30, min: 1, max: 200 }),
  ],
  // the script's hidden "Current Price" plot
  outputs: [{ key: "price", label: "Current Price", kind: "line", color: "#787B86", hidden: true }],
  calc(bars, p, ta) {
    const n = bars.length;
    const H = bars.map((b) => b.high),
      L = bars.map((b) => b.low),
      C = bars.map((b) => b.close),
      T = bars.map((b) => b.time);
    const out = { price: C };
    if (n < 2) return out;
    const tf = ta.chartInfo(bars).tfSeconds || T[1] - T[0];
    const barsPerDay = tf < 86400 ? 86400 / tf : 1;
    const lookback = Math.min(Math.max(Math.floor(barsPerDay * 7), 50), MAX_SCAN);
    const atr = ta.atr(bars, 14);
    const thrPct = p.touchPct / 100;
    const needStrong = yes(p.strong) ? Math.floor(p.minTouches * 0.6) : 0;

    // each timeframe's pivots, as the chart sees them bar by bar
    const frames = [];
    for (const f of TIMEFRAMES) {
      if (!yes(p[f.show]) || f.seconds < tf) continue;
      const keyOf = f.seconds === 14400 ? (t) => ta.periodKey(t, "4h") : (t) => Math.floor(t / f.seconds);
      const candles = []; // { h, l, end: the chart bar it closes on }
      let key = null;
      for (let i = 0; i < n; i++) {
        const k = keyOf(T[i]);
        const c = candles[candles.length - 1];
        if (c && k === key) {
          if (H[i] > c.h) c.h = H[i];
          if (L[i] < c.l) c.l = L[i];
          c.end = i;
        } else candles.push({ h: H[i], l: L[i], end: i });
        key = k;
      }
      const ph = ta.pivothigh(candles.map((c) => c.h), p.pivotLeft, p.pivotRight);
      const pl = ta.pivotlow(candles.map((c) => c.l), p.pivotLeft, p.pivotRight);
      // request.security without look-ahead: a candle's value from the bar it closes on until the next one closes
      const res = new Array(n).fill(NaN),
        sup = new Array(n).fill(NaN);
      candles.forEach((c, k) => {
        const until = k + 1 < candles.length ? candles[k + 1].end : n;
        for (let i = c.end; i < until; i++) {
          res[i] = ph[k];
          sup[i] = pl[k];
        }
      });
      frames.push({ ...f, series: [res, sup] });
    }

    // How many times price came within the threshold of a level over the lookback, and how many of
    // those were followed by a move of more than half an ATR over the next 2 bars.
    const touches = (level, e) => {
      const thr = level * thrPct;
      const count = Math.min(lookback, e + 1, MAX_SCAN);
      let t = 0,
        s = 0;
      for (let i = 0; i < count; i++) {
        const j = e - i;
        const near = (H[j] >= level - thr && H[j] <= level + thr) || (L[j] >= level - thr && L[j] <= level + thr);
        if (!near) continue;
        t++;
        if (i >= 2 && i + 2 <= e && Number.isFinite(atr[j]) && Math.abs(C[j + 2] - C[j]) > atr[j] * 0.5) s++;
      }
      return [t, s];
    };
    const spaced = (level, kept) =>
      kept.every((o) => {
        const base = Math.max(Math.abs(level), Math.abs(o));
        return (base !== 0 ? (Math.abs(level - o) / base) * 100 : 100) >= p.spacingPct;
      });

    // what the script draws on bar e: lines, and labels if e is a label bar
    const extend = p.extend === "Right" ? "right" : p.extend === "Both" ? "both" : undefined;
    const drawAt = (e, withLabels) => {
      const lines = [],
        labels = [];
      const scan = Math.min(lookback, e + 1, MAX_SCAN);
      for (const f of frames) {
        f.series.forEach((series, side) => {
          const isRes = side === 0;
          const levels = []; // newest first, no repeats
          for (let i = 0; i < scan; i++) {
            const v = series[e - i];
            if (Number.isFinite(v) && !levels.includes(v)) levels.push(v);
          }
          const kept = [];
          // the script goes through them from its last entry, the oldest
          for (let i = levels.length - 1; i >= 0 && kept.length < p.maxPerTF; i--) {
            const lvl = levels[i];
            let draw = yes(p.raw);
            if (!draw) {
              const [t, s] = touches(lvl, e);
              draw = t >= p.minTouches && s >= needStrong && spaced(lvl, kept);
            }
            if (!draw) continue;
            const color = isRes ? f.res : f.sup;
            lines.push({ from: T[Math.max(0, e - Math.min(lookback, 500))], p1: lvl, to: T[e], p2: lvl, color, width: p.lineWidth, style: "solid", extend });
            if (withLabels)
              labels.push({ time: T[e], price: lvl, text: `${f.name} ${isRes ? "R" : "S"}`, color: "#ffffff", background: color, position: isRes ? "above" : "below", size: "tiny" });
            kept.push(lvl);
          }
        });
      }
      return { lines, labels };
    };

    // Walk back from the latest bar, as TradingView would have kept them: the newest 500 lines
    // (and of the oldest bar needed, its last-drawn lines) and the newest 500 labels.
    const lines = [],
      labels = [];
    const showLabels = yes(p.showLabels);
    const linesFrom = Math.max(0, n - 1 - 3 * MAX_SCAN); // far enough back for any real chart
    for (let e = n - 1; e >= 0; e--) {
      const wantLines = lines.length < MAX_LINES && e >= linesFrom;
      const labelBar = showLabels && e % p.labelEvery === 0 && labels.length < MAX_LABELS;
      if (!wantLines && !labelBar) {
        if (lines.length >= MAX_LINES || e < linesFrom) {
          if (!showLabels || labels.length >= MAX_LABELS) break;
        }
        continue;
      }
      const d = drawAt(e, labelBar);
      if (wantLines) lines.unshift(...d.lines.slice(Math.max(0, d.lines.length - (MAX_LINES - lines.length))));
      if (labelBar) labels.unshift(...d.labels.slice(Math.max(0, d.labels.length - (MAX_LABELS - labels.length))));
    }
    out.shapes = { lines, labels };
    return out;
  },
};
