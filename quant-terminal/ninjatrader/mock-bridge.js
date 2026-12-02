// A stand-in for the NinjaTrader add-on (QuantTerminalBridge.cs), for trying Quant Terminal's
// NinjaTrader connection without NinjaTrader. It answers the same requests on the same address,
// with MADE-UP prices: every answer says "demo": true and every chart says it's practice data.
//
//   node ninjatrader/mock-bridge.js            then start Quant Terminal as usual
//
// Don't run it while NinjaTrader's add-on is on: they share the port, so only one can run.
import http from "node:http";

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

function bar(root, start, step, now) {
  const tick = MARKETS[root][1];
  const end = Math.min(start + step, now + 1);
  const samples = 16;
  let o, h = -Infinity, l = Infinity, c;
  for (let k = 0; k < samples; k++) {
    const t = start + ((end - start) * k) / (samples - 1);
    const p = roundTo(price(root, Math.min(t, now)), tick);
    if (k === 0) o = p;
    h = Math.max(h, p);
    l = Math.min(l, p);
    c = p;
  }
  const volume = Math.round(50 + hash(start + root.length) * 400 * Math.sqrt(step / 60));
  return [start, clean(o), clean(h), clean(l), clean(c), volume];
}

// The whole of Saturday is closed, like CME's weekend.
const closed = (t) => new Date(t * 1000).getUTCDay() === 6;

function bars(root, type, value, count) {
  const now = Math.floor(Date.now() / 1000);
  const step = type === "day" ? 86400 : value * (type === "minute" ? 60 : 1);
  let start = Math.floor(now / step) * step;
  const out = [];
  while (out.length < count && start > now - step * count * 2) {
    if (!closed(start)) out.push(bar(root, start, step, now));
    start -= step;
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
