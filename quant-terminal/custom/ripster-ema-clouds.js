// Ripster EMA Clouds, rewritten from my TradingView script by ripster47 (Mozilla Public License 2.0,
// https://mozilla.org/MPL/2.0/). Five clouds, each the space between a short and a long EMA of hl2:
// 8/9, 5/12, 34/50, 72/89 and 180/200, coloured by which of the two is on top.
//
// My settings are the defaults: EMAs of hl2, clouds 1 to 3 shown (4 and 5 off), no EMA lines, no
// leading offset.
const YN = ["Yes", "No"];
const PAIRS = [
  [8, 9],
  [5, 12],
  [34, 50],
  [72, 89],
  [180, 200],
];
// cloud colours (short on top, long on top) and their transparency
const CLOUDS = [
  ["#036103", "#880e4f", 0.55],
  ["#4caf50", "#f44336", 0.35],
  ["#2196f3", "#ffb74d", 0.3],
  ["#009688", "#f06292", 0.35],
  ["#05bed5", "#e65100", 0.35],
];
const rgba = (hex, a) => {
  const v = parseInt(hex.slice(1), 16);
  return `rgba(${v >> 16},${(v >> 8) & 255},${v & 255},${a})`;
};
export default {
  name: "Ripster EMA Clouds",
  overlay: true,
  inputs: [
    { key: "matype", label: "MA type", type: "select", options: ["EMA", "SMA"], default: "EMA" },
    ...PAIRS.flatMap(([s, l], k) => [
      { key: `short${k + 1}`, label: `Short EMA${k + 1} length`, type: "int", default: s, min: 1, group: `Cloud ${k + 1}` },
      { key: `long${k + 1}`, label: `Long EMA${k + 1} length`, type: "int", default: l, min: 1, group: `Cloud ${k + 1}` },
      { key: `cloud${k + 1}`, label: `Show EMA cloud-${k + 1}`, type: "select", options: YN, default: k < 3 ? "Yes" : "No", group: `Cloud ${k + 1}` },
    ]),
    { key: "source", label: "Source", type: "source", default: "hl2" },
    { key: "showLine", label: "Display EMA line", type: "select", options: YN, default: "No" },
    { key: "leading", label: "Leading period for EMA cloud", type: "int", default: 0, min: 0 },
  ],
  outputs: PAIRS.flatMap((_, k) => [
    { key: `s${k + 1}`, label: `Short Leading EMA${k + 1}`, color: "#808000" },
    { key: `l${k + 1}`, label: `Long Leading EMA${k + 1}`, color: "#4caf50", lineWidth: 3 },
  ]),
  calc(bars, p, ta) {
    const n = bars.length,
      src = ta.source(bars, p.source);
    const ma = (len) => (p.matype === "SMA" ? ta.sma(src, len) : ta.ema(src, len));
    const lead = (a) => a.map((_, i) => (i - p.leading >= 0 ? a[i - p.leading] : NaN)); // plot offset
    const res = { lineColors: {}, fills: [] };
    PAIRS.forEach((_, k) => {
      const on = p[`cloud${k + 1}`] === "Yes";
      const s = ma(p[`short${k + 1}`]),
        l = ma(p[`long${k + 1}`]);
      const S = on ? lead(s) : new Array(n).fill(NaN),
        L = on ? lead(l) : new Array(n).fill(NaN);
      const lines = p.showLine === "Yes";
      res[`s${k + 1}`] = lines ? S : new Array(n).fill(NaN);
      res[`l${k + 1}`] = lines ? L : new Array(n).fill(NaN);
      const at = (a, i) => (i - p.leading >= 0 ? a[i - p.leading] : NaN);
      res.lineColors[`s${k + 1}`] = S.map((_, i) => (at(s, i) >= at(s, i - 1) ? (k === 4 ? "#b3b32b" : "#808000") : "#880e4f"));
      res.lineColors[`l${k + 1}`] = L.map((_, i) => (at(l, i) >= at(l, i - 1) ? "#4caf50" : "#ff5252"));
      if (on) {
        const [up, down, a] = CLOUDS[k];
        res.fills.push({ a: S, b: L, colors: S.map((v, i) => rgba(v >= L[i] ? up : down, a)) });
      }
    });
    return res;
  },
};
