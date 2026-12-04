// The price axis: round steps (1 or 5 × 10^k) and no decimals on whole steps (public/lib/ticks.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { roundStep, stepBelow, densityFor, tickDecimals, tickLabels, RoundTicks, DEFAULT_DENSITY } from "../public/lib/ticks.js";

// What Lightweight Charts 5.2 does with a tickMarkDensity (its price-scale tick code, fi and pi):
// the finest of 1, 2, 2.5, 4, 5 × 10^k (1, 2, 5 × 10^k below 1) worth at least
// ceil(fontSize × density) pixels.
function libraryStep(range, height, density, fontSize = 11) {
  const least = (range * Math.ceil(fontSize * density)) / height;
  const steps = [];
  for (let k = -4; k <= 8; k++) for (const m of k < 0 ? [1, 2, 5] : [1, 2, 2.5, 4, 5]) steps.push(Number((m * 10 ** k).toPrecision(12)));
  return steps.sort((a, b) => a - b).find((s) => s >= least - 1e-12);
}

test("NQ at an everyday zoom goes up in 50s, not 20s", () => {
  // the screenshot: 27,340 to 27,760 over about 650 pixels, where the library chose 20
  const range = 420, h = 650;
  assert.equal(libraryStep(range, h, DEFAULT_DENSITY), 20);
  assert.equal(roundStep(range, h), 50);
  const d = densityFor(50, range, h, 11);
  assert.equal(libraryStep(range, h, d), 50);
});

test("further out it's 100s, 500s and 1,000s; closer in 10s and 5s", () => {
  assert.equal(roundStep(700, 650), 50);
  assert.equal(roundStep(1500, 650), 100);
  assert.equal(roundStep(5000, 650), 500);
  assert.equal(roundStep(20000, 650), 1000);
  assert.equal(roundStep(120, 650), 10);
  assert.equal(roundStep(40, 650), 5);
  assert.equal(roundStep(15, 650), 1);
});

test("small prices step in tenths and halves (CL, currencies)", () => {
  assert.equal(roundStep(2, 650), 0.1);
  assert.equal(roundStep(15, 650), 1);
  assert.equal(roundStep(4, 650), 0.5);
  assert.equal(roundStep(0.02, 650), 0.001);
});

test("the library lands on our step at every zoom and chart height", () => {
  for (const h of [180, 320, 650, 1100])
    for (let range = 0.5; range < 50000; range *= 1.07) {
      const step = roundStep(range, h);
      if (step > range / 2) continue;
      const d = densityFor(step, range, h, 11);
      assert.ok(d, `a density for ${step} over ${range.toFixed(2)} in ${h}px`);
      assert.equal(libraryStep(range, h, d), step, `${range.toFixed(2)} over ${h}px`);
      // and the labels never end up closer than the library's own least room
      assert.ok((step / range) * h >= 28 - 1e-9);
    }
});

test("a density that still works is kept, so scrolling doesn't keep changing it", () => {
  const d = densityFor(50, 420, 650, 11);
  assert.equal(densityFor(50, 430, 650, 11, d), d);
  assert.equal(densityFor(50, 410, 650, 11, d), d);
  // once it wouldn't, a new one
  const far = densityFor(50, 600, 650, 11, d);
  assert.notEqual(far, d);
  assert.equal(libraryStep(600, 650, far), 50);
});

test("the step just below ours is the library's", () => {
  assert.equal(stepBelow(50), 40);
  assert.equal(stepBelow(100), 50);
  assert.equal(stepBelow(5), 4);
  assert.equal(stepBelow(1), 0.5);
  assert.equal(stepBelow(0.5), 0.2);
  assert.equal(stepBelow(0.1), 0.05);
  assert.equal(stepBelow(1000), 500);
});

test("labels: whole numbers without decimals, others with just what they need", () => {
  assert.equal(tickDecimals([27550, 27600, 27650]), 0);
  assert.equal(tickDecimals([84.1, 84.2, 84.30000000000001]), 1);
  assert.equal(tickDecimals([1.0825, 1.085, 1.0875]), 4);
  const en = new Intl.NumberFormat(undefined).format(27550);
  assert.deepEqual(tickLabels([27550, 27600]), [en, new Intl.NumberFormat(undefined).format(27600)]);
  assert.ok(!tickLabels([27550])[0].match(/[.,]00$/), "no .00");
  assert.equal(tickLabels([84.5, 85]).length, 2);
  assert.match(tickLabels([84.5, 85])[1], /85[.,]0$/);
  assert.deepEqual(tickLabels([2e6, 3e6], (p) => `${p / 1e6}M`), ["2M", "3M"]);
  assert.deepEqual(tickLabels([]), []);
});

// A stand-in for a series on a price scale, as RoundTicks sees it.
function fakeSeries({ top, bottom, height, mode = 0 }) {
  const opts = { mode, tickMarkDensity: DEFAULT_DENSITY };
  const applied = [];
  return {
    applied,
    opts,
    priceScale: () => ({ options: () => ({ ...opts }), applyOptions: (o) => (applied.push(o), Object.assign(opts, o)) }),
    getPane: () => ({ getHeight: () => height }),
    coordinateToPrice: (y) => top - ((top - bottom) * y) / (height - 1),
  };
}

test("RoundTicks sets the main price scale once, and leaves it while the step holds", () => {
  const s = fakeSeries({ top: 27760, bottom: 27340, height: 650 });
  const rt = new RoundTicks(11);
  rt.attached({ series: s });
  rt.updateAllViews();
  assert.equal(s.applied.length, 1);
  assert.equal(libraryStep(420, 650, s.opts.tickMarkDensity), 50);
  rt.updateAllViews();
  rt.updateAllViews();
  assert.equal(s.applied.length, 1, "nothing more to change");
});

test("log and percent scales keep the library's own steps", () => {
  const s = fakeSeries({ top: 27760, bottom: 27340, height: 650, mode: 1 });
  const rt = new RoundTicks(11);
  rt.attached({ series: s });
  rt.updateAllViews();
  assert.equal(s.applied.length, 0);
  s.opts.tickMarkDensity = 3.9;
  rt.updateAllViews();
  assert.deepEqual(s.applied.at(-1), { tickMarkDensity: DEFAULT_DENSITY });
});
