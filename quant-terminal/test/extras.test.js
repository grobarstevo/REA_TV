// What a chart draws on top (public/js/extras.js) and the trade replay's frames (public/js/replay.js):
// the parts that decide something, run without a browser.
import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.window ||= {};
window.LightweightCharts ||= { PriceScaleMode: {}, LineStyle: {} };
const { ChartExtras, holdAlert, priceAlerts } = await import("../public/js/extras.js");
const { framesOf, videoType } = await import("../public/js/replay.js");
const { emptyNote, lasted } = await import("../public/js/trades.js");

test("a held price: once, as soon as price gets there, from whichever side", () => {
  const up = holdAlert("CME:NQ1!", "5m", 20100, 20000, "20,100.00"),
    down = holdAlert("CME:NQ1!", "5m", 19900, 20000, "19,900.00");
  assert.deepEqual([up.op, up.right, up.left, up.trigger], [">=", 20100, "close", "once"]);
  assert.equal(down.op, "<=");
  assert.equal(up.message, "{{ticker}} reached 20,100.00");
});

test("only price levels are drawn as alert lines", () => {
  const a = { id: "1", active: true, symbol: "CME:NQ1!", left: "close", op: ">=", right: 20100 };
  assert.deepEqual(priceAlerts([a, { ...a, id: "2", active: false }, { ...a, id: "3", right: "ema" }, { ...a, id: "4", left: "volume" }, { ...a, id: "5", conditions: [a, a] }, { ...a, id: "6", conditions: [a] }]).map((x) => x.id), ["1", "6"]);
  assert.deepEqual(priceAlerts(null), []);
});

const trade = { id: "NQ-1-long", family: "NQ", dir: 1, qty: 2, points: 10, accounts: 4, open: false, entryTime: 600e3, exitTime: 1200e3, entries: [{ t: 600e3, p: 100, q: 2 }], exits: [{ t: 1200e3, p: 110, q: 2 }] };
function layer(over = {}) {
  const texts = [];
  const ctx = new Proxy({}, { get: (o, k) => (k === "measureText" ? (s) => ({ width: s.length * 6 }) : k === "fillText" ? (s) => texts.push(s) : (o[k] ?? (() => {}))), set: (o, k, v) => ((o[k] = v), true) });
  const pane = {
    cfg: { symbol: "CME:MNQ1!", tf: "5m" },
    shown: Array.from({ length: 10 }, (_, i) => ({ time: i * 300 })),
    app: { extras: { events: [], alerts: [], trades: [trade] } },
    logicalOf: (t) => t / 300,
    logicalToX: (l) => l * 10,
    timeToX: (t) => t / 30,
    barEndOf: (t) => t + 300,
    ...over,
  };
  const x = new ChartExtras(pane);
  x.attached({ series: { priceToCoordinate: (p) => 300 - p }, requestUpdate() {} });
  x.draw(ctx, { width: 400, height: 300 });
  return { x, texts };
}

test("trades on the chart: the result at the exit, a tap finds it, and only on that market", () => {
  const { x, texts } = layer();
  assert.deepEqual(texts, ["+10 ×4"]);
  assert.equal(x.tradeAt(20, 200), "NQ-1-long", "its entry");
  assert.equal(x.tradeAt(300, 20), null);
  assert.deepEqual(layer({ cfg: { symbol: "CME:ES1!", tf: "5m" } }).texts, []);
});

test("in replay, only what had happened by then, and the news counts down on the replay's clock", () => {
  assert.deepEqual(layer({ replay: { until: 599e3 } }).texts, []);
  assert.deepEqual(layer({ replay: { until: 1100e3 } }).texts, ["Long 2"]);
  assert.deepEqual(layer({ replay: { until: 1200e3 } }).texts, ["+10 ×4"]);
  const events = [{ time: 2700, label: "CPI" }];
  assert.deepEqual(layer({ replay: { until: 2400e3 }, app: { extras: { events, trades: [], alerts: [] } } }).texts, ["CPI · 5:00"]);
});

test("the replay's frames: whole bars before the lead-up, then the forming bar as it moved", () => {
  const minutes = Array.from({ length: 20 }, (_, i) => [i * 60, 100, 101, 99, 100, 10]); // minutes 0 to 19
  const fine = Array.from({ length: 24 }, (_, i) => [600 + i * 30, 100 + i, 101 + i, 99 + i, 100 + i, 1]); // from minute 10
  const { full, frames, step } = framesOf({ minutes, fine, step: 30, from: 600, until: 1320 }, "5m");
  assert.deepEqual(full.map((b) => b.time), [0, 300, 600, 900, 1200]);
  assert.equal(full[1].volume, 50, "minutes only up to where the fine ones start");
  assert.equal(frames.length, 24);
  assert.equal(step, 30);
  assert.deepEqual([frames[0].i, frames[0].t, frames[0].bar.close], [2, 630, 100]);
  assert.deepEqual([frames[9].bar.open, frames[9].bar.high, frames[9].bar.low, frames[9].bar.close], [100, 110, 99, 109]);
  assert.equal(frames[10].i, 3);
  const only = framesOf({ minutes, fine: [], step: 60, from: 600, until: 1200 }, "1m");
  assert.deepEqual([only.frames.length, only.step], [10, 60], "no fine candles: the minutes do");
  assert.deepEqual(framesOf({ minutes: [], fine: [], step: 5, from: 0, until: 1 }, "5m").frames, []);
  assert.equal(videoType(), null, "no recorder in this browser");
});

test("what the panel says with nothing to list", () => {
  assert.match(emptyNote({ status: "oldAddon" }), /add-on from before/);
  assert.match(emptyNote({ status: "closed" }), /isn't answering/);
  assert.match(emptyNote({ status: "ok" }), /No trades yet/);
  assert.equal(emptyNote({ error: "Only on private links" }), "Only on private links");
  assert.deepEqual([lasted(45e3), lasted(245e3), lasted(3900e3)], ["45s", "4m 5s", "1h 5m"]);
});
