// Market hours that follow the real markets: the holiday rules (public/lib/sessions.js), NYSE's own
// calendar and what the trades say (lib/markethours.js), and what they change on a chart.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { freePort, tidy } from "./helpers.js";

const DATA = (process.env.QT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qt-hours-")));
process.env.QT_OFFLINE = "1";
const { barEnd, anchorOf, hoursOf, isMarketOpen, nextOpen, nyOffsetSeconds, oldBy, setHours, stoppedSince } = await import("../public/lib/sessions.js");
const { parseNyse, hoursKeeper } = await import("../lib/markethours.js");
const { feedWatch } = await import("../lib/watch.js");
test.after(() => tidy(DATA));
beforeEach(() => setHours(null));
const LATE = 600000; // Yahoo's futures prices

const ny = (s) => {
  const t = Date.parse(`${s.length > 16 ? s : `${s}:00`}Z`) / 1000;
  return (t - nyOffsetSeconds(t)) * 1000;
};
const said = (ms) => new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(ms);

test("New Year's Eve 2026: futures run to 5 PM New York, everything opens again on Sunday", () => {
  for (const s of ["CME:NQ1!", "CME:GC1!", "CME:ES1!", "CME:6E1!"]) {
    assert.ok(isMarketOpen(s, ny("2026-12-31T16:59")), s);
    assert.ok(!isMarketOpen(s, ny("2026-12-31T18:30")), `${s}: nothing on the evening of the 31st`);
    assert.ok(!isMarketOpen(s, ny("2027-01-01T11:00")));
    assert.equal(said(nextOpen(s, ny("2027-01-01T11:00"))), "Sun, Jan 3, 6:00 PM");
  }
  assert.ok(isMarketOpen("US:TSLA", ny("2026-12-31T15:59"), { extended: false }), "stocks have a full day");
  assert.ok(!isMarketOpen("US:TSLA", ny("2027-01-01T11:00")));
});

test("2027's early closes: when each market stops, and when its last candle ends", () => {
  const stops = [
    // [day, symbol, closes at (New York), candle size in minutes, starting at, ends at]
    ["2027-01-18", "CME:NQ1!", "13:00", 240, "10:00", "13:00"],
    ["2027-01-18", "CME:GC1!", "14:30", 240, "14:00", "14:30"],
    ["2027-01-18", "CME:6E1!", "17:00", 240, "14:00", "17:00"],
    ["2027-11-26", "CME:ES1!", "13:15", 60, "13:00", "13:15"],
    ["2027-11-26", "US:SPY", "13:00", 240, "09:30", "13:00"],
    ["2027-07-05", "CME:NQ1!", "13:00", 90, "12:00", "13:00"],
    ["2027-06-18", "CME:NQ1!", "13:00", 60, "12:00", "13:00"],
  ];
  for (const [day, s, shuts, size, from, ends] of stops) {
    const regular = { extended: false };
    assert.ok(isMarketOpen(s, ny(`${day}T${shuts}`) - 60000, regular), `${s} ${day}: open to ${shuts}`);
    assert.ok(!isMarketOpen(s, ny(`${day}T${shuts}`) + 60000, regular), `${s} ${day}: shut after ${shuts}`);
    const end = barEnd(ny(`${day}T${from}`) / 1000, size * 60, anchorOf(s), hoursOf(s));
    assert.equal(end, ny(`${day}T${ends}`) / 1000, `${s} ${day}: the ${size}-minute candle of ${from} ends at ${ends}`);
  }
  // an ordinary day's aren't cut, and crypto futures have no holidays
  assert.equal(barEnd(ny("2027-01-19T10:00") / 1000, 14400, anchorOf("CME:NQ1!"), hoursOf("CME:NQ1!")), ny("2027-01-19T14:00") / 1000);
  assert.ok(isMarketOpen("CME:BTC1!", ny("2027-01-01T11:00")));
  assert.ok(!isMarketOpen("CME:NQ1!", ny("2027-03-26T11:00")), "Good Friday");
  assert.ok(isMarketOpen("CME:NQ1!", ny("2027-12-31T11:00")), "31 December 2027 is a full day");
});

// NYSE's page as it's built: a table a year wide, small numbers for the notes, and the notes.
const table = (years, rows, notes = "") => `<html><style>x</style><table><thead><tr><th><p><span>Holiday</span><sup><span>1</span></sup></p></th>${years.map((y) => `<th>${y}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr><th>${r[0]}</th>${r.slice(1).map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table><p>${notes}</p></html>`;
const Y2027 = [
  ["New Year&#x27;s Day", "Friday, January 1"], ["Martin Luther King, Jr. Day", "Monday, January 18"], ["Washington&#x27;s Birthday", "Monday, February 15"],
  ["Good Friday", "<p><span>Friday, March 26</span><sup><span>3</span></sup></p>"], ["Memorial Day", "Monday, May 31"], ["Juneteenth", "Friday, June 18<sup>4</sup> (Juneteenth observed)"],
  ["Independence Day", "Monday, July 5 (Independence Day observed)"], ["Labor Day", "Monday, September 6"], ["Thanksgiving Day", "Thursday, November 25<sup>6</sup>"], ["Christmas Day", "Friday, December 24<sup>7</sup> (Christmas Day observed)"],
];
const NOTES = "Each market will close early at 1:00 p.m. (1:15 p.m. for eligible options) on Friday, November 26, 2027, November 24, 2028, and November 23, 2029, respectively (the day after Thanksgiving).";

test("NYSE's own calendar: read, checked, and a day it adds counts", () => {
  const us = parseNyse(table([2027], Y2027, NOTES));
  assert.equal(us.closed.length, 10);
  assert.ok(us.closed.includes("2027-03-26") && us.closed.includes("2027-06-18"));
  assert.ok(us.early.includes("2027-11-26"));
  // a day of mourning
  const more = parseNyse(table([2027], [...Y2027, ["National Day of Mourning", "Thursday, February 11"]], NOTES));
  assert.ok(isMarketOpen("US:SPY", ny("2027-02-11T11:00")));
  setHours({ us: more });
  assert.ok(!isMarketOpen("US:SPY", ny("2027-02-11T11:00")));
  assert.ok(isMarketOpen("US:SPY", ny("2027-02-12T11:00")));
  assert.ok(!isMarketOpen("US:SPY", ny("2031-12-25T11:00")), "years it doesn't have keep the rules");
  // anything that doesn't read like the calendar is left alone
  assert.equal(parseNyse("<html>Access denied</html>"), null);
  assert.equal(parseNyse(table([2027], [["Good Friday", "Friday, March 27"], ...Y2027], NOTES)), null, "a weekday that doesn't fit its date");
  assert.equal(parseNyse(table([2027], Y2027.slice(0, 4), NOTES)), null, "half a table");
});

// A keeper on a clock of its own. nt and yahoo: when each last saw a trade (ms), or null.
function rig(from, { symbol = "CME:NQ1!", ...over } = {}) {
  const w = { t: ny(from), nt: () => w.t - 2000, yahoo: () => w.t - LATE, others: () => w.t - LATE, asked: { nt: 0, yahoo: 0, nyse: 0 }, page: null, changes: [], kept: {} };
  const mine = { "CME:NQ1!": "NQ=F", "US:SPY": "SPY" }[symbol];
  const sec = (ms) => (ms == null ? null : Math.floor(ms / 1000));
  w.keeper = hoursKeeper({
    now: () => w.t,
    nyse: async () => (w.asked.nyse++, w.page || Promise.reject(new Error("no answer"))),
    nt: async () => (w.asked.nt++, sec(w.nt())),
    yahoo: async (s) => (w.asked.yahoo++, sec(s === mine ? w.yahoo() : w.others())),
    load: () => w.kept,
    save: (x) => (w.kept = x),
    ...over,
  });
  // the chart looks at it all along, with candles as long as trades come in
  w.run = async (to, { candles = true } = {}) => {
    for (const end = ny(to); w.t < end; w.t += 60000) {
      const last = w.nt();
      w.keeper.saw(symbol, candles && last ? Math.floor(last / 300000) * 300 : 0);
      const was = w.keeper.stamp();
      await w.keeper.tick();
      if (w.keeper.stamp() !== was) w.changes.push([said(w.t), isMarketOpen(symbol, w.t)]);
    }
  };
  return w;
}
const quietErrors = async (fn) => {
  const was = console.error;
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.error = was;
  }
};

test("an ordinary day: nothing changes, and next to nothing is asked", () =>
  quietErrors(async () => {
    const w = rig("2027-01-05T09:00");
    const shutFrom = ny("2027-01-05T17:00"), opens = ny("2027-01-05T18:00");
    w.nt = () => (w.t >= shutFrom && w.t < opens ? shutFrom - 1000 : w.t - 2000);
    w.yahoo = () => Math.min(w.nt(), w.t - LATE);
    await w.run("2027-01-05T20:00");
    assert.deepEqual(w.changes, []);
    assert.equal(w.asked.yahoo, 0);
    assert.ok(w.asked.nt <= 75, `asked NinjaTrader ${w.asked.nt} times: only around the break`);
  }));

test("a closure nobody planned: the chart says no trades since then, alerts stop, and it opens again", () =>
  quietErrors(async () => {
    const w = rig("2027-02-10T11:00");
    const stop = ny("2027-02-10T12:00"), again = ny("2027-02-10T14:10");
    w.nt = () => (w.t < stop || w.t >= again ? w.t - 1000 : stop - 1000);
    w.yahoo = () => (w.t - LATE < stop || w.t - LATE >= again ? w.t - LATE : stop - 3000);
    await w.run("2027-02-10T12:19");
    assert.ok(isMarketOpen("CME:NQ1!", w.t), "not before other markets traded on without it");
    await w.run("2027-02-10T12:28");
    assert.ok(!isMarketOpen("CME:NQ1!", w.t));
    assert.equal(said(stoppedSince("CME:NQ1!", w.t) * 1000), "Wed, Feb 10, 12:00 PM");
    assert.ok(isMarketOpen("CME:NQ1!", ny("2027-02-10T11:30")), "earlier that day it was open");
    assert.ok(isMarketOpen("CME:GC1!", w.t), "gold isn't stopped by it");
    assert.equal(said(nextOpen("CME:NQ1!", w.t)), "Wed, Feb 10, 6:00 PM");
    await w.run("2027-02-10T14:13");
    assert.ok(isMarketOpen("CME:NQ1!", w.t), "trading again, so it's open");
    assert.equal(w.changes.length, 2);
    // once it's said, closing NinjaTrader doesn't take it back; a new trade on Yahoo does
    const b = rig("2027-02-10T11:00");
    b.nt = () => (b.t > ny("2027-02-10T13:00") ? null : Math.min(b.t - 1000, stop - 1000));
    b.yahoo = () => (b.t - LATE < stop || b.t - LATE >= again ? b.t - LATE : stop - 3000);
    await b.run("2027-02-10T14:10");
    assert.ok(!isMarketOpen("CME:NQ1!", b.t));
    await b.run("2027-02-10T14:30");
    assert.ok(isMarketOpen("CME:NQ1!", b.t));
  }));

test("all of CME standing still: said after a long time, and not when it hasn't traded since it opened", () =>
  quietErrors(async () => {
    const w = rig("2027-02-10T11:00");
    const stop = ny("2027-02-10T12:00");
    w.nt = () => Math.min(w.t - 1000, stop - 1000);
    w.yahoo = w.others = () => Math.min(w.t - LATE, stop - 2000);
    await w.run("2027-02-10T13:10");
    assert.deepEqual(w.changes, []);
    await w.run("2027-02-10T13:25");
    assert.ok(!isMarketOpen("CME:NQ1!", w.t));
    // NinjaTrader and Yahoo both dead since before the weekend: both had Friday's last trade anyway
    const b = rig("2027-01-08T16:30");
    const shut = ny("2027-01-08T17:00") - 1000;
    b.nt = () => Math.min(b.t - 1000, shut);
    b.yahoo = b.others = () => Math.min(b.t - LATE, shut);
    await b.run("2027-01-11T02:00");
    assert.deepEqual(b.changes, []);
  }));

test("Yahoo's futures standing still, as on 31 December 2026, isn't a closed market", () =>
  quietErrors(async () => {
    const froze = ny("2027-02-10T10:05") - 1000;
    for (const [what, nt] of [
      ["NinjaTrader off", () => null],
      ["NinjaTrader on", (w) => w.t - 1000],
      ["NinjaTrader's connection dropping while Yahoo stands still", (w) => Math.min(w.t - 1000, ny("2027-02-10T10:40"))],
    ]) {
      const w = rig("2027-02-10T09:30");
      w.nt = () => nt(w);
      w.yahoo = w.others = () => Math.min(w.t - LATE, froze);
      await w.run("2027-02-10T16:00");
      assert.deepEqual(w.changes, [], what);
      assert.ok(isMarketOpen("CME:NQ1!", w.t), what);
      if (what === "NinjaTrader off") assert.equal(w.asked.yahoo, 0, "Yahoo alone can't say it, so it isn't asked");
    }
  }));

test("how old a price is: only while the market has been open long enough for a newer one", () => {
  const old = (s, last, at) => Math.round(oldBy(s, ny(last) / 1000, ny(at)) / 60);
  assert.equal(old("CME:NQ1!", "2027-02-10T10:05", "2027-02-10T10:43"), 38);
  assert.equal(old("CME:NQ1!", "2027-02-10T10:05", "2027-02-10T10:20"), 0, "Yahoo's usual delay");
  assert.equal(old("CME:NQ1!", "2027-02-10T16:59", "2027-02-10T17:30"), 0, "the break");
  assert.equal(old("CME:NQ1!", "2027-02-10T16:59", "2027-02-10T18:15"), 0, "just opened: nothing newer can be here yet");
  assert.equal(old("CME:NQ1!", "2027-02-10T16:59", "2027-02-10T18:25"), 86);
  assert.equal(old("CME:NQ1!", "2027-01-15T16:59", "2027-01-17T12:00"), 0, "the weekend");
  assert.equal(old("US:SPY", "2027-02-10T16:00", "2027-02-10T18:00"), 0, "free stock prices end at 4 PM");
  assert.equal(old("US:SPY", "2027-02-10T11:00", "2027-02-10T11:45"), 45);
  assert.equal(old("FX:EURUSD", "2027-02-10T11:00", "2027-02-10T13:00"), 120);
  assert.equal(old("BINANCE:BTCUSDT", "2027-02-10T11:00", "2027-02-10T13:00"), 0, "no hours here to go by");
  assert.equal(oldBy("CME:NQ1!", 0, ny("2027-02-10T13:00")), 0, "not known");
  setHours({ live: { "cme:index": { open: false, since: ny("2027-02-10T12:00") / 1000, to: ny("2027-02-10T18:00") / 1000 } } });
  assert.equal(old("CME:NQ1!", "2027-02-10T12:00", "2027-02-10T13:00"), 0, "a stopped market says so itself");
});

test("your data connection dropping isn't a closed market", () =>
  quietErrors(async () => {
    const w = rig("2027-02-10T11:00");
    const stop = ny("2027-02-10T12:00");
    w.nt = () => Math.min(w.t - 1000, stop); // Yahoo's trades go on
    await w.run("2027-02-10T15:00");
    assert.deepEqual(w.changes, []);
    assert.ok(isMarketOpen("CME:NQ1!", w.t));
    assert.ok(w.asked.yahoo <= 40, `Yahoo asked ${w.asked.yahoo} times in 3 hours`);
    // nor with Yahoo not answering, which says nothing either way
    const b = rig("2027-02-10T11:00", {});
    b.nt = () => Math.min(b.t - 1000, stop);
    b.yahoo = () => null;
    await b.run("2027-02-10T15:00");
    assert.deepEqual(b.changes, []);
  }));

test("trading while the calendar has it shut: it's open, until the trades end", () =>
  quietErrors(async () => {
    // say CME ran New Year's Eve's evening after all, to 8 PM
    const w = rig("2026-12-31T16:50");
    const [shut, opens, ends] = [ny("2026-12-31T17:00"), ny("2026-12-31T18:00"), ny("2026-12-31T20:00")];
    w.nt = () => (w.t < shut ? w.t - 1000 : w.t < opens ? shut - 500 : Math.min(w.t - 1000, ends));
    w.yahoo = () => Math.min(w.nt(), w.t - LATE);
    await w.run("2026-12-31T18:00");
    assert.deepEqual(w.changes, [], "the last trades before 5 PM don't open it");
    await w.run("2026-12-31T18:05");
    assert.ok(isMarketOpen("CME:NQ1!", w.t));
    await w.run("2026-12-31T19:59");
    assert.ok(isMarketOpen("CME:NQ1!", w.t));
    await w.run("2026-12-31T20:30");
    assert.ok(!isMarketOpen("CME:NQ1!", w.t));
    assert.equal(w.changes.length, 2);
  }));

test("a weekend, and an evening it should open and doesn't", () =>
  quietErrors(async () => {
    const w = rig("2027-01-08T16:30");
    const shut = ny("2027-01-08T17:00"), late = ny("2027-01-10T20:00");
    w.nt = () => (w.t < shut || w.t >= late ? w.t - 1000 : shut - 1000);
    w.yahoo = () => (w.t - LATE < shut || w.t - LATE >= late ? w.t - LATE : shut - 1000);
    w.others = () => (w.t - LATE < ny("2027-01-10T18:00") ? Math.min(w.t - LATE, shut - 1000) : w.t - LATE);
    await w.run("2027-01-10T18:19");
    assert.deepEqual(w.changes, [], "a weekend is nothing new");
    await w.run("2027-01-10T18:28");
    assert.ok(!isMarketOpen("CME:NQ1!", w.t), "Sunday evening without a trade anywhere");
    await w.run("2027-01-10T20:04");
    assert.ok(isMarketOpen("CME:NQ1!", w.t));
  }));

test("US stocks: NYSE's page once a day, and a day without trades shows old prices, not a closed market", () =>
  quietErrors(async () => {
    const w = rig("2027-02-11T08:00", { symbol: "US:SPY" });
    w.page = table([2027], Y2027, NOTES);
    const before = ny("2027-02-10T16:00");
    w.nt = () => null;
    w.yahoo = () => before; // a closed Thursday nobody announced
    await w.run("2027-02-11T09:45");
    assert.equal(w.asked.nyse, 1);
    assert.ok(isMarketOpen("US:SPY", w.t));
    await w.run("2027-02-11T10:30");
    assert.ok(isMarketOpen("US:SPY", w.t), "Yahoo alone can't say it");
    assert.ok(oldBy("US:SPY", before / 1000, w.t) > 3600, "its prices are old, so alerts wait");
    await w.run("2027-02-11T17:00");
    assert.ok(w.asked.nyse === 1, "once a day");
    // a restart has the calendar without asking
    const b = rig("2027-02-11T17:00", { symbol: "US:SPY", load: () => w.kept });
    assert.equal(b.keeper.hours().us.closed.length, 10);
    // the page changing its looks leaves the last calendar in use
    w.page = "<html>new design</html>";
    await w.run("2027-02-12T12:00");
    assert.equal(w.keeper.hours().us.closed.length, 10);
  }));

test("the live data alarm: told it's the market and not your connection, once", async () => {
  const w = { t: ny("2027-02-10T11:00"), live: true, sent: [], open: true, since: null };
  const watch = feedWatch({ now: () => w.t, open: () => w.open, stopped: () => w.since, hours: () => true, role: () => "primary", feed: async () => (w.live ? { live: true } : { live: false, why: "noPrices" }), tell: async (x) => w.sent.push(x) });
  const run = async (min) => {
    for (let i = 0; i < min * 3; i++, w.t += 20000) await watch.tick();
  };
  await run(5);
  w.live = false;
  await run(5);
  assert.equal(w.sent.length, 1);
  w.open = false;
  w.since = ny("2027-02-10T12:00") / 1000;
  await run(10);
  assert.equal(w.sent.length, 2);
  assert.match(w.sent[1], /since 12:00 PM New York time, so the market itself has stopped, not your connection/);
  w.open = w.live = true;
  await run(5);
  assert.equal(w.sent.length, 2);
});

test("the page gets them: /api/hours, with a stamp in /api/bridge, for someone you let in too", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qt-hours-srv-"));
  const us = parseNyse(table([2027], [...Y2027, ["National Day of Mourning", "Thursday, February 11"]], NOTES));
  fs.writeFileSync(path.join(dir, "hours.json"), JSON.stringify({ us, at: Date.now() }));
  const port = await freePort();
  const srv = spawn(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "server.js")], { env: { ...process.env, QT_DATA_DIR: dir, PORT: String(port), HOST: "127.0.0.1", QT_NO_OPEN: "1" }, stdio: "ignore" });
  try {
    const get = (p) => fetch(`http://127.0.0.1:${port}${p}`).then((r) => r.json());
    for (let i = 0; i < 100 && !(await get("/api/health").catch(() => null)); i++) await new Promise((r) => setTimeout(r, 100));
    assert.ok((await get("/api/bridge")).hours);
    assert.deepEqual((await get("/api/hours")).us, us);
  } finally {
    const gone = new Promise((r) => srv.once("exit", r));
    srv.kill();
    await gone;
    tidy(dir);
  }
});
