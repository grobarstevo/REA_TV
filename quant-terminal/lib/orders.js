// Placing orders from the charts, through NinjaTrader on this same computer. Off until you turn it on.
//
// Who can: only you, on this computer's private link (never the public link, the cloud copy or people
// you let in), and only once your password has unlocked it on that device (for 12 hours, or until
// Quant Terminal restarts).
//
// What's allowed is written in one small file in the NinjaTrader 8 folder, QuantTerminalOrders.txt: a
// key made for it and the accounts you picked, with the most contracts each may hold. Only this
// computer's own browser can change it (server.js), and NinjaTrader's add-on reads it itself and checks
// every order again. No file: no orders, whatever this program does.
//
// One press is one order. Each has an id made on the page; an id is sent once, never again. If
// NinjaTrader's answer doesn't come back, the order's state is "unknown", nothing is tried again, and
// no new order goes on that account until you've looked in NinjaTrader and said so.
//
// That holds through a restart too. Each press is written down (data/orders-log.json) before it goes
// and again once its answer is in, and the log is read back when Quant Terminal starts: an order with
// no answer, or one still on its way when it stopped, blocks its account as before. If the log is
// missing or can't be read, nobody knows what was open, so every account waits for you.
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import * as store from "./store.js";
import { ninjaTraderFolders } from "./ntaddon.js";

const NAME = "QuantTerminalOrders.txt";
const LOG = path.join(store.DATA_DIR, "orders-log.json");
const UNLOCK_MS = 12 * 3600e3;
const STAMP_MS = 5000; // an order from a page that last heard from here longer ago than this isn't taken
const ANSWER_MS = Number(process.env.QT_ORDERS_TIMEOUT_MS) || 6000;
export const bad = (message, status = 400, extra = {}) => Object.assign(new Error(message), { status, extra });

// ---------- the switch file ----------
const files = () => (process.env.QT_ORDERS_FILE ? [process.env.QT_ORDERS_FILE] : ninjaTraderFolders().map((d) => path.join(d, NAME)));
// This computer, as Windows and the add-on name it. OneDrive can carry the NinjaTrader folder to
// another computer; what was turned on here stays off there.
const here = () => String(process.env.COMPUTERNAME || os.hostname());
const sameComputer = (a, b) => !!a && a.slice(0, 15).toLowerCase() === b.slice(0, 15).toLowerCase();
// { key, paused, accounts: [{ name, live, max }] }, or null when orders are off
export function readSwitch() {
  for (const f of files()) {
    let text;
    try {
      text = fs.readFileSync(f, "utf8");
    } catch {
      continue;
    }
    let computer = "";
    const s = { key: "", paused: false, accounts: [] };
    for (const line of text.split(/\r?\n/).map((x) => x.trim())) {
      if (line.startsWith("key=")) s.key = line.slice(4);
      else if (line.startsWith("computer=")) computer = line.slice(9);
      else if (line === "paused=1") s.paused = true;
      const m = /^account=(\d+)\|(live|sim)\|(.+)$/.exec(line);
      if (m) s.accounts.push({ name: m[3], live: m[2] === "live", max: Number(m[1]) });
    }
    if (s.key.length >= 32 && sameComputer(computer, here())) return s;
  }
  return null;
}
function writeSwitch(s) {
  const list = files();
  if (!list.length) throw bad("NinjaTrader 8 isn't on this computer.", 409);
  if (!s) {
    for (const f of list) fs.rmSync(f, { force: true });
    return;
  }
  const text = [
    "Quant Terminal may place orders in NinjaTrader on the accounts below. Turn it off in Quant Terminal",
    "(Settings > Placing orders), or delete this file.",
    `key=${s.key}`,
    `computer=${here()}`,
    ...(s.paused ? ["paused=1"] : []),
    ...s.accounts.map((a) => `account=${a.max}|${a.live ? "live" : "sim"}|${a.name}`),
    "",
  ].join("\r\n");
  for (const f of list) store.writeFile(f, text);
}

// ---------- asking NinjaTrader's add-on ----------
// Plain http, one connection for one request: nothing in between that could send it a second time.
// Answers { status, body }. Throws { sent: false } when it can't have arrived, { sent: true } when it may have.
export function askAddon(base, method, pathname, params, key, timeout = ANSWER_MS) {
  return new Promise((resolve, reject) => {
    const u = new URL(base);
    let connected = false;
    const req = http.request({ host: u.hostname, port: u.port, method, path: `${pathname}?${new URLSearchParams(params)}`, headers: { "x-qt-orders": key, "Content-Length": 0 }, agent: false }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (d) => (text += d));
      res.on("aborted", () => reject(Object.assign(new Error("cut off"), { sent: true })));
      res.on("end", () => {
        try {
          resolve({ status: res.statusCode, body: JSON.parse(text) });
        } catch {
          reject(Object.assign(new Error("unreadable answer"), { sent: true }));
        }
      });
    });
    req.on("socket", (s) => s.once("connect", () => (connected = true)));
    req.setTimeout(timeout, () => req.destroy(new Error("no answer")));
    req.on("error", (e) => reject(Object.assign(e, { sent: connected })));
    req.end();
  });
}

// ---------- unlocking on a device ----------
const unlocked = new Map(); // digest of the device's token -> until
const secret = crypto.randomBytes(32);
const digest = (t) => crypto.createHash("sha256").update(t).digest("hex");
export const COOKIE = "qt_orders";
export const tokenOf = (req) => /(?:^|;\s*)qt_orders=([A-Za-z0-9_-]{40,})/.exec(req.headers.cookie || "")?.[1] || null;
export function unlock(now = Date.now()) {
  for (const [k, until] of unlocked) if (until < now) unlocked.delete(k);
  const token = crypto.randomBytes(32).toString("base64url");
  unlocked.set(digest(token), now + UNLOCK_MS);
  return token;
}
export const isUnlocked = (token, now = Date.now()) => !!token && (unlocked.get(digest(token)) || 0) > now;
export const lock = (token) => token && unlocked.delete(digest(token));
export const lockAll = () => unlocked.clear();
// Proof that a page was hearing from here moments ago, and only that page: it goes back with an order.
const mac = (t, token) => crypto.createHmac("sha256", secret).update(`${t}|${token}`).digest("base64url");
const stampFor = (token, now = Date.now()) => `${now}.${mac(now, token)}`;
function freshStamp(stamp, token, now = Date.now()) {
  const [t, sig = ""] = String(stamp || "").split(".");
  const want = mac(t, token);
  return sig.length === want.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want)) && Math.abs(now - Number(t)) <= STAMP_MS;
}

// ---------- the desk ----------
// url(): this computer's own NinjaTrader (never another copy's), or null
// target(symbol): a chart's symbol as the add-on's { root } or { instrument } with its market, or null
export function orderDesk({ url, target, ask = askAddon, now = Date.now }) {
  // id -> { id, account, at, what, state: "sending" | "sent" | "refused" | "unknown" | "checked", error }
  // account "*": every account (the log of earlier orders was missing or unreadable)
  const pressed = new Map();
  let loaded = false; // the log has been read back since this started
  let gap = false; // or it couldn't be: what was pressed before isn't known
  const known = (x) => x && typeof x === "object" && typeof x.id === "string" && typeof x.account === "string" && typeof x.state === "string";
  const LOST = "earlier-orders";
  function load() {
    if (loaded) return;
    let list = null,
      why = "";
    try {
      list = store.readJson(LOG);
    } catch (e) {
      why = e.code || "broken";
    }
    if (Array.isArray(list) && list.every(known)) {
      loaded = true;
      pressed.delete(LOST);
      gap = false;
      for (const x of list) {
        // on its way when Quant Terminal stopped: nobody heard the answer
        pressed.set(x.id, { ...x, at: Date.parse(x.at) || 0, state: x.state === "sending" ? "unknown" : x.state });
      }
      return;
    }
    // no log and orders off: they've never been on here (turning them on starts the log)
    if (why === "ENOENT" && !readSwitch()) return void (loaded = true);
    // Held by another program (Windows does that): read again next time it's asked. Until then, and
    // for good when the log is missing or broken, there may be an order nobody knows about.
    loaded = !["EBUSY", "EPERM", "EACCES"].includes(why);
    gap = true;
    if (!pressed.has(LOST)) pressed.set(LOST, { id: LOST, account: "*", at: now(), what: "Quant Terminal's record of earlier orders is missing or can't be read", state: "unknown", error: null });
  }
  const save = () => {
    // finished ones make room, never one still waiting for an answer
    for (const [id, x] of pressed) {
      if (pressed.size <= 300) break;
      if (x.state !== "unknown" && x.state !== "sending") pressed.delete(id);
    }
    if (gap && fs.existsSync(LOG) && !fs.existsSync(`${LOG}.unreadable`)) fs.copyFileSync(LOG, `${LOG}.unreadable`); // kept, for looking into
    store.write("orders-log", [...pressed.values()].map((x) => ({ ...x, at: new Date(x.at).toISOString() })), { sure: true });
  };
  // A record of every press and what came of it, on this computer only. What's known here counts even
  // when it can't be written: the log then still says "sending", which blocks after a restart.
  const keep = (rec) => {
    if (rec.id.startsWith(`${LOST}-`)) pressed.delete(LOST);
    pressed.set(rec.id, rec);
    try {
      save();
    } catch (e) {
      console.error(`Orders: couldn't write the order log: ${e.message}`);
    }
    return rec;
  };
  const need = () => {
    const s = readSwitch();
    if (!s) throw bad("Placing orders is off. Turn it on at the PC: Settings > Placing orders.", 403);
    const base = url();
    if (!base) throw bad("NinjaTrader isn't set up on this computer.", 409);
    return { s, base };
  };
  const accountOf = (s, name) => {
    const a = s.accounts.find((x) => x.name === String(name || ""));
    if (!a) throw bad("Orders aren't turned on for that account.", 403);
    return a;
  };
  const unsure = (account) => (load(), [...pressed.values()].filter((p) => p.state === "unknown" && (!account || p.account === account || p.account === "*")));
  const at = (symbol) => {
    const { market, ...to } = target(symbol) || {};
    return market ? to : null;
  };
  const closed = "NinjaTrader isn't answering on this computer.";
  // The accounts while NinjaTrader can't say what they hold: known by name and kind only
  const unheard = (s, why) => ({ on: true, unlocked: true, answering: false, ...why, paused: s.paused, accounts: s.accounts.map((a) => ({ ...a, sim: !a.live, connected: false, positions: [], orders: [] })), unsure: unsure() });

  return {
    // For anyone who may see it: on or off, and whether this device is unlocked. No account names.
    outline: (token) => {
      const s = readSwitch();
      return { on: !!s, unlocked: !!s && isUnlocked(token, now()), possible: files().length > 0 && !!url() };
    },
    // Positions, working orders and a fresh stamp, straight from NinjaTrader, for an unlocked device.
    async state(token, symbol) {
      const { s, base } = need();
      load();
      let r;
      try {
        r = await ask(base, "GET", "/orders", at(symbol) || {}, s.key, 4000);
      } catch {
        return unheard(s, { error: closed });
      }
      if (r.status !== 200) {
        const old = r.status === 404 && /Unknown path/.test(r.body?.error || "");
        return unheard(s, { oldAddon: old, error: old ? "NinjaTrader still runs the add-on from before orders. It updates itself at the next futures break." : r.body?.error || closed });
      }
      // an order whose answer was lost, found in NinjaTrader after all
      for (const x of r.body.sent || []) {
        const p = pressed.get(x.id);
        if (p?.state === "unknown") keep({ ...p, state: "sent", error: null, found: true });
      }
      return { ...r.body, unlocked: true, answering: true, stamp: stampFor(token, now()), unsure: unsure(), accounts: r.body.accounts.map((a) => ({ ...a, live: !a.sim })) };
    },
    async place(token, b = {}) {
      const { s, base } = need();
      const id = String(b.id || "");
      if (!/^[A-Za-z0-9_-]{16,64}$/.test(id)) throw bad("That order has no id.");
      load();
      if (pressed.has(id)) return pressed.get(id); // the same press again: what became of it, never a second order
      if (s.paused) throw bad("New orders are paused.", 409);
      const account = accountOf(s, b.account);
      if (!freshStamp(b.stamp, token, now())) throw bad("This page lost touch with Quant Terminal for a moment. Nothing was sent. Try again.", 409);
      if (unsure(account.name).length) throw bad("An earlier order on this account had no answer. Check NinjaTrader, then press I've checked.", 409);
      // the very contract the ticket showed, not whatever the front month is by now
      const chart = target(b.symbol),
        instrument = String(b.instrument || "");
      if (!chart) throw bad("Orders are for CME futures only.");
      if (!instrument || instrument.split(" ")[0].toUpperCase() !== chart.market) throw bad("The ticket is still loading this market. Nothing was sent.", 409);
      const to = { instrument };
      const qty = Number(b.qty),
        seen = Number(b.seen),
        price = Number(b.price);
      if (!["B", "S"].includes(b.side) || !["market", "limit", "stop"].includes(b.type)) throw bad("That isn't an order.");
      if (!Number.isInteger(qty) || qty < 1 || qty > 100) throw bad("Give a whole number of contracts.");
      if (!(seen > 0)) throw bad("There's no price on that chart yet.");
      if (b.type !== "market" && !(price > 0)) throw bad("Give a price.");
      const what = `${b.side === "B" ? "Buy" : "Sell"} ${qty} ${instrument} ${b.type}${b.type === "market" ? "" : ` ${price}`}`;
      const rec = { id, account: account.name, at: now(), what, state: "sending", error: null };
      // written down before it goes; an order that can't be isn't sent
      pressed.set(id, rec);
      try {
        save();
      } catch (e) {
        pressed.set(id, { ...rec, state: "refused", error: "Quant Terminal couldn't write this order down on the PC, so nothing was sent. Is the disk full?" });
        console.error(`Orders: couldn't write the order log: ${e.message}`);
        return pressed.get(id);
      }
      try {
        const r = await ask(base, "POST", "/order", { ...to, id, at: String(now()), account: account.name, side: b.side, type: b.type, qty: String(qty), seen: String(seen), ...(b.type === "market" ? {} : { price: String(price) }), ...(b.atm ? { atm: String(b.atm).slice(0, 80) } : {}) }, s.key);
        if (r.status === 200) return keep({ ...rec, state: "sent", order: r.body.order });
        if (r.status >= 400 && r.status < 500) return keep({ ...rec, state: "refused", error: r.body?.error || "NinjaTrader refused it. Nothing was sent." });
        return keep({ ...rec, state: "unknown", error: r.body?.error || null });
      } catch (e) {
        if (!e.sent) return keep({ ...rec, state: "refused", error: `${closed} Nothing was sent.` });
        return keep({ ...rec, state: "unknown", error: null });
      }
    },
    // What became of a press whose answer didn't reach the page. Not known here: it never arrived
    // (each is written down before it goes), unless the log itself was lost.
    pressed(id) {
      load();
      return pressed.get(String(id || "")) || { id, state: gap ? "unknown" : "never" };
    },
    // You looked in NinjaTrader: orders on that account can go on.
    checked(id) {
      load();
      const p = pressed.get(String(id || ""));
      if (p?.state === "unknown") {
        loaded = true; // a log that stayed unreadable: you've looked, and a new one starts here
        keep(p.id === LOST ? { ...p, id: `${LOST}-${now()}`, state: "checked" } : { ...p, state: "checked" });
      }
      return { unsure: unsure() };
    },
    async cancel(b = {}) {
      const { s, base } = need();
      return done(await reach(ask(base, "POST", "/cancel", { account: accountOf(s, b.account).name, ref: String(b.ref || "") }, s.key)));
    },
    // Works while new orders are paused, unsure or refused
    async flatten(b = {}) {
      const { s, base } = need();
      const to = b.all ? { all: "1" } : at(b.symbol);
      if (!to) throw bad("Which market?");
      return done(await reach(ask(base, "POST", "/flatten", { ...to, account: accountOf(s, b.account).name }, s.key)));
    },
    async accounts() {
      const base = url();
      if (!base) throw bad("NinjaTrader isn't set up on this computer.", 409);
      const r = await reach(ask(base, "GET", "/accounts", {}, "", 4000));
      if (r.status === 404) throw bad("NinjaTrader still runs the add-on from before orders. It updates itself at the next futures break. To do it now: node scripts/ninjatrader.js setup, then F5 in the NinjaScript Editor.", 409);
      return done(r).accounts;
    },
    // Turning it on or changing it (server.js: this computer's own browser, with your password)
    set({ accounts = [] } = {}) {
      const list = (Array.isArray(accounts) ? accounts : []).map((a) => ({ name: String(a.name || "").trim(), live: a.live === true, max: Number(a.max) }));
      if (!list.length) throw bad("Pick at least one account.");
      if (list.length > 60 || new Set(list.map((a) => a.name)).size !== list.length) throw bad("Each account once, please.");
      for (const a of list) {
        if (!a.name || a.name.length > 80 || /[\r\n|]/.test(a.name)) throw bad("That account's name can't be used.");
        if (!Number.isInteger(a.max) || a.max < 1 || a.max > 100) throw bad("Give each account a limit from 1 to 100 contracts.");
      }
      // the first time: an empty log, so that one missing later means something
      load();
      if (!fs.existsSync(LOG)) save();
      // a new key each time, so nothing that knew the old one still works
      writeSwitch({ key: crypto.randomBytes(32).toString("hex"), paused: false, accounts: list });
      lockAll();
    },
    off() {
      writeSwitch(null);
      lockAll();
    },
    pause(on) {
      const s = readSwitch();
      if (s) writeSwitch({ ...s, paused: !!on });
    },
  };
  async function reach(p) {
    try {
      return await p;
    } catch (e) {
      throw bad(e.sent ? "NinjaTrader didn't answer. Check NinjaTrader itself." : `${closed} Use NinjaTrader itself.`, 502, { unknown: !!e.sent });
    }
  }
  function done(r) {
    if (r.status === 200) return r.body;
    throw bad(r.body?.error || "NinjaTrader refused that.", r.status >= 500 ? 502 : r.status, { unknown: r.status >= 500 });
  }
}
