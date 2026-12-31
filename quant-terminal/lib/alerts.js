// Alerts run on the server, so they keep firing while the browser tab is closed (as long as the
// app is running). An alert is a condition in the same format the strategy tester uses:
//
// { symbol: 'BINANCE:BTCUSDT', tf: '1h', left: 'close', op: 'crossesAbove', right: 100000,
//   indicators: {}, trigger: 'once' | 'oncePerBar' | 'oncePerBarClose' | 'oncePerMinute',
//   webhook: 'https://...', message: '{{ticker}} broke 100k at {{close}}' }
//
// They behave like TradingView's alerts:
// - They never expire. An "Only once" alert stops after it fires; the others run until you stop them.
// - "Only once", "Once per bar" and "Once per minute" act on every price, not just the price at each
//   check: a price alert (price against a number or a drawn line) counts the bar's new high or low
//   since the last check, so a spike through your level between checks still fires. A new alert
//   only reacts to prices from when it's created.
// - "Once per bar close" acts on each finished bar, like an alertcondition() set to bar close.
// - Indicators are worked out on 1,500 bars, so long averages match the chart.
// - Messages can use {{ticker}}, {{exchange}}, {{interval}}, {{open}}, {{high}}, {{low}}, {{close}},
//   {{volume}}, {{time}} and {{timenow}}.
//
// Give `watchlist: 'Main'` instead of a symbol and the alert checks every symbol on that list
// (read fresh each time, so edits to the list count). "Only once" then means once per symbol.
//
// Everyone you let in (lib/people.js) has their own alerts, in data/people/<id>/alerts.json, sent
// to their own link and checked on the public data: never on your NinjaTrader feed.

import crypto from "node:crypto";
import { getCandles, resolve } from "./providers.js";
import { conditionFn, resolveSeries } from "../public/lib/backtest.js";
import { withSession, BY_ID } from "../public/lib/indicators.js";
import { sessionOf, isMarketOpen, oldBy } from "../public/lib/sessions.js";
import { isIntraday } from "../public/lib/series.js";
import { hasNinjaTrader } from "./feeds.js";
import { saw } from "./markethours.js";
import * as store from "./store.js";
import * as people from "./people.js";
import { withLatestRuns } from "./alert-merge.js";
import * as outbox from "./outbox.js";

// Everyone's alerts, in memory; a guest's carry `user` (their id), yours don't.
function loadAll() {
  const own = (store.read("alerts", []) || []).map(({ user, ...a }) => a);
  const theirs = people.list().people.flatMap(({ id }) => (store.read(`people/${id}/alerts`, []) || []).map((a) => ({ ...a, user: id })));
  return [...own, ...theirs];
}
const whoOf = (u = people.current()) => (u.guest ? u.id : "owner");
const mine = (a, u = people.current()) => (a.user || "owner") === whoOf(u);
const GUEST_DATA = Object.freeze({ id: "alerts", guest: true }); // the public data, for guests' alerts
let alerts = loadAll();
let log = store.read("alert-log", []);
let listeners = new Set();
let timer = null;

// The alerts of whoever is asking: yours, or that person's.
export const list = () => alerts.filter((a) => mine(a));
// "Send every alert to my phone": one Telegram or Discord link that every alert goes to, on top of
// any link an alert has of its own. Kept in data/notify.json (yours, synced with the rest) or the
// person's own folder.
export const notifySettings = (u = people.current()) => store.read(people.fileOf("notify", u), {}) || {};
export function setNotify({ webhook = "" } = {}) {
  const w = String(webhook || "").trim();
  if (w && !/^https?:\/\/\S+$/i.test(w)) throw bad("The link must start with https://");
  checkGuestHook(w);
  store.write(people.fileOf("notify"), { webhook: w });
  return { webhook: w };
}
// Alerts are sent from your PC, so people you let in can only send to the chat apps: never to an
// address on your home network.
const GUEST_HOOK_HOSTS = ["discord.com", "discordapp.com", "ptb.discord.com", "canary.discord.com", "api.telegram.org", "hooks.slack.com"];
export function guestHookOk(url) {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && GUEST_HOOK_HOSTS.includes(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}
function checkGuestHook(url) {
  if (url && people.current().guest && !guestHookOk(url)) throw bad("Use a Discord, Telegram or Slack link (https://discord.com/api/webhooks/...).");
}
// After another copy's or the sync folder's alerts arrive, or someone is added or removed. An alert
// being checked right now stays the same object, so what that check notes on it (that it went out)
// isn't lost, and one that has just gone out here isn't started again by a list from before that.
export function reload() {
  const was = new Map(alerts.map((a) => [a.id, a]));
  saved.clear();
  alerts = withLatestRuns(loadAll(), alerts).map((a) => {
    const old = was.get(a.id);
    if (!old || (old.user || "") !== (a.user || "")) return a;
    for (const k of Object.keys(old)) delete old[k];
    return Object.assign(old, a);
  });
}
export const history = () => log.filter((e) => (e.user || "owner") === whoOf());
export function onFire(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// Each file only when what's in it changed: checks run every few seconds, all day.
const saved = new Map(); // file -> what was last written to it
function save() {
  const put = (name, list) => {
    const text = JSON.stringify(list);
    if (saved.get(name) === text) return;
    store.write(name, list);
    saved.set(name, text);
  };
  put("alerts", alerts.filter((a) => !a.user));
  for (const { id } of people.list().people) put(`people/${id}/alerts`, alerts.filter((a) => a.user === id));
}
const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const OPS = [">", "<", ">=", "<=", "crossesAbove", "crossesBelow", "crosses"];
const TRIGGERS = ["once", "oncePerBar", "oncePerBarClose", "oncePerMinute"];
// Bars each check works on: enough for a 200-period average to settle, as on the chart.
export const ALERT_BARS = 1500;
// The most alerts one person can have: each is worked out on its own chart's bars at every check.
const MAX_ALERTS = 200;
// A short synthetic series is enough to check that every operand and indicator in a rule exists.
const PROBE = Array.from({ length: 300 }, (_, t) => {
  const c = 100 + 10 * Math.sin(t / 7);
  return { time: t * 60, open: c - 1, high: c + 2, low: c - 2, close: c, volume: 1000 + t };
});

// Up to five conditions (TradingView's multi-condition alerts); `match` says whether all or any
// must hold. Older alerts with a single left/op/right still work.
export const conditionsOf = (a) =>
  Array.isArray(a.conditions) && a.conditions.length ? a.conditions : [{ left: a.left, op: a.op, right: a.right }];

function validate(a) {
  if (a.watchlist !== undefined && (typeof a.watchlist !== "string" || !a.watchlist))
    throw bad("watchlist must be the name of one of your watchlists");
  if (!a.watchlist && (!a.symbol || typeof a.symbol !== "string")) throw bad("An alert needs a symbol or a watchlist");
  const conds = conditionsOf(a);
  if (conds.length > 5) throw bad("An alert can have up to 5 conditions");
  if (!["all", "any"].includes(a.match || "all")) throw bad('match must be "all" or "any"');
  if (a.webhook && !/^https?:\/\/\S+$/i.test(a.webhook)) throw bad("Webhook must be an http(s) URL");
  checkGuestHook(a.webhook);
  if (!TRIGGERS.includes(a.trigger || "once")) throw bad(`Unknown trigger "${a.trigger}". Use one of ${TRIGGERS.join(", ")}`);
  for (const c of conds) {
    if (c.right === undefined || c.right === null || c.right === "")
      throw bad("An alert needs something to compare against");
    if (!OPS.includes(c.op)) throw bad(`Unknown operator "${c.op}". Use one of ${OPS.join(", ")}`);
    try {
      conditionFn(PROBE, a.indicators || {})(c)(299);
    } catch (e) {
      throw bad(e.message);
    }
  }
}

export function add(input) {
  if (!input || typeof input !== "object") throw bad("Send the alert as a JSON object");
  const a = {
    id: crypto.randomUUID(),
    symbol: input.watchlist ? "" : input.symbol,
    watchlist: input.watchlist || undefined,
    tf: input.tf || "1m",
    left: input.left ?? input.conditions?.[0]?.left ?? "close",
    op: input.op || input.conditions?.[0]?.op || "crossesAbove",
    right: input.right ?? input.conditions?.[0]?.right,
    conditions: Array.isArray(input.conditions) ? input.conditions : undefined,
    match: input.match || "all",
    indicators: input.indicators || {},
    trigger: input.trigger || "once",
    webhook: input.webhook || "",
    message: input.message || "",
    // quiet: sent to your Discord (Settings > Alerts to my phone) and the alert's own link only, with
    // no pop-up or sound in the app, unless sending fails
    quiet: input.quiet ? true : undefined,
    active: true,
    createdAt: new Date().toISOString(),
    lastBar: null,
    fired: 0,
    user: people.current().guest ? people.current().id : undefined,
  };
  if (alerts.filter((x) => (x.user || "") === (a.user || "")).length >= MAX_ALERTS)
    throw bad(`You have ${MAX_ALERTS} alerts, which is the most at one time. Delete a few you no longer need first.`);
  validate(a);
  alerts.push(a);
  save();
  return a;
}

export function update(id, patch) {
  const a = alerts.find((x) => x.id === id && mine(x));
  if (!a) throw bad("No such alert", 404);
  const { user, ...change } = patch || {};
  validate({ ...a, ...change });
  // on another chart now: the bar it last went out on was the old one's
  if ((change.tf && change.tf !== a.tf) || (change.symbol && change.symbol !== a.symbol)) a.lastBar = null;
  Object.assign(a, change, { id });
  save();
  return a;
}

// My TradingView alerts (3 Dec 2026), loaded once: UT Bot (2, 1) "UT BOT Buy" and "UT BOT Sell"
// on NQ and gold, 3 and 5 minutes, once per minute, no expiry, to my Discord only. On TradingView
// the gold ones were on GCG2026, a contract that expired in February 2026, so here they're on GC1!
// (the front month). Delete or change them like any other; they don't come back.
export const MY_TV_ALERTS = ["CME:NQ1!", "CME:GC1!"].flatMap((symbol) =>
  ["3m", "5m"].flatMap((tf) =>
    ["Buy", "Sell"].map((side) => ({
      symbol,
      tf,
      left: `ut.${side.toLowerCase()}`,
      op: ">",
      right: 0,
      indicators: { ut: { id: "custom:ut-bot", params: { keyValue: 2, atrPeriod: 1 } } },
      trigger: "oncePerMinute",
      message: `UT BOT ${side} · {{ticker}} {{interval}} at {{close}}`,
      quiet: true,
    })),
  ),
);
export function seedMyAlerts() {
  const done = store.read("seeded", {}) || {};
  if (done.tvAlerts1) return 0;
  let added = 0;
  for (const want of MY_TV_ALERTS) {
    const have = alerts.some(
      (a) => !a.user && a.symbol === want.symbol && a.tf === want.tf && conditionsOf(a)[0]?.left === want.left && a.indicators?.ut?.id === "custom:ut-bot",
    );
    if (have) continue;
    try {
      people.runAs(people.OWNER, () => add(want));
      added++;
    } catch (e) {
      console.error(`Couldn't add the alert ${want.message} on ${want.symbol} ${want.tf}: ${e.message}`);
      return added; // try again next start (the UT Bot indicator may not be loaded yet)
    }
  }
  store.write("seeded", { ...done, tvAlerts1: true });
  return added;
}

export function remove(id) {
  alerts = alerts.filter((a) => a.id !== id || !mine(a));
  save();
}

export function describe(a, symbol = a.symbol) {
  const ops = {
    ">": "is above",
    "<": "is below",
    ">=": "is at or above",
    "<=": "is at or below",
    crossesAbove: "crosses above",
    crossesBelow: "crosses below",
    crosses: "crosses",
  };
  const name = (o) => (o && typeof o === "object" && o.line ? "your drawn line" : o);
  const parts = conditionsOf(a).map((c) => `${name(c.left)} ${ops[c.op] || c.op} ${name(c.right)}`);
  if (a.message) return a.watchlist ? `${symbol}: ${a.message}` : a.message;
  return `${symbol} ${a.tf}: ${parts.join(a.match === "any" ? " or " : " and ")}`;
}

// Send a message to a link: the chat apps get it again while they're busy or don't answer
// (lib/outbox.js); any other address gets it once, since it may act on every message (place an order).
function sendWebhook(url, text, payload, opts) {
  const host = new URL(url).host;
  const make = (t) => {
    if (host.includes("discord")) return { content: t, username: "Quant Terminal" };
    if (host.includes("slack.com") || host.includes("telegram.org")) return { text: t };
    return { text: t, content: t, ...payload };
  };
  if (guestHookOk(url)) return outbox.send(url, text, make, opts);
  return outbox.tryOnce(url, make(text)).then((r) => {
    if (!r.ok) throw Object.assign(new Error(r.why), { maybe: !!r.doubt });
  });
}

// A note to your own Discord (Settings > Alerts to my phone), such as "updated itself". Nothing
// when that isn't set up. Resolves once it's in; `within`: how long to keep trying.
export async function tellOwner(text, opts) {
  const url = notifySettings(people.OWNER).webhook;
  if (url) await sendWebhook(url, text, { note: text }, opts);
}

// TradingView-style placeholders in an alert's message.
export function fillPlaceholders(text, { symbol, tf, bar }) {
  const [exchange, ticker] = String(symbol).includes(":") ? String(symbol).split(":") : ["", String(symbol)];
  const values = {
    ticker,
    exchange,
    interval: tf,
    open: bar?.open,
    high: bar?.high,
    low: bar?.low,
    close: bar?.close,
    volume: bar?.volume,
    time: bar ? new Date(bar.time * 1000).toISOString() : "",
    timenow: new Date().toISOString(),
  };
  return String(text).replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k) => (k in values && values[k] !== undefined ? String(values[k]) : m));
}

async function fire(a, bar, price, symbol = a.symbol) {
  const text = `Alert: ${fillPlaceholders(describe(a, symbol), { symbol, tf: a.tf, bar })} (price ${price})`;
  const event = {
    id: crypto.randomUUID(),
    alertId: a.id,
    symbol,
    tf: a.tf,
    text,
    price,
    barTime: bar.time,
    at: new Date().toISOString(),
    user: a.user || "owner",
    quiet: !!a.quiet,
  };
  a.fired += 1;
  a.lastFiredAt = event.at;
  if (a.trigger === "once" && !a.watchlist) a.active = false;
  save(); // before the message goes: a restart while it's on its way doesn't send it again
  // written down before it goes too, so a restart in between tries it again (resumeSending)
  const targets = targetsOf(a);
  if (targets.length) Object.assign(event, { webhook: TRYING, left: targets.map((t) => t.to) });
  log.unshift(event);
  log = log.slice(0, 500);
  store.write("alert-log", log);
  if (targets.length) await deliver(a, event, targets);
  store.write("alert-log", log);
  for (const fn of listeners) fn(event);
}

// Where an alert goes: its own link, and the one every alert goes to.
function targetsOf(a) {
  const owner = a.user ? { id: a.user, guest: true } : people.OWNER;
  const all = notifySettings(owner).webhook;
  // a friend's links are checked again here, not only when saved: one that came in some other way
  // (an old file, a copy) still never reaches an address on your home network
  return [{ to: "own", url: a.webhook }, { to: "all", url: all === a.webhook ? "" : all }].filter((t) => t.url && (!a.user || guestHookOk(t.url)));
}

// Send an alert's message to each link. This waits a moment for the answers, not for the tries after
// that: the other alerts are checked meanwhile. `event.webhook` says how it stands, in the Alerts
// panel too: "sent", "trying again", or what went wrong.
export const TRYING = "trying again";
const MOMENT_MS = 3000;
async function deliver(a, event, targets, { again = false } = {}) {
  const how = targets.map((t) => ({ ...t, state: TRYING }));
  const sum = () => {
    if (!how.length) return;
    const left = how.filter((t) => t.state === TRYING);
    event.webhook = how.every((t) => t.state === "sent") ? "sent" : left.length ? TRYING : how.find((t) => t.state !== "sent").state;
    event.left = left.length ? left.map((t) => t.to) : undefined; // for after a restart (resumeSending)
  };
  let returned = false;
  const all = how.map(async (t) => {
    const held = guestHookOk(t.url) && outbox.heldUp(t.url);
    const done = sendWebhook(t.url, event.text, { alert: a, event }, { at: Date.parse(event.at), again }).then(
      () => (t.state = "sent"),
      (e) => (t.state = `failed: ${e.message}${e.maybe ? ", so it may not have arrived" : ""}`),
    );
    done.then(() => {
      if (!returned) return;
      sum();
      store.write("alert-log", log);
      // a "Discord only" alert that never got there pops up in the app after all
      if (event.webhook.startsWith("failed")) for (const fn of listeners) fn(event);
    });
    let timer;
    await Promise.race([done, new Promise((r) => (timer = setTimeout(r, held ? 0 : guestHookOk(t.url) ? MOMENT_MS : 60000)))]);
    clearTimeout(timer);
  });
  await Promise.all(all);
  sum();
  returned = true;
}

// Messages still being tried when Quant Terminal stopped: tried again now, if they're recent. Only to
// the chat apps: any other address may have had it already, and gets each one once.
export function resumeSending(list = log) {
  for (const e of [...list].reverse()) {
    if (e.webhook !== TRYING) continue; // (oldest first)
    const a = alerts.find((x) => x.id === e.alertId);
    const targets = a && Date.now() - Date.parse(e.at) < outbox.timing.within ? targetsOf(a).filter((t) => (e.left || []).includes(t.to) && guestHookOk(t.url)) : [];
    if (!targets.length) {
      e.webhook = "failed: Quant Terminal restarted before it got through";
      e.left = undefined;
    } else deliver(a, e, targets, { again: true }).then(() => store.write("alert-log", log));
  }
}

// Price alerts: the price against a number or a drawn line.
const isPriceLevel = (c) =>
  c.left === "close" &&
  (typeof c.right === "number" || (typeof c.right === "string" && c.right.trim() !== "" && !Number.isNaN(Number(c.right))) ||
    (c.right && typeof c.right === "object" && c.right.line));

// Every price between two checks, as far as the bars show it: TradingView acts on each trade, and a
// check every few seconds would miss a spike through your level that came back before the next one.
// seen is the forming bar at the last check ({ t, h, l }). Since then, prices reached the bar's new
// high or low if it made one, and always the latest price. With no last check (a new alert, or the
// app just started), only the latest price counts, so an alert doesn't fire on what happened before.
export function crossedSinceLastCheck(op, bars, i, seen, level) {
  const b = bars[i];
  if (!b || !Number.isFinite(level)) return false;
  let hi = b.close,
    lo = b.close;
  if (seen && seen.t === b.time) {
    if (b.high > seen.h) hi = b.high;
    if (b.low < seen.l) lo = b.low;
  } else if (seen && b.time > seen.t) {
    hi = b.high; // the whole bar came after the last check
    lo = b.low;
  }
  const prev = bars[i - 1]?.close; // crossings count from the previous bar's close, as in Pine's ta.cross
  const up = prev !== undefined && prev <= level && hi > level;
  const down = prev !== undefined && prev >= level && lo < level;
  switch (op) {
    case ">": return hi > level;
    case ">=": return hi >= level;
    case "<": return lo < level;
    case "<=": return lo <= level;
    case "crossesAbove": return up;
    case "crossesBelow": return down;
    case "crosses": return up || down;
    default: return false;
  }
}

// The forming bar each alert saw at its last check, per symbol. Kept in memory: after a restart an
// alert starts watching again from the latest price.
const ticks = new Map();

// Whether an alert fires now, by its trigger, and firing it.
async function check(a, symbol, bar, test, i) {
  const now = Date.now();
  // One that went out on a candle stamped in the future (31 December 2026) would keep the alert
  // quiet until that time came: it doesn't count.
  const real = (t) => (t > now / 1000 + 2 * 86400 || (isIntraday(a.tf) && t > now / 1000 + AHEAD_S) ? 0 : t);
  if (a.lastBar) a.lastBar = real(a.lastBar);
  if (a.lastBars?.[symbol]) a.lastBars[symbol] = real(a.lastBars[symbol]);
  if (a.watchlist) {
    a.lastBars ||= {};
    a.lastMinute ||= {};
    if (a.trigger === "once" && symbol in a.lastBars) return;
    if ((a.trigger === "oncePerBar" || a.trigger === "oncePerBarClose") && a.lastBars[symbol] >= bar.time) return;
    if (a.trigger === "oncePerMinute" && now - (a.lastMinute[symbol] || 0) < 60000) return;
    if (!test(i)) return;
    a.lastBars[symbol] = bar.time;
    a.lastMinute[symbol] = now;
    await fire(a, bar, bar.close, symbol);
    return;
  }
  if (!a.active) return;
  // (">=": on 10-minute delayed prices, after live ones, the bars run behind the one that went out)
  if ((a.trigger === "oncePerBar" || a.trigger === "oncePerBarClose") && a.lastBar && a.lastBar >= bar.time) return;
  if (a.trigger === "oncePerMinute" && now - (a.lastMinuteAt || 0) < 60000) return;
  if (!test(i)) return;
  a.lastBar = bar.time;
  a.lastMinuteAt = now;
  await fire(a, bar, bar.close);
}

// One evaluation at a time: the timer and a manual "check now" must not both fire a "once" alert.
// only(symbol) limits a check to some symbols; the timer uses it for the quick CME checks.
let running = null;
// `who`: whose alerts to check here (the cloud copy checks yours only while your PC is off, and
// those of the people you let in where your public link is: lib/peer.js alertsToRun).
export function evaluate(only = null, who = { owner: true, guests: true }) {
  running ||= evaluateOnce(only, who).finally(() => {
    running = null;
  });
  return running;
}

// CME futures on your own NinjaTrader feed come from this computer, so their alerts can be checked
// every few seconds; the public sources keep the slower pace so they don't rate limit you.
// The symbol is resolved first, so an alert saved as "NQ1!" or "CME_MINI:NQ1!" counts too.
export async function isFastSymbol(symbol) {
  if (!hasNinjaTrader()) return false;
  const id = (await resolve(symbol).catch(() => null))?.id;
  return sessionOf(id) === "cme";
}

// The other market an indicator of this alert compares with (SMT Divergence: pairSymbol in its
// definition), at the same timeframe: { symbol, bars }, or null when none does.
export async function pairOf(a, symbol, load) {
  for (const spec of Object.values(a.indicators || {})) {
    const other = BY_ID[spec?.id]?.pairSymbol?.(symbol, { ...spec.params });
    if (other) return { symbol: other, bars: (await load(other)).candles };
  }
  return null;
}

const AHEAD_S = 120;
const HELD = "the candles coming through the NinjaTrader bridge are wrong right now, so it waits until they're right";
const OLD = "the newest price it can get is more than 20 minutes old while this market is open, so it waits for a newer one";

async function evaluateOnce(only, who = { owner: true, guests: true }) {
  const active = alerts.filter((a) => a.active && (a.user ? who.guests : who.owner));
  // each person's watchlists, for alerts on a whole list
  const lists = new Map();
  const listsOf = (user) => {
    if (!lists.has(user)) lists.set(user, store.read(user ? `people/${user}/state` : "state", {}).watchlists || {});
    return lists.get(user);
  };
  const groups = new Map();
  for (const a of active) {
    for (const symbol of a.watchlist ? [...new Set(listsOf(a.user)[a.watchlist] || [])] : [a.symbol]) {
      // a guest's alerts are checked on the public data, apart from yours
      const k = `${a.user ? "public" : "own"}|${symbol}|${a.tf}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(a);
    }
  }
  for (const [k, group] of groups) {
    const [scope, symbol, tf] = k.split("|");
    const pub = scope === "public";
    if (only && (pub || !(await only(symbol)))) continue; // the quick checks are for your live feed
    saw(symbol); // a market somebody has an alert on: whether it trades is kept track of
    if (!isMarketOpen(symbol)) continue; // No alerts when market hours are closed
    let bars, id, source, guard, last, rev;
    try {
      // Your own alerts read NinjaTrader only while it's on, as live charts do: a slow moment skips
      // this check rather than judging a crossing on 10-minute-old prices.
      const load = () => getCandles(symbol, tf, ALERT_BARS, { live: !pub });
      ({ candles: bars, symbol: id, provider: source, guard = null, last = 0, rev } = await (pub ? people.runAs(GUEST_DATA, load) : load()));
    } catch {
      continue;
    }
    if (bars.length < 3) continue;
    if (!isMarketOpen(id || symbol)) continue; // No alerts when market hours are closed
    // Candles that can't be right never set an alert off: ones the guard couldn't rebuild
    // (lib/candleguard.js), and, from any source, a newest candle that hasn't started yet.
    const ahead = isIntraday(tf) && bars.at(-1).time > Date.now() / 1000 + AHEAD_S;
    if (guard?.bad || ahead) {
      for (const a of group) a.error = HELD;
      continue;
    }
    // Nor do old prices: Yahoo's futures can stand still for an hour while the market trades on.
    if (oldBy(id || symbol, last)) {
      for (const a of group) a.error = OLD;
      continue;
    }
    // rebuilt candles beside the wrong ones of a moment ago would look like a crossing: as with a
    // change of source, the first look only takes them in
    if (guard?.fixed || rev) source = `${source}, put right ${guard?.fixed ? "now" : ""}${rev || ""}`;
    for (const a of group) {
      const key = `${a.id}|${symbol}`;
      const seen = ticks.get(key);
      try {
        // The prices just changed source (NinjaTrader went off or came back): live and 10-minute
        // delayed prices side by side would look like a crossing that never happened. Check again
        // next time, from these prices.
        if (seen?.src && source && seen.src !== source) continue;
        const realtime = a.trigger !== "oncePerBarClose";
        const i = realtime ? bars.length - 1 : bars.length - 2;
        const bar = bars[i];
        const pair = await pairOf(a, id, (s) => (pub ? people.runAs(GUEST_DATA, () => getCandles(s, tf, ALERT_BARS)) : getCandles(s, tf, ALERT_BARS, { live: true })));
        const make = conditionFn(bars, a.indicators);
        const get = resolveSeries(bars, a.indicators || {});
        // Indicators are worked out here, on the symbol's trading session (CME days start at 6pm New York).
        const tests = withSession(sessionOf(id), () =>
          conditionsOf(a).map((c) => {
            if (realtime && isPriceLevel(c)) {
              const level = get(c.right);
              return (k) => crossedSinceLastCheck(c.op, bars, k, seen, level(k));
            }
            return make(c);
          }),
          { symbol: id, pair },
        );
        const test = (k) => (a.match === "any" ? tests.some((t) => t(k)) : tests.every((t) => t(k)));
        await check(a, symbol, bar, test, i);
        delete a.error;
      } catch (e) {
        a.error = String(e.message).slice(0, 200); // shown in the Alerts panel
      } finally {
        const last = bars.at(-1);
        ticks.set(key, { t: last.time, h: last.high, l: last.low, src: source });
      }
    }
  }
  save();
}

// Whether the timer's checks run now. The always-on cloud copy sets this so its alerts wait while
// the PC is up (lib/peer.js); everywhere else they always run.
// true/false for everyone's alerts, or { owner, guests } for yours and other people's apart
let gate = async () => true;
export function setGate(fn) {
  gate = fn;
}
export let running_ = true; // whether the last tick ran alerts, for /api/health

// Every alert every intervalMs; between those, alerts on fast symbols (CME futures from NinjaTrader)
// every fastMs.
export function start(intervalMs = 15000, fastMs = 3000) {
  if (timer) return;
  resumeSending();
  const every = Math.max(1, Math.round(intervalMs / fastMs));
  let n = 0;
  const tick = async () => {
    try {
      const g = await gate();
      const who = g && typeof g === "object" ? { owner: !!g.owner, guests: !!g.guests } : { owner: !!g, guests: !!g };
      running_ = who.owner; // yours, for /api/health and `cloud.js status`
      if (who.owner || who.guests) await evaluate(n % every === 0 ? null : isFastSymbol, who);
    } catch {
      /* next tick */
    }
    n++;
    timer = setTimeout(tick, fastMs);
  };
  timer = setTimeout(tick, 2000);
}

export function stop() {
  clearTimeout(timer);
  timer = null;
}
