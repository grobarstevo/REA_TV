// Placing orders (lib/orders.js, public/js/orders.js): off until turned on at the PC with your password,
// one press one order, never sent twice, an unanswered one is "unknown", and nobody else gets near it.
// Everything here goes to stand-ins: a pretend add-on, and the demo bridge with its made-up accounts.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { deadPort, freePort } from "./helpers.js";

process.env.QT_OFFLINE = "1";
process.env.HOST = "127.0.0.1";
process.env.QT_ORDERS_TIMEOUT_MS = "600";
const DATA = (process.env.QT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qt-orders-")));
const FILE = (process.env.QT_ORDERS_FILE = path.join(DATA, "QuantTerminalOrders.txt"));
const O = await import("../lib/orders.js");
const { orderTarget } = await import("../lib/providers.js");
globalThis.window ||= {};
window.LightweightCharts ||= { PriceScaleMode: {}, LineStyle: {} };
const { whyNot, outcome, unsureText } = await import("../public/js/orders.js");

let n = 0;
const id = () => `press-number-${String(++n).padStart(8, "0")}`;
// a desk whose NinjaTrader is `answer(method, path, params, key)`
function rig(answer, t = 1e12) {
  const r = { t, calls: [] };
  r.desk = O.orderDesk({
    url: () => "http://127.0.0.1:1",
    target: orderTarget,
    now: () => r.t,
    ask: async (base, method, p, params, key) => {
      r.calls.push([method, p, params, key]);
      if (p === "/orders") return { status: 200, body: { on: true, accounts: [], sent: r.sent || [] } };
      return answer(params, p);
    },
  });
  r.token = O.unlock(r.t);
  r.order = async (over = {}) => {
    const { stamp } = await r.desk.state(r.token, "CME:NQ1!");
    return r.desk.place(r.token, { id: id(), stamp, account: "Sim101", symbol: "CME:NQ1!", instrument: "NQ 03-27", side: "B", type: "market", qty: 1, seen: 21000, ...over });
  };
  r.sentOrders = () => r.calls.filter((c) => c[1] === "/order");
  return r;
}
const fine = async (q) => ({ status: 200, body: { sent: true, order: { id: q.id, state: "Working", filled: 0, avg: 0 } } });

test("off means off: no file, no orders; and what's allowed is one small file with a new key each time", async () => {
  fs.rmSync(FILE, { force: true });
  const r = rig(fine);
  await assert.rejects(r.desk.place(r.token, {}), /is off/);
  await assert.rejects(r.desk.flatten({ account: "Sim101", all: true }), /is off/);
  r.desk.set({ accounts: [{ name: "Sim101", max: 2 }] });
  const one = O.readSwitch();
  assert.deepEqual(one.accounts, [{ name: "Sim101", live: false, max: 2 }]);
  assert.match(one.key, /^[0-9a-f]{64}$/);
  assert.equal(O.isUnlocked(r.token, r.t), false, "changing it locks every device again");
  r.desk.set({ accounts: [{ name: "Sim101", max: 2 }] });
  assert.notEqual(O.readSwitch().key, one.key);
  for (const bad of [[], [{ name: "A", max: 0 }], [{ name: "A", max: 1.5 }], [{ name: "A", max: 101 }], [{ name: "A|B", max: 1 }], [{ name: "A\nkey=x", max: 1 }], [{ name: "A", max: 1 }, { name: "A", max: 2 }]])
    assert.throws(() => r.desk.set({ accounts: bad }));
  // carried to another computer (OneDrive): off there
  const text = fs.readFileSync(FILE, "utf8");
  assert.match(text, /^computer=.+$/m);
  fs.writeFileSync(FILE, text.replace(/^computer=.+$/m, "computer=ANOTHER-PC"));
  assert.equal(O.readSwitch(), null);
  fs.writeFileSync(FILE, text.replace(/^computer=.+$/m, ""));
  assert.equal(O.readSwitch(), null);
  r.desk.off();
  assert.equal(fs.existsSync(FILE), false);
});

test("an order goes once, with the key, to the contract on the ticket; the same press again doesn't", async () => {
  const r = rig(fine);
  r.desk.set({ accounts: [{ name: "Sim101", max: 2 }] });
  r.token = O.unlock(r.t);
  const press = id();
  const a = await r.order({ id: press });
  assert.equal(a.state, "sent");
  const [[method, , q, key]] = r.sentOrders();
  assert.deepEqual([method, q.instrument, q.side, q.type, q.qty, q.account, q.at, key], ["POST", "NQ 03-27", "B", "market", "1", "Sim101", "1000000000000", O.readSwitch().key]);
  const b = await r.order({ id: press });
  assert.equal(b.state, "sent");
  assert.equal(r.sentOrders().length, 1);
  await Promise.all([1, 2, 3].map(() => r.order({ id: "the-same-press-thrice" })));
  assert.equal(r.sentOrders().length, 2, "even at the same moment");
});

test("what never leaves here: the wrong account, size, market, price, a page out of touch, or while paused", async () => {
  const r = rig(fine);
  r.desk.set({ accounts: [{ name: "Sim101", max: 2 }] });
  r.token = O.unlock(r.t);
  const no = async (over, why) => assert.rejects(r.order(over), why);
  await no({ account: "Other" }, /aren't turned on/);
  await no({ qty: 0 }, /whole number/);
  await no({ qty: 1.5 }, /whole number/);
  await no({ qty: "2; DROP" }, /whole number/);
  await no({ side: "buy" }, /isn't an order/);
  await no({ type: "limit" }, /Give a price/);
  await no({ seen: undefined }, /no price/);
  await no({ symbol: "BINANCE:BTCUSDT" }, /CME futures only/);
  await no({ instrument: "ES 03-27" }, /still loading/);
  await no({ instrument: "" }, /still loading/);
  await no({ id: "short" }, /no id/);
  await no({ stamp: "1.x" }, /lost touch/);
  const { stamp } = await r.desk.state(r.token, "CME:NQ1!");
  r.t += 6000;
  await no({ stamp }, /lost touch/);
  const other = O.unlock(r.t);
  const theirs = (await r.desk.state(other, "CME:NQ1!")).stamp;
  await no({ stamp: theirs }, /lost touch/);
  r.desk.pause(true);
  await no({}, /paused/);
  assert.equal(r.sentOrders().length, 0);
  await r.desk.flatten({ account: "Sim101", symbol: "CME:NQ1!" });
  assert.deepEqual(r.calls.at(-1).slice(0, 3), ["POST", "/flatten", { root: "NQ", account: "Sim101" }], "flatten works while paused");
  r.desk.pause(false);
  assert.equal((await r.order()).state, "sent");
});

test("a lost answer is unknown: not sent again, and no more on that account until you've checked", async () => {
  let how = "lost";
  const r = rig(async (q, p) => {
    if (how === "lost") throw Object.assign(new Error("no answer"), { sent: true });
    if (how === "closed") throw Object.assign(new Error("refused"), { sent: false });
    if (how === "500") return { status: 500, body: { error: "boom" } };
    if (how === "409") return { status: 409, body: { error: "The price moved. Nothing was sent" } };
    return fine(q, p);
  });
  r.desk.set({ accounts: [{ name: "Sim101", max: 2 }, { name: "Sim102", max: 1 }] });
  r.token = O.unlock(r.t);
  const a = await r.order();
  assert.equal(a.state, "unknown");
  assert.equal(r.desk.pressed(a.id).state, "unknown");
  assert.equal(r.desk.pressed("never-heard-of-it").state, "never");
  how = "fine";
  await assert.rejects(r.order(), /had no answer/);
  assert.equal((await r.order({ account: "Sim102" })).state, "sent", "another account goes on");
  await r.desk.flatten({ account: "Sim101", all: true }); // always there
  r.desk.checked(a.id);
  assert.equal((await r.order()).state, "sent");
  // found in NinjaTrader after all: it clears by itself
  how = "500";
  const b = await r.order();
  assert.equal(b.state, "unknown", "an error once it got there says nothing about whether it went");
  r.sent = [{ id: b.id, state: "Filled", filled: 1, avg: 21000 }];
  await r.desk.state(r.token, "CME:NQ1!");
  assert.equal(r.desk.pressed(b.id).state, "sent");
  how = "closed";
  assert.match((await r.order()).error, /Nothing was sent/);
  how = "409";
  assert.deepEqual([(await r.order()).state, r.sentOrders().length], ["refused", 6]);
  assert.ok(JSON.parse(fs.readFileSync(path.join(DATA, "orders-log.json"), "utf8")).length >= 5, "a record of each press is kept");
});

// 23 Dec 2026: what was pressed lived in memory only, so a restart forgot an order nobody had heard
// back about, and took another one on the same account.
const LOG = path.join(DATA, "orders-log.json");
const TWO = [{ name: "Sim101", max: 2 }, { name: "Sim102", max: 1 }];
// Quant Terminal started again: a new desk on the same files, unlocked again
const restarted = (answer, t) => rig(answer, t);
const freshDesk = (answer) => {
  fs.rmSync(LOG, { force: true });
  fs.rmSync(`${LOG}.unreadable`, { force: true });
  fs.rmSync(FILE, { force: true });
  const r = rig(answer);
  r.desk.set({ accounts: TWO });
  r.token = O.unlock(r.t);
  return r;
};
const lose = async () => {
  throw Object.assign(new Error("no answer"), { sent: true });
};

// 23 Dec 2026: NinjaTrader closing while the ticket was open stopped the page's ticket for good, with a
// simulation account shown as real money: the accounts came without their kind and what they hold.
test("while NinjaTrader isn't answering, the accounts keep their kind and nothing is said to be open", async () => {
  for (const [how, why] of [[lose, /isn't answering/], [async () => ({ status: 404, body: { error: "Unknown path /orders" } }), /from before orders/], [async () => ({ status: 500, body: { error: "boom" } }), /boom/]]) {
    const desk = O.orderDesk({ url: () => "http://127.0.0.1:1", target: orderTarget, now: () => 1e12, ask: how });
    fs.rmSync(LOG, { force: true });
    fs.rmSync(FILE, { force: true });
    desk.set({ accounts: [{ name: "Sim101", max: 2 }, { name: "Real-1", live: true, max: 1 }] });
    const s = await desk.state(O.unlock(1e12), "CME:NQ1!");
    assert.equal(s.answering, false);
    assert.match(s.error, why);
    assert.deepEqual(s.accounts, [
      { name: "Sim101", live: false, max: 2, sim: true, connected: false, positions: [], orders: [] },
      { name: "Real-1", live: true, max: 1, sim: false, connected: false, positions: [], orders: [] },
    ]);
    assert.match(whyNot({ state: s, account: s.accounts[0], pane: {}, busy: false, lost: null }), why);
  }
});

test("a restart remembers an order without an answer: its account waits until you've checked", async () => {
  const a = await freshDesk(lose).order();
  assert.equal(a.state, "unknown");
  let r = restarted(fine, 1e12 + 60000);
  await assert.rejects(r.order(), /had no answer/);
  assert.equal(r.sentOrders().length, 0);
  assert.equal((await r.order({ account: "Sim102" })).state, "sent", "the other account goes on");
  const s = await r.desk.state(r.token, "CME:NQ1!");
  assert.deepEqual(s.unsure.map((x) => [x.id, x.account, x.at]), [[a.id, "Sim101", 1e12]], "and the ticket can say which and when");
  await r.desk.flatten({ account: "Sim101", all: true }); // always there
  // the same press again, from a page that never heard: never a second order
  assert.equal((await r.order({ id: a.id })).state, "unknown");
  // through as many restarts as it takes, and turning orders off and on again
  r.desk.off();
  r = restarted(fine, 1e12 + 120000);
  r.desk.set({ accounts: TWO });
  r.token = O.unlock(r.t);
  await assert.rejects(r.order(), /had no answer/);
  r.desk.checked(a.id);
  assert.equal((await r.order()).state, "sent");
  r = restarted(fine, 1e12 + 180000);
  assert.equal((await r.order()).state, "sent", "checked stays checked");
});

test("after a restart, NinjaTrader saying it has the order clears it by itself", async () => {
  const a = await freshDesk(lose).order();
  const r = restarted(fine);
  r.sent = [{ id: a.id, state: "Filled", filled: 1, avg: 21000 }];
  assert.deepEqual((await r.desk.state(r.token, "CME:NQ1!")).unsure, []);
  assert.equal((await r.order()).state, "sent");
});

test("an order still on its way when Quant Terminal stopped counts as unanswered", async () => {
  let seen = null;
  const r = freshDesk(async () => {
    seen = JSON.parse(fs.readFileSync(LOG, "utf8"));
    return new Promise(() => {}); // and the program stops here
  });
  r.order({ id: "on-its-way-when-it-stopped" });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(seen.map((x) => [x.id, x.state]), [["on-its-way-when-it-stopped", "sending"]], "written down before it goes");
  const again = restarted(fine);
  assert.equal(again.desk.pressed("on-its-way-when-it-stopped").state, "unknown");
  assert.equal(again.desk.pressed("one-that-never-arrived").state, "never");
  await assert.rejects(again.order(), /had no answer/);
});

test("a log that's gone or broken: every account waits until you've checked, and nothing is called never sent", async () => {
  for (const spoil of [() => fs.rmSync(LOG), () => fs.writeFileSync(LOG, '[{"id":'), () => fs.writeFileSync(LOG, "{}"), () => fs.writeFileSync(LOG, "[null]")]) {
    await freshDesk(lose).order();
    spoil();
    let r = restarted(fine);
    for (const account of ["Sim101", "Sim102"]) await assert.rejects(r.order({ account }), /had no answer/);
    assert.equal(r.desk.pressed("some-press-from-before").state, "unknown");
    const [lost] = (await r.desk.state(r.token, "CME:NQ1!")).unsure;
    assert.equal(lost.account, "*");
    assert.match(unsureText([lost])[0], /on any account/);
    r.desk.checked(lost.id);
    assert.equal((await r.order()).state, "sent");
    r = restarted(fine);
    assert.equal((await r.order({ account: "Sim102" })).state, "sent", "a new log starts from there");
  }
  // orders never turned on here: nothing to have lost
  const r = freshDesk(fine);
  assert.deepEqual(JSON.parse(fs.readFileSync(LOG, "utf8")), []);
  assert.equal((await r.order()).state, "sent");
});

test("an order that can't be written down isn't sent; an answer that can't be still counts, and blocks after a restart", async () => {
  const write = fs.writeFileSync;
  const full = (file, ...x) => {
    if (String(file).includes("orders-log")) throw Object.assign(new Error("no space left"), { code: "ENOSPC" });
    return write(file, ...x);
  };
  let r = freshDesk(fine);
  fs.writeFileSync = full;
  try {
    const a = await r.order();
    assert.equal(a.state, "refused");
    assert.match(a.error, /nothing was sent/);
    assert.equal(r.sentOrders().length, 0);
  } finally {
    fs.writeFileSync = write;
  }
  r = freshDesk(async (q) => {
    fs.writeFileSync = full;
    return fine(q);
  });
  try {
    assert.equal((await r.order()).state, "sent");
  } finally {
    fs.writeFileSync = write;
  }
  await assert.rejects(restarted(fine).order(), /had no answer/);
});

test("300 later orders don't push out one still waiting", async () => {
  let lost = true;
  const r = freshDesk((q) => (lost ? lose() : fine(q)));
  const a = await r.order();
  lost = false;
  for (let i = 0; i < 305; i++) await r.order({ account: "Sim102" });
  await assert.rejects(r.order(), /had no answer/);
  const log = JSON.parse(fs.readFileSync(LOG, "utf8"));
  assert.ok(log.length <= 300 && log.some((x) => x.id === a.id && x.state === "unknown"));
  await assert.rejects(restarted(fine).order(), /had no answer/);
});

test("a log held for a moment by another program (antivirus) is read again, not written over", async () => {
  await freshDesk(fine).order();
  const before = fs.readFileSync(LOG, "utf8");
  const read = fs.readFileSync;
  const r = restarted(fine);
  fs.readFileSync = (file, ...x) => {
    if (String(file) === LOG) throw Object.assign(new Error("busy"), { code: "EBUSY" });
    return read(file, ...x);
  };
  try {
    await assert.rejects(r.order(), /had no answer/, "not known yet, so no order");
  } finally {
    fs.readFileSync = read;
  }
  assert.equal(fs.readFileSync(LOG, "utf8"), before);
  assert.equal((await r.order()).state, "sent");
  freshDesk(fine); // nothing left waiting for the tests below
});

test("asking the add-on: whether an order can have got there", async () => {
  const dead = await deadPort();
  dead.close();
  await assert.rejects(O.askAddon(`http://127.0.0.1:${dead.port}`, "POST", "/order", {}, "k", 3000), (e) => e.sent === false);
  let hits = 0;
  const s = http.createServer((req, res) => {
    hits++;
    if (req.url.startsWith("/hang")) return;
    if (req.url.startsWith("/cut")) return req.socket.destroy();
    if (req.url.startsWith("/junk")) return res.end("<html>");
    res.end(JSON.stringify({ key: req.headers["x-qt-orders"], origin: req.headers.origin || null, method: req.method }));
  });
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  const at = `http://127.0.0.1:${s.address().port}`;
  assert.deepEqual((await O.askAddon(at, "POST", "/ok", {}, "k")).body, { key: "k", origin: null, method: "POST" });
  for (const p of ["/hang", "/cut", "/junk"]) await assert.rejects(O.askAddon(at, "POST", p, {}, "k", 300), (e) => e.sent === true, p);
  assert.equal(hits, 4, "each asked once");
  s.closeAllConnections();
  s.close();
});

test("the buttons: when they can't be pressed, and what a press came to", () => {
  const pane = { cfg: { symbol: "CME:NQ1!" }, provider: "NinjaTrader" };
  const account = { name: "Sim101", connected: true };
  const state = { answering: true, symbol: "CME:NQ1!", quote: { live: true }, unsure: [] };
  const why = (o) => whyNot({ state, account, pane, busy: false, lost: null, ...o });
  assert.equal(why({}), "");
  assert.match(why({ pane: { ...pane, replay: {} } }), /in replay/);
  assert.match(why({ pane: { ...pane, provider: "Yahoo" } }), /delayed/);
  assert.match(why({ state: { ...state, quote: { live: false } } }), /No live price/);
  assert.match(why({ state: { ...state, symbol: "CME:GC1!" } }), /Loading this market/);
  assert.match(why({ state: { ...state, answering: false, error: "closed" } }), /closed/);
  assert.match(why({ state: { ...state, unsure: [{ account: "Sim101" }] } }), /Check NinjaTrader/);
  assert.match(why({ state: { ...state, unsure: [{ account: "*" }] } }), /Check NinjaTrader/);
  assert.match(why({ account: { ...account, connected: false } }), /isn't connected/);
  assert.match(why({ busy: true }), /Sending/);
  assert.match(why({ lost: "x" }), /Check NinjaTrader/);
  assert.match(why({ account: null }), /Pick an account/);
  assert.match(outcome({ what: "Buy 1", state: "unknown" }).text, /may or may not be in/);
  const waiting = [{ id: "a", account: "Sim101", what: "Buy 1 NQ 03-27 market", at: 1e12 }];
  assert.match(unsureText(waiting)[0], /Buy 1 NQ 03-27 market on Sim101, .*may or may not be in/);
  assert.deepEqual(unsureText(waiting, "a"), [], "not twice when it's the ticket's last order");
  assert.match(outcome({ what: "Buy 1", state: "sent", order: { state: "Filled", avg: 21000 } }).text, /filled at 21,000/);
  assert.match(outcome({ what: "Buy 1", state: "sent", order: { state: "Rejected" } }).text, /rejected/);
});

// ---------- the real server, with the demo bridge ----------
const people = await import("../lib/people.js");
const bridgePort = await freePort();
fs.writeFileSync(path.join(DATA, "feeds.json"), JSON.stringify({ ninjatrader: { url: `http://127.0.0.1:${bridgePort}` } }));
const bridge = spawn(process.execPath, [fileURLToPath(new URL("../ninjatrader/mock-bridge.js", import.meta.url))], { env: { ...process.env, QT_NT_PORT: String(bridgePort) }, stdio: "ignore" });
const { start } = await import("../server.js");
const { server, port } = await start(0);
after(() => {
  bridge.kill();
  server.closeAllConnections?.();
  server.close();
});
const jar = {};
const call = async (p, { method = "GET", headers = {}, who, body } = {}) => {
  const r = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers: { "x-qt": "1", "Content-Type": "application/json", ...headers, ...(jar[who] ? { Cookie: Object.values(jar[who]).join("; ") } : {}) }, body: body && JSON.stringify(body) });
  for (const c of r.headers.getSetCookie()) if (who) (jar[who] ||= {})[c.split("=")[0]] = c.split(";")[0];
  return { status: r.status, cookies: r.headers.getSetCookie(), ...(await r.json()) };
};

test("turning it on: at this computer, with your password, and a box for real accounts", async () => {
  fs.rmSync(FILE, { force: true });
  for (let i = 0; i < 40 && (await call("/api/orders/setup")).status !== 200; i++) await new Promise((r) => setTimeout(r, 150));
  const all = await call("/api/orders/setup");
  assert.deepEqual(all.accounts.map((a) => [a.name, a.sim]), [["Sim101", true], ["Sim102", true], ["Demo-Real", false]]);
  const sim = [{ name: "Sim101", max: 2 }];
  assert.equal((await call("/api/orders/setup", { method: "PUT", body: { accounts: sim, password: "x" } })).status, 409, "no password of your own yet");
  people.setOwner({ name: "Me", password: "owner-pass-1" });
  assert.equal((await call("/api/orders/setup", { method: "PUT", body: { accounts: sim, password: "wrong-pass" } })).status, 403);
  const real = [...sim, { name: "Demo-Real", max: 1, live: true }];
  assert.match((await call("/api/orders/setup", { method: "PUT", body: { accounts: real, password: "owner-pass-1" } })).error, /real money/);
  assert.equal(fs.existsSync(FILE), false);
  const tail = { "Tailscale-User-Login": "me@example.com", "X-Forwarded-For": "100.64.0.2" };
  const signedIn = await call("/api/login", { method: "POST", who: "me", body: { name: "Me", password: "owner-pass-1" } });
  assert.equal(signedIn.status, 200);
  const far = await call("/api/orders/setup", { method: "PUT", who: "me", headers: tail, body: { accounts: sim, password: "owner-pass-1" } });
  assert.match(far.error, /only set at the computer/, "not from the phone, even as you");
  const on = await call("/api/orders/setup", { method: "PUT", who: "me", body: { accounts: real, password: "owner-pass-1", understood: true } });
  assert.deepEqual([on.status, on.on, on.unlocked], [200, true, true]);
  assert.match(on.cookies[0], /HttpOnly; SameSite=Strict/);
});

test("this page buys and flattens on the demo accounts; a page without your unlock can't", async () => {
  const get = () => call("/api/orders?symbol=CME:NQ1!", { who: "me" });
  let s = await get();
  assert.deepEqual([s.answering, s.quote.live, s.accounts.map((a) => a.live)], [true, true, [false, true]]);
  const order = async (over = {}, who = "me") => {
    s = await get();
    return call("/api/orders/place", { method: "POST", who, body: { id: id(), stamp: s.stamp, account: "Sim101", symbol: "CME:NQ1!", instrument: s.quote.instrument, side: "B", type: "market", qty: 1, seen: s.quote.last, ...over } });
  };
  const locked = await order({}, "nobody");
  assert.deepEqual([locked.status, locked.locked], [403, true], "knowing the stamp isn't enough, nor being on this PC");
  assert.equal((await order()).order.state, "Filled");
  assert.match((await order({ qty: 2 })).error, /over your limit of 2/);
  assert.match((await order({ seen: 1000 })).error, /price moved/);
  assert.match((await order({ type: "stop", price: Math.round(s.quote.last) - 50 })).error, /goes above/);
  const lim = await order({ type: "limit", price: Math.round(s.quote.last * 0.99) });
  assert.equal(lim.order.state, "Working");
  s = await get();
  const a = s.accounts[0];
  assert.deepEqual([a.positions[0].qty, a.orders.length], [1, 1]);
  assert.equal((await call("/api/orders/cancel", { method: "POST", who: "me", body: { account: "Sim101", ref: a.orders[0].ref } })).asked, 1);
  assert.equal((await call("/api/orders/cancel", { method: "POST", who: "me", body: { account: "Sim101", ref: a.orders[0].ref } })).status, 404);
  assert.equal((await call("/api/orders/flatten", { method: "POST", who: "me", body: { account: "Sim101", symbol: "CME:NQ1!" } })).asked, 1);
  assert.deepEqual((await get()).accounts[0].positions, []);
  // 23 Dec 2026: after a roll, flattening NQ on the NQ chart left a position in last month's contract open
  assert.equal((await order({ instrument: "NQ 09-26" })).order.state, "Filled");
  assert.equal((await order()).order.state, "Filled");
  assert.deepEqual((await get()).accounts[0].positions.map((p) => p.qty), [1, 1]);
  const flat = (symbol) => call("/api/orders/flatten", { method: "POST", who: "me", body: { account: "Sim101", symbol } });
  assert.equal((await flat("CME:ES1!")).asked, 0, "another market is left alone, and the page hears nothing was open");
  assert.equal((await flat("CME:NQ1!")).asked, 2);
  assert.deepEqual((await get()).accounts[0].positions, []);
  // a chart of one contract: that one only
  await order({ instrument: "NQ 09-26" });
  assert.equal((await flat("CME:NQH2027")).asked, 0);
  assert.equal((await flat("CME:NQU2026")).asked, 1);
});

test("nobody else: the public link, people you let in, other web pages; and off is off from anywhere of yours", async () => {
  const funnel = { "Tailscale-Funnel-Request": "?1", "X-Forwarded-For": "203.0.113.9" };
  people.addPerson({ name: "Sam", password: "guest-pass-1" });
  const t = (await call("/api/login", { method: "POST", body: { name: "Sam", password: "guest-pass-1" } })).ticket;
  await call("/api/login/new-password", { method: "POST", who: "sam", body: { ticket: t, password: "sams-own-pass" } });
  for (const p of ["/api/orders", "/api/orders/setup", "/api/orders/pressed?id=x"]) {
    assert.equal((await call(p, { who: "sam" })).status, 403, `a guest: ${p}`);
    assert.equal((await call(p)).status, 401, `nobody: ${p}`);
    const pub = await call(p, { who: "me", headers: funnel });
    assert.deepEqual([pub.status, pub.privateOnly], [403, true], `you, unlocked, on the public link: ${p}`);
  }
  for (const p of ["place", "flatten", "cancel", "unlock", "pause", "off", "checked"]) {
    assert.equal((await call(`/api/orders/${p}`, { method: "POST", who: "sam", body: {} })).status, 403, p);
    assert.equal((await call(`/api/orders/${p}`, { method: "POST", who: "me", headers: funnel, body: {} })).status, 403, p);
    const evil = await fetch(`http://127.0.0.1:${port}/api/orders/${p}`, { method: "POST", headers: { "x-qt": "1", Origin: "https://evil.example", Cookie: Object.values(jar.me).join("; ") }, body: "{}" });
    assert.equal(evil.status, 403, `another web page: ${p}`);
    await evil.text();
  }
  // the bridge itself, asked by some other program on this PC
  const direct = await fetch(`http://127.0.0.1:${bridgePort}/order?account=Sim101&side=B&type=market&qty=1`, { method: "POST" });
  assert.equal(direct.status, 403, "reading prices needs no key; orders do");
  await call("/api/orders/lock", { method: "POST", who: "me", body: {} });
  assert.equal((await call("/api/orders/place", { method: "POST", who: "me", body: {} })).locked, true);
  assert.equal((await call("/api/orders/unlock", { method: "POST", who: "me", body: { password: "nope-nope" } })).status, 403);
  assert.equal((await call("/api/orders/unlock", { method: "POST", who: "me", body: { password: "owner-pass-1" } })).unlocked, true);
  assert.equal((await call("/api/orders/off", { method: "POST", who: "me", body: {} })).on, false);
  assert.equal(fs.existsSync(FILE), false);
  assert.match((await call("/api/orders/unlock", { method: "POST", who: "me", body: { password: "owner-pass-1" } })).error, /is off/);
});
