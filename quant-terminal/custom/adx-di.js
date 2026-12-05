// ADX and DI, rewritten from my TradingView script "ADX and DI for v4" by BeikabuOyaji (Mozilla
// Public License 2.0, https://mozilla.org/MPL/2.0/). DI+, DI- and ADX with the script's own
// smoothing, started from zero on the first bar as Pine's nz() does, and the threshold line.
//
// My settings are the defaults: length 14, threshold 20.
export default {
  name: "ADX and DI",
  overlay: false,
  inputs: [
    { key: "len", label: "Length", type: "int", default: 14, min: 1 },
    { key: "th", label: "Threshold", type: "int", default: 20 },
  ],
  outputs: [
    { key: "diPlus", label: "DI+", color: "#4caf50" },
    { key: "diMinus", label: "DI-", color: "#ff5252" },
    { key: "adx", label: "ADX", color: "#311b92" },
    { key: "threshold", label: "Threshold", color: "#363a45" },
  ],
  calc(bars, p, ta) {
    const n = bars.length,
      len = p.len;
    const nz = (v) => (Number.isFinite(v) ? v : 0);
    const diPlus = new Array(n).fill(NaN),
      diMinus = new Array(n).fill(NaN),
      dx = new Array(n).fill(NaN);
    let str = 0,
      sp = 0,
      sm = 0;
    for (let i = 0; i < n; i++) {
      const { high: h, low: l } = bars[i];
      const pc = i ? nz(bars[i - 1].close) : 0,
        ph = i ? nz(bars[i - 1].high) : 0,
        pl = i ? nz(bars[i - 1].low) : 0;
      const tr = Math.max(Math.max(h - l, Math.abs(h - pc)), Math.abs(l - pc));
      const up = h - ph,
        down = pl - l;
      const dmp = up > down ? Math.max(up, 0) : 0,
        dmm = down > up ? Math.max(down, 0) : 0;
      str = str - str / len + tr;
      sp = sp - sp / len + dmp;
      sm = sm - sm / len + dmm;
      diPlus[i] = (sp / str) * 100;
      diMinus[i] = (sm / str) * 100;
      dx[i] = (Math.abs(diPlus[i] - diMinus[i]) / (diPlus[i] + diMinus[i])) * 100;
    }
    return { diPlus, diMinus, adx: ta.sma(dx, len), threshold: new Array(n).fill(p.th) };
  },
};
