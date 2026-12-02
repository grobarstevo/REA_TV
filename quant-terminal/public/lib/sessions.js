// Trading sessions: where a trading "day" starts, for VWAP, TWAP, pivots, previous-day levels and
// session volume profiles.
//
// Most markets here use the UTC day. CME Group futures (NQ1!, ES1!, CL1!...) trade from 6pm New
// York to 5pm the next afternoon, and that session counts as the next day, like on TradingView and
// NinjaTrader. So on a CME chart those indicators start a new day at 6pm New York, all year round.

// New York's offset from UTC in seconds at time t: -4h from the second Sunday in March (2am local)
// to the first Sunday in November (2am local), otherwise -5h. Worked out once per UTC day.
const nyMemo = new Map();
const nthSunday = (y, month, n) => {
  const first = new Date(Date.UTC(y, month, 1)).getUTCDay();
  return 1 + ((7 - first) % 7) + 7 * (n - 1);
};
export function nyOffsetSeconds(t) {
  const day = Math.floor(t / 86400);
  let o = nyMemo.get(day);
  if (o === undefined) {
    const y = new Date(day * 86400e3).getUTCFullYear();
    const start = Date.UTC(y, 2, nthSunday(y, 2, 2), 7) / 1000; // 2am EST = 7am UTC
    const end = Date.UTC(y, 10, nthSunday(y, 10, 1), 6) / 1000; // 2am EDT = 6am UTC
    o = { start, end };
    if (nyMemo.size > 4000) nyMemo.clear();
    nyMemo.set(day, o);
  }
  return t >= o.start && t < o.end ? -4 * 3600 : -5 * 3600;
}

// A time zone's offset from UTC in seconds right now: "" is this computer's own time zone.
// The chart's time axis uses it, so a trader anywhere can read NQ in New York or Chicago time.
const zoneMemo = new Map();
export function zoneOffsetSeconds(zone, at = Date.now()) {
  if (zone === "UTC") return 0;
  if (!zone) return -new Date(at).getTimezoneOffset() * 60;
  const key = `${zone}|${Math.floor(at / 60000)}`;
  if (zoneMemo.has(key)) return zoneMemo.get(key);
  let off = 0;
  try {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", {
        timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit",
      }).formatToParts(new Date(at)).map((x) => [x.type, x.value]),
    );
    const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
    off = Math.round((asUtc - Math.floor(at / 1000) * 1000) / 60000) * 60;
  } catch {
    off = -new Date(at).getTimezoneOffset() * 60;
  }
  if (zoneMemo.size > 50) zoneMemo.clear();
  zoneMemo.set(key, off);
  return off;
}

// The time zones offered for the chart's time axis.
export const CHART_ZONES = [
  ["", "My local time"],
  ["America/New_York", "New York (Eastern)"],
  ["America/Chicago", "Chicago (CME, Central)"],
  ["Europe/London", "London"],
  ["UTC", "UTC"],
];

// Each session as a clock: it moves a time so that the session's start lands on midnight UTC.
export const SESSIONS = {
  // 6pm New York + 6 hours = midnight, so the evening session takes the next day's date.
  cme: (t) => t + nyOffsetSeconds(t) + 6 * 3600,
};

// The session a symbol trades on, or null for the plain UTC day.
export function sessionOf(symbol) {
  return /(^|[\s:])CME:/.test(String(symbol || "")) ? "cme" : null;
}
