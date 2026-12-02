// CME futures contract sizes: what one point of price is worth for one contract, and the smallest
// price step (tick). Paper trading uses them, so 1 NQ contract moving 10 points is $200.
// Source: CME Group contract specifications.
export const CONTRACTS = {
  NQ: { pointValue: 20, tick: 0.25 },
  MNQ: { pointValue: 2, tick: 0.25 },
  ES: { pointValue: 50, tick: 0.25 },
  MES: { pointValue: 5, tick: 0.25 },
  YM: { pointValue: 5, tick: 1 },
  MYM: { pointValue: 0.5, tick: 1 },
  RTY: { pointValue: 50, tick: 0.1 },
  M2K: { pointValue: 5, tick: 0.1 },
  CL: { pointValue: 1000, tick: 0.01 },
  MCL: { pointValue: 100, tick: 0.01 },
  NG: { pointValue: 10000, tick: 0.001 },
  GC: { pointValue: 100, tick: 0.1 },
  MGC: { pointValue: 10, tick: 0.1 },
  SI: { pointValue: 5000, tick: 0.005 },
  HG: { pointValue: 25000, tick: 0.0005 },
  ZN: { pointValue: 1000, tick: 1 / 64 },
  ZB: { pointValue: 1000, tick: 1 / 32 },
  "6E": { pointValue: 125000, tick: 0.00005 },
  "6B": { pointValue: 62500, tick: 0.0001 },
};

// The contract behind a symbol like CME:NQ1!, or null for anything that isn't a CME future.
export function contractOf(symbol) {
  const m = /^CME:([A-Z0-9]{2,3})1!$/.exec(String(symbol || ""));
  if (!m || !CONTRACTS[m[1]]) return null;
  return { root: m[1], ...CONTRACTS[m[1]] };
}

// A price moved to the nearest tick (kept free of floating-point dust).
export function toTick(price, tick) {
  if (!(tick > 0) || !Number.isFinite(price)) return price;
  return Number((Math.round(price / tick) * tick).toFixed(10));
}

// Profit or loss in dollars of a position of qty contracts (negative = short) from avg to px.
export const futuresPnl = (qty, avg, px, spec) => qty * (px - avg) * spec.pointValue;
