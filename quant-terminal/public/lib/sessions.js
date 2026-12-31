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
// (Which holidays end its last candle early: hoursOf, and barEnd's `market`.)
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
// `market` (hoursOf a symbol): that market's holidays count too, so the last candle of an early
// close ends when trading does (1pm New York on Martin Luther King Day for NQ).
export function barEnd(time, seconds, anchor, market = null) {
  const end = time + seconds;
  if (!anchor || anchor.close == null || seconds >= 86400) return end;
  const s = sessionStart(time, anchor);
  let close = s + ((((anchor.close - anchor.start) % 86400) + 86400) % 86400 || 86400);
  const early = market && close > time ? earlyClose(market, close) : null;
  if (early != null && early > time) close = early;
  return close > time ? Math.min(end, close) : end;
}

// ---------- market hours and status ----------
// All New York time. A trading day is named by the date it ends on, and holidays shut whole days:
//   CME futures: 6pm the evening before to 5pm, Monday to Friday (Sunday evening to Friday
//     afternoon). Some holidays stop them early, others shut them (cmeClose below).
//   CME's Bitcoin, Ether and other crypto futures: day and night since 29 May 2026, but for two
//     minutes at 5pm and from 3 to 5am on Saturday. No holidays.
//   US stocks: 9:30am to 4pm; with the early, late and overnight sessions, 9pm the evening before to
//     8pm (NYSE Arca and Nasdaq, since 6 December 2026). NYSE's holidays and 1pm closes (usDay).
//   Forex: 5pm the evening before to 5pm; shut on Christmas and New Year's Day.
//   Gold and silver against the dollar: the metals futures' hours.
//   Crypto: always.
//
// Three things can say when a market is open, the later ones over the earlier:
//   1. the rules here, for any year;
//   2. NYSE's own published calendar, read once a day (lib/markethours.js);
//   3. the trades themselves: a market that trades is open whatever a calendar says, and one where
//      trading stopped is shut, for a day of mourning, an outage or hours CME changed late.
// 2 and 3 come from the server through setHours().
const DAY = 86400;
const MIN5PM = 17 * 60, MIN6PM = 18 * 60;
let known = { us: null, live: {} };
const closes = new Map(); // dayClose's answers, each worked out once
//   us    { years, closed, early }: NYSE's calendar for those years, dates as "2027-11-26"
//   live  { "cme:index": { open, since, to } }: what the trades there say, from `since` until the
//         calendar changes next anyway (seconds)
export function setHours(h) {
  known = { us: h?.us?.years?.length ? h.us : null, live: h?.live || {} };
  closes.clear();
}

// Which hours a symbol keeps: "cme:index", "cme:metals", "cme:fx", "cme:rates", "cme:crypto", "us",
// "fx", or null for a market that never shuts.
export function hoursOf(symbol) {
  const s = String(symbol || "").toUpperCase();
  if (sessionOf(symbol) === "cme" || s.includes("CME:")) return `cme:${cmeGroup(symbol)}`;
  if (/^(BINANCE|COINBASE|KRAKEN|BYBIT|CRYPTO):/.test(s) || /^(BTC|ETH|SOL)/.test(s)) return null;
  if (/^(FX|OANDA):X(AU|AG|PT|PD)/.test(s)) return "cme:metals";
  if (/^(FX|OANDA):/.test(s)) return "fx";
  if (/^US:/.test(s) || (!s.includes(":") && /^[A-Z]{1,5}$/.test(s))) return "us";
  return null;
}

// A date as days since 1970, and back.
const dateOf = (day) => {
  const d = new Date(day * DAY * 1000);
  return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()];
};
const weekdayOf = (day) => (((day + 4) % 7) + 7) % 7; // 1970-01-01 was a Thursday
const isWeekday = (day) => weekdayOf(day) >= 1 && weekdayOf(day) <= 5;

// Minutes after midnight New York when a market's trading day ends, or null when it's shut all day.
function dayClose(market, day, extended = true) {
  const k = `${market}|${day}|${extended ? 1 : 0}`;
  let mins = closes.get(k);
  if (mins === undefined) {
    if (closes.size > 5000) closes.clear();
    closes.set(k, (mins = workOutClose(market, day, extended)));
  }
  return mins;
}
function workOutClose(market, day, extended) {
  if (!isWeekday(day)) return null;
  const [y, m, d] = dateOf(day);
  if (market === "us") {
    const u = usDay(y, m, d);
    return u.closed ? null : extended ? (u.early ? MIN5PM : 20 * 60) : u.early ? 13 * 60 : 16 * 60;
  }
  if (market === "fx") return (m === 12 && d === 25) || (m === 1 && d === 1) ? null : MIN5PM;
  return cmeClose(y, m, d, market.slice(4));
}

// Open by the calendar at New York day `day` and minute `mins`.
function openByCalendar(market, day, mins, extended) {
  if (market === "cme:crypto") {
    const w = weekdayOf(day);
    return !(w === 6 && mins >= 180 && mins < 300) && !(w >= 1 && w <= 5 && mins >= MIN5PM && mins < MIN5PM + 2);
  }
  if (market === "us" && !extended) {
    const close = dayClose("us", day, false);
    return close != null && mins >= 9 * 60 + 30 && mins < close;
  }
  const from = market === "us" ? 21 * 60 : market === "fx" ? MIN5PM : MIN6PM; // when the next trading day starts
  if (mins >= from) return dayClose(market, day + 1) != null;
  const close = dayClose(market, day);
  return close != null && mins < close;
}

const secondsOf = (at) => {
  const t = at instanceof Date ? at.getTime() : typeof at === "string" ? Date.parse(at) : Number(at);
  return t > 1e11 ? Math.floor(t / 1000) : Math.floor(t);
};
// extended: false counts only US stocks' 9:30am to 4pm session. calendar: true leaves out what the
// trades say right now.
export function isMarketOpen(symbol, at = Date.now(), { extended = true, calendar = false } = {}) {
  const market = hoursOf(symbol);
  if (!market) return true;
  const t = secondsOf(at);
  const seen = calendar ? null : known.live[market];
  if (seen && t >= seen.since && t < seen.to) return seen.open;
  const ny = t + nyOffsetSeconds(t);
  const day = Math.floor(ny / DAY);
  return openByCalendar(market, day, Math.floor((ny - day * DAY) / 60), extended);
}

// When trading stopped although the calendar has the market open (seconds), or null.
export function stoppedSince(symbol, at = Date.now()) {
  const seen = known.live[hoursOf(symbol)];
  const t = secondsOf(at);
  return seen && !seen.open && t >= seen.since && t < seen.to ? seen.since : null;
}

// The early end of the trading day that would normally end at `close`, or null on an ordinary day.
function earlyClose(market, close) {
  const ny = close + nyOffsetSeconds(close);
  const day = Math.floor((ny - 1) / DAY);
  const mins = dayClose(market, day, false);
  if (mins == null) return null;
  const at = day * DAY + mins * 60 - nyOffsetSeconds(close);
  return at < close ? at : null;
}

// How old a symbol's newest price is (seconds), when that's more than it should be: the market has
// been open all that time, and even Yahoo's delayed futures are only about 10 minutes late. 0 otherwise
// (also for markets without hours here). `last`: the time of that price. US stocks count in the
// regular session only: the free prices stop at its close.
export const OLD_PRICE = 1200;
export function oldBy(symbol, last, at = Date.now()) {
  const t = secondsOf(at);
  if (!(last > 0) || t - last < OLD_PRICE || !hoursOf(symbol)) return 0;
  for (let back = 0; back <= OLD_PRICE; back += 300) if (!isMarketOpen(symbol, (t - back) * 1000, { extended: false })) return 0;
  return t - last;
}

// When a closed market opens again (ms), or null while it's open (or more than 8 days away).
// Markets open on the quarter hour, so it steps 15 minutes at a time. While trading is stopped
// against the calendar, it's the next time a trading day starts.
export function nextOpen(symbol, at = Date.now()) {
  if (isMarketOpen(symbol, at)) return null;
  const Q = 15 * 60000;
  let shut = !isMarketOpen(symbol, at, { calendar: true });
  for (let t = Math.ceil((at + 1) / Q) * Q, end = at + 8 * 86400e3; t <= end; t += Q) {
    const open = isMarketOpen(symbol, t, { calendar: true });
    if (open && shut) return t;
    shut ||= !open;
  }
  return null;
}

export function marketStatus(symbol, at = Date.now()) {
  const open = isMarketOpen(symbol, at);
  return { open, label: open ? "Market open" : "Market closed" };
}

// ---------- CME holidays ----------
// Which hours a CME market keeps on a holiday: stock indexes stop first, metals and energy later,
// currencies run on, crypto never stops.
const METALS_ENERGY = /^(M?GC|SI|SIL|M?HG|PL|PA|QO|QI|M?CL|QM|M?NG|QG|RB|HO|BZ)$/;
const CURRENCIES = /^(6[A-Z]|M6[A-Z]|E7|J7|MCD|MJY|MSF)$/;
const RATES = /^(Z[BNFTQ]|UB|TN|SR[13]|2YY|5YY|10Y|30Y)$/;
const CRYPTO = /^(BTC|MBT|BFF|QBTC|ETH|MET|QETH|SOL|MSL|XRP|MXP)$/;
export function cmeGroup(symbol) {
  const t = String(symbol || "").toUpperCase().split(":").pop();
  const root = /^([A-Z0-9]+?)(?:[12]!|[FGHJKMNQUVXZ]20\d{2})$/.exec(t)?.[1] || t;
  return METALS_ENERGY.test(root) ? "metals" : CURRENCIES.test(root) ? "fx" : RATES.test(root) ? "rates" : CRYPTO.test(root) ? "crypto" : "index";
}

// When a CME trading day ends (minutes after midnight New York), or null when it's shut all day,
// from 5 PM the evening before.
//
// Read on CME's own calendar (cmegroup.com/trading-hours) on 23 Dec 2026: Christmas 2026, New
// Year's 2027 (nothing on the evening of 31 December), Martin Luther King Day 2027 with its later stop
// for metals and energy, Good Friday 2027 shut from Thursday 5 PM, Christmas 2027 kept on Friday the
// 24th, and 31 December 2027 open. The other days follow a published copy of CME's 2027 calendar
// that agrees with CME on all of those (looked at again on 31 Dec 2026, with two more). CME settles
// each holiday's hours about two weeks before it; when they differ from these, the trades show it.
export function cmeClose(year, month, date, group = "index") {
  if (group === "crypto") return MIN5PM;
  const day = new Date(Date.UTC(year, month - 1, date));
  if (cmeClosedDay(day)) return null;
  const weekday = day.getUTCDay();
  const at = (index, metals, fx = metals, rates = index) => ({ index, metals, fx, rates })[group];
  // Days that stop early and open again at 6 PM
  if (cmeEarlyStop(day)) return weekday === 5 ? 13 * 60 : at(13 * 60, 14 * 60 + 30, MIN5PM);
  // The days beside a holiday that end early
  if (month === 12 && date === 24 && weekday >= 1 && weekday <= 4) return at(13 * 60 + 15, 13 * 60 + 45);
  if (month === 11 && isNthWeekday(year, 11, 4, 4, date - 1)) return at(13 * 60 + 15, 14 * 60 + 45); // (metals: some say 1:45; the later one keeps alerts going)
  if (month === 7 && date === 3 && weekday >= 1 && weekday <= 4) return at(13 * 60 + 15, MIN5PM);
  return MIN5PM;
}

// ---------- US stock holidays ----------
// NYSE's and Nasdaq's days, checked against NYSE's own calendar for 2027, 2028 and 2029 on 31 Dec
// 2026: { closed: true }, { early: true } (the 1pm closes, when the late session ends at 5pm), or
// {}. NYSE's calendar as last read takes over for the years it covers, with any day added since.
export function usDay(y, m, d) {
  const day = new Date(Date.UTC(y, m - 1, d));
  if (known.us?.years.includes(y)) {
    const iso = day.toISOString().slice(0, 10);
    return known.us.closed.includes(iso) ? { closed: true } : known.us.early.includes(iso) ? { early: true } : {};
  }
  return usDayByRule(y, m, d);
}
export function usDayByRule(y, m, d) {
  const day = new Date(Date.UTC(y, m - 1, d));
  if (cmeClosedDay(day) || cmeEarlyStop(day)) return { closed: true };
  const w = day.getUTCDay();
  const early = (m === 7 && d === 3 && w >= 1 && w <= 4) || (m === 12 && d === 24 && w >= 1 && w <= 4) || (m === 11 && isNthWeekday(y, 11, 4, 4, d - 1));
  return early ? { early: true } : {};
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
