import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chartLook, CANDLE_PRESETS, MY_LOOK, presetOf, textOn } from '../public/lib/look.js';

const theme = { up: '#089981', down: '#f23645', bg: '#131722' };

test('no settings follows the theme', () => {
  assert.deepEqual(chartLook(undefined, theme), {
    up: '#089981', down: '#f23645', wickUp: '#089981', wickDown: '#f23645', borderUp: '#089981', borderDown: '#f23645', bg: '#131722',
    vertGrid: true, horzGrid: true, borders: false, wicks: true, priceLine: true,
  });
});

test('custom colours, grid and toggles apply', () => {
  const l = chartLook({ up: '#2962ff', down: '#ff9800', bg: '#000000', grid: 'horz', borders: true, wicks: false, priceLine: false }, theme);
  assert.equal(l.up, '#2962ff');
  assert.equal(l.down, '#ff9800');
  assert.equal(l.bg, '#000000');
  assert.equal(l.vertGrid, false);
  assert.equal(l.horzGrid, true);
  assert.equal(l.borders, true);
  assert.equal(l.wicks, false);
  assert.equal(l.priceLine, false);
});

test('bad values fall back instead of breaking the chart', () => {
  const l = chartLook({ up: 'red;', bg: 'javascript:', grid: 'diagonal' }, theme);
  assert.equal(l.up, '#089981');
  assert.equal(l.bg, '#131722');
  assert.equal(l.vertGrid && l.horzGrid, true);
  assert.equal(chartLook({ grid: 'none' }, theme).vertGrid, false);
});

test('my candles are the default: light cyan and coral from my TradingView, wicks a shade apart', () => {
  assert.deepEqual({ ...MY_LOOK }, { up: '#80deea', down: '#f77c80', wickUp: '#4dd0e1', wickDown: '#faa1a4' });
  const l = chartLook(MY_LOOK, theme);
  assert.equal(l.up, '#80deea');
  assert.equal(l.wickDown, '#faa1a4');
  assert.equal(l.borderUp, '#80deea'); // borders follow the body unless set
  assert.equal(presetOf(MY_LOOK), 0);
});

test('wicks and borders follow the body colour unless they have their own', () => {
  const l = chartLook({ up: '#a5d6a7', down: '#ef9a9a', borderDown: '#000000' }, theme);
  assert.equal(l.wickUp, '#a5d6a7');
  assert.equal(l.wickDown, '#ef9a9a');
  assert.equal(l.borderDown, '#000000');
});

test('every preset is a full, valid set and is recognised again', () => {
  CANDLE_PRESETS.forEach((p, i) => {
    for (const k of ['up', 'down', 'wickUp', 'wickDown']) assert.match(p[k], /^#[0-9a-f]{6}$/i, `${p.name} ${k}`);
    assert.equal(presetOf({ ...p, up: p.up.toUpperCase() }), i);
  });
  assert.equal(presetOf({ up: '#123456', down: '#654321' }), -1);
});

test('the countdown text is dark on light candles and white on dark ones', () => {
  assert.equal(textOn('#80deea'), '#131722');
  assert.equal(textOn('#e0e0e0'), '#131722');
  assert.equal(textOn('#f77c80'), '#131722');
  assert.equal(textOn('#089981'), '#ffffff');
  assert.equal(textOn('#f23645'), '#ffffff');
  assert.equal(textOn('nope'), '#ffffff');
});
