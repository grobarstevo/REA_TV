// A stand-in for the NinjaTrader add-on (QuantTerminalBridge.cs), for trying Quant Terminal's
// NinjaTrader connection without NinjaTrader. It answers the same requests on the same address,
// with MADE-UP prices: every answer says "demo": true and every chart says it's practice data.
//
//   node ninjatrader/mock-bridge.js            then start Quant Terminal as usual
//
// Don't run it while NinjaTrader's add-on is on: they share the port, so only one can run.
import http from "node:http";
import { readSwitch } from "../lib/orders.js";
import { BAR_ANCHORS, nyOffsetSeconds, sessionStart } from "../public/lib/sessions.js";

const PORT = Number(process.env.QT_NT_PORT) || 8789;

// A made-up starting price for each market (not where it really trades), and its real tick size.
const MARKETS = {
  NQ: [21000, 0.25], MNQ: [21000, 0.25], ES: [6000, 0.25], MES: [6000, 0.25],
  YM: [44000, 1], MYM: [44000, 1], RTY: [2350, 0.1], M2K: [2350, 0.1],
  CL: [70, 0.01], MCL: [70, 0.01], NG: [3.2, 0.001], GC: [2650, 0.1], MGC: [2650, 0.1],
  SI: [31, 0.005], HG: [4.2, 0.0005], ZN: [110, 0.015625], ZB: [117, 0.03125],
  "6E": [1.08, 0.00005], "6B": [1.27, 0.0001],
};

// Deterministic noise, so every timeframe of a market tells the same made-up story.
const hash = (n) => {
  let x = Math.imul((n | 0) ^ 0x9e3779b9, 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
};
function price(root, t) {
  const [base] = MARKETS[root];
  const s = root.charCodeAt(0) * 7 + root.length * 131;
  const wave =
    0.03 * Math.sin(t / 600000 + s) + 0.008 * Math.sin(t / 37000 + s) + 0.003 * Math.sin(t / 2900 + s) + 0.0012 * Math.sin(t / 170 + s);
  const jitter = (hash(Math.floor(t / 5) + s) - 0.5) * 0.0008;
  return base * (1 + wave + jitter);
}
const roundTo = (p, tick) => Math.round(p / tick) * tick;
const clean = (p) => Number(p.toFixed(6));

// One bar from `from` to `to` (seconds), sent with the time `stamp`.
function bar(root, stamp, from, to, now) {
  const tick = MARKETS[root][1];
  const end = Math.min(to, now + 1);
  const samples = 16;
  let o, h = -Infinity, l = Infinity, c;
  for (let k = 0; k < samples; k++) {
    const t = from + ((end - from) * k) / (samples - 1);
    const p = roundTo(price(root, Math.min(t, now)), tick);
    if (k === 0) o = p;
    h = Math.max(h, p);
    l = Math.min(l, p);
    c = p;
  }
  const volume = Math.round(50 + hash(from + root.length) * 400 * Math.sqrt((to - from) / 60));
  return [stamp, clean(o), clean(h), clean(l), clean(c), volume];
}

// CME's hours, as NinjaTrader's trading hours template has them: 6pm to 5pm New York, Sunday
// evening to Friday afternoon (holidays left out). A session starting Friday or Saturday evening
// doesn't trade.
const CME = BAR_ANCHORS.cme;
const SESSION = 23 * 3600;
const trades = (s) => new Date((s + nyOffsetSeconds(s)) * 1000).getUTCDay() <= 4;

// Bars as the add-on sends them. NinjaTrader starts time bars at the session open and stamps each
// with its close; the session's last bar is cut short at 5pm New York (13:00 to 16:00 Chicago on a
// 4-hour chart) and still stamped with its close. The add-on sends the close less the bar's size.
// Daily bars carry the trading date (the date the session closes) at UTC midnight.
function bars(root, type, value, count) {
  const now = Math.floor(Date.now() / 1000);
  const step = type === "day" ? 0 : value * (type === "minute" ? 60 : 1);
  const out = []; // newest first
  let s = sessionStart(now, CME);
  for (let guard = 0; out.length < count && guard < 15000; guard++, s = sessionStart(s - 1, CME)) {
    if (s > now || !trades(s)) continue;
    const close = s + SESSION;
    if (!step) {
      const d = new Date((close + nyOffsetSeconds(close)) * 1000);
      out.push(bar(root, Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 1000, s, close, now));
      continue;
    }
    const total = Math.ceil((Math.min(close, now + 1) - s) / step);
    const first = Math.max(0, total - (count - out.length));
    for (let k = total - 1; k >= first; k--) {
      const from = s + k * step;
      const to = Math.min(from + step, close);
      out.push(bar(root, to - step, from, to, now));
    }
  }
  return out.reverse();
}

// The wrong minute candles of 31 December 2026, for testing the candle guard (lib/candleguard.js):
//   GET /demo-fault?kind=minutes&since=<seconds>&ahead=<seconds>[&seconds=off]
// Minute candles stop at `since`, an empty one and then a single one follow, stamped `ahead` seconds
// in the future, with junk prices, and every new trade goes into it. Second candles stay right
// (seconds=off: they can't be had). kind=off ends it.
let fault = null;
const answered = (root, type, value, count) => {
  if (!fault || type === "second") return bars(root, type, value, count);
  // the last ones of the wrong series: so further back than with right ones
  const more = type === "minute" ? Math.ceil(Math.max(0, Date.now() / 1000 - fault.since) / (value * 60)) : 0;
  return faulty(root, type, value, bars(root, type, value, count + more)).slice(-count);
};
function faulty(root, type, value, rows) {
  const now = Math.floor(Date.now() / 1000);
  const junk = price(root, now) * (root === "GC" ? -0.16 : 1.011);
  const spoil = (b) => [b[0], b[1], Math.max(b[2], junk), Math.min(b[3], junk), b[4], b[5]];
  if (type === "day") return [...rows.slice(0, -1), spoil(rows.at(-1))].map((b) => b.map(clean));
  const step = value * 60;
  const good = rows.filter((b) => b[0] + step <= fault.since);
  const t = sessionStart(now, CME) + Math.floor((now + fault.ahead - sessionStart(now, CME)) / step) * step;
  const last = roundTo(price(root, now), MARKETS[root][1]);
  const flat = good.at(-1)?.[4] ?? last;
  return [...good, [t - step, flat, flat, flat, flat, 0], spoil([t, last, last, last, last, 98765])].map((b) => b.map(clean));
}

function quote(root) {
  const tick = MARKETS[root][1];
  const now = Date.now() / 1000;
  const last = roundTo(price(root, now), tick);
  return {
    last: clean(last),
    lastSize: 1 + Math.floor(hash(Math.floor(now)) * 5),
    bid: clean(last),
    bidSize: 5 + Math.floor(hash(Math.floor(now) + 1) * 40),
    ask: clean(last + tick),
    askSize: 5 + Math.floor(hash(Math.floor(now) + 2) * 40),
    time: Math.floor(now),
  };
}

function depth(root, levels) {
  const tick = MARKETS[root][1];
  const q = quote(root);
  const sec = Math.floor(Date.now() / 500);
  const side = (from, dir, salt) =>
    Array.from({ length: levels }, (_, i) => [
      clean(from + dir * i * tick),
      3 + Math.floor(hash(sec * 31 + i * 7 + salt) * 60) + (i === 4 ? 80 : 0),
    ]);
  return { bids: side(q.bid, -1, 1), asks: side(q.ask, 1, 2), ...q };
}

const contract = (root) => {
  const d = new Date();
  const m = [3, 6, 9, 12].find((x) => x > d.getUTCMonth() + 1) || 3;
  const y = (m === 3 && d.getUTCMonth() + 1 >= 12 ? d.getUTCFullYear() + 1 : d.getUTCFullYear()) % 100;
  return `${root} ${String(m).padStart(2, "0")}-${String(y).padStart(2, "0")} (DEMO)`;
};

const nameOf = (q, root) => (q.get("instrument") ? `${q.get("instrument").trim().toUpperCase()} (DEMO)` : contract(root));

function rootOf(q) {
  const named = (q.get("instrument") || "").trim().toUpperCase().split(" ")[0];
  const root = named || (q.get("root") || "").trim().toUpperCase();
  if (!MARKETS[root]) {
    const e = new Error(root ? `The demo bridge has no ${root}` : "Give root=NQ or instrument=NQ 03-27");
    e.status = root ? 404 : 400;
    throw e;
  }
  return root;
}

// Made-up trades on four made-up accounts, as a copier leaves them: one every 40 minutes of the past
// day while futures are open, in and out at the made-up prices, on "Demo-1" first and the copies
// a moment later (two of them on the micro).
function fills(since) {
  const now = Date.now();
  const out = [];
  for (let k = Math.ceil(since / 2400e3); k * 2400e3 < now; k++) {
    const t0 = k * 2400e3;
    const s = sessionStart(t0 / 1000, CME);
    if (!trades(s) || t0 / 1000 > s + SESSION - 1800) continue;
    const root = hash(k) < 0.6 ? "NQ" : "GC";
    const micro = root === "NQ" ? "MNQ" : "MGC";
    const long = hash(k + 7) < 0.5;
    const held = (4 + Math.floor(hash(k + 3) * 14)) * 60e3;
    ["Demo-1", "Demo-2", "Demo-3", "Demo-4"].forEach((account, i) => {
      const r = i < 2 ? root : micro;
      const add = (what, t, side, qty) =>
        t < now && t >= since && out.push({ id: `${k}-${account}-${what}`, account, sim: true, instrument: contract(r).replace(" (DEMO)", ""), side, qty, price: clean(roundTo(price(root, t / 1000), MARKETS[root][1])), time: t });
      add("in", t0 + i * 350, long ? "B" : "S", 2);
      add("half", t0 + held * 0.6 + i * 350, long ? "S" : "B", 1);
      add("out", t0 + held + i * 350, long ? "S" : "B", 1);
    });
  }
  return out;
}

// Practice orders on made-up accounts ("Demo-Real" stands in for a real one), with the add-on's own
// rules (QtOrders in QuantTerminalBridge.cs). Nothing here can reach a broker.
const DEMO = new Map(["Sim101", "Sim102", "Demo-Real"].map((n) => [n, { name: n, sim: n.startsWith("Sim"), held: new Map(), orders: [] }]));
const ATMS = ["NQ 20-40", "Runner"];
const sentIds = new Map();
let refNo = 0;
const lastOf = (instrument) => quote(instrument.split(" ")[0]).last;
function fillAt(a, o, price) {
  const h = a.held.get(o.instrument) || { qty: 0, avg: 0 };
  const s = o.side === "B" ? o.qty : -o.qty,
    next = h.qty + s;
  const avg = !next ? 0 : Math.sign(next) !== Math.sign(h.qty) ? price : Math.abs(next) > Math.abs(h.qty) ? (h.avg * Math.abs(h.qty) + price * o.qty) / Math.abs(next) : h.avg;
  if (next) a.held.set(o.instrument, { qty: next, avg: clean(avg) });
  else a.held.delete(o.instrument);
  Object.assign(o, { state: "Filled", filled: o.qty, avg: price });
}
function work() {
  for (const a of DEMO.values())
    for (const o of a.orders.filter((x) => x.state === "Working" || x.state === "Accepted")) {
      const p = lastOf(o.instrument),
        up = o.side === "B";
      if (o.type === "Limit" ? (up ? p <= o.limit : p >= o.limit) : up ? p >= o.stop : p <= o.stop) fillAt(a, o, o.type === "Limit" ? o.limit : p);
    }
}
const resting = (a) => a.orders.filter((o) => o.state === "Working" || o.state === "Accepted");
function trade(method, path, q, key) {
  const no = (status, error) => ({ status, body: { error } });
  const s = readSwitch();
  if (!s) return no(403, "Placing orders is off");
  if (key !== s.key) return no(403, "Wrong key");
  if (method !== (path === "/orders" ? "GET" : "POST")) return no(405, "Wrong method");
  work();
  const name = () => (q.get("instrument") ? q.get("instrument").toUpperCase() : contract(rootOf(q)).replace(" (DEMO)", ""));
  if (path === "/orders") {
    const seen = q.get("root") || q.get("instrument") ? { quote: { instrument: name(), tick: MARKETS[rootOf(q)][1], live: true, ...quote(rootOf(q)) } } : {};
    return {
      status: 200,
      body: {
        on: true, demo: true, paused: s.paused, ...seen, atms: ATMS,
        accounts: s.accounts.map((x) => {
          const a = DEMO.get(x.name);
          const value = (i) => ({ NQ: 20, MNQ: 2, ES: 50, MES: 5, GC: 100, MGC: 10 })[i.split(" ")[0]] || 1;
          return {
            name: x.name, sim: a ? a.sim : false, max: x.max, connected: !!a,
            positions: a ? [...a.held].map(([instrument, h]) => ({ instrument, qty: h.qty, avg: h.avg, pnl: clean((lastOf(instrument) - h.avg) * h.qty * value(instrument)) })) : [],
            orders: a ? resting(a).map(({ id, avg, ...o }) => o) : [],
          };
        }),
        sent: [...sentIds.values()].map(({ account, o }) => ({ id: o.id, account, state: o.state, filled: o.filled, avg: o.avg })),
      },
    };
  }
  const entry = s.accounts.find((x) => x.name === q.get("account"));
  if (!entry) return no(403, "Orders aren't turned on for that account");
  const a = DEMO.get(entry.name);
  if (!a) return no(409, "NinjaTrader doesn't have that account right now. Is its connection on?");
  if (path === "/cancel") {
    const o = resting(a).find((x) => x.ref === q.get("ref"));
    if (!o) return no(404, "That order isn't working any more");
    o.state = "Cancelled";
    return { status: 200, body: { asked: 1 } };
  }
  if (path === "/flatten") {
    // a market (root=NQ) is every month of it, as in the add-on
    const mine = (i) => q.get("all") === "1" || (q.get("instrument") ? i === name() : i.split(" ")[0] === rootOf(q));
    let n = 0;
    for (const o of resting(a)) if (mine(o.instrument)) (n++, (o.state = "Cancelled"));
    for (const i of [...a.held.keys()]) if (mine(i)) (n++, a.held.delete(i));
    return { status: 200, body: { asked: n } };
  }
  if (s.paused) return no(409, "New orders are paused");
  if (!a.sim && !entry.live) return no(403, "That is a real account, and it's only turned on for simulation");
  const id = q.get("id"),
    qty = Number(q.get("qty")),
    side = q.get("side"),
    type = q.get("type"),
    instrument = name(),
    p = lastOf(instrument),
    tick = MARKETS[rootOf(q)][1];
  if (sentIds.has(id)) return no(409, "That order was already sent once");
  if (Math.abs(Date.now() - Number(q.get("at"))) > 3000) return no(409, "That order came too late, so it wasn't sent");
  if (Math.abs(Number(q.get("seen")) - p) > p * 0.001) return no(409, `The price moved: your chart showed ${q.get("seen")} and it's ${p}. Nothing was sent`);
  const price = type === "market" ? 0 : clean(roundTo(Number(q.get("price")), tick));
  if (price && Math.abs(price - p) > p * 0.03) return no(400, "That price is more than 3% away from the market. Nothing was sent");
  if (type === "stop" && (side === "B" ? price <= p : price >= p)) return no(400, side === "B" ? "A buy stop goes above the price. Nothing was sent" : "A sell stop goes below the price. Nothing was sent");
  const held = a.held.get(instrument)?.qty || 0;
  const rest = resting(a).filter((o) => o.instrument === instrument && o.side === side).reduce((n, o) => n + o.qty, 0);
  if ((side === "B" ? held : -held) + rest + qty > entry.max) return no(409, `That would go over your limit of ${entry.max} on this account. Nothing was sent`);
  const o = { ref: `o${++refNo}`, id, instrument, side, type: { market: "Market", limit: "Limit", stop: "StopMarket" }[type], qty, filled: 0, limit: type === "limit" ? price : 0, stop: type === "stop" ? price : 0, state: "Working", name: q.get("atm") ? "Entry" : "Quant Terminal", avg: 0 };
  a.orders.push(o);
  sentIds.set(id, { account: a.name, o });
  if (type === "market") fillAt(a, o, side === "B" ? quote(rootOf(q)).ask : quote(rootOf(q)).bid);
  return { status: 200, body: { sent: true, order: { id, account: a.name, state: o.state, filled: o.filled, avg: o.avg } } };
}

const int = (v, d, lo, hi) => Math.max(lo, Math.min(hi, Number.parseInt(v, 10) || d));

const server = http.createServer((req, res) => {
  const send = (status, body) => {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify(body));
  };
  // The same checks as the real add-on: this computer by name, no web pages.
  const host = String(req.headers.host || "").toLowerCase();
  if (host !== `127.0.0.1:${PORT}` && host !== `localhost:${PORT}`) return send(403, { error: `Requests must be addressed to 127.0.0.1:${PORT}` });
  if (req.headers.origin) return send(403, { error: "Web pages can't read this service" });
  const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const q = u.searchParams;
  if (req.method !== "GET" && !["/order", "/cancel", "/flatten"].includes(u.pathname)) return send(405, { error: "Only GET requests" });
  try {
    if (u.pathname === "/accounts") return send(200, { demo: true, accounts: [...DEMO.values()].map(({ name, sim }) => ({ name, sim })) });
    if (["/orders", "/order", "/cancel", "/flatten"].includes(u.pathname)) {
      const r = trade(req.method, u.pathname, q, req.headers["x-qt-orders"]);
      return send(r.status, r.body);
    }
    if (u.pathname === "/health") return send(200, { ok: true, app: "QuantTerminalBridge", version: "demo", demo: true, timeZone: "UTC" });
    if (u.pathname === "/bars") {
      const root = rootOf(q);
      const type = (q.get("type") || "minute").toLowerCase();
      if (!["second", "minute", "day"].includes(type)) return send(400, { error: "type must be second, minute or day" });
      if (type === "second" && fault?.seconds === "off") return send(502, { error: "The demo fault: no second candles" });
      const value = type === "day" ? 1 : int(q.get("value"), 1, 1, 10080);
      return send(200, { instrument: nameOf(q, root), type, value, demo: true, bars: answered(root, type, value, int(q.get("count"), 500, 1, 50000)) });
    }
    if (u.pathname === "/demo-fault") {
      fault = q.get("kind") === "minutes" ? { since: Number(q.get("since")), ahead: Number(q.get("ahead")) || 22500, seconds: q.get("seconds") } : null;
      return send(200, { demo: true, fault });
    }
    if (u.pathname === "/quote") {
      const root = rootOf(q);
      return send(200, { instrument: nameOf(q, root), demo: true, ...quote(root) });
    }
    if (u.pathname === "/depth") {
      const root = rootOf(q);
      return send(200, { instrument: nameOf(q, root), tickSize: MARKETS[root][1], demo: true, ...depth(root, int(q.get("levels"), 10, 1, 50)) });
    }
    if (u.pathname === "/fills") return send(200, { demo: true, fills: fills(Number(q.get("since")) || 0) });
    return send(404, { error: `Unknown path ${u.pathname}` });
  } catch (e) {
    return send(e.status || 500, { error: e.message });
  }
});

server.on("error", (e) => {
  console.error(e.code === "EADDRINUSE" ? `Port ${PORT} is busy: is NinjaTrader's add-on (or another demo bridge) already running?` : e.message);
  process.exit(1);
});
server.listen(PORT, "127.0.0.1", () => {
  console.log(`Demo NinjaTrader bridge on http://127.0.0.1:${PORT}. Prices are MADE UP, for testing only. Ctrl+C stops it.`);
});
