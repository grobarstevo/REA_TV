// Your trades of the day: fills into trades, a copier's as one, their replays kept and erased, and
// nobody but you getting at them.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.QT_OFFLINE = "1";
process.env.HOST = "127.0.0.1";
const DATA = (process.env.QT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qt-trades-")));
const { roundTrips, groupTrades, tradeFor, dayTotals, roundTurn, COMMISSION, chartFamily, chartSymbol, signed, money } = await import("../public/lib/trades.js");
const { CONTRACTS } = await import("../public/lib/contracts.js");
const { tradeKeeper, settings, dayStart, nextErase, stepFor, marksFrom, marksText } = await import("../lib/trades.js");
const MIN = 60000,
  H = 3600000;

let id = 0;
const fill = (time, side, qty, price, account = "A1", instrument = "NQ 03-27") => ({ id: `f${++id}`, account, sim: true, instrument, side, qty, price, time });

test("a trade is from flat back to flat, with adds, partial exits and the average prices", () => {
  const [t] = roundTrips([fill(1, "B", 1, 100), fill(2, "B", 1, 110), fill(3, "S", 1, 120), fill(4, "S", 1, 130)]);
  assert.deepEqual([t.dir, t.qty, t.entry, t.exit, t.points, t.pnl, t.open], [1, 2, 105, 125, 20, 800, false]);
  const [s] = roundTrips([fill(1, "S", 2, 100, "A1", "MNQ 03-27"), fill(2, "B", 2, 90, "A1", "MNQ 03-27")]);
  assert.deepEqual([s.dir, s.points, s.pnl, s.family], [-1, 10, 40, "NQ"]);
  const [o] = roundTrips([fill(1, "B", 2, 100), fill(2, "S", 1, 104)]);
  assert.deepEqual([o.open, o.exitTime, o.points, o.pnl], [true, null, 4, 80], "half out: what that half made");
});

test("turning around in one order is two trades, and the same fill twice counts once", () => {
  const f = [fill(1, "B", 1, 100), fill(2, "S", 3, 105), fill(3, "B", 2, 95)];
  const t = roundTrips([...f, ...f].reverse());
  assert.deepEqual(t.map((x) => [x.dir, x.qty, x.points, x.open]), [[1, 1, 5, false], [-1, 2, 10, false]]);
  assert.deepEqual(roundTrips(null), []);
  assert.deepEqual(roundTrips([{ ...fill(1, "B", 0, 1) }, { ...fill(1, "B", 1, NaN) }]), []);
});

test("a copied trade is one trade, micros with the mini; getting back in is another", () => {
  const f = [];
  const all = [["A1", "NQ 03-27", 1], ["A2", "NQ 03-27", 1], ["A3", "MNQ 03-27", 5]];
  all.forEach(([a, i, q], k) => f.push(fill(1000 + k * 900, "B", q, 100 + k, a, i), fill(60000 + k * 900, "S", q, 110, a, i)));
  f.push(fill(62000, "B", 1, 111, "A1"), fill(63000, "S", 1, 112, "A1")); // straight back in
  const g = groupTrades(roundTrips(f));
  assert.deepEqual(g.map((x) => x.trips.length), [3, 1]);
  const t = tradeFor(g[0]);
  assert.deepEqual([t.account, t.accounts, t.pnl, t.totalPnl], ["A1", 3, 200, 200 + 180 + 80]);
  assert.equal(tradeFor(g[0], "A3").root, "MNQ");
  assert.equal(tradeFor(g[1], "A3"), null, "not on that account");
  assert.equal("ids" in t, false);
});

test("commission: the usual rate for the market, or yours, for every contract in and out", () => {
  assert.deepEqual([roundTurn("NQ"), roundTurn("MNQ"), roundTurn("GC"), roundTurn("MGC")], [5.14, 1.88, 5.68, 2.58]);
  assert.deepEqual([roundTurn("NQ", { mini: 4, micro: null }), roundTurn("MNQ", { mini: 4, micro: null }), roundTurn("NQ", { mini: 0 })], [4, 1.88, 0]);
  assert.equal(roundTurn("XX"), null);
  for (const k of Object.keys(CONTRACTS)) assert.ok(COMMISSION[k] > 0, `${k} has a rate`);
  const of = (fills, own) => tradeFor(groupTrades(roundTrips(fills))[0], "", own);
  // 2 NQ, 20 points: $800, less two round turns
  const two = [fill(1, "B", 2, 100), fill(2, "S", 1, 115), fill(3, "S", 1, 125)];
  assert.deepEqual([of(two).points, of(two).pnl, of(two).fees, of(two).net], [20, 800, 10.28, 789.72]);
  assert.deepEqual([of(two, { mini: 3.5 }).fees, of(two, { mini: 3.5 }).net], [7, 793]);
  // added to and taken off along the way: 3 contracts in and out in all, whatever the most held was
  const adds = [fill(1, "B", 2, 100), fill(2, "S", 1, 101), fill(3, "B", 1, 100), fill(4, "S", 2, 101)];
  assert.deepEqual([of(adds).qty, of(adds).fees, of(adds).net], [2, 15.42, 44.58]);
  // a tick won on a micro is still a dollar lost
  const tick = of([fill(1, "S", 1, 100, "A1", "MNQ 03-27"), fill(2, "B", 1, 99.75, "A1", "MNQ 03-27")]);
  assert.deepEqual([tick.points, tick.pnl, tick.net], [0.25, 0.5, -1.38]);
  // still open: what's out so far, and nothing at all before that
  assert.deepEqual([of([fill(1, "B", 2, 100), fill(2, "S", 1, 104)]).net, of([fill(1, "B", 2, 100)]).net, of([fill(1, "B", 2, 100)]).fees], [74.86, null, null]);
  // a market whose dollars aren't known: points only
  const odd = of([fill(1, "B", 1, 100, "A1", "XX 03-27"), fill(2, "S", 1, 101, "A1", "XX 03-27")]);
  assert.deepEqual([odd.points, odd.net, odd.fees], [1, null, null]);
});

test("the day so far: dollars after commission, and points market by market", () => {
  const f = [];
  const trade = (at, inst, side, p1, p2, q = 1, acc = "A1") => f.push(fill(at, side, q, p1, acc, inst), fill(at + 1000, side === "B" ? "S" : "B", q, p2, acc, inst));
  trade(1e6, "NQ 03-27", "B", 100, 120.25, 1); // +20.25: +$405, net 399.86
  trade(2e6, "MNQ 03-27", "S", 100, 110, 5); // -10: -$100, net -109.40
  trade(3e6, "GC 02-27", "B", 2600, 2603.1, 1); // +3.1: +$310, net 304.32
  trade(3e6 + 500, "GC 02-27", "B", 2600, 2603.1, 1, "A2"); // the copy of it
  f.push(fill(4e6, "B", 1, 100)); // still open: not counted
  const d = dayTotals(groupTrades(roundTrips(f)).map((g) => tradeFor(g)));
  assert.deepEqual(d, { count: 3, wins: 2, net: 594.78, fees: 20.22, totalNet: 899.1, points: [{ market: "NQ", points: 10.25 }, { market: "GC", points: 3.1 }] });
  assert.deepEqual(dayTotals([]), { count: 0, wins: 0, net: null, fees: 0, totalNet: 0, points: [] });
});

test("which chart a trade goes on", () => {
  assert.equal(chartFamily("CME:MNQ1!"), "NQ");
  assert.equal(chartFamily("CME:GCG2027"), "GC");
  assert.equal(chartFamily("CME:M2K1!"), "RTY");
  assert.equal(chartFamily("BINANCE:BTCUSDT"), null);
  assert.equal(chartSymbol("NQ 03-27", "NQ 03-27"), "CME:NQ1!");
  assert.equal(chartSymbol("NQ 06-27", "NQ 03-27"), "CME:NQM2027");
  assert.equal(chartSymbol("NQ 03-27"), "CME:NQ1!");
  assert.equal(signed(-3.255), "−3.26");
  assert.equal(money(1234.5), "+$1,234.50");
});

// a keeper on a clock of its own, with made-up candles
const NOON = new Date(2027, 0, 12, 12, 0).getTime();
function rig(t = NOON) {
  const r = { t, fills: [], fail: null, asked: [], changes: 0 };
  const candles = async (symbol, tf, limit) => {
    if (r.noCandles) throw new Error("none");
    if (r.noSeconds && /s$/.test(tf)) throw new Error("no seconds");
    r.asked.push([symbol, tf, limit]);
    const s = tf === "1m" ? 60 : Number(tf.replace("s", ""));
    const end = Math.floor(r.t / 1000 / s) * s;
    return Array.from({ length: limit }, (_, i) => ({ time: end - (limit - 1 - i) * s, open: 1, high: 2, low: 0, close: 1, volume: 5 }));
  };
  r.keep = tradeKeeper({
    now: () => r.t,
    fills: async (since, removed) => {
      if (r.fail) throw r.fail;
      r.told = removed;
      return { fills: r.fills.filter((f) => f.time >= since), removed: r.theirs ? [r.theirs()] : [] };
    },
    candles,
    onChange: () => r.changes++,
  });
  return r;
}
const wipe = () => ["trades.json", "trades-settings.json", "trade-clips"].forEach((f) => fs.rmSync(path.join(DATA, f), { recursive: true, force: true }));
const clips = () => (fs.existsSync(path.join(DATA, "trade-clips")) ? fs.readdirSync(path.join(DATA, "trade-clips")) : []);

test("a trade shows at once, its replay when it ends, and the full one after the tail", async () => {
  wipe();
  const r = rig();
  r.fills.push(fill(NOON - 4 * MIN, "B", 1, 100));
  await r.keep.tick();
  let [t] = r.keep.list().trades;
  assert.deepEqual([t.open, t.replay], [true, "waiting"]);
  assert.deepEqual(clips(), []);
  r.fills.push(fill(NOON, "S", 1, 110));
  r.t = NOON + 5000;
  await r.keep.tick();
  [t] = r.keep.list().trades;
  assert.deepEqual([t.open, t.points, t.replay], [false, 10, "partial"]);
  const n = r.asked.length;
  await r.keep.tick();
  assert.equal(r.asked.length, n, "nothing asked again until the tail has passed");
  r.t = NOON + 5 * MIN + 1000;
  await r.keep.tick();
  assert.equal(r.keep.list().trades[0].replay, "ready");
  const c = r.keep.replay(t.id);
  assert.equal(c.from, (NOON - 34 * MIN) / 1000);
  assert.equal(c.until, (NOON + 5 * MIN) / 1000);
  assert.ok(c.fine.every((b) => b[0] * 1000 >= NOON - 34 * MIN - 5000 && b[0] * 1000 <= NOON + 5 * MIN), "only from the lead-up to the tail");
  assert.ok(c.minutes.length > 1400 && c.minutes.at(-1)[0] * 1000 <= NOON + 5 * MIN, "a day before it, and nothing after");
  assert.equal(c.trade.points, 10);
  await r.keep.tick();
  assert.equal(r.asked.length, n + 2, "kept once more, then left alone");
  assert.equal(r.keep.replay("../state"), null);
  assert.equal(r.keep.replay("NQ-1-long"), null);
});

test("erased at midnight, and not taken in again from NinjaTrader", async () => {
  wipe();
  const r = rig();
  r.fills.push(fill(NOON - 10 * MIN, "B", 1, 100), fill(NOON - 6 * MIN, "S", 1, 110));
  await r.keep.tick();
  assert.equal(clips().length, 1);
  const { erasesAt } = r.keep.list();
  assert.equal(erasesAt, new Date(2027, 0, 13).getTime());
  r.t = erasesAt - 1000;
  await r.keep.tick();
  assert.equal(r.keep.list().trades.length, 1);
  r.t = erasesAt + 1000;
  await r.keep.tick();
  assert.equal(r.keep.list().trades.length, 0);
  assert.deepEqual(clips(), []);
  assert.doesNotMatch(fs.readFileSync(path.join(DATA, "trades.json"), "utf8"), /A1/, "no account name left either");
});

test("the app being off at midnight changes nothing: erased when it starts, stray files too", async () => {
  wipe();
  const r = rig();
  r.fills.push(fill(NOON - 10 * MIN, "B", 1, 100), fill(NOON - 6 * MIN, "S", 1, 110));
  await r.keep.tick();
  fs.writeFileSync(path.join(DATA, "trade-clips", "NQ-1700000000000-long.json"), "{}");
  const again = rig(NOON + 24 * H);
  assert.deepEqual(clips(), []);
  assert.equal(again.keep.list().trades.length, 0);
});

// two trades of the day: +$200 copied to a second account, and a −$100 experiment on simulation
const twoTrades = () => [
  fill(NOON - 50 * MIN, "B", 1, 100), fill(NOON - 50 * MIN + 900, "B", 1, 100, "A2"),
  fill(NOON - 45 * MIN, "S", 1, 110), fill(NOON - 45 * MIN + 900, "S", 1, 110, "A2"),
  fill(NOON - 30 * MIN, "B", 1, 110, "Sim101"), fill(NOON - 25 * MIN, "S", 1, 105, "Sim101"),
];

test("a trade you remove leaves the list and the day's total, stays out, and can be put back", async () => {
  wipe();
  const r = rig();
  r.fills.push(...twoTrades());
  await r.keep.tick();
  let day = r.keep.list();
  assert.deepEqual(dayTotals(day.trades), { count: 2, wins: 1, net: 89.72, fees: 10.28, totalNet: 284.58, points: [{ market: "NQ", points: 5 }] });
  const sim = day.trades[1].id;
  day = r.keep.remove(sim);
  assert.deepEqual(dayTotals(day.trades), { count: 1, wins: 1, net: 194.86, fees: 5.14, totalNet: 389.72, points: [{ market: "NQ", points: 10 }] }, "its dollars, its commission and its points are out");
  assert.equal(day.removed[0].net, -105.14);
  assert.equal(r.keep.set({ mini: 4 }).removed[0].net, -104, "your own commission counts for a removed one too");
  assert.equal(dayTotals(r.keep.set({ mini: null }).trades).net, 194.86);
  assert.deepEqual(day.removed.map((t) => [t.id, t.account, t.replay]), [[sim, "Sim101", "ready"]]);
  const changes = r.changes;
  r.keep.remove(sim);
  assert.equal(r.changes, changes, "removed already: nothing to tell anyone");
  // the same fills read again, after a restart, and after turning trades off and on
  await r.keep.tick();
  assert.equal(r.keep.list().trades.length, 1);
  const again = rig();
  again.fills = r.fills;
  assert.deepEqual([again.keep.list().trades.length, again.keep.list().removed.length], [1, 1]);
  again.keep.set({ on: false });
  assert.doesNotMatch(fs.readFileSync(path.join(DATA, "trades.json"), "utf8"), /A1|A2|Sim101/);
  again.keep.set({ on: true });
  await again.keep.tick();
  assert.deepEqual([again.keep.list().trades.length, again.keep.list().removed.length], [1, 1]);
  // back, with its replay
  assert.ok(again.keep.replay(sim), "its replay is still there");
  day = again.keep.remove(sim, false);
  assert.deepEqual([day.removed.length, dayTotals(day.trades).net], [0, 89.72]);
  assert.equal(again.keep.remove("NQ-1700000000000-long"), null);
  assert.equal(dayTotals(null).count, 0);
});

test("removing a trade on one account's list takes the copies with it, and an open one stays out when it ends", async () => {
  wipe();
  const r = rig();
  r.fills.push(...twoTrades().slice(0, 4), fill(NOON - MIN, "B", 1, 100));
  r.keep.set({ account: "A2" });
  await r.keep.tick();
  const copied = r.keep.list().trades[0].id;
  r.keep.remove(copied);
  const day = r.keep.set({ account: "" });
  assert.deepEqual([day.trades.length, day.trades[0].open, day.removed[0].accounts], [1, true, 2]);
  r.keep.remove(day.trades[0].id);
  r.fills.push(fill(NOON, "S", 1, 90));
  r.t = NOON + 5000;
  await r.keep.tick();
  assert.equal(r.keep.list().trades.length, 0, "it ended, and still doesn't count");
  assert.equal(r.keep.list().removed.length, 2);
  // forgotten with the day
  r.t = NOON + 24 * H;
  await r.keep.tick();
  assert.equal(r.keep.marks(), "");
});

test("the PC and the laptop tell each other what you removed; the newest word counts", async () => {
  wipe();
  const fills = twoTrades();
  const pc = rig(),
    laptop = rig();
  pc.fills = laptop.fills = fills;
  laptop.theirs = () => (pc.keep.takeMarks(laptop.told), pc.keep.marks()); // as server.js does it
  await pc.keep.tick();
  await laptop.keep.tick();
  const [first, sim] = pc.keep.list().trades.map((t) => t.id);
  pc.keep.remove(sim);
  await laptop.keep.tick();
  assert.deepEqual(laptop.keep.list().removed.map((t) => t.id), [sim], "PC to laptop");
  laptop.keep.remove(first);
  const heard = pc.changes;
  await laptop.keep.tick();
  assert.equal(pc.keep.list().trades.length, 0, "laptop to PC");
  assert.equal(pc.changes, heard + 1, "its open pages are told");
  laptop.keep.remove(sim, false);
  await laptop.keep.tick();
  assert.deepEqual(pc.keep.list().trades.map((t) => t.id), [sim], "put back on both");
  assert.deepEqual(marksFrom(marksText(marksFrom(pc.keep.marks()))), marksFrom(pc.keep.marks()));
  assert.deepEqual(marksFrom("nonsense,<b>.1.1,0123456789abcdef.1"), {}, "only codes and times are taken");
  assert.doesNotMatch(pc.keep.marks(), /A1|Sim/);
});

test("a trade held over midnight stays, with its entry", async () => {
  wipe();
  const midnight = new Date(2027, 0, 13).getTime();
  const r = rig(midnight - 20 * MIN);
  r.fills.push(fill(midnight - 30 * MIN, "B", 1, 100));
  await r.keep.tick();
  r.t = midnight + 10 * MIN;
  r.fills.push(fill(midnight + 9 * MIN, "S", 1, 103));
  await r.keep.tick();
  const [t] = r.keep.list().trades;
  assert.deepEqual([t.points, t.open], [3, false]);
});

test("an older add-on, NinjaTrader closed, no second candles, no candles at all, and switched off", async () => {
  wipe();
  const r = rig();
  r.fail = Object.assign(new Error("Unknown path"), { status: 404 });
  await r.keep.tick();
  assert.equal(r.keep.list().status, "oldAddon");
  r.t += 3 * MIN;
  r.fail = new Error("closed");
  await r.keep.tick();
  assert.equal(r.keep.list().status, "closed");
  r.t += MIN;
  r.fail = null;
  r.noSeconds = true;
  r.fills.push(fill(NOON - 60 * MIN, "B", 1, 100), fill(NOON - 50 * MIN, "S", 1, 110));
  await r.keep.tick();
  const [t] = r.keep.list().trades;
  assert.equal(t.replay, "ready");
  assert.equal(r.keep.replay(t.id).fine.length, 0, "the 1-minute candles do");
  r.noCandles = true;
  r.fills.push(fill(NOON - 40 * MIN, "B", 1, 100), fill(NOON - 30 * MIN, "S", 1, 110));
  for (let i = 0; i < 6; i++) {
    await r.keep.tick();
    r.t += 61000;
  }
  assert.equal(r.keep.list().trades[1].replay, "none", "given up after a few tries");
  const off = r.keep.set({ on: false });
  assert.deepEqual([off.status === "ok" || off.status === "off", off.trades.length, clips().length], [true, 0, 0]);
  const n = r.asked.length;
  await r.keep.tick();
  assert.equal(r.keep.list().status, "off");
  assert.equal(r.asked.length, n);
  r.noCandles = false;
  r.keep.set({ on: true });
  await r.keep.tick();
  assert.equal(r.keep.list().trades.length, 2, "back on: today's come back from NinjaTrader");
  assert.equal(r.keep.set({ lead: 7, tail: 15 }).settings.lead, 30, "only the choices there are");
  assert.equal(r.keep.list().settings.tail, 15);
});

test("your own commission is kept and used in the list and the replay; empty goes back to the usual rate", async () => {
  wipe();
  const r = rig();
  r.fills = [fill(NOON - 40 * MIN, "B", 1, 100), fill(NOON - 35 * MIN, "S", 1, 110)];
  await r.keep.tick();
  const [t] = r.keep.list().trades;
  assert.deepEqual([t.pnl, t.fees, t.net], [200, 5.14, 194.86]);
  const mine = r.keep.set({ mini: 3.98 });
  assert.deepEqual([mine.settings.mini, mine.settings.micro, mine.trades[0].net], [3.98, null, 196.02]);
  assert.equal(r.keep.replay(t.id).trade.net, 196.02);
  assert.equal(settings().mini, 3.98, "still there after a restart");
  for (const odd of ["x", -1, 1e6, {}]) assert.equal(r.keep.set({ mini: odd }).settings.mini, null, `${odd} isn't a rate`);
  assert.equal(r.keep.set({ mini: 0 }).trades[0].net, 200, "no commission at all");
  assert.equal(r.keep.set({ mini: null }).trades[0].net, 194.86);
});

test("the day ends at midnight or when the futures day does", () => {
  assert.equal(dayStart(NOON), new Date(2027, 0, 12).getTime());
  const six = Date.UTC(2027, 0, 12, 23, 0); // 6 PM New York
  assert.equal(dayStart(six + MIN, "futures"), six);
  assert.equal(nextErase(six - MIN, "futures"), six);
  assert.equal(nextErase(six + MIN, "futures"), six + 24 * H);
  assert.deepEqual([stepFor(H), stepFor(4 * H), stepFor(48 * H)], [5, 10, 60]);
});

// ---------- who can see them ----------
wipe();
const people = await import("../lib/people.js");
const { start } = await import("../server.js");
const { server, port } = await start(0);
after(() => {
  server.closeAllConnections?.();
  server.close();
});
const call = (p, { method = "GET", headers = {}, cookie, body } = {}) =>
  fetch(`http://127.0.0.1:${port}${p}`, { method, headers: { "x-qt": "1", "Content-Type": "application/json", ...headers, ...(cookie ? { Cookie: cookie } : {}) }, body: body && JSON.stringify(body) });

test("only you, and only on a private link", async () => {
  const funnel = { "Tailscale-Funnel-Request": "?1", "X-Forwarded-For": "203.0.113.9", "X-Forwarded-Proto": "https" };
  assert.ok([200, 503].includes((await call("/api/trades")).status), "this PC's own browser");
  assert.equal((await call("/api/trades", { headers: funnel })).status, 401);
  people.setOwner({ name: "Me", password: "owner-pass-1" });
  const made = await call("/api/people", { method: "POST", body: { name: "Sam", password: "guest-pass-1" } });
  const mine = made.headers.get("set-cookie").split(";")[0];
  const first = await (await call("/api/login", { method: "POST", body: { name: "Sam", password: "guest-pass-1" } })).json();
  const sam = (await call("/api/login/new-password", { method: "POST", body: { ticket: first.ticket, password: "sams-own-pass" } })).headers.get("set-cookie").split(";")[0];
  for (const p of ["/api/trades", "/api/trades/replay?id=NQ-1700000000000-long"]) {
    assert.equal((await call(p, { cookie: sam })).status, 403, `a guest: ${p}`);
    assert.equal((await call(p)).status, 401, `nobody signed in: ${p}`);
    const pub = await call(p, { cookie: mine, headers: funnel });
    assert.equal(pub.status, 403, `you, on the public link: ${p}`);
    assert.match((await pub.json()).error, /private links/);
  }
  assert.ok([200, 503].includes((await call("/api/trades", { cookie: mine })).status));
  assert.equal((await call("/api/trades", { method: "PUT", cookie: sam, body: { on: false } })).status, 403);
  const out = { method: "PUT", body: { id: "NQ-1700000000000-long", removed: true } };
  assert.equal((await call("/api/trades/removed", { ...out, cookie: sam })).status, 403, "a guest can't remove one");
  assert.equal((await call("/api/trades/removed", out)).status, 401);
  assert.equal((await call("/api/trades/removed", { ...out, cookie: mine, headers: funnel })).status, 403);
  assert.ok([404, 503].includes((await call("/api/trades/removed", { ...out, cookie: mine })).status), "one that isn't there");
  assert.equal((await call("/api/peer/nt/fills", { headers: { "x-qt-copy": "cloud" } })).status, 403, "the cloud copy never gets them");
});

test("a trade's entry and exit: what you did, the average price, and when, up to a moment", async () => {
  const { legsOf, replayTf } = await import("../public/lib/trades.js");
  const t = { dir: -1, entries: [{ t: 1000, p: 100, q: 1 }, { t: 2000, p: 103, q: 2 }], exits: [{ t: 5000, p: 90, q: 1 }, { t: 9000, p: 96, q: 2 }] };
  assert.deepEqual(legsOf(t), {
    entry: { act: "Sold", qty: 3, price: 102, fills: 2, from: 1000, to: 2000 },
    exit: { act: "Bought", qty: 3, price: 94, fills: 2, from: 5000, to: 9000 },
  });
  assert.deepEqual(legsOf(t, 999), { entry: null, exit: null });
  assert.deepEqual([legsOf(t, 1500).entry.qty, legsOf(t, 5000).exit.price], [1, 90], "only what had happened by then");
  assert.equal(legsOf({ ...t, dir: 1 }).entry.act, "Bought");
  // the replay's timeframe: yours, or finer when the trade would be a candle or two of it
  const TFS = ["1m", "2m", "3m", "5m", "15m"], sec = (tf) => parseInt(tf, 10) * 60, min = 60e3;
  assert.deepEqual([90, 60, 20, 17, 3, 0.2].map((m) => replayTf(TFS, "15m", sec, m * min)), ["15m", "15m", "5m", "3m", "1m", "1m"]);
  assert.equal(replayTf(TFS, "2m", sec, 90 * min), "2m", "never coarser than your chart");
});
