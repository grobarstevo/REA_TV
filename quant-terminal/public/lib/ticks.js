// The numbers down the price axis: round steps, and no decimals when the step is whole.
//
// Lightweight Charts picks the step between its labels from 1, 2, 2.5, 4 and 5 × 10^k, so NQ read
// 27,540 · 27,560 · 27,580. Here the step is 1 or 5 × 10^k: 27,550 · 27,600 · 27,650 at an everyday
// zoom, then 100s, 500s and 1,000s further out, 10s and 5s closer in. The library takes the finest of
// its steps that leaves the room its price scale's tickMarkDensity asks for, so RoundTicks asks for
// room that only our step fits. The library still draws the labels and the grid lines, so the grid
// follows the labels and the axis keeps its look.

export const MIN_GAP = 28; // least pixels between labels: the library's own (11px text × 2.5)
export const DEFAULT_DENSITY = 2.5; // the library's tickMarkDensity
const tidy = (x) => Number(x.toPrecision(12));

// The step: the smallest of 1 and 5 × 10^k that leaves minGap pixels between labels.
export function roundStep(range, height, minGap = MIN_GAP) {
  if (!(range > 0) || !(height > 0)) return null;
  const least = (range * minGap) / height;
  for (let k = Math.floor(Math.log10(least)); ; k++)
    for (const m of [1, 5]) {
      const s = tidy(m * 10 ** k);
      if (s >= least * (1 - 1e-9)) return s;
    }
}

// The library's step just below ours, which it would take if given any less room:
// 40 below 50, 50 below 100, 4 below 5, 0.5 below 1, 0.2 below 0.5.
export function stepBelow(step) {
  const five = Math.round(step / 10 ** Math.floor(Math.log10(step) + 1e-9)) === 5;
  return tidy(step * (five ? (step >= 5 ? 0.8 : 0.4) : 0.5));
}

// The tickMarkDensity that makes the library land on `step`. Its least room between labels is
// ceil(fontSize × density) pixels, and it takes the finest of its steps at least that many pixels'
// worth of price. `current` is kept while it still works, so scrolling doesn't keep changing it.
export function densityFor(step, range, height, fontSize, current) {
  const below = stepBelow(step);
  const perPx = range / height; // price per pixel
  const fits = (d) => {
    const least = Math.ceil(fontSize * d) * perPx;
    return least > below * 1.02 && least < step * 0.98;
  };
  if (current > 0 && fits(current)) return current;
  const room = Math.round((below + step) / 2 / perPx);
  const d = (room - 0.5) / fontSize; // ceil(fontSize × d) is room
  return room >= 1 && fits(d) ? d : null;
}

// How many decimals the labels need: none when they're all whole numbers, 1 for 84.1, 84.2, …
export function tickDecimals(prices) {
  for (let d = 0; d < 8; d++) {
    const f = 10 ** d;
    if (prices.every((p) => Math.abs(p * f - Math.round(p * f)) < 1e-7 * Math.max(1, Math.abs(p * f)))) return d;
  }
  return 8;
}

const formats = new Map();
// The labels, with thousands separators. Very large numbers (volume) go to `big`.
export function tickLabels(prices, big = String) {
  if (prices.some((p) => Math.abs(p) >= 1e6)) return prices.map(big);
  const d = tickDecimals(prices);
  let f = formats.get(d);
  if (!f) formats.set(d, (f = new Intl.NumberFormat(undefined, { minimumFractionDigits: d, maximumFractionDigits: d })));
  return prices.map((p) => f.format(p));
}

// Attached to a chart's main series: keeps its price scale on round steps. Only on a plain price
// scale; on log or percent scales (compare) the library's own steps stay.
export class RoundTicks {
  constructor(fontSize = 11) {
    this.fontSize = fontSize;
  }
  attached({ series }) {
    this.series = series;
  }
  detached() {
    this.series = null;
  }
  paneViews() {
    return [];
  }
  updateAllViews() {
    this.fit();
  }
  fit() {
    const s = this.series;
    if (!s) return;
    const scale = s.priceScale();
    const o = scale.options();
    const now = o.tickMarkDensity;
    let want = DEFAULT_DENSITY;
    if (o.mode === 0) {
      const h = s.getPane().getHeight();
      const top = s.coordinateToPrice(0);
      const bottom = s.coordinateToPrice(h - 1);
      if (h > 0 && top != null && bottom != null) {
        const range = Math.abs(top - bottom);
        const step = roundStep(range, h);
        // a chart too short for two labels keeps the library's
        if (step && step <= range / 2) want = densityFor(step, range, h, this.fontSize, now) ?? DEFAULT_DENSITY;
      }
    }
    if (want !== now) scale.applyOptions({ tickMarkDensity: want });
  }
}
