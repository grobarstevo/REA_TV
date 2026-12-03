import { test } from "node:test";
import assert from "node:assert/strict";
import { clampSize, LIMITS } from "../public/js/resize.js";

test("panel sizes stay between the minimum and what leaves the chart room", () => {
  const b = LIMITS.bottom;
  assert.equal(clampSize(400, 900, b), 400);
  assert.equal(clampSize(50, 900, b), b.min);
  assert.equal(clampSize(880, 900, b), 900 - b.keepChart);
  assert.equal(clampSize(500, 200, b), b.min); // tiny window: never below the minimum
  assert.equal(clampSize(260.6, 1400, LIMITS.side), 261);
});

test("the wide tools in the side panel open at about half the window, within limits", () => {
  assert.equal(LIMITS.tool(1366).fallback, 656);
  assert.equal(LIMITS.tool(800).fallback, 520); // never too narrow for the tester
  assert.equal(LIMITS.tool(2560).fallback, 900); // nor wider than it needs
  assert.equal(clampSize(LIMITS.tool(1366).fallback, 1278, LIMITS.tool(1366)), 656);
  assert.equal(clampSize(900, 1000, LIMITS.tool(1000)), 1000 - 360); // the charts keep 360px
});
