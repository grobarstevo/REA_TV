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
//            "others": NinjaTrader on your other computers (the laptop), each sharing its own
//            through scripts/share-ninjatrader.js over Tailscale: [{ "name": "laptop", "url":
//            "https://laptop.tail1234.ts.net:8443", "token": "..." }]. Settings > Live data adds
//            them from the code that script shows. "local": false when this computer has no
//            NinjaTrader of its own (the cloud copy). Your copies also read each other's own
//            NinjaTrader through each other while they're on (lib/peer.js peerNinjaTraders), ahead
//            of these: the PC and the laptop each other's, the cloud copy the PC's and the laptop's.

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
// localhost address. Another computer's comes through its share-ninjatrader relay, at a Tailscale
// address, with that relay's token.
const NT_URL = "http://127.0.0.1:8789";
export const OTHER_NT_URL = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net(:\d{2,5})?$/;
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
  // a computer also shared with a QTNT- code (scripts/share-ninjatrader.js) is read once, this way
  // (the same Tailscale name; the tests' copies all on 127.0.0.1 differ by port)
  const machine = (u) => (u.hostname === "127.0.0.1" ? u.host : u.hostname);
  const hosts = new Set(peers.map((x) => machine(new URL(x.url))));
  const others = (base?.others || []).filter((o) => !hosts.has(machine(new URL(o.url))));
  return { url: base?.url ?? null, others, contracts: base?.contracts || {}, merge: base?.merge || "plain", peers };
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
  const others = otherList(o.others);
  const contracts = o.contracts && typeof o.contracts === "object" ? o.contracts : {};
  const merge = ["plain", "adjusted", "none"].includes(o.merge) ? o.merge : "plain";
  const value = url || others.length ? { url, others, contracts, merge } : null;
  ntMemo.set(cfg, value);
  return value;
};
// The other computers' NinjaTrader, as saved: only Tailscale addresses with a proper token.
function otherList(list) {
  return (Array.isArray(list) ? list : [])
    .map((x) => ({ name: String(x?.name || "").replace(/[^A-Za-z0-9 ._-]/g, "").trim().slice(0, 40), url: String(x?.url || "").replace(/\/+$/, "").toLowerCase(), token: String(x?.token || "") }))
    .filter((x) => (OTHER_NT_URL.test(x.url) || (process.env.QT_NT_ALLOW_LOCAL_OTHERS === "1" && /^http:\/\/127\.0\.0\.1:\d+$/.test(x.url))) && /^[A-Za-z0-9_-]{32,128}$/.test(x.token))
    .map((x) => ({ ...x, name: x.name || x.url.replace(/^https:\/\//, "").split(".")[0] }));
}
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
const NT_LAST = new Map(); // root or named contract -> { name, demo } of the contract NinjaTrader charted last

// Where NinjaTrader can be asked: this computer's first, then your other computers' in the order
// you added them.
function ntSources(k = ntCfg()) {
  if (!k) return [];
  return [
    ...(k.url ? [{ name: "this computer", url: k.url, headers: {}, local: true }] : []),
    // your other copies (the PC first), then other computers sharing their NinjaTrader
    ...(k.peers || []).map((x) => ({ name: x.name, url: x.url, headers: { "x-qt": "1", "x-qt-peer": x.token }, local: false, pc: !!x.pc, peer: true })),
    ...k.others.map((o) => ({ name: o.name, url: o.url, headers: { "x-qt-bridge": o.token }, local: false })),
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
              : `${src.name} isn't answering (off, asleep, or not sharing its NinjaTrader)`,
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
// in (a last trade in the past two minutes), else the first that answers. One NinjaTrader login
// streams to one computer at a time, so this follows whichever computer you're logged in on.
// Chosen again every 10 seconds, and at once when the one in use stops answering.
const PICK_MS = Number(process.env.QT_NT_PICK_MS) || 10000;
const FRESH_MS = 120000;
let picked = { at: 0, key: "", src: null, up: false };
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
          return { src, up: true, fresh: Number.isFinite(ms) && ms > 0 && Date.now() - ms < FRESH_MS };
        } catch (e) {
          if (e.unreachable) return { src, up: false };
          return { src, up: true, fresh: false }; // it answers, without an NQ price yet
        }
      }),
    );
    const best = seen.find((x) => x.fresh) || seen.find((x) => x.up);
    picked = { at: Date.now(), key, src: (best || seen[0]).src, up: !!best };
    return picked.src;
  })().finally(() => (picking = null));
  return picking;
}

async function ntGet(pathname, params, timeoutMs = TIMEOUT_MS) {
  if (!ntCfg()) throw feedError("NinjaTrader isn't set up in data/feeds.json");
  const src = await ntSource();
  try {
    return await ntAsk(src, pathname, params, timeoutMs);
  } catch (e) {
    // the computer in use stopped answering: another may have taken over
    if (!e.unreachable || ntSources().length < 2) throw e;
    const next = await ntSource(true);
    if (next === src) throw e;
    return ntAsk(next, pathname, params, timeoutMs);
  }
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
  const j = await ntGet("/bars", { ...ntTarget(root, instrument), type, value, count, merge: ntCfg().merge }, NT_BARS_TIMEOUT_MS);
  if (j.instrument) NT_LAST.set(instrument || root, { name: String(j.instrument), demo: Boolean(j.demo) });
  const out = [];
  for (const r of Array.isArray(j.bars) ? j.bars : []) {
    if (!Array.isArray(r) || r.length < 5) continue;
    const [t, o, h, l, c, v] = r.map(Number);
    if (![t, o, h, l, c].every(Number.isFinite)) continue;
    out.push({ time: step ? t + step - 1 : t, open: o, high: h, low: l, close: c, volume: Number.isFinite(v) ? v : 0 });
  }
  // intraday: by the close, onto the session grid ("x" makes finish() always place them)
  return step ? finish(out, "x", tf, limit, BAR_ANCHORS.cme) : finish(out, native ? tf : "1D", tf, limit);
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
      value = { setUp: true, connected: true, demo: Boolean(h.demo), via };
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

export const ninjaTraderQuote = (root, instrument = null) => ntGet("/quote", ntTarget(root, instrument));

export const ninjaTraderDepth = (root, levels = 10, instrument = null) => ntGet("/depth", { ...ntTarget(root, instrument), levels });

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

// ---------- NinjaTrader on your other computers (Settings > Live data) ----------
// A computer sharing its NinjaTrader (scripts/share-ninjatrader.js) shows a code: "QTNT-" and its
// name, address and token. Kept in data/feeds.json, never shown again (names and addresses only).
export function parseShareCode(code) {
  const m = /QTNT-([A-Za-z0-9_-]+)/.exec(String(code || "").replace(/\s+/g, ""));
  let j = null;
  try {
    j = m && JSON.parse(Buffer.from(m[1], "base64url").toString("utf8"));
  } catch {
    /* not one */
  }
  const [o] = otherList(j ? [{ name: j.n, url: j.u, token: j.t }] : []);
  if (!o) throw Object.assign(new Error("That isn't a code from share-ninjatrader. Copy the whole line starting QTNT- from that computer."), { status: 400 });
  return o;
}

// The file as it is, for changing part of it: nothing there is {}, but one that can't be read is an
// error, so a change can't write over your keys with an empty file.
const rawFeeds = () => {
  try {
    return readJson(FEEDS_FILE) || {};
  } catch (e) {
    if (e.code === "ENOENT") return {};
    throw e;
  }
};
function writeOthers(change) {
  const raw = rawFeeds();
  const nt = raw.ninjatrader === true ? {} : { ...(raw.ninjatrader || {}) };
  nt.others = change(otherList(nt.others));
  if (!nt.others.length) delete nt.others;
  // a computer with no NinjaTrader of its own and no others: nothing left to use
  if (nt.local === false && !nt.others) delete raw.ninjatrader;
  else raw.ninjatrader = nt;
  fs.mkdirSync(path.dirname(FEEDS_FILE), { recursive: true });
  const tmp = `${FEEDS_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(raw, null, 2));
  fs.renameSync(tmp, FEEDS_FILE);
  picked.at = 0;
}

// Names and addresses only, with whether each answers now.
export async function otherNinjaTraders() {
  const k = ntCfg();
  return Promise.all(
    (k?.others || []).map(async (o) => {
      const src = ntSources().find((s) => s.url === o.url);
      try {
        await ntAsk(src, "/health", {}, 4000);
        return { name: o.name, url: o.url, answering: true };
      } catch (e) {
        return { name: o.name, url: o.url, answering: false, reason: e.message };
      }
    }),
  );
}

export async function addOtherNinjaTrader(code) {
  const o = parseShareCode(code);
  const src = { name: o.name, url: o.url, headers: { "x-qt-bridge": o.token }, local: false };
  let answering = true;
  try {
    await ntAsk(src, "/health", {}, 6000);
  } catch (e) {
    if (e.status === 403) throw Object.assign(new Error(`${o.name} refused that code. Run share-ninjatrader there again and copy the code it shows now.`), { status: 400 });
    answering = false; // off or asleep: saved all the same, it's used when it answers
  }
  writeOthers((list) => [...list.filter((x) => x.url !== o.url), o]);
  return { name: o.name, url: o.url, answering };
}

export function removeOtherNinjaTrader(url) {
  writeOthers((list) => list.filter((x) => x.url !== String(url).toLowerCase()));
  return { ok: true };
}

// For the cloud copy: your PC's list, the cloud copy having no NinjaTrader of its own.
export const othersForPeer = () => ntCfg()?.others || [];

// Your other copies reading this computer's NinjaTrader (/api/peer/nt/...): the cloud copy and the
// laptop reading the PC's, the PC and the cloud copy reading the laptop's. This computer's own
// add-on only (never passed on again), read-only, with this computer's contract pins and history
// joining, so a chart looks the same on every link. Passes on what the add-on said.
const PASS_PATHS = new Set(["/health", "/bars", "/quote", "/depth"]);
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
  let res;
  try {
    res = await fetch(`${src.url}${pathname}?${new URLSearchParams(p)}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(NT_BARS_TIMEOUT_MS + 5000),
    });
  } catch (e) {
    if (e.name === "TimeoutError") return { status: 504, body: { error: "NinjaTrader didn't answer in time" } };
    return { status: 502, body: { error: "NinjaTrader isn't running there, or its Quant Terminal add-on is off" } };
  }
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { error: `NinjaTrader's add-on answered ${res.status}` };
  }
  return { status: res.status, body };
}
export function adoptOthers(list) {
  const next = otherList(list);
  const raw = rawFeeds();
  const now = otherList(raw.ninjatrader?.others);
  if (JSON.stringify(now) === JSON.stringify(next)) return false;
  if (!raw.ninjatrader) {
    if (!next.length) return false;
    raw.ninjatrader = { local: false };
    fs.mkdirSync(path.dirname(FEEDS_FILE), { recursive: true });
    fs.writeFileSync(FEEDS_FILE, JSON.stringify(raw, null, 2));
  }
  writeOthers(() => next);
  return true;
}
