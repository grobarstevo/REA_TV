// Supertrend, rewritten from my TradingView script (KivancOzbilgic's, Pine v4). The up-trend line in
// green under price and the down-trend line in red over it, a dot and a Buy or Sell label where it
// flips, and the shading between price and the line.
//
// My settings are the defaults: ATR period 10, source hl2, multiplier 3, the RMA ATR ("Change ATR
// Calculation Method" on), signals and highlighting on. Alerts: SuperTrend Buy, SuperTrend Sell,
// SuperTrend Direction Change.
const GREEN = "#4caf50",
  RED = "#ff5252";
const YN = ["Yes", "No"];
export default {
  name: "Supertrend - KivancOzbilgic",
  overlay: true,
  inputs: [
    { key: "periods", label: "ATR period", type: "int", default: 10, min: 1 },
    { key: "source", label: "Source", type: "source", default: "hl2" },
    { key: "multiplier", label: "ATR multiplier", type: "float", default: 3 },
    { key: "changeATR", label: "Change ATR calculation method", type: "select", options: YN, default: "Yes" },
    { key: "showSignals", label: "Show Buy/Sell signals", type: "select", options: YN, default: "Yes" },
    { key: "highlighting", label: "Highlighter on/off", type: "select", options: YN, default: "Yes" },
  ],
  outputs: [
    { key: "up", label: "Up Trend", color: GREEN, lineWidth: 2 },
    { key: "dn", label: "Down Trend", color: RED, lineWidth: 2 },
    { key: "buy", label: "SuperTrend Buy", kind: "histogram", color: GREEN, hidden: true },
    { key: "sell", label: "SuperTrend Sell", kind: "histogram", color: RED, hidden: true },
    { key: "change", label: "SuperTrend Direction Change", kind: "histogram", color: GREEN, hidden: true },
  ],
  calc(bars, p, ta) {
    const n = bars.length;
    const src = ta.source(bars, p.source),
      C = bars.map((b) => b.close);
    // v4's `tr` has no value on the first bar (no previous close); atr() uses the high-low there
    const trNa = bars.map((b, i) => (i ? Math.max(b.high - b.low, Math.abs(b.high - C[i - 1]), Math.abs(b.low - C[i - 1])) : NaN));
    const atr = p.changeATR === "Yes" ? ta.atr(bars, p.periods) : ta.sma(trNa, p.periods);
    const UP = new Array(n).fill(NaN),
      DN = new Array(n).fill(NaN),
      trend = new Array(n).fill(1);
    const out = { up: new Array(n).fill(NaN), dn: new Array(n).fill(NaN), buy: new Array(n).fill(0), sell: new Array(n).fill(0), change: new Array(n).fill(0) };
    const markers = [],
      labels = [];
    for (let i = 0; i < n; i++) {
      const up = src[i] - p.multiplier * atr[i],
        dn = src[i] + p.multiplier * atr[i];
      const up1 = i && Number.isFinite(UP[i - 1]) ? UP[i - 1] : up,
        dn1 = i && Number.isFinite(DN[i - 1]) ? DN[i - 1] : dn;
      UP[i] = i && C[i - 1] > up1 ? Math.max(up, up1) : up;
      DN[i] = i && C[i - 1] < dn1 ? Math.min(dn, dn1) : dn;
      const prev = i ? trend[i - 1] : 1;
      trend[i] = prev === -1 && C[i] > dn1 ? 1 : prev === 1 && C[i] < up1 ? -1 : prev;
      if (trend[i] === 1) out.up[i] = UP[i];
      else out.dn[i] = DN[i];
      const buy = i > 0 && trend[i] === 1 && trend[i - 1] === -1,
        sell = i > 0 && trend[i] === -1 && trend[i - 1] === 1;
      out.buy[i] = buy ? 1 : 0;
      out.sell[i] = sell ? 1 : 0;
      out.change[i] = i > 0 && trend[i] !== trend[i - 1] ? 1 : 0;
      const t = bars[i].time;
      if (buy && Number.isFinite(UP[i])) {
        markers.push({ time: t, position: "atPriceMiddle", price: UP[i], shape: "circle", color: GREEN, size: 0.5 });
        if (p.showSignals === "Yes") labels.push({ time: t, price: UP[i], text: "Buy", color: "#ffffff", background: GREEN, position: "below", size: "tiny" });
      }
      if (sell && Number.isFinite(DN[i])) {
        markers.push({ time: t, position: "atPriceMiddle", price: DN[i], shape: "circle", color: RED, size: 0.5 });
        if (p.showSignals === "Yes") labels.push({ time: t, price: DN[i], text: "Sell", color: "#ffffff", background: RED, position: "above", size: "tiny" });
      }
    }
    const res = { ...out, markers, shapes: { labels } };
    if (p.highlighting === "Yes") {
      // fill() with no transparency given shades at 90% transparent in Pine v4
      const mid = bars.map((b) => (b.open + b.high + b.low + b.close) / 4);
      res.fills = [
        { a: mid, b: "up", color: "rgba(76,175,80,0.1)" },
        { a: mid, b: "dn", color: "rgba(255,82,82,0.1)" },
      ];
    }
    return res;
  },
};
