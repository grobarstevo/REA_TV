// Trimming a trade's replay (public/js/replay.js): the parts that can be checked without a browser.
// scripts/screens.js makes a real trimmed video in one.
import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.window ||= {};
window.LightweightCharts ||= { PriceScaleMode: {}, LineStyle: {} };
const { moveEnd, aroundTrade, videoFrames, framesOf } = await import("../public/js/replay.js");

test("one end of the part moves, inside the clip and never past the other end", () => {
  assert.deepEqual(moveEnd([10, 50], 0, 20, 100), [20, 50]);
  assert.deepEqual(moveEnd([10, 50], 1, 30, 100), [10, 30]);
  assert.deepEqual(moveEnd([10, 50], 0, 80, 100), [46, 50], "the start stops short of the end");
  assert.deepEqual(moveEnd([10, 50], 1, 0, 100), [10, 14]);
  assert.deepEqual(moveEnd([10, 50], 0, -5, 100), [0, 50]);
  assert.deepEqual(moveEnd([10, 50], 1, Infinity, 100), [10, 99]);
  assert.deepEqual(moveEnd([0, 1], 0, 1, 2), [0, 1], "a clip of two frames");
});

test("Trim starts around the trade, whatever the clip's candles are", () => {
  const pane = (n, step) => ({ frames: Array.from({ length: n }, (_, i) => ({ t: (i + 1) * step })), fineStep: step, frameAt: (ms) => { const i = Math.ceil(ms / 1000 / step) - 1; return Math.max(0, Math.min(n - 1, i)); } });
  assert.deepEqual(aroundTrade(pane(480, 5), { entryTime: 1800e3, exitTime: 2100e3 }), [359 - 24, 419 + 12]);
  assert.deepEqual(aroundTrade(pane(480, 5), { entryTime: 60e3, exitTime: 2399e3 }), [0, 479], "no further than the clip goes");
  assert.deepEqual(aroundTrade(pane(40, 60), { entryTime: 1800e3, exitTime: 1801e3 }), [27, 31], "1-minute candles: still a few of them");
});

test("the frames of the video: all of a short part, slowed down, and a long clip thinned out", () => {
  const short = videoFrames([100, 139]);
  assert.deepEqual([short.list[0], short.list.at(-1), short.list.length, short.times], [100, 139, 40, 4]);
  const long = videoFrames([0, 1439], new Set([601]));
  assert.deepEqual([long.list.length, long.times, long.list.includes(601), long.list.at(-1)], [362, 1, true, 1439]);
  assert.equal(videoFrames([0, 4]).times, 6, "never slower than that");
  assert.ok(videoFrames([100, 139], new Set([5, 120])).list.every((k) => k >= 100 && k <= 139), "nothing outside the part");
});

test("a frame is the same moment on every timeframe, so the part stays put when you change it", () => {
  const bar = (time) => [time, 1, 2, 0, 1, 5];
  const from = 1800000000;
  const clip = { from, step: 5, minutes: Array.from({ length: 60 }, (_, i) => bar(from - (60 - i) * 60)), fine: Array.from({ length: 200 }, (_, i) => bar(from + i * 5)) };
  const times = (tf) => framesOf(clip, tf).frames.map((f) => f.t);
  assert.deepEqual(times("1m"), times("15m"));
});
