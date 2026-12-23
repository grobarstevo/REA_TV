// The week's big economic releases, for the lines on the charts and the warning before each one.
// The list is the Calendar panel's own (/api/calendar); this picks the ones that move US futures
// and gold, and puts those released together (CPI m/m, Core CPI, CPI y/y at 8:30) on one line.

// Short names for the ones everybody calls something else.
const SHORT = [
  [/non-?farm employment change/i, "NFP"],
  [/federal funds rate/i, "FOMC rate"],
  [/fomc statement/i, "FOMC"],
  [/fomc economic projections/i, "FOMC projections"],
  [/fomc press conference/i, "FOMC press conf."],
  [/fomc meeting minutes/i, "FOMC minutes"],
  [/unemployment claims/i, "Jobless claims"],
  [/core pce price index/i, "Core PCE"],
  [/average hourly earnings/i, "Hourly earnings"],
];
export function shortTitle(title) {
  const t = String(title || "").trim();
  const known = SHORT.find(([re]) => re.test(t));
  if (known) return known[1];
  return t.replace(/\s+(m\/m|q\/q|y\/y)$/i, "").slice(0, 34);
}
// What comes first in a line's name when several are out at once.
const RANK = [/^FOMC rate/, /^FOMC/, /^NFP/, /^CPI/, /^Core CPI/, /^Core PCE/];
const rank = (s) => {
  const i = RANK.findIndex((re) => re.test(s));
  return i < 0 ? RANK.length : i;
};

// rows: [{ title, country, date (ISO), impact }] → [{ time (UTC seconds), label, titles, impact }],
// oldest first. impact: "High", or "Medium" for medium and high.
export function keyEvents(rows, { impact = "High", country = "USD" } = {}) {
  const by = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    if (r?.country !== country || !(r.impact === "High" || (impact === "Medium" && r.impact === "Medium"))) continue;
    const time = Math.floor(Date.parse(r.date) / 1000);
    if (!Number.isFinite(time)) continue;
    const e = by.get(time) || { time, titles: [], names: [], impact: "Medium" };
    e.titles.push(String(r.title || ""));
    const s = shortTitle(r.title);
    if (s && !e.names.includes(s)) e.names.push(s);
    if (r.impact === "High") e.impact = "High";
    by.set(time, e);
  }
  return [...by.values()]
    .sort((a, b) => a.time - b.time)
    .map(({ names, ...e }) => {
      const n = [...names].sort((a, b) => rank(a) - rank(b));
      return { ...e, label: n.length > 1 ? `${n[0]} +${n.length - 1}` : n[0] || "News" };
    });
}

// "4:32", "12 min", for the time left until a release (seconds).
export function countdown(left) {
  const s = Math.max(0, Math.ceil(left));
  return s < 600 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : `${Math.round(s / 60)} min`;
}

// The settings (Settings > News on the charts), with what they are until you change them.
export const newsSettings = (s = {}) => ({
  lines: s.newsLines !== false,
  impact: s.newsImpact === "Medium" ? "Medium" : "High",
  warn: [0, 5, 10, 15].includes(Number(s.newsWarn)) && s.newsWarn !== undefined ? Number(s.newsWarn) : 5,
  phone: s.newsPhone === true,
});

// The event to warn about at `now` (UTC seconds): one that starts within `warn` minutes and hasn't
// been warned about (told: a Set of event times). Not once it's under a minute away unless it was
// first seen then: a page opened 30 seconds before CPI still says so.
export function dueWarning(events, now, warn, told) {
  if (!warn) return null;
  return events.find((e) => e.time > now && e.time - now <= warn * 60 && !told.has(e.time)) || null;
}
