// Short names (public/lib/names.js): indicators in a chart's list, symbols in the phone's watchlist.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { shortName, indicatorNames, settingsOf, symbolLook, changeOf } from "../public/lib/names.js";
import { INDICATORS, BY_ID } from "../public/lib/indicators.js";

const dir = new URL("../custom/", import.meta.url);
const custom = await Promise.all(fs.readdirSync(dir).filter((f) => f.endsWith(".js")).map(async (f) => ({ ...(await import(new URL(f, dir))).default, id: `custom:${f.replace(/\.js$/, "")}` })));
const by = { ...BY_ID, ...Object.fromEntries(custom.map((d) => [d.id, d])) };

test("every indicator has a short name, with none of its settings in it", () => {
  for (const d of [...INDICATORS, ...custom]) {
    const n = shortName(d);
    assert.ok(n && n.length <= 26, `${d.id}: ${n}`);
  }
  assert.equal(shortName(by.po3), "PO3");
  assert.equal(shortName(by.markov), "Markov Regime");
  assert.equal(shortName(by["custom:smc"]), "SMC");
  assert.equal(shortName(by["custom:sats"]), "SATS");
  assert.equal(shortName({ id: "custom:mine", name: "My very long indicator name that goes on" }).length <= 26, true);
});

test("two of the same: told apart by the setting that differs, or numbered", () => {
  const ut = (uid, params) => ({ uid, id: "custom:ut-bot", params });
  const n = indicatorNames([ut("a", { keyValue: 2, atrPeriod: 1 }), ut("b", { keyValue: 2, atrPeriod: 300, buyLabels: "Show" }), { uid: "c", id: "po3", params: {} }], by, "5m");
  assert.deepEqual(n, { a: "UT Bot · ATR period 1", b: "UT Bot · ATR period 300", c: "PO3" });
  assert.deepEqual(Object.values(indicatorNames([ut("a", {}), ut("b", {})], by)), ["UT Bot #1", "UT Bot #2"]);
  // another timeframe is part of the name, the chart's own isn't
  assert.deepEqual(Object.values(indicatorNames([{ uid: "a", id: "ema", tf: "1h" }, { uid: "b", id: "ema", tf: "5m" }], by, "5m")).map((x) => /\(1h\)/.test(x)), [true, false]);
});

test("every setting is still there to read", () => {
  const d = by["custom:ut-bot"];
  const s = settingsOf({ params: { atrPeriod: 300 } }, d);
  assert.equal(s.length, d.inputs.length);
  assert.deepEqual(s[1], ["ATR period", "300"]);
});

test("symbols: a full name and a badge, for the ones in the watchlist and any other", () => {
  assert.equal(symbolLook("CME:NQ1!").name, "Nasdaq 100 E-mini futures");
  assert.equal(symbolLook("CME:NQ1!").badge, "100");
  assert.equal(symbolLook("CME:GCG2026").badge, "Au");
  assert.equal(symbolLook("BINANCE:BTCUSDT").name, "Bitcoin / USDT");
  assert.equal(symbolLook("FX:USDJPY").name, "U.S. dollar / Japanese yen");
  assert.deepEqual([symbolLook("US:ZZZZ").name, symbolLook("US:ZZZZ").badge], ["", "Z"]);
  assert.ok(symbolLook("").badge);
});

test("the day's change in points, from the price and its percent", () => {
  assert.equal(Math.round(changeOf(110, 10)), 10);
  assert.equal(Math.round(changeOf(90, -10)), -10);
  assert.equal(changeOf(undefined, 1), null);
  assert.equal(changeOf(100, -100), null);
});
