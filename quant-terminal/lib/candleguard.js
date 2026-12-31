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
import { bucketStart } from "../public/lib/series.js";
import { BAR_ANCHORS, barEnd, isMarketOpen, nyOffsetSeconds, sessionStart } from "../public/lib/sessions.js";
import * as store from "./store.js";

const CME = BAR_ANCHORS.cme;
const DAY = 86400;
const SLACK = 90; // seconds a clock may be off before a candle counts as in the future
const REACH = 3 * DAY; // how far back something odd is looked into: second history is slow to load
const KNOWN_REACH = 14 * DAY; // ...and for a stretch already found wrong once
const AUDIT_EVERY = 4 * 3600; // how often a market in use is checked in the background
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
function openSeconds(symbol, from, to, enough) {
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
        if (gap >= Math.max(3 * step, 900) && openSeconds(symbol, prev.time + step, b.time, need) >= need) found.push({ from: prev.time + step, why: "missing", sure: false });
      }
    }
    // a wick (or a whole candle) far from the candles on both sides of it
    const sides = [prev, next].filter((x) => x && x.time <= newest);
    if (!sides.length) continue;
    const top = Math.max(...sides.map((x) => Math.max(x.open, x.close))),
      bottom = Math.min(...sides.map((x) => Math.min(x.open, x.close)));
    const out = Math.max(b.high - Math.max(top, Math.min(b.open, b.close)), Math.min(bottom, Math.max(b.open, b.close)) - b.low);
    const sure = out > price * 0.25;
    if (sure || (recent && out > far)) found.push({ from: b.time, why: "price", sure });
  }
  // the newest candle against the last trade
  const b = bars.at(-1);
  if (step && last && last.time > now - 120 && b.time <= newest) {
    const end = barEnd(b.time, step, CME);
    // a trade two minutes after a candle ended belongs in a candle that should be here
    if (last.time >= end + 120) {
      if (openSeconds(symbol, end, last.time, 120) >= 120) found.push({ from: b.time + step, why: "stopped", sure: false });
    } else if (last.time < end && Math.abs(b.close - last.price) > far) found.push({ from: b.time, why: "last", sure: true });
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
function differ(theirs, made, { step, now, usual, strict = false }) {
  const at = new Map(theirs.map((b) => [b.time, b]));
  const by = step ? (strict ? Math.min(usual.far * 0.4, usual.price * 0.0002) : usual.far * 0.4) : usual.price * 0.0005;
  const newest = theirs.at(-1)?.time ?? -Infinity;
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
export function candleGuard({ now = Date.now, waitMs = Number(process.env.QT_GUARD_WAIT_MS) || 10000, load = () => store.read(FILE, {}), save = (x) => store.write(FILE, x), loadKept = () => store.read(KEPT, {}), saveKept = (x) => store.write(KEPT, x), settle = process.env.QT_GUARD_AUDIT === "off" ? null : Number(process.env.QT_GUARD_AUDIT) || 20000 } = {}) {
  const fine = new Map(); // what the second candles agreed with -> until when it isn't asked again
  const trades = new Map(); // market -> its last trade, kept for a second
  const state = new Map(); // market -> what's wrong with it now, for the status and the notes
  const loading = new Map(); // the second candles being loaded
  const asks = new Map(); // a feed of the add-on's -> the most candles asked of it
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
    const k = `${id}|${r.from}|${r.to}|${uptoOf(r)}|${step}`;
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
  function withKept(bars, id, step, usual) {
    let out = null;
    for (const r of repairsOf(id)) {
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
  const revOf = (id) => {
    const list = repairsOf(id);
    if (!list.length) return {};
    let n = 5381;
    for (const r of list) for (const x of [r.from, r.to]) n = ((n * 33) ^ x) >>> 0;
    return { rev: n.toString(36) };
  };

  // ---------- the background check ----------
  function auditSoon(id, key, target, merge, ask, t, known) {
    if (settle == null) return;
    const a = audits.get(id);
    if (a && (a.busy || t - a.at < 600 || (a.ok && t - a.at < AUDIT_EVERY && !known.some((f) => t >= closes(f[1] - 1) + 300)))) return;
    audits.set(id, { busy: true, at: t, ok: false });
    auditing = auditing
      .then(() => new Promise((r) => {
        const timer = setTimeout(r, settle);
        if (settle > 1000) timer.unref?.(); // (a waiting check doesn't keep the program from closing)
      }))
      .then(() => audit(id, key, target, merge, ask))
      .catch(() => false)
      .then((ok) => audits.set(id, { at: Math.floor(now() / 1000), ok }));
  }
  async function audit(id, key, target, merge, ask) {
    const t = Math.floor(now() / 1000);
    const symbol = `CME:${key.split(" ")[0]}1!`;
    const unkept = faultsOf(key).filter((f) => t - f[1] < KNOWN_REACH && !repairsOf(id).some((r) => isFinal(r) && r.from <= f[0] && r.to >= f[1]));
    // three days, further back for a stretch known to be wrong, and one day when that's too much to load
    for (const reach of [Math.max(REACH, ...unkept.map((f) => t - f[0])), DAY]) {
      const since = sessionStart(t - reach, CME);
      const seconds = await secondsFrom(key, target, 60, since, t, merge, ask, { patience: 60000, symbol, last: await lastTrade(key, target, ask) });
      if (!seconds?.length) continue;
      const from = Math.max(since, seconds[0].time);
      const count = Math.min(50000, Math.ceil((t - from) / 60) + 10);
      const minutes = candlesOf((await ask("/bars", { ...target, type: "minute", value: "1", count: String(count), ...(merge ? { merge } : {}) })).bars, 60);
      if (!minutes.length) continue;
      // the last minutes still move, and one the add-on hasn't sent yet isn't missing
      const upto = Math.floor((t - 120) / 60) * 60;
      const made = seconds.filter((b) => b.time >= Math.max(from, minutes[0].time) && b.time < upto);
      const wrong = differ(minutes.filter((b) => b.time >= from), made, { step: 60, now: t, usual: usualOf(minutes, 60), strict: true });
      const found = [];
      for (const m of wrong?.all || []) {
        if (m >= upto) continue; // stamped later than now: the look at each chart takes that out
        const f = found.at(-1);
        if (f && m - f[1] < 4 * 3600) f[1] = m + 60;
        else found.push([m, m + 60]);
      }
      // what's kept is made of the best minutes there are: NinjaTrader's own where it holds more of the
      // trades, or where the seconds have nothing and it looks right; else from the seconds
      const best = found.length ? bestOf(minutes.filter((b) => b.time >= from && b.time < upto), made) : [];
      const list = [...repairsOf(id)];
      for (const f of found) {
        remember(key, f[0], f[1]);
        // with a hole in the second candles there, the stretch stays with the look at each chart
        if (!covers(best, f[0], f[1], id)) continue;
        const start = sessionStart(f[0], CME),
          end = closes(f[1] - 1);
        const old = list.filter((r) => r.to > f[0] && r.from < f[1]);
        // one kept for good, and wrong only in NinjaTrader's own: nothing new
        if (old.some((r) => isFinal(r) && r.from <= f[0] && r.to >= f[1])) continue;
        const rec = { from: Math.min(f[0], ...old.map((r) => r.from)), to: Math.max(f[1], ...old.map((r) => r.to)), upto: Math.min(upto, end) };
        const have = best.filter((b) => b.time >= Math.min(start, sessionStart(rec.from, CME)) && b.time < rec.upto).map((b) => [b.time, b.open, b.high, b.low, b.close, b.volume]);
        // what an earlier one had from before these second candles
        rec.rows = [...old.flatMap((r) => r.rows).filter((r, i, all) => r[0] < have[0][0] && all.findIndex((x) => x[0] === r[0]) === i).sort((x, y) => x[0] - y[0]), ...have];
        for (const r of old) list.splice(list.indexOf(r), 1);
        list.push(rec);
      }
      if (list.length !== repairsOf(id).length || list.some((r, i) => r !== repairsOf(id)[i])) {
        repairs[id] = list.sort((x, y) => x.from - y.from).slice(-20);
        try {
          saveKept(repairs);
        } catch {
          /* kept in memory */
        }
      }
      return true;
    }
    return false;
  }
  function bestOf(minutes, made) {
    const usual = usualOf(minutes, 60);
    const better = fuller(minutes, made, 60, usual);
    const out = new Map(made.map((m) => [m.time, better.get(m.time) || m]));
    const near = Math.max(usual.range * 3, usual.price * 0.001);
    const times = [...out.keys()];
    let i = 0;
    for (const b of minutes) {
      if (out.has(b.time) || !traded(b)) continue;
      while (i < times.length && times[i] < b.time) i++;
      const sides = [out.get(times[i - 1]), out.get(times[i])].filter((x) => x && Math.abs(x.time - b.time) <= 3600);
      if (sides.length && sides.every((x) => b.high - Math.max(x.open, x.close) <= near && Math.min(x.open, x.close) - b.low <= near)) out.set(b.time, b);
    }
    return [...out.values()].sort((x, y) => x.time - y.time);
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
    if (!last || last.time < t - 120 || !bars.length) return false;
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

  // The second candles from `from` to now, or null when they can't be had, or not soon enough: they
  // keep loading, and a later look finds them.
  async function secondsFrom(key, target, base, from, t, merge, ask, { most = Infinity, patience = waitMs, symbol, last = null } = {}) {
    const want = Math.min(Math.ceil((t - from) / base), most) + 3;
    // asked for in steps: a count that grew by one each time would load it all again each time
    const count = COUNTS.find((n) => n >= want) || Math.ceil(want / 1000) * 1000;
    if (count > 50000) return null;
    const id = `${key}|${base}|${count}`;
    let job = loading.get(id);
    if (!job) {
      job = { at: Date.now() };
      const params = { ...target, type: "second", value: String(base), count: String(count), ...(merge ? { merge } : {}) };
      job.done = ask("/bars", params)
        .then((j) => {
          const list = candlesOf(j.bars, base);
          // (with a candle in the future themselves, they prove nothing: that's for a new load to clear)
          if (list.some((b) => b.time > t + SLACK)) return Promise.resolve(renew(params, j, ask)).then((again) => candlesOf(again?.bars, base));
          return list.length ? whole(list, params, j, { from, t, last, symbol, key }, ask) : list;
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
    return got?.length && got.every((b) => b.time <= t + SLACK) ? got : null;
  }

  async function check(answer, params, ask, { quote = true } = {}) {
    const type = params.type;
    if (type) asks.set(feedOf(params), Math.max(asks.get(feedOf(params)) || 0, Number(params.count) || 500));
    ask = asking(ask);
    if (!["second", "minute", "day"].includes(type) || !Array.isArray(answer?.bars) || !answer.bars.length) return answer;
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
    const isKept = (f) => repairsOf(id).some((r) => isFinal(r) && r.from <= f[0] && r.to >= f[1]);
    const known = faultsOf(key).filter((f) => t - f[1] < KNOWN_REACH && !isKept(f));
    if (type !== "second") {
      const right = withKept(bars, id, step, usualOf(bars, step));
      if (right) {
        bars = right.slice(-(Number(params.count) || 500));
        answer = { ...answer, bars: bars.map((b) => rowOf(b, step)) };
      }
      if (type === "minute") auditSoon(id, key, target, params.merge, ask, t, known);
    }
    const last = step && quote ? await lastTrade(key, target, ask) : null;
    const reach = (time) => (known.some((f) => time >= f[0] - DAY && time <= f[1] + DAY) ? t - KNOWN_REACH : t - REACH);
    const memo = (s) => `${key}|${size}|${s.why}|${s.from}`;
    const usual = usualOf(bars, step);
    const newest = newestAt(t, step);
    // left when nothing can rebuild them: what a market can do
    const possible = (b) => b.time <= newest && (!step || traded(b)) && b.high - b.low < usual.price * 0.25;
    let list = suspects(bars, { step, now: t, symbol, last, reach });
    // a stretch found wrong before is looked into however it looks, whether the second candles are
    // here yet or not: a few of its candles alone needn't look odd
    if (type === "minute" && known.length) {
      const right = new Set(repairsOf(id).flatMap((r) => builtAt(id, r, step).map((b) => b.time)));
      for (const f of known) {
        const b = bars.find((x) => x.time + step > f[0] && x.time < f[1] && !right.has(x.time));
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
      if (type === "minute") healthy(params);
      return ok();
    }

    // empty candles right before it belong to it
    let from = list[0].from;
    for (let i = bars.findIndex((b) => b.time >= from) - 1; i >= 0 && !traded(bars[i]); i--) from = bars[i].time;
    // The candle right before a hole may have been cut off with it: it comes from the seconds too.
    const before = ["future", "missing", "stopped"].includes(list[0].why) ? bars.filter((b) => b.time < from).at(-1)?.time : null;
    const cut = before != null && from - before <= step ? before : null;
    if (cut != null) from = cut;
    const asked = Number(params.count) || 500;
    // where the stretch starts on the clock: with nothing right before it, as far back as was asked
    const back = bucketStart(t - asked * step, `${step}s`, CME);
    const since = Math.max(from > t || !bars.some((b) => b.time < from) ? Math.min(from, back) : from, t - KNOWN_REACH);
    const base = step % 300 === 0 ? 300 : 60;
    const seconds = type === "second" ? null : await secondsFrom(key, target, base, since, t, params.merge, ask, { most: (asked + 1) * (step / base), symbol, last });
    let made = seconds ? build(seconds, step, bucketStart(since, `${step}s`, CME)) : [];
    if (made.length) {
      const wrong = differ(bars.filter((b) => b.time >= made[0].time), made, { step, now: t, usual, strict: list.some((s) => s.why === "known") });
      if (wrong == null) {
        // a real move, or a quiet market. Candles long closed aren't looked into again today.
        if (fine.size > 1000) fine.clear();
        for (const s of list) fine.set(memo(s), now() + (t - s.from > 3600 + step ? 12 * 3600e3 : s.why === "last" ? 5000 : 60000));
        return ok();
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
        ...bars.filter((b) => b.time >= start && b.time >= wrong.from && !mine.has(b.time) && b.time <= t && possible(b) && !within(b, [...known, [wrong.from, wrong.to]])),
        ...made.filter((b) => b.time >= wrong.from),
      ]
        .sort((x, y) => x.time - y.time)
        .slice(-asked);
      // a hole right before the first second candle, while the market was open
      const i = out.findIndex((b) => b.time >= start) - 1;
      const hole = i >= 0 ? out[i].time + step : null;
      const short = hole != null && start - hole >= Math.max(3 * step, 900) && openSeconds(symbol, hole, start, 900) >= 900;
      remember(key, short ? hole : first, wrong.to + step);
      const enough = out.length - 1 - i >= ENOUGH;
      return trouble({ fixed: out.filter((b) => !b.row).length, from: short ? hole : first, why: list[0].why, ...(short ? { short: true, ...(enough ? {} : { bad: true }) } : {}) }, out);
    }
    const sure = list.find((s) => s.sure);
    // odd, but a market can do that, and nothing says it didn't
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
        const seconds = await secondsFrom(key, target, 300, sessionOfDate(open[0]), t, params.merge, ask, { symbol });
        for (const m of seconds ? build(seconds, 0, open[0]) : []) {
          if (!open.includes(m.time)) continue;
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
        return await check(answer, params, ask, opts);
      } catch (e) {
        console.error(`Candle guard: ${e.stack || e.message}`);
        return answer;
      }
    },
    // done with the background checks asked for so far (for the tests)
    settled: () => auditing,
    // the markets with something wrong in the past few minutes: [{ market, bad, why, from, since }]
    status: () => [...state].filter(([, s]) => now() - s.at < 180000).map(([market, s]) => ({ market, bad: s.bad, why: s.why, from: s.from, since: s.since })),
  };
}
