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

import crypto from "node:crypto";
import { getCandles, resolve } from "./providers.js";
import { conditionFn, resolveSeries } from "../public/lib/backtest.js";
import { withSession } from "../public/lib/indicators.js";
import { sessionOf } from "../public/lib/sessions.js";
import { hasNinjaTrader } from "./feeds.js";
import * as store from "./store.js";

let alerts = store.read("alerts", []);
let log = store.read("alert-log", []);
let listeners = new Set();
let timer = null;

export const list = () => alerts;
// "Send every alert to my phone": one Telegram or Discord link that every alert goes to, on top of
// any link an alert has of its own. Kept in data/notify.json and synced with the rest.
export const notifySettings = () => store.read("notify", {}) || {};
export function setNotify({ webhook = "" } = {}) {
  const w = String(webhook || "").trim();
  if (w && !/^https?:\/\/\S+$/i.test(w)) throw bad("The link must start with https://");
  store.write("notify", { webhook: w });
  return { webhook: w };
}
// After the sync folder brings in another computer's alerts.
export function reload() {
  alerts = store.read("alerts", []);
}
export const history = () => log;
export function onFire(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const save = () => store.write("alerts", alerts);
const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const OPS = [">", "<", ">=", "<=", "crossesAbove", "crossesBelow", "crosses"];
const TRIGGERS = ["once", "oncePerBar", "oncePerBarClose", "oncePerMinute"];
// Bars each check works on: enough for a 200-period average to settle, as on the chart.
export const ALERT_BARS = 1500;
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
    active: true,
    createdAt: new Date().toISOString(),
    lastBar: null,
    fired: 0,
  };
  validate(a);
  alerts.push(a);
  save();
  return a;
}

export function update(id, patch) {
  const a = alerts.find((x) => x.id === id);
  if (!a) throw bad("No such alert", 404);
  validate({ ...a, ...patch });
  Object.assign(a, patch, { id });
  save();
  return a;
}

export function remove(id) {
  alerts = alerts.filter((a) => a.id !== id);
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

async function sendWebhook(url, text, payload) {
  let body;
  const host = new URL(url).host;
  if (host.includes("discord")) body = { content: text, username: "Quant Terminal" };
  else if (host.includes("slack.com")) body = { text };
  else if (host.includes("telegram.org")) body = { text };
  else body = { text, content: text, ...payload };
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Webhook returned HTTP ${res.status}`);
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
  };
  a.fired += 1;
  a.lastFiredAt = event.at;
  if (a.trigger === "once" && !a.watchlist) a.active = false;
  const targets = [...new Set([a.webhook, notifySettings().webhook].filter(Boolean))];
  const results = [];
  for (const url of targets) {
    try {
      await sendWebhook(url, text, { alert: a, event });
      results.push("sent");
    } catch (e) {
      results.push(`failed: ${e.message}`);
    }
  }
  if (results.length) event.webhook = results.every((r) => r === "sent") ? "sent" : results.find((r) => r !== "sent");
  log.unshift(event);
  log = log.slice(0, 500);
  store.write("alert-log", log);
  for (const fn of listeners) fn(event);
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
  if (a.watchlist) {
    a.lastBars ||= {};
    a.lastMinute ||= {};
    if (a.trigger === "once" && symbol in a.lastBars) return;
    if ((a.trigger === "oncePerBar" || a.trigger === "oncePerBarClose") && a.lastBars[symbol] === bar.time) return;
    if (a.trigger === "oncePerMinute" && now - (a.lastMinute[symbol] || 0) < 60000) return;
    if (!test(i)) return;
    a.lastBars[symbol] = bar.time;
    a.lastMinute[symbol] = now;
    await fire(a, bar, bar.close, symbol);
    return;
  }
  if (!a.active) return;
  if ((a.trigger === "oncePerBar" || a.trigger === "oncePerBarClose") && a.lastBar === bar.time) return;
  if (a.trigger === "oncePerMinute" && now - (a.lastMinuteAt || 0) < 60000) return;
  if (!test(i)) return;
  a.lastBar = bar.time;
  a.lastMinuteAt = now;
  await fire(a, bar, bar.close);
}

// One evaluation at a time: the timer and a manual "check now" must not both fire a "once" alert.
// only(symbol) limits a check to some symbols; the timer uses it for the quick CME checks.
let running = null;
export function evaluate(only = null) {
  running ||= evaluateOnce(only).finally(() => {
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

async function evaluateOnce(only) {
  const active = alerts.filter((a) => a.active);
  const lists = store.read("state", {}).watchlists || {};
  const groups = new Map();
  for (const a of active) {
    for (const symbol of a.watchlist ? [...new Set(lists[a.watchlist] || [])] : [a.symbol]) {
      const k = `${symbol}|${a.tf}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(a);
    }
  }
  for (const [k, group] of groups) {
    const [symbol, tf] = k.split("|");
    if (only && !(await only(symbol))) continue;
    let bars, id;
    try {
      ({ candles: bars, symbol: id } = await getCandles(symbol, tf, ALERT_BARS));
    } catch {
      continue;
    }
    if (bars.length < 3) continue;
    for (const a of group) {
      const key = `${a.id}|${symbol}`;
      const seen = ticks.get(key);
      try {
        const realtime = a.trigger !== "oncePerBarClose";
        const i = realtime ? bars.length - 1 : bars.length - 2;
        const bar = bars[i];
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
          { symbol: id },
        );
        const test = (k) => (a.match === "any" ? tests.some((t) => t(k)) : tests.every((t) => t(k)));
        await check(a, symbol, bar, test, i);
      } catch (e) {
        a.error = e.message;
      } finally {
        const last = bars.at(-1);
        ticks.set(key, { t: last.time, h: last.high, l: last.low });
      }
    }
  }
  save();
}

// Whether the timer's checks run now. The always-on cloud copy sets this so its alerts wait while
// the PC is up (lib/peer.js); everywhere else they always run.
let gate = async () => true;
export function setGate(fn) {
  gate = fn;
}
export let running_ = true; // whether the last tick ran alerts, for /api/health

// Every alert every intervalMs; between those, alerts on fast symbols (CME futures from NinjaTrader)
// every fastMs.
export function start(intervalMs = 15000, fastMs = 3000) {
  if (timer) return;
  const every = Math.max(1, Math.round(intervalMs / fastMs));
  let n = 0;
  const tick = async () => {
    try {
      running_ = await gate();
      if (running_) await evaluate(n % every === 0 ? null : isFastSymbol);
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
