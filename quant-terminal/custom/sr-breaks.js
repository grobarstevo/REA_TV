// Support and Resistance Levels with Breaks, rewritten from my TradingView script by LuxAlgo
// (CC BY-NC-SA 4.0, https://creativecommons.org/licenses/by-nc-sa/4.0/). Resistance from the last
// pivot high and support from the last pivot low, drawn back from the pivot bar; "B" when price
// breaks one on rising volume, "Bull Wick" / "Bear Wick" when the break comes with a long wick.
//
// My settings are the defaults: breaks shown, left bars 8, right bars 5, volume threshold 30.
export default {
  name: "Support and Resistance Levels with Breaks",
  overlay: true,
  inputs: [
    { key: "breaks", label: "Show breaks", type: "select", options: ["Show", "Hide"], default: "Show" },
    { key: "leftBars", label: "Left bars", type: "int", default: 8, min: 1 },
    { key: "rightBars", label: "Right bars", type: "int", default: 5, min: 1 },
    { key: "volumeThresh", label: "Volume threshold", type: "float", default: 30 },
  ],
  outputs: [
    // The levels and the alert signals ("Support Broken", "Resistance Broken"), for alerts and the
    // tester. The levels are drawn as lines from their pivot bar, so these aren't drawn again.
    { key: "resistance", label: "Resistance", kind: "line", color: "#ff0000", hidden: true },
    { key: "support", label: "Support", kind: "line", color: "#233dee", hidden: true },
    { key: "supportBroken", label: "Support Broken", kind: "histogram", color: "#ff5252", hidden: true },
    { key: "resistanceBroken", label: "Resistance Broken", kind: "histogram", color: "#4caf50", hidden: true },
  ],
  calc(bars, p, ta) {
    const n = bars.length,
      right = p.rightBars;
    const H = bars.map((b) => b.high),
      L = bars.map((b) => b.low),
      O = bars.map((b) => b.open),
      C = bars.map((b) => b.close),
      V = bars.map((b) => b.volume || 0);
    const shift1 = (a) => a.map((_, i) => (i ? a[i - 1] : NaN));
    // fixnan(pivothigh(left, right)[1])
    const res = ta.fixnan(shift1(ta.pivothigh(H, p.leftBars, right))),
      sup = ta.fixnan(shift1(ta.pivotlow(L, p.leftBars, right)));
    // volume oscillator
    const s = ta.ema(V, 5),
      l = ta.ema(V, 10);
    const osc = s.map((v, i) => (100 * (v - l[i])) / l[i]);
    const up = ta.crossover(C, res),
      down = ta.crossunder(C, sup);
    const show = p.breaks !== "Hide";
    const markers = [];
    bars.forEach((b, i) => {
      if (!show) return;
      const loud = osc[i] > p.volumeThresh;
      if (down[i] && !(O[i] - C[i] < H[i] - O[i]) && loud) markers.push({ time: b.time, position: "aboveBar", shape: "arrowDown", color: "#ff5252", text: "B" });
      if (up[i] && !(O[i] - L[i] > C[i] - O[i]) && loud) markers.push({ time: b.time, position: "belowBar", shape: "arrowUp", color: "#4caf50", text: "B" });
      if (up[i] && O[i] - L[i] > C[i] - O[i]) markers.push({ time: b.time, position: "belowBar", shape: "arrowUp", color: "#4caf50", text: "Bull Wick" });
      if (down[i] && O[i] - C[i] < H[i] - O[i]) markers.push({ time: b.time, position: "aboveBar", shape: "arrowDown", color: "#ff5252", text: "Bear Wick" });
    });
    // Pine plots each level offset -(right + 1) bars, and leaves a gap where the level changes.
    const off = right + 1;
    const segments = (vals, color) => {
      const out = [];
      let a = -1;
      for (let i = 0; i <= n; i++) {
        const v = vals[i];
        const same = i < n && Number.isFinite(v) && a >= 0 && v === vals[a];
        if (same) continue;
        if (a >= 0 && i - 1 > a && Number.isFinite(vals[a]))
          out.push({ from: bars[Math.max(0, a - off)].time, p1: vals[a], to: bars[Math.max(0, i - 1 - off)].time, p2: vals[a], color, width: 3 });
        a = i < n && Number.isFinite(v) ? i : -1;
      }
      return out;
    };
    return {
      resistance: res,
      support: sup,
      supportBroken: down.map((d, i) => (d && osc[i] > p.volumeThresh ? 1 : 0)),
      resistanceBroken: up.map((u, i) => (u && osc[i] > p.volumeThresh ? 1 : 0)),
      markers,
      shapes: { lines: [...segments(res, "#ff0000"), ...segments(sup, "#233dee")] },
    };
  },
};
