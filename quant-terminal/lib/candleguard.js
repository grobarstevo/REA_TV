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

// Where NinjaTrader's candles say something else than the ones built from seconds: { from, to }, the
// times of the first and the last of them, or null when they agree.
function differ(theirs, made, { step, now, usual }) {
  const at = new Map(theirs.map((b) => [b.time, b]));
  const by = step ? usual.far * 0.4 : usual.price * 0.0005;
  const newest = theirs.at(-1)?.time ?? -Infinity;
  const isWrong = (m) => {
    if (!traded(m)) return false;
    const b = at.get(m.time);
    // one the add-on may not have sent yet doesn't count; one trade in a quiet candle neither
    if (!b) return !(m.time > newest && now - m.time < 120);
    if (!traded(b)) return true;
    // (a daily close can be the settlement price; the newest candle still moves)
    const off = Math.max(Math.abs(b.high - m.high), Math.abs(b.low - m.low), step && b.time < newest ? Math.abs(b.close - m.close) : 0);
    return off > (b.time === newest && step ? usual.far * 0.8 : by);
  };
  const from = made[0]?.time ?? Infinity;
  const never = (b) => b.time > newestAt(now, step) || (b.time >= from && b.high - b.low > usual.price * 0.25);
  const wrong = [...made.filter(isWrong), ...theirs.filter(never)].map((b) => b.time);
  return wrong.length ? { from: Math.min(...wrong), to: Math.max(...wrong) } : null;
}

// Checks the answers of the add-on's /bars and rebuilds what's wrong. check(answer, params, ask):
//   answer   { instrument, bars, ... } for `params` ({ type, value, count, merge, root or instrument })
//   ask      (path, params) => the same NinjaTrader's answer
// gives the answer back with `guard` on it:
//   { ok: true }               nothing wrong
//   { fixed: n, from, why }    n candles from `from` on rebuilt
//   { bad: true, from, why }   wrong, and they couldn't be rebuilt: impossible ones left out
const FILE = "candle-faults";
export function candleGuard({ now = Date.now, waitMs = Number(process.env.QT_GUARD_WAIT_MS) || 10000, load = () => store.read(FILE, {}), save = (x) => store.write(FILE, x) } = {}) {
  const fine = new Map(); // what the second candles agreed with -> until when it isn't asked again
  const trades = new Map(); // market -> its last trade, kept for a second
  const state = new Map(); // market -> what's wrong with it now, for the status and the notes
  const loading = new Map(); // the second candles being loaded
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
  async function secondsFrom(key, target, base, from, t, merge, ask, most = Infinity) {
    const want = Math.min(Math.ceil((t - from) / base), most) + 3;
    // asked for in steps: a count that grew by one each time would load it all again each time
    const count = COUNTS.find((n) => n >= want) || Math.ceil(want / 1000) * 1000;
    if (count > 50000) return null;
    const id = `${key}|${base}|${count}`;
    let job = loading.get(id);
    if (!job) {
      job = { at: Date.now() };
      job.done = ask("/bars", { ...target, type: "second", value: String(base), count: String(count), ...(merge ? { merge } : {}) }).then(
        (j) => candlesOf(j.bars, base),
        () => null,
      );
      loading.set(id, job);
      job.done.finally(() => loading.delete(id));
    }
    let timer;
    const left = Math.max(300, waitMs - (Date.now() - job.at));
    const got = await Promise.race([job.done, new Promise((r) => (timer = setTimeout(r, left, null)))]);
    clearTimeout(timer);
    // with a candle in the future themselves, they prove nothing
    return got?.length && got.every((b) => b.time <= t + SLACK) ? got : null;
  }

  async function check(answer, params, ask, { quote = true } = {}) {
    const type = params.type;
    if (!["second", "minute", "day"].includes(type) || !Array.isArray(answer?.bars) || !answer.bars.length) return answer;
    const step = type === "second" ? Number(params.value) : type === "minute" ? Number(params.value) * 60 : 0;
    const target = params.instrument ? { instrument: params.instrument } : { root: params.root };
    const root = String(params.root || params.instrument || "").toUpperCase().split(" ")[0];
    const key = String(params.instrument || params.root || "").toUpperCase();
    const size = `${type}${step}`;
    const symbol = `CME:${root}1!`;
    const t = Math.floor(now() / 1000);
    const bars = candlesOf(answer.bars, step);
    if (!bars.length) return answer;
    const known = faultsOf(key).filter((f) => t - f[1] < KNOWN_REACH);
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
    if (type === "minute")
      for (const f of known) {
        const b = bars.find((x) => x.time + step > f[0] && x.time < f[1]);
        if (b) list.push({ from: b.time, why: "known", sure: true });
      }
    list = list.filter((s) => !(fine.get(memo(s)) > now())).sort((x, y) => x.from - y.from);
    const ok = () => {
      const s = state.get(key);
      if (s?.sizes.delete(size) && !s.sizes.size) state.delete(key);
      return { ...answer, guard: { ok: true } };
    };
    if (!step) return days();
    // nothing finer to look into a second chart with, so only what can't be is acted on
    if (type === "second") list = list.filter((s) => s.sure);
    if (!list.length) return ok();

    // empty candles right before it belong to it
    let from = list[0].from;
    for (let i = bars.findIndex((b) => b.time >= from) - 1; i >= 0 && !traded(bars[i]); i--) from = bars[i].time;
    const asked = Number(params.count) || 500;
    // where the stretch starts on the clock: with nothing right before it, as far back as was asked
    const back = bucketStart(t - asked * step, `${step}s`, CME);
    const since = Math.max(from > t || !bars.some((b) => b.time < from) ? Math.min(from, back) : from, t - KNOWN_REACH);
    const base = step % 300 === 0 ? 300 : 60;
    const seconds = type === "second" ? null : await secondsFrom(key, target, base, since, t, params.merge, ask, (asked + 1) * (step / base));
    const made = seconds ? build(seconds, step, bucketStart(since, `${step}s`, CME)) : [];
    if (made.length) {
      const wrong = differ(bars.filter((b) => b.time >= made[0].time), made, { step, now: t, usual });
      if (wrong == null) {
        // a real move, or a quiet market. Candles long closed aren't looked into again today.
        if (fine.size > 1000) fine.clear();
        for (const s of list) fine.set(memo(s), now() + (t - s.from > 3600 + step ? 12 * 3600e3 : s.why === "last" ? 5000 : 60000));
        return ok();
      }
      // before the first wrong one, NinjaTrader's own; from it on, the rebuilt ones, and its own
      // only where the seconds have nothing and it isn't in a wrong stretch or later than now
      const mine = new Set(made.map((b) => b.time));
      const out = [...bars.filter((b) => b.time < wrong.from || (!mine.has(b.time) && b.time <= t && possible(b) && ![...known, [wrong.from, wrong.to]].some((f) => b.time >= f[0] && b.time <= f[1]))), ...made.filter((b) => b.time >= wrong.from)].sort((x, y) => x.time - y.time);
      remember(key, wrong.from, wrong.to + step);
      return trouble({ fixed: out.filter((b) => !b.row).length, from: wrong.from, why: list[0].why }, out.slice(-asked));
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
      const id = (d) => `${key}|${d}`;
      const at = new Map(bars.map((b) => [b.time, b]));
      const open = dates.filter((d) => !(checked.get(id(d))?.until > now()));
      if (open.length) {
        if (checked.size > 500) checked.clear();
        const seconds = await secondsFrom(key, target, 300, sessionOfDate(open[0]), t, params.merge, ask);
        for (const m of seconds ? build(seconds, 0, open[0]) : []) {
          if (!open.includes(m.time)) continue;
          const b = at.get(m.time);
          // one that agrees keeps its own numbers (its close can be the settlement price)
          checked.set(id(m.time), { bar: b && differ([b], [m], { step, now: t, usual }) == null ? null : m, until: now() + (m.time < today ? 12 * 3600e3 : 0) });
        }
      }
      const out = bars.filter((b) => b.time <= newest);
      let fixed = 0;
      for (const d of dates) {
        const m = checked.get(id(d))?.bar;
        if (!m) continue;
        const i = out.findIndex((b) => b.time >= d);
        if (i < 0) out.push(m);
        else if (out[i].time === d) out[i] = m;
        else out.splice(i, 0, m);
        fixed++;
      }
      const sure = list.find((s) => s.sure && s.why !== "future" && !checked.get(id(s.from))?.bar);
      if (sure) return trouble({ bad: true, from: sessionOfDate(sure.from), why: sure.why }, out.filter(possible));
      return fixed || ahead ? trouble({ fixed: fixed || 1, from: sessionOfDate(dates[0] ?? today), why: list[0]?.why || "day" }, out) : ok();
    }

    function trouble(guard, rows) {
      const s = state.get(key) || { since: now(), sizes: new Set() };
      s.sizes.add(size);
      state.set(key, Object.assign(s, { at: now(), bad: Boolean(guard.bad), why: guard.why, from: guard.from }));
      return { ...answer, bars: rows.map((b) => rowOf(b, step)), guard };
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
    // the markets with something wrong in the past few minutes: [{ market, bad, why, from, since }]
    status: () => [...state].filter(([, s]) => now() - s.at < 180000).map(([market, s]) => ({ market, bad: s.bad, why: s.why, from: s.from, since: s.since })),
  };
}
