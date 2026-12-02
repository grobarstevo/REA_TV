// Smart Money Concepts, rewritten from my TradingView script by LuxAlgo ("LuxAlgo - Smart Money
// Concepts", CC BY-NC-SA 4.0, https://creativecommons.org/licenses/by-nc-sa/4.0/). Internal (5-bar)
// and swing (50-bar) structure: BOS and CHoCH lines and labels when price closes through the last
// pivot, Strong/Weak High and Low, equal highs and lows (EQH/EQL), order blocks, fair value gaps,
// premium/discount zones and the previous day's, week's and month's highs and lows.
//
// My settings are the defaults: the script's own, with Fair Value Gaps on and, like my Style tab,
// no boxes drawn (order blocks and fair value gaps still work out, for their alerts). Its 16 alerts
// are hidden outputs: Internal/Swing Bullish/Bearish BOS and CHoCH, order block breakouts, Equal
// Highs/Lows and Bullish/Bearish FVG.
//
// Follows the Pine script bar by bar, quirks included: the internal structure only counts once a
// swing pivot exists, and a mitigated order block or gap removed from its list skips the next one
// in that bar's check, as Pine's for...in loop does when its array shrinks.
const GREEN = "#089981",
  RED = "#F23645",
  BLUE = "#2157f3",
  GRAY = "#878b94",
  MONO_BULL = "#b2b5be",
  MONO_BEAR = "#5d606b";
const BULLISH = 1,
  BEARISH = -1;
const rgba = (hex, a) => {
  const v = parseInt(hex.slice(1), 16);
  return `rgba(${v >> 16},${(v >> 8) & 255},${v & 255},${a})`;
};
const YN = ["Yes", "No"];
const yes = (v) => v === "Yes";
const SHOW = ["All", "BOS", "CHoCH"];
const SIZES = ["tiny", "small", "normal"];
const STYLES = ["Solid", "Dashed", "Dotted"];
const G = {
  smc: "Smart Money Concepts",
  internal: "Real time internal structure",
  swing: "Real time swing structure",
  blocks: "Order blocks",
  equal: "EQH/EQL",
  gaps: "Fair value gaps",
  levels: "Highs & lows MTF",
  zones: "Premium & discount zones",
  boxes: "Boxes",
};

const ALERTS = [
  ["internalBullishBOS", "Internal Bullish BOS", GREEN],
  ["internalBullishCHoCH", "Internal Bullish CHoCH", GREEN],
  ["internalBearishBOS", "Internal Bearish BOS", RED],
  ["internalBearishCHoCH", "Internal Bearish CHoCH", RED],
  ["swingBullishBOS", "Bullish BOS", GREEN],
  ["swingBullishCHoCH", "Bullish CHoCH", GREEN],
  ["swingBearishBOS", "Bearish BOS", RED],
  ["swingBearishCHoCH", "Bearish CHoCH", RED],
  ["internalBullishOB", "Bullish Internal OB Breakout", GREEN],
  ["internalBearishOB", "Bearish Internal OB Breakout", RED],
  ["swingBullishOB", "Bullish Swing OB Breakout", GREEN],
  ["swingBearishOB", "Bearish Swing OB Breakout", RED],
  ["equalHighs", "Equal Highs", RED],
  ["equalLows", "Equal Lows", GREEN],
  ["bullishFVG", "Bullish FVG", GREEN],
  ["bearishFVG", "Bearish FVG", RED],
];

export default {
  name: "LuxAlgo - Smart Money Concepts",
  overlay: true,
  inputs: [
    { key: "mode", label: "Mode", type: "select", options: ["Historical", "Present"], default: "Historical", group: G.smc },
    { key: "style", label: "Style", type: "select", options: ["Colored", "Monochrome"], default: "Colored", group: G.smc },
    { key: "colorCandles", label: "Color candles", type: "select", options: YN, default: "No", group: G.smc },

    { key: "showInternals", label: "Show internal structure", type: "select", options: YN, default: "Yes", group: G.internal },
    { key: "internalBull", label: "Bullish structure", type: "select", options: SHOW, default: "All", group: G.internal },
    { key: "internalBear", label: "Bearish structure", type: "select", options: SHOW, default: "All", group: G.internal },
    { key: "confluence", label: "Confluence filter", type: "select", options: YN, default: "No", group: G.internal },
    { key: "internalSize", label: "Internal label size", type: "select", options: SIZES, default: "tiny", group: G.internal },

    { key: "showStructure", label: "Show swing structure", type: "select", options: YN, default: "Yes", group: G.swing },
    { key: "swingBull", label: "Bullish structure", type: "select", options: SHOW, default: "All", group: G.swing },
    { key: "swingBear", label: "Bearish structure", type: "select", options: SHOW, default: "All", group: G.swing },
    { key: "swingSize", label: "Swing label size", type: "select", options: SIZES, default: "small", group: G.swing },
    { key: "showSwings", label: "Show swing points", type: "select", options: YN, default: "No", group: G.swing },
    { key: "swingsLength", label: "Swing length", type: "int", default: 50, min: 10, group: G.swing },
    { key: "showHighLow", label: "Show strong/weak high/low", type: "select", options: YN, default: "Yes", group: G.swing },

    { key: "showInternalOB", label: "Internal order blocks", type: "select", options: YN, default: "Yes", group: G.blocks },
    { key: "internalOBCount", label: "Internal order blocks shown", type: "int", default: 5, min: 1, max: 20, group: G.blocks },
    { key: "showSwingOB", label: "Swing order blocks", type: "select", options: YN, default: "No", group: G.blocks },
    { key: "swingOBCount", label: "Swing order blocks shown", type: "int", default: 5, min: 1, max: 20, group: G.blocks },
    { key: "obFilter", label: "Order block filter", type: "select", options: ["Atr", "Cumulative Mean Range"], default: "Atr", group: G.blocks },
    { key: "obMitigation", label: "Order block mitigation", type: "select", options: ["Close", "High/Low"], default: "High/Low", group: G.blocks },

    { key: "showEqual", label: "Equal high/low", type: "select", options: YN, default: "Yes", group: G.equal },
    { key: "equalLength", label: "Bars confirmation", type: "int", default: 3, min: 1, group: G.equal },
    { key: "equalThreshold", label: "Threshold", type: "float", default: 0.1, min: 0, max: 0.5, group: G.equal },
    { key: "equalSize", label: "Label size", type: "select", options: SIZES, default: "tiny", group: G.equal },

    { key: "showFVG", label: "Fair value gaps", type: "select", options: YN, default: "Yes", group: G.gaps },
    { key: "fvgAuto", label: "Auto threshold", type: "select", options: YN, default: "Yes", group: G.gaps },
    { key: "fvgExtend", label: "Extend FVG", type: "int", default: 1, min: 0, group: G.gaps },

    { key: "showDaily", label: "Daily", type: "select", options: YN, default: "No", group: G.levels },
    { key: "dailyStyle", label: "Daily line", type: "select", options: STYLES, default: "Solid", group: G.levels },
    { key: "showWeekly", label: "Weekly", type: "select", options: YN, default: "No", group: G.levels },
    { key: "weeklyStyle", label: "Weekly line", type: "select", options: STYLES, default: "Solid", group: G.levels },
    { key: "showMonthly", label: "Monthly", type: "select", options: YN, default: "No", group: G.levels },
    { key: "monthlyStyle", label: "Monthly line", type: "select", options: STYLES, default: "Solid", group: G.levels },

    { key: "showZones", label: "Premium/discount zones", type: "select", options: YN, default: "No", group: G.zones },

    { key: "showBoxes", label: "Draw boxes (order blocks, gaps, zones)", type: "select", options: YN, default: "No", group: G.boxes },
  ],
  outputs: [
    { key: "internalTrend", label: "Internal trend (1 up, -1 down)", kind: "histogram", color: GREEN, hidden: true },
    { key: "swingTrend", label: "Swing trend (1 up, -1 down)", kind: "histogram", color: GREEN, hidden: true },
    ...ALERTS.map(([key, label, color]) => ({ key, label, kind: "histogram", color, hidden: true })),
  ],
  calc(bars, p, ta) {
    const n = bars.length;
    const H = bars.map((b) => b.high),
      L = bars.map((b) => b.low),
      O = bars.map((b) => b.open),
      C = bars.map((b) => b.close),
      T = bars.map((b) => b.time);
    const fin = Number.isFinite;
    const mono = p.style === "Monochrome";
    const present = p.mode === "Present";
    const swingBullColor = mono ? MONO_BULL : GREEN,
      swingBearColor = mono ? MONO_BEAR : RED;
    const internalBullColor = mono ? MONO_BULL : GREEN,
      internalBearColor = mono ? MONO_BEAR : RED;
    const showInternals = yes(p.showInternals),
      showStructure = yes(p.showStructure),
      showSwings = yes(p.showSwings),
      showHighLow = yes(p.showHighLow),
      showInternalOB = yes(p.showInternalOB),
      showSwingOB = yes(p.showSwingOB),
      showEqual = yes(p.showEqual),
      showFVG = yes(p.showFVG),
      showZones = yes(p.showZones),
      colorCandles = yes(p.colorCandles),
      confluence = yes(p.confluence);

    // ---- series ----
    const atr200 = ta.atr(bars, 200);
    const trNa = bars.map((b, i) => (i ? Math.max(b.high - b.low, Math.abs(b.high - C[i - 1]), Math.abs(b.low - C[i - 1])) : NaN)); // ta.tr
    const cumTr = ta.cum(trNa);
    const volMeasure = p.obFilter === "Atr" ? atr200 : cumTr.map((v, i) => (i ? v / i : NaN));
    const parsedHighs = H.map((h, i) => (h - L[i] >= 2 * volMeasure[i] ? L[i] : h));
    const parsedLows = L.map((l, i) => (H[i] - l >= 2 * volMeasure[i] ? H[i] : l));
    const highestOf = {},
      lowestOf = {};
    for (const s of new Set([p.swingsLength, 5, p.equalLength])) {
      highestOf[s] = ta.highest(H, s);
      lowestOf[s] = ta.lowest(L, s);
    }
    // FVG: the chart's own timeframe, so every bar is a new one (timeframe.change)
    const barDelta = C.map((_, i) => (i ? (C[i - 1] - O[i - 1]) / (O[i - 1] * 100) : NaN));
    const cumDelta = ta.cum(barDelta.map((v) => Math.abs(v)));

    // ---- state ----
    const newPivot = () => ({ cur: NaN, last: NaN, crossed: false, barTime: T[0], barIndex: 0 });
    const swingHigh = newPivot(),
      swingLow = newPivot(),
      internalHigh = newPivot(),
      internalLow = newPivot(),
      equalHigh = newPivot(),
      equalLow = newPivot();
    const swingTrend = { bias: 0 },
      internalTrend = { bias: 0 };
    const trailing = { top: NaN, bottom: NaN, barTime: NaN, barIndex: NaN, lastTopTime: NaN, lastBottomTime: NaN };
    const legs = { swing: { leg: 0, prev: NaN }, internal: { leg: 0, prev: NaN }, equal: { leg: 0, prev: NaN } };
    const prevLevel = { internalHigh: NaN, internalLow: NaN, swingHigh: NaN, swingLow: NaN }; // ta.crossover's history
    const internalOBs = [],
      swingOBs = [],
      fvgs = [];
    const lines = [],
      labels = [],
      boxes = [];
    // Present mode keeps only the latest drawing of each kind (Pine's `var` drawing, deleted and redrawn)
    const latest = new Map();
    const draw = (list, kind, item) => {
      if (present && latest.has(kind)) latest.get(kind).gone = true;
      latest.set(kind, item);
      list.push(item);
    };
    const out = {
      internalTrend: new Array(n).fill(0),
      swingTrend: new Array(n).fill(0),
    };
    for (const [key] of ALERTS) out[key] = new Array(n).fill(0);
    const barColors = colorCandles ? new Array(n).fill(null) : null;
    let hlSnap = null,
      zoneSnap = null;

    // Pine's for...in over an array that shrinks: after a removal the next element is skipped
    const removeWhere = (arr, test) => {
      for (let k = 0; k < arr.length; k++) if (test(arr[k])) arr.splice(k, 1);
    };

    for (let i = 0; i < n; i++) {
      const alert = {};
      // plotcandle runs first, with the internal trend as the last bar left it
      if (barColors) barColors[i] = internalTrend.bias === BULLISH ? swingBullColor : swingBearColor;

      if (showHighLow || showZones) {
        trailing.top = Math.max(H[i], trailing.top);
        trailing.lastTopTime = trailing.top === H[i] ? T[i] : trailing.lastTopTime;
        trailing.bottom = Math.min(L[i], trailing.bottom);
        trailing.lastBottomTime = trailing.bottom === L[i] ? T[i] : trailing.lastBottomTime;
        if (i === n - 1) {
          if (showHighLow) hlSnap = { ...trailing, bias: swingTrend.bias };
          if (showZones) zoneSnap = { ...trailing };
        }
      }

      if (showFVG)
        removeWhere(fvgs, (g) => {
          const hit = (L[i] < g.bottom && g.bias === BULLISH) || (H[i] > g.top && g.bias === BEARISH);
          if (hit) g.boxes.forEach((b) => (b.gone = true));
          return hit;
        });

      // ---- getCurrentStructure: a new leg starts when the bar `size` back beats the bars since ----
      const structure = (size, kind) => {
        const st = legs[kind];
        const hi = i >= size ? H[i - size] > highestOf[size][i] : false;
        const lo = i >= size ? L[i - size] < lowestOf[size][i] : false;
        if (hi) st.leg = 0;
        else if (lo) st.leg = 1;
        const change = i === 0 ? NaN : st.leg - st.prev;
        st.prev = st.leg;
        if (!fin(change) || change === 0) return;
        const isEqual = kind === "equal",
          internal = kind === "internal";
        if (change === 1) {
          // a new pivot low
          const pv = isEqual ? equalLow : internal ? internalLow : swingLow;
          const level = L[i - size];
          if (isEqual && Math.abs(pv.cur - level) < p.equalThreshold * atr200[i]) {
            drawEqual(pv, level, size, false);
            alert.equalLows = 1;
          }
          pv.last = pv.cur;
          pv.cur = level;
          pv.crossed = false;
          pv.barTime = T[i - size];
          pv.barIndex = i - size;
          if (!isEqual && !internal) {
            trailing.bottom = pv.cur;
            trailing.barTime = pv.barTime;
            trailing.barIndex = pv.barIndex;
            trailing.lastBottomTime = pv.barTime;
          }
          if (showSwings && !internal && !isEqual)
            draw(labels, "swingLowPoint", { at: i - size, price: pv.cur, text: pv.cur < pv.last ? "LL" : "HL", color: swingBullColor, position: "below", size: "small" });
        } else {
          const pv = isEqual ? equalHigh : internal ? internalHigh : swingHigh;
          const level = H[i - size];
          if (isEqual && Math.abs(pv.cur - level) < p.equalThreshold * atr200[i]) {
            drawEqual(pv, level, size, true);
            alert.equalHighs = 1;
          }
          pv.last = pv.cur;
          pv.cur = level;
          pv.crossed = false;
          pv.barTime = T[i - size];
          pv.barIndex = i - size;
          if (!isEqual && !internal) {
            trailing.top = pv.cur;
            trailing.barTime = pv.barTime;
            trailing.barIndex = pv.barIndex;
            trailing.lastTopTime = pv.barTime;
          }
          if (showSwings && !internal && !isEqual)
            draw(labels, "swingHighPoint", { at: i - size, price: pv.cur, text: pv.cur > pv.last ? "HH" : "LH", color: swingBearColor, position: "above", size: "small" });
        }
      };
      const drawEqual = (pv, level, size, high) => {
        const color = high ? swingBearColor : swingBullColor;
        draw(lines, high ? "eqhLine" : "eqlLine", { a: pv.barIndex, p1: pv.cur, b: i - size, p2: level, color, style: "dotted" });
        draw(labels, high ? "eqhLabel" : "eqlLabel", { at: Math.round(0.5 * (pv.barIndex + i - size)), price: level, text: high ? "EQH" : "EQL", color, position: high ? "above" : "below", size: p.equalSize });
      };
      structure(p.swingsLength, "swing");
      structure(5, "internal");
      if (showEqual) structure(p.equalLength, "equal");

      // ---- displayStructure: BOS / CHoCH when the close crosses the last pivot ----
      const storeOB = (pv, internal, bias) => {
        if (!((internal && showInternalOB) || (!internal && showSwingOB))) return;
        let idx = pv.barIndex;
        for (let k = pv.barIndex; k < i; k++)
          if (bias === BEARISH ? parsedHighs[k] > parsedHighs[idx] : parsedLows[k] < parsedLows[idx]) idx = k;
        const list = internal ? internalOBs : swingOBs;
        if (list.length >= 100) list.pop();
        list.unshift({ barHigh: parsedHighs[idx], barLow: parsedLows[idx], barTime: T[idx], bias });
      };
      const display = (internal) => {
        let bullishBar = true,
          bearishBar = true;
        if (confluence) {
          bullishBar = H[i] - Math.max(C[i], O[i]) > Math.min(C[i], O[i] - L[i]);
          bearishBar = H[i] - Math.max(C[i], O[i]) < Math.min(C[i], O[i] - L[i]);
        }
        const tr = internal ? internalTrend : swingTrend;
        const lineStyle = internal ? "dashed" : "solid",
          labelSize = internal ? p.internalSize : p.swingSize;
        const name = internal ? "internal" : "swing";
        // bullish: close crosses over the last pivot high
        let pv = internal ? internalHigh : swingHigh;
        let extra = internal ? fin(internalHigh.cur) && fin(swingHigh.cur) && internalHigh.cur !== swingHigh.cur && bullishBar : true;
        const crossUp = i > 0 && C[i] > pv.cur && C[i - 1] <= prevLevel[`${name}High`];
        prevLevel[`${name}High`] = pv.cur;
        if (crossUp && !pv.crossed && extra) {
          const tag = tr.bias === BEARISH ? "CHoCH" : "BOS";
          alert[`${name}Bullish${tag}`] = 1;
          pv.crossed = true;
          tr.bias = BULLISH;
          const pick = internal ? p.internalBull : p.swingBull;
          const shown = (internal ? showInternals : showStructure) && (pick === "All" || (pick === "BOS" && tag !== "CHoCH") || (pick === "CHoCH" && tag === "CHoCH"));
          if (shown) drawStructure(pv, tag, internal ? internalBullColor : swingBullColor, lineStyle, "above", labelSize, `${name}Bull`);
          if ((internal && showInternalOB) || (!internal && showSwingOB)) storeOB(pv, internal, BULLISH);
        }
        // bearish: close crosses under the last pivot low
        pv = internal ? internalLow : swingLow;
        extra = internal ? fin(internalLow.cur) && fin(swingLow.cur) && internalLow.cur !== swingLow.cur && bearishBar : true;
        const crossDown = i > 0 && C[i] < pv.cur && C[i - 1] >= prevLevel[`${name}Low`];
        prevLevel[`${name}Low`] = pv.cur;
        if (crossDown && !pv.crossed && extra) {
          const tag = tr.bias === BULLISH ? "CHoCH" : "BOS";
          alert[`${name}Bearish${tag}`] = 1;
          pv.crossed = true;
          tr.bias = BEARISH;
          const pick = internal ? p.internalBear : p.swingBear;
          const shown = (internal ? showInternals : showStructure) && (pick === "All" || (pick === "BOS" && tag !== "CHoCH") || (pick === "CHoCH" && tag === "CHoCH"));
          if (shown) drawStructure(pv, tag, internal ? internalBearColor : swingBearColor, lineStyle, "below", labelSize, `${name}Bear`);
          if ((internal && showInternalOB) || (!internal && showSwingOB)) storeOB(pv, internal, BEARISH);
        }
      };
      const drawStructure = (pv, tag, color, style, position, size, kind) => {
        draw(lines, `${kind}Line`, { a: pv.barIndex, p1: pv.cur, b: i, p2: pv.cur, color, style });
        draw(labels, `${kind}Label`, { at: Math.round(0.5 * (pv.barIndex + i)), price: pv.cur, text: tag, color, position, size });
      };
      if (showInternals || showInternalOB || colorCandles) display(true);
      if (showStructure || showSwingOB || showHighLow) display(false);

      // ---- order blocks broken through ----
      const mitigate = (list, internal) =>
        removeWhere(list, (ob) => {
          const bearSrc = p.obMitigation === "Close" ? C[i] : H[i],
            bullSrc = p.obMitigation === "Close" ? C[i] : L[i];
          if (bearSrc > ob.barHigh && ob.bias === BEARISH) {
            alert[internal ? "internalBearishOB" : "swingBearishOB"] = 1;
            return true;
          }
          if (bullSrc < ob.barLow && ob.bias === BULLISH) {
            alert[internal ? "internalBullishOB" : "swingBullishOB"] = 1;
            return true;
          }
          return false;
        });
      if (showInternalOB) mitigate(internalOBs, true);
      if (showSwingOB) mitigate(swingOBs, false);

      // ---- fair value gaps ----
      if (showFVG && i >= 2) {
        const delta = barDelta[i];
        const threshold = yes(p.fvgAuto) ? (cumDelta[i] / i) * 2 : 0;
        const right = T[i] + p.fvgExtend * (T[i] - T[i - 1]);
        const gapBoxes = (top, bottom, color) => {
          const mid = (top + bottom) / 2;
          return [
            { from: T[i - 1], to: right, top, bottom: mid, fill: color, border: color },
            { from: T[i - 1], to: right, top: mid, bottom, fill: color, border: color },
          ];
        };
        if (L[i] > H[i - 2] && C[i - 1] > H[i - 2] && delta > threshold) {
          alert.bullishFVG = 1;
          const bx = gapBoxes(L[i], H[i - 2], mono ? rgba(MONO_BULL, 0.3) : "rgba(0,255,104,0.3)");
          boxes.push(...bx);
          fvgs.unshift({ top: L[i], bottom: H[i - 2], bias: BULLISH, boxes: bx });
        }
        if (H[i] < L[i - 2] && C[i - 1] < L[i - 2] && -delta > threshold) {
          alert.bearishFVG = 1;
          const bx = gapBoxes(L[i - 2], H[i], mono ? rgba(MONO_BEAR, 0.3) : "rgba(255,0,8,0.3)");
          boxes.push(...bx);
          fvgs.unshift({ top: H[i], bottom: L[i - 2], bias: BEARISH, boxes: bx });
        }
      }

      out.internalTrend[i] = internalTrend.bias;
      out.swingTrend[i] = swingTrend.bias;
      for (const k of Object.keys(alert)) out[k][i] = 1;
    }

    // ---- drawings ----
    const step = n > 1 ? T[n - 1] - T[n - 2] : 60;
    const t = (k) => (k < n ? T[Math.max(0, k)] : T[n - 1] + (k - (n - 1)) * step);
    const rightEnd = T[n - 1] + 20 * step;
    // TradingView keeps the newest 500 lines and 500 labels
    const shapes = {
      lines: lines
        .filter((l) => !l.gone && fin(l.p1) && fin(l.p2))
        .slice(-500)
        .map((l) => ({ from: t(l.a), p1: l.p1, to: t(l.b), p2: l.p2, color: l.color, width: 1, style: l.style })),
      labels: labels
        .filter((l) => !l.gone && fin(l.price))
        .slice(-500)
        .map((l) => ({ time: t(l.at), price: l.price, text: l.text, color: l.color, position: l.position, size: l.size })),
      boxes: [],
    };
    if (hlSnap && fin(hlSnap.top) && fin(hlSnap.bottom)) {
      shapes.lines.push(
        { from: hlSnap.lastTopTime, p1: hlSnap.top, to: rightEnd, p2: hlSnap.top, color: swingBearColor, width: 1 },
        { from: hlSnap.lastBottomTime, p1: hlSnap.bottom, to: rightEnd, p2: hlSnap.bottom, color: swingBullColor, width: 1 },
      );
      shapes.labels.push(
        { time: rightEnd, price: hlSnap.top, text: hlSnap.bias === BEARISH ? "Strong High" : "Weak High", color: swingBearColor, position: "above", size: "tiny" },
        { time: rightEnd, price: hlSnap.bottom, text: hlSnap.bias === BULLISH ? "Strong Low" : "Weak Low", color: swingBullColor, position: "below", size: "tiny" },
      );
    }
    // previous day / week / month high and low, on the symbol's session (CME days start at 6pm New York)
    const levels = [
      ["day", "D", yes(p.showDaily), p.dailyStyle, 86400],
      ["week", "W", yes(p.showWeekly), p.weeklyStyle, 604800],
      ["month", "M", yes(p.showMonthly), p.monthlyStyle, 2628003], // Pine's timeframe.in_seconds("M")
    ];
    const gap = n > 1 ? ta.chartInfo(bars).tfSeconds : step;
    const tf = gap >= 2419200 && gap <= 2678400 ? 2628003 : gap; // a monthly chart's months are 28 to 31 days
    for (const [period, tag, on, style, seconds] of levels) {
      if (!on || tf > seconds || n < 2) continue; // not on a chart of a higher timeframe
      const key = (k) => ta.periodKey(T[k], period);
      let start = n - 1;
      while (start > 0 && key(start - 1) === key(n - 1)) start--;
      let first = start - 1;
      if (first < 0) continue;
      while (first > 0 && key(first - 1) === key(start - 1)) first--;
      let top = first,
        bottom = first;
      for (let k = first; k < start; k++) {
        if (H[k] > H[top]) top = k;
        if (L[k] < L[bottom]) bottom = k;
      }
      const sameTf = tf >= seconds; // a daily chart's "previous day" is its current bar, as in the script
      const [hi, lo, hiT, loT] = sameTf ? [H[n - 1], L[n - 1], T[n - 1], T[n - 1]] : [H[top], L[bottom], T[top], T[bottom]];
      const lineStyle = style.toLowerCase();
      shapes.lines.push({ from: hiT, p1: hi, to: rightEnd, p2: hi, color: BLUE, width: 1, style: lineStyle }, { from: loT, p1: lo, to: rightEnd, p2: lo, color: BLUE, width: 1, style: lineStyle });
      shapes.labels.push({ time: rightEnd, price: hi, text: `P${tag}H`, color: BLUE, position: "right", size: "small" }, { time: rightEnd, price: lo, text: `P${tag}L`, color: BLUE, position: "right", size: "small" });
    }
    if (zoneSnap && fin(zoneSnap.top) && fin(zoneSnap.bottom)) {
      const { top, bottom } = zoneSnap;
      const mid = Math.round(0.5 * (zoneSnap.barIndex + n - 1));
      const zones = [
        [top, 0.95 * top + 0.05 * bottom, "Premium", mono ? MONO_BEAR : RED, t(mid), top, "above"],
        [0.525 * top + 0.475 * bottom, 0.525 * bottom + 0.475 * top, "Equilibrium", GRAY, T[n - 1], (top + bottom) / 2, "right"],
        [0.95 * bottom + 0.05 * top, bottom, "Discount", mono ? MONO_BULL : GREEN, t(mid), bottom, "below"],
      ];
      for (const [zt, zb, text, color, at, price, position] of zones) {
        if (yes(p.showBoxes)) shapes.boxes.push({ from: zoneSnap.barTime, to: T[n - 1], top: zt, bottom: zb, fill: rgba(color, 0.2) });
        shapes.labels.push({ time: at, price, text, color, position, size: "small" });
      }
    }
    if (yes(p.showBoxes)) {
      shapes.boxes.push(...boxes.filter((b) => !b.gone).slice(-500));
      // the newest order blocks, from their candle to the right edge
      const obBoxes = (list, count, internal) =>
        list.slice(0, count).map((ob) => {
          const color = mono
            ? rgba(ob.bias === BEARISH ? MONO_BEAR : MONO_BULL, 0.2)
            : internal
              ? ob.bias === BEARISH ? "rgba(247,124,128,0.2)" : "rgba(49,121,245,0.2)"
              : ob.bias === BEARISH ? "rgba(178,40,51,0.2)" : "rgba(24,72,204,0.2)";
          return { from: ob.barTime, to: T[n - 1], top: ob.barHigh, bottom: ob.barLow, fill: color, border: internal ? null : color, extend: "right" };
        });
      if (showInternalOB) shapes.boxes.push(...obBoxes(internalOBs, p.internalOBCount, true));
      if (showSwingOB) shapes.boxes.push(...obBoxes(swingOBs, p.swingOBCount, false));
    }
    return { ...out, shapes, ...(barColors ? { barColors } : {}) };
  },
};
