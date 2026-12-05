// Edo Liquidity Zones, rewritten from my TradingView script by Edolab Markets. A pivot high or low
// (10 bars on the left, 8 on the right) with heavy volume around it becomes a zone one ATR(200)
// deep: above the high (resistance, red) or below the low (support, green). The busier the
// volume, the stronger the colour. Each zone shows its volume and its state with the pivot price:
// Active until price trades into it, Tested once it has, Taken (dashed, faded) once a close goes
// through it. The latest 10 zones are kept. A table in the top-right corner counts them and shows
// the nearest resistance and support, their distance from price and their volume.
//
// Volume strength is the 8-bar average volume divided by that average's standard deviation over
// 500 bars, so zones start once the chart has about 500 bars. My settings are the defaults:
// pivot length 10, 10 zones, volume filter Mid, both labels, opacity 70, medium labels, dark
// theme, panel top right, medium.
//
// Two hidden outputs, the nearest resistance and support zone edge (the pivot price) on each bar,
// are there for alerts.
const YN = ["Yes", "No"];
const UPPER = "#e53935",
  LOWER = "#4caf50";
const yes = (v) => v === "Yes";
const rgb = (hex) => {
  const v = parseInt(hex.slice(1), 16);
  return [v >> 16, (v >> 8) & 255, v & 255];
};
// color.new(hex, transparency 0-100)
const tr = (hex, t) => `rgba(${rgb(hex).join(",")},${+(1 - t / 100).toFixed(3)})`;
const core = (x) => ({ ...x, group: "Core Settings" });
const style = (x) => ({ ...x, group: "Style" });
const panel = (x) => ({ ...x, group: "Panel" });

// format.volume: 1234 -> 1.234K
function fmtVolume(v) {
  if (!Number.isFinite(v)) return "";
  const a = Math.abs(v);
  const [d, s] = a >= 1e9 ? [1e9, "B"] : a >= 1e6 ? [1e6, "M"] : a >= 1e3 ? [1e3, "K"] : [1, ""];
  return `${+(v / d).toFixed(3)}${s}`;
}
// str.tostring(x, "#.##")
const fmt2 = (x) => String(+x.toFixed(2));

export default {
  name: "Edo Liquidity Zones",
  overlay: true,
  inputs: [
    core({ key: "pivotLen", label: "Pivot length", type: "int", default: 10, min: 5, max: 50 }),
    core({ key: "maxZones", label: "Max zones", type: "int", default: 10, min: 1, max: 50 }),
    core({ key: "volFilter", label: "Volume filter", type: "select", options: ["Off", "Low", "Mid", "High"], default: "Mid" }),
    core({ key: "showVol", label: "Show volume label", type: "select", options: YN, default: "Yes" }),
    core({ key: "showState", label: "Show zone state", type: "select", options: YN, default: "Yes" }),
    style({ key: "opacity", label: "Zone opacity %", type: "int", default: 70, min: 0, max: 95, step: 5 }),
    style({ key: "labelSize", label: "Label size", type: "select", options: ["Small", "Medium"], default: "Medium" }),
    style({ key: "theme", label: "Theme mode", type: "select", options: ["Dark", "Light"], default: "Dark" }),
    panel({ key: "showPanel", label: "Show panel", type: "select", options: YN, default: "Yes" }),
    panel({ key: "panelPos", label: "Panel position", type: "select", options: ["Top Right", "Top Left", "Bottom Right", "Bottom Left"], default: "Top Right" }),
    panel({ key: "panelSize", label: "Panel size", type: "select", options: ["Small", "Medium"], default: "Medium" }),
  ],
  outputs: [
    { key: "nearestRes", label: "Nearest resistance", kind: "line", color: UPPER, hidden: true },
    { key: "nearestSup", label: "Nearest support", kind: "line", color: LOWER, hidden: true },
  ],
  calc(bars, p, ta) {
    const n = bars.length;
    const H = bars.map((b) => b.high),
      L = bars.map((b) => b.low),
      C = bars.map((b) => b.close),
      V = bars.map((b) => b.volume),
      T = bars.map((b) => b.time);
    const nearestRes = new Array(n).fill(NaN),
      nearestSup = new Array(n).fill(NaN);
    if (n < 2) return { nearestRes, nearestSup };
    const info = ta.chartInfo(bars);
    const step = info.tfSeconds || T[1] - T[0];
    const timeAt = (i) => (i < n ? T[Math.max(0, i)] : T[n - 1] + (i - n + 1) * step);
    const decimals = (String(info.tick).split(".")[1] || "").length;
    const money = (x) => `$${(Math.round(x / info.tick) * info.tick).toFixed(decimals)}`;

    const right = Math.max(p.pivotLen - 2, 1);
    const ph = ta.pivothigh(H, p.pivotLen, right),
      pl = ta.pivotlow(L, p.pivotLen, right);
    const avgVol = ta.sma(V, right);
    // ta.stdev(avgVol, 500): population deviation, na until 500 values
    const LEN = 500;
    const sd = new Array(n).fill(NaN);
    for (let i = LEN - 1; i < n; i++) {
      let s = 0,
        s2 = 0,
        ok = true;
      for (let j = i - LEN + 1; j <= i && ok; j++) {
        const v = avgVol[j];
        if (!Number.isFinite(v)) ok = false;
        s += v;
        s2 += v * v;
      }
      if (ok) {
        const m = s / LEN;
        sd[i] = Math.sqrt(Math.max(0, s2 / LEN - m * m));
      }
    }
    // volStdev != 0 ? avgVol / volStdev : 0 (na counts as "not != 0" in Pine v6)
    const norm = (i) => (i >= 0 && Number.isFinite(sd[i]) && sd[i] !== 0 ? avgVol[i] / sd[i] : 0);
    const thresh = { Off: -999, Low: 1, Mid: 2, High: 3 }[p.volFilter] ?? 2;
    const atr = ta.atr(bars, 200);
    const op = p.opacity;
    const size = p.labelSize === "Small" ? "tiny" : "small";
    const stateText = (word, z) => (yes(p.showState) ? `${word}\n${money(z.pivot)}` : money(z.pivot));

    let zones = [];
    const create = (i, isHigh, pivot, volNorm, volRaw) => {
      const base = isHigh ? UPPER : LOWER;
      const dist = atr[i];
      // color.from_gradient(intense, 0, 100, colour at transparency op+15, colour at op-25)
      const intense = Math.min(Math.round(volNorm) * 15, 100);
      const t = Math.max(0, Math.min(1, intense / 100));
      const a1 = 1 - Math.min(op + 15, 95) / 100,
        a2 = 1 - Math.max(op - 25, 5) / 100;
      const zoneCol = `rgba(${rgb(base).join(",")},${+(a1 + (a2 - a1) * t).toFixed(3)})`;
      const top = isHigh ? pivot + dist : pivot,
        btm = isHigh ? pivot : pivot - dist;
      const z = { isHigh, pivot, top, btm, x1: i - right, x2: i, st: 0, vol: volRaw, base };
      z.lineColor = zoneCol;
      z.boxFill = zoneCol;
      z.boxBorder = zoneCol;
      z.volColor = tr(base, 0);
      z.text = stateText("Active", z);
      z.textColor = tr(base, 0);
      zones.push(z);
    };

    for (let i = 0; i < n; i++) {
      const nv = i >= right ? norm(i - right) : NaN;
      if (Number.isFinite(ph[i]) && nv > thresh) create(i, true, ph[i], nv, avgVol[i - right]);
      if (Number.isFinite(pl[i]) && nv > thresh) create(i, false, pl[i], nv, avgVol[i - right]);
      for (const z of zones) {
        if (z.st === 2) continue;
        const inZone = H[i] > z.btm && L[i] < z.top;
        const crossed = z.isHigh ? C[i] > z.top : C[i] < z.btm;
        if (crossed) {
          z.st = 2;
          z.lineColor = tr(z.base, 30);
          z.boxFill = tr(z.base, 88);
          z.boxBorder = z.lineColor;
          z.volColor = tr(z.base, 40);
          z.text = stateText("Taken", z);
          z.textColor = tr(z.base, 40);
        } else if (inZone && z.st === 0) {
          z.st = 1;
          z.lineColor = tr(z.base, Math.max(op - 30, 5));
          z.boxBorder = z.lineColor;
          z.text = stateText("Tested", z);
          z.textColor = tr(z.base, 0);
        } else z.x2 = i + 3;
      }
      if (zones.length > p.maxZones) zones = zones.slice(zones.length - p.maxZones);
      // the nearest zones not yet taken, as the panel works them out
      for (const z of zones) {
        if (z.st === 2) continue;
        if (z.isHigh && !(nearestRes[i] <= z.btm)) nearestRes[i] = z.btm;
        if (!z.isHigh && !(nearestSup[i] >= z.top)) nearestSup[i] = z.top;
      }
    }

    // ---- drawing ----
    const boxes = [],
      lines = [],
      labels = [];
    for (const z of zones) {
      const edge = z.isHigh ? z.top : z.btm;
      if (![z.top, z.btm].every(Number.isFinite)) continue;
      boxes.push({ from: timeAt(z.x1), to: timeAt(z.x1 + 8), top: z.top, bottom: z.btm, fill: z.boxFill, border: z.boxBorder, borderWidth: 2 });
      lines.push({ from: timeAt(z.x1), p1: edge, to: timeAt(z.x2), p2: edge, color: z.lineColor, width: 2, style: z.st === 2 ? "dashed" : "solid" });
      if (yes(p.showVol) && Number.isFinite(z.vol))
        labels.push({ time: timeAt(z.x1 + 1), price: edge, text: fmtVolume(Math.round(z.vol)), color: z.volColor, position: z.isHigh ? "above" : "below", size });
      labels.push({ time: timeAt(z.x1 + 4), price: (z.top + z.btm) / 2, text: z.text, color: z.textColor, position: "center", size });
    }
    const res = { nearestRes, nearestSup, shapes: { boxes, lines, labels } };

    // ---- the panel ----
    if (yes(p.showPanel)) {
      const dark = p.theme !== "Light";
      const textCol = dark ? "#ffffff" : "#131722",
        headerBg = dark ? "#2a2e39" : "#d1d4dc",
        headerTxt = dark ? "#ffffff" : "#131722",
        subHeaderBg = dark ? "#363a45" : "#e0e3eb",
        cellBg = dark ? "#1e222d" : "#f0f3fa",
        cellTxt = dark ? "#d1d4dc" : "#363a45",
        numTxt = dark ? "#b2b5be" : "#555a67";
      const ps = p.panelSize === "Small" ? "tiny" : "small";
      let active = 0,
        tested = 0,
        taken = 0,
        above = NaN,
        below = NaN,
        volAbove = NaN,
        volBelow = NaN;
      for (const z of zones) {
        if (z.st === 0) active++;
        else if (z.st === 1) tested++;
        else taken++;
        if (z.st === 2) continue;
        if (z.isHigh) {
          if (!Number.isFinite(above) || z.btm < above) [above, volAbove] = [z.btm, z.vol];
        } else if (!Number.isFinite(below) || z.top > below) [below, volBelow] = [z.top, z.vol];
      }
      const close = C[n - 1];
      const na = "—";
      const cell = (text, color, background = cellBg, span) => ({ text, color, background, size: ps, ...(span ? { span } : {}) });
      res.panel = {
        position: p.panelPos.toLowerCase().replace(" ", "_"),
        rows: [
          [cell("EDO LIQUIDITY ZONES", headerTxt, headerBg, 3)],
          [cell("Active", cellTxt), cell(String(active), textCol, cellBg, 2)],
          [cell("Tested", cellTxt), cell(String(tested), "#f5a623", cellBg, 2)],
          [cell("Taken", cellTxt), cell(String(taken), "#e53935", cellBg, 2)],
          [cell("NEAREST RESISTANCE", UPPER, subHeaderBg, 3)],
          [
            cell(Number.isFinite(above) ? money(above) : na, UPPER),
            cell(Number.isFinite(above) ? `+${fmt2(((above - close) / close) * 100)}%` : na, "#4caf50"),
            cell(Number.isFinite(volAbove) ? fmtVolume(Math.round(volAbove)) : na, numTxt),
          ],
          [cell("NEAREST SUPPORT", LOWER, subHeaderBg, 3)],
          [
            cell(Number.isFinite(below) ? money(below) : na, LOWER),
            cell(Number.isFinite(below) ? `-${fmt2(((close - below) / close) * 100)}%` : na, "#e53935"),
            cell(Number.isFinite(volBelow) ? fmtVolume(Math.round(volBelow)) : na, numTxt),
          ],
        ],
      };
    }
    return res;
  },
};
