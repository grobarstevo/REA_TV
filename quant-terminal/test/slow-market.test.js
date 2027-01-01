// NinjaTrader is on, and slow with one market's history: on 1 January 2027 MNQ's took longer than half a
// minute, while NQ's came at once. The chart was Yahoo's then, which lacks ten minutes of most nights, and
// NinjaTrader's again a moment later. It stays NinjaTrader's: what it sent before, with the newest candles.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.QT_NT_TIMEOUT_MS = "400";
process.env.QT_NT_QUICK_MS = "200";
process.env.QT_GUARD_AUDIT = "off";
process.env.QT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qt-slow-"));
fs.writeFileSync(path.join(process.env.QT_DATA_DIR, "feeds.json"), JSON.stringify({ ninjatrader: { url: "http://127.0.0.1:8789" } }));

// Ten minutes of the night before that Yahoo lacks, kept from NinjaTrader (the background check's)
const price = (t) => 21000 + Math.round(40 * Math.sin(t / 7000)) + Math.round(8 * Math.sin(t / 900)) / 4;
const NIGHT = Date.UTC(2027, 0, 5, 4, 59) / 1000;
fs.writeFileSync(path.join(process.env.QT_DATA_DIR, "candle-fills.json"), JSON.stringify({ ES: Array.from({ length: 10 }, (_, i) => [NIGHT + i * 60, price(NIGHT + i * 60), price(NIGHT + i * 60) + 1, price(NIGHT + i * 60) - 1, price(NIGHT + i * 60), 5]) }));

// Tuesday 5 January 2027, 10 AM Chicago, and on from there
const real = Date.now;
let clock = Date.UTC(2027, 0, 5, 16) - real();
Date.now = () => real() + clock;
const now = () => Math.floor(Date.now() / 1000);

const M5 = 300;
let moved = 0; // the newest candle's last price moves with this
let contract = "03-27";
let slow = () => false; // (root, count) => NinjaTrader doesn't answer this one in time
let has = null; // (count) => how many it has loaded so far, marked as loading
let off = false;
const asked = [];
const hang = (signal) =>
  new Promise((_, reject) => {
    const alive = setTimeout(() => {}, 10000);
    const stop = () => (clearTimeout(alive), reject(signal.reason));
    signal.addEventListener("abort", stop, { once: true });
  });
globalThis.fetch = async (url, opts = {}) => {
  const u = new URL(url);
  const q = Object.fromEntries(u.searchParams);
  if (u.host === "127.0.0.1:8789") {
    if (off) throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
    if (u.pathname === "/health") return Response.json({ ok: true, app: "QuantTerminalBridge" });
    if (u.pathname === "/quote") return Response.json({ instrument: `${q.root} ${contract}`, last: price(now()) + moved, time: now() });
    const count = Number(q.count);
    asked.push(`${q.root} ${count}`);
    if (slow(q.root, count)) return hang(opts.signal);
    const size = Number(q.value) * (q.type === "minute" ? 60 : 1);
    const end = Math.floor(now() / size) * size;
    const n = has ? Math.min(count, has(count)) : count;
    const bars = Array.from({ length: n }, (_, i) => {
      const t = end - (n - 1 - i) * size;
      const c = price(t + size) + (i === n - 1 ? moved : 0);
      return [t, price(t), Math.max(price(t), c) + 2, Math.min(price(t), c) - 2, c, 100];
    });
    return Response.json({ instrument: `${q.root} ${contract}`, type: q.type, value: Number(q.value), loaded: now(), ...(has && n < count ? { loading: true } : {}), bars });
  }
  if (u.host === "query1.finance.yahoo.com") {
    asked.push("Yahoo");
    const ts = Array.from({ length: 300 }, (_, i) => Math.floor(now() / M5) * M5 - 900 - (299 - i) * M5).filter((t) => t !== NIGHT + 60);
    const of = (f) => ts.map(f);
    return Response.json({ chart: { result: [{ meta: { gmtoffset: -18000 }, timestamp: ts, indicators: { quote: [{ open: of(price), high: of((t) => price(t) + 9), low: of((t) => price(t) - 9), close: of(price), volume: of(() => 7) }] } }] } });
  }
  return new Response("not mocked", { status: 404 });
};
const P = await import("../lib/providers.js");
const F = await import("../lib/feeds.js");
const people = await import("../lib/people.js");
let extra = 0; // (another count each time, so nothing comes from the short cache)
const chart = (symbol = "MNQ1!", n = 400) => P.getCandles(symbol, "5m", n - (extra = (extra + 1) % 50));
const holes = (c) => c.filter((b, i) => i && b.time - c[i - 1].time !== M5 && b.time - c[i - 1].time < 3600).length;

test("slow with MNQ's history: the chart stays NinjaTrader's, newest price and all, and Yahoo isn't asked", async () => {
  const before = await chart();
  assert.equal(before.provider, "NinjaTrader");
  slow = (root, count) => root === "MNQ" && count > 50;
  clock += 11 * 60e3; // two candles later
  moved = 3;
  asked.length = 0;
  const from = real();
  const after = await chart();
  assert.equal(after.provider, "NinjaTrader");
  assert.ok(real() - from < 1500, "and it doesn't wait as long as for a first load");
  assert.equal(after.candles.at(-1).time, Math.floor(now() / M5) * M5, "up to this minute");
  assert.equal(after.candles.at(-1).close, price(Math.floor(now() / M5) * M5 + M5) + 3);
  assert.equal(holes(after.candles), 0);
  assert.ok(after.candles.length >= 350);
  assert.ok(!asked.includes("Yahoo"), asked.join(", "));
  // the next one doesn't ask it for the history again on top of that
  asked.length = 0;
  assert.equal((await chart()).provider, "NinjaTrader");
  assert.ok(!asked.some((a) => Number(a.split(" ")[1]) > 50), asked.join(", "));
  // every one of them as NinjaTrader has it, once it's quick again
  slow = () => false;
  clock += 31e3;
  const right = new Map((await chart()).candles.map((b) => [b.time, b]));
  const both = after.candles.slice(0, -1).filter((b) => right.has(b.time));
  assert.ok(both.length > 340);
  for (const b of both) assert.deepEqual(b, right.get(b.time));
});

test("another market isn't held up, and the same answer comes each time", async () => {
  slow = (root, count) => root === "MNQ" && count > 50;
  const all = await Promise.all([chart("NQ1!"), chart(), chart(), chart()]);
  assert.deepEqual(all.map((r) => r.provider), ["NinjaTrader", "NinjaTrader", "NinjaTrader", "NinjaTrader"]);
  slow = () => false;
});

test("the laptop and the cloud copy get them too", async () => {
  slow = (root, count) => root === "MNQ" && count > 50;
  const r = await F.passToLocalNinjaTrader("/bars", { root: "MNQ", type: "minute", value: "5", count: "380" });
  assert.equal(r.status, 200);
  assert.equal(r.body.bars.length, 380);
  slow = (root) => root === "GC";
  const none = await F.passToLocalNinjaTrader("/bars", { root: "GC", type: "minute", value: "5", count: "380" });
  assert.equal(none.status, 504, "one it never had is said to be late, as before");
  slow = () => false;
});

test("part of it is there and the rest still loads: the remembered ones, or Yahoo's for a market never seen", async () => {
  has = () => 30;
  const r = await chart();
  assert.equal(r.provider, "NinjaTrader");
  assert.ok(r.candles.length >= 350);
  assert.equal(holes(r.candles), 0);
  const first = await chart("ES1!");
  assert.equal(first.provider, "Yahoo (delayed)", "a chart isn't cut down to 30 candles");
  // Yahoo's hole that night: filled for you, and a guest gets Yahoo's own chart
  assert.equal(holes(first.candles), 0);
  assert.equal(first.candles.find((b) => b.time === NIGHT + 60).volume, 25);
  const guest = await people.runAs({ id: "x", guest: true }, () => chart("ES1!"));
  assert.equal(guest.provider, "Yahoo (delayed)");
  assert.equal(holes(guest.candles), 1);
  has = (count) => Math.ceil(count * 0.9);
  assert.equal((await chart("ES1!")).provider, "NinjaTrader", "nearly all of it will do");
  has = null;
});

test("no answer at all for ten minutes while the market trades: Yahoo's, as before", async () => {
  await chart();
  slow = (root) => root === "MNQ";
  assert.equal((await chart()).provider, "NinjaTrader", "a few seconds without one are nothing");
  clock += 10 * 60e3;
  assert.equal((await chart()).provider, "Yahoo (delayed)");
  slow = () => false;
});

test("with the market closed since, nothing is missing from them", async () => {
  const was = clock;
  clock = Date.UTC(2027, 0, 8, 23, 30) - real(); // Friday, half an hour after the close
  assert.equal((await chart()).provider, "NinjaTrader");
  clock += 30 * 3600e3; // Saturday night
  slow = (root) => root === "MNQ";
  const r = await chart();
  assert.equal(r.provider, "NinjaTrader");
  slow = () => false;
  clock = was + 3600e3;
});

test("a new contract isn't joined to the old one's candles", async () => {
  contract = "03-27";
  clock = Date.UTC(2027, 0, 12, 16) - real();
  await chart();
  contract = "06-27";
  slow = (root, count) => root === "MNQ" && count > 50;
  clock += 20 * 60e3;
  assert.equal((await chart()).provider, "Yahoo (delayed)");
  slow = () => false;
  contract = "03-27";
});

test("NinjaTrader closed: nothing of it is shown as if it were on, also right after it was slow", async () => {
  await chart();
  slow = (root, count) => root === "MNQ" && count > 50;
  assert.equal((await chart()).provider, "NinjaTrader");
  off = true;
  assert.equal((await chart()).provider, "Yahoo (delayed)");
  slow = () => false;
  assert.equal((await chart()).provider, "Yahoo (delayed)");
  off = false;
});
