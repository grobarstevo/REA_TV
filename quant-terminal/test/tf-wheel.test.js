// The phone's timeframe wheel: a swipe on the timeframe button starts from where the chart's
// timeframe sits among the common ones.
import { test } from "node:test";
import assert from "node:assert/strict";
import { tfWheelIndex } from "../public/lib/series.js";

const LIST = ["1m", "3m", "5m", "15m", "30m", "1h", "4h", "1D", "1W", "1M"];

test("a common timeframe starts the wheel on itself; others on the next longer one", () => {
  assert.equal(tfWheelIndex(LIST, "1m"), 0);
  assert.equal(tfWheelIndex(LIST, "15m"), 3);
  assert.equal(tfWheelIndex(LIST, "1M"), 9);
  assert.equal(tfWheelIndex(LIST, "2m"), 1); // between 1m and 3m: at 3m
  assert.equal(tfWheelIndex(LIST, "10s"), 0); // seconds: at 1m
  assert.equal(tfWheelIndex(LIST, "2h"), 6); // at 4h
  assert.equal(tfWheelIndex(LIST, "1Y"), 9); // longer than all: the last
  assert.equal(tfWheelIndex(LIST, "nonsense"), 0);
});
