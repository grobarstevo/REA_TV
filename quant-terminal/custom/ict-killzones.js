// ICT killzones, New York midnight open and opening gaps, all on New York time, daylight saving
// handled. Each part can be switched off in its settings, and each zone's times changed.
//
// - Killzones: a light box from each zone's start to its end, as tall as what price did in it (its
//   high and low so far while it runs). Asia 8 PM to midnight, London 2 to 5 AM, New York AM 8:30 to
//   11 AM (the index futures one), New York PM 1:30 to 4 PM.
// - Midnight open: the price at 12:00 AM New York, as a line to the end of that trading day.
// - Opening gaps, on CME futures: from the 5 PM close to the 6 PM open each day (NDOG), and from
//   Friday's close to Sunday's open (NWOG), with the middle dotted. They run on to the right, the
//   latest ones only.
//
// Times are the bars' own: on a 15-minute chart a zone starts with the bar that opens at its start.
// Off on charts of an hour and up, where a zone is a bar or two (the gaps stay).
const YN = ["Yes", "No"];
const g = (group) => (x) => ({ ...x, group });
const kz = g("Killzones"),
  op = g("Midnight open"),
  gap = g("Opening gaps (CME)");
const ZONES = [
  { key: "asia", name: "Asia", color: "#7e57c2", from: 2000, to: 0 },
  { key: "london", name: "London", color: "#2962ff", from: 200, to: 500 },
  { key: "nyam", name: "NY AM", color: "#089981", from: 830, to: 1100 },
  { key: "nypm", name: "NY PM", color: "#f7a600", from: 1330, to: 1600 },
];
const alpha = (hex, a) => `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${a})`;
const minutes = (hhmm) => (Math.floor(hhmm / 100) % 24) * 60 + (hhmm % 100);

export default {
  name: "ICT Killzones, Midnight Open + Opening Gaps",
  overlay: true,
  inputs: [
    ...ZONES.flatMap((z) => [
      kz({ key: z.key, label: z.name, type: "select", options: YN, default: "Yes" }),
      kz({ key: `${z.key}From`, label: `${z.name} from (HHMM)`, type: "int", default: z.from, min: 0, max: 2359 }),
      kz({ key: `${z.key}To`, label: `${z.name} to (HHMM)`, type: "int", default: z.to, min: 0, max: 2359 }),
    ]),
    kz({ key: "zoneDays", label: "Days back", type: "int", default: 3, min: 1, max: 30 }),
    kz({ key: "zoneNames", label: "Names", type: "select", options: YN, default: "Yes" }),
    op({ key: "midnight", label: "Midnight open", type: "select", options: YN, default: "Yes" }),
    op({ key: "openDays", label: "Days back", type: "int", default: 1, min: 1, max: 30 }),
    gap({ key: "dayGaps", label: "New day gaps", type: "int", default: 2, min: 0, max: 20 }),
    gap({ key: "weekGaps", label: "New week gaps", type: "int", default: 1, min: 0, max: 10 }),
    gap({ key: "gapMid", label: "Middle line", type: "select", options: YN, default: "Yes" }),
  ],
  // hidden: for alerts ("price crosses the midnight open"), not drawn
  outputs: [{ key: "midnightOpen", label: "Midnight open", kind: "line", color: "#d1d4dc", hidden: true }],
  calc(bars, p, ta) {
    const n = bars.length;
    const midnightOpen = new Array(n).fill(NaN);
    const shapes = { boxes: [], lines: [], labels: [] };
    if (n < 2) return { midnightOpen, shapes };
    const { tfSeconds: tf, symbol } = ta.chartInfo(bars);
    const last = bars[n - 1].time;
    const ny = ta.newYork; // UTC seconds → { day, mins, weekday } in New York

    if (tf < 3600) {
      // ---- killzones ----
      const lists = Object.fromEntries(ZONES.map((z) => [z.key, []]));
      const span = ZONES.map((z) => {
        const from = minutes(p[`${z.key}From`]),
          to = minutes(p[`${z.key}To`]);
        return { ...z, from, to, on: p[z.key] === "Yes" && from !== to };
      });
      // ---- and the midnight open ----
      const opens = [];
      let nowOpen = NaN,
        day = null;
      for (let i = 0; i < n; i++) {
        const b = bars[i],
          c = ny(b.time);
        for (const z of span) {
          if (!z.on) continue;
          const over = z.from > z.to; // it runs past midnight
          const inside = over ? c.mins >= z.from || c.mins < z.to : c.mins >= z.from && c.mins < z.to;
          if (!inside) continue;
          // the day it started on names it, so a zone past midnight stays one box
          const key = over && c.mins < z.to ? c.day - 1 : c.day;
          const list = lists[z.key],
            cur = list[list.length - 1];
          if (cur && cur.key === key) {
            cur.hi = Math.max(cur.hi, b.high);
            cur.lo = Math.min(cur.lo, b.low);
            cur.to = b.time + tf;
          } else list.push({ key, from: b.time, to: b.time + tf, hi: b.high, lo: b.low });
        }
        // the first bar of a New York day; a day that begins later (Sunday's 6 PM) has no midnight open
        if (day !== null && c.day !== day) {
          nowOpen = c.mins < 60 ? b.open : NaN;
          if (Number.isFinite(nowOpen)) opens.push({ day: c.day, from: b.time, price: nowOpen, to: null });
        }
        // it counts until the 5 PM close
        const o = opens[opens.length - 1];
        if (o && o.day === c.day && c.mins < 17 * 60) {
          o.to = b.time + tf;
          midnightOpen[i] = o.price;
        }
        day = c.day;
      }
      for (const z of span)
        for (const b of lists[z.key].slice(-p.zoneDays))
          shapes.boxes.push({ from: b.from, to: b.to, top: b.hi, bottom: b.lo, fill: alpha(z.color, 0.1), border: alpha(z.color, 0.45), name: z.name, color: z.color });
      if (p.zoneNames === "Yes")
        for (const b of shapes.boxes) shapes.labels.push({ time: (b.from + b.to) / 2, price: b.top, text: b.name, color: b.color, position: "above", size: "tiny" });
      if (p.midnight === "Yes")
        for (const o of opens.slice(-p.openDays)) {
          const live = last - o.to < tf;
          const to = live ? last + tf * 6 : o.to;
          shapes.lines.push({ from: o.from, p1: o.price, to, p2: o.price, color: "#d1d4dc", width: 1, style: "dashed" });
          shapes.labels.push({ time: to, price: o.price, text: "Midnight open", color: "#d1d4dc", position: "right", size: "tiny" });
        }
    }

    // ---- opening gaps ----
    if (/^CME:/.test(symbol) && tf < 86400) {
      const days = [],
        weeks = [];
      for (let i = 1; i < n; i++) {
        if (ta.periodKey(bars[i].time, "day") === ta.periodKey(bars[i - 1].time, "day")) continue;
        const a = bars[i - 1].close,
          b = bars[i].open;
        // Friday's 5 PM close to Sunday's 6 PM open: 49 hours, more over a holiday weekend
        const week = bars[i].time - bars[i - 1].time > 40 * 3600;
        (week ? weeks : days).push({ from: bars[i].time, top: Math.max(a, b), bottom: Math.min(a, b), name: week ? "NWOG" : "NDOG", color: week ? "#e91e63" : "#00bcd4" });
      }
      for (const q of [...(p.dayGaps ? days.slice(-p.dayGaps) : []), ...(p.weekGaps ? weeks.slice(-p.weekGaps) : [])]) {
        if (q.top === q.bottom) continue;
        const to = last + tf * 6;
        shapes.boxes.push({ from: q.from, to, top: q.top, bottom: q.bottom, fill: alpha(q.color, 0.14), border: alpha(q.color, 0.5) });
        const mid = (q.top + q.bottom) / 2;
        if (p.gapMid === "Yes") shapes.lines.push({ from: q.from, p1: mid, to, p2: mid, color: alpha(q.color, 0.9), width: 1, style: "dotted" });
        shapes.labels.push({ time: to, price: mid, text: q.name, color: q.color, position: "right", size: "tiny" });
      }
    }
    return { midnightOpen, shapes };
  },
};
