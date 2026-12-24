// Labels on a chart (public/lib/labels.js, public/js/labels.js): older signals shrink to arrows, no
// label sits on another or on the candles, and every signal stays on the chart.
import { test } from "node:test";
import assert from "node:assert/strict";
import { place, overlaps, fullTags, isSignal } from "../public/lib/labels.js";

globalThis.window ||= {};
window.LightweightCharts ||= { PriceScaleMode: {}, LineStyle: {} };
const { labelFor, IndicatorShapes } = await import("../public/js/shapes.js");
const { LabelLayer } = await import("../public/js/labels.js");

const SIZE = { width: 560, height: 380 };
const sig = (i, x, y, side = 1) => ({ kind: "signal", x, y, side, order: i, w: 62, h: 18, text: `BUY ${i}` });
const pairs = (list) => list.flatMap((a, i) => list.slice(i + 1).map((b) => [a, b]));
const clean = (out) => pairs(out.filter((p) => p.mode === "full")).every(([a, b]) => !overlaps(a.box, b.box, 0));

test("a crowd of signals: all still there, the newest few in full, the rest small, none on another", () => {
  const crowd = Array.from({ length: 40 }, (_, i) => sig(i, 20 + i * 12, 150 + 60 * Math.sin(i / 4), i % 2 ? 1 : -1));
  const out = place(crowd, SIZE);
  assert.equal(out.length, 40, "every signal is on the chart");
  assert.ok(out.every((p) => p.mode === "full" || p.mode === "small"));
  const full = out.filter((p) => p.mode === "full");
  assert.ok(full.length >= 1 && full.length <= fullTags(SIZE.width));
  assert.equal(full[0].c.order, 39, "the newest is written out");
  assert.ok(clean(out));
});

test("zoomed in until a few are in view, each has its whole tag again", () => {
  const out = place([sig(1, 80, 200), sig(2, 260, 180, -1), sig(3, 430, 220)], SIZE);
  assert.deepEqual(out.map((p) => p.mode), ["full", "full", "full"]);
});

test("a tag sits clear of the candles it's as wide as, with its line back to the bar", () => {
  const [below] = place([sig(1, 200, 200)], SIZE, { candles: () => ({ top: 120, bottom: 230 }) });
  assert.ok(below.box.y > 230, "under the lowest candle beside it");
  assert.ok(below.off > 30);
  const [above] = place([sig(1, 200, 200, -1)], SIZE, { candles: () => ({ top: 170, bottom: 230 }) });
  assert.ok(above.box.y + above.box.h < 170);
  // too far to say which bar it's about: an arrow at the bar
  assert.equal(place([sig(1, 200, 100)], SIZE, { candles: () => ({ top: 20, bottom: 300 }) })[0].mode, "small");
});

test("pointing at an old signal writes it out, wherever it is", () => {
  const crowd = Array.from({ length: 30 }, (_, i) => sig(i, 20 + i * 17, 200));
  const x = crowd[2].x;
  assert.equal(place(crowd, SIZE).find((p) => p.c.order === 2).mode, "small");
  assert.equal(place(crowd, SIZE, { focusX: x }).find((p) => p.c.order === 2).mode, "full");
});

test("prices at the right: the ones that matter all shown, moved apart, on the chart, clear of what the library writes", () => {
  const lv = (text, y, rank) => ({ kind: "level", x: 540, y, w: 90, h: 16, rank, text });
  const reserved = [{ x: 490, y: 141, w: 70, h: 18 }];
  const out = place([lv("SL", 150, 3), lv("ENTRY", 152, 3), lv("TP1", 149, 3), lv("O", 155, 5), lv("Long 1", 151, 0)], SIZE, { reserved });
  assert.equal(out.length, 5);
  assert.ok(out.filter((p) => p.c.rank < 5).every((p) => p.mode === "full" && p.box.x >= 0 && p.box.x + p.box.w <= SIZE.width));
  assert.ok(clean(out));
  assert.ok(out.every((p) => p.mode === "hidden" || !overlaps(p.box, reserved[0], 0)));
  assert.equal(out[0].c.text, "Long 1", "your position gets its place first");
  // the major ones top to bottom in the order of their prices, so their lines don't cross
  const y = (t) => out.find((p) => p.c.text === t).box.y;
  assert.ok(y("TP1") < y("SL") && y("SL") < y("ENTRY"));
  // a price off the top of the chart isn't written at its edge as if it were there
  assert.equal(place([lv("TP3", -12, 3)], SIZE).length, 0);
});

test("a crowd of prices: PO3's own are left out before anything overlaps, never shown far from their price", () => {
  const lv = (text, y, rank) => ({ kind: "level", x: 460, y, w: 90, h: rank < 5 ? 18 : 12, rank, text });
  const many = [lv("TP3", 40, 3), lv("TP2", 60, 3), lv("TP1", 62, 3), lv("SL", 64, 3), lv("SL2", 66, 3), lv("H", 41, 5), lv("O", 61, 5), lv("L", 90, 5), lv("C", 300, 5)];
  for (const height of [380, 120]) {
    const out = place(many, { width: 560, height });
    assert.ok(clean(out), `nothing overlaps on a chart ${height} high`);
    assert.ok(out.filter((p) => p.c.rank < 5).every((p) => p.mode === "full"));
    for (const p of out.filter((q) => q.c.rank === 5 && q.mode === "full")) assert.ok(Math.abs(p.box.y + p.box.h / 2 - p.c.y) <= 20);
  }
  assert.equal(place(many, { width: 560, height: 380 }).find((p) => p.c.text === "C").mode, "full");
});

test("trade results: never on a price or each other, near their exit, and there when you point at one", () => {
  const tr = (x, y, order) => ({ kind: "trade", x, y: y - 22, py: y, w: 60, h: 18, order, text: `T${order}` });
  const list = [tr(300, 200, 1), tr(306, 202, 2), tr(312, 204, 3), tr(318, 203, 4), tr(324, 201, 5), tr(330, 202, 6), tr(336, 200, 7), tr(342, 199, 8), tr(348, 200, 9)];
  const lvl = { kind: "level", x: 330, y: 188, w: 90, h: 18, rank: 3, text: "TP1" };
  const out = place([...list, lvl], SIZE);
  assert.ok(clean(out));
  assert.equal(out.find((p) => p.c.text === "T9").mode, "full", "the newest is written");
  assert.ok(out.some((p) => p.c.kind === "trade" && p.mode === "hidden"));
  assert.equal(place([...list, lvl], SIZE, { focusX: 300 }).find((p) => p.c.text === "T1").mode, "full");
});

test("BOS and the like give way to signals and prices, and to each other", () => {
  const note = (text, x, order) => ({ kind: "note", x, y: 210, side: 0, w: 24, h: 12, order, text });
  const out = place([sig(9, 200, 200), note("BOS", 200, 1), note("CHoCH", 400, 2), note("MSB", 405, 3)], SIZE);
  const mode = (t) => out.find((p) => p.c.text === t).mode;
  assert.deepEqual([mode("BOS"), mode("CHoCH"), mode("MSB")], ["hidden", "hidden", "full"]);
});

test("what counts as a signal, a price and the rest", () => {
  assert.ok(isSignal("▲ BUY  43") && isSignal("Sell") && !isSignal("BOS") && !isSignal("15m R") && !isSignal("Buyside"));
  const l = (over) => labelFor({ time: 100, price: 1, text: "x", ...over }, 10, 20, 10, 100);
  assert.equal(l({ text: "▼ SELL 5", background: "#f00", position: "above" }).kind, "signal");
  assert.equal(l({ text: "▼ SELL 5", background: "#f00", position: "above" }).side, -1);
  assert.equal(l({ text: "TP1 200", background: "#0f0", position: "right" }).kind, "level");
  assert.equal(l({ text: "Midnight open", position: "right" }).kind, "level");
  assert.equal(l({ text: "Monthly", position: "center", time: 400 }).kind, "level");
  assert.equal(l({ text: "15m R", background: "#0f0", position: "below" }).kind, "note");
  assert.equal(l({ text: "BOS", position: "below" }).kind, "note");
});

test("an indicator's labels go through the chart's layer, and are drawn once", () => {
  const texts = [];
  const ctx = new Proxy({}, { get: (o, k) => (k === "measureText" ? (s) => ({ width: s.length * 6 }) : k === "fillText" ? (s) => texts.push(s) : (o[k] ?? (() => {}))), set: (o, k, v) => ((o[k] = v), true) });
  const pane = { shown: [{ time: 0 }, { time: 60 }], logicalOf: (t) => t / 60, logicalToX: (l) => 40 + l * 200 };
  const labels = [{ time: 0, price: 100, text: "▲ BUY 1", background: "#0f0", position: "below" }, { time: 60, price: 90, text: "▼ SELL 2", background: "#f00", position: "above" }];
  const attach = (x) => (x.attached({ series: { priceToCoordinate: (p) => 300 - p }, requestUpdate() {} }), x);
  const sh = attach(new IndicatorShapes(pane, { labels }));
  sh.drawLinesAndLabels(ctx, SIZE);
  assert.deepEqual(texts, ["▲ BUY 1", "▼ SELL 2"], "a pane with no layer draws its own");
  texts.length = 0;
  pane.labels = attach(new LabelLayer(pane));
  sh.drawLinesAndLabels(ctx, SIZE);
  assert.deepEqual(texts, []);
  pane.labels.draw(ctx, SIZE);
  assert.deepEqual(texts.sort(), ["▲ BUY 1", "▼ SELL 2"]);
  pane.labels.draw(ctx, SIZE);
  assert.equal(texts.length, 2, "nothing left over from the frame before");
});

test("a replayed trade's entry and exit are always shown, before everything else, and never on each other", () => {
  const mine = (x, y, side, order) => ({ kind: "trade", must: true, x, y, py: y, side, order, w: 130, h: 48 });
  const crowd = Array.from({ length: 30 }, (_, i) => sig(i, 200 + i * 10, 180 + (i % 5) * 8, i % 2 ? 1 : -1));
  const levels = Array.from({ length: 6 }, (_, i) => ({ kind: "level", x: 540, y: 150 + i * 20, w: 90, h: 16, rank: 5 + i }));
  for (const [x, y] of [[300, 200], [2, 1], [558, 379], [540, 190]]) {
    const out = place([...crowd, ...levels, mine(x, y, 1, 1), mine(x, y, -1, 2)], SIZE);
    const tags = out.filter((p) => p.c.must);
    assert.deepEqual(tags.map((p) => p.mode), ["full", "full"]);
    assert.ok(tags.every(({ box: b }) => b.x >= 0 && b.y >= 0 && b.x + b.w <= SIZE.width && b.y + b.h <= SIZE.height), "on the chart");
    assert.ok(!overlaps(tags[0].box, tags[1].box, 0));
    assert.ok(clean(out.filter((p) => p.c.kind !== "level")));
  }
});
