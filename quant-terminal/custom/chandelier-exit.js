// Chandelier Exit, rewritten from my TradingView script by Alex Orekhov (everget) (GPL-3.0). A
// trailing stop an ATR multiple from the highest (or lowest) close: the long stop in green while
// the trend is up, the short stop in red while it's down, a dot and a Buy or Sell label where it
// flips, and the shading between price and the stop.
//
// My settings are the defaults: ATR period 22, multiplier 3, closes for the extremes, labels and
// shading on, alerts waiting for the bar to close. Alerts: CE Direction Change, CE Buy, CE Sell.
const GREEN = "#4caf50",
  RED = "#ff5252";
const YN = ["Yes", "No"];
export default {
  name: "Chandelier Exit",
  overlay: true,
  inputs: [
    { key: "length", label: "ATR period", type: "int", default: 22, min: 1, group: "Calculation" },
    { key: "mult", label: "ATR multiplier", type: "float", default: 3, group: "Calculation" },
    { key: "useClose", label: "Use close price for extremums", type: "select", options: YN, default: "Yes", group: "Calculation" },
    { key: "showLabels", label: "Show Buy/Sell labels", type: "select", options: YN, default: "Yes", group: "Visuals" },
    { key: "highlightState", label: "Highlight state", type: "select", options: YN, default: "Yes", group: "Visuals" },
    { key: "awaitBarConfirmation", label: "Await bar confirmation", type: "select", options: YN, default: "Yes", group: "Alerts" },
  ],
  outputs: [
    { key: "longStop", label: "Long Stop", color: GREEN, lineWidth: 2 },
    { key: "shortStop", label: "Short Stop", color: RED, lineWidth: 2 },
    { key: "dirChange", label: "CE Direction Change", kind: "histogram", color: GREEN, hidden: true },
    { key: "buy", label: "CE Buy", kind: "histogram", color: GREEN, hidden: true },
    { key: "sell", label: "CE Sell", kind: "histogram", color: RED, hidden: true },
  ],
  calc(bars, p, ta) {
    const n = bars.length;
    const C = bars.map((b) => b.close);
    const atr = ta.atr(bars, p.length).map((v) => v * p.mult);
    const useClose = p.useClose === "Yes";
    const hi = ta.highest(useClose ? C : bars.map((b) => b.high), p.length),
      lo = ta.lowest(useClose ? C : bars.map((b) => b.low), p.length);
    const LS = new Array(n).fill(NaN),
      SS = new Array(n).fill(NaN),
      dirs = new Array(n).fill(1);
    const out = { longStop: new Array(n).fill(NaN), shortStop: new Array(n).fill(NaN), dirChange: new Array(n).fill(0), buy: new Array(n).fill(0), sell: new Array(n).fill(0) };
    const confirmed = ta.chartInfo(bars).lastClosed;
    const markers = [],
      labels = [];
    let dir = 1;
    for (let i = 0; i < n; i++) {
      const ls = hi[i] - atr[i],
        ss = lo[i] + atr[i];
      const lsPrev = i && Number.isFinite(LS[i - 1]) ? LS[i - 1] : ls,
        ssPrev = i && Number.isFinite(SS[i - 1]) ? SS[i - 1] : ss;
      LS[i] = i && C[i - 1] > lsPrev ? Math.max(ls, lsPrev) : ls;
      SS[i] = i && C[i - 1] < ssPrev ? Math.min(ss, ssPrev) : ss;
      dir = C[i] > ssPrev ? 1 : C[i] < lsPrev ? -1 : dir;
      dirs[i] = dir;
      if (dir === 1) out.longStop[i] = LS[i];
      else out.shortStop[i] = SS[i];
      const buy = i > 0 && dir === 1 && dirs[i - 1] === -1,
        sell = i > 0 && dir === -1 && dirs[i - 1] === 1;
      const t = bars[i].time;
      if (buy && Number.isFinite(LS[i])) {
        markers.push({ time: t, position: "atPriceMiddle", price: LS[i], shape: "circle", color: GREEN, size: 0.5 });
        if (p.showLabels === "Yes") labels.push({ time: t, price: LS[i], text: "Buy", color: "#ffffff", background: GREEN, position: "below", size: "tiny" });
      }
      if (sell && Number.isFinite(SS[i])) {
        markers.push({ time: t, position: "atPriceMiddle", price: SS[i], shape: "circle", color: RED, size: 0.5 });
        if (p.showLabels === "Yes") labels.push({ time: t, price: SS[i], text: "Sell", color: "#ffffff", background: RED, position: "above", size: "tiny" });
      }
      const ok = p.awaitBarConfirmation === "Yes" ? i < n - 1 || confirmed : true;
      out.dirChange[i] = i > 0 && dir !== dirs[i - 1] && ok ? 1 : 0;
      out.buy[i] = buy && ok ? 1 : 0;
      out.sell[i] = sell && ok ? 1 : 0;
    }
    const res = { ...out, markers, shapes: { labels } };
    if (p.highlightState === "Yes") {
      const mid = bars.map((b) => (b.open + b.high + b.low + b.close) / 4);
      res.fills = [
        { a: mid, b: "longStop", color: "rgba(76,175,80,0.15)" },
        { a: mid, b: "shortStop", color: "rgba(255,82,82,0.15)" },
      ];
    }
    return res;
  },
};
