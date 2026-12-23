// A stand-in for the NinjaTrader add-on (QuantTerminalBridge.cs), for trying Quant Terminal's
// NinjaTrader connection without NinjaTrader. It answers the same requests on the same address,
// with MADE-UP prices: every answer says "demo": true and every chart says it's practice data.
//
//   node ninjatrader/mock-bridge.js            then start Quant Terminal as usual
//
// Don't run it while NinjaTrader's add-on is on: they share the port, so only one can run.
import http from "node:http";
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

const int = (v, d, lo, hi) => Math.max(lo, Math.min(hi, Number.parseInt(v, 10) || d));

const server = http.createServer((req, res) => {
  const send = (status, body) => {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify(body));
  };
  // The same checks as the real add-on: this computer by name, no web pages, GET only.
  const host = String(req.headers.host || "").toLowerCase();
  if (host !== `127.0.0.1:${PORT}` && host !== `localhost:${PORT}`) return send(403, { error: `Requests must be addressed to 127.0.0.1:${PORT}` });
  if (req.headers.origin) return send(403, { error: "Web pages can't read this service" });
  if (req.method !== "GET") return send(405, { error: "Only GET requests" });
  const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const q = u.searchParams;
  try {
    if (u.pathname === "/health") return send(200, { ok: true, app: "QuantTerminalBridge", version: "demo", demo: true, timeZone: "UTC" });
    if (u.pathname === "/bars") {
      const root = rootOf(q);
      const type = (q.get("type") || "minute").toLowerCase();
      if (!["second", "minute", "day"].includes(type)) return send(400, { error: "type must be second, minute or day" });
      const value = type === "day" ? 1 : int(q.get("value"), 1, 1, 10080);
      return send(200, { instrument: nameOf(q, root), type, value, demo: true, bars: bars(root, type, value, int(q.get("count"), 500, 1, 50000)) });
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
