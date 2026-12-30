// Bars from the market's session open, as on TradingView: CME futures' 4-hour candles open at 6pm,
// 10pm, 2am, 6am, 10am and 2pm New York (the last one 3 hours, to the 5pm close), forex at 5pm New
// York, US stocks at 9:30 and crypto at midnight UTC. The countdown ends at the real close.
import { test } from "node:test";
import assert from "node:assert/strict";
import { resample, bucketStart } from "../public/lib/series.js";
import { BAR_ANCHORS, anchorOf, barEnd, sessionStart, offsetIn } from "../public/lib/sessions.js";

const ny = (t) => new Date(t * 1000).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit", hourCycle: "h23" });
const NY = (y, m, d, h, min = 0) => {
  const guess = Date.UTC(y, m - 1, d, h, min) / 1000;
  return guess - offsetIn("America/New_York", guess + 5 * 3600);
};
// Hourly bars across one CME session: Sunday 6pm New York to Monday 5pm.
const hourly = (from) => Array.from({ length: 23 }, (_, i) => ({ time: from + i * 3600, open: i, high: i + 1, low: i - 1, close: i + 0.5, volume: 1 }));

test("CME 4-hour candles: 6pm, 10pm, 2am, 6am, 10am, 2pm New York, winter and summer", () => {
  for (const [y, m, d] of [[2026, 11, 29], [2026, 6, 7]]) {
    const bars = hourly(NY(y, m, d, 18));
    const h4 = resample(bars, "4h", BAR_ANCHORS.cme);
    assert.deepEqual(h4.map((b) => ny(b.time)), ["Sun 18:00", "Sun 22:00", "Mon 02:00", "Mon 06:00", "Mon 10:00", "Mon 14:00"]);
    const last = h4.at(-1);
    assert.equal(last.open, 20); // 2pm, 3pm and 4pm New York: three hours
    assert.equal(last.close, 22.5);
    assert.equal(last.volume, 3);
    // plain UTC 4-hour buckets would start at 7pm New York in winter
    assert.notDeepEqual(resample(bars, "4h").map((b) => b.time), h4.map((b) => b.time));
  }
});

test("2-hour and 3-hour CME candles start at 6pm New York too", () => {
  const bars = hourly(NY(2026, 11, 29, 18));
  assert.deepEqual(resample(bars, "2h", BAR_ANCHORS.cme).slice(0, 3).map((b) => ny(b.time)), ["Sun 18:00", "Sun 20:00", "Sun 22:00"]);
  assert.deepEqual(resample(bars, "3h", BAR_ANCHORS.cme).slice(0, 3).map((b) => ny(b.time)), ["Sun 18:00", "Sun 21:00", "Mon 00:00"]);
  // minute charts are unchanged
  const t = NY(2026, 11, 30, 9, 47);
  assert.equal(bucketStart(t, "15m", BAR_ANCHORS.cme), bucketStart(t, "15m"));
});

test("90-minute CME candles: from 6pm New York, 15 full ones and a last half hour to the 5pm close", () => {
  for (const [y, m, d] of [[2026, 11, 29], [2026, 6, 7]]) {
    const from = NY(y, m, d, 18);
    const half = Array.from({ length: 46 }, (_, i) => ({ time: from + i * 1800, open: i, high: i + 1, low: i - 1, close: i + 0.5, volume: 1 }));
    const bars = resample(half, "90m", BAR_ANCHORS.cme);
    assert.equal(bars.length, 16);
    assert.deepEqual(bars.slice(0, 3).map((b) => ny(b.time)), ["Sun 18:00", "Sun 19:30", "Sun 21:00"]);
    assert.ok(bars.some((b) => ny(b.time) === "Mon 09:00"), "the New York open is in the 9:00 candle, as on TradingView");
    assert.deepEqual([ny(bars.at(-1).time), bars.at(-1).volume, bars.at(-1).close], ["Mon 16:30", 1, 45.5]);
    assert.equal(ny(barEnd(bars.at(-1).time, 5400, BAR_ANCHORS.cme)), "Mon 17:00", "its countdown ends at the close");
  }
});

test("forex from 5pm New York, US stocks from 9:30, crypto from midnight UTC", () => {
  const fx = Array.from({ length: 24 }, (_, i) => ({ time: NY(2026, 12, 1, 17) + i * 3600, open: 1, high: 1, low: 1, close: 1 }));
  assert.deepEqual(resample(fx, "4h", BAR_ANCHORS.fx).map((b) => ny(b.time)), ["Tue 17:00", "Tue 21:00", "Wed 01:00", "Wed 05:00", "Wed 09:00", "Wed 13:00"]);
  const stock = Array.from({ length: 7 }, (_, i) => ({ time: NY(2026, 12, 1, 9, 30) + i * 3600, open: 1, high: 1, low: 1, close: 1 }));
  assert.deepEqual(resample(stock, "4h", BAR_ANCHORS.us).map((b) => ny(b.time)), ["Tue 09:30", "Tue 13:30"]);
  const t = Date.UTC(2026, 11, 2, 7, 15) / 1000;
  assert.equal(bucketStart(t, "4h", anchorOf("BINANCE:BTCUSDT")), Date.UTC(2026, 11, 2, 4) / 1000);
});

test("each symbol gets its market's anchor", () => {
  assert.equal(anchorOf("CME:NQ1!"), BAR_ANCHORS.cme);
  assert.equal(anchorOf("CME:GC1!"), BAR_ANCHORS.cme);
  assert.equal(anchorOf("FX:XAUUSD"), BAR_ANCHORS.fx);
  assert.equal(anchorOf("US:TSLA"), BAR_ANCHORS.us);
  assert.equal(anchorOf("BINANCE:BTCUSD"), null);
  assert.equal(anchorOf(""), null);
});

test("a bar's countdown runs to the session close when that comes first", () => {
  const two = NY(2026, 12, 2, 14);
  assert.equal(ny(barEnd(two, 14400, BAR_ANCHORS.cme)), "Wed 17:00"); // not 6pm
  assert.equal(ny(barEnd(NY(2026, 12, 2, 10), 14400, BAR_ANCHORS.cme)), "Wed 14:00");
  assert.equal(ny(barEnd(NY(2026, 12, 2, 15, 30), 3600, BAR_ANCHORS.us)), "Wed 16:00");
  assert.equal(barEnd(two, 14400, null), two + 14400);
  assert.equal(barEnd(two, 86400, BAR_ANCHORS.cme), two + 86400); // daily bars aren't cut
  assert.equal(ny(sessionStart(NY(2026, 12, 2, 3), BAR_ANCHORS.cme)), "Tue 18:00");
});

test("another exchange's own clock, like 8am London, with British summer time", () => {
  const ftse = { zone: "Europe/London", start: 8 * 3600, close: 16.5 * 3600 };
  const london = (t) => new Date(t * 1000).toLocaleString("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" });
  for (const day of [Date.UTC(2026, 0, 14), Date.UTC(2026, 6, 14)]) {
    const open = day / 1000 + 8 * 3600 - offsetIn("Europe/London", day / 1000 + 12 * 3600);
    const bars = Array.from({ length: 9 }, (_, i) => ({ time: open + i * 3600, open: 1, high: 1, low: 1, close: 1 }));
    assert.deepEqual(resample(bars, "4h", ftse).map((b) => london(b.time)), ["08:00", "12:00", "16:00"]);
  }
});

// The time axis: each intraday bar at the zone's clock time on its own date. Using today's offset
// for every bar put bars from before the 1 November clock change an hour out.
import { wallTime } from "../public/lib/sessions.js";
const clock = (chartT) => new Date(chartT * 1000).toISOString().slice(11, 16); // the axis reads chart times as UTC

test("the time axis shows each bar's own hour, before and after a clock change", () => {
  const oct = Date.UTC(2026, 9, 15, 22) / 1000; // 6pm New York, summer time
  const dec = Date.UTC(2026, 11, 15, 23) / 1000; // 6pm New York, winter time
  assert.equal(clock(wallTime(oct, "America/New_York")), "18:00");
  assert.equal(clock(wallTime(dec, "America/New_York")), "18:00");
  assert.equal(clock(wallTime(oct, "America/Chicago")), "17:00");
  assert.equal(clock(wallTime(dec, "America/Chicago")), "17:00");
  assert.equal(clock(wallTime(Date.UTC(2026, 6, 1, 7) / 1000, "Europe/London")), "08:00");
  assert.equal(clock(wallTime(Date.UTC(2026, 11, 1, 8) / 1000, "Europe/London")), "08:00");
  assert.equal(wallTime(oct, "UTC"), oct);
  assert.equal(wallTime(oct, ""), oct - new Date(oct * 1000).getTimezoneOffset() * 60); // this computer's zone
});

test("24-hour markets: chart times always increase through both clock changes", () => {
  for (const [from, label] of [[Date.UTC(2026, 9, 31, 22), "fall back, 1 Nov"], [Date.UTC(2026, 2, 7, 22), "spring forward, 8 Mar"]]) {
    for (const zone of ["America/New_York", "America/Chicago", ""]) {
      let last = -Infinity;
      for (let t = from / 1000; t < from / 1000 + 20 * 3600; t += 60) {
        const c = wallTime(t, zone);
        assert.ok(c > last, `${label} ${zone || "local"}: ${new Date(t * 1000).toISOString()}`);
        last = c;
      }
    }
  }
  // away from the change, each side reads its own clock: midnight summer time, 3am winter time
  assert.equal(clock(wallTime(Date.UTC(2026, 10, 1, 4) / 1000, "America/New_York")), "00:00");
  assert.equal(clock(wallTime(Date.UTC(2026, 10, 1, 8) / 1000, "America/New_York")), "03:00");
});
