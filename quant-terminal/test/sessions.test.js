// CME futures start their trading day at 6pm New York, like TradingView and NinjaTrader; everything
// else keeps the UTC day. VWAP, TWAP, pivots and previous-day levels follow the symbol's session.
import { test } from "node:test";
import assert from "node:assert/strict";
import { compute, periodKey, withSession } from "../public/lib/indicators.js";
import { nyOffsetSeconds, sessionOf } from "../public/lib/sessions.js";
import { conditionFn } from "../public/lib/backtest.js";

const utc = (s) => Date.parse(`${s}Z`) / 1000;
// 15-minute bars from 20:00 UTC one day to 04:00 UTC the next, volume 1, close rising by 1 each bar.
const bars = (from) =>
  Array.from({ length: 33 }, (_, i) => {
    const c = 100 + i;
    return { time: utc(from) + i * 900, open: c, high: c + 0.5, low: c - 0.5, close: c, volume: 1 };
  });
// The bars where VWAP started over: its value equals that bar's own typical price.
const resets = (b, symbol) => {
  const v = withSession(sessionOf(symbol), () => compute("vwap", b, { anchor: "day" }).value);
  return b.filter((x, i) => i > 0 && Math.abs(v[i] - x.close) < 1e-9).map((x) => new Date(x.time * 1000).toISOString().slice(11, 16));
};

test("New York's clock changes on the second Sunday of March and the first Sunday of November", () => {
  assert.equal(nyOffsetSeconds(utc("2026-03-08T06:59:00")), -5 * 3600);
  assert.equal(nyOffsetSeconds(utc("2026-03-08T07:00:00")), -4 * 3600);
  assert.equal(nyOffsetSeconds(utc("2026-11-01T05:59:00")), -4 * 3600);
  assert.equal(nyOffsetSeconds(utc("2026-11-01T06:00:00")), -5 * 3600);
  assert.equal(nyOffsetSeconds(utc("2027-03-14T07:00:00")), -4 * 3600);
});

test("only CME symbols (and spreads of them) use the CME session", () => {
  assert.equal(sessionOf("CME:NQ1!"), "cme");
  assert.equal(sessionOf("SPREAD:CME:NQ1! - CME:ES1!"), "cme");
  assert.equal(sessionOf("BINANCE:BTCUSDT"), null);
  assert.equal(sessionOf("US:AAPL"), null);
});

test("VWAP on a CME chart starts over at 6pm New York in winter and in summer", () => {
  assert.deepEqual(resets(bars("2026-12-01T20:00:00"), "CME:NQ1!"), ["23:00"], "6pm EST is 23:00 UTC");
  assert.deepEqual(resets(bars("2026-07-01T20:00:00"), "CME:NQ1!"), ["22:00"], "6pm EDT is 22:00 UTC");
});

test("VWAP on crypto still starts over at midnight UTC", () => {
  assert.deepEqual(resets(bars("2026-12-01T20:00:00"), "BINANCE:BTCUSDT"), ["00:00"]);
});

test("daily bars keep their own date on the CME session", () => {
  const d = utc("2026-12-02T00:00:00");
  assert.equal(periodKey(d, "day", "cme"), periodKey(d, "day", null));
  assert.equal(periodKey(utc("2026-06-15T00:00:00"), "day", "cme"), periodKey(utc("2026-06-15T00:00:00"), "day", null));
});

test("Sunday evening's CME session opens the new week", () => {
  const fri = utc("2026-12-04T20:00:00"), sunEve = utc("2026-12-06T23:00:00"), mon = utc("2026-12-07T15:00:00");
  assert.notEqual(periodKey(fri, "week", "cme"), periodKey(sunEve, "week", "cme"));
  assert.equal(periodKey(sunEve, "week", "cme"), periodKey(mon, "week", "cme"));
});

test("previous day high and low on a CME chart use the 6pm-to-5pm session", () => {
  const b = bars("2026-12-01T20:00:00");
  const r = withSession("cme", () => compute("pdhl", b, { period: "day" }));
  const first = b.findIndex((x) => x.time >= utc("2026-12-01T23:00:00"));
  // The session before 23:00 UTC ran 20:00-22:45 UTC: closes 100 to 111.
  assert.equal(r.high[first], 111.5);
  assert.equal(r.low[first], 99.5);
});

test("the session is only set inside withSession, and conditions read it when they're built", () => {
  const b = bars("2026-12-01T20:00:00");
  const spec = { v: { id: "vwap", params: { anchor: "day" } } };
  const rule = { left: "close", op: ">", right: "v" };
  const cme = withSession("cme", () => conditionFn(b, spec)(rule));
  const plain = conditionFn(b, spec)(rule);
  const at = b.findIndex((x) => x.time === utc("2026-12-01T23:00:00"));
  assert.equal(cme(at), false, "on the CME session VWAP just reset to this bar's own price");
  assert.equal(plain(at), true, "on the UTC day VWAP still averages in the earlier, lower bars");
});

test("the chart's time axis can show New York, Chicago, London or UTC time, daylight saving included", async () => {
  const { zoneOffsetSeconds } = await import("../public/lib/sessions.js");
  const winter = Date.parse("2026-12-02T15:00:00Z"), summer = Date.parse("2026-07-01T15:00:00Z");
  assert.equal(zoneOffsetSeconds("UTC", winter), 0);
  assert.equal(zoneOffsetSeconds("America/New_York", winter), -5 * 3600);
  assert.equal(zoneOffsetSeconds("America/New_York", summer), -4 * 3600);
  assert.equal(zoneOffsetSeconds("America/Chicago", winter), -6 * 3600);
  assert.equal(zoneOffsetSeconds("Europe/London", summer), 3600);
  assert.equal(zoneOffsetSeconds("", winter), -new Date(winter).getTimezoneOffset() * 60);
});

test("isMarketOpen correctly identifies open and closed market hours across CME, US stocks, forex, and crypto", async () => {
  const { isMarketOpen, marketStatus } = await import("../public/lib/sessions.js");

  // CME Futures: Sun 6pm - Fri 5pm ET, Mon-Thu break 5pm - 6pm ET
  assert.equal(isMarketOpen("CME:NQ1!", new Date("2026-12-12T18:00:00Z")), false, "CME closed on Saturday");
  assert.equal(isMarketOpen("CME:NQ1!", new Date("2026-12-06T22:30:00Z")), false, "CME closed on Sunday 5:30pm ET");
  assert.equal(isMarketOpen("CME:NQ1!", new Date("2026-12-06T23:30:00Z")), true, "CME open on Sunday 6:30pm ET");
  assert.equal(isMarketOpen("CME:NQ1!", new Date("2026-12-07T19:00:00Z")), true, "CME open on Monday 2pm ET");
  assert.equal(isMarketOpen("CME:NQ1!", new Date("2026-12-07T22:30:00Z")), false, "CME closed during Monday 5:30pm ET daily break");
  assert.equal(isMarketOpen("CME:NQ1!", new Date("2026-12-11T22:30:00Z")), false, "CME closed on Friday 5:30pm ET");

  // US Equities: 23/5 extended hours (Sun 9pm - Fri 8pm ET, Mon-Thu break 8-9pm ET)
  assert.equal(isMarketOpen("US:AAPL", new Date("2026-12-12T18:00:00Z")), false, "US stocks closed on Saturday");
  assert.equal(isMarketOpen("US:AAPL", new Date("2026-12-07T01:30:00Z")), false, "US stocks closed on Sunday 8:30pm ET");
  assert.equal(isMarketOpen("US:AAPL", new Date("2026-12-07T02:30:00Z")), true, "US stocks open on Sunday 9:30pm ET");
  assert.equal(isMarketOpen("US:AAPL", new Date("2026-12-07T19:00:00Z")), true, "US stocks open during regular hours");

  // Forex: Sun 5pm - Fri 5pm ET
  assert.equal(isMarketOpen("FX:EURUSD", new Date("2026-12-12T18:00:00Z")), false, "Forex closed on Saturday");
  assert.equal(isMarketOpen("FX:EURUSD", new Date("2026-12-06T22:30:00Z")), true, "Forex open Sunday 5:30pm ET");

  // Crypto: 24/7
  assert.equal(isMarketOpen("BINANCE:BTCUSDT", new Date("2026-12-12T18:00:00Z")), true, "Crypto open on Saturday");
  assert.equal(marketStatus("BINANCE:BTCUSDT").open, true);
});

test("isMarketOpen respects CME holiday closures and early halts", async () => {
  const { isMarketOpen } = await import("../public/lib/sessions.js");
  // Thanksgiving 2026: Nov 26. Early halt at 1pm ET. At 2pm ET (19:00 UTC), CME should be closed.
  assert.equal(isMarketOpen("CME:NQ1!", new Date("2026-11-26T19:00:00Z")), false, "Thanksgiving afternoon early halt");
  // Thanksgiving 2026 morning 11am ET (16:00 UTC), CME should be open.
  assert.equal(isMarketOpen("CME:NQ1!", new Date("2026-11-26T16:00:00Z")), true, "Thanksgiving morning open");
  // Christmas 2026: Dec 25. Closed all day.
  assert.equal(isMarketOpen("CME:NQ1!", new Date("2026-12-25T18:00:00Z")), false, "Christmas Day closed");
});

// 10 Dec 2026: the chart says "Market closed · opens …" while its market is shut, so a still chart
// over the break or the weekend doesn't look broken.
test("nextOpen: CME's daily break, the weekend, Christmas; null while open or for crypto", async () => {
  const { nextOpen, isMarketOpen } = await import("../public/lib/sessions.js");
  const ms = (s) => Date.parse(s);
  // Wednesday 9 Dec 2026, 5:20pm New York (22:20 UTC): the daily break, open again at 6pm (23:00 UTC)
  assert.equal(isMarketOpen("CME:NQ1!", ms("2026-12-09T22:20:00Z")), false);
  assert.equal(nextOpen("CME:NQ1!", ms("2026-12-09T22:20:00Z")), ms("2026-12-09T23:00:00Z"));
  // Saturday 12 Dec: Sunday 6pm New York (23:00 UTC on the 13th)
  assert.equal(nextOpen("CME:GC1!", ms("2026-12-12T15:00:00Z")), ms("2026-12-13T23:00:00Z"));
  // Christmas Day 2026 (a Friday): shut all day, and the weekend after, so Sunday the 27th at 6pm
  assert.equal(nextOpen("CME:ES1!", ms("2026-12-25T15:00:00Z")), ms("2026-12-27T23:00:00Z"));
  // trading: no note
  assert.equal(nextOpen("CME:NQ1!", ms("2026-12-09T15:00:00Z")), null);
  assert.equal(nextOpen("BINANCE:BTCUSDT", ms("2026-12-12T15:00:00Z")), null);
});

// 23 Dec 2026: the evening of 31 December counted as open (and Good Friday's morning), which could
// have set off the live data alarm. The hours are CME's own (cmegroup.com/trading-hours), New York time.
test("CME holidays: when each market is open, to the minute", async () => {
  const { isMarketOpen, nyOffsetSeconds, nextOpen } = await import("../public/lib/sessions.js");
  const ny = (s) => {
    const t = Date.parse(`${s}:00Z`) / 1000;
    return (t - nyOffsetSeconds(t)) * 1000;
  };
  const check = (sym, when, open) => assert.equal(isMarketOpen(sym, ny(when)), open, `${sym} ${when}`);
  const NQ = "CME:NQ1!", GC = "CME:GC1!";
  // [last minute open, first minute shut, still shut, open again]
  const days = {
    "Christmas 2026": [NQ, "2026-12-24T13:14", "2026-12-24T13:15", "2026-12-25T18:30", "2026-12-27T18:00"],
    "Christmas 2026, gold": [GC, "2026-12-24T13:44", "2026-12-24T13:45", "2026-12-24T19:00", "2026-12-27T18:00"],
    "New Year's 2027": [NQ, "2026-12-31T16:59", "2026-12-31T18:00", "2027-01-01T10:00", "2027-01-03T18:00"],
    "New Year's 2027, gold": [GC, "2026-12-31T16:59", "2026-12-31T20:00", "2027-01-01T18:30", "2027-01-03T18:00"],
    "Martin Luther King Day": [NQ, "2027-01-18T12:59", "2027-01-18T13:00", "2027-01-18T17:59", "2027-01-18T18:00"],
    "Martin Luther King Day, gold": [GC, "2027-01-18T14:29", "2027-01-18T14:30", "2027-01-18T17:59", "2027-01-18T18:00"],
    "Presidents' Day": [NQ, "2027-02-15T12:59", "2027-02-15T13:00", "2027-02-15T17:59", "2027-02-15T18:00"],
    "Good Friday": [NQ, "2027-03-25T16:59", "2027-03-25T18:00", "2027-03-26T09:00", "2027-03-28T18:00"],
    "Good Friday, gold": [GC, "2027-03-25T16:59", "2027-03-25T18:00", "2027-03-26T11:00", "2027-03-28T18:00"],
    "Memorial Day": [NQ, "2027-05-31T12:59", "2027-05-31T13:00", "2027-05-31T17:59", "2027-05-31T18:00"],
    "Juneteenth, kept on Friday": [NQ, "2027-06-18T12:59", "2027-06-18T13:00", "2027-06-18T18:30", "2027-06-20T18:00"],
    "Juneteenth, gold": [GC, "2027-06-18T12:59", "2027-06-18T13:00", "2027-06-18T18:30", "2027-06-20T18:00"],
    "Independence Day, kept on Monday": [NQ, "2027-07-05T12:59", "2027-07-05T13:00", "2027-07-05T17:59", "2027-07-05T18:00"],
    "Labor Day": [GC, "2027-09-06T14:29", "2027-09-06T14:30", "2027-09-06T17:59", "2027-09-06T18:00"],
    "Thanksgiving": [NQ, "2027-11-25T12:59", "2027-11-25T13:00", "2027-11-25T17:59", "2027-11-25T18:00"],
    "The day after Thanksgiving": [NQ, "2027-11-26T13:14", "2027-11-26T13:15", "2027-11-26T19:00", "2027-11-28T18:00"],
    "Christmas 2027, kept on Friday the 24th": [NQ, "2027-12-23T16:59", "2027-12-23T18:00", "2027-12-24T10:00", "2027-12-26T18:00"],
    "Christmas 2028, a Monday": [NQ, "2028-12-22T16:59", "2028-12-24T18:00", "2028-12-25T17:59", "2028-12-25T18:00"],
    "New Year's 2029, a Monday": [NQ, "2028-12-29T16:59", "2028-12-31T19:00", "2029-01-01T17:59", "2029-01-01T18:00"],
  };
  for (const [name, [sym, last, shut, still, again]] of Object.entries(days)) {
    check(sym, last, true);
    check(sym, shut, false);
    check(sym, still, false);
    check(sym, again, true);
    assert.equal(nextOpen(sym, ny(shut)), ny(again), `${name}: opens again`);
  }
  // New Year's Day 2028 is a Saturday: the Friday before is an ordinary day
  check(NQ, "2027-12-30T18:30", true);
  check(NQ, "2027-12-31T14:00", true);
  // ordinary days beside them
  for (const when of ["2026-12-23T18:30", "2026-12-30T18:30", "2027-01-19T14:00", "2027-07-02T14:00", "2027-06-17T18:30", "2027-07-04T18:30"]) check(NQ, when, true);
  check("CME:6E1!", "2027-01-18T15:00", true); // currencies run on
  check("CME:GCG2027", "2027-01-18T14:00", true); // a named contract too
  check("CME:NQH2027", "2027-01-18T14:00", false);
});
