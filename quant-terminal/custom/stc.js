// [SHK] Schaff Trend Cycle (STC), rewritten from my TradingView script by shayankm. The MACD of the
// 26 and 50 EMAs put through two smoothed stochastics over 12 bars; green while rising, red while
// falling, with the 25 and 75 lines. Its two alerts: "Red" when it turns down above 75 and
// "Green" when it turns up below 25.
//
// My settings are the defaults: length 12, fast 26, slow 50, factor 0.5.
export default {
  name: "[SHK] Schaff Trend Cycle (STC)",
  overlay: false,
  inputs: [
    { key: "length", label: "Length", type: "int", default: 12, min: 1 },
    { key: "fastLength", label: "FastLength", type: "int", default: 26, min: 1 },
    { key: "slowLength", label: "SlowLength", type: "int", default: 50, min: 1 },
    { key: "factor", label: "Factor", type: "float", default: 0.5 },
  ],
  outputs: [
    { key: "stc", label: "STC", color: "#4caf50", lineWidth: 2 },
    { key: "lower", label: "25", color: "#787b86", axisLabel: false },
    { key: "upper", label: "75", color: "#787b86", axisLabel: false },
    { key: "red", label: "Red", kind: "histogram", color: "#ff5252", hidden: true },
    { key: "green", label: "Green", kind: "histogram", color: "#4caf50", hidden: true },
  ],
  calc(bars, p, ta) {
    const n = bars.length,
      len = p.length,
      f = p.factor;
    const close = bars.map((b) => b.close);
    const fast = ta.ema(close, p.fastLength),
      slow = ta.ema(close, p.slowLength);
    const macd = fast.map((v, i) => v - slow[i]);
    // ta.lowest / ta.highest over the last `len` values, na until there are `len` bars
    const range = (a, i) => {
      if (i < len - 1) return [NaN, NaN];
      let lo = Infinity,
        hi = -Infinity;
      for (let k = i - len + 1; k <= i; k++) {
        if (a[k] < lo) lo = a[k];
        if (a[k] > hi) hi = a[k];
      }
      return lo === Infinity ? [NaN, NaN] : [lo, hi];
    };
    const st1 = new Array(n).fill(NaN),
      d1 = new Array(n).fill(NaN),
      st2 = new Array(n).fill(NaN),
      stc = new Array(n).fill(NaN);
    for (let i = 0; i < n; i++) {
      const [lo1, hi1] = range(macd, i);
      const r1 = hi1 - lo1;
      st1[i] = r1 > 0 ? ((macd[i] - lo1) / r1) * 100 : i ? st1[i - 1] : 0;
      d1[i] = i ? d1[i - 1] + f * (st1[i] - d1[i - 1]) : st1[i];
      const [lo2, hi2] = range(d1, i);
      const r2 = hi2 - lo2;
      st2[i] = r2 > 0 ? ((d1[i] - lo2) / r2) * 100 : i ? st2[i - 1] : 0;
      stc[i] = i ? stc[i - 1] + f * (st2[i] - stc[i - 1]) : st2[i];
    }
    const red = stc.map((v, i) => (i >= 3 && stc[i - 3] <= stc[i - 2] && stc[i - 2] > stc[i - 1] && v > 75 ? 1 : 0));
    const green = stc.map((v, i) => (i >= 3 && stc[i - 3] >= stc[i - 2] && stc[i - 2] < stc[i - 1] && v < 25 ? 1 : 0));
    const lower = new Array(n).fill(25),
      upper = new Array(n).fill(75);
    return {
      stc,
      lower,
      upper,
      red,
      green,
      lineColors: { stc: stc.map((v, i) => (i && v > stc[i - 1] ? "rgba(76,175,80,0.8)" : "rgba(255,82,82,0.8)")) },
      lineAlpha: { lower: lower.map(() => 0.3), upper: upper.map(() => 0.3) },
      fills: [{ a: "lower", b: "upper", color: "rgba(120,123,134,0.04)" }],
    };
  },
};
