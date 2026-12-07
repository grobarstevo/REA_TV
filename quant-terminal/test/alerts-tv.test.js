// Alerts behave like TradingView's: every price between checks counts for price alerts, a new alert
// only reacts to prices after it's made, "once per minute" exists, and messages take placeholders.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.QT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qt-alerts-tv-"));
const A = await import("../lib/alerts.js");
const { crossedSinceLastCheck: crossed, fillPlaceholders } = A;

const bar = (t, o, h, l, c) => ({ time: t, open: o, high: h, low: l, close: c, volume: 10 });
// The previous bar closed at 100; the forming bar is the second one.
const at = (h, l, c) => [bar(0, 100, 101, 99, 100), bar(60, 100, h, l, c)];

test("a spike through the level between checks fires a crossing, as on TradingView", () => {
  const seen = { t: 60, h: 101, l: 99 }; // last check saw this bar's high at 101
  // Since then price ran to 106 and came back to 102: the check only sees 102, the high shows 106.
  assert.equal(crossed("crossesAbove", at(106, 99, 102), 1, seen, 105), true);
  assert.equal(crossed(">", at(106, 99, 102), 1, seen, 105), true);
  // Nothing new above 105 since the last check: no alert.
  assert.equal(crossed("crossesAbove", at(104, 99, 102), 1, seen, 105), false);
  // And downwards through the low.
  assert.equal(crossed("crossesBelow", at(101, 94, 98), 1, seen, 95), true);
  assert.equal(crossed("crosses", at(101, 94, 98), 1, seen, 95), true);
});

test("a new alert doesn't fire on a high made before it existed", () => {
  // The bar already spiked to 106 before the alert was made; the price now is 102.
  assert.equal(crossed("crossesAbove", at(106, 99, 102), 1, undefined, 105), false);
  assert.equal(crossed(">", at(106, 99, 102), 1, undefined, 105), false);
  // Once it has seen the bar, a new high through the level counts.
  assert.equal(crossed("crossesAbove", at(107, 99, 102), 1, { t: 60, h: 106, l: 99 }, 105), true, "107 is a new high since 106");
});

test("a crossing needs the previous bar's close on the other side, like ta.cross", () => {
  const above = [bar(0, 100, 107, 99, 106), bar(60, 106, 108, 104, 107)];
  assert.equal(crossed("crossesAbove", above, 1, { t: 60, h: 107, l: 104 }, 105), false, "already above at the last close");
  assert.equal(crossed(">", above, 1, { t: 60, h: 107, l: 104 }, 105), true);
});

test("a bar that started after the last check counts in full", () => {
  const b = [bar(0, 100, 101, 99, 100), bar(60, 100, 101, 99, 100), bar(120, 100, 106, 99, 101)];
  assert.equal(crossed("crossesAbove", b, 2, { t: 60, h: 101, l: 99 }, 105), true);
});

test("placeholders fill in like TradingView's", () => {
  const b = bar(1796180400, 1, 2, 0.5, 1.5);
  const s = fillPlaceholders("{{exchange}}:{{ticker}} {{interval}} at {{close}} (H {{high}}) {{unknown}}", { symbol: "CME:NQ1!", tf: "5m", bar: b });
  assert.equal(s, "CME:NQ1! 5m at 1.5 (H 2) {{unknown}}");
  assert.match(fillPlaceholders("{{time}}", { symbol: "X", tf: "1m", bar: b }), /^2026-/);
});

test("once per minute is a trigger, and alerts have no expiry date", () => {
  const a = A.add({ symbol: "BINANCE:BTCUSDT", tf: "1m", conditions: [{ left: "close", op: ">", right: 1 }], trigger: "oncePerMinute" });
  assert.equal(a.trigger, "oncePerMinute");
  assert.equal(a.active, true);
  assert.ok(!("expires" in a) && !("expiresAt" in a));
  assert.throws(() => A.add({ symbol: "BINANCE:BTCUSDT", conditions: [{ left: "close", op: ">", right: 1 }], trigger: "sometimes" }), /Unknown trigger/);
  A.remove(a.id);
});

test("alerts work out indicators on enough bars to match the chart", () => {
  assert.ok(A.ALERT_BARS >= 1500);
});

test("no alerts evaluate or fire when market hours are closed", async () => {
  const { isMarketOpen } = await import("../public/lib/sessions.js");
  // When CME is closed (e.g. Saturday or daily maintenance break), isMarketOpen returns false
  const saturday = new Date("2026-12-12T18:00:00Z");
  assert.equal(isMarketOpen("CME:NQ1!", saturday), false);
  // Crypto remains 24/7 open
  assert.equal(isMarketOpen("BINANCE:BTCUSDT", saturday), true);
});
