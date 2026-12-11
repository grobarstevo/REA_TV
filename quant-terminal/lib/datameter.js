// How much the cloud copy has sent out this month, so it stays within Google Cloud's free allowance.
//
// Google's always-free server includes 1 GB a month of data sent out to the internet; past that,
// Google bills it (about 12 cents a GB). Everything the cloud copy sends goes out that way: your
// charts on the public link, your friends' charts, and its requests to the PC. So it counts what
// the server's network card has sent (Linux keeps that count in /proc/net/dev, from the last
// start of the server; Google counts the same thing), month by month in Pacific time, as Google's
// billing does. Near the allowance, every page on this link (yours and your friends') asks less
// often until the 1st (see /api/bridge "saver", app.js every()):
//   from 800 MB (by default)  live futures every 5 seconds instead of twice a second, the rest every 30
//   from 920 MB               live futures every 30 seconds, the rest every minute
//   from 970 MB               everything every 5 minutes, so the last 30 MB are only for opening it
//
// Counted from when this version first runs; before that, from the server's own count since it
// started, if it started this month, or a fair share of it otherwise.
//
// data/data-sent.json  { month: "2026-12", used: <bytes>, last: { ens4: <bytes> }, at }
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./store.js";

const FILE = path.join(DATA_DIR, "data-sent.json");
const NETDEV = process.env.QT_NETDEV_FILE || "/proc/net/dev";
const UPTIME = process.env.QT_UPTIME_FILE || "/proc/uptime";
export const BUDGET = (Number(process.env.QT_DATA_BUDGET_MB) || 800) * 1e6;
const LAST_STRETCH = 120e6; // from BUDGET + this, slower still
const LAST_FEW = 170e6; // and from here, hardly anything
const EVERY_MS = Number(process.env.QT_DATA_EVERY_MS) || 60000;
// Not the network card itself: this computer talking to itself, Tailscale's tunnel (its traffic
// goes out through the card, so it's counted there), and containers' virtual cards.
const NOT_A_CARD = /^(lo|tailscale|docker|veth|br-|virbr|cni|flannel)/;

// The bytes each network card has sent, from /proc/net/dev.
export function cardsSent(text) {
  const out = {};
  for (const line of String(text || "").split("\n")) {
    const m = /^\s*([^:\s]+):\s*(.*)$/.exec(line);
    if (!m || NOT_A_CARD.test(m[1])) continue;
    const f = m[2].trim().split(/\s+/).map(Number);
    if (f.length >= 9 && Number.isFinite(f[8])) out[m[1]] = f[8]; // the 9th number is bytes sent
  }
  return out;
}

// The billing month, in Pacific time: "2026-12".
export function monthOf(ms) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit" }).formatToParts(new Date(ms));
  return `${parts.find((p) => p.type === "year").value}-${parts.find((p) => p.type === "month").value}`;
}
const monthStart = (month) => {
  // the 1st at midnight Pacific: 07:00 or 08:00 UTC, so the later one, to be safe
  const [y, m] = month.split("-").map(Number);
  return Date.UTC(y, m - 1, 1, 8);
};

const readState = () => {
  try {
    return JSON.parse(fs.readFileSync(FILE, "utf8")) || {};
  } catch {
    return {};
  }
};

let now = { month: null, used: 0, budget: BUDGET, saver: 0 };

// One look at the count. Returns { month, used, budget, saver: 0 to 3 }, or null where there's no
// /proc/net/dev (Windows, the PC).
export function look(at = Date.now()) {
  let cards;
  try {
    cards = cardsSent(fs.readFileSync(NETDEV, "utf8"));
  } catch {
    return null;
  }
  const s = readState();
  const month = monthOf(at);
  let used = s.month === month ? Number(s.used) || 0 : 0;
  const total = Object.values(cards).reduce((a, b) => a + b, 0);
  if (!s.last) {
    // first look ever: what the card sent since the server started, the part of it this month
    let upMs = 0;
    try {
      upMs = Number(fs.readFileSync(UPTIME, "utf8").split(/\s+/)[0]) * 1000;
    } catch {
      /* unknown */
    }
    const since = monthStart(month);
    used = !upMs || at - upMs >= since ? total : Math.round(total * Math.min(1, (at - since) / upMs));
  } else {
    for (const [card, sent] of Object.entries(cards)) {
      const before = Number(s.last[card]);
      // a card not seen before, or a count that went down (the server restarted): all of it is new
      used += Number.isFinite(before) && sent >= before ? sent - before : sent;
    }
  }
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify({ month, used, last: cards, at: new Date(at).toISOString() }));
  } catch {
    /* counted again next minute */
  }
  now = { month, used, budget: BUDGET, saver: used >= BUDGET + LAST_FEW ? 3 : used >= BUDGET + LAST_STRETCH ? 2 : used >= BUDGET ? 1 : 0 };
  return now;
}

export const status = () => now;

let timer = null;
export function start() {
  if (timer || !look()) return;
  timer = setInterval(() => look(), EVERY_MS);
  timer.unref?.();
}
export function stop() {
  clearInterval(timer);
  timer = null;
}
