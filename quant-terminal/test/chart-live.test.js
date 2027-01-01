// Live candles on a chart: none missing after a gap or a bridge switch, and the indicators always
// drawn on the right times. The chart's own logic (public/js/chart.js) run without a browser: the
// drawing calls are stand-ins, the server is a stand-in fetch.
import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.window ||= {};
window.LightweightCharts ||= { PriceScaleMode: {}, LineStyle: {} };
const { ChartPane } = await import("../public/js/chart.js");

const M = 60;
const NOW = Math.floor(Date.now() / 1000 / M) * M - 3600; // an hour ago, so "now" is never in the future
const price = (t) => 20000 + 40 * Math.sin(t / 900);
const bar = (t, extra = 0) => ({ time: t, open: price(t), high: price(t) + 3, low: price(t) - 3, close: price(t) + extra, volume: 100 });
const run = (from, to) => {
  const out = [];
  for (let t = from; t <= to; t += M) out.push(bar(t));
  return out;
};

// A chart with just what the live code touches. `served` answers /api/candles.
function pane({ bars = run(NOW - 99 * M, NOW), provider = "NinjaTrader", served = null } = {}) {
  const calls = { refresh: 0, renders: 0, drawn: 0, backfill: [], loads: [], toasts: [] };
  const p = Object.create(ChartPane.prototype);
  Object.assign(p, {
    cfg: { symbol: "CME:NQ1!", tf: "1m", type: "candles", indicators: [], compare: [] },
    app: {
      settings: { bars: 3000 },
      onPrice() {},
      queueRefresh: () => calls.refresh++,
      toast: (t) => calls.toasts.push(t),
      every: (ms) => ms,
      getDrawings: () => [],
      onPaneLoaded() {},
    },
    bars,
    shown: bars,
    times: bars.map((b) => b.time),
    provider,
    contract: provider === "NinjaTrader" ? "NQ 03-27" : null,
    mtf: {},
    loadToken: {},
    heldUntil: 0,
    toChart: (t) => t,
    drawLast: () => calls.drawn++,
  });
  p.render = () => {
    calls.renders++;
    p.shown = p.bars;
    p.times = p.bars.map((b) => b.time);
  };
  p.calls = calls;
  if (served)
    globalThis.fetch = async (url) => {
      const q = new URL(url, "http://x").searchParams;
      const r = served(q);
      return { ok: !r.error, status: r.error ? r.status || 503 : 200, text: async () => JSON.stringify(r.error ? { error: r.error } : r) };
    };
  return p;
}
const contiguous = (B) => B.every((b, i) => !i || b.time - B[i - 1].time === M);

test("one new candle: drawn at once, the times stay in step with the candles", () => {
  const p = pane();
  p.merge([bar(NOW - M), bar(NOW), bar(NOW + M)]);
  assert.equal(p.bars.at(-1).time, NOW + M);
  assert.equal(p.times.length, p.bars.length);
  assert.equal(p.calls.drawn, 1);
  assert.ok(!p.needFull);
});

test("several new candles in one refresh: all kept and the whole chart drawn again", () => {
  // This used to push the candles but only one time, so the indicators were drawn on the wrong
  // times, the drawing failed part way and stopped every chart's refresh: indicators missing
  // until one was hidden and shown.
  const p = pane();
  p.merge([bar(NOW - M), bar(NOW), bar(NOW + M), bar(NOW + 2 * M), bar(NOW + 3 * M)]);
  assert.equal(p.bars.length, 103);
  assert.ok(contiguous(p.bars));
  assert.equal(p.needFull, true, "the chart is redrawn from its candles, not just the last one");
  assert.equal(p.calls.refresh, 1);
});

test("a candle that changed after it closed is corrected, the same one again changes nothing", () => {
  const p = pane();
  p.merge([bar(NOW - 2 * M), bar(NOW - M, 5), bar(NOW)]);
  assert.equal(p.bars.at(-2).close, price(NOW - M) + 5);
  assert.equal(p.needFull, true);
  const q = pane();
  q.merge([bar(NOW - M), bar(NOW)]);
  assert.equal(q.calls.refresh + q.calls.drawn, 0, "nothing new: nothing redrawn");
});

test("candles missed while asleep or offline are fetched, so none is missing", async () => {
  let asked = null;
  const p = pane({
    served: (q) => {
      asked = Number(q.get("limit"));
      const end = NOW + 20 * M;
      return { symbol: "CME:NQ1!", provider: "NinjaTrader", contract: "NQ 03-27", candles: run(end - (asked - 1) * M, end) };
    },
  });
  // the next refresh brings the latest 5: 20 minutes after the chart's last candle
  p.merge(run(NOW + 16 * M, NOW + 20 * M));
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(asked >= 30, `fetched enough candles back (${asked})`);
  assert.equal(p.bars.at(-1).time, NOW + 20 * M);
  assert.ok(contiguous(p.bars), "no candle missing in between");
  assert.equal(p.calls.renders, 1);
});

test("bridge goes off: NinjaTrader's last candles stay until the delayed data passes them", () => {
  const ntBars = run(NOW - 99 * M, NOW);
  const p = pane({ bars: ntBars });
  const delayed = { symbol: "CME:NQ1!", provider: "Yahoo (delayed)", candles: run(NOW - 109 * M, NOW - 10 * M) };
  const tail = p.liveTail(delayed);
  assert.equal(tail.length, 11);
  assert.equal(tail[0].time, NOW - 10 * M);
  assert.equal(tail.at(-1).time, NOW);
  // what load() does with it
  p.bars = delayed.candles.filter((b) => b.time < tail[0].time).concat(tail);
  p.heldUntil = tail.at(-1).time;
  p.provider = "Yahoo (delayed)";
  assert.ok(contiguous(p.bars));
  // the delayed refreshes still end before it: nothing changes, nothing is lost
  p.merge(run(NOW - 9 * M, NOW - 5 * M).map((b) => ({ ...b, close: b.close - 1 })));
  assert.equal(p.bars.at(-1).time, NOW);
  assert.equal(p.bars.at(-6).close, price(NOW - 5 * M), "NinjaTrader's candle kept while held");
  // the delayed data passes it: it carries on from there
  p.merge(run(NOW - 3 * M, NOW + M));
  assert.equal(p.heldUntil, 0);
  assert.equal(p.bars.at(-1).time, NOW + M);
  assert.ok(contiguous(p.bars));
});

test("no joining across a contract roll: the tail is kept only when the prices agree", () => {
  const p = pane();
  const otherContract = { symbol: "CME:NQ1!", provider: "Yahoo (delayed)", candles: run(NOW - 109 * M, NOW - 10 * M).map((b) => ({ ...b, close: b.close * 1.012 })) };
  assert.deepEqual(p.liveTail(otherContract), []);
  const fromYahoo = pane({ provider: "Yahoo (delayed)" });
  assert.deepEqual(fromYahoo.liveTail({ ...otherContract, provider: "NinjaTrader" }), [], "only live → delayed");
});

test("a reload that fails keeps the chart's candles and tries again", async () => {
  let fail = true;
  const p = pane({ served: () => (fail ? { error: "NinjaTrader is still loading" } : { symbol: "CME:NQ1!", provider: "NinjaTrader", contract: "NQ 03-27", candles: run(NOW - 99 * M, NOW + M) }) });
  Object.assign(p, { showMsg: (m) => (p.msg = m), stopLive() {}, startLive() {}, extraTfs: () => [], loadCompare: async () => {}, el: { querySelector: () => null }, drawings: { setItems() {} }, main: null });
  await p.load({ keepView: true });
  assert.equal(p.bars.length, 100, "the candles stay on the chart");
  assert.equal(p.msg, "", "no error over the chart");
  assert.ok(p.liveTimer, "another try is set");
  clearTimeout(p.liveTimer);
  fail = false;
  await p.load({ keepView: true });
  assert.equal(p.bars.at(-1).time, NOW + M);
  assert.equal(p.loadFails, 0);
});

test("a refresh still on its way when the chart moves on is dropped", async () => {
  let release;
  const p = pane({ served: () => ({ symbol: "CME:NQ1!", provider: "NinjaTrader", contract: "NQ 03-27", candles: [bar(NOW + M)] }) });
  const real = globalThis.fetch;
  globalThis.fetch = (...a) => new Promise((r) => (release = () => r(real(...a))));
  p.app.every = () => 0;
  p.poll();
  await new Promise((r) => setTimeout(r, 5)); // the refresh is on its way
  p.stopLive(); // a new symbol, a reload, the chart closed
  release();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(p.bars.at(-1).time, NOW, "its candles weren't put in");
  assert.equal(p.liveTimer, null, "and it didn't start refreshing again");
});

test("a first load that fails says so in plain text and tries again by itself; a wrong symbol doesn't", async () => {
  let answer = { error: "Yahoo couldn't be reached", status: 502 };
  const p = pane({ served: () => answer });
  Object.assign(p, { showMsg: (m) => (p.msg = m), stopLive() {}, startLive() {}, extraTfs: () => [], loadCompare: async () => {}, el: { querySelector: () => null }, drawings: { setItems() {} }, main: null });
  await p.load();
  assert.match(p.msg, /^Couldn't load CME:NQ1! on 1m\.\nYahoo couldn't be reached\nTrying again/, "nothing escaped here: showMsg does that once");
  assert.ok(p.liveTimer, "another try is set");
  clearTimeout(p.liveTimer);
  p.liveTimer = null;
  answer = { error: "Unknown symbol", status: 404 };
  await p.load();
  assert.doesNotMatch(p.msg, /Trying again/);
  assert.equal(p.liveTimer, null);
});

test("a compared market sits on this chart's own candles, and its newest price is fetched as it moves", async () => {
  const p = pane();
  // Bitcoin's candles: more of them, at other times, and further back
  const other = run(NOW - 200 * M, NOW).map((b) => ({ ...b, time: b.time - 20, close: 2 }));
  p.cfg.compare = ["BINANCE:BTCUSDT"];
  p.compareData = { "BINANCE:BTCUSDT": other };
  const pts = p.comparePoints("BINANCE:BTCUSDT");
  assert.deepEqual(pts.map((x) => x.time), p.times, "no times of its own on the axis");
  // a market that only started trading part way through has points from then on
  p.compareData["BINANCE:BTCUSDT"] = other.slice(-10);
  assert.equal(p.comparePoints("BINANCE:BTCUSDT").length, 10);
  // the refresh: the last candles replaced, the ones before kept
  p.compareData["BINANCE:BTCUSDT"] = other;
  const drawn = [];
  p.compareSeries = new Map([["BINANCE:BTCUSDT", { setData: (d) => drawn.push(d) }]]);
  globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ symbol: "BINANCE:BTCUSDT", provider: "Binance", candles: other.slice(-3).map((b) => ({ ...b, close: 3 })) }) });
  p.compareAt = Date.now();
  await p.refreshCompare();
  assert.equal(drawn.length, 0, "not more often than every 10 seconds");
  p.compareAt = 0;
  await p.refreshCompare();
  assert.equal(p.compareData["BINANCE:BTCUSDT"].length, other.length);
  assert.equal(drawn.at(-1).at(-1).value, 3);
  assert.equal(drawn.at(-1).at(-5).value, 2);
});

// 23 Dec 2026: switching views while a price was coming in left "Object is disposed" errors behind
test("a chart that's closed stops its candle's glide: nothing is drawn on it afterwards", () => {
  const frames = new Map();
  let n = 0;
  const saved = [globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame, globalThis.document];
  globalThis.requestAnimationFrame = (fn) => (frames.set(++n, fn), n);
  globalThis.cancelAnimationFrame = (id) => frames.delete(id);
  globalThis.document = { hidden: false };
  try {
    const p = pane();
    let drawn = 0;
    p.app.panes = [p];
    p.main = { update: () => drawn++ };
    p.chart = { remove() {} };
    p.stopLive = () => {};
    p.glide(bar(NOW));
    p.glide(bar(NOW, 5));
    assert.deepEqual([drawn, frames.size], [1, 1], "on its way to the new price");
    p.destroy();
    for (const fn of [...frames.values()]) fn(performance.now() + 100);
    assert.equal(drawn, 1);
  } finally {
    [globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame, globalThis.document] = saved;
  }
});

test("NinjaTrader has the newest candles and is slow with the history: the chart isn't loaded over and over", async () => {
  const p = pane({ provider: "Yahoo (delayed)", served: () => ({ provider: "NinjaTrader", candles: [bar(NOW)] }) });
  let gives = "Yahoo (delayed)";
  p.load = async () => {
    p.calls.loads.push(gives);
    p.stopLive();
    p.provider = gives;
    p.poll();
  };
  p.app.every = () => 5;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  p.poll();
  await wait(150);
  assert.deepEqual(p.calls.loads, ["Yahoo (delayed)"], "one try, and the next one is later");
  assert.equal(p.provider, "Yahoo (delayed)");
  // twenty seconds on
  gives = "NinjaTrader";
  p.turned.at -= 20000;
  await wait(100);
  p.stopLive();
  assert.deepEqual(p.calls.loads, ["Yahoo (delayed)", "NinjaTrader"], "then it's NinjaTrader's, for good");
  assert.equal(p.turned, null);
});
