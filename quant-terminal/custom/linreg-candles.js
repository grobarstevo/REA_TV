// Humble LinReg Candles, rewritten from my TradingView script "Linear Regression Candles": each
// candle's open, high, low and close replaced by their linear regression over the last 11 bars,
// green when the regression close is above its open and red otherwise, with a white signal line
// (the 11-bar simple average of the regression close).
//
// My settings are the defaults: signal smoothing 11 (simple), linear regression on, length 11.
const YN = ["Yes", "No"];
export default {
  name: "LinReg Candles",
  overlay: true,
  inputs: [
    { key: "signalLength", label: "Signal smoothing", type: "int", default: 11, min: 1, max: 200 },
    { key: "smaSignal", label: "Simple MA (signal line)", type: "select", options: YN, default: "Yes" },
    { key: "linReg", label: "Lin Reg", type: "select", options: YN, default: "Yes" },
    { key: "linregLength", label: "Linear regression length", type: "int", default: 11, min: 1, max: 200 },
  ],
  outputs: [{ key: "signal", label: "Signal", color: "#ffffff" }],
  calc(bars, p, ta) {
    const pick = (k) => bars.map((b) => b[k]);
    const lr = (k) => (p.linReg === "Yes" ? ta.linreg(pick(k), p.linregLength, 0) : pick(k));
    const open = lr("open"),
      high = lr("high"),
      low = lr("low"),
      close = lr("close");
    const signal = p.smaSignal === "Yes" ? ta.sma(close, p.signalLength) : ta.ema(close, p.signalLength);
    return { signal, candles: { open, high, low, close, colors: open.map((o, i) => (o < close[i] ? "#4caf50" : "#ff5252")) } };
  },
};
