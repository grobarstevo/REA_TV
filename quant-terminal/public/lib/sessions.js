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

// A bar's time on the chart's time axis: its UTC time read on the zone's clock for that bar's own
// date ("" is this computer's zone), so bars from before a clock change show the hour they had
// then, as on TradingView. Using today's offset for every bar put October's 6pm bars at 5pm.
// When the clocks go back an hour repeats; the two hours around the change share one hour on the
// axis, so the chart's times always increase. Only 24-hour markets (crypto) trade then: CME,
// forex and stocks are shut on that Sunday night.
const offsetAt = (zone, t) => (zone === "UTC" ? 0 : zone ? offsetIn(zone, t) : -new Date(t * 1000).getTimezoneOffset() * 60);
export function wallTime(t, zone) {
  if (zone === "UTC") return t;
  const early = offsetAt(zone, t - 7200),
    late = offsetAt(zone, t + 7200);
  if (early > late) {
    // the moment the clocks went back, to the second
    let lo = t - 7200,
      hi = t + 7200;
    while (hi - lo > 1) {
      const m = Math.floor((lo + hi) / 2);
      if (offsetAt(zone, m) === early) lo = m;
      else hi = m;
    }
    const h = early - late;
    if (t >= hi - h && t < hi + h) return hi - h + early + (t - (hi - h)) / 2;
  }
  return t + offsetAt(zone, t);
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

// ---------- where bars start ----------
// Bars smaller than a day start from the market's session open, as on TradingView, rather than from
// midnight UTC. `start` and `close` are New York (or `zone`) clock times in seconds after midnight.
//   CME futures (NQ, ES, GC, CL, ZB...): 6pm to 5pm New York (5pm to 4pm Chicago). 4-hour candles
//     open at 6pm, 10pm, 2am, 6am, 10am and 2pm New York; the 2pm one is 3 hours, to the 5pm close.
//   Forex and spot metals: from 5pm New York (5pm, 9pm, 1am, 5am, 9am, 1pm).
//   US stocks: the 9:30 to 4pm session (9:30 and 1:30, the second one 2.5 hours).
//   Crypto and the rest: midnight UTC (0, 4, 8, 12, 16, 20 UTC).
export const BAR_ANCHORS = {
  cme: { zone: "America/New_York", start: 18 * 3600, close: 17 * 3600 },
  fx: { zone: "America/New_York", start: 17 * 3600, close: 17 * 3600 },
  us: { zone: "America/New_York", start: 9.5 * 3600, close: 16 * 3600 },
};

// The anchor for a chart symbol ("CME:NQ1!", "FX:EURUSD", "US:TSLA"), or null for midnight UTC.
export function anchorOf(symbol) {
  const s = String(symbol || "");
  if (sessionOf(s) === "cme") return BAR_ANCHORS.cme;
  if (/^(FX|OANDA):/.test(s)) return BAR_ANCHORS.fx;
  if (/^US:/.test(s)) return BAR_ANCHORS.us;
  return null;
}

// UTC offset of a time zone at time t (seconds), worked out once per zone and hour.
const zoneFmt = new Map();
const zoneHour = new Map();
export function offsetIn(zone, t) {
  if (!zone || zone === "UTC") return 0;
  if (zone === "America/New_York") return nyOffsetSeconds(t);
  const hour = Math.floor(t / 3600);
  const key = `${zone}|${hour}`;
  let off = zoneHour.get(key);
  if (off !== undefined) return off;
  try {
    let fmt = zoneFmt.get(zone);
    if (!fmt) {
      fmt = new Intl.DateTimeFormat("en-US", {
        timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
      });
      zoneFmt.set(zone, fmt);
    }
    const p = Object.fromEntries(fmt.formatToParts(new Date(hour * 3600e3)).map((x) => [x.type, x.value]));
    off = (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) / 1000) - hour * 3600;
  } catch {
    off = 0;
  }
  if (zoneHour.size > 20000) zoneHour.clear();
  zoneHour.set(key, off);
  return off;
}

// The start of the session a time belongs to (UTC seconds).
export function sessionStart(t, anchor) {
  const off = offsetIn(anchor.zone, t);
  return Math.floor((t + off - anchor.start) / 86400) * 86400 + anchor.start - off;
}

// When a bar that opened at `time` closes: `seconds` later, or at the session's close if that comes
// first (CME's 2pm New York 4-hour candle closes at 5pm). Bars of a day or more aren't cut.
export function barEnd(time, seconds, anchor) {
  const end = time + seconds;
  if (!anchor || anchor.close == null || seconds >= 86400) return end;
  const s = sessionStart(time, anchor);
  const close = s + ((((anchor.close - anchor.start) % 86400) + 86400) % 86400 || 86400);
  return close > time ? Math.min(end, close) : end;
}
