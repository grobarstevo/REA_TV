// Simple Moving Averages, rewritten from my TradingView script "SMAs": ten simple moving averages,
// each blue (or green) while the close is at or above it and orange (or red) below.
//
// My settings are the defaults: 20, 50, 100, 150, 200 (blue/orange) and 250, 300, 400, 500, 600
// (green/red), all on the close; 50 and 300 are thicker, 200 and 600 thickest.
const BLUE = "#2196f3",
  ORANGE = "#ff9800",
  GREEN = "#4caf50",
  RED = "#ff5252";
const LENGTHS = [20, 50, 100, 150, 200, 250, 300, 400, 500, 600];
const WIDTHS = [1, 2, 1, 1, 4, 1, 2, 1, 1, 4];
const SOURCES = ["close", "open", "high", "low", "hl2", "hlc3", "ohlc4"];
export default {
  name: "Simple Moving Averages",
  overlay: true,
  inputs: LENGTHS.flatMap((len, k) => [
    { key: `len${k + 1}`, label: `SMA #${k + 1}`, type: "int", default: len, min: 1, group: `SMA #${k + 1}` },
    { key: `src${k + 1}`, label: `SMA source #${k + 1}`, type: "select", options: SOURCES, default: "close", group: `SMA #${k + 1}` },
  ]),
  outputs: LENGTHS.map((_, k) => ({ key: `sma${k + 1}`, label: `SMA #${k + 1}`, color: k < 5 ? BLUE : GREEN, lineWidth: WIDTHS[k] })),
  calc(bars, p, ta) {
    const res = { lineColors: {} };
    LENGTHS.forEach((_, k) => {
      const key = `sma${k + 1}`;
      const sma = ta.sma(ta.source(bars, p[`src${k + 1}`]), p[`len${k + 1}`]);
      res[key] = sma;
      res.lineColors[key] = sma.map((v, i) => (bars[i].close >= v ? (k < 5 ? BLUE : GREEN) : k < 5 ? ORANGE : RED));
    });
    return res;
  },
};
