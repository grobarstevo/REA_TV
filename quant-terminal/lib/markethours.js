// Market hours that follow the real markets. The rules for holidays and early closes are in
// public/lib/sessions.js; this adds what a rule can't know, and passes it to the page (/api/hours):
//
// 1. NYSE's own calendar, read from its website once a day: a day added or changed there counts here
//    by the next morning at the latest. (CME's website doesn't let programs read it.)
// 2. The trades. A market that trades while the calendar has it shut is open, and one where trading
//    stopped while the calendar has it open is shut: a day of mourning, a halt, an outage, hours CME
//    changed late. For futures that takes two sources that ended at the same moment, NinjaTrader and
//    Yahoo, so neither your own data connection dropping nor Yahoo's prices standing still reads as a
//    closed market. (Prices that are only old say so on the chart: oldBy in public/lib/sessions.js.)
//
// Only markets somebody looks at (a chart, an alert) are checked, and only when their candles don't
// already show that they trade as they should.
import * as store from "./store.js";
import * as feeds from "./feeds.js";
import { hoursOf, isMarketOpen, setHours, usDayByRule } from "../public/lib/sessions.js";

const FILE = "hours";
const NYSE = "https://www.nyse.com/markets/hours-calendars";
const TICK_MS = Number(process.env.QT_HOURS_MS) || 60000;
const DAY = 86400;
// who speaks for each group of markets: NinjaTrader's name and Yahoo's. Yahoo's futures come about 10
// minutes late, and on 31 December 2026 all of CME's stood still there for up to an hour at a time
// while they traded on, so Yahoo alone never says that a market stopped.
export const VOICES = {
  "cme:index": { symbol: "CME:NQ1!", root: "NQ", yahoo: "NQ=F" },
  "cme:metals": { symbol: "CME:GC1!", root: "GC", yahoo: "GC=F" },
  "cme:rates": { symbol: "CME:ZN1!", root: "ZN", yahoo: "ZN=F" },
  "cme:fx": { symbol: "CME:6E1!", root: "6E", yahoo: "6E=F" },
  "cme:crypto": { symbol: "CME:BTC1!", root: "BTC", yahoo: "BTC=F" },
  us: { symbol: "US:SPY", yahoo: "SPY", live: true },
  fx: { symbol: "FX:EURUSD", yahoo: "EURUSD=X", live: true },
};
const QUIET = 600; // no trade for this long in these markets isn't a pause
const SAME = 120; // two sources that ended this close to each other ended at the same moment
const LONG = 4500; // how long both must stand still when no other CME market shows that Yahoo's prices move

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DATE = new RegExp(`(${WEEKDAYS.join("|")}),? (${MONTHS.join("|")}) (\\d{1,2})(?!\\d)(?:,? (20\\d\\d))?`, "g");
const plain = (html) =>
  html
    .replace(/<(script|style)[\s\S]*?<\/\1>/g, " ")
    .replace(/<sup[\s\S]*?<\/sup>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const iso = (y, m, d) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);

// NYSE's holiday table and its notes on 1 PM closes: { years, closed, early } (dates as 2027-11-26),
// or null when it doesn't read like the calendar it should be: then the rules stay.
export function parseNyse(html) {
  const table = (String(html).match(/<table[\s\S]*?<\/table>/g) || []).find((t) => /Holiday/.test(t) && /Good Friday/.test(t));
  if (!table) return null;
  const rows = (table.match(/<tr[\s\S]*?<\/tr>/g) || []).map((r) => (r.match(/<t[hd][\s\S]*?<\/t[hd]>/g) || []).map(plain));
  const years = rows[0]?.slice(1).map(Number) || [];
  if (!years.length || !years.every((y) => y > 2020 && y < 2100)) return null;
  const closed = new Set(),
    early = new Set();
  const add = (set, weekday, month, date, year) => {
    const at = new Date(Date.UTC(year, MONTHS.indexOf(month), Number(date)));
    if (WEEKDAYS[at.getUTCDay()] !== weekday || at.getUTCDay() % 6 === 0) return false;
    set.add(iso(year, MONTHS.indexOf(month), Number(date)));
    return true;
  };
  for (const r of rows.slice(1))
    for (let i = 1; i < r.length && i <= years.length; i++)
      for (const m of r[i].matchAll(DATE)) if (!add(closed, m[1], m[2], m[3], m[4] ? Number(m[4]) : years[i - 1])) return null;
  // "Each market will close early at 1:00 p.m. (...) on Friday, November 26, 2027, November 24, 2028, and ..."
  for (const [, said] of plain(String(html)).matchAll(/close early at 1:00 p\.m\.(?: \([^)]*\))? on (.{10,300}?)(?:\.|, respectively)/g))
    for (const m of said.matchAll(new RegExp(`(${MONTHS.join("|")}) (\\d{1,2}), (20\\d\\d)`, "g"))) early.add(iso(Number(m[3]), MONTHS.indexOf(m[1]), Number(m[2])));
  // Nearly the days the rules give, or it isn't the calendar (or it was read wrong). A few may differ:
  // that's what it is read for.
  let odd = 0;
  for (const y of years)
    for (let t = Date.UTC(y, 0, 1); t < Date.UTC(y + 1, 0, 1); t += DAY * 1000) {
      const d = new Date(t),
        rule = usDayByRule(y, d.getUTCMonth() + 1, d.getUTCDate()),
        key = d.toISOString().slice(0, 10);
      if (Boolean(rule.closed) !== closed.has(key)) odd++;
      if (Boolean(rule.early) !== (early.has(key) && !closed.has(key))) odd++;
    }
  if (odd > 4) return null;
  return { years, closed: [...closed].sort(), early: [...early].filter((d) => !closed.has(d)).sort() };
}

// What the trades say about a market, against its calendar. Pure, so it can be tested:
//   calendar(t)  open by the calendar at time t (seconds)
//   nt, yahoo    the time of the last trade there (seconds), or null when it can't be had
//   others       Yahoo's last trades of other CME markets, which show whether its prices move at all
//   live         Yahoo's prices of this market aren't delayed
//   was          this function's last answer; first: the first trade seen while it should be shut
// gives { live: { open, since, to } | null, first }. `to`: when the calendar changes next anyway.
export function judge({ now, calendar, nt = null, yahoo = null, others = [], live = false, was = null, first = null }) {
  const Q = 900;
  const change = (dir) => {
    // the calendar's last (or next) change, within 5 days: markets open and shut on the quarter hour
    const open = calendar(now);
    for (let t = dir < 0 ? Math.floor(now / Q) * Q : Math.floor(now / Q) * Q + Q, n = 0; n < 480; n++, t += dir * Q) if (calendar(dir < 0 ? t - 1 : t) !== open) return t;
    return dir < 0 ? now - 5 * DAY : now + 5 * DAY;
  };
  const from = change(-1);
  if (!calendar(now)) {
    // Trades well after the close, coming in now, and seen to move on: it's open.
    const t = nt ?? (live ? yahoo : null);
    if (t == null || t < from + 600 || t > now + 120) return { live: null, first: null };
    if (was?.open && now - t < 900) return { live: { ...was, to: change(1) }, first };
    if (now - t > 300) return { live: null, first: null };
    if (first && t > first) return { live: { open: true, since: first, to: change(1) }, first };
    return { live: null, first: first ?? t };
  }
  const none = { live: null, first: null };
  const shut = was && !was.open ? was : null;
  // Once stopped, it is until either of them has a new trade (NinjaTrader may be closed by then).
  if (shut && (nt != null || yahoo != null) && (nt ?? 0) <= shut.since && (yahoo ?? 0) <= shut.since + SAME) return { live: { ...shut, to: change(1) }, first: null };
  if (nt == null || yahoo == null) return none;
  // since the last trade, or since it opened
  const last = Math.max(nt, from);
  if (now - last < QUIET || Math.abs(yahoo - nt) > SAME) return none;
  // Yahoo has later trades of another CME market, and none of this one: its prices do move, so this one
  // stopped. With all of CME standing still there, the same is only said after a long time, and not
  // about a market that hasn't traded since it opened (both had Friday's last trade anyway).
  const moves = others.some((t) => t != null && t >= Math.max(yahoo, from) + QUIET);
  if (!moves && !(nt >= from && now - last >= LONG)) return none;
  return { live: { open: false, since: Math.max(nt, yahoo) + 1, to: change(1) }, first: null };
}

// Yahoo's last trade of a symbol (seconds). A small answer, asked for only when something looks off.
async function yahooTrade(symbol) {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=1d`, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`Yahoo answered ${r.status}`);
  return Number((await r.json()).chart.result[0].meta.regularMarketTime) || null;
}
async function ntTrade(root) {
  if (!feeds.hasNinjaTrader()) return null;
  const q = await feeds.ninjaTraderQuote(root);
  if (q.demo) return null; // the practice bridge's made-up prices never stop
  const t = Number(q.time);
  return t > 1e12 ? Math.floor(t / 1000) : t > 0 ? t : null;
}
async function readNyse() {
  const r = await fetch(NYSE, { headers: { "User-Agent": "Mozilla/5.0", Accept: "text/html" }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`NYSE answered ${r.status}`);
  return r.text();
}

export function hoursKeeper({ now = Date.now, nyse = readNyse, nt = ntTrade, yahoo = yahooTrade, load = () => store.read(FILE, {}), save = (x) => store.write(FILE, x), slow = () => false, set = setHours } = {}) {
  let kept = { us: null, at: 0, ...(load() || {}) };
  let triedAt = 0;
  const live = {};
  const firsts = {};
  const used = new Map(); // market -> { at: looked at last, trades: its newest candle seen }
  const asked = new Map(); // market -> when its trades were last asked for
  const second = new Map(); // market -> { at, time }: Yahoo's last answer
  let stamp = "";
  const hours = () => ({ us: kept.us, live: { ...live } });
  const publish = () => {
    const h = hours();
    set(h);
    stamp = JSON.stringify([kept.us?.closed, kept.us?.early, Object.entries(live).map(([k, v]) => [k, v.open, v.since, v.to])]);
    // short, for /api/bridge: any change gives another
    let n = 5381;
    for (let i = 0; i < stamp.length; i++) n = ((n * 33) ^ stamp.charCodeAt(i)) >>> 0;
    stamp = n.toString(36);
  };
  publish();

  // A chart or an alert looked at a symbol; `time`: when its newest candle started (seconds).
  function saw(symbol, time = 0) {
    const market = hoursOf(symbol);
    if (!VOICES[market]) return;
    const u = used.get(market) || { trades: 0 };
    u.at = now();
    if (time > u.trades && time < now() / 1000 + 60) u.trades = time;
    used.set(market, u);
  }
  // Yahoo's last trade there, asked for every 5 minutes at most.
  async function yahooLast(market) {
    const had = second.get(market);
    if (had && now() - had.at < 5 * 60000) return had.time;
    const time = await yahoo(VOICES[market].yahoo).catch(() => null);
    second.set(market, { at: now(), time });
    return time;
  }

  async function readCalendar() {
    // once a day; every hour while it can't be read
    if (now() - kept.at < 22 * 3600e3 || now() - triedAt < 3600e3) return;
    triedAt = now();
    const us = parseNyse(await nyse());
    if (!us) throw new Error("NYSE's calendar page reads differently, so the built-in holidays are used");
    const changed = JSON.stringify(us) !== JSON.stringify(kept.us);
    kept = { us, at: now() };
    save(kept);
    if (changed) publish();
  }

  async function look(market) {
    const v = VOICES[market];
    const t = Math.floor(now() / 1000);
    const calendar = (at) => isMarketOpen(v.symbol, at * 1000, { calendar: true, extended: market !== "us" });
    // NYSE's early, late and overnight sessions have nobody to say whether they trade
    if (market === "us" && !calendar(t) && isMarketOpen(v.symbol, t * 1000, { calendar: true })) return live[market] && t < live[market].to ? live[market] : null;
    const u = used.get(market);
    // its candles already show it trading, as the calendar says
    if (!live[market] && calendar(t) && t - u.trades < QUIET) return null;
    const a = v.root ? await nt(v.root).catch(() => null) : null;
    if (calendar(t) && a != null && t - a < QUIET) return null;
    const shut = live[market] && !live[market].open;
    if (calendar(t) && a == null && !shut) return null; // Yahoo alone can't say that it stopped
    // the second source only when the first has gone quiet
    const b = calendar(t) || v.live ? await yahooLast(market) : null;
    // and other markets there only when both ended at the same moment
    const others = calendar(t) && !shut && a != null && b != null && Math.abs(a - b) <= SAME ? await Promise.all(Object.keys(VOICES).filter((m) => VOICES[m].root && m !== market).map(yahooLast)) : [];
    const r = judge({ now: t, calendar, nt: a, yahoo: b, others, live: v.live, was: live[market], first: firsts[market] ?? null });
    firsts[market] = r.first;
    return r.live;
  }

  async function tick() {
    await readCalendar().catch((e) => console.error(`Market hours: ${e.message}`));
    let changed = false;
    for (const [market, u] of used) {
      const t = now();
      if (t - u.at > 15 * 60000) {
        used.delete(market);
        if (live[market]) changed = (delete live[market], true);
        continue;
      }
      const v = VOICES[market];
      // (the cloud copy asks over the internet, so less often)
      const every = v.root && !slow() ? 0 : 5 * 60000;
      if (t - (asked.get(market) || 0) < every) continue;
      asked.set(market, t);
      const was = live[market];
      const is = await look(market);
      if (JSON.stringify(was && [was.open, was.to]) === JSON.stringify(is && [is.open, is.to]) && Boolean(was) === Boolean(is)) continue;
      if (is) live[market] = is;
      else delete live[market];
      changed = true;
    }
    if (changed) publish();
  }
  return { saw, tick, hours, stamp: () => stamp };
}

// ---------- the one this copy uses ----------
let keeper = null;
export const saw = (symbol, time) => keeper?.saw(symbol, time);
export const hoursNow = () => keeper?.hours() || { us: null, live: {} };
export const hoursStamp = () => keeper?.stamp() || "";
export function startHours(options) {
  keeper = hoursKeeper(options);
  if (process.env.QT_OFFLINE === "1") return keeper;
  (function again() {
    keeper.tick().catch((e) => console.error(`Market hours: ${e.message}`)).then(() => setTimeout(again, TICK_MS).unref());
  })();
  return keeper;
}
