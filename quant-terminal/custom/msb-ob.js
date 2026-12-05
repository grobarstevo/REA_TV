// Market Structure Break & Order Block (MSB-OB), rewritten from my TradingView script by EmreKb
// (Mozilla Public License 2.0, https://mozilla.org/MPL/2.0/). A zigzag of swing highs and lows; when
// price breaks the last swing by the fib factor, an MSB line and label and two boxes: the order block
// (Bu-OB / Be-OB) and the breaker or mitigation block (Bu-BB / Bu-MB, Be-BB / Be-MB). Boxes extend
// 10 bars past the latest bar while price respects them.
//
// My settings are the defaults: ZigZag 9, zigzag shown, fib factor 0.33, tiny text, old/broken boxes
// deleted, the script's green and red.
//
// Follows the Pine script step by step, quirks included, so it draws what TradingView draws:
// - "delete" removes the oldest box in that list (Pine's array.shift), not the broken one;
// - ta.change(market) is read right after `market := nz(market[1], 1)`, so it's always 0, and the
//   "same swing" guard never applies.
const GREEN = "#4caf50",
  RED = "#ff5252",
  GREEN_FILL = "rgba(76, 175, 80, 0.3)", // color.new(color.green, 70)
  RED_FILL = "rgba(255, 82, 82, 0.3)",
  ZIGZAG = "#2962ff"; // line.new's default colour

export default {
  name: "MSB-OB",
  overlay: true,
  inputs: [
    { key: "zigzagLen", label: "ZigZag length", type: "int", default: 9, min: 2 },
    { key: "showZigzag", label: "Show zigzag", type: "select", options: ["Yes", "No"], default: "Yes" },
    { key: "fibFactor", label: "Fib factor for breakout confirmation", type: "float", default: 0.33, min: 0, max: 1 },
    { key: "textSize", label: "Text size", type: "select", options: ["tiny", "small", "normal", "large", "huge"], default: "tiny" },
    { key: "deleteBoxes", label: "Delete old/broken boxes", type: "select", options: ["Yes", "No"], default: "Yes" },
  ],
  outputs: [
    // Alert signals (Pine's alertcondition "MSB"): 1 on the bar, 0 otherwise. Not drawn.
    { key: "msb", label: "MSB", kind: "histogram", color: "#2962ff", hidden: true },
    { key: "msbUp", label: "MSB up (bullish)", kind: "histogram", color: GREEN, hidden: true },
    { key: "msbDown", label: "MSB down (bearish)", kind: "histogram", color: RED, hidden: true },
  ],
  calc(bars, p, ta) {
    const n = bars.length,
      len = p.zigzagLen,
      f = p.fibFactor;
    const H = bars.map((b) => b.high),
      L = bars.map((b) => b.low),
      O = bars.map((b) => b.open),
      C = bars.map((b) => b.close);
    const fin = Number.isFinite;
    const hh = ta.highest(H, len),
      ll = ta.lowest(L, len);
    const toUp = H.map((h, i) => fin(hh[i]) && h >= hh[i]),
      toDown = L.map((l, i) => fin(ll[i]) && l <= ll[i]);
    // ta.barssince(to_up[1]), ta.barssince(to_down[1])
    const upSince = ta.barssince(toUp.map((_, i) => (i ? toUp[i - 1] : false))),
      downSince = ta.barssince(toDown.map((_, i) => (i ? toDown[i - 1] : false)));
    // low_val = ta.lowest(k) with k = bars since the last up move (at least 1); high_val likewise
    const window = (src, i, k, fn) => {
      let v = src[i];
      for (let j = 1; j < k && i - j >= 0; j++) v = fn(v, src[i - j]);
      return v;
    };
    const lowVal = L.map((_, i) => window(L, i, upSince[i] > 0 ? upSince[i] : 1, Math.min)),
      highVal = H.map((_, i) => window(H, i, downSince[i] > 0 ? downSince[i] : 1, Math.max));
    const lowEqSince = ta.barssince(lowVal.map((v, i) => v === L[i])),
      highEqSince = ta.barssince(highVal.map((v, i) => v === H[i]));

    // Swing points: Pine arrays that start with 5 na entries.
    const highs = [NaN, NaN, NaN, NaN, NaN],
      highIdx = [NaN, NaN, NaN, NaN, NaN],
      lows = [NaN, NaN, NaN, NaN, NaN],
      lowIdx = [NaN, NaN, NaN, NaN, NaN];
    const last = (a, k) => a[a.length - 1 - k];
    const l0iHist = new Array(n).fill(NaN),
      h0iHist = new Array(n).fill(NaN);
    const boxes = { buOb: [null, null, null, null, null], beOb: [null, null, null, null, null], beBb: [null, null, null, null, null], buBb: [null, null, null, null, null] };
    const allBoxes = [],
      lines = [],
      labels = [];
    const msb = new Array(n).fill(0),
      msbUp = new Array(n).fill(0),
      msbDown = new Array(n).fill(0);
    let trend = 1,
      market = 1,
      buObIndex = NaN,
      beObIndex = NaN,
      beBbIndex = NaN,
      buBbIndex = NaN;
    // Pine's for loop: counts down when from > to; both ends included
    const forRange = (from, to, fn) => {
      if (!fin(from) || !fin(to)) return;
      if (from <= to) for (let k = from; k <= to; k++) fn(k);
      else for (let k = from; k >= to; k--) fn(k);
    };
    const delFirst = (arr) => {
      const b = arr.shift();
      if (b && p.deleteBoxes === "Yes") b.deleted = true;
    };

    for (let i = 0; i < n; i++) {
      const prevTrend = trend;
      trend = trend === 1 && toDown[i] ? -1 : trend === -1 && toUp[i] ? 1 : trend;
      const trendChanged = i > 0 && trend !== prevTrend;
      const lowIndex = fin(lowEqSince[i]) ? i - lowEqSince[i] : NaN,
        highIndex = fin(highEqSince[i]) ? i - highEqSince[i] : NaN;
      if (trendChanged) {
        if (trend === 1) {
          lows.push(lowVal[i]);
          lowIdx.push(lowIndex);
        } else {
          highs.push(highVal[i]);
          highIdx.push(highIndex);
        }
      }
      const h0 = last(highs, 0),
        h0i = last(highIdx, 0),
        h1 = last(highs, 1),
        h1i = last(highIdx, 1);
      const l0 = last(lows, 0),
        l0i = last(lowIdx, 0),
        l1 = last(lows, 1),
        l1i = last(lowIdx, 1);
      l0iHist[i] = l0i;
      h0iHist[i] = h0i;
      if (trendChanged && p.showZigzag === "Yes" && [h0, h0i, l0, l0i].every(fin))
        lines.push(trend === 1 ? { a: h0i, p1: h0, b: l0i, p2: l0, color: ZIGZAG, width: 1 } : { a: l0i, p1: l0, b: h0i, p2: h0, color: ZIGZAG, width: 1 });

      const prevMarket = market;
      market =
        market === 1 && l0 < l1 && l0 < l1 - Math.abs(h0 - l1) * f ? -1 : market === -1 && h0 > h1 && h0 > h1 + Math.abs(h1 - l0) * f ? 1 : market;

      // the last bearish candle between the swings (bullish OB), and so on, as the Pine loops find them
      const back = (k) => k >= 0 && k <= i;
      buObIndex = fin(buObIndex) ? buObIndex : i;
      forRange(h1i, i - len >= 0 ? l0iHist[i - len] : NaN, (k) => back(k) && O[k] > C[k] && (buObIndex = k));
      beObIndex = fin(beObIndex) ? beObIndex : i;
      forRange(l1i, i - len >= 0 ? h0iHist[i - len] : NaN, (k) => back(k) && O[k] < C[k] && (beObIndex = k));
      beBbIndex = fin(beBbIndex) ? beBbIndex : i;
      forRange(h1i - len, l1i, (k) => back(k) && O[k] > C[k] && (beBbIndex = k));
      buBbIndex = fin(buBbIndex) ? buBbIndex : i;
      forRange(l1i - len, h1i, (k) => back(k) && O[k] < C[k] && (buBbIndex = k));

      if (i > 0 && market !== prevMarket) {
        msb[i] = 1;
        const box = (from, text, up) => ({ from, to: i + 10, top: H[from], bottom: L[from], up, text });
        if (market === 1) {
          msbUp[i] = 1;
          lines.push({ a: h1i, p1: h1, b: h0i, p2: h1, color: GREEN, width: 2 });
          labels.push({ at: Math.trunc((h1i + l0i) / 2), price: h1, text: "MSB", color: GREEN, position: "above" });
          const ob = box(buObIndex, "Bu-OB", true),
            bb = box(buBbIndex, l0 < l1 ? "Bu-BB" : "Bu-MB", true);
          boxes.buOb.push(ob);
          boxes.buBb.push(bb);
          allBoxes.push(ob, bb);
        } else {
          msbDown[i] = 1;
          lines.push({ a: l1i, p1: l1, b: l0i, p2: l1, color: RED, width: 2 });
          labels.push({ at: Math.trunc((l1i + h0i) / 2), price: l1, text: "MSB", color: RED, position: "below" });
          const ob = box(beObIndex, "Be-OB", false),
            bb = box(beBbIndex, h0 > h1 ? "Be-BB" : "Be-MB", false);
          boxes.beOb.push(ob);
          boxes.beBb.push(bb);
          allBoxes.push(ob, bb);
        }
      }

      // keep boxes going while price respects them; a close through one "deletes" the oldest in its list
      const c = C[i];
      for (const b of boxes.buOb.slice()) {
        if (!b) continue;
        if (c < b.bottom) delFirst(boxes.buOb);
        else if (c < b.top) continue;
        else b.to = i + 10;
      }
      for (const b of boxes.beOb.slice()) {
        if (!b) continue;
        if (c > b.top) delFirst(boxes.beOb);
        if (c > b.bottom) continue;
        b.to = i + 10;
      }
      for (const b of boxes.beBb.slice()) {
        if (!b) continue;
        if (c > b.top) delFirst(boxes.beBb);
        else if (c > b.bottom) continue;
        else b.to = i + 10;
      }
      for (const b of boxes.buBb.slice()) {
        if (!b) continue;
        if (c < b.bottom) delFirst(boxes.buBb);
        else if (c < b.top) continue;
        else b.to = i + 10;
      }
    }

    // bar index (past the latest bar too) to time
    const step = n > 1 ? bars[n - 1].time - bars[n - 2].time : 60;
    const t = (k) => (k < n ? bars[Math.max(0, k)].time : bars[n - 1].time + (k - (n - 1)) * step);
    const ok = (...v) => v.every(fin);
    return {
      msb,
      msbUp,
      msbDown,
      shapes: {
        // TradingView keeps the newest 500 boxes and lines and 50 labels
        boxes: allBoxes
          .filter((b) => !b.deleted && ok(b.from, b.top, b.bottom))
          .slice(-500)
          .map((b) => ({
            from: t(b.from),
            to: t(b.to),
            top: b.top,
            bottom: b.bottom,
            fill: b.up ? GREEN_FILL : RED_FILL,
            border: b.up ? GREEN : RED,
            text: b.text,
            textColor: b.up ? GREEN : RED,
            textSize: p.textSize,
          })),
        lines: lines
          .filter((l) => ok(l.a, l.b, l.p1, l.p2))
          .slice(-500)
          .map((l) => ({ from: t(l.a), p1: l.p1, to: t(l.b), p2: l.p2, color: l.color, width: l.width })),
        labels: labels
          .filter((l) => ok(l.at, l.price))
          .slice(-50)
          .map((l) => ({ time: t(l.at), price: l.price, text: l.text, color: l.color, position: l.position, size: "small" })),
      },
    };
  },
};
