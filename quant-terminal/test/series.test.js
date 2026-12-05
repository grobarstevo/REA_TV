import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseTf, resample, bucketStart, nativeBase, heikinAshi, renko, lineBreak, toCsv } from '../public/lib/series.js';

const bars = JSON.parse(readFileSync(new URL('./fixtures/btc-1d.json', import.meta.url), 'utf8'));

test('parses timeframes', () => {
  assert.equal(parseTf('15m').seconds, 900);
  assert.equal(parseTf('4h').seconds, 14400);
  assert.equal(parseTf('1D').seconds, 86400);
  assert.throws(() => parseTf('banana'));
});

test('weekly buckets start on Monday 00:00 UTC', () => {
  const t = Date.UTC(2026, 9, 15, 13) / 1000; // Thursday 15 Oct 2026
  assert.equal(new Date(bucketStart(t, '1W') * 1000).toISOString(), '2026-10-12T00:00:00.000Z');
  assert.equal(new Date(bucketStart(t, '1M') * 1000).toISOString(), '2026-10-01T00:00:00.000Z');
});

test('resampling keeps OHLC semantics and sums volume', () => {
  const w = resample(bars, '1W');
  const first = w[1];
  const members = bars.filter((b) => bucketStart(b.time, '1W') === first.time);
  assert.equal(first.open, members[0].open);
  assert.equal(first.close, members.at(-1).close);
  assert.equal(first.high, Math.max(...members.map((b) => b.high)));
  assert.ok(Math.abs(first.volume - members.reduce((a, b) => a + b.volume, 0)) < 1e-6);
});

test('picks the right native base timeframe', () => {
  const n = ['1m', '5m', '15m', '1h', '4h', '1D', '1W', '1M'];
  assert.equal(nativeBase('7m', n), '1m');
  assert.equal(nativeBase('2h', n), '1h');
  assert.equal(nativeBase('3D', n), '1D');
  assert.equal(nativeBase('1W', n), '1W');
  assert.equal(nativeBase('3M', n), '1M');
});

test('chart-type transforms produce strictly increasing times', () => {
  for (const out of [heikinAshi(bars), renko(bars), lineBreak(bars)]) {
    assert.ok(out.length > 10);
    for (let i = 1; i < out.length; i++) assert.ok(out[i].time > out[i - 1].time);
  }
});

test('CSV export has a header and one row per bar', () => {
  const csv = toCsv(bars.slice(0, 5), { rsi: [1, 2, 3, NaN, 5] });
  const lines = csv.split('\n');
  assert.equal(lines.length, 6);
  assert.ok(lines[0].endsWith('rsi'));
});

test('CSV export default layout is unchanged', () => {
  const b = [{ time: 1764000000, open: 1.5, high: 2, low: 1, close: 1.75, volume: 10 }];
  assert.equal(toCsv(b), 'time,iso,open,high,low,close,volume\n1764000000,2025-11-24T16:00:00.000Z,1.5,2,1,1.75,10');
});

test('CSV export takes a custom format', () => {
  const b = [{ time: 1764000000, open: 1.5, high: 2, low: 1, close: 1.756, volume: 10 }];
  const csv = toCsv(b, { rsi: [55.123] }, {
    time: 'custom', pattern: 'DD.MM.YYYY;HH:mm', delimiter: ';', decimals: 2, decimalComma: true,
    columns: ['close', 'rsi'],
  });
  assert.equal(csv, 'date;time;close;rsi\n24.11.2025;16:00;1,76;55,12');
  assert.equal(toCsv(b, {}, { time: 'unixms', header: false, delimiter: '\t', columns: ['open'] }), '1764000000000\t1.5');
});

import { rangeBars, kagi, pointFigure } from '../public/lib/series.js';

test('range bars each span the set range, except the last one still forming', () => {
  const r = rangeBars(bars, 2000);
  assert.ok(r.length > 50);
  for (const b of r.slice(0, -1)) assert.ok(Math.abs(b.high - b.low - 2000) < 1e-6, `${b.high - b.low}`);
  for (let i = 1; i < r.length; i++) assert.ok(r[i].time > r[i - 1].time);
});

test('kagi turns alternate and only reverse by the reversal amount', () => {
  const k = kagi(bars, 3000);
  assert.ok(k.length > 10);
  for (let i = 1; i < k.length; i++) assert.ok(k[i].time > k[i - 1].time);
  for (let i = 2; i < k.length - 1; i++) {
    const a = k[i - 1].close - k[i - 2].close, b = k[i].close - k[i - 1].close;
    assert.ok(a * b < 0, 'consecutive moves change direction');
    assert.ok(Math.abs(b) >= 3000 - 1e-6);
  }
});

test('point and figure columns alternate and reverse by at least three boxes', () => {
  const p = pointFigure(bars, 1000, 3);
  assert.ok(p.length > 10);
  for (let i = 1; i < p.length; i++) {
    assert.notEqual(p[i].dir, p[i - 1].dir);
    assert.ok(p[i].time > p[i - 1].time);
  }
  for (const c of p.slice(1, -1)) assert.ok(c.boxes >= 3, `column of ${c.boxes} boxes`);
});

import { seasonals } from '../public/lib/seasonals.js';

test('seasonals: each year chains from the last close of the year before', () => {
  const s = seasonals(bars);
  assert.ok(s.years.length >= 3);
  const y = s.years.find((x) => x.complete);
  assert.ok(y, 'at least one complete year in the fixture');
  const rows = bars.filter((b) => new Date(b.time * 1000).getUTCFullYear() === y.year);
  const prevClose = bars.filter((b) => new Date(b.time * 1000).getUTCFullYear() === y.year - 1).at(-1).close;
  assert.ok(Math.abs(y.total - (rows.at(-1).close / prevClose - 1) * 100) < 1e-9);
  // compounding the twelve monthly moves gives the year's move
  const m = s.monthly.find((x) => x.year === y.year).months;
  const compounded = (m.reduce((acc, v) => acc * (1 + (v ?? 0) / 100), 1) - 1) * 100;
  assert.ok(Math.abs(compounded - y.total) < 1e-6);
  assert.equal(s.average.length, 366);
});

// ---------- every timeframe in the menu: NinjaTrader's seconds and minutes, day to year ----------
import { normTf } from '../public/lib/series.js';

test('years are 12-month bars that start on 1 January', () => {
  assert.equal(parseTf('1Y').unit, 'M');
  assert.equal(parseTf('1Y').n, 12);
  assert.equal(parseTf('2Y').n, 24);
  assert.equal(bucketStart(Date.UTC(2025, 6, 9) / 1000, '1Y'), Date.UTC(2025, 0, 1) / 1000);
  const years = resample(bars, '1Y');
  assert.ok(years.length >= 2);
  for (const y of years) assert.equal(new Date(y.time * 1000).getUTCMonth(), 0);
  assert.throws(() => parseTf('0Y'));
});

test('every value in the timeframe menu works, picked or typed in words', () => {
  const values = [1, 2, 3, 4, 5, 10, 15, 30, 60];
  for (const u of ['s', 'm']) for (const n of values) assert.doesNotThrow(() => parseTf(normTf(`${n}${u}`)), `${n}${u}`);
  assert.equal(normTf('60s'), '1m');
  assert.equal(normTf('60m'), '1h');
  for (const tf of ['1D', '1W', '1M', '1Y']) assert.doesNotThrow(() => parseTf(tf));
  const typed = {
    '15 min': '15m', '15m': '15m', '5': '5m', '60': '1h', '240': '4h', '120m': '2h', '90m': '90m', '30 sec': '30s', '30s': '30s',
    '2 hours': '2h', '4H': '4h', day: '1D', '1d': '1D', '3d': '3D', week: '1W', '2w': '2W', month: '1M', '1M': '1M', '2 months': '2M',
    year: '1Y', '1y': '1Y', '1 year': '1Y',
  };
  for (const [t, want] of Object.entries(typed)) assert.equal(normTf(t), want, t);
  assert.equal(normTf('banana'), 'banana'); // left as typed, so the error names it
  assert.throws(() => parseTf(normTf('100 tick')));
});
