// Yahoo's free futures stood still for an hour at a time on 31 December 2026, while the market traded
// on and the chart only said "delayed". A chart is told when its newest price is from, and alerts wait
// for newer ones instead of running on old ones.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { tidy } from "./helpers.js";

const DATA = (process.env.QT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qt-old-")));
delete process.env.QT_OFFLINE;
const now = () => Math.floor(Date.now() / 1000);
let last = now() - 600; // when Yahoo's newest price is from
let price = 20000;
const real = globalThis.fetch;
globalThis.fetch = async (url) => {
  if (!/finance\.yahoo\.com\/v8/.test(String(url))) throw new Error("nothing else answers here");
  const size = /interval=1d/.test(url) ? 86400 : 300;
  const timestamp = [];
  for (let t = Math.floor(last / size) * size - 200 * size; t < last - size; t += size) timestamp.push(t);
  timestamp.push(last); // the candle being made carries its last trade's time
  const at = (d) => timestamp.map((t) => (t === last ? price + d : 20000 + d));
  return new Response(JSON.stringify({ chart: { result: [{ meta: { regularMarketTime: last, gmtoffset: -18000 }, timestamp, indicators: { quote: [{ open: at(0), high: at(1), low: at(-1), close: at(0), volume: timestamp.map(() => 5) }] } }] } }), { headers: { "Content-Type": "application/json" } });
};
after(() => {
  globalThis.fetch = real;
  tidy(DATA);
});
const { setHours } = await import("../public/lib/sessions.js");
const { getCandles, yahooLast } = await import("../lib/providers.js");
const A = await import("../lib/alerts.js");
// whatever the day this runs on, futures are open
setHours({ live: { "cme:index": { open: true, since: now() - 7 * 86400, to: now() + 86400 } } });

test("a chart from Yahoo knows when its newest price is from", async () => {
  for (const tf of ["5m", "15m", "1D"]) {
    const r = await getCandles("CME:NQ1!", tf, 100);
    assert.equal(r.provider, "Yahoo (delayed)");
    assert.equal(r.last, last, tf);
    assert.match(r.notes.join(" "), /10 minutes or more/);
  }
  const j = (timestamp, close, traded) => ({ chart: { result: [{ meta: { regularMarketTime: traded }, timestamp, indicators: { quote: [{ close }] } }] } });
  assert.equal(yahooLast(j([0, 300, 600], [1, 2, null], 700), "5m"), 600, "an empty candle at the end has no price");
  assert.equal(yahooLast(j([300, 600], [1, 2], 9000), "5m"), 900, "candles that stopped while the price moved: no later than their last one");
  assert.equal(yahooLast(j([300, 600], [1, 2], 750), "5m"), 750);
  assert.equal(yahooLast(j(undefined, undefined, 750), "5m"), null);
});

test("an alert waits while the prices are old, says so, and goes off once newer ones come", async (t) => {
  const real = Date.now;
  let ahead = 0;
  Date.now = () => real() + ahead * 1000;
  t.after(() => (Date.now = real));
  const fired = [];
  A.onFire((e) => fired.push(e));
  const a = A.add({ symbol: "CME:NQ1!", tf: "5m", left: "close", op: "crossesAbove", right: 20050, trigger: "once" });
  const mine = () => A.list().find((x) => x.id === a.id);
  await A.evaluate();
  assert.equal(mine().error, undefined);
  // Yahoo stops, on a price past the level at that; the market trades on
  price = 20060;
  ahead = 900;
  await A.evaluate();
  assert.equal(fired.length, 0);
  assert.match(mine().error, /more than 20 minutes old while this market is open/);
  ahead = 3000;
  await A.evaluate();
  assert.equal(fired.length, 0);
  // newer prices
  last = now() - 600;
  ahead += 30;
  await A.evaluate();
  assert.equal(fired.length, 1);
  assert.equal(mine().error, undefined);
});
