// Your own market data keys, optional. The free public sources stay the default; a key you add
// takes over the charts it covers, and the public sources stay behind it as the fallback.
//
// Keys live in data/feeds.json on this computer (the data folder is never in git and an update
// keeps it). Each key is only ever sent to its own provider, in a request header:
//
//   {
//     "alpaca":  { "keyId": "PK...", "secretKey": "...", "feed": "iex" },
//     "polygon": { "apiKey": "..." },
//     "oanda":   { "token": "...", "account": "practice" },
//     "ninjatrader": { "url": "http://127.0.0.1:8789" }
//   }
//
//   Alpaca   US stocks. A free Alpaca account gives live prices on the IEX feed ("feed": "sip" if
//            you pay for Alpaca's full feed).
//   Polygon  US stocks, and CME futures (NQ, MNQ, ES, MES) on a Polygon futures plan. Polygon is
//            now called Massive; same keys. Live or delayed depends on your Polygon plan: the free
//            plan is end-of-day only.
//   OANDA    Forex and metals, plus anything your account lists as OANDA:XAU_USD or OANDA:NAS100_USD.
//            These are OANDA's own prices, not exchange data. "account" is "practice" for a free
//            demo account's token or "live" for a real account's; each only works on its own server.
//   NinjaTrader  CME futures (NQ, ES, CL, GC and the rest) live from your own NinjaTrader 8 data
//            connection, plus the order book. No key: the add-on in ninjatrader/ runs inside
//            NinjaTrader on this computer and only answers this computer. "contracts":
//            { "NQ": "NQ 03-27" } picks a contract instead of NinjaTrader's front month.
//            "merge" joins older contracts onto NQ1!'s history: "plain" (the default, like
//            TradingView's NQ1!), "adjusted" (NinjaTrader's back-adjusted) or "none".
//            "local": false when this computer has no NinjaTrader of its own (the cloud copy).
//            Your copies read each other's own NinjaTrader through each other while they're on
//            (lib/peer.js peerNinjaTraders): the PC and the laptop each other's, the cloud copy the
//            PC's and the laptop's. (An "others" list from the old QTNT- share codes is ignored.)

import fs from "node:fs";
import path from "node:path";
import { DATA_DIR, readJson, mayHaveChanged } from "./store.js";
import {
  parseTf,
  resample,
  nativeBase,
  isIntraday,
} from "../public/lib/series.js";
import { BAR_ANCHORS } from "../public/lib/sessions.js";
import { publicOnly } from "./people.js";
import { candleGuard, openSeconds } from "./candleguard.js";

export const FEEDS_FILE = path.join(DATA_DIR, "feeds.json");
const TIMEOUT_MS = Number(process.env.QT_TIMEOUT_MS) || 10000;
const ALPACA = "https://data.alpaca.markets";
const POLYGON = "https://api.massive.com";
const OANDA = {
  practice: "https://api-fxpractice.oanda.com",
  live: "https://api-fxtrade.oanda.com",
};

// Re-read when the file changes, so a key you add works without a restart.
let memo = { mtime: -1, value: {} };
export function feedConfig() {
  // Someone you've let in gets the public sources only: your NinjaTrader feed and keys stay yours.
  if (publicOnly()) return {};
  let st;
  try {
    st = fs.statSync(FEEDS_FILE);
  } catch {
    return {};
  }
  if (mayHaveChanged(st, memo)) {
    let value = {};
    try {
      value = readJson(FEEDS_FILE) || {};
    } catch (e) {
      // not readable just now (Windows): kept as it was, and asked again next time
      if (!(e instanceof SyntaxError)) return memo.value;
      console.error(
        `data/feeds.json isn't valid JSON, so your own keys are off: ${e.message}`,
      );
    }
    memo = { mtime: st.mtimeMs, size: st.size, value };
  }
  return memo.value;
}
const alpacaCfg = () => {
  const a = feedConfig().alpaca;
  return a?.keyId && a?.secretKey ? a : null;
};
const polygonCfg = () => {
  const c = feedConfig();
  const p = c.polygon || c.massive;
  return p?.apiKey ? p : null;
};
const oandaCfg = () => {
  const o = feedConfig().oanda;
  return o?.token ? o : null;
};
const oandaHost = () => (oandaCfg()?.account === "live" ? OANDA.live : OANDA.practice);
export const hasOanda = () => Boolean(oandaCfg());
// NinjaTrader's add-on only listens on its own computer, so this computer's is at a 127.0.0.1 or
// localhost address. Another computer's comes through that computer's own Quant Terminal
// (/api/peer/nt, see peerNinjaTraders below).
const NT_URL = "http://127.0.0.1:8789";
const ntMemo = new WeakMap(); // feeds.json as read -> what it says about NinjaTrader
// Your other copies' NinjaTrader, read through their own Quant Terminal while they answer
// ([{ name, url, token, pc }]). Set by server.js from lib/peer.js.
let peerNinjaTraders = () => [];
export function usePeerNinjaTraders(fn) {
  peerNinjaTraders = typeof fn === "function" ? fn : () => [];
  picked.at = 0;
}
const ntCfg = () => {
  const cfg = feedConfig();
  if (cfg.ninjatrader?.enabled === false || publicOnly()) return null;
  const base = ntFromFile(cfg);
  const peers = peerNinjaTraders() || [];
  if (!peers.length) return base;
  return { url: base?.url ?? null, contracts: base?.contracts || {}, merge: base?.merge || "plain", peers };
};
const ntFromFile = (cfg) => {
  const n = cfg.ninjatrader;
  if (!n) return null;
  if (ntMemo.has(cfg)) return ntMemo.get(cfg);
  const o = n === true ? {} : n;
  let url = o.local === false ? null : String(o.url || NT_URL).replace(/\/+$/, "");
  if (url && !/^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}$/.test(url)) {
    console.error(`data/feeds.json: ninjatrader.url must look like ${NT_URL}, so this computer's NinjaTrader is off`);
    url = null;
  }
  const contracts = o.contracts && typeof o.contracts === "object" ? o.contracts : {};
  const merge = ["plain", "adjusted", "none"].includes(o.merge) ? o.merge : "plain";
  const value = url ? { url, contracts, merge } : null;
  ntMemo.set(cfg, value);
  return value;
};
export const hasNinjaTrader = () => Boolean(ntCfg());
// Names only: the keys themselves never leave this module.
export const configured = () =>
  [alpacaCfg() && "alpaca", polygonCfg() && "polygon", oandaCfg() && "oanda", ntCfg() && "ninjatrader"].filter(Boolean);
export const alpacaName = () =>
  `Alpaca (${String(alpacaCfg()?.feed || "iex").toUpperCase()})`;
// Every name a key provider can show on a chart, so fallback notes can say "your key".
export const isKeyProvider = (name) => /^(Alpaca|Polygon|OANDA|NinjaTrader)\b/.test(String(name));

// ---------- requests ----------
const feedError = (message, status) =>
  Object.assign(new Error(message), { status, upstream: true });
// A provider that rate limits or refuses the key is skipped for a minute, so every chart on screen
// doesn't hit it again; the public sources carry the charts meanwhile.
const resting = new Map(); // name -> { until, why }

async function getFeed(name, url, headers) {
  const rest = resting.get(name);
  if (rest && rest.until > Date.now()) throw feedError(rest.why, rest.status);
  let res;
  try {
    res = await fetch(url, {
      headers: { Accept: "application/json", ...headers },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    throw feedError(`${name} couldn't be reached`, e.name === "TimeoutError" ? "timeout" : e.cause?.code);
  }
  if (!res.ok) {
    // Plain words for the chart; the provider's own message stays on the error for logs.
    let detail = "";
    try {
      const j = await res.json();
      detail = String(j.message || j.errorMessage || j.error || "").slice(0, 200);
    } catch {
      /* no body */
    }
    const why =
      res.status === 401
        ? `${name} refused your key`
        : res.status === 403
          ? `your ${name} plan doesn't include this`
          : res.status === 429
            ? `${name} is rate limiting your key`
            : `${name} returned an error`;
    if (res.status === 401 || res.status === 429)
      resting.set(name, { until: Date.now() + 60e3, why, status: res.status });
    throw Object.assign(feedError(why, res.status), { detail });
  }
  return res.json();
}

// ---------- shared ----------
// New York's UTC offset for each day, worked out once per day rather than once per bar.
const nyOffset = new Map();
function nyOffsetHours(sec) {
  const day = Math.floor(sec / 86400);
  if (!nyOffset.has(day)) {
    const h = Number(
      new Intl.DateTimeFormat("en-US", {
        timeZone: "America/New_York",
        hour: "numeric",
        hourCycle: "h23",
      }).format(new Date((day * 86400 + 12 * 3600) * 1000)),
    );
    nyOffset.set(day, 12 - h);
  }
  return nyOffset.get(day);
}
// 09:30 to 16:00 New York, the same session the free sources chart.
export function inUsSession(sec) {
  const local = (((sec - nyOffsetHours(sec) * 3600) % 86400) + 86400) % 86400;
  return local >= 34200 && local < 57600;
}

// How far back to ask for `want` bars of `base`, with room for weekends, holidays and a stock's
// 6.5-hour day.
function startFor(base, want, earliest) {
  const sec = parseTf(base).seconds;
  const tradingDays = isIntraday(base) ? want / (23400 / sec) : want;
  const days = Math.ceil(tradingDays * 1.5) + 5;
  const t = Math.max(Date.now() - days * 86400e3, earliest);
  return new Date(t).toISOString().slice(0, 10);
}

// Daily bars carry the trading date as UTC midnight, like every other source in the app.
const dayOf = (sec) => Math.floor(sec / 86400) * 86400;

// Sorted, without repeats, and merged up to the chart's timeframe from the market's session open
// (anchor: BAR_ANCHORS in public/lib/sessions.js).
function finish(bars, base, tf, limit, anchor = null) {
  const asc = bars.sort((a, b) => a.time - b.time);
  const out = [];
  for (const b of asc) if (!out.length || b.time > out.at(-1).time) out.push(b);
  return base === tf ? out.slice(-limit) : resample(out, tf, anchor).slice(-limit);
}

// ---------- Alpaca (US stocks) ----------
const ALPACA_TF = {
  "1m": "1Min",
  "5m": "5Min",
  "15m": "15Min",
  "30m": "30Min",
  "1D": "1Day",
};

export async function alpacaCandles(ticker, tf, limit) {
  const k = alpacaCfg();
  if (!k) throw new Error("No Alpaca key in data/feeds.json");
  const base = nativeBase(tf, Object.keys(ALPACA_TF));
  if (!base) throw new Error(`Alpaca can't build a ${tf} chart`);
  const intraday = isIntraday(base);
  const ratio = Math.max(
    1,
    Math.round(parseTf(tf).seconds / parseTf(base).seconds),
  );
  const want = Math.min(limit * ratio + ratio, 60000);
  const headers = {
    "APCA-API-KEY-ID": k.keyId,
    "APCA-API-SECRET-KEY": k.secretKey,
  };
  const out = [];
  let token = null;
  for (let page = 0; page < 12 && out.length < want; page++) {
    const q = new URLSearchParams({
      symbols: ticker,
      timeframe: ALPACA_TF[base],
      start: startFor(base, want, Date.UTC(2016, 0, 1)),
      limit: "10000",
      feed: String(k.feed || "iex"),
      adjustment: "split",
      sort: "desc",
    });
    if (token) q.set("page_token", token);
    const j = await getFeed("Alpaca", `${ALPACA}/v2/stocks/bars?${q}`, headers);
    for (const b of j?.bars?.[ticker] || []) {
      const t = Math.floor(Date.parse(b.t) / 1000);
      if (intraday && !inUsSession(t)) continue;
      out.push({
        time: intraday ? t : dayOf(t),
        open: b.o,
        high: b.h,
        low: b.l,
        close: b.c,
        volume: b.v || 0,
      });
    }
    token = j?.next_page_token;
    if (!token) break;
  }
  return finish(out, base, tf, limit, BAR_ANCHORS.us);
}

// ---------- Polygon / Massive (US stocks) ----------
const POLYGON_TF = {
  "1m": [1, "minute"],
  "5m": [5, "minute"],
  "15m": [15, "minute"],
  "30m": [30, "minute"],
  "1D": [1, "day"],
};

async function polygonPages(firstUrl, want, eachRow) {
  const headers = { Authorization: `Bearer ${polygonCfg().apiKey}` };
  let url = firstUrl,
    n = 0;
  for (let page = 0; url && page < 6 && n < want; page++) {
    const j = await getFeed("Polygon", url, headers);
    for (const r of j?.results || []) if (eachRow(r)) n++;
    // next_url is Polygon's own link to the next page; the key goes in the header, never the URL.
    url =
      j?.next_url && new URL(j.next_url).host === new URL(POLYGON).host
        ? j.next_url
        : null;
  }
}

export async function polygonCandles(ticker, tf, limit) {
  if (!polygonCfg()) throw new Error("No Polygon key in data/feeds.json");
  const base = nativeBase(tf, Object.keys(POLYGON_TF));
  if (!base) throw new Error(`Polygon can't build a ${tf} chart`);
  const intraday = isIntraday(base);
  const ratio = Math.max(
    1,
    Math.round(parseTf(tf).seconds / parseTf(base).seconds),
  );
  const want = Math.min(limit * ratio + ratio, 60000);
  const [mult, span] = POLYGON_TF[base];
  const from = startFor(base, want, Date.UTC(2003, 0, 1));
  const to = new Date(Date.now() + 86400e3).toISOString().slice(0, 10);
  const out = [];
  await polygonPages(
    `${POLYGON}/v2/aggs/ticker/${encodeURIComponent(ticker)}/range/${mult}/${span}/${from}/${to}?adjusted=true&sort=desc&limit=50000`,
    want,
    (r) => {
      const t = Math.floor(r.t / 1000);
      if (intraday && !inUsSession(t)) return false;
      out.push({
        time: intraday ? t : dayOf(t),
        open: r.o,
        high: r.h,
        low: r.l,
        close: r.c,
        volume: r.v || 0,
      });
      return true;
    },
  );
  return finish(out, base, tf, limit, BAR_ANCHORS.us);
}

// Sources to try before the public ones for a US stock, in this order.
export function stockChain(ticker, tf, limit) {
  const chain = [];
  if (alpacaCfg())
    chain.push([alpacaName(), () => alpacaCandles(ticker, tf, limit)]);
  if (polygonCfg())
    chain.push(["Polygon", () => polygonCandles(ticker, tf, limit)]);
  return chain;
}

// ---------- Polygon / Massive (CME futures) ----------
// Equity index futures expire on the third Friday of March, June, September and December. Trading
// moves to the next contract 8 days before expiry (CME's roll date), so that's when the front contract changes.
const MONTH_CODES = "FGHJKMNQUVXZ";
const thirdFriday = (y, m) => {
  const first = new Date(Date.UTC(y, m, 1)).getUTCDay();
  return Date.UTC(y, m, 1 + ((12 - first) % 7) + 14, 13, 30);
};
export function frontContract(root, now = Date.now()) {
  let y = new Date(now).getUTCFullYear();
  for (let k = 0; k < 12; k++) {
    const m = 2 + 3 * (k % 4);
    if (k && k % 4 === 0) y++;
    if (now < thirdFriday(y, m) - 8 * 86400e3) return `${root}${MONTH_CODES[m]}${y % 10}`;
  }
  return null;
}

const FUT_RES = { "1m": "1min", "5m": "5min", "15m": "15min", "30m": "30min", "1h": "1hour", "1D": "1session" };

export async function polygonFuturesCandles(contract, tf, limit) {
  if (!polygonCfg()) throw new Error("No Polygon key in data/feeds.json");
  const base = nativeBase(tf, Object.keys(FUT_RES));
  if (!base) throw new Error(`Polygon can't build a ${tf} futures chart`);
  const intraday = isIntraday(base);
  const sec = parseTf(base).seconds;
  const ratio = Math.max(1, Math.round(parseTf(tf).seconds / sec));
  const want = Math.min(limit * ratio + ratio, 60000);
  // Futures trade about 23 hours a day, 5 days a week.
  const days = intraday ? Math.ceil(((want * sec) / 82800) * 1.5) + 4 : Math.ceil(want * 1.5) + 5;
  const since = new Date(Date.now() - days * 86400e3).toISOString().slice(0, 10);
  const out = [];
  await polygonPages(
    `${POLYGON}/futures/v1/aggs/${encodeURIComponent(contract)}?resolution=${FUT_RES[base]}&window_start.gte=${since}&sort=window_start.desc&limit=50000`,
    want,
    (r) => {
      const t = intraday
        ? Math.floor(Number(r.window_start) / 1e9)
        : Date.parse(`${r.session_end_date}T00:00:00Z`) / 1000;
      if (!Number.isFinite(t) || r.close == null) return false;
      out.push({ time: t, open: r.open, high: r.high, low: r.low, close: r.close, volume: r.volume || 0 });
      return true;
    },
  );
  return finish(out, base, tf, limit, BAR_ANCHORS.cme);
}

// Sources to try before Yahoo's delayed chart for a CME future: your NinjaTrader first, then your
// Polygon key. Polygon's contract is worked out here for the quarterly equity index futures only.
// A named contract (GCG2026) passes its NinjaTrader name and Polygon code; the front month passes neither.
export function futuresChain(root, tf, limit, { polygon = true, instrument = null, polygonContract = null } = {}) {
  const chain = [];
  if (ntCfg()) chain.push(["NinjaTrader", () => ninjaTraderCandles(root, tf, limit, instrument)]);
  if (polygonCfg() && (polygon || polygonContract)) {
    const contract = polygonContract || frontContract(root);
    chain.push([`Polygon ${contract}`, () => polygonFuturesCandles(contract, tf, limit)]);
  }
  return chain;
}

// ---------- NinjaTrader (CME futures and the order book, from your own NinjaTrader 8) ----------
// The add-on (ninjatrader/QuantTerminalBridge.cs) answers on this computer only. A first chart can
// take a while: NinjaTrader may download its history first.
const NT_BARS_TIMEOUT_MS = Number(process.env.QT_NT_TIMEOUT_MS) || 35000;
const ntSilent = new Map(); // the same -> { at: when it was looked at, since: its last price's time when it has none any more, else 0 }
// Since when NinjaTrader is open but without prices (seconds), when that goes for every market looked
// at in the past minute; 0 otherwise.
function silentSince() {
  const seen = [...ntSilent.values()].filter((s) => Date.now() - s.at < 60000);
  return seen.length && seen.every((s) => s.since) ? Math.max(...seen.map((s) => s.since)) : 0;
}
const NT_LAST = new Map(); // root or named contract -> { name, demo } of the contract NinjaTrader charted last

// Where NinjaTrader can be asked: this computer's first, then your other copies' (the PC first).
function ntSources(k = ntCfg()) {
  if (!k) return [];
  return [
    ...(k.url ? [{ name: "this computer", url: k.url, headers: {}, local: true }] : []),
    ...(k.peers || []).map((x) => ({ name: x.name, url: x.url, headers: { "x-qt": "1", "x-qt-peer": x.token }, local: false, pc: !!x.pc, peer: true })),
  ];
}

// When each NinjaTrader last answered (any reply at all, even "still loading"). A NinjaTrader that
// answered in the past half minute is treated as on but busy when it's slow, not as off: while it
// loads a long history its replies can take a few seconds, and calling it off then made the button
// flip to BRIDGE OFF and every futures chart jump to Yahoo's delayed prices and back.
// "Connection refused" is different: NinjaTrader or its add-on is closed, so that counts as off at once.
const NT_GRACE_MS = Number(process.env.QT_NT_GRACE_MS) || 30000;
const ntHeard = new Map(); // url -> time it last answered
const heardRecently = (src) => Date.now() - (ntHeard.get(src.url) || 0) < NT_GRACE_MS;
// Whether any NinjaTrader answered in the past half minute.
export const ninjaTraderUp = () => ntSources().some(heardRecently);

async function ntAsk(src, pathname, params, timeoutMs = TIMEOUT_MS) {
  const who = src.local ? "NinjaTrader" : `NinjaTrader on ${src.name}`;
  let res;
  try {
    res = await fetch(`${src.url}${pathname}?${new URLSearchParams(params)}`, {
      headers: { Accept: "application/json", ...src.headers },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    const timeout = e.name === "TimeoutError";
    if (e.cause?.code === "ECONNREFUSED") ntHeard.delete(src.url); // closed: off now, not busy
    throw Object.assign(
      feedError(
        timeout
          ? `${who} didn't answer in time`
          : src.local
            ? "NinjaTrader isn't running, or its Quant Terminal add-on is off"
            : src.pc
              ? "Your PC isn't answering (off or asleep)"
              : `${src.name} isn't answering (off, asleep, or Quant Terminal not running there)`,
        timeout ? "timeout" : e.cause?.code,
      ),
      { unreachable: true, busy: timeout || e.cause?.code === "ECONNRESET" },
    );
  }
  // 502 and 403 from another computer: its NinjaTrader is off, or the link was turned off (404 from
  // another copy: a version from before it could share its NinjaTrader this way)
  const gone = res.status === 502 || res.status === 403 || (src.peer && res.status === 404);
  if (!gone) ntHeard.set(src.url, Date.now());
  let j = null;
  try {
    j = await res.json();
  } catch {
    /* no body */
  }
  if (!res.ok)
    throw Object.assign(feedError(`${who} says: ${String(j?.error || `error ${res.status}`).slice(0, 200)}`, res.status), {
      unreachable: gone,
      busy: res.status === 503 || res.status === 504, // the add-on is on, just loading
    });
  return j || {};
}

// With NinjaTrader on more than one computer, the one to use: the first whose NQ prices are coming
// in (a last trade in the past two minutes), else the first that has a price at all (one that's open
// but not logged in has none), else the first that answers. One NinjaTrader login streams to one
// computer at a time, so this follows whichever computer you're logged in on. Chosen again every 10
// seconds, and at once when the one in use stops answering.
const PICK_MS = Number(process.env.QT_NT_PICK_MS) || 10000;
const FRESH_MS = 120000;
let picked = { at: 0, key: "", src: null, up: false, live: false, others: [] };
let picking = null;
async function ntSource(again = false) {
  const list = ntSources();
  if (list.length <= 1) return list[0] || null;
  const key = list.map((s) => s.url).join(" ");
  if (!again && picked.key === key && Date.now() - picked.at < PICK_MS) return picked.src;
  picking ??= (async () => {
    const seen = await Promise.all(
      list.map(async (src) => {
        try {
          const q = await ntAsk(src, "/quote", { root: "NQ" }, 3000);
          const t = Number(q.time);
          const ms = t > 1e12 ? t : t * 1000;
          const priced = Number.isFinite(ms) && ms > 0;
          return { src, up: true, priced, fresh: priced && Date.now() - ms < FRESH_MS };
        } catch (e) {
          if (e.unreachable) return { src, up: false };
          return { src, up: true, fresh: false }; // it answers, without an NQ price yet
        }
      }),
    );
    const best = seen.find((x) => x.fresh) || seen.find((x) => x.priced) || seen.find((x) => x.up);
    picked = { at: Date.now(), key, src: (best || seen[0]).src, up: !!best, live: !!best?.fresh, others: seen.filter((x) => x.up && x !== best).map((x) => x.src) };
    return picked.src;
  })().finally(() => (picking = null));
  return picking;
}

async function ntGet(pathname, params, timeoutMs = TIMEOUT_MS, asks = ntAsk) {
  if (!ntCfg()) throw feedError("NinjaTrader isn't set up in data/feeds.json");
  const src = await ntSource();
  try {
    return await asks(src, pathname, params, timeoutMs);
  } catch (e) {
    // the computer in use stopped answering: another may have taken over
    if (!e.unreachable || ntSources().length < 2) throw e;
    const next = await ntSource(true);
    if (next.url === src.url) throw e;
    return asks(next, pathname, params, timeoutMs);
  }
}

// Wrong candles are caught and rebuilt from NinjaTrader's second candles (lib/candleguard.js) on the
// computer they come from. Another copy's answer says it was looked at there (`guard`); one from an
// older version there is looked at here.
// (`outside`: Yahoo's minute candles of the same contract, from lib/providers.js, which uses this file)
let outside = null;
export const setOutside = (fn) => (outside = fn);
// (`calm`: the background check loads days of history, so it lets the charts waiting for theirs go first)
let waiting = 0;
const calm = async (most = 300000) => {
  for (const end = Date.now() + most; waiting && Date.now() < end; ) await new Promise((r) => setTimeout(r, 250));
};
const guard = candleGuard({ outside: (name) => outside?.(name) ?? null, calm });
export const candleState = () => guard.status();
export const candleChecks = () => guard.checks();
// The minutes Yahoo lacks, from this computer's NinjaTrader, for your own delayed charts (not a guest's).
export const candleFills = (root) => (publicOnly() ? [] : guard.fills(root));
async function askBars(src, pathname, params, timeoutMs) {
  const ask = (p, q) => ntAsk(src, p, q, p === "/bars" ? NT_BARS_TIMEOUT_MS : 3000);
  return steady(params, timeoutMs, src.local ? ask : null, (ms) => ntAsk(src, pathname, params, ms), (j) => (j.guard ? j : guard.check(j, params, ask, { quote: src.local })), (q, ms) => ntAsk(src, pathname, q, ms));
}

// ---------- a NinjaTrader that's on, but slow for one market ----------
// On 1 January 2027 NinjaTrader took longer than half a minute over MNQ's history, while NQ, ES and gold
// came at once. Each time the chart was loaded from Yahoo instead, which lacks ten minutes of most nights
// (from 10:59 PM Chicago on index futures), and a moment later it was NinjaTrader's again. So the candles
// a chart got from NinjaTrader are remembered. When it doesn't answer in time, they're the chart's, with
// its newest candles put on the end, which it has at hand: a few of them are asked for twice a second.
// Without those, they only count while nothing was traded since.
const NT_QUICK_MS = Number(process.env.QT_NT_QUICK_MS) || Math.min(8000, NT_BARS_TIMEOUT_MS);
const REFRESH = 50; // an open chart's refresh asks for no more than these: NinjaTrader's answer or none
const KEEP = 6000; // candles of one chart
const good = new Map(); // a feed -> { instrument, rows, asked: the most asked for, rev, at }
const feedKey = (p) => `${p.instrument || p.root}|${p.type}|${p.value}|${p.merge || ""}`.toUpperCase();
const slowAt = new Map(); // a feed -> when its history last took too long
const overlaps = (rows, fresh) => rows.length && fresh.length && fresh[0][0] <= rows.at(-1)[0];
const joined = (rows, fresh) => (fresh[0][0] <= rows[0][0] ? fresh : [...rows.filter((r) => r[0] < fresh[0][0]), ...fresh]);
function keepGood(params, j) {
  const rows = Array.isArray(j.bars) ? j.bars.slice(-KEEP) : [];
  // (left out or carried on by Yahoo's: not NinjaTrader's own candles)
  if (!rows.length || j.guard?.bad || j.guard?.since || j.demo) return;
  const key = feedKey(params);
  const had = good.get(key);
  const asked = j.loading ? rows.length : Math.min(KEEP, Math.max(rows.length, Number(params.count) || 500));
  const rev = j.guard?.rev || null;
  const same = had && had.instrument === j.instrument;
  let next = { instrument: j.instrument, rows, asked, rev };
  if (same && asked < had.asked) {
    // a few new ones: they go on the end, unless candles between are missing
    if (overlaps(had.rows, rows)) next = { ...had, rows: joined(had.rows, rows).slice(-Math.max(had.asked, had.rows.length)) };
    else if (asked < had.asked * 0.6) return;
  }
  good.delete(key);
  good.set(key, { ...next, at: Date.now() });
  if (good.size > 60) good.delete(good.keys().next().value);
}
// The remembered candles for this chart, up to now, or null. `newest(params)`: NinjaTrader's answer for
// the last few. `ask`: to have all of it looked at again (this computer's own NinjaTrader).
// (`seen`: it just said it's on, only slow; otherwise it's asked, as it may have been closed since)
async function fromGood(had, params, ask, newest, seen) {
  const t = Date.now();
  const size = Number(params.value) * ({ second: 1, minute: 60 }[params.type] || 86400);
  const count = Number(params.count) || 500;
  const symbol = `CME:${String(params.root || params.instrument).toUpperCase().split(" ")[0]}1!`;
  const open = (from) => openSeconds(symbol, from, t / 1000, Infinity);
  let rows = had.rows;
  let rev = had.rev;
  const current = t - had.at < 15000 || open(had.at / 1000) === 0;
  const n = Math.ceil(open(rows.at(-1)[0]) / size) + 5;
  let j = null;
  if ((!current && n < count) || !seen)
    try {
      j = await newest({ ...params, count: String(Math.min(n, count)) }, current ? NT_QUICK_MS / 4 : NT_QUICK_MS);
    } catch (e) {
      if (e.unreachable && !e.busy) return null;
    }
  if (j?.bars?.length && j.instrument === had.instrument && overlaps(rows, j.bars)) {
    rows = joined(rows, j.bars);
    if (j.guard) rev = j.guard.rev || null;
    if (j.guard?.bad || j.guard?.since) return null;
  } else if (!current) return null;
  const out = { instrument: had.instrument, bars: rows.slice(-count) };
  if (ask) return guard.check(out, params, ask, { quote: false });
  // (another computer's: some were put right there since)
  return rev === had.rev ? { ...out, guard: { ok: true, ...(rev ? { rev } : {}) } } : null;
}
// Asks with `load(ms)`, has the answer looked at with `look`, and makes do with the remembered candles when
// NinjaTrader is on but has no answer, or not all of it yet (`loading`, from add-on 1.4.2 on).
async function steady(params, timeoutMs, ask, load, look, newest) {
  const count = Number(params.count) || 500;
  const key = feedKey(params);
  const had = count > REFRESH ? good.get(key) : null;
  const use = had && Math.max(had.asked, had.rows.length) >= count * 0.6 ? had : null;
  let failed = null;
  const busy = () => Object.assign(feedError("NinjaTrader is still loading this chart's history", 504), { busy: true, skipped: true });
  if (count > REFRESH) waiting++;
  try {
    // (slow a moment ago: it's still at that load, and another one on top wouldn't make it quicker)
    const ago = use ? Date.now() - (slowAt.get(key) || 0) : Infinity;
    if (ago < 30000) throw busy();
    const j = await load(use ? Math.min(timeoutMs, ago < 300000 ? NT_QUICK_MS / 4 : NT_QUICK_MS) : timeoutMs);
    const looked = await look(j);
    keepGood(params, looked);
    if (count > REFRESH && !j.loading) slowAt.delete(key);
    const n = looked?.bars?.length || 0;
    // (a chart in seconds has nothing but NinjaTrader's: a part of it is better than none)
    if (n ? !j.loading || n >= count * 0.6 || count <= REFRESH || (params.type === "second" && !use) : !use) return looked;
    failed = busy();
  } catch (e) {
    // closed, or switched off there: then there's nothing of NinjaTrader's to show
    if (!use || (e.unreachable && !e.busy)) throw e;
    failed = e;
    if (e.busy && !e.skipped) slowAt.set(key, Date.now());
  } finally {
    if (count > REFRESH) waiting--;
  }
  const again = use ? await fromGood(good.get(key) || use, params, ask, newest, !failed.skipped).catch(() => null) : null;
  if (again?.bars?.length) return again;
  throw failed;
}

// A chart's bars. While prices come in on one computer, that one is asked and no other: another's
// bars could end earlier. With none live (the market closed, say), a NinjaTrader that has nothing for
// this chart, or can't load it, doesn't leave it empty when your other computer's has it.
async function ntBars(params) {
  let bars = null;
  let failed = null;
  try {
    bars = await ntGet("/bars", params, NT_BARS_TIMEOUT_MS, askBars);
    if (bars.bars?.length) return bars;
  } catch (e) {
    failed = e;
  }
  const others = ntSources().length > 1 && !picked.live ? picked.others : [];
  for (const src of others) {
    const got = await askBars(src, "/bars", params, NT_BARS_TIMEOUT_MS).catch(() => null);
    if (got?.bars?.length) return got;
  }
  if (failed) throw failed;
  return bars;
}

const ntTarget = (root, instrument = null) => {
  if (instrument) return { instrument };
  const pin = ntCfg()?.contracts?.[root];
  return pin ? { instrument: String(pin) } : { root };
};

// Bars straight from NinjaTrader at the chart's own size (seconds, minutes, hours, days). Weekly,
// monthly and multi-day charts are built from its daily bars, the same way as every other source.
//
// NinjaTrader starts time bars at the session open (6pm New York) and stamps each with its close,
// which the add-on turns into a start time by taking off the bar's size. That's right except for
// a bar the session cut short: the 4-hour bar from 2pm New York closes at 5pm, after 3 hours, and
// would come out as starting at 1pm. So each bar is placed by its close (less a second) on the
// TradingView grid from the session open instead: 6pm, 10pm, 2am, 6am, 10am, 2pm for 4 hours.
export async function ninjaTraderCandles(root, tf, limit, instrument = null) {
  const { n, unit } = parseTf(tf);
  const native =
    unit === "s" ? ["second", n] : unit === "m" ? ["minute", n] : unit === "h" ? ["minute", n * 60] : unit === "D" && n === 1 ? ["day", 1] : null;
  const [type, value] = native || ["day", 1];
  const step = type === "second" ? value : type === "minute" ? value * 60 : 0; // an intraday bar's size
  const perBar = native ? 1 : unit === "W" ? 5 * n : unit === "M" ? 23 * n : n; // trading days in one bar
  const count = Math.min(limit * perBar + (native ? 0 : perBar + 5), 50000);
  const j = await ntBars({ ...ntTarget(root, instrument), type, value, count, merge: ntCfg().merge });
  if (j.instrument) NT_LAST.set(instrument || root, { name: String(j.instrument), demo: Boolean(j.demo) });
  const out = [];
  for (const r of Array.isArray(j.bars) ? j.bars : []) {
    if (!Array.isArray(r) || r.length < 5) continue;
    const [t, o, h, l, c, v] = r.map(Number);
    if (![t, o, h, l, c].every(Number.isFinite)) continue;
    out.push({ time: step ? t + step - 1 : t, open: o, high: h, low: l, close: c, volume: Number.isFinite(v) ? v : 0 });
  }
  // intraday: by the close, onto the session grid ("x" makes finish() always place them)
  const candles = step ? finish(out, "x", tf, limit, BAR_ANCHORS.cme) : finish(out, native ? tf : "1D", tf, limit);
  // what the guard found goes with them, out of sight of anything that reads them as a list
  const { since = 0, late = 0 } = j.guard || {};
  ntSilent.set(instrument || root, { at: Date.now(), since });
  return Object.defineProperties(candles, {
    guard: { value: j.guard && !j.guard.ok ? j.guard : null },
    rev: { value: j.guard?.rev || null },
    // NinjaTrader is open but has no prices: Yahoo's carry the chart on, the newest from `late`
    late: { value: late > 0 },
    last: { value: late || since || undefined },
  });
}

// Whether NinjaTrader's add-on is set up and answering right now, for the status button. Asked
// every few seconds by each open page, so the answer is kept for two seconds and pages asking at
// the same moment share one check. A NinjaTrader that answered in the past half minute and is only
// slow now (loading history) stays on, marked busy; one that refuses the connection is off at once.
const NT_HEALTH_MS = Number(process.env.QT_NT_HEALTH_MS) || 4000;
const NT_STATUS_MEMO_MS = Number(process.env.QT_NT_STATUS_MS ?? 2000);
let ntStatusMemo = { at: 0, value: null };
let ntStatusCheck = null;
const ntDemo = new Map(); // url -> whether its add-on is the demo bridge, from its last health answer
export async function ninjaTraderStatus() {
  if (!ntCfg()) return { setUp: false, connected: false };
  if (Date.now() - ntStatusMemo.at < NT_STATUS_MEMO_MS && ntStatusMemo.value) return ntStatusMemo.value;
  ntStatusCheck ??= (async () => {
    let value;
    const src = await ntSource();
    // "via": the other computer the prices come from, when it isn't this one
    const via = src && !src.local ? src.name : null;
    try {
      const h = await ntAsk(src, "/health", {}, NT_HEALTH_MS);
      ntDemo.set(src.url, Boolean(h.demo));
      const silent = h.demo ? 0 : silentSince();
      value = { setUp: true, connected: true, demo: Boolean(h.demo), via, ...(silent ? { pricesSince: silent } : {}) };
    } catch (e) {
      if (e.busy && heardRecently(src)) value = { setUp: true, connected: true, busy: true, demo: ntDemo.get(src.url) || false, via };
      else {
        value = { setUp: true, connected: false, reason: e.message };
        picked.at = 0; // look again next time
      }
    }
    ntStatusMemo = { at: Date.now(), value };
    return value;
  })().finally(() => (ntStatusCheck = null));
  return ntStatusCheck;
}

// This computer's own add-on: its health answer (with its version), or null when it isn't answering.
export async function localNinjaTrader() {
  const src = ntSources().find((s) => s.local);
  if (!src) return null;
  try {
    return await ntAsk(src, "/health", {}, NT_HEALTH_MS);
  } catch {
    return null;
  }
}

// The contract (and whether it's the demo bridge) behind the last NinjaTrader chart of a root or named contract.
export const ninjaTraderContract = (key) => NT_LAST.get(key) || null;

// This computer's own NinjaTrader only, for placing orders (lib/orders.js), and a market as it names it.
export const ordersNinjaTrader = () => ntFromFile(feedConfig())?.url || null;
export const orderTarget = (root, instrument = null) => ntTarget(root, instrument);

export const ninjaTraderQuote = (root, instrument = null) => ntGet("/quote", ntTarget(root, instrument));

export const ninjaTraderDepth = (root, levels = 10, instrument = null) => ntGet("/depth", { ...ntTarget(root, instrument), levels });

// Today's fills on your NinjaTrader accounts (the add-on from 1.2.0 on, read-only), from this
// computer's NinjaTrader and, once linked, your other computer's: { fills: [...], removed: [...] },
// each account's once. The trades you removed on one go to the other with it (`removed`, lib/trades.js). Throws when none answers, with status 404 when the only add-on answering is an older one.
// The copy that asks says which it is, and the cloud copy is refused (passToLocalNinjaTrader's caller
// in server.js): trades stay on your own computers.
export async function ninjaTraderFills(since, copy = "pc", removed = "") {
  const list = ntSources();
  if (!list.length) throw feedError("NinjaTrader isn't set up");
  const got = await Promise.allSettled(
    list.map((src) => ntAsk(src.local ? src : { ...src, headers: { ...src.headers, "x-qt-copy": copy, "x-qt-removed": removed } }, "/fills", { since: String(Math.floor(since)) }, 5000)),
  );
  const ok = got.filter((r) => r.status === "fulfilled" && Array.isArray(r.value.fills));
  if (!ok.length) throw got.map((r) => r.reason).find((e) => e?.status === 404) || got[0].reason || feedError("NinjaTrader isn't answering");
  return { fills: ok.flatMap((r) => r.value.fills), removed: ok.map((r) => r.value.removed).filter((x) => typeof x === "string") };
}

// ---------- OANDA (forex, metals, your account's other instruments) ----------
const OANDA_TF = { "1m": "M1", "5m": "M5", "15m": "M15", "30m": "M30", "1h": "H1", "4h": "H4", "1D": "D" };

export async function oandaCandles(instrument, tf, limit) {
  const k = oandaCfg();
  if (!k) throw new Error("No OANDA token in data/feeds.json");
  const base = nativeBase(tf, Object.keys(OANDA_TF));
  if (!base) throw new Error(`OANDA can't build a ${tf} chart`);
  const ratio = Math.max(1, Math.round(parseTf(tf).seconds / parseTf(base).seconds));
  const q = new URLSearchParams({
    price: "M",
    granularity: OANDA_TF[base],
    count: String(Math.min(limit * ratio + ratio, 5000)), // OANDA's most per request
  });
  // Daily bars start at UTC midnight, like every other source, rather than OANDA's 5pm New York.
  if (base === "1D") {
    q.set("dailyAlignment", "0");
    q.set("alignmentTimezone", "UTC");
  }
  const j = await getFeed(
    "OANDA",
    `${oandaHost()}/v3/instruments/${encodeURIComponent(instrument)}/candles?${q}`,
    { Authorization: `Bearer ${k.token}` },
  );
  const out = [];
  for (const c of j?.candles || []) {
    const t = Math.floor(Date.parse(c.time) / 1000);
    if (!Number.isFinite(t) || !c.mid) continue;
    out.push({ time: t, open: +c.mid.o, high: +c.mid.h, low: +c.mid.l, close: +c.mid.c, volume: c.volume || 0 });
  }
  return finish(out, base, tf, limit, BAR_ANCHORS.fx);
}

// Your OANDA key in front of the public sources for a forex pair or metal: EURUSD is EUR_USD there.
export function fxChain(pair, tf, limit) {
  if (!oandaCfg()) return [];
  const instrument = `${pair.slice(0, 3)}_${pair.slice(3)}`;
  return [["OANDA", () => oandaCandles(instrument, tf, limit)]];
}

// For `npm run doctor`: does each key you added work?
export function probes() {
  const out = {};
  const since = new Date(Date.now() - 10 * 86400e3).toISOString().slice(0, 10);
  const k = alpacaCfg();
  if (k)
    out["Alpaca (your key)"] = () =>
      getFeed(
        "Alpaca",
        `${ALPACA}/v2/stocks/bars?symbols=SPY&timeframe=1Day&limit=1&start=${since}&feed=${encodeURIComponent(k.feed || "iex")}`,
        {
          "APCA-API-KEY-ID": k.keyId,
          "APCA-API-SECRET-KEY": k.secretKey,
        },
      );
  if (polygonCfg())
    out["Polygon (your key)"] = () =>
      getFeed(
        "Polygon",
        `${POLYGON}/v2/aggs/ticker/SPY/range/1/day/${since}/${new Date().toISOString().slice(0, 10)}?limit=1`,
        {
          Authorization: `Bearer ${polygonCfg().apiKey}`,
        },
      );
  for (const src of ntSources()) out[src.local ? "NinjaTrader (your add-on)" : `NinjaTrader on ${src.name}`] = () => ntAsk(src, "/health", {});
  if (oandaCfg())
    out["OANDA (your key)"] = () =>
      getFeed("OANDA", `${oandaHost()}/v3/instruments/EUR_USD/candles?granularity=D&count=1`, {
        Authorization: `Bearer ${oandaCfg().token}`,
      });
  return out;
}

// Your other copies reading this computer's NinjaTrader (/api/peer/nt/...): the cloud copy and the
// laptop reading the PC's, the PC and the cloud copy reading the laptop's. This computer's own
// add-on only (never passed on again), read-only, with this computer's contract pins and history
// joining, so a chart looks the same on every link. Passes on what the add-on said.
const PASS_PATHS = new Set(["/health", "/bars", "/quote", "/depth", "/fills"]);
export async function passToLocalNinjaTrader(pathname, params) {
  if (!PASS_PATHS.has(pathname)) return { status: 404, body: { error: "Unknown path" } };
  const k = ntCfg();
  const src = ntSources(k).find((s) => s.local);
  if (!src) return { status: 502, body: { error: "no NinjaTrader of its own is set up there" } };
  const p = { ...params };
  const pin = p.root && k.contracts?.[String(p.root).toUpperCase()];
  if (pin && !p.instrument) {
    p.instrument = String(pin);
    delete p.root;
  }
  if (pathname === "/bars") p.merge = k.merge;
  const read = async (q, ms) => {
    let res;
    try {
      res = await fetch(`${src.url}${pathname}?${new URLSearchParams(q)}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(ms) });
    } catch (e) {
      if (e.name === "TimeoutError") return { status: 504, body: { error: "NinjaTrader didn't answer in time" } };
      return { status: 502, body: { error: "NinjaTrader isn't running there, or its Quant Terminal add-on is off" }, off: true };
    }
    try {
      return { status: res.status, body: JSON.parse(await res.text()) };
    } catch {
      return { status: res.status, body: { error: `NinjaTrader's add-on answered ${res.status}` } };
    }
  };
  if (pathname !== "/bars") return read(p, NT_BARS_TIMEOUT_MS + 5000);
  const ask = (path, q) => ntAsk(src, path, q, path === "/bars" ? NT_BARS_TIMEOUT_MS : 3000);
  const load = async (q, ms) => {
    const r = await read(q, ms);
    if (r.status === 200) return r.body;
    throw Object.assign(new Error(r.body.error), { answer: r, unreachable: Boolean(r.off), busy: !r.off });
  };
  try {
    return { status: 200, body: await steady(p, NT_BARS_TIMEOUT_MS + 5000, ask, (ms) => load(p, ms), (j) => guard.check(j, p, ask), load) };
  } catch (e) {
    return e.answer ? { status: e.answer.status, body: e.answer.body } : { status: e.status || 504, body: { error: e.message } };
  }
}
