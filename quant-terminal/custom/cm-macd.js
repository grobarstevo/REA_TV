// CM_MacD_Ult_MTF, rewritten from my TradingView script by ChrisMoody. MACD (12/26 EMAs) with its
// signal line as a 9-bar *simple* average, as the script has it; the MACD line lime above the
// signal and red below, a yellow signal line, a 4-colour histogram (aqua and blue above zero, red
// and maroon below, by rising or falling) and a dot where MACD crosses the signal.
//
// My settings are the defaults: chart timeframe, everything shown, colour changes on. For another
// timeframe, use the timeframe setting every indicator has in Quant (the script's own option).
const YN = ["Yes", "No"];
const LIME = "#00e676",
  RED = "#ff5252",
  YELLOW = "#ffeb3b";
export default {
  name: "CM_Ult_MacD_MTF",
  overlay: false,
  inputs: [
    { key: "smd", label: "Show MacD & signal line", type: "select", options: YN, default: "Yes" },
    { key: "sd", label: "Show dots when MacD crosses signal line", type: "select", options: YN, default: "Yes" },
    { key: "sh", label: "Show histogram", type: "select", options: YN, default: "Yes" },
    { key: "macdColorChange", label: "Change MacD line color on signal line cross", type: "select", options: YN, default: "Yes" },
    { key: "histColorChange", label: "MacD histogram 4 colors", type: "select", options: YN, default: "Yes" },
    { key: "fastLength", label: "Fast length", type: "int", default: 12, min: 1 },
    { key: "slowLength", label: "Slow length", type: "int", default: 26, min: 1 },
    { key: "signalLength", label: "Signal length", type: "int", default: 9, min: 1 },
  ],
  outputs: [
    { key: "hist", label: "Histogram", kind: "histogram", color: "#00bcd4" },
    { key: "macd", label: "MACD", color: LIME, lineWidth: 4 },
    { key: "signal", label: "Signal Line", color: YELLOW, lineWidth: 2 },
    { key: "cross", label: "Cross", color: LIME, dots: true, dotRadius: 3, axisLabel: false },
    { key: "zero", label: "0 Line", color: "#ffffff", lineWidth: 2, axisLabel: false },
  ],
  calc(bars, p, ta) {
    const n = bars.length;
    const close = bars.map((b) => b.close);
    const fast = ta.ema(close, p.fastLength),
      slow = ta.ema(close, p.slowLength);
    const macd = fast.map((f, i) => f - slow[i]);
    const signal = ta.sma(macd, p.signalLength);
    const hist = macd.map((m, i) => m - signal[i]);
    const on = (k) => p[k] === "Yes";
    // a number in a Pine v2 condition: true when it's there and isn't 0
    const truthy = (v) => Number.isFinite(v) && v !== 0;
    const colors = hist.map((h, i) => {
      if (!on("histColorChange")) return "#787b86";
      const prev = i ? hist[i - 1] : NaN;
      if (h > prev && h > 0) return "#00bcd4"; // aqua: above zero and rising
      if (h < prev && h > 0) return "#2196f3"; // blue: above zero and falling
      if (h < prev && h <= 0) return "#ff5252"; // red: below zero and falling
      if (h > prev && h <= 0) return "#880e4f"; // maroon: below zero and rising
      return "#ffeb3b";
    });
    const macdColor = macd.map((m, i) => (on("macdColorChange") ? (m >= signal[i] ? LIME : RED) : RED));
    const cross = macd.map((m, i) => {
      if (!on("sd") || !i) return NaN;
      const d = m - signal[i],
        d1 = macd[i - 1] - signal[i - 1];
      return Number.isFinite(d) && Number.isFinite(d1) && ((d > 0 && d1 <= 0) || (d < 0 && d1 >= 0)) ? signal[i] : NaN;
    });
    return {
      macd: macd.map((v) => (on("smd") && truthy(v) ? v : NaN)),
      signal: signal.map((v) => (on("smd") && truthy(v) ? v : NaN)),
      hist: hist.map((v) => (on("sh") && truthy(v) ? v : NaN)),
      cross,
      zero: new Array(n).fill(0),
      colors,
      lineColors: { macd: macdColor, cross: macdColor, signal: new Array(n).fill(on("macdColorChange") ? YELLOW : LIME) },
    };
  },
};
