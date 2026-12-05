// The demo bridge (ninjatrader/mock-bridge.js) answers like the NinjaTrader add-on, over a real
// local connection: charts, the order book, and the same refusals for anything not from this app.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

const PORT = await freePort();
process.env.QT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qt-ntb-"));
fs.writeFileSync(path.join(process.env.QT_DATA_DIR, "feeds.json"), JSON.stringify({ ninjatrader: { url: `http://127.0.0.1:${PORT}` } }));

const bridge = spawn(process.execPath, [path.join(here, "..", "ninjatrader", "mock-bridge.js")], {
  env: { ...process.env, QT_NT_PORT: String(PORT) },
  stdio: ["ignore", "pipe", "inherit"],
});
after(() => bridge.kill());
await new Promise((resolve, reject) => {
  bridge.stdout.on("data", (d) => String(d).includes("Demo NinjaTrader bridge") && resolve());
  bridge.on("exit", (code) => reject(new Error(`demo bridge exited ${code}`)));
});

const P = await import("../lib/providers.js");
const people = await import("../lib/people.js");

test("a CME chart loads from the bridge and says it's practice data", async () => {
  const r = await P.getCandles("NQ1!", "5m", 300);
  assert.equal(r.provider, "NinjaTrader");
  assert.equal(r.candles.length, 300);
  for (let i = 1; i < r.candles.length; i++) assert.ok(r.candles[i].time > r.candles[i - 1].time);
  for (const b of r.candles) assert.ok(b.low <= Math.min(b.open, b.close) && b.high >= Math.max(b.open, b.close));
  assert.ok(r.notes.some((n) => n.startsWith("PRACTICE DATA")), r.notes.join(" | "));
});

test("the order book has both sides, best prices first, one tick apart", async () => {
  const d = await P.getDepth("ES1!", 10);
  assert.equal(d.demo, true);
  assert.equal(d.bids.length, 10);
  assert.equal(d.asks.length, 10);
  assert.ok(d.bids[0][0] < d.asks[0][0]);
  assert.equal(d.asks[0][0] - d.bids[0][0], d.tickSize);
  assert.ok(d.bids[0][0] > d.bids[1][0] && d.asks[0][0] < d.asks[1][0]);
});

test("the bridge refuses web pages, other host names and anything but GET", async () => {
  const url = `http://127.0.0.1:${PORT}/quote?root=NQ`;
  assert.equal((await fetch(url)).status, 200);
  assert.equal((await fetch(url, { headers: { Origin: "https://evil.example" } })).status, 403);
  assert.equal((await fetch(url, { method: "POST" })).status, 405);
  const viaOtherName = await new Promise((resolve) => {
    const s = net.connect(PORT, "127.0.0.1", () => s.end("GET /health HTTP/1.1\r\nHost: rebind.example:80\r\nConnection: close\r\n\r\n"));
    let out = "";
    s.on("data", (d) => (out += d));
    s.on("end", () => resolve(out));
  });
  assert.match(viaOtherName, /^HTTP\/1\.1 403/);
});

test("4-hour CME candles open at 6pm, 10pm, 2am, 6am, 10am and 2pm New York, like TradingView", async () => {
  // The bridge sends NinjaTrader's bars as their close less 4 hours, so the session's last bar,
  // cut short at the 5pm close, arrives as 1pm; it belongs at 2pm.
  const r = await P.getCandles("NQ1!", "4h", 60);
  const ny = (t) => new Date(t * 1000).toLocaleString("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" });
  const hours = new Set(r.candles.map((b) => Number(ny(b.time))));
  assert.deepEqual([...hours].sort((a, b) => a - b), [2, 6, 10, 14, 18, 22]);
  for (let i = 1; i < r.candles.length; i++) assert.ok(r.candles[i].time > r.candles[i - 1].time);
  // daily bars carry the trading date: the evening session counts as the next day, weekends skipped
  const daily = await P.getCandles("NQ1!", "1D", 10);
  assert.equal(daily.candles.length, 10);
  for (const b of daily.candles) assert.ok(b.time % 86400 === 0 && ![0, 6].includes(new Date(b.time * 1000).getUTCDay()));
});

test("every timeframe in the menu loads from the bridge: seconds, minutes, day, week, month, year", async () => {
  for (const tf of ["1s", "10s", "30s", "1m", "2m", "3m", "10m", "30m", "1h", "1D", "1W", "1M", "1Y"]) {
    const r = await P.getCandles("NQ1!", tf, 10);
    assert.equal(r.provider, "NinjaTrader", tf);
    assert.ok(r.candles.length > 0, tf);
    for (let i = 1; i < r.candles.length; i++) assert.ok(r.candles[i].time > r.candles[i - 1].time, `${tf} times increase`);
  }
  // yearly bars start on 1 January
  for (const b of (await P.getCandles("NQ1!", "1Y", 10)).candles) assert.equal(new Date(b.time * 1000).toISOString().slice(5, 10), "01-01");
});

test("someone you let in never gets the bridge's live data or order book, even while it's on", async () => {
  const guest = { id: "0123456789abcdef", name: "Sam", owner: false, guest: true };
  const r = await people.runAs(guest, () => P.getCandles("NQ1!", "5m", 300)).catch((e) => ({ error: e.message }));
  assert.notEqual(r.provider, "NinjaTrader", "their futures come from the public, delayed sources");
  await assert.rejects(people.runAs(guest, () => P.getDepth("ES1!", 10)), /licensed to the owner/);
  const mine = await P.getCandles("NQ1!", "5m", 300);
  assert.equal(mine.provider, "NinjaTrader", "and yours still come from the bridge, not from their cached copy");
});
