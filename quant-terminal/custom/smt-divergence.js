// SMT divergence: two markets that move together, and one makes a new high or low the other doesn't.
// NQ against ES, MNQ against MES (and the other way round), YM and RTY against ES, gold against
// silver; or pick the market to compare with.
//
// A swing high is a bar higher than the bars on either side of it (3 by default). At two swing highs
// one after the other, if one market's high went up and the other's went down, a red line joins them
// (bearish). At two swing lows, one lower and the other higher, a green line (bullish). A swing is
// only known once the bars after it have closed, so a line appears a few bars later, never earlier.
//
// The other market's candles are loaded beside the chart's own, at the same timeframe.
const PAIRS = { NQ: "ES", MNQ: "MES", ES: "NQ", MES: "MNQ", YM: "ES", MYM: "MES", RTY: "ES", M2K: "MES", GC: "SI", MGC: "SI", SI: "GC" };
const rootOf = (symbol) => /^CME:([A-Z0-9]{2,3}?)(?:1!|[FGHJKMNQUVXZ]20\d{2})$/.exec(symbol || "")?.[1] || null;

export default {
  name: "SMT Divergence",
  overlay: true,
  // the other market this chart needs (the chart loads its candles: ta.pairBars())
  pairSymbol(symbol, p) {
    const root = rootOf(symbol);
    const other = !p?.with || p.with === "Auto" ? PAIRS[root] : p.with;
    return other && other !== root ? `CME:${other}1!` : null;
  },
  inputs: [
    { key: "with", label: "Compare with", type: "select", options: ["Auto", "ES", "NQ", "MES", "MNQ", "YM", "RTY", "SI", "GC"], default: "Auto" },
    { key: "swing", label: "Swing (bars each side)", type: "int", default: 3, min: 1, max: 20 },
    { key: "maxBars", label: "Most bars between swings", type: "int", default: 40, min: 5, max: 200 },
    { key: "show", label: "Latest to show", type: "int", default: 8, min: 1, max: 50 },
  ],
  // for alerts: 1 on the bar that confirms it, 0 otherwise. Not drawn.
  outputs: [
    { key: "bearish", label: "SMT bearish", kind: "histogram", color: "#f23645", hidden: true },
    { key: "bullish", label: "SMT bullish", kind: "histogram", color: "#089981", hidden: true },
  ],
  calc(bars, p, ta) {
    const pair = ta.pairBars();
    const shapes = { lines: [], labels: [] };
    const flags = () => new Array(bars.length).fill(pair?.bars?.length ? 0 : NaN);
    const bearish = flags(),
      bullish = flags();
    const res = { bearish, bullish, shapes };
    if (!pair?.bars?.length || bars.length < p.swing * 2 + 2) return res;
    const B = new Map(pair.bars.map((b) => [b.time, b]));
    const name = String(pair.symbol).replace(/^CME:|1!$/g, "");
    const L = p.swing,
      n = bars.length;
    const { lastClosed } = ta.chartInfo(bars);
    const end = lastClosed ? n - 1 : n - 2; // the last bar that has finished
    const found = [];
    for (const side of ["high", "low"]) {
      const s = side === "high" ? 1 : -1;
      const swings = [];
      for (let i = L; i + L <= end; i++) {
        let is = true;
        for (let k = 1; k <= L && is; k++) is = s * bars[i][side] > s * bars[i - k][side] && s * bars[i][side] >= s * bars[i + k][side];
        if (is) swings.push(i);
      }
      // the other market's own high or low around that moment (its swing can be a bar or so off)
      const other = (i) => {
        let v = null;
        for (let k = Math.max(0, i - L); k <= Math.min(end, i + L); k++) {
          const b = B.get(bars[k].time);
          if (b && (v === null || s * b[side] > s * v)) v = b[side];
        }
        return v;
      };
      for (let j = 1; j < swings.length; j++) {
        const a = swings[j - 1],
          b = swings[j];
        if (b - a > p.maxBars) continue;
        const mine = Math.sign(bars[b][side] - bars[a][side]);
        const o1 = other(a),
          o2 = other(b);
        if (!mine || o1 === null || o2 === null || Math.sign(o2 - o1) !== -mine) continue;
        found.push({ a, b, side });
        const flag = side === "high" ? bearish : bullish;
        flag[b + L] = 1;
        // the bar that confirms it has just closed: the one forming now says so too, for an alert that
        // looks at the live bar ("Only once"); it goes with the next bar
        if (b + L === n - 2) flag[n - 1] = 1;
      }
    }
    found.sort((x, y) => x.b - y.b);
    for (const f of found.slice(-p.show)) {
      const high = f.side === "high",
        color = high ? "#f23645" : "#089981";
      shapes.lines.push({ from: bars[f.a].time, p1: bars[f.a][f.side], to: bars[f.b].time, p2: bars[f.b][f.side], color, width: 2 });
      shapes.labels.push({ time: bars[f.b].time, price: bars[f.b][f.side], text: `SMT ${name}`, color, position: high ? "above" : "below", size: "tiny" });
    }
    return res;
  },
};
