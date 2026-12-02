// UT Bot: an ATR trailing stop that flips with price, with Buy and Sell signals when price crosses
// it. Rewritten from my TradingView scripts "UT Bot" and "UT Bot Alerts" (HPotter's original),
// which run the same logic, so this one has both: the trailing stop line, coloured candles, the
// Heikin Ashi option, and the UT BOT Buy / UT BOT Sell alert signals.
//
// My TradingView settings are the defaults: Key value 2, ATR period 1 (the copy my alerts are on),
// showing only Sell labels, with no stop line and no candle colours. The second copy on my NQ chart
// is Key value 2, ATR period 300, showing only Buy labels.
//
// Alerts: Create alert > this indicator > "UT BOT Buy" (or Sell) > greater than > 0 > Once per bar close.
export default {
  name: "UT Bot",
  overlay: true,
  inputs: [
    { key: "keyValue", label: "Key value (sensitivity)", type: "float", default: 2, min: 0.1 },
    { key: "atrPeriod", label: "ATR period", type: "int", default: 1, min: 1 },
    { key: "heikin", label: "Signals from Heikin Ashi candles", type: "select", options: ["No", "Yes"], default: "No" },
    { key: "stopLine", label: "Trailing stop line", type: "select", options: ["Hide", "Show"], default: "Hide" },
    { key: "candles", label: "Colour candles", type: "select", options: ["No", "Yes"], default: "No" },
    { key: "buyLabels", label: "Buy labels", type: "select", options: ["Hide", "Show"], default: "Hide" },
    { key: "sellLabels", label: "Sell labels", type: "select", options: ["Show", "Hide"], default: "Show" },
  ],
  outputs: [
    { key: "stopLong", label: "Trailing stop (long)", kind: "line", color: "#4caf50" },
    { key: "stopShort", label: "Trailing stop (short)", kind: "line", color: "#ff5252" },
    // Alert signals: 1 on the bar, 0 otherwise. Not drawn; pick them when creating an alert.
    { key: "buy", label: "UT BOT Buy", kind: "histogram", color: "#4caf50", hidden: true },
    { key: "sell", label: "UT BOT Sell", kind: "histogram", color: "#ff5252", hidden: true },
  ],
  calc(bars, p, ta) {
    const n = bars.length;
    // Pine: src = close, or the Heikin Ashi close ((open + high + low + close) / 4) on the same timeframe
    const src = bars.map((b) => (p.heikin === "Yes" ? (b.open + b.high + b.low + b.close) / 4 : b.close));
    const xATR = ta.atr(bars, p.atrPeriod); // Pine v4 atr(): Wilder's RMA of true range
    const stop = new Array(n).fill(NaN);
    const pos = new Array(n).fill(0);
    const nz = (v) => (Number.isFinite(v) ? v : 0);
    for (let i = 0; i < n; i++) {
      const nLoss = p.keyValue * xATR[i];
      const prevStop = i ? nz(stop[i - 1]) : 0;
      const s = src[i],
        s1 = i ? src[i - 1] : NaN;
      if (!Number.isFinite(nLoss)) stop[i] = NaN; // ATR still warming up (Pine gives na)
      else if (s > prevStop && s1 > prevStop) stop[i] = Math.max(prevStop, s - nLoss);
      else if (s < prevStop && s1 < prevStop) stop[i] = Math.min(prevStop, s + nLoss);
      else stop[i] = s > prevStop ? s - nLoss : s + nLoss;
      pos[i] = s1 < prevStop && s > prevStop ? 1 : s1 > prevStop && s < prevStop ? -1 : i ? pos[i - 1] : 0;
    }
    const up = ta.crossover(src, stop),
      down = ta.crossunder(src, stop);
    const buy = up.map((x) => (x ? 1 : 0)),
      sell = down.map((x) => (x ? 1 : 0));
    const showStop = p.stopLine !== "Hide";
    const out = {
      stopLong: stop.map((v, i) => (showStop && pos[i] === 1 ? v : NaN)),
      stopShort: stop.map((v, i) => (showStop && pos[i] === -1 ? v : NaN)),
      buy,
      sell,
    };
    if (p.candles === "Yes")
      out.barColors = stop.map((v, i) => (Number.isFinite(v) ? (src[i] > v ? "#4caf50" : "#ff5252") : null));
    out.markers = bars.flatMap((b, i) =>
      buy[i] && p.buyLabels === "Show"
        ? [{ time: b.time, position: "belowBar", shape: "arrowUp", color: "#4caf50", text: "Buy" }]
        : sell[i] && p.sellLabels !== "Hide"
          ? [{ time: b.time, position: "aboveBar", shape: "arrowDown", color: "#ff5252", text: "Sell" }]
          : [],
    );
    return out;
  },
};
