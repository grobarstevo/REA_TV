// Your trades of the day, read from NinjaTrader (never sent to it), and a small replay of each.
//
// - Every few seconds the add-on (1.2.0 and later) is asked for today's fills on your accounts.
//   They become trades (public/lib/trades.js), one per trade however many accounts a copier put it on.
// - When a trade ends, the candles around it are kept: finely, from the lead-up (30 minutes before
//   the entry) until a little after the exit (5 minutes), and the day before it in 1-minute candles
//   for your indicators. That's its replay.
// - All of it is erased at the end of the day: midnight on this PC, or when the futures day ends.
//
// Fills, account names and replays stay in this computer's data folder (trades.json, trade-clips/).
// They aren't part of the workspace, so they never go to the cloud copy or your sync folder, and
// server.js only gives them to you, on your private links.
import fs from "node:fs";
import path from "node:path";
import * as store from "./store.js";
import { roundTrips, groupTrades, tradeFor, chartSymbol, rootOf } from "../public/lib/trades.js";
import { sessionStart, BAR_ANCHORS } from "../public/lib/sessions.js";

const FILE = "trades";
const SETTINGS = "trades-settings";
const CLIPS = path.join(store.DATA_DIR, "trade-clips");
const DAY = 86400e3;
export const CHOICES = { lead: [15, 30, 60], tail: [2, 5, 15], erase: ["midnight", "futures"] };
const DEFAULTS = { on: true, account: "", lead: 30, tail: 5, erase: "midnight" };
// your own commission for one contract, in and out, in dollars; null: the usual rate for that market
const RATES = ["mini", "micro"];
const rate = (v) => (v == null || v === "" || !(Number(v) >= 0 && Number(v) <= 100) ? null : Number(Number(v).toFixed(2)));

export function settings() {
  const s = { ...DEFAULTS, ...(store.read(SETTINGS, {}) || {}) };
  for (const k of Object.keys(CHOICES)) if (!CHOICES[k].includes(s[k])) s[k] = DEFAULTS[k];
  return { on: s.on !== false, account: String(s.account || ""), lead: s.lead, tail: s.tail, erase: s.erase, mini: rate(s.mini), micro: rate(s.micro) };
}

// The start of the day now is in (ms): what ended before it is erased.
export function dayStart(now, erase = "midnight") {
  if (erase === "futures") return sessionStart(now / 1000, BAR_ANCHORS.cme) * 1000;
  return new Date(now).setHours(0, 0, 0, 0);
}

// How fine the replay's candles are: as fine as keeps it under about 1,500 of them.
export const stepFor = (spanMs) => [5, 10, 15, 30, 60].find((s) => spanMs / 1000 / s <= 1500) || 60;

const clipName = (id) => (/^[A-Z0-9]{1,4}-\d{10,14}-(long|short)$/.test(id) ? id : null);
const pack = (b) => [b.time, b.open, b.high, b.low, b.close, b.volume || 0];

// fills(since) → { fills: [...] }, or throws ({ status: 404 } from an add-on that's too old)
// candles(symbol, tf, limit) → [{ time, open, ... }]; front(root) → NinjaTrader's front contract
export function tradeKeeper({ now = Date.now, fills: ask, candles, front = () => null, onChange = () => {} }) {
  let cfg = settings();
  const disk = store.read(FILE, {}) || {};
  let fills = Array.isArray(disk.fills) ? disk.fills : [];
  let clips = disk.clips && typeof disk.clips === "object" ? disk.clips : {}; // id -> { until, tries, ok }
  let status = "waiting"; // "ok", "off", "oldAddon", "closed", "waiting"
  let groups = [];
  let day = 0;
  let askAt = 0;

  const save = () => store.write(FILE, { fills, clips });
  const drop = (id) => {
    delete clips[id];
    if (clipName(id)) fs.rmSync(path.join(CLIPS, `${id}.json`), { force: true });
  };
  // Trades from the fills there are, without the ones that ended before today; their fills go too.
  function rebuild() {
    const start = dayStart(now(), cfg.erase);
    const all = roundTrips(fills);
    const today = all.filter((t) => t.open || t.exitTime >= start);
    const keep = new Set(today.flatMap((t) => t.ids.map((id) => `${t.account}|${id}`)));
    const before = fills.length;
    fills = fills.filter((f) => keep.has(`${f.account}|${f.id}`));
    groups = groupTrades(today);
    let gone = before !== fills.length;
    const ids = new Set(groups.map((g) => g.id));
    for (const id of Object.keys(clips)) if (!ids.has(id)) (drop(id), (gone = true));
    if (day && start !== day) gone = true;
    day = start;
    return gone;
  }
  // anything in the clips folder nobody knows about (the app was off when the day ended)
  function sweep() {
    try {
      for (const f of fs.readdirSync(CLIPS)) if (!clips[f.replace(/\.json$/, "")]) fs.rmSync(path.join(CLIPS, f), { force: true });
    } catch {
      /* none yet */
    }
  }
  rebuild();
  sweep();
  save();

  // The candles of one trade. Kept once as soon as it ends, and once more when the tail has passed.
  async function capture(g) {
    const t = g.trips[0];
    const exit = t.exitTime;
    const until = Math.min(now(), exit + cfg.tail * 60000);
    const from = t.entryTime - cfg.lead * 60000;
    const symbol = chartSymbol(t.instrument, front(rootOf(t.instrument)));
    const step = stepFor(until - from);
    const within = (list) => list.filter((b) => b.time * 1000 <= until);
    const minutes = within(await candles(symbol, "1m", Math.min(5000, 2000 + Math.ceil((now() - until) / 60000))));
    let fine = [];
    if (step < 60)
      try {
        fine = within(await candles(symbol, `${step}s`, Math.ceil((now() - from) / 1000 / step) + 20)).filter((b) => b.time * 1000 >= from - step * 1000);
      } catch {
        /* no second candles from this connection: the minutes do */
      }
    if (!minutes.length && !fine.length) throw new Error("no candles");
    const had = clips[g.id];
    fs.mkdirSync(CLIPS, { recursive: true });
    store.writeFile(path.join(CLIPS, `${g.id}.json`), JSON.stringify({ id: g.id, symbol, from: Math.floor(from / 1000), until: Math.floor(until / 1000), step, minutes: minutes.map(pack), fine: fine.map(pack) }));
    clips[g.id] = { until, done: until >= exit + cfg.tail * 60000, tries: (had?.tries || 0) + 1 };
  }

  async function captureDue() {
    let changed = false;
    for (const g of groups) {
      const exit = g.trips[0].exitTime; // the account you traded; the copies follow within seconds
      if (!exit) continue;
      const c = clips[g.id];
      if (c?.done || (c?.failed || 0) >= 5) continue;
      // the first one at once, the full one after the tail (a failed one is tried again a minute later)
      if (c?.until && now() < exit + cfg.tail * 60000) continue;
      if (c?.retryAt && now() < c.retryAt) continue;
      try {
        await capture(g);
      } catch {
        clips[g.id] = { ...c, failed: (c?.failed || 0) + 1, retryAt: now() + 60000 };
      }
      changed = true;
    }
    return changed;
  }

  async function tick() {
    if (!cfg.on) {
      status = "off";
      return false;
    }
    const was = status;
    let changed = rebuild();
    if (now() >= askAt) {
      try {
        // a day back from today's start, so a trade held overnight has its entry
        const j = await ask(dayStart(now(), cfg.erase) - DAY);
        const known = new Set(fills.map((f) => `${f.account}|${f.id}`));
        const start = dayStart(now(), cfg.erase);
        const got = (Array.isArray(j?.fills) ? j.fills : [])
          .map((f) => ({ id: String(f.id), account: String(f.account), sim: !!f.sim, instrument: String(f.instrument), side: f.side === "B" ? "B" : "S", qty: Number(f.qty), price: Number(f.price), time: Number(f.time) }))
          .filter((f) => f.qty > 0 && Number.isFinite(f.price) && Number.isFinite(f.time) && !known.has(`${f.account}|${f.id}`));
        // what ended before today was erased: not taken in again
        const alive = new Set(roundTrips([...fills, ...got]).filter((t) => t.open || t.exitTime >= start).flatMap((t) => t.ids.map((id) => `${t.account}|${id}`)));
        const fresh = got.filter((f) => alive.has(`${f.account}|${f.id}`));
        if (fresh.length) {
          fills.push(...fresh);
          rebuild();
          changed = true;
        }
        status = "ok";
      } catch (e) {
        status = e.status === 404 ? "oldAddon" : "closed";
        askAt = now() + (status === "oldAddon" ? 120000 : 15000);
      }
    }
    // the trades show at once; their replays follow
    if (changed || was !== status) {
      if (changed) save();
      onChange();
    }
    if (await captureDue()) {
      save();
      onChange();
    }
    return changed;
  }

  return {
    tick,
    // For the page: the trades on the account picked, newest last, and what can be picked.
    list() {
      const trades = groups
        .map((g) => {
          const t = tradeFor(g, cfg.account, cfg);
          return t && { ...t, symbol: chartSymbol(t.instrument, front(rootOf(t.instrument))), replay: clips[g.id]?.until ? (clips[g.id].done ? "ready" : "partial") : (clips[g.id]?.failed || 0) >= 5 ? "none" : "waiting" };
        })
        .filter(Boolean);
      const names = [...new Set(fills.map((f) => f.account))].sort();
      return { status, settings: cfg, choices: CHOICES, accounts: names, trades, erasesAt: nextErase(now(), cfg.erase) };
    },
    replay(id) {
      const name = clipName(String(id || ""));
      const g = name && groups.find((x) => x.id === name);
      const clip = g && store.read(`trade-clips/${name}`, null);
      if (!clip) return null;
      return { ...clip, trade: tradeFor(g, cfg.account, cfg) || tradeFor(g, "", cfg) };
    },
    set(patch = {}) {
      const next = { ...cfg };
      if ("on" in patch) next.on = patch.on !== false;
      if ("account" in patch) next.account = String(patch.account || "").slice(0, 80);
      for (const k of Object.keys(CHOICES)) if (CHOICES[k].includes(patch[k])) next[k] = patch[k];
      for (const k of RATES) if (k in patch) next[k] = rate(patch[k]);
      store.write(SETTINGS, next);
      cfg = settings();
      if (cfg.on && status === "off") status = "waiting";
      if (!cfg.on) this.erase();
      else if (rebuild()) save();
      askAt = 0;
      return this.list();
    },
    // Everything kept so far, gone (the add-on still has today's fills, so trades come back while it's on)
    erase() {
      for (const id of Object.keys(clips)) drop(id);
      fills = [];
      groups = [];
      clips = {};
      save();
      sweep();
    },
  };
}

export function nextErase(now, erase) {
  const s = dayStart(now, erase);
  if (erase === "futures") return sessionStart(s / 1000 + 90000, BAR_ANCHORS.cme) * 1000;
  return new Date(s).setDate(new Date(s).getDate() + 1);
}
