// Big releases on the charts, the warning before each, and the two notes to your phone: live data
// stopped while futures are open (once, from the PC or from the cloud copy, never both), and news.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DATA = (process.env.QT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qt-watch-")));
const { keyEvents, countdown, newsSettings, dueWarning, shortTitle } = await import("../public/lib/news.js");
const { feedNow, feedWatch, newsWatch, alarmHours, GRACE_MS, CLOUD_GRACE_MS } = await import("../lib/watch.js");
const MIN = 60000;
const T0 = Date.UTC(2027, 0, 12, 14, 0); // a Tuesday, 9 AM New York

beforeEach(() => ["feed-watch", "news-told", "state"].forEach((f) => fs.rmSync(path.join(DATA, `${f}.json`), { force: true })));

const row = (title, time, impact = "High", country = "USD") => ({ title, country, impact, date: new Date(time).toISOString() });

test("releases at the same minute are one line, named by the biggest; other countries and small ones are left out", () => {
  const t = Date.UTC(2027, 0, 13, 13, 30);
  const rows = [row("Core CPI m/m", t), row("CPI y/y", t), row("CPI m/m", t), row("FOMC Statement", t + 5 * 3600000), row("Crude Oil Inventories", t, "Medium"), row("ECB Press Conference", t, "High", "EUR"), row("Something small", t, "Low")];
  const e = keyEvents(rows);
  assert.deepEqual(e.map((x) => [x.time * 1000, x.label]), [[t, "CPI +1"], [t + 5 * 3600000, "FOMC"]]);
  assert.deepEqual(e[0].titles, ["Core CPI m/m", "CPI y/y", "CPI m/m"]);
  assert.equal(keyEvents(rows, { impact: "Medium" })[0].label, "CPI +2");
  assert.deepEqual(keyEvents(null), []);
  assert.deepEqual(keyEvents([{ title: "x", country: "USD", impact: "High", date: "soon" }]), []);
  assert.equal(shortTitle("Non-Farm Employment Change"), "NFP");
});

test("each release is warned about once, and not with warnings off", () => {
  const e = [{ time: 10000, label: "CPI" }],
    told = new Set();
  assert.equal(dueWarning(e, 10000 - 301, 5, told), null, "more than 5 minutes away");
  assert.equal(dueWarning(e, 10000 - 299, 5, told), e[0]);
  assert.equal(dueWarning(e, 10000 - 30, 5, told), e[0], "opened 30 seconds before: still said");
  assert.equal(dueWarning(e, 10001, 5, told), null, "it's out");
  told.add(10000);
  assert.equal(dueWarning(e, 10000 - 200, 5, told), null);
  assert.equal(dueWarning(e, 10000 - 200, 0, new Set()), null);
  assert.equal(countdown(272), "4:32");
  assert.equal(countdown(12 * 60), "12 min");
  assert.deepEqual(newsSettings({}), { lines: true, impact: "High", warn: 5, phone: false });
  assert.equal(newsSettings({ newsWarn: 0 }).warn, 0);
  assert.equal(newsSettings({ newsWarn: 7 }).warn, 5);
});

test("live or not, from what the add-on says: closed, no new prices, and the practice bridge counts as neither", async () => {
  const now = () => T0;
  const say = (status, quote = async () => ({ time: T0 / 1000 - 5 })) => feedNow({ now, status: async () => status, quote });
  const on = { setUp: true, connected: true };
  assert.deepEqual(await say(on), { live: true });
  assert.deepEqual(await say(on, async () => ({ time: T0 - 5000 })), { live: true }, "milliseconds too");
  assert.deepEqual(await say(on, async () => ({ time: T0 / 1000 - 600 })), { live: false, why: "noPrices" });
  assert.deepEqual(await say({ setUp: true, connected: false }), { live: false, why: "closed" });
  assert.deepEqual(await say({ setUp: false }), { live: null });
  assert.deepEqual(await say({ ...on, demo: true }), { live: null });
  const fail = (x) => say(on, async () => { throw Object.assign(new Error("x"), x); });
  assert.deepEqual(await fail({ busy: true }), { live: true }, "busy loading history isn't down");
  assert.deepEqual(await fail({ unreachable: true }), { live: false, why: "closed" });
});

// a watch on a clock of its own
function rig(over = {}) {
  const w = { t: T0, live: true, open: true, sent: [], fail: false };
  w.watch = feedWatch({
    now: () => w.t,
    open: () => w.open,
    hours: () => w.hours !== false,
    role: () => w.role || "primary",
    feed: async () => (w.live === null ? { live: null } : w.live ? { live: true } : { live: false, why: w.why || "closed" }),
    pc: async () => w.pc,
    other: async () => w.other || null,
    tell: async (text) => {
      if (w.fail) throw new Error("offline");
      w.sent.push(text);
    },
    ...over,
  });
  // 20-second looks for `ms`
  w.run = async (ms) => {
    for (const end = w.t + ms; w.t < end; ) {
      w.t += 20000;
      await w.watch.tick();
    }
  };
  return w;
}

test("the PC says once that live data stopped, after 2 minutes, and once that it's back", async () => {
  const w = rig();
  await w.run(MIN);
  w.live = false;
  await w.run(GRACE_MS - 20000);
  assert.deepEqual(w.sent, [], "a short drop says nothing");
  await w.run(30 * MIN);
  assert.equal(w.sent.length, 1);
  assert.match(w.sent[0], /^Live data stopped while futures are open\. NinjaTrader isn't answering/);
  assert.deepEqual(w.watch.status(), { live: false, told: true });
  w.live = true;
  await w.run(5 * MIN);
  assert.equal(w.sent.length, 2);
  assert.match(w.sent[1], /^Live data is back after 3\d minutes/);
  w.live = false;
  w.why = "noPrices";
  await w.run(3 * MIN);
  assert.match(w.sent[2], /no new NQ price/, "the next time it stops is a new message");
});

test("no alarm: futures closed, NinjaTrader never opened today, the practice bridge, outside the hours picked, or a short drop", async () => {
  for (const [name, set] of [["closed", (w) => (w.open = false)], ["practice", (w) => (w.live = null)], ["hours", (w) => (w.hours = false)]]) {
    const w = rig();
    await w.run(MIN);
    w.live = false;
    set(w);
    await w.run(20 * MIN);
    assert.deepEqual(w.sent, [], name);
    fs.rmSync(path.join(DATA, "feed-watch.json"), { force: true });
  }
  const never = rig();
  never.live = false;
  await never.run(30 * MIN);
  assert.deepEqual(never.sent, [], "it hadn't been live");
  // live until the 5 PM break; NinjaTrader closed in it, and still closed long after the open
  const w = rig();
  await w.run(MIN);
  w.live = false;
  w.open = false;
  await w.run(60 * MIN);
  w.open = true;
  await w.run(MIN);
  assert.deepEqual(w.sent, []);
  await w.run(3 * MIN);
  assert.equal(w.sent.length, 1, "counted from the open");
});

test("a message that couldn't be sent is tried again; a restart doesn't say it twice", async () => {
  const w = rig();
  await w.run(MIN);
  w.live = false;
  w.fail = true;
  await w.run(5 * MIN);
  assert.deepEqual(w.sent, []);
  w.fail = false;
  await w.run(MIN);
  assert.equal(w.sent.length, 1);
  const again = rig(); // the app started again: it reads what it kept
  again.t = w.t;
  again.live = false;
  await again.run(10 * MIN);
  assert.deepEqual(again.sent, []);
  again.live = true;
  await again.run(MIN);
  assert.match(again.sent[0], /back/);
});

test("the cloud copy says it when the PC is off, stays quiet while the PC answers, and each comes once", async () => {
  const w = rig();
  w.role = "standby";
  w.live = false; // no NinjaTrader of its own, as always there
  w.pc = { up: true, feed: { live: true, told: false } };
  await w.run(MIN);
  w.pc = { up: true, feed: { live: false, told: false } };
  await w.run(10 * MIN);
  assert.deepEqual(w.sent, [], "the PC is up: it's the PC's to say");
  w.pc = { up: false, feed: null };
  await w.run(CLOUD_GRACE_MS);
  assert.equal(w.sent.length, 1);
  assert.match(w.sent[0], /Your PC isn't answering/);
  // the PC comes back, live
  w.pc = { up: true, feed: { live: true, told: false } };
  await w.run(MIN);
  assert.equal(w.sent.length, 2);
  assert.match(w.sent[1], /back/);

  // the PC told you, then went off: not again from the cloud
  w.pc = { up: true, feed: { live: false, told: true } };
  await w.run(MIN);
  w.pc = { up: false, feed: null };
  await w.run(20 * MIN);
  assert.equal(w.sent.length, 2);
});

test("the PC doesn't repeat what the cloud copy said, and the laptop never says any", async () => {
  const w = rig();
  await w.run(MIN);
  w.live = false;
  w.other = { live: false, told: true };
  await w.run(20 * MIN);
  assert.deepEqual(w.sent, []);
  w.live = true;
  await w.run(MIN);
  assert.deepEqual(w.sent, [], "the cloud copy says it's back");
  const l = rig();
  l.role = "laptop";
  await l.run(MIN);
  l.live = false;
  await l.run(20 * MIN);
  assert.deepEqual(l.sent, []);
});

test("alarm hours: any time, or 8 AM to 5 PM New York", () => {
  assert.equal(alarmHours("on", T0 - 8 * 3600000), true);
  assert.equal(alarmHours("day", T0), true);
  assert.equal(alarmHours("day", T0 - 90 * MIN), false, "7:30 AM");
  assert.equal(alarmHours("day", T0 + 8 * 3600000), false, "5 PM");
  assert.equal(alarmHours("off", T0), false);
});

test("news on the phone: only when it's on, once, by the copy whose turn it is, and only as the warning starts", async () => {
  const at = T0 + 10 * MIN;
  const make = (settings, mayTell = true) => {
    const n = { t: T0, sent: [] };
    n.w = newsWatch({ now: () => n.t, calendar: async () => [row("CPI m/m", at)], settings: () => settings, mayTell: async () => mayTell, tell: async (x) => n.sent.push(x) });
    n.run = async () => {
      for (; n.t < at + MIN; n.t += 20000) await n.w.tick();
    };
    return n;
  };
  const off = make({});
  await off.run();
  assert.deepEqual(off.sent, []);
  const on = make({ newsPhone: true });
  await on.run();
  assert.deepEqual(on.sent, ["News in 5 minutes: CPI m/m."]);
  const again = make({ newsPhone: true });
  await again.run();
  assert.deepEqual(again.sent, [], "started again: it remembers");
  fs.rmSync(path.join(DATA, "news-told.json"));
  const not = make({ newsPhone: true }, false);
  await not.run();
  assert.deepEqual(not.sent, []);
  const late = make({ newsPhone: true });
  late.t = at - 3 * MIN; // it took over 2 minutes into the warning
  await late.run();
  assert.deepEqual(late.sent, []);
});

test("no live data alarm on New Year's Eve, or over a holiday", async () => {
  let t = Date.parse("2026-12-31T21:00:00Z"); // 4 PM New York, live
  let live = true;
  const said = [];
  const w = feedWatch({ now: () => t, hours: () => true, feed: async () => ({ live, why: "noPrices" }), tell: async (x) => said.push(x) });
  await w.tick();
  live = false; // the last price of the year came just before 5 PM
  for (t = Date.parse("2026-12-31T22:01:00Z"); t < Date.parse("2027-01-03T22:59:00Z"); t += 5 * 60000) await w.tick();
  assert.deepEqual(said, []);
});
