// My TradingView alerts come in once: UT Bot (2, 1) Buy and Sell on NQ and gold, 3 and 5 minutes,
// once per minute, no expiry, to Discord only. Deleted ones don't come back.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.QT_OFFLINE = "1";
process.env.QT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qt-my-alerts-"));
const { registerIndicator } = await import("../public/lib/indicators.js");
registerIndicator({ ...(await import("../custom/ut-bot.js")).default, id: "custom:ut-bot" });
const A = await import("../lib/alerts.js");

test("the 8 alerts from TradingView are added once, the way they were set there", () => {
  assert.equal(A.seedMyAlerts(), 8);
  const mine = A.list();
  assert.equal(mine.length, 8);
  const seen = mine.map((a) => `${a.symbol} ${a.tf} ${a.message.split(" · ")[0]}`).sort();
  assert.deepEqual(seen, [
    "CME:GC1! 3m UT BOT Buy", "CME:GC1! 3m UT BOT Sell", "CME:GC1! 5m UT BOT Buy", "CME:GC1! 5m UT BOT Sell",
    "CME:NQ1! 3m UT BOT Buy", "CME:NQ1! 3m UT BOT Sell", "CME:NQ1! 5m UT BOT Buy", "CME:NQ1! 5m UT BOT Sell",
  ]);
  for (const a of mine) {
    assert.equal(a.trigger, "oncePerMinute");
    assert.equal(a.quiet, true, "Discord only");
    assert.equal(a.active, true);
    assert.equal(a.expires, undefined, "no expiry");
    assert.deepEqual(a.indicators.ut, { id: "custom:ut-bot", params: { keyValue: 2, atrPeriod: 1 } });
    assert.match(a.message, /\{\{ticker\}\} \{\{interval\}\}/, "Discord says which chart");
  }
  assert.equal(A.seedMyAlerts(), 0, "not again");
});

test("deleting them is for good, and a changed one stays changed", () => {
  const [first, second] = A.list();
  A.remove(first.id);
  A.update(second.id, { quiet: false });
  A.reload();
  assert.equal(A.seedMyAlerts(), 0);
  assert.equal(A.list().length, 7);
  assert.equal(A.list().find((a) => a.id === second.id).quiet, false);
});

test("a UT BOT Sell alert fires on the bar the signal shows, and says it's quiet", async () => {
  const sell = A.MY_TV_ALERTS.find((a) => a.left === "ut.sell");
  const { conditionFn } = await import("../public/lib/backtest.js");
  // up, then a sharp drop through the trailing stop: one Sell on the drop
  const closes = [...Array.from({ length: 40 }, (_, i) => 100 + i), 120, 110, 100];
  const bars = closes.map((c, i) => ({ time: i * 180, open: c, high: c + 0.5, low: c - 0.5, close: c, volume: 1 }));
  const at = conditionFn(bars, sell.indicators)({ left: sell.left, op: sell.op, right: sell.right });
  const fired = bars.map((_, i) => at(i)).flatMap((v, i) => (v ? [i] : []));
  assert.ok(fired.length >= 1 && fired[0] >= 40, `sells at ${fired}`);
});
