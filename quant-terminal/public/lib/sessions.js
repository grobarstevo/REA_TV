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

// ---------- market hours and status ----------
// CME Group Futures (NQ, ES, YM, RTY, CL, GC, etc.):
//   Sunday 6:00 PM ET to Friday 5:00 PM ET.
//   Daily maintenance break: Mon-Thu 5:00 PM to 6:00 PM ET.
//   Weekend closure: Friday 5:00 PM ET to Sunday 6:00 PM ET.
// US Equities (Stocks, ETFs):
//   RTH: Monday - Friday 9:30 AM to 4:00 PM ET.
//   23/5 Extended Trading (updated Dec 6, 2026 NYSE Arca / Nasdaq overnight session):
//     Sunday 9:00 PM ET to Friday 8:00 PM ET.
//     Daily break: Mon-Thu 8:00 PM to 9:00 PM ET.
//     Weekend closure: Friday 8:00 PM ET to Sunday 9:00 PM ET.
// Forex & Spot Metals:
//   Sunday 5:00 PM ET to Friday 5:00 PM ET.
//   Weekend closure: Friday 5:00 PM ET to Sunday 5:00 PM ET.
// Crypto:
//   24/7/365, always open.

export function isMarketOpen(symbol, at = Date.now(), { extended = true } = {}) {
  const s = String(symbol || "").toUpperCase();
  if (/^(BINANCE|COINBASE|KRAKEN|BYBIT|CRYPTO):/.test(s) || /^(BTC|ETH|SOL)/.test(s)) return true;

  const d = typeof at === "number" ? (at > 1e11 ? new Date(at) : new Date(at * 1000)) : new Date(at);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      weekday: "short",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "numeric",
      minute: "numeric",
      hourCycle: "h23",
    }).formatToParts(d).map((p) => [p.type, p.value]),
  );
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday);
  const mins = Number(parts.hour) * 60 + Number(parts.minute);

  // CME Futures
  if (sessionOf(symbol) === "cme" || s.startsWith("CME:") || s.includes("CME:")) {
    if (day === 6) return false; // Saturday
    if (day === 5 && mins >= 17 * 60) return false; // Friday after 5:00 PM ET
    if (day === 0 && mins < 18 * 60) return false; // Sunday before 6:00 PM ET
    if (day >= 1 && day <= 4 && mins >= 17 * 60 && mins < 18 * 60) return false; // Mon-Thu 5:00-6:00 PM ET break
    if (isCmeHolidayHalt(Number(parts.year), Number(parts.month), Number(parts.day), mins, cmeGroup(symbol))) return false;
    return true;
  }

  // Forex & Metals
  if (/^(FX|OANDA):/.test(s)) {
    if (day === 6) return false; // Saturday
    if (day === 5 && mins >= 17 * 60) return false; // Friday after 5:00 PM ET
    if (day === 0 && mins < 17 * 60) return false; // Sunday before 5:00 PM ET
    return true;
  }

  // US Equities
  if (/^US:/.test(s) || (!s.includes(":") && /^[A-Z]{1,5}$/.test(s))) {
    if (extended) {
      // 23/5 overnight session (effective Dec 6, 2026 NYSE Arca / Nasdaq)
      if (day === 6) return false; // Saturday
      if (day === 5 && mins >= 20 * 60) return false; // Friday after 8:00 PM ET
      if (day === 0 && mins < 21 * 60) return false; // Sunday before 9:00 PM ET
      if (day >= 1 && day <= 4 && mins >= 20 * 60 && mins < 21 * 60) return false; // Mon-Thu 8:00-9:00 PM ET break
      return true;
    } else {
      if (day === 0 || day === 6) return false;
      return mins >= 9 * 60 + 30 && mins < 16 * 60;
    }
  }

  return true;
}

// When a closed market opens again (ms), or null while it's open (or more than 8 days away).
// Markets open on the quarter hour, so it steps 15 minutes at a time.
export function nextOpen(symbol, at = Date.now()) {
  if (isMarketOpen(symbol, at)) return null;
  const Q = 15 * 60000;
  for (let t = Math.ceil((at + 1) / Q) * Q, end = at + 8 * 86400e3; t <= end; t += Q) if (isMarketOpen(symbol, t)) return t;
  return null;
}

export function marketStatus(symbol, at = Date.now()) {
  const open = isMarketOpen(symbol, at);
  return { open, label: open ? "Market open" : "Market closed" };
}

// ---------- CME holidays ----------
// Which hours a CME market keeps on a holiday: stock indexes stop first, metals and energy later,
// currencies run on.
const METALS_ENERGY = /^(M?GC|SI|SIL|M?HG|PL|PA|QO|QI|M?CL|QM|M?NG|QG|RB|HO|BZ)$/;
const CURRENCIES = /^(6[A-Z]|M6[A-Z]|E7|J7|MCD|MJY|MSF)$/;
const RATES = /^(Z[BNFTQ]|UB|TN|SR[13]|2YY|5YY|10Y|30Y)$/;
export function cmeGroup(symbol) {
  const t = String(symbol || "").toUpperCase().split(":").pop();
  const root = /^([A-Z0-9]+?)(?:[12]!|[FGHJKMNQUVXZ]20\d{2})$/.exec(t)?.[1] || t;
  return METALS_ENERGY.test(root) ? "metals" : CURRENCIES.test(root) ? "fx" : RATES.test(root) ? "rates" : "index";
}

// Whether CME is shut for a holiday at a New York date and time (minutes after midnight).
//
// Read on CME's own calendar (cmegroup.com/trading-hours) on 23 Dec 2026: Christmas 2026, New
// Year's 2027 (nothing on the evening of 31 December), Martin Luther King Day 2027 with its later stop
// for metals and energy, Good Friday 2027 shut from Thursday 5 PM, Christmas 2027 kept on Friday the
// 24th, and 31 December 2027 open. The other days follow a published copy of CME's 2027 calendar
// that agrees with CME on all of those. CME settles each holiday's hours about two weeks before it.
export function isCmeHolidayHalt(year, month, date, mins, group = "index") {
  const day = new Date(Date.UTC(year, month - 1, date));
  const next = new Date(day.getTime() + 86400e3);
  const SIX = 18 * 60;
  // Shut for the whole trading day, which starts at 6 PM the evening before.
  if (cmeClosedDay(day) && mins < SIX) return true;
  if (cmeClosedDay(next) && mins >= 17 * 60) return true;
  if (mins >= SIX) return false; // the evening belongs to the next trading day
  const weekday = day.getUTCDay();
  const at = (index, metals, fx = metals, rates = index) => mins >= { index, metals, fx, rates }[group];
  // Days that stop early and open again at 6 PM
  if (cmeEarlyStop(day)) return weekday === 5 ? mins >= 13 * 60 : at(13 * 60, 14 * 60 + 30, 17 * 60);
  // The days beside a holiday that end early
  if (month === 12 && date === 24 && weekday >= 1 && weekday <= 4) return at(13 * 60 + 15, 13 * 60 + 45);
  if (month === 11 && isNthWeekday(year, 11, 4, 4, date - 1)) return at(13 * 60 + 15, 14 * 60 + 45); // (metals: some say 1:45; the later one keeps alerts going)
  if (month === 7 && date === 3 && weekday >= 1 && weekday <= 4) return at(13 * 60 + 15, 17 * 60);
  return false;
}
// The day a holiday on this date is kept: Saturday's on the Friday before, Sunday's on the Monday after.
const keptOn = (day, month, date) => {
  const w = new Date(Date.UTC(day.getUTCFullYear(), month - 1, date)).getUTCDay();
  return day.getUTCMonth() === month - 1 && day.getUTCDate() === date + (w === 6 ? -1 : w === 0 ? 1 : 0);
};
// No trading at all: New Year's Day (on a Saturday it isn't made up), Good Friday, Christmas.
function cmeClosedDay(day) {
  const [y, m, d] = [day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate()];
  return keptOn(day, 1, 1) || isGoodFriday(y, m, d) || keptOn(day, 12, 25);
}
// Martin Luther King, Presidents', Memorial, Juneteenth, Independence, Labor and Thanksgiving Day.
function cmeEarlyStop(day) {
  const [y, m, d] = [day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate()];
  return (
    (m === 1 && isNthWeekday(y, 1, 1, 3, d)) || (m === 2 && isNthWeekday(y, 2, 1, 3, d)) || (m === 5 && isLastWeekday(y, 5, 1, d)) ||
    keptOn(day, 6, 19) || keptOn(day, 7, 4) || (m === 9 && isNthWeekday(y, 9, 1, 1, d)) || (m === 11 && isNthWeekday(y, 11, 4, 4, d))
  );
}

function isNthWeekday(year, month, weekday, n, date) {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const targetDate = 1 + ((weekday - first + 7) % 7) + (n - 1) * 7;
  return date === targetDate;
}

function isLastWeekday(year, month, weekday, date) {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = new Date(Date.UTC(year, month - 1, lastDay)).getUTCDay();
  const targetDate = lastDay - ((day - weekday + 7) % 7);
  return date === targetDate;
}

function isGoodFriday(year, month, date) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const easterMonth = Math.floor((h + l - 7 * m + 114) / 31);
  const easterDay = ((h + l - 7 * m + 114) % 31) + 1;
  const easterDate = new Date(Date.UTC(year, easterMonth - 1, easterDay));
  const goodFriday = new Date(easterDate.getTime() - 2 * 86400e3);
  return month === goodFriday.getUTCMonth() + 1 && date === goodFriday.getUTCDate();
}
