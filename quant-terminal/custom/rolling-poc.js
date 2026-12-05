// Rolling Point of Control, rewritten from my TradingView script by AlgoAlpha ("AlgoAlpha - Rolling
// POC"). Every bar builds a 15-row volume profile of the last 40 bars; its busiest row is the point
// of control (POC), smoothed, drawn as a line that glows green above price and red below, shaded
// towards price. The 40-bar high and low fade as price moves away from them, and the latest
// profile is drawn to the right of the last bar, its POC row in yellow. Alerts: price crossing
// (over, under) the POC, and the POC trend changing (bullish, bearish).
//
// My settings are the defaults: volume profile, 40-bar lookback, 15 rows, width 30, trend period
// 25, smoothing, fill and profile on, trend off.
const YN = ["Yes", "No"];
const FG = "#d1d4dc"; // chart.fg_color on a dark chart
const parse = (c) => {
  const v = parseInt(c.slice(1), 16);
  return [v >> 16, (v >> 8) & 255, v & 255];
};
const rgba = (hex, a) => `rgba(${parse(hex).join(",")},${a})`;
// color.from_gradient(value, bottom, top, bottomColor, topColor) with colours as [hex, opacity]
function gradient(v, bottom, top, [c1, a1], [c2, a2]) {
  if (!Number.isFinite(v) || !Number.isFinite(top)) return null;
  const t = top === bottom ? 0 : Math.max(0, Math.min(1, (v - bottom) / (top - bottom)));
  const x = parse(c1),
    y = parse(c2);
  const mix = x.map((k, j) => Math.round(k + (y[j] - k) * t));
  return `rgba(${mix.join(",")},${+(a1 + (a2 - a1) * t).toFixed(3)})`;
}
export default {
  name: "AlgoAlpha - Rolling POC",
  overlay: true,
  inputs: [
    { key: "ptype", label: "Profile type", type: "select", options: ["Volume Profile", "Price Profile"], default: "Volume Profile" },
    { key: "plook", label: "Profile lookback", type: "int", default: 40, min: 1 },
    { key: "res", label: "Profile resolution", type: "int", default: 15, min: 1 },
    { key: "scale", label: "Profile horizontal scale", type: "int", default: 30, min: 1 },
    { key: "hlen", label: "Trend period", type: "int", default: 25, min: 1 },
    { key: "smooth", label: "Smooth POC", type: "select", options: YN, default: "Yes" },
    { key: "fill", label: "Show fill", type: "select", options: YN, default: "Yes" },
    { key: "profile", label: "Show profile", type: "select", options: YN, default: "Yes" },
    { key: "trend", label: "Show trend", type: "select", options: YN, default: "No" },
  ],
  outputs: [
    { key: "poc", label: "POC", color: "#00ffbb" },
    { key: "rangeHigh", label: "Range High", color: FG },
    { key: "rangeLow", label: "Range Low", color: FG },
    { key: "hpoc", label: "Trend", color: "#00ffbb" },
    { key: "hpoc1", label: "Trend (1 bar back)", color: "#00ffbb" },
    { key: "cross", label: "Price Crossing Point of Control", kind: "histogram", color: "#00ffbb", hidden: true },
    { key: "crossOver", label: "Price Crossing Over Point of Control", kind: "histogram", color: "#00ffbb", hidden: true },
    { key: "crossUnder", label: "Price Crossing Under Point of Control", kind: "histogram", color: "#ff1100", hidden: true },
    { key: "trendChange", label: "Trend Change", kind: "histogram", color: "#00ffbb", hidden: true },
    { key: "bullishTrend", label: "Bullish Trend Change", kind: "histogram", color: "#00ffbb", hidden: true },
    { key: "bearishTrend", label: "Bearish Trend Change", kind: "histogram", color: "#ff1100", hidden: true },
  ],
  calc(bars, p, ta) {
    const n = bars.length,
      look = p.plook,
      rows = p.res;
    const GREEN = "#00ffbb",
      RED = "#ff1100",
      YELLOW = "#ffeb3b";
    const H = bars.map((b) => b.high),
      L = bars.map((b) => b.low),
      C = bars.map((b) => b.close),
      V = bars.map((b) => b.volume ?? NaN);
    const volumeProfile = p.ptype === "Volume Profile";
    const raw = new Array(n).fill(NaN);
    // the profile of the window ending at bar i: the latest 41 bars (look + 1, as the script's loop)
    const profileAt = (i) => {
      let max = -Infinity,
        min = Infinity;
      const ks = [];
      for (let k = i; k >= i - look; k--) {
        ks.push(k);
        if (k >= 0) {
          max = Math.max(max, H[k]);
          min = Math.min(min, L[k]);
        }
      }
      const step = (max - min) / rows;
      const bins = [];
      for (let b = 0; b < rows; b++) {
        const bottom = min + b * step,
          top = min + (b + 1) * step;
        let size = 0;
        for (const k of ks) {
          // bars before the chart's first are na: inside every row, and na volume makes the row na
          const inBin = k < 0 ? true : !(L[k] > top || H[k] < bottom);
          if (inBin) size += volumeProfile ? (k < 0 ? NaN : V[k]) : 1;
        }
        bins.push({ bottom, top, size });
      }
      let best = -Infinity,
        bi = -1;
      bins.forEach((x, b) => {
        if (x.size > best) {
          best = x.size;
          bi = b;
        }
      });
      return { bins, poc: (bins[Math.max(0, bi)].top + bins[Math.max(0, bi)].bottom) / 2, max: best };
    };
    for (let i = 0; i < n; i++) raw[i] = profileAt(i).poc;
    const hpoc = ta.wma(raw, p.hlen);
    const poc = p.smooth === "Yes" ? ta.sma(raw, Math.round(Math.sqrt(look))) : raw;
    const half = Math.floor(look / 2);
    const above = C.map((c, i) => c - poc[i]),
      below = C.map((c, i) => poc[i] - c);
    const rh = ta.highest(H, look),
      rl = ta.lowest(L, look);
    const hiAbove = ta.highest(above, half),
      hiBelow = ta.highest(below, half);
    const hiRh = ta.highest(rh.map((v, i) => v - C[i]), half),
      hiRl = ta.highest(rl.map((v, i) => C[i] - v), half);
    const pocColors = C.map((c, i) =>
      c > poc[i] ? gradient(above[i], 0, hiAbove[i], [GREEN, 1], [FG, 0.6]) : gradient(below[i], 0, hiBelow[i], [RED, 1], [FG, 0.6]),
    );
    const out = {
      poc,
      rangeHigh: rh,
      rangeLow: rl,
      hpoc: p.trend === "Yes" ? hpoc : new Array(n).fill(NaN),
      hpoc1: p.trend === "Yes" ? hpoc.map((_, i) => (i ? hpoc[i - 1] : NaN)) : new Array(n).fill(NaN),
      lineColors: {
        poc: pocColors,
        rangeHigh: rh.map((v, i) => gradient(v - C[i], 0, hiRh[i], [FG, 1], [FG, 0.1])),
        rangeLow: rl.map((v, i) => gradient(C[i] - v, 0, hiRl[i], [FG, 1], [FG, 0.1])),
        hpoc: hpoc.map((v, i) => (i && v > hpoc[i - 1] ? GREEN : RED)),
        hpoc1: hpoc.map((v, i) => (i && v > hpoc[i - 1] ? GREEN : RED)),
      },
      fills: [],
    };
    const cross = (a, b, i, up) => i > 0 && (up ? a[i] > b[i] && a[i - 1] <= b[i - 1] : a[i] < b[i] && a[i - 1] >= b[i - 1]);
    const hp1 = hpoc.map((_, i) => (i ? hpoc[i - 1] : NaN));
    out.crossOver = C.map((_, i) => (cross(C, poc, i, true) ? 1 : 0));
    out.crossUnder = C.map((_, i) => (cross(C, poc, i, false) ? 1 : 0));
    out.cross = out.crossOver.map((v, i) => v || out.crossUnder[i]);
    out.bullishTrend = hpoc.map((_, i) => (cross(hpoc, hp1, i, true) ? 1 : 0));
    out.bearishTrend = hpoc.map((_, i) => (cross(hpoc, hp1, i, false) ? 1 : 0));
    out.trendChange = out.bullishTrend.map((v, i) => v || out.bearishTrend[i]);
    if (p.fill === "Yes") {
      const up = C.map((c, i) => c > poc[i]);
      out.fills.push({
        a: up.map((u, i) => (u ? L[i] : H[i])),
        b: poc,
        colorsA: up.map((u) => rgba(u ? GREEN : RED, 0)),
        colorsB: up.map((u) => rgba(u ? GREEN : RED, 0.4)),
      });
    }
    if (p.trend === "Yes") out.fills.push({ a: "hpoc", b: "hpoc1", colors: hpoc.map((v, i) => (i && v > hpoc[i - 1] ? GREEN : RED)) });
    // the latest profile, right of the last bar
    if (p.profile === "Yes" && n > 1) {
      const step = bars[n - 1].time - bars[n - 2].time;
      const at = (k) => bars[n - 1].time + (k - (n - 1)) * step;
      const { bins, max } = profileAt(n - 1);
      const right = n - 1 + 7 + p.scale;
      let left = right;
      const boxes = bins.map((b) => {
        left = right - (Math.round(b.size) / Math.round(max)) * p.scale;
        return { from: at(left), to: at(right), top: b.top, bottom: b.bottom, fill: b.size === max ? YELLOW : FG, border: "#363a45" };
      });
      out.shapes = { boxes, lines: [{ from: bars[n - 1].time, p1: raw[n - 1], to: at(left), p2: raw[n - 1], color: YELLOW, width: 1 }] };
    }
    return out;
  },
};
