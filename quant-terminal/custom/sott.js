// Stochastic Optimized Trend Tracker (SOTT), rewritten from my TradingView script by
// KivancOzbilgic and Anil Ozeksi (Mozilla Public License 2.0, https://mozilla.org/MPL/2.0/). A
// 500-bar stochastic smoothed by a 200-bar VIDYA (shown + 1000), and its Optimized Trend Tracker
// (OTT, 2 bars back) between the 1020 and 1080 bands. Alerts: Price Cross, Price Crossover (buy)
// and Price Crossunder (sell) of the stochastic and OTT.
//
// My settings are the defaults: %K length 500, smoothing 200, OTT period 2, percent 0.5, support
// line off. (The script's Buy/Sell labels, off by default, are left out; the alerts cover them.)
const YN = ["Yes", "No"];
// Pine's Var_Func: VIDYA, an EMA sped up or slowed by the 9-bar Chande momentum
function vidya(src, length) {
  const alpha = 2 / (length + 1),
    n = src.length;
  const up = src.map((v, i) => (i && v > src[i - 1] ? v - src[i - 1] : 0)),
    dn = src.map((v, i) => (i && v < src[i - 1] ? src[i - 1] - v : 0));
  const out = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    let su = 0,
      sd = 0;
    for (let k = Math.max(0, i - 8); k <= i; k++) {
      su += up[k];
      sd += dn[k];
    }
    const cmo = i >= 8 && su + sd !== 0 ? (su - sd) / (su + sd) : 0; // sum() is na for 8 bars; nz() makes it 0
    const k = alpha * Math.abs(cmo);
    const step = k * src[i];
    out[i] = (Number.isFinite(step) ? step : 0) + (1 - k) * (i ? out[i - 1] : 0);
  }
  return out;
}
export default {
  name: "Stochastic Optimized Trend Tracker",
  overlay: false,
  inputs: [
    { key: "periodK", label: "%K length", type: "int", default: 500, min: 1 },
    { key: "smoothK", label: "%K smoothing", type: "int", default: 200, min: 1 },
    { key: "length", label: "OTT period", type: "int", default: 2, min: 1 },
    { key: "percent", label: "OTT percent", type: "float", default: 0.5, min: 0 },
    { key: "showSupport", label: "Show support line", type: "select", options: YN, default: "No" },
  ],
  outputs: [
    { key: "k", label: "%K", color: "#0094ff" },
    { key: "ott", label: "OTT", color: "#b800d9", lineWidth: 2 },
    { key: "support", label: "Support Line", color: "#0585e1", lineWidth: 2 },
    { key: "upperBand", label: "Upper Band", color: "#606060", axisLabel: false },
    { key: "lowerBand", label: "Lower Band", color: "#606060", axisLabel: false },
    { key: "cross", label: "Price Cross Alert", kind: "histogram", color: "#b800d9", hidden: true },
    { key: "crossover", label: "Price Crossover Alarm", kind: "histogram", color: "#4caf50", hidden: true },
    { key: "crossunder", label: "Price Crossunder Alarm", kind: "histogram", color: "#ff5252", hidden: true },
  ],
  calc(bars, p, ta) {
    const n = bars.length;
    const C = bars.map((b) => b.close);
    const ll = ta.lowest(bars.map((b) => b.low), p.periodK),
      hh = ta.highest(bars.map((b) => b.high), p.periodK);
    const stoch = C.map((c, i) => (100 * (c - ll[i])) / (hh[i] - ll[i]));
    const k = vidya(stoch, p.smoothK);
    const src = k.map((v) => v + 1000);
    const mavg = vidya(src, p.length);
    const ls = new Array(n),
      ss = new Array(n),
      ott = new Array(n);
    let dir = 1;
    for (let i = 0; i < n; i++) {
      const fark = mavg[i] * p.percent * 0.01;
      const l0 = mavg[i] - fark,
        s0 = mavg[i] + fark;
      const lPrev = i ? ls[i - 1] : l0,
        sPrev = i ? ss[i - 1] : s0;
      ls[i] = mavg[i] > lPrev ? Math.max(l0, lPrev) : l0;
      ss[i] = mavg[i] < sPrev ? Math.min(s0, sPrev) : s0;
      dir = dir === -1 && mavg[i] > sPrev ? 1 : dir === 1 && mavg[i] < lPrev ? -1 : dir;
      const mt = dir === 1 ? ls[i] : ss[i];
      ott[i] = mavg[i] > mt ? (mt * (200 + p.percent)) / 200 : (mt * (200 - p.percent)) / 200;
    }
    const ott2 = ott.map((_, i) => (i >= 2 && Number.isFinite(ott[i - 2]) ? ott[i - 2] : 0)); // nz(OTT[2])
    const over = src.map((v, i) => (i >= 3 && v > ott[i - 2] && src[i - 1] <= ott[i - 3] ? 1 : 0)),
      under = src.map((v, i) => (i >= 3 && v < ott[i - 2] && src[i - 1] >= ott[i - 3] ? 1 : 0));
    return {
      k: src,
      ott: ott2,
      support: p.showSupport === "Yes" ? mavg : new Array(n).fill(NaN),
      upperBand: new Array(n).fill(1080),
      lowerBand: new Array(n).fill(1020),
      cross: over.map((v, i) => v || under[i]),
      crossover: over,
      crossunder: under,
      fills: [{ a: "upperBand", b: "lowerBand", color: "rgba(153,21,255,0.2)" }],
    };
  },
};
