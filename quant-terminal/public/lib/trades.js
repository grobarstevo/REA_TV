// Fills from NinjaTrader into trades. A trade is one round trip on one account: from flat, in, and
// back to flat, adds and partial exits included. A trade copier puts the same trade on every
// account within a few seconds, so those are one trade here, with the accounts it was on.
import { CONTRACTS } from "./contracts.js";

// Micro and mini contracts of the same market trade at the same price, so a trade on one shows on
// a chart of the other too (and a copier can put an NQ trade on MNQ accounts).
const FAMILY = { MNQ: "NQ", MES: "ES", MYM: "YM", M2K: "RTY", MCL: "CL", MGC: "GC", SIL: "SI", QO: "GC", QM: "CL" };
export const familyOf = (root) => FAMILY[root] || root;
export const rootOf = (instrument) => String(instrument || "").trim().split(" ")[0].toUpperCase();
// The market of a chart symbol: "CME:MNQ1!" and "CME:NQH2027" are both NQ; null for anything else.
export function chartFamily(symbol) {
  const t = /^CME:(.+)$/.exec(String(symbol || ""))?.[1];
  if (!t) return null;
  const root = /^([A-Z0-9]{2,3}?)(?:1!|[FGHJKMNQUVXZ]20\d{2})$/.exec(t)?.[1];
  return root ? familyOf(root) : null;
}

const MONTH_CODES = "FGHJKMNQUVXZ";
// "MNQ 03-27" as a chart symbol: the front month (CME:MNQ1!) when `front` (NinjaTrader's name for
// it) says so or isn't known, else that contract (CME:MNQH2027).
export function chartSymbol(instrument, front = null) {
  const m = /^([A-Z0-9]+) (\d{2})-(\d{2})/.exec(String(instrument || "").toUpperCase());
  const root = rootOf(instrument);
  if (!m || !front || rootOf(front) !== root || String(front).toUpperCase().startsWith(m[0])) return `CME:${root}1!`;
  return `CME:${root}${MONTH_CODES[Number(m[2]) - 1]}20${m[3]}`;
}

const avg = (list) => {
  const q = list.reduce((s, x) => s + x.q, 0);
  return q ? list.reduce((s, x) => s + x.p * x.q, 0) / q : NaN;
};
const clean = (v) => (Number.isFinite(v) ? Number(v.toFixed(6)) : null);

function finish(t) {
  const entry = avg(t.entries),
    exit = avg(t.exits);
  const closed = t.exits.reduce((s, x) => s + x.q, 0);
  const points = closed ? (exit - entry) * t.dir : null;
  const pv = CONTRACTS[t.root]?.pointValue;
  return {
    account: t.account,
    sim: t.sim,
    instrument: t.instrument,
    root: t.root,
    family: familyOf(t.root),
    dir: t.dir,
    qty: t.max,
    open: t.pos !== 0,
    entryTime: t.entries[0].t,
    exitTime: t.pos ? null : t.exits.at(-1).t,
    entry: clean(entry),
    exit: closed ? clean(exit) : null,
    points: points == null ? null : clean(points),
    pnl: points == null || !pv ? null : Number((points * closed * pv).toFixed(2)), // before fees
    entries: t.entries,
    exits: t.exits,
    ids: t.ids,
  };
}

// fills: [{ id, account, sim, instrument, side: "B" | "S", qty, price, time (ms) }], any order.
// One entry per round trip, oldest first; the one still running (if any) has open: true.
export function roundTrips(fills) {
  const books = new Map();
  const seen = new Set();
  const out = [];
  const sorted = [...(fills || [])].sort((a, b) => a.time - b.time);
  for (const f of sorted) {
    const id = `${f.account}|${f.id}`;
    if (seen.has(id) || !(f.qty > 0) || !Number.isFinite(f.price) || !Number.isFinite(f.time)) continue;
    seen.add(id);
    const key = `${f.account}|${f.instrument}`;
    let left = f.qty;
    const dir = f.side === "B" ? 1 : -1;
    while (left > 0) {
      let t = books.get(key);
      if (!t) {
        t = { account: f.account, sim: !!f.sim, instrument: f.instrument, root: rootOf(f.instrument), dir, pos: 0, max: 0, entries: [], exits: [], ids: [] };
        books.set(key, t);
      }
      const adding = dir === t.dir;
      const q = adding ? left : Math.min(left, t.pos);
      (adding ? t.entries : t.exits).push({ t: f.time, p: f.price, q });
      if (t.ids.at(-1) !== f.id) t.ids.push(f.id);
      t.pos += adding ? q : -q;
      t.max = Math.max(t.max, t.pos);
      left -= q; // more than the position held: the rest starts a trade the other way
      if (!t.pos) {
        out.push(finish(t));
        books.delete(key);
      }
    }
  }
  for (const t of books.values()) out.push(finish(t));
  return out.sort((a, b) => a.entryTime - b.entryTime);
}

// The same trade on many accounts as one: same market, same direction, in within `windowMs` of the
// first account in, and each account once (so getting straight back in is a trade of its own).
// The first account in is the one shown (with a copier, that's the one you traded).
export function groupTrades(trips, { windowMs = 10000 } = {}) {
  const groups = [];
  for (const t of [...trips].sort((a, b) => a.entryTime - b.entryTime)) {
    const g = groups.findLast((x) => x.family === t.family && x.dir === t.dir && t.entryTime - x.first <= windowMs && !x.trips.some((y) => y.account === t.account && y.instrument === t.instrument));
    if (g) g.trips.push(t);
    else groups.push({ family: t.family, dir: t.dir, first: t.entryTime, trips: [t] });
  }
  return groups.map((g) => ({ id: `${g.family}-${g.first}-${g.dir > 0 ? "long" : "short"}`, trips: g.trips }));
}

// What the page gets for each group: the trade on `account` ("" for the first one in), and what it
// came to on all of them. A group that isn't on `account` gives null.
export function tradeFor(group, account = "") {
  const lead = account ? group.trips.find((t) => t.account === account) : group.trips[0];
  if (!lead) return null;
  const { ids, ...t } = lead;
  const pnls = group.trips.map((x) => x.pnl).filter((x) => x != null);
  return {
    id: group.id,
    ...t,
    accounts: group.trips.length,
    stillOpen: group.trips.filter((x) => x.open).length,
    totalPnl: pnls.length ? Number(pnls.reduce((s, x) => s + x, 0).toFixed(2)) : null,
  };
}

// A trade's entry and its exit, as far as it had got by `upTo` (ms): { act: "Bought" | "Sold", qty,
// price (the average of its fills), fills, from, to }, or null while there's none yet.
export function legsOf(t, upTo = Infinity) {
  const leg = (list, act) => {
    const f = (list || []).filter((x) => x.t <= upTo);
    return f.length ? { act, qty: f.reduce((s, x) => s + x.q, 0), price: clean(avg(f)), fills: f.length, from: f[0].t, to: f.at(-1).t } : null;
  };
  return { entry: leg(t.entries, t.dir > 0 ? "Bought" : "Sold"), exit: leg(t.exits, t.dir > 0 ? "Sold" : "Bought") };
}

// The replay's timeframe: your chart's, or a finer one when the trade would only be a candle or two
// of it, so the entry and the exit stand apart. `list`: from fine to coarse.
export function replayTf(list, mine, seconds, ms) {
  const upTo = list.slice(0, list.indexOf(mine) + 1);
  return upTo.findLast((tf) => ms / 1000 / seconds(tf) >= 4) || upTo[0] || mine;
}

// "+27.75 pts" and "+$555.00"
export const signed = (v, d = 2) => (v == null ? "" : `${v >= 0 ? "+" : "−"}${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: d })}`);
export const money = (v) => (v == null ? "" : `${v >= 0 ? "+" : "−"}$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
