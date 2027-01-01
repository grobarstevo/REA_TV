// The candle guard: NinjaTrader's minute, hour and daily candles, checked before anyone sees them.
//
// On 31 December 2026 the minute candles the add-on got from NinjaTrader went wrong, whatever their
// size, new requests too: the last evening's stopped at 5:55 PM Chicago, then one stamped hours in the
// future took every trade since, and alerts went out on it. NinjaTrader's own charts were right, and
// so were the second candles the add-on got the same way. Loading the history again and restarting
// NinjaTrader didn't clear it, and the good candles end at midnight UTC, so a stored day looks bad.
//
// So each answer is looked at first, for things a real chart can't have: a candle that hasn't
// started yet, candles missing while the market traded, a run of candles nobody traded in, a wick
// far from everything around it, a newest candle that doesn't match the last trade. When something
// looks off, the same stretch is asked for as second candles, which decide:
//   they show something else  the stretch is rebuilt from them ("fixed")
//   they agree               a real spike or a quiet market: the candles stay as they are
//   they can't be had        what no market can do is left out, the chart says so, and alerts on this
//                            market wait ("bad")
//   they don't go back far   what they have is used, the chart says some are missing ("short"), and
//                            alerts wait until enough right candles follow the gap
//
// Not every wrong candle looks odd: that week NQ also had a single one 110 points too high at the end of
// a UTC day, and ES eight missing and three a little off. So the last three days of each market in use
// are also checked in the background, minute by minute, against the second candles: when it's first
// looked at, every four hours, and once a session with something wrong in it has closed. What was wrong
// is kept (data/candle-repairs.json), so those candles stay right for good, without asking again.
//
// It runs on the computer whose NinjaTrader is asked (lib/feeds.js), so the cloud copy and the
// laptop get the repaired candles too, and no more of them than before.
//
// `outside` is a third version, from another company: Yahoo's minute candles of the same contract (the
// last week, free). They come late, 10 minutes to over an hour, but on 31 December 2026 they were
// NinjaTrader's true ones to the tick, volume within a few contracts, also where the add-on's were
// wrong. So the background check holds all three against each other, minute by minute, and two agreeing
// settle it; minutes NinjaTrader lacks altogether come from there. What it settled is then held against
// every chart of that market, whatever its size.
import { bucketStart } from "../public/lib/series.js";
import { BAR_ANCHORS, barEnd, isMarketOpen, nyOffsetSeconds, sessionStart } from "../public/lib/sessions.js";
import * as store from "./store.js";

const CME = BAR_ANCHORS.cme;
const DAY = 86400;
const SLACK = 90; // seconds a clock may be off before a candle counts as in the future
const REACH = 3 * DAY; // how far back something odd is looked into: second history is slow to load
// ...and in the background with Yahoo's minutes, as far as those go: seven days of trading, so a weekend
// and a holiday longer. (Counted as seven days, 24 December's morning was past the edge on the evening of
// the 31st, while Yahoo still had it.)
const OUTSIDE_REACH = 12 * DAY;
const KNOWN_REACH = 14 * DAY; // ...and for a stretch already found wrong once
const AUDIT_EVERY = 4 * 3600; // how often a market in use is checked in the background...
const OUTSIDE_EVERY = 3600; // ...and with Yahoo's candles, which are an hour late at most as a rule
const ENOUGH = 100; // right candles after a gap before alerts count on them
const COUNTS = [10, 20, 40, 60, 120, 300]; // second candles asked for at a time, then by the thousand

// NinjaTrader's rows ([time, open, high, low, close, volume]) as candles on the chart's grid. A
// minute or second row's time is its close less its size; a daily row's is its trading date.
export const candlesOf = (rows, step) => {
  const out = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!Array.isArray(r) || r.length < 5) continue;
    const [t, open, high, low, close, v] = r.map(Number);
    if (![t, open, high, low, close].every(Number.isFinite)) continue;
    out.push({ time: step ? bucketStart(t + step - 1, `${step}s`, CME) : t, open, high, low, close, volume: Number.isFinite(v) ? v : 0, row: r });
  }
  return out;
};
// ...and back: the row the add-on would have sent for a candle.
export const rowOf = (b, step) => b.row || [step ? barEnd(b.time, step, CME) - step : b.time, b.open, b.high, b.low, b.close, b.volume];

// The trading date (UTC midnight) a moment belongs to: from 6pm New York it's the next day's.
export const tradingDate = (t) => Math.floor((t + nyOffsetSeconds(t) + 6 * 3600) / DAY) * DAY;
// When the session of a trading date opened: 6pm New York the evening before.
const sessionOfDate = (date) => sessionStart(date + 12 * 3600, CME);

const median = (list) => {
  const s = [...list].sort((a, b) => a - b);
  return s.length ? s[s.length >> 1] : 0;
};
const traded = (b) => b.volume > 0 || b.high !== b.low;

// Seconds of open market between two times (by the calendar); stops counting at `enough`.
export function openSeconds(symbol, from, to, enough) {
  const each = to - from > 6 * 3600 ? 900 : 60;
  let n = 0;
  for (let t = from + each / 2; t < to && n < enough; t += each) if (isMarketOpen(symbol, t * 1000)) n += each;
  return n;
}

// What's usual on this chart: a price, the size of a candle, and how far a wick must stand out.
export function usualOf(bars, step) {
  const tail = bars.slice(-300).filter(traded);
  const range = median(tail.map((b) => b.high - b.low).filter((x) => x > 0));
  const price = Math.abs(median(tail.map((b) => b.close))) || 1;
  return { range, price, far: Math.max(range * 10, price * (step ? 0.0025 : 0.03)) };
}
// The newest candle there can be. A holiday's trading can count for the day after (CME names Martin
// Luther King Day's hours by the Tuesday), so a daily candle may be a day ahead.
const newestAt = (now, step) => (step ? now + SLACK : tradingDate(now + SLACK) + DAY);

// Everything that looks off, oldest first: [{ from, why, sure }] (sure: no market can do that).
// `last`: the last trade { price, time } when it's known.
//   why: "future" | "missing" | "stopped" | "empty" | "price" | "last"
export function suspects(bars, { step, now, symbol, last = null, reach = () => now - REACH }) {
  const found = [];
  if (!bars.length) return found;
  const { price, far } = usualOf(bars, step);
  const newest = newestAt(now, step);
  let run = 0; // candles in a row nobody traded in
  // In a market with a candle each minute, a single missing one is odd too: in the last two hours, where
  // looking into it is quick. (Older ones are for the background check.)
  let busy = null;
  const isBusy = () => {
    if (busy != null) return busy;
    let holes = 0;
    for (let k = Math.max(1, bars.length - 300); k < bars.length && holes < 4; k++) if (bars[k].time > bars[k - 1].time + step && openSeconds(symbol, bars[k - 1].time + step, bars[k].time, step) >= step) holes++;
    return (busy = holes < 4);
  };
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i],
      prev = bars[i - 1],
      next = bars[i + 1];
    if (b.time > newest) {
      // the trades since the candle before it may all have gone into this one
      found.push({ from: prev && step ? prev.time + step : b.time, why: "future", sure: true });
      break;
    }
    const recent = b.time >= reach(b.time);
    if (step && recent) {
      run = traded(b) ? 0 : run + 1;
      if (run === 3) found.push({ from: bars[i - 2].time, why: "empty", sure: false });
      if (prev) {
        // quiet markets do skip a few candles: it takes three of them, and a quarter of an hour
        const gap = b.time - (prev.time + step),
          need = Math.max(2 * step, 900);
        const small = step >= 60 && gap >= step && b.time > now - 7200 && isBusy();
        if (small ? openSeconds(symbol, prev.time + step, b.time, step) >= step : gap >= Math.max(3 * step, 900) && openSeconds(symbol, prev.time + step, b.time, need) >= need) found.push({ from: prev.time + step, why: "missing", sure: false, to: b.time, busy: gap >= 900 && bars.length >= 50 && isBusy(), after: bars.length - i });
      }
    }
    // a wick (or a whole candle) far from the candles on both sides of it
    const sides = [prev, next].filter((x) => x && x.time <= newest);
    if (!sides.length) continue;
    const out = standsOut(b, sides);
    const sure = out > price * 0.25;
    if (sure || (recent && out > far)) found.push({ from: b.time, why: "price", sure });
  }
  // the newest candle against the last trade
  const b = bars.at(-1);
  if (step && last && last.time <= now + SLACK && b.time <= newest) {
    const end = barEnd(b.time, step, CME);
    // a trade two minutes after a candle ended belongs in a candle that should be here (after the close too)
    if (last.time >= end + 120) {
      if (openSeconds(symbol, end, last.time, 120) >= 120) found.push({ from: b.time + step, why: "stopped", sure: false });
    } else if (last.time > now - 120 && last.time < end && Math.abs(b.close - last.price) > far) found.push({ from: b.time, why: "last", sure: true });
  }
  return found.sort((x, y) => x.from - y.from);
}

// Second candles merged into the chart's own, from `from` on. One the second candles don't reach
// back to the start of is left out.
export function build(seconds, step, from) {
  const out = [];
  const first = seconds[0]?.time ?? Infinity;
  for (const b of seconds) {
    const time = step ? bucketStart(b.time, `${step}s`, CME) : tradingDate(b.time);
    if (time < from || (step ? time : sessionOfDate(time)) < first) continue;
    const cur = out.at(-1);
    if (cur?.time === time) {
      cur.high = Math.max(cur.high, b.high);
      cur.low = Math.min(cur.low, b.low);
      cur.close = b.close;
      cur.volume += b.volume;
    } else out.push({ time, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume });
  }
  return out;
}

// The candles among `theirs` that hold more of the trades than the same candle made from seconds, by
// time. Second candles can lack trades too: on 30 December 2026 five MNQ ones had a sixth of theirs.
// Then NinjaTrader's own is the better one: it closes at the same price, and the high and low of the
// other lie inside its own. A wick far outside isn't that, and next to a hole it isn't either: that
// candle may have taken the trades of the missing ones.
function fuller(theirs, made, step, usual) {
  const out = new Map();
  if (!step) return out;
  const at = new Map(theirs.map((b) => [b.time, b]));
  const newest = theirs.at(-1)?.time;
  const beside = (t) => at.has(t) || sessionStart(t, CME) + 23 * 3600 <= t;
  const near = Math.min(usual.far, Math.max(usual.range * 3, usual.price * 0.001));
  const tick = usual.price * 0.0001;
  for (const m of made) {
    const b = at.get(m.time);
    if (!b || !(b.volume > m.volume * 1.1) || Math.abs(b.close - m.close) > tick * 2) continue;
    const [up, down] = [b.high - m.high, m.low - b.low];
    if (up < -tick || down < -tick || up > near || down > near) continue;
    const s = sessionStart(b.time, CME);
    if ((b.time === s || beside(b.time - step)) && (b.time === newest || beside(b.time + step))) out.set(b.time, b);
  }
  return out;
}

// Where NinjaTrader's candles say something else than the ones built from seconds: { from, to }, the
// times of the first and the last of them, or null when they agree.
// `strict`: minute against minute in the background check, and in a stretch known to be wrong: a few
// ticks are all that may differ.
// `settled`: made of what the versions settled on, and none of them moves any more: a tick or two.
function differ(theirs, made, { step, now, usual, strict = false, settled = false }) {
  const at = new Map(theirs.map((b) => [b.time, b]));
  const by = settled ? usual.price * 0.00002 : step ? (strict ? Math.min(usual.far * 0.4, usual.price * 0.0002) : usual.far * 0.4) : usual.price * 0.0005;
  const newest = settled ? Infinity : theirs.at(-1)?.time ?? -Infinity;
  const better = fuller(theirs, made, step, usual);
  const isWrong = (m) => {
    if (!traded(m) || better.has(m.time)) return false;
    const b = at.get(m.time);
    // one the add-on may not have sent yet doesn't count; one trade in a quiet candle neither
    if (!b) return !(m.time > newest && now - m.time < 120);
    if (!traded(b)) return true;
    // (a daily close can be the settlement price; the newest candle still moves)
    const off = Math.max(Math.abs(b.high - m.high), Math.abs(b.low - m.low), step && b.time < newest ? Math.abs(b.close - m.close) : 0);
    return off > (b.time === newest && step ? Math.min(usual.far * 0.8, strict ? usual.price * 0.001 : Infinity) : by);
  };
  const from = made[0]?.time ?? Infinity;
  const never = (b) => b.time > newestAt(now, step) || (b.time >= from && b.high - b.low > usual.price * 0.25);
  const wrong = [...made.filter(isWrong), ...theirs.filter(never)].map((b) => b.time).sort((x, y) => x - y);
  return wrong.length ? { from: wrong[0], to: wrong.at(-1), all: wrong } : null;
}

// Do two versions of a candle say the same, give or take `by`?
const alike = (a, b, by) => Math.abs(a.high - b.high) <= by && Math.abs(a.low - b.low) <= by && Math.abs(a.close - b.close) <= by;

// The outside candles that are of the same contract as `ours`, session by session: before a rollover
// NinjaTrader's history is the contract before it, which runs a steady distance away. A session that is
// off by this much here and that much there is NinjaTrader's fault, and one after a session that's the
// same can't be another contract either. One it has nothing of counts when those beside it are the same.
export function sameContract(ours, outside, usual) {
  const at = new Map(ours.map((b) => [b.time, b]));
  const sessions = new Map();
  for (const y of outside) {
    const k = sessionStart(y.time, CME);
    if (!sessions.has(k)) sessions.set(k, { rows: [], off: [] });
    const x = sessions.get(k);
    x.rows.push(y);
    const b = at.get(y.time);
    if (b && traded(b) && b.high - b.low < usual.price * 0.25) x.off.push(b.close - y.close);
  }
  const list = [...sessions.values()];
  let before = false; // one the same so far
  for (const x of list) {
    x.same = null;
    if (x.off.length < 10) continue;
    const away = median(x.off);
    const steady = median(x.off.map((d) => Math.abs(d - away))) <= usual.price * 0.0003;
    x.same = before || Math.abs(away) <= usual.price * 0.0002 || !steady;
    before ||= steady && Math.abs(away) <= usual.price * 0.0002;
  }
  // with nothing that is the same, nothing says it's this market at all
  if (!before) return [];
  const near = (i, by) => {
    for (let k = i + by; list[k]; k += by) if (list[k].same != null) return list[k].same;
    return null;
  };
  return list.flatMap((x, i) => ((x.same ?? (near(i, -1) !== false && near(i, 1) !== false)) ? x.rows : []));
}

// How far a candle's wick, or all of it, stands out from the candles on both sides of it.
function standsOut(b, sides) {
  const near = sides.filter(Boolean);
  if (!near.length) return 0;
  const top = Math.max(...near.map((x) => Math.max(x.open, x.close))),
    bottom = Math.min(...near.map((x) => Math.min(x.open, x.close)));
  return Math.max(b.high - Math.max(top, Math.min(b.open, b.close)), Math.min(bottom, Math.max(b.open, b.close)) - b.low);
}

// One minute after another, what the versions of it settle on: NinjaTrader's own candle, the one from its
// seconds, or the outside one. Two that agree have it; NinjaTrader's own stays when it's one of them.
// When no two do, it's the outside one, unless that one is the odd one out among its neighbours.
export function settleOn(minutes, seconds, outside, usual) {
  const [m, s, y] = [minutes, seconds, outside].map((l) => new Map(l.filter(traded).map((b) => [b.time, b])));
  const inside = (x, list, t) => {
    const by = [list.get(t - 60), list.get(t), list.get(t + 60)].filter(Boolean);
    const room = usual.price * 0.00002;
    return by.length > 1 && x.high <= Math.max(...by.map((k) => k.high)) + room && x.low >= Math.min(...by.map((k) => k.low)) - room;
  };
  const out = new Map();
  const beaten = []; // where NinjaTrader's own had only the outside one against it, and wasn't taken
  for (const t of [...new Set([...s.keys(), ...y.keys()])].sort((a, b) => a - b)) {
    const [a, b, c] = [m.get(t), s.get(t), y.get(t)];
    let is = c ? null : b;
    // Beside a hole in both of NinjaTrader's versions, the two aren't two witnesses: the candle was cut off
    // with it in both. The outside one is taken there, unless it's far from its own neighbours.
    const cut = c && [t - 60, t + 60].some((x) => y.has(x) && !m.has(x) && !s.has(x));
    if (cut && !(standsOut(c, [y.get(t - 60), y.get(t + 60)]) > usual.range * 3)) is = a && alike(a, c, usual.price * 0.00002) ? a : c;
    // to the tick first, then a few ticks apart; one of the two may lack a trade
    for (const by of [0.00002, 0.0001, 0.0002]) {
      if (is) break;
      const near = (p, q) => p && q && alike(p, q, usual.price * by);
      is = near(a, c) || near(a, b) ? a : near(b, c) ? b : null;
    }
    // The last trades of a minute can count for the next one at Yahoo: both are true then, and each lies
    // inside the other with the minutes beside it.
    if (!is && a && !b && inside(a, y, t) && inside(c, m, t)) is = a;
    if (!is) {
      const sides = [y.get(t - 60) || m.get(t - 60), y.get(t + 60) || m.get(t + 60)];
      const odd = standsOut(c, sides);
      is = (odd > usual.range * 3 && [b, a].find((x) => x && standsOut(x, sides) * 2 < odd)) || c;
      if (a && !b && is === c) beaten.push(t);
    }
    out.set(t, is);
  }
  // in the middle of those, one that's only nearly the same is wrong too
  for (let i = 0; i + 5 < beaten.length; i++)
    if (beaten[i + 5] - beaten[i] <= 1800) for (let t = beaten[i]; t < beaten[i + 5]; t += 60) if (!s.has(t) && y.has(t)) out.set(t, y.get(t));
  return [...out.values()];
}

// The minutes NinjaTrader has and the outside candles lack, three or more in a row: Yahoo has none from
// 10:59 to 11:08 PM Chicago on most nights for index futures. (A single one can be a trade that one of
// them counts for the minute beside it.) Rows, oldest first.
export function lackingOutside(minutes, outside) {
  const out = [];
  let run = [];
  let hole = 0; // which one: the outside candle after it
  let i = 0;
  const end = () => {
    if (run.length >= 3) out.push(...run);
    run = [];
  };
  for (const b of minutes) {
    while (i < outside.length && outside[i].time < b.time) i++;
    if (i >= outside.length) break;
    if (!i || outside[i].time === b.time || !traded(b)) continue;
    if (i !== hole) end();
    hole = i;
    run.push(b);
  }
  end();
  return out.map((b) => [b.time, b.open, b.high, b.low, b.close, b.volume]);
}
// A chart of the outside candles with those minutes put in. `fills`: rows of them. A hole is only filled
// when its prices lie with the candles around it: after a rollover they're another contract's.
export function fillHoles(candles, fills, step) {
  if (!candles.length || !fills?.length || !step || step % 60) return candles;
  const runs = [];
  for (const [time, open, high, low, close, volume] of fills) {
    const last = runs.at(-1)?.at(-1);
    const b = { time, open, high, low, close, volume };
    if (last && time - last.time <= 1800) runs.at(-1).push(b);
    else runs.push([b]);
  }
  const at = new Map(candles.map((b) => [b.time, b]));
  const [first, newest] = [candles[0].time, candles.at(-1).time];
  const beside = (b, price) => b && price >= b.low - price * 0.002 && price <= b.high + price * 0.002;
  let n = 0;
  for (const run of runs) {
    const [from, to] = [run[0].time, run.at(-1).time + 60];
    if (from < first || to > newest) continue;
    const i = candles.findIndex((b) => b.time >= from); // the first that starts in it or after it
    const before = candles[i - 1] || candles[0];
    const after = candles.slice(Math.max(0, i - 1)).find((b) => barEnd(b.time, step, CME) > to);
    if (!beside(before, run[0].open) || !beside(after, run.at(-1).close)) continue;
    const made = new Map();
    for (const b of run) {
      const time = bucketStart(b.time, `${step}s`, CME);
      const m = made.get(time);
      if (!m) made.set(time, { ...b, time });
      else Object.assign(m, { high: Math.max(m.high, b.high), low: Math.min(m.low, b.low), close: b.close, volume: m.volume + b.volume });
    }
    for (const [time, m] of made) {
      const was = at.get(time);
      // the part of the candle that isn't in the hole stays
      at.set(time, !was ? m : { ...was, open: from <= time ? m.open : was.open, high: Math.max(was.high, m.high), low: Math.min(was.low, m.low), close: to >= barEnd(time, step, CME) ? m.close : was.close, volume: was.volume + m.volume });
      n++;
    }
  }
  return n ? [...at.values()].sort((a, b) => a.time - b.time) : candles;
}

// Checks the answers of the add-on's /bars and rebuilds what's wrong. check(answer, params, ask):
//   answer   { instrument, bars, ... } for `params` ({ type, value, count, merge, root or instrument })
//   ask      (path, params) => the same NinjaTrader's answer
// gives the answer back with `guard` on it:
//   { ok: true }               nothing wrong
//   { fixed: n, from, why }    n candles from `from` on rebuilt
//   { bad: true, from, why }   wrong, and they couldn't be rebuilt: impossible ones left out
// `short: true` on a fixed or bad one: candles are missing, further back than the seconds go.
// `rev` on any of them: which stretches of this market were put right for good; an open chart loads its
// candles again when it changes. (`settle`: ms before a market is checked in the background; null: not)
const FILE = "candle-faults";
const KEPT = "candle-repairs";
const FILLS = "candle-fills";
const FILLS_REACH = 60 * DAY; // as far back as Yahoo's 5-minute candles go
// what a market settled on, a file for each: every minute of up to 12 days
const settledFile = (id) => `settled/${id.replace(/[^A-Za-z0-9]+/g, "_")}`;
// `outside(name)`: another source's minute candles of a contract by NinjaTrader's name for it, or null.
// `calm()`: resolves once no chart is waiting for its history.
export function candleGuard({ outside = null, calm = async () => {}, now = Date.now, waitMs = Number(process.env.QT_GUARD_WAIT_MS) || 10000, load = () => store.read(FILE, {}), save = (x) => store.write(FILE, x), loadKept = () => store.read(KEPT, {}), saveKept = (x) => store.write(KEPT, x), loadFills = () => store.read(FILLS, {}), saveFills = (x) => store.write(FILLS, x), loadSettled = (id) => store.read(settledFile(id), null), saveSettled = (id, x) => store.write(settledFile(id), x), settle = process.env.QT_GUARD_AUDIT === "off" ? null : Number(process.env.QT_GUARD_AUDIT) || 20000 } = {}) {
  const fine = new Map(); // what the second candles agreed with -> until when it isn't asked again
  const trades = new Map(); // market -> its last trade, kept for a second
  const state = new Map(); // market -> what's wrong with it now, for the status and the notes
  const loading = new Map(); // the second candles being loaded
  const asks = new Map(); // a feed of the add-on's -> the most candles asked of it
  const moves = new Map(); // a chart's newest candle as NinjaTrader sent it, and the last trade when it last changed
  const renewed = new Map(); // ...and when it was last loaded again: { n: tries, at }
  let renewing = Promise.resolve(); // one at a time
  const filled = new Map(); // a second feed -> the candles it lacks: time -> one made from finer ones, or null
  const checked = new Map(); // "NQ|date" -> { bar: its daily candle rebuilt, or null when it was right, until }
  let faults = null; // market -> [[from, to], ...] found wrong in the past two weeks

  const faultsOf = (key) => {
    if (!faults) {
      try {
        faults = load() || {};
      } catch {
        faults = {};
      }
    }
    return Array.isArray(faults[key]) ? faults[key] : [];
  };
  function remember(key, from, to) {
    const list = faultsOf(key).filter((f) => to - f[1] < KNOWN_REACH);
    const same = list.find((f) => from <= f[1] + 3600 && to >= f[0] - 3600);
    if (same) {
      const was = [...same];
      same[0] = Math.min(same[0], from);
      // written down every five minutes while it goes on, not at every look
      if (to > same[1] + 300 || same[0] < was[0]) same[1] = Math.max(same[1], to);
      else return;
    } else list.push([from, to]);
    faults[key] = list;
    try {
      save(faults);
    } catch {
      /* kept in memory */
    }
  }

  // ---------- stretches repaired for good ----------
  // "NQ|plain" -> [{ from, to (the wrong stretch), rows: its sessions' minute candles, upto: how far those go }]
  let repairs = null;
  const kept = new Map(); // the same, built at a chart's size
  const audits = new Map(); // market -> { at, ok }: when it was last checked in the background
  let auditing = Promise.resolve(); // one market at a time
  const repairsOf = (id) => {
    if (!repairs) {
      try {
        repairs = loadKept() || {};
      } catch {
        repairs = {};
      }
    }
    return Array.isArray(repairs[id]) ? repairs[id] : [];
  };
  // (one kept before 130 was made after its session closed)
  const closes = (t) => sessionStart(t, CME) + 23 * 3600;
  const uptoOf = (r) => r.upto ?? closes(r.to - 1);
  const isFinal = (r) => uptoOf(r) >= closes(r.to - 1);
  function builtAt(id, r, step) {
    const k = `${id}|${r.name || ""}|${r.from}|${r.to}|${uptoOf(r)}|${step}`;
    if (!kept.has(k)) {
      if (kept.size > 200) kept.clear();
      const rows = r.rows.map(([time, open, high, low, close, volume]) => ({ time, open, high, low, close, volume }));
      // while its session goes on, a candle that isn't finished in there isn't put on a chart
      const whole = (b) => isFinal(r) || (step ? barEnd(b.time, step, CME) <= uptoOf(r) : false);
      kept.set(k, build(rows, step, step ? bucketStart(r.from, `${step}s`, CME) : tradingDate(r.from)).filter((b) => (step ? b.time : sessionOfDate(b.time)) < r.to && whole(b)));
    }
    return kept.get(k);
  }
  // The candles with the kept stretches put in, or null when none of them is on this chart.
  // (`name`: the contract it shows; after a rollover the same hours have other prices)
  const isOf = (x, name) => !x.name || !name || x.name === name;
  function withKept(bars, id, step, usual, name) {
    let out = null;
    for (const r of repairsOf(id)) {
      if (!isOf(r, name)) continue;
      const made = builtAt(id, r, step);
      if (!made.length) continue;
      const [a, z] = [made[0].time, step && isFinal(r) ? r.to : made.at(-1).time + 1];
      const list = out || bars;
      // only a day's candle that's off is put right: its close can be the settlement price
      if (!step) {
        const at = new Map(made.map((m) => [m.time, m]));
        const wrong = list.filter((b) => at.has(b.time) && differ([b], [at.get(b.time)], { step, now: Infinity, usual }));
        if (wrong.length) out = list.map((b) => (wrong.includes(b) ? at.get(b.time) : b));
        continue;
      }
      if (list.at(-1).time < a || list[0].time >= z) continue;
      const first = list[0].time;
      out = [...list.filter((b) => b.time < a), ...made.filter((m) => m.time >= first), ...list.filter((b) => b.time >= z)];
    }
    return out;
  }
  // ---------- what the outside candles lack ----------
  let fills = null; // "NQ" -> rows, for the delayed charts of whoever this NinjaTrader belongs to
  const fillsOf = (root) => {
    if (!fills) {
      try {
        fills = loadFills() || {};
      } catch {
        fills = {};
      }
    }
    return Array.isArray(fills[root]) ? fills[root] : [];
  };
  function keepFills(root, rows, other, t) {
    const had = fillsOf(root);
    const [a, z] = [other[0].time, other.at(-1).time];
    const list = [...had.filter((r) => t - r[0] < FILLS_REACH && (r[0] <= a || r[0] >= z)), ...rows].sort((x, y) => x[0] - y[0]);
    if (JSON.stringify(list) === JSON.stringify(had)) return;
    fills[root] = list;
    try {
      saveFills(fills);
    } catch {
      /* kept in memory */
    }
  }
  const revOf = (id) => {
    const list = repairsOf(id);
    const others = [...(matched.get(id) || []), ...(came.has(id) ? [came.get(id)] : [])];
    if (!list.length && !others.length) return {};
    let n = 5381;
    for (const x of [...list.flatMap((r) => [r.from, r.to]), ...others]) n = ((n * 33) ^ x) >>> 0;
    return { rev: n.toString(36) };
  };

  // ---------- held against what was settled ----------
  const settled = new Map(); // "NQ|plain" -> { name: its contract, rows: minute candles, from, upto, at: Map(size -> candles) }
  // Kept on disk too: after a restart a chart is right from its first look, and not only once the
  // background check is through, which takes minutes when NinjaTrader is slow.
  function settledOf(id, name) {
    if (!settled.has(id)) {
      let was = null;
      try {
        was = loadSettled(id);
      } catch {
        /* none */
      }
      const rows = Array.isArray(was?.rows) ? was.rows.map(([time, open, high, low, close, volume]) => ({ time, open, high, low, close, volume })) : [];
      settled.set(id, rows.length && now() / 1000 - was.upto < OUTSIDE_REACH ? { name: was.name, from: was.from, upto: was.upto, rows, at: new Map() } : null);
    }
    const v = settled.get(id);
    return v && isOf(v, name) ? v : null;
  }
  function keepSettled(id, v, demo) {
    settled.set(id, { ...v, at: new Map() });
    if (demo) return; // made-up prices
    try {
      saveSettled(id, { ...v, rows: v.rows.map((b) => [b.time, b.open, b.high, b.low, b.close, b.volume]) });
    } catch {
      /* kept in memory */
    }
  }
  const uses = new Map(); // "NQ|plain" -> Map(size in minutes -> { count, at }): the charts looked at
  const matched = new Map(); // "NQ|plain" -> the times of candles found wrong that way, for `rev`
  const seen = new Map(); // "NQ|plain" -> when it was last asked for
  // The chart's candles held against what was settled: { sure: the times it says something about, wrong:
  // those that were something else, list: the candles with them put right }, or null without it.
  function againstSettled(bars, id, step, usual, name) {
    const v = settledOf(id, name);
    if (!v || !step || step % 60 || !bars.length) return null;
    if (!v.at.has(step)) {
      const list = build(v.rows, step, bucketStart(v.from, `${step}s`, CME)).filter((b) => b.time >= v.from && barEnd(b.time, step, CME) <= v.upto);
      const n = new Map();
      for (const r of v.rows) n.set(bucketStart(r.time, `${step}s`, CME), (n.get(bucketStart(r.time, `${step}s`, CME)) || 0) + 1);
      // `lacks`: what the minutes that aren't there might hold, going by the others
      v.at.set(step, list.map((b) => ({ ...b, lacks: (b.volume / n.get(b.time)) * ((barEnd(b.time, step, CME) - b.time) / 60 - n.get(b.time)) })));
    }
    // One that lacks a minute settles nothing about a candle that holds the trades of it. (A minute
    // nobody traded in is lacking too: then both hold the same.)
    const theirs = new Map(bars.map((b) => [b.time, b]));
    const made = v.at.get(step).filter((b) => b.time >= bars[0].time && b.time <= bars.at(-1).time && !(b.lacks > 0 && theirs.get(b.time)?.volume - b.volume > b.lacks * 0.2));
    if (!made.length) return null;
    const [a, z] = [made[0].time, made.at(-1).time];
    const wrong = differ(bars.filter((b) => b.time >= a && b.time <= z), made, { step, now: Infinity, usual, settled: true });
    const off = new Set(wrong?.all);
    const list = off.size ? [...bars.filter((b) => !off.has(b.time)), ...made.filter((b) => off.has(b.time))].sort((x, y) => x.time - y.time) : bars;
    return { list, wrong: [...off], sure: new Set(made.map((b) => b.time)) };
  }
  // The outside candles of a market, of the same contract and without their last two minutes, or [].
  // They're kept a few minutes where they come from; `patience` as for the second candles.
  async function outsideOf(name, ours, usual, patience = 5000, all = false) {
    if (!outside || !name) return [];
    let timer;
    const got = await Promise.race([Promise.resolve().then(() => outside(name)).catch(() => null), new Promise((r) => (timer = setTimeout(r, patience, null)))]);
    clearTimeout(timer);
    if (!got?.length) return [];
    // (its last two minutes may still change, but not once the session is over)
    const last = got.last || got.at(-1).time;
    const close = closes(last - 1);
    const end = all || (last >= close - 120 && now() / 1000 > close + 900) ? close : last - 120;
    return sameContract(ours, got.filter((b) => b.time + 60 <= end), usual);
  }

  // ---------- NinjaTrader without prices ----------
  // It's open, but its connection to the data is down: its candles end where that happened. From there
  // the outside ones carry the chart on, late as they are, until it has prices again. The answer says so
  // (`late`: when the newest price is from; `since`: NinjaTrader's last one). A chart in seconds can't be
  // carried on (the outside ones are minutes), nor any while they're further behind: those say how old
  // they are (`since` alone).
  const SILENT = 600; // Yahoo's are 10 minutes late at best, so before that they add nothing
  const beyonds = new Map(); // market -> { at, job: { heard, rows } }, asked again after 15 seconds
  async function carryOn(answer, params, ask) {
    const { type } = params;
    if (!outside || !["second", "minute", "day"].includes(type) || !answer?.bars?.length) return answer;
    const step = type === "day" ? 0 : Number(params.value) * (type === "minute" ? 60 : 1);
    const bars = candlesOf(answer.bars, step);
    const t = Math.floor(now() / 1000);
    const key = String(params.instrument || params.root || "").toUpperCase();
    const symbol = `CME:${key.split(" ")[0]}1!`;
    const target = params.instrument ? { instrument: params.instrument } : { root: params.root };
    const newest = bars.at(-1);
    let last = await lastTrade(key, target, ask);
    if (newest && type !== "second") last = await newestTrade(key, target, params.merge, last, Math.max(last?.time || 0, step ? newest.time : 0), t, symbol, ask);
    // (a day's candle has its date, not a time)
    const heard = Math.max(last?.time || 0, step ? newest?.time || 0 : 0);
    if (!newest || (step && newest.time > t) || t - heard <= SILENT || (heard && openSeconds(symbol, heard + 60, t, 120) < 120)) return answer;
    let b = beyonds.get(key);
    if (!b || now() - b.at > 15000) {
      beyonds.set(key, (b = { at: now(), job: beyond(target, params.merge, heard, answer.instrument, ask).catch(() => null) }));
      if (beyonds.size > 200) beyonds.delete(beyonds.keys().next().value);
    }
    const got = await b.job;
    // (with nothing newer outside either, it can just be a quiet market)
    if (!got || got.heard < heard || (!got.rows.length && !(got.busy && t - got.heard > SILENT))) return answer;
    const guard = { ok: true, ...answer.guard, since: got.heard };
    if (type === "second" || !got.rows.length) return { ...answer, guard };
    const out = [...bars];
    const dayOf = (x) => (step ? bucketStart(x, `${step}s`, CME) : tradingDate(x));
    const at = dayOf(got.heard);
    // the candle it stopped in: Yahoo's, unless NinjaTrader's holds more of its trades
    const joined = build(got.all, step, Math.min(at, newest.time));
    for (const c of joined) {
      if (c.time > out.at(-1).time) out.push(c);
      else if (c.time === out.at(-1).time && c.time >= at) {
        const mine = out.pop();
        const rest = got.rows.filter((x) => dayOf(x.time) === c.time);
        out.push(!rest.length ? mine : step && c.volume >= mine.volume ? c : { time: mine.time, open: mine.open, high: Math.max(mine.high, ...rest.map((x) => x.high)), low: Math.min(mine.low, ...rest.map((x) => x.low)), close: rest.at(-1).close, volume: Math.max(mine.volume, c.volume) });
      }
    }
    return { ...answer, bars: out.slice(-(Number(params.count) || 500)).map((x) => rowOf(x, step)), guard: { ...guard, late: Math.min(t, got.rows.at(-1).time + 59) } };
  }
  // What the outside candles have after NinjaTrader's last price: { heard, rows: those, all }.
  async function beyond(target, merge, heard, name, ask) {
    const answer = await ask("/bars", { ...target, type: "minute", value: "1", count: "1500", ...(merge ? { merge } : {}) });
    const t = now() / 1000;
    const own = candlesOf(answer.bars, 60).filter((b) => b.time <= t);
    if (!own.length) return null;
    const last = Math.max(heard, own.at(-1).time);
    const all = (await outsideOf(answer.instrument || name, own, usualOf(own, 60), 5000, true)).filter(traded);
    const near = own.slice(-120);
    const busy = near.length === 120 && near.filter((b, i) => i && b.time - near[i - 1].time > 60 && b.time - near[i - 1].time < 3600).length < 4;
    return { heard: last, all, rows: all.filter((b) => b.time > last), busy };
  }

  // ---------- the background check ----------
  function auditSoon(id, key, target, merge, ask, t, known) {
    if (settle == null) return;
    const a = audits.get(id);
    if (a && (a.busy || t - a.at < (a.failed === 1 ? 180 : 600) || (a.ok && t - a.at < (a.ok === "outside" ? OUTSIDE_EVERY : AUDIT_EVERY) && !known.some((f) => t >= closes(f[1] - 1) + 300)))) return;
    audits.set(id, { busy: true, at: t, ok: false, failed: a?.failed || 0 });
    auditing = auditing
      .then(() => new Promise((r) => {
        const timer = setTimeout(r, settle);
        if (settle > 1000) timer.unref?.(); // (a waiting check doesn't keep the program from closing)
      }))
      .then(() => audit(id, key, target, merge, ask))
      .catch(() => false)
      .then((ok) => audits.set(id, { at: Math.floor(now() / 1000), ok, failed: ok ? 0 : (a?.failed || 0) + 1 }));
  }
  async function audit(id, key, target, merge, ask) {
    const t = Math.floor(now() / 1000);
    const symbol = `CME:${key.split(" ")[0]}1!`;
    const unkept = faultsOf(key).filter((f) => t - f[1] < KNOWN_REACH && !repairsOf(id).some((r) => isFinal(r) && r.from <= f[0] && r.to >= f[1]));
    // Three days, further back for a stretch known to be wrong, and one day when that's too much to load.
    // Against the outside candles as far as they go: the seconds, slow to load, still only that far.
    const far = Math.max(REACH, ...unkept.map((f) => t - f[0]));
    for (const reach of [...(outside && far < OUTSIDE_REACH ? [OUTSIDE_REACH] : []), far, DAY]) {
      const since = sessionStart(t - reach, CME);
      const fine = sessionStart(t - Math.min(reach, far), CME);
      // (in whole days: with a count that grew each time, all of it would be loaded again each time)
      const count = String(Math.min(50000, Math.ceil((t - since) / DAY) * 1440 + 10));
      await calm();
      const sent = await ask("/bars", { ...target, type: "minute", value: "1", count, ...(merge ? { merge } : {}) });
      const minutes = candlesOf(sent.bars, 60);
      if (!minutes.length) continue;
      const usual = usualOf(minutes, 60);
      // the last minutes still move, and one the add-on hasn't sent yet isn't missing
      const upto = Math.floor((t - 120) / 60) * 60;
      const theirs = minutes.filter((b) => b.time < upto);
      const other = await outsideOf(sent.instrument, minutes, usual, 20000);
      // NinjaTrader's minutes are the outside ones, all of them: nothing to look into
      const start = Math.max(since, Math.min(theirs[0]?.time ?? since, other[0]?.time ?? Infinity));
      const own = new Map(theirs.map((b) => [b.time, b]));
      const agreed =
        other.length > 60 && other[0].time <= Math.max(start, fine) + 3600 && !unkept.length && !minutes.some((b) => b.time > t + SLACK) &&
        other.every((y) => y.time < since || y.time >= upto || !traded(y) || (own.has(y.time) && alike(own.get(y.time), y, usual.price * 0.0001)));
      if (!agreed) await calm();
      const seconds = agreed ? [] : (await secondsFrom(key, target, 60, fine, t, merge, ask, { patience: 60000, symbol, last: await lastTrade(key, target, ask) })) || [];
      if (!agreed && !seconds.length && !other.length) continue;
      const from = other.length ? Math.max(since, Math.min(other[0].time, seconds[0]?.time ?? Infinity)) : Math.max(since, seconds[0].time);
      const reached = other.length ? from : Math.max(from, minutes[0].time);
      const made = settleOn(theirs, seconds.filter((b) => b.time >= reached && b.time < upto), other.filter((b) => b.time >= reached && b.time < upto), usual);
      const wrong = differ(minutes.filter((b) => b.time >= from), made, { step: 60, now: t, usual, strict: true, settled: other.length > 0 })?.all || [];
      const found = [];
      for (const m of wrong) {
        if (m >= upto) continue; // stamped later than now: the look at each chart takes that out
        const f = found.at(-1);
        if (f && m - f[1] < 4 * 3600) f[1] = m + 60;
        else found.push([m, m + 60]);
      }
      // what's kept is made of the best minutes there are: NinjaTrader's own where it holds more of the
      // trades, or where the seconds have nothing and it looks right; else from the seconds
      const best = bestOf(theirs.filter((b) => b.time >= from), made);
      const list = [...repairsOf(id)];
      const named = sent.instrument ? list.filter((r) => !r.name) : []; // (from before 140: this contract's)
      for (const r of named) r.name = sent.instrument;
      for (const f of found) {
        remember(key, f[0], f[1]);
        // with a hole in the second candles there, the stretch stays with the look at each chart
        if (!covers(best, f[0], f[1], id)) continue;
        const open = sessionStart(f[0], CME),
          end = closes(f[1] - 1);
        const old = list.filter((r) => r.to > f[0] && r.from < f[1] && isOf(r, sent.instrument));
        // one kept for good, and wrong only in NinjaTrader's own: nothing new
        if (old.some((r) => isFinal(r) && r.from <= f[0] && r.to >= f[1])) continue;
        const rec = { ...(sent.instrument ? { name: sent.instrument } : {}), from: Math.min(f[0], ...old.map((r) => r.from)), to: Math.max(f[1], ...old.map((r) => r.to)), upto: Math.min(runsTo(best, f[0], upto, id), end) };
        const have = best.filter((b) => b.time >= Math.min(open, sessionStart(rec.from, CME)) && b.time < rec.upto).map((b) => [b.time, b.open, b.high, b.low, b.close, b.volume]);
        // what an earlier one had from before these second candles
        rec.rows = [...old.flatMap((r) => r.rows).filter((r, i, all) => r[0] < have[0][0] && all.findIndex((x) => x[0] === r[0]) === i).sort((x, y) => x[0] - y[0]), ...have];
        for (const r of old) list.splice(list.indexOf(r), 1);
        list.push(rec);
      }
      if (named.length || list.length !== repairsOf(id).length || list.some((r, i) => r !== repairsOf(id)[i])) {
        repairs[id] = list.sort((x, y) => x.from - y.from).slice(-20);
        try {
          saveKept(repairs);
        } catch {
          /* kept in memory */
        }
      }
      // Settled as far as the outside candles go; without them, by NinjaTrader's own two versions.
      const sure = other.length ? Math.min(upto, other.at(-1).time + 60) : upto;
      keepSettled(id, { ...(sent.instrument ? { name: sent.instrument } : {}), rows: best.filter((b) => b.time < sure), from, upto: sure }, sent.demo);
      // (the front contract's only, by its root: that's what a delayed chart shows)
      if (other.length && target.root && (merge || "plain") === "plain") keepFills(key, lackingOutside(best.filter((b) => b.time < sure), other), other, t);
      await holdCharts(id, target, merge, ask, t);
      return other.length ? "outside" : true;
    }
    return false;
  }
  // The charts of that market looked at in the past ten minutes, held against it: an open one loads its
  // candles again when some were wrong (`rev`).
  async function holdCharts(id, target, merge, ask, t) {
    const off = new Set();
    for (const [value, u] of uses.get(id) || []) {
      if (t - u.at > 600) continue;
      await calm();
      const j = await ask("/bars", { ...target, type: "minute", value, count: String(u.count), ...(merge ? { merge } : {}) }).catch(() => null);
      const bars = candlesOf(j?.bars, value * 60);
      if (!bars.length) continue;
      const usual = usualOf(bars, value * 60);
      for (const x of againstSettled(withKept(bars, id, value * 60, usual, j.instrument) || bars, id, value * 60, usual, j.instrument)?.wrong || []) off.add(x);
    }
    matched.set(id, [...off].sort((x, y) => x - y));
  }
  function bestOf(minutes, made) {
    const usual = usualOf(minutes, 60);
    const better = fuller(minutes, made, 60, usual);
    const out = made.map((m) => better.get(m.time) || m);
    return [...out, ...fitting(minutes, out, usual)].sort((x, y) => x.time - y.time);
  }
  // Those of `own` that `made` has no candle for, and whose prices lie with the ones beside them.
  function fitting(own, made, usual, within = 3600) {
    const near = Math.max(usual.range * 3, usual.price * 0.001);
    const has = new Set(made.map((b) => b.time));
    let i = 0;
    return own.filter((b) => {
      if (has.has(b.time) || !traded(b)) return false;
      while (i < made.length && made[i].time < b.time) i++;
      const sides = [made[i - 1], made[i]].filter((x) => x && Math.abs(x.time - b.time) <= within);
      return sides.length > 0 && sides.every((x) => b.high - Math.max(x.open, x.close) <= near && Math.min(x.open, x.close) - b.low <= near);
    });
  }
  // How far minute candles go on from a time without a hole, `upto` at most: a source can end an hour
  // ago. A session's last minutes can go by without a trade: an hour after its close that's sure.
  function runsTo(list, from, upto, id) {
    const symbol = `CME:${id.split("|")[0].split(" ")[0]}1!`;
    let end = from;
    for (const b of list) {
      if (b.time + 60 <= end) continue;
      if (b.time - end >= 900 && openSeconds(symbol, end, b.time, 900) >= 900) return end;
      end = b.time + 60;
    }
    const close = closes(end - 1);
    return end < close && upto >= close + 3600 && close - end <= 300 ? close : Math.min(end, upto);
  }
  // Do these candles run through a stretch, with no hole in it while the market was open?
  function covers(list, from, to, id) {
    const symbol = `CME:${id.split("|")[0].split(" ")[0]}1!`;
    if (!list.length) return false;
    let end = from;
    for (const b of [...list.filter((x) => x.time + 60 > from && x.time < to), { time: to }]) {
      if (b.time - end >= 900 && openSeconds(symbol, end, b.time, 900) >= 900) return false;
      end = Math.max(end, b.time + 60);
    }
    return true;
  }

  // ---------- loading a feed again ----------
  // The add-on loads a feed once and adds each trade to it from there. What traded while the
  // connection was down never gets in, and a feed can stop altogether, while another size is fine: on
  // 31 December the minute seconds had a hole of 74 minutes and then stood still. Loading it again
  // put it right. Add-ons from 1.3.2 on do that when they're asked with fresh=1 (their answers say when
  // they were `loaded`); before, only a longer history than any asked for so far made them.
  const feedOf = (p) => `${p.instrument || p.root}|${p.type}|${p.value}|${p.merge || ""}`;
  const asking = (ask) => (path, p) => {
    if (path === "/bars") asks.set(feedOf(p), Math.max(asks.get(feedOf(p)) || 0, Number(p.count) || 500));
    return ask(path, p);
  };
  const WAITS = [0, 60, 300, 900, 3600, 4 * 3600]; // seconds between two tries
  const MOST = { second: 20000, minute: 50000 };
  // Loads it again unless that was tried a moment ago: the answer, or null.
  function renew(params, answer, ask) {
    const feed = feedOf(params);
    const r = renewed.get(feed) || { n: 0, at: 0 };
    const t = now() / 1000;
    if (r.n && t - r.at < WAITS[Math.min(r.n, WAITS.length - 1)]) return null;
    if (answer?.loaded && t - answer.loaded < 21) return null; // the add-on only just did
    renewed.set(feed, { n: r.n + 1, at: t });
    if (renewed.size > 500) renewed.delete(renewed.keys().next().value);
    const most = Math.max(asks.get(feed) || 0, Number(params.count) || 500);
    // each try a bigger step: what the add-on already had before this program started isn't known
    const count = answer?.loaded ? params.count : String(Math.min(MOST[params.type] || 50000, Math.ceil(most / 500) * 500 + 500 * 4 ** Math.min(r.n, 3)));
    const job = renewing.then(() => ask("/bars", { ...params, count, fresh: "1" }));
    renewing = job.catch(() => null);
    return job;
  }
  const healthy = (params) => renewed.delete(feedOf(params));
  // The feed's newest candle ended two minutes or more before the last trade (`by`: or sooner).
  const stopped = (bars, step, last, symbol, t, by = 120) => {
    if (!last || last.time > t + SLACK || !bars.length) return false;
    const end = barEnd(bars.at(-1).time, step, CME);
    return last.time >= end + by && openSeconds(symbol, end, Math.max(last.time, end + 60), 60) >= 60;
  };
  // The candles a second feed lacks between `from` and its end (or now, when it stopped).
  function lacking(list, base, from, end, symbol) {
    const out = [];
    const step = (a, b) => {
      for (let x = a; x < b && out.length < 5000; x += base) if (isMarketOpen(symbol, (x + base / 2) * 1000)) out.push(x);
    };
    let next = Math.max(from, list[0].time);
    for (const b of list) {
      if (b.time > next) step(next, b.time);
      next = Math.max(next, b.time + base);
    }
    if (end > next) step(next, end);
    return out;
  }
  // Second candles without the holes: loaded again first, then what's still missing from finer ones.
  // A quiet market has minutes without a trade: those the finer ones lack too, and aren't asked again.
  async function whole(list, params, answer, { from, t, last, symbol, key }, ask) {
    const base = Number(params.value);
    const still = stopped(list, base, last, symbol, t, 30);
    const end = still ? last.time + 1 : 0;
    const memo = filled.get(feedOf(params)) || filled.set(feedOf(params), new Map()).get(feedOf(params));
    let gone = lacking(list, base, from, end, symbol).filter((x) => !(memo.get(x) === null));
    if (!still && !gone.length) return healthy(params), list;
    // more than now and then a minute without a trade: this market is just quiet
    if (!still && gone.length > 60 && gone.length > list.length * 0.5) return list;
    if (gone.some((x) => !memo.has(x)) || still) {
      const again = await Promise.resolve(renew(params, answer, ask)).catch(() => null);
      const got = again ? candlesOf(again.bars, base) : [];
      if (got.length && got.every((b) => b.time <= t + SLACK) && got.at(-1).time >= list.at(-1).time && got.length >= list.length) {
        list = got.slice(-Math.max(list.length, Math.ceil((t - from) / base) + 3));
        gone = lacking(list, base, from, stopped(list, base, last, symbol, t, 30) ? end : 0, symbol).filter((x) => !(memo.get(x) === null));
      }
    }
    const open = gone.filter((x) => !memo.has(x));
    if (open.length) {
      const finer = base >= 300 ? 60 : 30;
      const count = Math.ceil((t - open[0]) / finer / 500 + 0.02) * 500;
      const more = count > MOST.second ? null : await ask("/bars", { ...params, value: String(finer), count: String(count) }).then((j) => candlesOf(j.bars, finer), () => null);
      if (more?.length && more.every((b) => b.time <= t + SLACK)) {
        const made = new Map(build(more, base, open[0]).map((b) => [b.time, b]));
        if (memo.size > 20000) memo.clear();
        // one that has just ended may still come: it isn't remembered as empty
        for (const x of open) if (made.has(x) ? x + base <= t - 60 : x + base < t - 600 && more[0].time <= x) memo.set(x, made.get(x) || null);
        list = [...list, ...open.filter((x) => made.has(x)).map((x) => made.get(x))];
      }
    }
    const have = new Set(list.map((b) => b.time));
    for (const x of gone) if (memo.get(x) && !have.has(x)) list.push(memo.get(x));
    return list.sort((a, b) => a.time - b.time);
  }

  async function lastTrade(key, target, ask) {
    const hit = trades.get(key);
    if (hit && now() - hit.at < 1000) return hit.trade;
    const trade = await ask("/quote", target).then(
      (q) => {
        const t = Number(q.time),
          price = Number(q.last);
        return q.last != null && Number.isFinite(price) && t > 0 ? { price, time: t > 1e12 ? Math.floor(t / 1000) : t } : null;
      },
      () => null,
    );
    trades.set(key, { at: now(), trade });
    return trade;
  }

  // The last trade, or a newer one that NinjaTrader's second candles know of: on 31 December MGC's minutes
  // stood still at 12:37 PM Chicago while its seconds went on to the close. Asked when the candles ended
  // at `end`, five minutes or more of open market ago, and the last trade isn't newer either.
  const probes = new Map(); // market -> { at, job }, kept for 15 seconds
  async function newestTrade(key, target, merge, last, end, t, symbol, ask) {
    if ((last && last.time >= end + 120) || openSeconds(symbol, end, t, 300) < 300) return last;
    let p = probes.get(key);
    if (!p || now() - p.at > 15000) {
      p = { at: now(), job: secondsFrom(key, target, 60, Math.max(end - 600, t - DAY), t, merge, ask, { symbol, patience: 4000 }).then((l) => (l || []).filter(traded).at(-1), () => null) };
      probes.set(key, p);
      if (probes.size > 200) probes.delete(probes.keys().next().value);
    }
    const b = await p.job;
    return b && b.time > (last?.time ?? 0) ? { price: b.close, time: Math.min(b.time + 59, t) } : last;
  }

  // The second candles as they came last. On 1 January 2027 MNQ's took more than ten seconds now and
  // then: its charts were put right without them, from Yahoo's alone, and a moment later with them, so
  // one chart had two sets of candles by turns.
  const lasts = new Map(); // "NQ|300|plain" -> { name: the contract, rows, at: when they came }
  const came = new Map(); // "NQ|plain" -> how often they came in after a chart had to do without them, for `rev`
  function keepSeconds(id, name, list, t) {
    if (!list.length || list.some((b) => b.time > t + SLACK)) return { rows: list, more: false };
    const was = lasts.get(id);
    const same = was && isOf(was, name) ? was.rows : [];
    const rows = [...same.filter((b) => b.time < list[0].time), ...list].slice(-20000);
    lasts.delete(id);
    lasts.set(id, { name, rows, at: t });
    if (lasts.size > 60) lasts.delete(lasts.keys().next().value);
    return { rows, more: !same.length || rows[0].time < same[0].time, upto: same.at(-1)?.time ?? 0 };
  }
  // The second candles from `from` to now, or null when they can't be had. When they aren't here soon
  // enough they keep loading, and it's the remembered ones: as good as new within a minute and while nobody
  // traded since, else good for what's past only (`how.late`). `need`: the last time a chart wants to know
  // something about; once they're in and say more than the remembered ones, its `rev` changes.
  async function secondsFrom(key, target, base, from, t, merge, ask, { most = Infinity, patience = waitMs, symbol, last = null, name = null, need = 0, how = {} } = {}) {
    const want = Math.min(Math.ceil((t - from) / base), most) + 3;
    // asked for in steps: a count that grew by one each time would load it all again each time
    const count = COUNTS.find((n) => n >= want) || Math.ceil(want / 1000) * 1000;
    if (count > 50000) return null;
    const id = `${key}|${base}|${count}`;
    const feed = `${key}|${base}|${merge || ""}`;
    let job = loading.get(id);
    if (!job) {
      job = { at: Date.now(), need: 0 };
      const params = { ...target, type: "second", value: String(base), count: String(count), ...(merge ? { merge } : {}) };
      job.done = ask("/bars", params)
        .then((j) => {
          const list = candlesOf(j.bars, base);
          // (with a candle in the future themselves, they prove nothing: that's for a new load to clear)
          if (list.some((b) => b.time > t + SLACK)) return Promise.resolve(renew(params, j, ask)).then((again) => candlesOf(again?.bars, base));
          return Promise.resolve(list.length ? whole(list, params, j, { from, t, last, symbol, key }, ask) : list).then((all) => {
            const kept = keepSeconds(feed, j.instrument, all, t);
            if (job.need && kept.rows.length && (kept.more || job.need > kept.upto)) came.set(`${key}|${merge || ""}`, (came.get(`${key}|${merge || ""}`) || 0) + 1);
            return kept.rows;
          });
        })
        .catch(() => null);
      loading.set(id, job);
      job.done.finally(() => loading.delete(id));
    }
    let timer;
    const left = Math.max(300, patience - (Date.now() - job.at));
    const got = await Promise.race([job.done, new Promise((r) => (timer = setTimeout(r, left, null)))]);
    clearTimeout(timer);
    // with a candle in the future themselves, they prove nothing
    if (got?.length && got.every((b) => b.time <= t + SLACK)) return got;
    const was = lasts.get(feed);
    const here = was && isOf(was, name) && was.rows.at(-1).time >= from;
    if (here && (t - was.at <= 60 || (symbol && openSeconds(symbol, was.at, t, 60) < 60))) return was.rows;
    if (got === null) job.need = Math.max(job.need, need);
    if (!here) return null;
    how.late = true;
    how.at = was.at;
    return was.rows;
  }

  async function check(answer, params, ask, { quote = true } = {}) {
    const type = params.type;
    if (type) asks.set(feedOf(params), Math.max(asks.get(feedOf(params)) || 0, Number(params.count) || 500));
    ask = asking(ask);
    if (!["second", "minute", "day"].includes(type) || !Array.isArray(answer?.bars)) return answer;
    // Nothing at all: NinjaTrader wasn't ready when this feed was loaded, and the add-on would go on
    // sending nothing. It's loaded again, once in a while.
    if (!answer.bars.length) {
      let timer;
      const again = await Promise.race([Promise.resolve(renew(params, answer, ask)).catch(() => null), new Promise((r) => (timer = setTimeout(r, waitMs, null)))]);
      clearTimeout(timer);
      if (!again?.bars?.length) return answer;
      answer = again;
    }
    const step = type === "second" ? Number(params.value) : type === "minute" ? Number(params.value) * 60 : 0;
    const target = params.instrument ? { instrument: params.instrument } : { root: params.root };
    const root = String(params.root || params.instrument || "").toUpperCase().split(" ")[0];
    const key = String(params.instrument || params.root || "").toUpperCase();
    const size = `${type}${step}`;
    const symbol = `CME:${root}1!`;
    const t = Math.floor(now() / 1000);
    let bars = candlesOf(answer.bars, step);
    if (!bars.length) return answer;
    const id = `${key}|${params.merge || ""}`;
    const sent = bars.at(-1); // NinjaTrader's own newest one
    const isKept = (f) => repairsOf(id).some((r) => isFinal(r) && r.from <= f[0] && r.to >= f[1]);
    const known = faultsOf(key).filter((f) => t - f[1] < KNOWN_REACH && !isKept(f));
    let held = null; // the candles that were settled in the background
    if (type !== "second") {
      const right = withKept(bars, id, step, usualOf(bars, step), answer.instrument);
      if (right) {
        bars = right.slice(-(Number(params.count) || 500));
        answer = { ...answer, bars: bars.map((b) => rowOf(b, step)) };
      }
      if (type === "minute") {
        if (!uses.has(id)) uses.set(id, new Map());
        const u = uses.get(id).get(params.value);
        uses.get(id).set(params.value, { count: Math.max(t - (u?.at || 0) < 600 ? u?.count || 0 : 0, Number(params.count) || 500), at: t });
        // NinjaTrader is back after a while: what it has now is held against the outside candles at once
        if (outside && t - (seen.get(id) ?? t) > 600 && !audits.get(id)?.busy) audits.delete(id);
        seen.set(id, t);
        held = againstSettled(bars, id, step, usualOf(bars, step), answer.instrument);
        if (held?.wrong.length) {
          bars = held.list.slice(-(Number(params.count) || 500));
          answer = { ...answer, bars: bars.map((b) => rowOf(b, step)) };
          renew(params, answer, ask)?.catch(() => null);
        }
        auditSoon(id, key, target, params.merge, ask, t, known);
      }
    }
    let last = step && quote ? await lastTrade(key, target, ask) : null;
    let stands = false;
    if (type === "minute" && quote) {
      last = await newestTrade(key, target, params.merge, last, barEnd(sent.time, step, CME), t, symbol, ask);
      // The newest candle hasn't changed since two minutes or more, while there were trades: that feed
      // stands still. (On a 4-hour chart nothing else would tell before the candle ends.)
      const was = moves.get(`${id}|${size}`);
      if (last && (!was || was.time !== sent.time || was.volume !== sent.volume || was.close !== sent.close)) {
        moves.set(`${id}|${size}`, { time: sent.time, volume: sent.volume, close: sent.close, trade: last.time });
        if (moves.size > 1000) moves.delete(moves.keys().next().value);
      } else stands = Boolean(last && was && last.time - was.trade >= 120);
    }
    const reach = (time) => (known.some((f) => time >= f[0] - DAY && time <= f[1] + DAY) ? t - KNOWN_REACH : t - REACH);
    const memo = (s) => `${key}|${size}|${s.why}|${s.from}`;
    const usual = usualOf(bars, step);
    const newest = newestAt(t, step);
    // left when nothing can rebuild them: what a market can do
    const possible = (b) => b.time <= newest && (!step || traded(b)) && b.high - b.low < usual.price * 0.25;
    let list = suspects(bars, { step, now: t, symbol, last, reach });
    if (stands && sent.time === bars.at(-1).time && !list.some((s) => s.why === "stopped")) list.push({ from: sent.time, why: "stopped", sure: false });
    // a stretch found wrong before is looked into however it looks, whether the second candles are
    // here yet or not: a few of its candles alone needn't look odd
    if (type === "minute" && known.length) {
      const right = new Set(repairsOf(id).filter((r) => isOf(r, answer.instrument)).flatMap((r) => builtAt(id, r, step).map((b) => b.time)));
      for (const f of known) {
        const b = bars.find((x) => x.time + step > f[0] && x.time < f[1] && !right.has(x.time) && !held?.sure.has(x.time));
        // (with enough candles after it, an alert doesn't wait for it)
        if (b) list.push({ from: b.time, why: "known", sure: bars.filter((x) => x.time >= f[1]).length < ENOUGH });
      }
    }
    list = list.filter((s) => !(fine.get(memo(s)) > now())).sort((x, y) => x.from - y.from);
    const ok = () => {
      const s = state.get(key);
      if (s?.sizes.delete(size) && !s.sizes.size) state.delete(key);
      return { ...answer, guard: { ok: true, ...revOf(id) } };
    };
    if (!step) return days();
    // a hole, or a feed that stopped: it's loaded again in the background, and the next look has it
    const again = () => {
      const job = renew(params, answer, ask);
      job?.catch(() => null);
    };
    // nothing finer to look into a second chart with, so only what can't be is acted on; one that
    // still stands while the market trades, after it was loaded again, makes alerts wait
    if (type === "second") {
      if (list.some((s) => s.why === "missing" || s.why === "stopped" || s.why === "future")) {
        const tried = renewed.get(feedOf(params))?.n;
        again();
        if (tried) for (const s of list) if (s.why === "stopped") s.sure = true;
      } else healthy(params);
      list = list.filter((s) => s.sure);
    }
    if (!list.length) {
      if (type === "minute" && !held?.wrong.length) healthy(params);
      return ok();
    }

    // empty candles right before it belong to it
    let from = list[0].from;
    for (let i = bars.findIndex((b) => b.time >= from) - 1; i >= 0 && !traded(bars[i]); i--) from = bars[i].time;
    // The candle right before a hole may have been cut off with it: it comes from the seconds too.
    const before = ["future", "missing", "stopped", "known"].includes(list[0].why) ? bars.filter((b) => b.time < from).at(-1)?.time : null;
    const cut = before != null && from - before <= step ? before : null;
    if (cut != null) from = cut;
    const asked = Number(params.count) || 500;
    // where the stretch starts on the clock: with nothing right before it, as far back as was asked
    const back = bucketStart(t - asked * step, `${step}s`, CME);
    const since = Math.max(from > t || !bars.some((b) => b.time < from) ? Math.min(from, back) : from, t - KNOWN_REACH);
    const base = step % 300 === 0 ? 300 : 60;
    const how = {};
    // (the newest ones are asked for again in a moment anyway)
    const need = Math.max(...list.map((s) => (t - s.from > 600 ? s.from : 1)));
    let seconds = type === "second" ? null : await secondsFrom(key, target, base, since, t, params.merge, ask, { most: (asked + 1) * (step / base), symbol, last, name: answer.instrument, need, how });
    // (remembered ones end a while ago: no part of the candle that was going on then)
    if (how.late) seconds = seconds.filter((b) => b.time < bucketStart(Math.min(how.at, seconds.at(-1).time + base), `${step}s`, CME));
    const sees = seconds?.length ? [seconds[0].time, seconds.at(-1).time + base] : [Infinity, 0];
    const lacks = new Map(); // a candle made of Yahoo's minutes -> what those that aren't there might hold
    if (type === "minute") seconds = await withOutside(seconds, base, since);
    let made = seconds ? build(seconds, step, bucketStart(since, `${step}s`, CME)) : [];
    // Where there are only Yahoo's minutes, one that isn't there proves nothing: Yahoo has none from 10:59
    // to 11:08 PM Chicago on most nights. NinjaTrader's own candle stays when its prices lie with the
    // ones beside it.
    const unseen = bars.filter((b) => b.time <= t && possible(b) && (b.time < sees[0] || barEnd(b.time, step, CME) > sees[1]));
    if (lacks.size) {
      const mine = new Map(unseen.filter((b) => lacks.has(b.time)).map((b) => [b.time, b.volume]));
      const rest = made.filter((m) => !(mine.get(m.time) - m.volume > lacks.get(m.time) * 0.2));
      const stay = new Set(fitting(unseen, rest, usual, Math.max(3600, 2 * step)).map((b) => b.time));
      made = made.filter((m) => !stay.has(m.time));
    }
    const stays = new Set(type === "minute" && made.length ? fitting(unseen, made, usual, Math.max(3600, 2 * step)).map((b) => b.time) : []);
    if (made.length) {
      let wrong = differ(bars.filter((b) => b.time >= made[0].time), made, { step, now: t, usual, strict: list.some((s) => s.why === "known") });
      // the one it stood still in lacks trades, however little that shows so far
      if (!wrong && stands && made.some((m) => m.time === sent.time && m.volume > sent.volume)) wrong = { from: sent.time, to: made.at(-1).time };
      const hole = wrong == null ? await openHole(bars) : null;
      if (hole) return trouble(hole, bars.filter(possible));
      if (wrong == null) {
        // a real move, or a quiet market. Candles long closed aren't looked into again today.
        if (fine.size > 1000) fine.clear();
        for (const s of list) if (!how.late || s.from <= made.at(-1).time) fine.set(memo(s), now() + (t - s.from > 3600 + step ? 12 * 3600e3 : s.why === "last" ? 5000 : 60000));
        const after = later();
        return after ? trouble({ bad: true, from: after.from, why: after.why }, bars.filter(possible)) : ok();
      }
      // before the first wrong one, NinjaTrader's own; from it on, the rebuilt ones, and its own
      // only where the seconds have nothing and it isn't in a wrong stretch or later than now
      const better = fuller(bars, made, step, usual);
      made = made.map((m) => better.get(m.time) || m);
      const mine = new Set(made.map((b) => b.time));
      const first = wrong.from;
      if (mine.has(cut)) wrong.from = Math.min(first, cut);
      const start = made[0].time;
      const within = (b, list) => list.some((f) => b.time >= f[0] && b.time <= f[1]);
      const out = [
        // (further back than the seconds go, what looked off can't be put right: it's left out)
        ...bars.filter((b) => (b.time < start ? b.time < from || (possible(b) && !within(b, known) && !list.some((s) => s.from === b.time)) : b.time < wrong.from)),
        ...bars.filter((b) => b.time >= start && b.time >= wrong.from && !mine.has(b.time) && b.time <= t && possible(b) && (stays.has(b.time) || !within(b, [...known, [wrong.from, wrong.to]]))),
        ...made.filter((b) => b.time >= wrong.from),
      ]
        .sort((x, y) => x.time - y.time)
        .slice(-asked);
      // a hole right before the first second candle, while the market was open
      const i = out.findIndex((b) => b.time >= start) - 1;
      const gap = i >= 0 ? out[i].time + step : null;
      const short = gap != null && start - gap >= Math.max(3 * step, 900) && openSeconds(symbol, gap, start, 900) >= 900;
      remember(key, short ? gap : first, wrong.to + step);
      const still = short ? null : await openHole(out);
      if (still) return trouble({ fixed: out.filter((b) => !b.row).length, ...still }, out);
      const enough = out.length - 1 - i >= ENOUGH;
      const after = later();
      if (after) return trouble({ bad: true, from: after.from, why: after.why }, out);
      return trouble({ fixed: out.filter((b) => !b.row).length, from: short ? gap : first, why: list[0].why, ...(short ? { short: true, ...(enough ? {} : { bad: true }) } : {}) }, out);
    }
    // Wrong up to now, or what can't be later than the remembered second candles go: nothing says yet
    // what has traded since.
    function later() {
      return how.late ? list.find((s) => s.why === "future" || s.why === "stopped" || s.why === "last" || (s.sure && s.from > made.at(-1).time)) : null;
    }
    // A quarter of an hour or more missing in a market with a candle each minute, that the outside
    // candles don't reach past yet: nobody can say what traded there, so alerts wait, and the feed is
    // loaded again. Once they do reach past it, it's filled, or nobody traded then. (For two hours at
    // most: Yahoo can be out of reach altogether.)
    async function openHole(rows) {
      if (type !== "minute" || !outside) return null;
      const open = list.filter((s) => s.why === "missing" && s.busy && s.after < ENOUGH && t - s.to < 7200);
      if (!open.length) return null;
      const got = await outsideOf(answer.instrument, bars.map((b) => ({ ...b, time: barEnd(b.time, step, CME) - 60, high: b.close, low: b.close })), usual);
      const reach = got.length ? got.at(-1).time + 60 : 0;
      for (const s of open) {
        const i = rows.findIndex((b) => b.time >= s.to);
        const from = i > 0 ? rows[i - 1].time + step : s.from;
        if (i > 0 && s.to - from >= Math.max(step, 900) && reach < s.to - step && openSeconds(symbol, from, s.to, 900) >= 900) return { bad: true, short: true, from, to: s.to, why: "missing" };
      }
      return null;
    }
    // What NinjaTrader has no second candles for, from the outside ones.
    async function withOutside(have, size, start) {
      if (have?.length && have[0].time <= start + size && !lacking(have, size, start, how.late ? t - 3600 : 0, symbol).length) return have;
      const got = await outsideOf(answer.instrument, bars.map((b) => ({ ...b, time: barEnd(b.time, step, CME) - 60, high: b.close, low: b.close })), usual);
      if (!got.length) return have;
      // (they end an hour ago: no part of the candle they end in)
      const end = bucketStart(got.at(-1).time + 60, `${step}s`, CME);
      const own = new Set((have || []).map((b) => b.time));
      const has = new Map(); // a chart's candle -> [minutes, what was traded in them]
      for (const b of got) {
        if (!traded(b) || b.time < start || own.has(bucketStart(b.time, `${size}s`, CME))) continue;
        const k = bucketStart(b.time, `${step}s`, CME);
        has.set(k, [(has.get(k)?.[0] || 0) + 1, (has.get(k)?.[1] || 0) + b.volume]);
      }
      for (const [k, [n, volume]] of has) {
        const gone = (barEnd(k, step, CME) - k) / 60 - n;
        if (gone > 0) lacks.set(k, (volume / n) * gone);
      }
      return [...(have || []), ...build(got.filter(traded), size, start).filter((b) => b.time + size <= end && !own.has(b.time))].sort((x, y) => x.time - y.time);
    }
    const sure = list.find((s) => s.sure);
    // odd, but a market can do that, and nothing says it didn't
    const hole = sure ? null : await openHole(bars);
    if (hole) return trouble(hole, bars.filter(possible));
    if (!sure) return ok();
    // Nothing to rebuild it from, for now. What no market can do is left out, and alerts wait.
    return trouble({ bad: true, from: sure.from, why: sure.why }, bars.filter(possible));

    // Daily candles: the days with wrong minute candles can hold the same junk, so those are held
    // against the second candles too, each closed day once.
    async function days() {
      const today = tradingDate(t);
      const odd = new Set(list.filter((s) => s.why !== "future").map((s) => s.from));
      for (const f of known) for (let d = tradingDate(f[0]); d <= tradingDate(f[1]); d += DAY) odd.add(d);
      const ahead = bars.some((b) => b.time > newest);
      if (ahead) odd.add(today);
      const dates = [...odd].filter((d) => d > t - KNOWN_REACH && d <= today).sort((x, y) => x - y);
      if (!dates.length && !ahead) return ok();
      const on = (d) => `${key}|${d}`;
      const at = new Map(bars.map((b) => [b.time, b]));
      const open = dates.filter((d) => !(checked.get(on(d))?.until > now()));
      if (open.length) {
        if (checked.size > 500) checked.clear();
        const how = {};
        const seconds = await secondsFrom(key, target, 300, sessionOfDate(open[0]), t, params.merge, ask, { symbol, name: answer.instrument, need: 1, how });
        for (const m of seconds ? build(seconds, 0, open[0]) : []) {
          if (!open.includes(m.time) || (how.late && how.at < closes(sessionOfDate(m.time)))) continue;
          const b = at.get(m.time);
          // one that agrees keeps its own numbers (its close can be the settlement price)
          checked.set(on(m.time), { bar: b && differ([b], [m], { step, now: t, usual }) == null ? null : m, until: now() + (m.time < today ? 12 * 3600e3 : 0) });
        }
      }
      const out = bars.filter((b) => b.time <= newest);
      let fixed = 0;
      for (const d of dates) {
        const m = checked.get(on(d))?.bar;
        if (!m) continue;
        const i = out.findIndex((b) => b.time >= d);
        if (i < 0) out.push(m);
        else if (out[i].time === d) out[i] = m;
        else out.splice(i, 0, m);
        fixed++;
      }
      const sure = list.find((s) => s.sure && s.why !== "future" && !checked.get(on(s.from))?.bar);
      if (sure) return trouble({ bad: true, from: sessionOfDate(sure.from), why: sure.why }, out.filter(possible));
      return fixed || ahead ? trouble({ fixed: fixed || 1, from: sessionOfDate(dates[0] ?? today), why: list[0]?.why || "day" }, out) : ok();
    }

    function trouble(guard, rows) {
      if (type === "minute") again();
      // rebuilt, and still behind the market: as good as standing still
      if (step && type === "minute" && !guard.bad && stopped(rows, step, last, symbol, t)) guard = { ...guard, bad: true, why: "stopped" };
      const s = state.get(key) || { since: now(), sizes: new Set() };
      s.sizes.add(size);
      state.set(key, Object.assign(s, { at: now(), bad: Boolean(guard.bad), why: guard.why, from: guard.from }));
      return { ...answer, bars: rows.map((b) => rowOf(b, step)), guard: { ...guard, ...revOf(id) } };
    }
  }

  return {
    // never stands in the way: a fault in here leaves NinjaTrader's answer as it came
    check: async (answer, params, ask, opts) => {
      try {
        const looked = await check(answer, params, ask, opts);
        return opts?.quote === false ? looked : await carryOn(looked, params, ask);
      } catch (e) {
        console.error(`Candle guard: ${e.stack || e.message}`);
        return answer;
      }
    },
    // done with the background checks asked for so far (for the tests)
    settled: () => auditing,
    // when each market was last checked in the background, and whether Yahoo's candles were there for it
    checks: () => [...audits].map(([market, a]) => ({ market, at: a.at, done: !a.busy && !!a.ok, yahoo: a.ok === "outside" })),
    // the minutes of a market (NQ) that NinjaTrader has and Yahoo lacks
    fills: fillsOf,
    // the markets with something wrong in the past few minutes: [{ market, bad, why, from, since }]
    status: () => [...state].filter(([, s]) => now() - s.at < 180000).map(([market, s]) => ({ market, bad: s.bad, why: s.why, from: s.from, since: s.since })),
  };
}
