// The candle guard (lib/candleguard.js): wrong minute candles through NinjaTrader's add-on, as on 31
// December 2026, are caught and rebuilt from the second candles, on charts and in alerts; a real
// spike, a quiet market, breaks and holidays are left alone.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

process.env.QT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qt-guard-"));
const here = path.dirname(fileURLToPath(import.meta.url));
const { candleGuard, candlesOf, fillHoles, sameContract, suspects, tradingDate } = await import("../lib/candleguard.js");
const { nyOffsetSeconds, sessionStart, BAR_ANCHORS } = await import("../public/lib/sessions.js");

const ny = (s) => {
  const t = Date.parse(`${s.length > 16 ? s : `${s}:00`}Z`) / 1000;
  return t - nyOffsetSeconds(t);
};
const halves = new Map();
// A made-up market: a price for every ten seconds, and NinjaTrader's candles made from it. The add-on
// sends a candle's close less its size; CME's hours, with no candle where nothing traded.
function market({ price = (t) => 27700 + 40 * Math.sin(t / 5000) + 6 * Math.sin(t / 190) + ((t / 10) % 7), quiet = () => false, open = () => true } = {}) {
  // (sessions start on the half hour or hour, so each half hour is worked out once)
  const day = (t) => {
    const k = Math.floor(t / 1800);
    if (!halves.has(k)) {
      const s = sessionStart(t, BAR_ANCHORS.cme);
      halves.set(k, { s, date: tradingDate(t), week: new Date((s + nyOffsetSeconds(s)) * 1000).getUTCDay() <= 4 });
    }
    return halves.get(k);
  };
  const trades = (t) => {
    const { s, week } = day(t);
    return t < s + 23 * 3600 && week && open(t) && !quiet(t);
  };
  const rows = (type, value, count, now) => {
    const step = type === "day" ? 0 : value * (type === "minute" ? 60 : 1);
    const out = new Map();
    const span = step ? Math.min(count * step * 1.6 + 4 * 86400, 20 * 86400) : (count + 4) * 1.7 * 86400;
    for (let t = Math.ceil((now - span) / 10) * 10; t <= now; t += 10) {
      if (!trades(t)) continue;
      const { s, date } = day(t);
      const k = step ? Math.min(s + (Math.floor((t - s) / step) + 1) * step, s + 23 * 3600) - step : date;
      const p = price(t),
        b = out.get(k);
      if (!b) out.set(k, [k, p, p, p, p, 1]);
      else ((b[2] = Math.max(b[2], p)), (b[3] = Math.min(b[3], p)), (b[4] = p), b[5]++);
    }
    return [...out.values()].slice(-count);
  };
  return { rows, price, trades };
}
// NinjaTrader as the guard asks it. spoil(type, value, rows) puts the fault in.
function ninja(m, now, spoil = (type, value, rows) => rows, { seconds = true, last } = {}) {
  const asked = [];
  const ask = async (p, q) => {
    asked.push([p, q]);
    if (p === "/quote") {
      if (last !== undefined) return last ? { last: last.price, time: last.time } : { last: null, time: null };
      let t = Math.floor(now() / 1000 / 10) * 10;
      while (!m.trades(t)) t -= 10;
      return { last: m.price(t), time: t };
    }
    if (q.type === "second" && !seconds) throw new Error("no second candles");
    // (the last ones of the spoiled series, as NinjaTrader would)
    const more = q.type === "minute" ? Math.ceil(108000 / (Number(q.value) * 60)) : 0;
    return { instrument: "NQ MAR27", bars: spoil(q.type, Number(q.value), m.rows(q.type, Number(q.value), Number(q.count) + more, Math.floor(now() / 1000))).slice(-q.count) };
  };
  const bars = async (guard, type, value, count, root = "NQ") => {
    const params = { root, type, value: String(value), count: String(count), merge: "plain" };
    return guard.check(await ask("/bars", params), params, ask);
  };
  return { ask, bars, all: () => asked, asked: () => asked.filter(([p, q]) => p === "/bars" && q.type === "second") };
}
const mem = () => {
  let [kept, repairs, fills] = [{}, {}, {}];
  const settled = new Map();
  return { loadSettled: (id) => structuredClone(settled.get(id) ?? null), saveSettled: (id, x) => settled.set(id, structuredClone(x)), settledAs: settled, loadFills: () => structuredClone(fills), saveFills: (x) => (fills = structuredClone(x)), load: () => structuredClone(kept), save: (x) => (kept = structuredClone(x)), kept: () => kept, loadKept: () => structuredClone(repairs), saveKept: (x) => (repairs = structuredClone(x)), repairs: () => repairs };
};
// The fault as it was: candles stop at 5:55 PM Chicago, an empty one, then one hours ahead takes it all.
const STOP = ny("2026-12-30T19:00");
const newYearsEve = (junk = 28031) => (type, value, rows) => {
  if (type === "second") return rows;
  const lastP = rows.at(-1)[4];
  if (type === "day") return [...rows.slice(0, -1), [rows.at(-1)[0], rows.at(-1)[1], Math.max(rows.at(-1)[2], junk), Math.min(rows.at(-1)[3], junk), lastP, 9]];
  const step = value * 60;
  const good = rows.filter((r) => r[0] + step <= STOP);
  const s = sessionStart(STOP, BAR_ANCHORS.cme);
  const at = s + Math.floor((ny("2026-12-31T15:50") - s) / step) * step;
  const flat = good.at(-1)?.[4] ?? lastP;
  return [...good, [at - step, flat, flat, flat, flat, 0], [at, 27976.25, Math.max(junk, lastP), Math.min(junk, lastP), lastP, 88000]];
};
const at = (s) => {
  const c = { ms: ny(s) * 1000 };
  return Object.assign(() => c.ms, { set: (x) => (c.ms = ny(x) * 1000), add: (sec) => (c.ms += sec * 1000) });
};
const plain = (rows, step) => candlesOf(rows, step).map(({ row, ...b }) => b);

test("the candle of that morning, as it was read: stamped 2:50 PM, holding every trade since 6 PM", async () => {
  const now = at("2026-12-31T09:51:40");
  const m = market();
  const real = (type, value, rows) => {
    if (type !== "minute") return rows;
    const good = rows.filter((r) => r[0] + value * 60 <= STOP);
    const t = ny("2026-12-31T15:50");
    return [...good, [t - 300, 27976.25, 27976.25, 27976.25, 27976.25, 0], [t, 27976.25, 28031, 27558, 27613.25, 41552]];
  };
  const r = await ninja(m, now, real).bars(candleGuard({ now, ...mem() }), "minute", 5, 1500);
  assert.equal(r.guard.why, "future");
  assert.equal(r.guard.from, STOP);
  assert.deepEqual(plain(r.bars, 300).map((b) => b.time), plain(m.rows("minute", 5, 1500, now() / 1000), 300).map((b) => b.time));
  // that afternoon the stamp isn't ahead any more, and good candles follow it
  const later = (type, value, rows) => (type === "minute" ? [...real(type, value, rows), ...rows.filter((x) => x[0] > ny("2026-12-31T15:50"))] : rows);
  // (the same copy carries on through the minutes when the clock gets to the stamp, too)
  const mine = candleGuard({ now, ...mem() });
  for (const t of ["09:51:40", "15:44:50", "15:46", "15:49:30", "15:50:20", "15:52", "15:55:05", "15:59", "16:20"]) {
    now.set(`2026-12-31T${t}`);
    for (const count of [5, 8, 20, 300]) {
      const x = await ninja(m, now, later).bars(mine, "minute", 5, count);
      const want = plain(m.rows("minute", 5, count, now() / 1000), 300);
      assert.deepEqual(plain(x.bars, 300).slice(-count).map((b) => [b.time, b.high, b.low]), want.map((b) => [b.time, b.high, b.low]), `${count} candles at ${t}`);
    }
  }
  // once good candles are back, a short look has nothing wrong in it, and nothing is held up
  now.set("2026-12-31T16:50");
  assert.deepEqual((await ninja(m, now, later, { seconds: false }).bars(mine, "minute", 5, 5)).guard, { ok: true });
  assert.ok((await ninja(m, now, later).bars(mine, "minute", 5, 300)).guard.fixed);
});


test("31 December 2026: the minute charts of every size are rebuilt from the second candles", async () => {
  const now = at("2026-12-31T09:33");
  const m = market();
  const t = now() / 1000;
  for (const [type, value] of [["minute", 1], ["minute", 2], ["minute", 4], ["minute", 5], ["minute", 15], ["minute", 60], ["minute", 90], ["minute", 240]]) {
    const step = value * 60;
    for (const count of [5, 300, 1500]) {
      const nt = ninja(m, now, newYearsEve());
      const guard = candleGuard({ now, ...mem() });
      const r = await nt.bars(guard, type, value, count);
      const name = `${value}m, ${count} candles`;
      assert.ok(r.guard.fixed > 0, `${name}: rebuilt (${JSON.stringify(r.guard)})`);
      const want = plain(m.rows(type, value, count, t), step),
        got = plain(r.bars, step);
      assert.deepEqual(got.map((b) => b.time).slice(-Math.min(count, 60)), want.map((b) => b.time).slice(-Math.min(count, 60)), `${name}: every candle there, none ahead`);
      for (let i = 1; i <= Math.min(got.length, want.length, 400); i++) {
        const { volume: a, ...x } = got.at(-i),
          { volume: b, ...y } = want.at(-i);
        assert.deepEqual(x, y, `${name}: candle ${i} from the end`);
      }
      assert.ok(r.bars.length <= count);
    }
  }
});

test("the daily candle with the same junk in it is rebuilt too, once the minutes gave it away", async () => {
  const now = at("2026-12-31T09:33");
  const m = market();
  const nt = ninja(m, now, newYearsEve(-431.8));
  const guard = candleGuard({ now, ...mem() });
  await nt.bars(guard, "minute", 5, 300);
  const r = await nt.bars(guard, "day", 1, 200);
  assert.ok(r.guard.fixed, JSON.stringify(r.guard));
  assert.deepEqual(plain(r.bars, 0).slice(-3).map(({ volume, ...b }) => b), plain(m.rows("day", 1, 3, now() / 1000), 0).map(({ volume, ...b }) => b));
  assert.equal(guard.status()[0].market, "NQ");
  // a high only a little off (28031 while it traded near 27700) as well
  const near = ninja(m, now, newYearsEve(28031));
  const g2 = candleGuard({ now, ...mem() });
  await near.bars(g2, "minute", 5, 300);
  assert.ok((await near.bars(g2, "day", 1, 200)).bars.at(-1)[2] < 27800);
});

test("the days after, with the wrong candles now history, the stretch stays right", async () => {
  const now = at("2026-12-31T09:33");
  const m = market();
  const kept = mem();
  await ninja(m, now, newYearsEve()).bars(candleGuard({ now, ...kept }), "minute", 5, 300);
  assert.ok(kept.kept().NQ.length === 1, "written down, so a restart knows");
  // four days on, the wrong candles are history with good ones after them, and it's another start
  now.set("2027-01-05T11:00");
  const spoiled = (type, value, rows) => {
    if (type !== "minute") return rows;
    const step = value * 60,
      from = STOP,
      to = ny("2026-12-31T15:50");
    return [...rows.filter((r) => r[0] + step <= from), ...rows.filter((r) => r[0] >= to).map((r, i) => (i ? r : [r[0], 27976.25, 28031, r[3], r[4], 88000]))];
  };
  const r = await ninja(m, now, spoiled).bars(candleGuard({ now, ...kept }), "minute", 5, 1500);
  assert.ok(r.guard.fixed, JSON.stringify(r.guard));
  const want = plain(m.rows("minute", 5, 1500, now() / 1000), 300);
  assert.deepEqual(plain(r.bars, 300).map((b) => [b.time, b.high]), want.map((b) => [b.time, b.high]));
});

test("second candles that don't go back far enough: the newest are right, and it says some are missing", async () => {
  const now = at("2026-12-31T09:37:08");
  const m = market();
  const from = ny("2026-12-31T06:20");
  const spoil = (type, value, rows) => (type === "second" ? rows.filter((r) => r[0] >= from) : newYearsEve()(type, value, rows));
  const five = await ninja(m, now, spoil).bars(candleGuard({ now, ...mem() }), "minute", 5, 300);
  assert.equal(five.guard.short, true);
  assert.equal(five.guard.bad, true, "40 candles after the gap: alerts wait");
  assert.equal(five.guard.from, STOP);
  const want = plain(m.rows("minute", 5, 600, now() / 1000), 300).filter((b) => b.time < STOP || b.time >= from).slice(-300);
  assert.deepEqual(plain(five.bars, 300).map((b) => [b.time, b.high, b.low]), want.map((b) => [b.time, b.high, b.low]));
  const one = await ninja(m, now, spoil).bars(candleGuard({ now, ...mem() }), "minute", 1, 1500);
  assert.deepEqual([one.guard.short, one.guard.bad], [true, undefined], "198 candles after it: alerts carry on");
});

test("in the background: single wrong candles and missing ones are found too, on a market where nothing looks odd", async () => {
  // as found on ES and NQ on 31 December: a spike two evenings before, a slightly wrong candle, eight
  // missing and a wrong one after them; and NinjaTrader slow with its second candles
  const [spike, slight, gone] = [ny("2026-12-29T18:55"), ny("2026-12-30T05:30"), ny("2026-12-30T05:35")];
  const old = (type, value, rows) => {
    if (type !== "minute") return rows;
    const has = (r, t) => r[0] <= t && r[0] + value * 60 > t;
    return rows
      .filter((r) => !(r[0] >= gone && r[0] + value * 60 <= gone + 2400))
      .map((r) => (has(r, spike) ? [r[0], r[1], r[2] + 110, r[3], r[4], r[5]] : has(r, slight) || has(r, gone + 2400) ? [r[0], r[1], r[2], r[3] - 25, r[4], r[5]] : r));
  };
  for (const [what, spoil] of [["only those", old], ["and that morning's fault", (t, v, rows) => newYearsEve()(t, v, old(t, v, rows))]]) {
    const now = at("2026-12-31T10:20");
    const m = market();
    const kept = mem();
    const nt = ninja(m, now, spoil);
    const guard = candleGuard({ now, settle: 1, waitMs: 300, ...kept });
    let slow = true;
    const look = async (value, count, g = guard) => {
      const params = { root: "NQ", type: "minute", value: String(value), count: String(count), merge: "plain" };
      return g.check(await nt.ask("/bars", params), params, async (p, q) => (slow && q.type === "second" && (await new Promise((r) => setTimeout(r, 400))), nt.ask(p, q)));
    };
    const before = await look(5, 700);
    assert.equal(before.guard.rev, undefined);
    await guard.settled();
    slow = false;
    const pick = (l, step) => plain(l, step).filter((b) => b.time >= ny("2026-12-29T12:00")).map((b) => [b.time, b.high, b.low]);
    for (const g of [guard, candleGuard({ now, settle: null, ...kept })])
      for (const [value, count] of [[5, 700], [5, 20], [1, 5000], [15, 500], [60, 300], [240, 60]]) {
        const r = await look(value, count, g);
        assert.ok(!r.guard.bad && !r.guard.short && r.guard.rev, `${what}, ${value}m x${count}: ${JSON.stringify(r.guard)}`);
        assert.deepEqual(pick(r.bars, value * 60), pick(m.rows("minute", value, count, now() / 1000), value * 60), `${what}, ${value}m x${count}`);
      }
    if (what === "only those") assert.equal((await look(5, 700)).guard.ok, true, "and nothing is held up by it");
    // not again for four hours
    const asked = nt.asked().length;
    now.add(3600);
    await look(5, 20);
    await guard.settled();
    if (what === "only those") assert.equal(nt.asked().length, asked);
  }
});

test("in the background: right candles, and a market NinjaTrader has no second candles for, are left alone", async () => {
  const now = at("2027-02-10T14:00");
  const m = market();
  for (const seconds of [true, false]) {
    const kept = mem();
    const nt = ninja(m, now, undefined, { seconds });
    const guard = candleGuard({ now, settle: 1, waitMs: 300, ...kept });
    const r = await nt.bars(guard, "minute", 5, 300);
    await guard.settled();
    assert.deepEqual(kept.repairs(), {});
    assert.deepEqual(kept.kept(), {});
    assert.deepEqual((await nt.bars(guard, "minute", 5, 300)).bars, r.bars);
  }
});

test("a wrong stretch that's over is kept, and stays right for good, also after a restart", async () => {
  const now = at("2026-12-31T15:52");
  const m = market();
  const kept = mem();
  const real = (type, value, rows) => {
    if (type === "second") return rows;
    const lastP = rows.at(-1)[4];
    if (type === "day") return rows.map((r) => (r[0] === ny("2026-12-30T19:00") ? [r[0], r[1], 28031, r[3], lastP, r[5]] : r));
    const step = value * 60,
      s = sessionStart(STOP, BAR_ANCHORS.cme),
      t = s + Math.floor((ny("2026-12-31T15:50") - s) / step) * step;
    // (and a spike two evenings before)
    const spike = ny("2026-12-29T18:55");
    return [...rows.filter((r) => r[0] + step <= STOP).map((r) => (r[0] <= spike && r[0] + step > spike ? [r[0], r[1], r[2] + 60, ...r.slice(3)] : r)), [t, 27976.25, 28031, 27558, 27613.25, 41552], ...rows.filter((r) => r[0] > t && r[0] >= STOP)];
  };
  const guard = candleGuard({ now, settle: 1, ...kept });
  // while the session goes on, what's kept of it ends before now, and never holds a half made candle
  for (const t of ["2026-12-31T15:52", "2026-12-31T16:40", "2026-12-31T17:20"]) {
    now.set(t);
    await ninja(m, now, real).bars(guard, "minute", 5, 20);
    await guard.settled();
    for (const r of kept.repairs()["NQ|plain"]) assert.ok(r.upto <= now() / 1000 && r.rows.at(-1)[0] < r.upto);
    const four = await ninja(m, now, real).bars(guard, "minute", 240, 30);
    assert.deepEqual(plain(four.bars, 14400).slice(-8).map((b) => [b.time, b.high, b.low]), plain(m.rows("minute", 240, 8, now() / 1000), 14400).map((b) => [b.time, b.high, b.low]), t);
  }
  const all = kept.repairs()["NQ|plain"];
  assert.ok(all.some((r) => r.from <= STOP && r.to >= ny("2026-12-31T15:50")));
  assert.ok(all.some((r) => r.from <= ny("2026-12-29T18:55") && r.to > ny("2026-12-29T18:55")));
  // two weeks and more on, another start, and no second candles from NinjaTrader at all
  kept.settledAs.clear(); // (that alone would do for the first days)
  now.set("2027-01-15T11:00");
  for (const [type, value, count] of [["minute", 60, 500], ["minute", 240, 120], ["minute", 15, 1500], ["day", 1, 20]]) {
    const r = await ninja(m, now, real, { seconds: false }).bars(candleGuard({ now, ...kept }), type, value, count);
    assert.equal(r.guard.ok, true, `${type} ${value}`);
    const step = type === "day" ? 0 : value * 60;
    assert.ok(r.bars[0][0] < STOP, `${type} ${value}: goes back past it`);
    const pick = (l) => l.filter((b) => b.time > ny("2026-12-29T00:00") && b.time < ny("2027-01-06T00:00")).map((b) => [b.time, Math.round(b.high * 4), Math.round(b.low * 4)]);
    assert.deepEqual(pick(plain(r.bars, step)), pick(plain(m.rows(type, value, count, now() / 1000), step)), `${type} ${value}`);
  }
});

test("no second candles to be had: what can't be is left out, and it says so", async () => {
  const now = at("2026-12-31T09:33");
  const m = market();
  const guard = candleGuard({ now, waitMs: 400, ...mem() });
  const r = await ninja(m, now, newYearsEve(), { seconds: false }).bars(guard, "minute", 5, 300);
  assert.equal(r.guard.bad, true);
  assert.ok(candlesOf(r.bars, 300).every((b) => b.time <= now() / 1000 && b.volume > 0));
  assert.deepEqual(guard.status().map((s) => [s.market, s.bad]), [["NQ", true]]);
  // slow ones: the answer doesn't wait for them, and the next look has them
  const nt = ninja(m, now, newYearsEve());
  const slow = { root: "NQ", type: "minute", value: "5", count: "300", merge: "plain" };
  const ask = async (p, q) => {
    if (q.type === "second") await new Promise((r) => setTimeout(r, 900));
    return nt.ask(p, q);
  };
  const first = await guard.check(await nt.ask("/bars", slow), slow, ask);
  assert.equal(first.guard.bad, true);
  const second = await guard.check(await nt.ask("/bars", slow), slow, ask);
  assert.ok((second.guard.bad ? await guard.check(await nt.ask("/bars", slow), slow, ask) : second).guard.fixed);
  assert.equal(nt.asked().length, 1, "the same second candles aren't asked for twice over");
});

const SHUT = ["2026-12-24T13:15", "2026-12-27T18:00", "2026-12-31T17:00", "2027-01-03T18:00"].map(ny);
test("good candles are left exactly as they came, and no second candles are asked for", async () => {
  for (const when of ["2026-12-31T09:33", "2026-12-30T18:01", "2026-12-28T04:07", "2026-12-24T11:00", "2027-01-04T10:31", "2026-12-26T12:00", "2026-12-30T17:20"]) {
    const now = at(when);
    for (const [type, value] of [["minute", 1], ["minute", 5], ["minute", 60], ["minute", 240], ["day", 1], ["second", 30]]) {
      const open = (t) => !(t >= SHUT[0] && t < SHUT[1]) && !(t >= SHUT[2] && t < SHUT[3]);
      const nt = ninja(market({ open }), now);
      const guard = candleGuard({ now, ...mem() });
      for (const count of [5, 600]) {
        const params = { root: "NQ", type, value: String(value), count: String(count) };
        const came = await nt.ask("/bars", params);
        const r = await guard.check(came, params, nt.ask);
        assert.deepEqual(r.guard, { ok: true }, `${when} ${type} ${value} x${count}`);
        assert.deepEqual(r.bars, came.bars);
      }
      assert.equal(nt.asked().length, type === "second" ? 2 : 0, `${when} ${type} ${value}: nothing to look into`);
    }
  }
});

test("a real spike and a quiet market stay as they are, and are looked into once", async () => {
  const now = at("2026-12-30T10:20");
  const spike = ny("2026-12-30T08:30");
  const base = market();
  // the news: 180 points up and back within 20 seconds
  const m = market({ price: (t) => base.price(t) + (t >= spike && t < spike + 20 ? 180 : 0), quiet: (t) => t >= ny("2026-12-30T03:00") && t < ny("2026-12-30T04:10") });
  const nt = ninja(m, now);
  const guard = candleGuard({ now, ...mem() });
  for (let k = 0; k < 3; k++) {
    const r = await nt.bars(guard, "minute", 5, 300);
    assert.deepEqual(r.guard, { ok: true });
    assert.deepEqual(r.bars, m.rows("minute", 5, 300, now() / 1000));
    now.add(30);
    // the second candles, once more in case their hole was a fault, and the finer ones: all at the first look
    assert.equal(nt.asked().length, 3);
  }
});

test("a junk wick, candles missing in the middle, a chart that stopped, a newest price far off", async () => {
  const now = at("2026-12-30T10:20");
  const m = market();
  const t = now() / 1000;
  const right = m.rows("minute", 5, 300, t);
  const faults = {
    "a junk wick": (rows) => rows.map((r, i) => (i === rows.length - 20 ? [r[0], r[1], r[2] + 260, r[3], r[4], r[5]] : r)),
    "a low below zero": (rows) => rows.map((r, i) => (i === rows.length - 20 ? [r[0], r[1], r[2], -431.8, r[4], r[5]] : r)),
    "an hour missing": (rows) => rows.filter((r, i) => i < rows.length - 40 || i > rows.length - 28),
    "stopped 40 minutes ago": (rows) => rows.slice(0, -8),
    "empty candles": (rows) => rows.map((r, i) => (i > rows.length - 12 ? [r[0], rows.at(-12)[4], rows.at(-12)[4], rows.at(-12)[4], rows.at(-12)[4], 0] : r)),
    "the newest price from another market": (rows) => [...rows.slice(0, -1), [rows.at(-1)[0], 6010, 6012, 6008, 6011, 40]],
  };
  for (const [name, spoil] of Object.entries(faults)) {
    const r = await ninja(m, now, (type, value, rows) => (type === "minute" ? spoil(rows) : rows)).bars(candleGuard({ now, ...mem() }), "minute", 5, 300);
    assert.ok(r.guard.fixed, `${name}: ${JSON.stringify(r.guard)}`);
    const got = plain(r.bars, 300);
    assert.deepEqual(got.map(({ volume, ...b }) => b).slice(-250), plain(right, 300).map(({ volume, ...b }) => b).slice(-250), name);
  }
});

test("the last candle before the 5 PM close comes back at its place on a 4-hour chart", async () => {
  const now = at("2026-12-30T16:40");
  const m = market();
  const junk = (type, value, rows) => (type === "minute" ? rows.map((r, i) => (i === rows.length - 1 ? [r[0], r[1], r[2] + 9000, r[3], r[4], r[5]] : r)) : rows);
  const r = await ninja(m, now, junk).bars(candleGuard({ now, ...mem() }), "minute", 240, 60);
  assert.ok(r.guard.fixed);
  assert.deepEqual(plain(r.bars, 14400).at(-1).time, ny("2026-12-30T14:00"));
  assert.equal(r.bars.at(-1)[0], ny("2026-12-30T13:00"), "sent as the add-on would: its close less its size");
});

test("second charts have nothing finer to be rebuilt from: impossible candles are left out", async () => {
  const now = at("2026-12-30T10:20");
  const m = market();
  const ahead = (type, value, rows) => [...rows, [now() / 1000 + 20000, 27700, 27701, 27699, 27700, 5]];
  const r = await ninja(m, now, ahead).bars(candleGuard({ now, ...mem() }), "second", 30, 100);
  assert.equal(r.guard.bad, true);
  assert.equal(r.bars.length, 99); // the 100 asked for, less that one
});

test("suspects: Martin Luther King Day's early stop isn't missing candles", () => {
  const now = ny("2027-01-19T10:00");
  const open = (t) => !(t >= ny("2027-01-18T13:00") && t < ny("2027-01-18T18:00"));
  const rows = market({ open }).rows("minute", 5, 400, now);
  assert.deepEqual(suspects(candlesOf(rows, 300), { step: 300, now, symbol: "CME:NQ1!" }), []);
});

test("the note to the phone: once, after two minutes, from the PC and not the laptop", async () => {
  const { candleWatch } = await import("../lib/watch.js");
  const w = { t: Date.UTC(2027, 0, 12, 15), list: [], sent: [], role: "primary" };
  const make = () => candleWatch({ now: () => w.t, state: () => w.list, role: () => w.role, tell: async (x) => w.sent.push(x) });
  let watch = make();
  const run = async (min) => {
    for (let k = 0; k < min * 3; k++) (await watch.tick(), (w.t += 20000));
  };
  await run(5);
  w.list = [{ market: "NQ", bad: false, since: w.t }, { market: "GC", bad: false, since: w.t }];
  await run(1);
  assert.equal(w.sent.length, 0, "a moment isn't worth a message");
  await run(30);
  assert.equal(w.sent.length, 1);
  assert.match(w.sent[0], /\(GC, NQ\).*rebuilds them.*charts and alerts are right/);
  watch = make(); // a restart doesn't say it again
  await run(26 * 60);
  assert.equal(w.sent.length, 1, "nor does another day of the same");
  w.list = [{ market: "NQ", bad: true, since: w.t - 300000 }];
  await run(2);
  assert.match(w.sent[1], /alerts on them wait/);
  w.list = [];
  await run(25 * 60);
  w.list = [{ market: "ES", bad: false, since: w.t - 300000 }];
  w.role = "laptop";
  await run(2);
  assert.equal(w.sent.length, 2);
  w.role = "primary";
  await run(2);
  assert.equal(w.sent.length, 3);
});

// ---------- the add-on's own copies ----------
// The add-on loads each feed (a market at a size) once and keeps it going. fault(feed, rows): what's
// wrong with it, as long as it wasn't loaded again (`feed.loads`). `version`: 1.3.1 loads again when more
// candles are asked for than ever before, 1.3.2 when it's told to (fresh=1).
function addon(m, now, fault, { version = "1.3.2" } = {}) {
  const feeds = new Map();
  const ask = async (path, q) => {
    if (path === "/quote") {
      const t = Math.floor(now() / 1000 / 10) * 10;
      return m.trades(t) ? { last: m.price(t), time: t } : { last: null, time: null };
    }
    const key = `${q.root} ${q.type} ${q.value}`;
    let f = feeds.get(key);
    if (!f) feeds.set(key, (f = { key, type: q.type, size: Number(q.value) * (q.type === "minute" ? 60 : 1), loads: 1, count: Number(q.count), at: now() }));
    else if (Number(q.count) > f.count || (q.fresh === "1" && version === "1.3.2" && now() - f.at >= 20000)) Object.assign(f, { loads: f.loads + 1, count: Math.max(f.count, Number(q.count)), at: now() });
    const rows = fault(f, m.rows(q.type, Number(q.value), Number(q.count) + 400, Math.floor(now() / 1000)));
    return { instrument: `${q.root} 03-27`, ...(version === "1.3.2" ? { loaded: Math.floor(f.at / 1000) } : {}), bars: rows.slice(-q.count) };
  };
  const look = async (guard, root, type, value, count) => {
    const p = { root, type, value: String(value), count: String(count), merge: "plain" };
    return guard.check(await ask("/bars", p), p, ask);
  };
  return { look, loads: (key) => feeds.get(key)?.loads || 0 };
}
const cut = (rows, from, to) => rows.filter((r) => r[0] < from || r[0] >= to);
const quietly = (rows) => rows.map((b) => [b.time, b.open, b.high, b.low, b.close, b.volume]);
const everyLook = [["1.3.1"], ["1.3.2"]];

test("a feed with a hole, that then stands still, is loaded again: as on NQ's minute seconds on 31 December", async () => {
  for (const [version] of everyLook) {
    const now = at("2026-12-31T12:07");
    const m = market();
    const [hole, back, stop] = [ny("2026-12-31T10:50"), ny("2026-12-31T12:04"), ny("2026-12-31T12:06")];
    // the minute candles wrong whatever is done, the minute seconds until they're loaded again
    const nt = addon(m, now, (f, rows) => (f.type === "minute" ? newYearsEve()("minute", f.size / 60, rows) : f.key.endsWith("second 60") && f.loads === 1 ? cut(cut(rows, hole, back), stop, Infinity) : rows), { version });
    const guard = candleGuard({ now, settle: null, ...mem() });
    for (let k = 0; k < 12; k++) {
      for (const size of [1, 2, 3, 4]) {
        const r = await nt.look(guard, "NQ", "minute", size, 300);
        const want = plain(m.rows("minute", size, 300, now() / 1000), size * 60).filter((b) => b.time > STOP);
        assert.deepEqual(quietly(plain(r.bars, size * 60)).slice(-want.length), quietly(want), `${version}, ${size}m, look ${k + 1}`);
        assert.ok(r.guard.fixed && !r.guard.bad, JSON.stringify(r.guard));
      }
      now.add(20);
    }
    assert.ok(nt.loads("NQ second 60") <= 4, `${version}: loaded ${nt.loads("NQ second 60")} times`);
  }
});

test("wrong minute candles are loaded again too, and not over and over when that doesn't help", async () => {
  for (const [version] of everyLook) {
    const now = at("2026-12-31T12:07");
    const m = market();
    const heal = { NQ: 2, GC: Infinity };
    const nt = addon(m, now, (f, rows) => (f.type === "minute" && f.loads < heal[f.key.split(" ")[0]] ? newYearsEve()("minute", f.size / 60, rows) : rows), { version });
    const guard = candleGuard({ now, settle: null, ...mem() });
    let nq, gc;
    for (let k = 0; k < 60; k++) {
      nq = await nt.look(guard, "NQ", "minute", 5, 300);
      gc = await nt.look(guard, "GC", "minute", 5, 300);
      for (const r of [nq, gc]) assert.deepEqual(plain(r.bars, 300).slice(-200).map((b) => [b.time, b.high, b.low]), plain(m.rows("minute", 5, 300, now() / 1000), 300).slice(-200).map((b) => [b.time, b.high, b.low]));
      now.add(30);
    }
    assert.equal(nt.loads("NQ minute 5"), 2, version);
    assert.ok(!nq.guard.fixed, JSON.stringify(nq.guard));
    assert.ok(gc.guard.fixed);
    assert.ok(nt.loads("GC minute 5") >= 3 && nt.loads("GC minute 5") <= 6, `${version}: ${nt.loads("GC minute 5")} times in half an hour`);
  }
});

test("a chart of second candles with a hole, or standing still, is loaded again; alerts wait when that doesn't help", async () => {
  for (const [version] of everyLook)
    for (const heals of [true, false]) {
      const now = at("2026-12-31T12:07");
      const m = market();
      const nt = addon(m, now, (f, rows) => (heals && f.loads > 1 ? rows : cut(cut(rows, ny("2026-12-31T10:50"), ny("2026-12-31T11:30")), ny("2026-12-31T12:03"), Infinity)), { version });
      const guard = candleGuard({ now, settle: null, ...mem() });
      const first = await nt.look(guard, "ES", "second", 30, 500);
      assert.equal(first.guard.ok, true);
      let r;
      for (let k = 0; k < 4; k++) {
        await new Promise((done) => setTimeout(done, 5));
        now.add(20);
        r = await nt.look(guard, "ES", "second", 30, 500);
      }
      if (heals) assert.deepEqual([r.guard, r.bars], [{ ok: true }, m.rows("second", 30, 500, now() / 1000)]);
      else assert.deepEqual([r.guard.bad, r.guard.why], [true, "stopped"]);
    }
});

test("rebuilt from second candles that stand still too: alerts wait", async () => {
  const now = at("2026-12-31T12:07");
  const m = market();
  const nt = addon(m, now, (f, rows) => (f.type === "minute" ? newYearsEve()("minute", f.size / 60, rows) : cut(rows, ny("2026-12-31T11:40"), Infinity)));
  const r = await nt.look(candleGuard({ now, settle: null, ...mem() }), "NQ", "minute", 5, 300);
  assert.ok(r.guard.bad && r.guard.why === "stopped", JSON.stringify(r.guard));
});

test("second candles that lack trades don't make a fuller candle worse, also inside a stretch that's put right", async () => {
  // as on MNQ on 30 December: five minutes of seconds with a sixth of the trades, a little off; and an
  // evening before, NinjaTrader's own spike
  const [spike, thin] = [ny("2026-12-29T18:55"), [ny("2026-12-30T11:00"), ny("2026-12-30T11:05"), ny("2026-12-30T11:10"), ny("2026-12-30T11:55")]];
  for (const root of ["MNQ", "NQ", "ES", "GC", "MGC"]) {
    const now = at("2026-12-31T12:07");
    const m = market();
    const isThin = (t) => thin.some((x) => t >= x && t < x + 300);
    const nt = addon(m, now, (f, rows) =>
      f.type === "second"
        ? rows.map((r) => (isThin(r[0]) ? [r[0], r[1], r[2] - (r[2] - Math.max(r[1], r[4])) / 2, r[3], r[4], Math.max(1, Math.round(r[5] / 6))] : r))
        : // the spike, and a wrong stretch around the thin ones
          rows.map((r) => (r[0] <= spike && r[0] + f.size > spike ? [r[0], r[1], r[2] + 110, r[3], r[4], r[5]] : r[0] >= ny("2026-12-30T10:30") && r[0] + f.size <= ny("2026-12-30T10:40") ? [r[0], r[1], r[2] + 60, r[3], r[4], r[5]] : r)),
    );
    const kept = mem();
    const guard = candleGuard({ now, settle: 1, ...kept });
    await nt.look(guard, root, "minute", 5, 700);
    await guard.settled();
    assert.equal(kept.repairs()[`${root}|plain`].length, 2);
    for (const size of [1, 5, 15]) {
      const r = await nt.look(guard, root, "minute", size, 700);
      const want = plain(m.rows("minute", size, 700, now() / 1000), size * 60);
      const from = ny("2026-12-28T19:00");
      assert.deepEqual(quietly(plain(r.bars, size * 60)).filter((b) => b[0] >= from), quietly(want).filter((b) => b[0] >= from), `${root} ${size}m`);
      assert.ok(!r.guard.bad);
    }
  }
});

test("a few minutes missing among the second candles come from finer ones, and a minute nobody traded in stays empty", async () => {
  const now = at("2026-12-31T12:07");
  const quiet = ny("2026-12-31T05:12");
  const m = market({ quiet: (t) => t >= quiet && t < quiet + 60 });
  const gone = ["2026-12-30T21:14", "2026-12-31T02:03", "2026-12-31T02:04", "2026-12-31T08:31", "2026-12-31T09:30", "2026-12-31T10:47", "2026-12-31T11:58"].map(ny);
  const nt = addon(m, now, (f, rows) => (f.type === "minute" ? newYearsEve()("minute", f.size / 60, rows) : f.key.endsWith("second 60") ? rows.filter((r) => !gone.includes(r[0])) : rows));
  const guard = candleGuard({ now, settle: null, ...mem() });
  for (let k = 0; k < 4; k++) {
    const r = await nt.look(guard, "GC", "minute", 1, 1000);
    const want = plain(m.rows("minute", 1, 1000, now() / 1000), 60);
    assert.deepEqual(plain(r.bars, 60).map((b) => [b.time, b.high, b.low]), want.map((b) => [b.time, b.high, b.low]), `look ${k + 1}`);
    now.add(25);
  }
  assert.ok(nt.loads("GC second 60") <= 3);
});

// ---------- with the server's own code: the demo bridge showing the fault ----------
const port = await new Promise((resolve) => {
  const s = net.createServer().listen(0, "127.0.0.1", () => {
    const { port } = s.address();
    s.close(() => resolve(port));
  });
});
fs.writeFileSync(path.join(process.env.QT_DATA_DIR, "feeds.json"), JSON.stringify({ ninjatrader: { url: `http://127.0.0.1:${port}` } }));
const bridge = spawn(process.execPath, [path.join(here, "..", "ninjatrader", "mock-bridge.js")], { env: { ...process.env, QT_NT_PORT: String(port) }, stdio: ["ignore", "pipe", "inherit"] });
after(() => bridge.kill());
await new Promise((resolve, reject) => {
  bridge.stdout.on("data", (d) => String(d).includes("Demo NinjaTrader bridge") && resolve());
  bridge.on("exit", (code) => reject(new Error(`demo bridge exited ${code}`)));
});
const { getCandles } = await import("../lib/providers.js");
const feeds = await import("../lib/feeds.js");
const fault = (q) => fetch(`http://127.0.0.1:${port}/demo-fault?${new URLSearchParams(q)}`).then((r) => r.json());
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

test("the chart, the cloud copy and the laptop get rebuilt candles, without a word about it on the chart", async () => {
  const now = Math.floor(Date.now() / 1000);
  const good = await getCandles("GC1!", "5m", 200);
  assert.equal(good.guard, undefined);
  await fault({ kind: "minutes", since: now - 3 * 3600 });
  await pause(450);
  const r = await getCandles("GC1!", "5m", 200);
  assert.ok(r.guard.fixed, JSON.stringify(r.guard));
  assert.ok(!r.notes.some((n) => /rebuil|wrong/i.test(n)), r.notes.join(" "));
  assert.ok(r.candles.at(-1).time <= Date.now() / 1000);
  assert.ok(Math.min(...r.candles.map((b) => b.low)) > 2000);
  assert.ok(r.candles.length > 190);
  assert.equal(feeds.candleState()[0].market, "GC");
  // what another copy is sent: rebuilt rows in the add-on's own form, marked as looked at
  const sent = await feeds.passToLocalNinjaTrader("/bars", { root: "GC", type: "minute", value: "5", count: "50" });
  assert.equal(sent.status, 200);
  assert.ok(sent.body.guard.fixed);
  assert.ok(sent.body.bars.every((b) => b[3] > 0 && b[0] <= Date.now() / 1000));
  const day = await getCandles("GC1!", "1D", 100);
  assert.ok(day.candles.at(-1).low > 2000, "today's daily candle");
  const week = await getCandles("GC1!", "1W", 20);
  assert.ok(week.candles.at(-1).low > 2000, "and this week's");
});

test("no second candles either: no made-up chart, and it says alerts wait", async () => {
  await fault({ kind: "minutes", since: Math.floor(Date.now() / 1000) - 3 * 3600, seconds: "off" });
  await pause(450);
  const r = await getCandles("ES1!", "5m", 200);
  assert.equal(r.guard.bad, true);
  assert.match(r.notes[0], /alerts on this market wait/);
  assert.ok(r.candles.at(-1).time <= Date.now() / 1000);
  await fault({ kind: "off" });
});

test("alerts: none goes out on a wrong candle, they wait while it can't be rebuilt, and go on after", async () => {
  const A = await import("../lib/alerts.js");
  const { isMarketOpen } = await import("../public/lib/sessions.js");
  if (!isMarketOpen("CME:GC1!")) return; // alerts only run while the market does
  const now = Math.floor(Date.now() / 1000);
  // ES had no second candles yet (gold's came a moment ago in the tests above, and are remembered)
  const waits = A.add({ symbol: "CME:ES1!", tf: "5m", left: "close", op: ">", right: 100, trigger: "oncePerBar" });
  const of = (a) => A.list().find((x) => x.id === a.id);
  await fault({ kind: "minutes", since: now - 3 * 3600, seconds: "off" });
  await pause(450);
  await A.evaluate();
  assert.match(of(waits).error, /candles coming through the NinjaTrader bridge are wrong/);
  assert.equal(of(waits).fired || 0, 0);
  // gold below 100 only happens on the junk candle; above 100 always
  const never = A.add({ symbol: "CME:GC1!", tf: "5m", left: "close", op: "<", right: 100, trigger: "oncePerBar" });
  const always = A.add({ symbol: "CME:GC1!", tf: "5m", left: "close", op: ">", right: 100, trigger: "oncePerBar" });
  // rebuilt: checked again from right prices
  await fault({ kind: "minutes", since: now - 3 * 3600 });
  await pause(450);
  await A.evaluate();
  await pause(450);
  await A.evaluate();
  assert.equal(of(waits).error, undefined);
  assert.equal(of(waits).fired, 1);
  assert.equal(of(always).error, undefined);
  assert.equal(of(always).fired, 1);
  assert.equal(of(never).fired || 0, 0);
  // one that went out on a candle hours ahead, before this version, isn't kept quiet until then
  A.update(always.id, { active: true });
  of(always).lastBar = now + 6 * 3600;
  await pause(450);
  await A.evaluate();
  assert.equal(of(always).fired, 2);
  assert.ok(of(always).lastBar <= now + 300);
  await fault({ kind: "off" });
});

// ---------- held against another source (Yahoo's minute candles) ----------
// Yahoo's candles of the same contract: right, but `late` seconds behind. fault(rows) changes them.
const elsewhere = (m, now, { late = 3600, fault = (rows) => rows, most = 7000 } = {}) => {
  const f = async (name) => {
    f.asked.push(name);
    const rows = fault(m.rows("minute", 1, most, Math.floor(now() / 1000) - late));
    return Object.assign(plain(rows, 60), { last: Math.floor(now() / 1000) - late });
  };
  f.asked = [];
  return f;
};
const wick = (time, by, down = 0) => (rows, step = 60) => rows.map((r) => (r[0] <= time && r[0] + step > time ? [r[0], r[1], r[2] + by, r[3] - down, r[4], r[5]] : r));
const right = (r, m, now, value, count, what) => {
  const want = plain(m.rows("minute", value, count, now() / 1000), value * 60);
  const row = (b) => b && [b.time, b.open, b.high, b.low, b.close];
  const got = plain(r.bars, value * 60).slice(-count);
  const off = [...got.map((b, i) => [row(b), row(want[i])])].filter(([x, y]) => String(x) !== String(y));
  assert.ok(got.length === want.length && !off.length, `${what}: ${off.length} candles not right, ${got.length} for ${want.length}; the first at ${new Date((off[0]?.[0][0] || 0) * 1000).toISOString()}: ${JSON.stringify(off.slice(0, 2))} ${JSON.stringify(r.guard)}`);
};
const SIZES = [[1, 1500], [3, 700], [5, 700], [15, 200], [60, 100], [240, 25]];

test("held against Yahoo's candles: NinjaTrader's wrong ones are put right at every size, with second candles or without", async () => {
  // a spike, a candle slightly off, missing ones, and a whole evening filed under the wrong hours
  const [spike, slight, gone] = [ny("2026-12-29T18:55"), ny("2026-12-30T05:30"), ny("2026-12-30T05:35")];
  const [a, z] = [ny("2026-12-29T19:30"), ny("2026-12-30T01:00")];
  const fault = (f, rows) =>
    f.type !== "minute" ? rows : wick(slight, 0, 9)(wick(spike, 60)(rows, f.size), f.size)
      .filter((r) => !(r[0] >= gone && r[0] + f.size <= gone + 2400))
      .map((r) => (r[0] >= a && r[0] + f.size <= z ? [r[0], ...rows[Math.max(0, rows.findIndex((x) => x[0] === r[0]) - Math.round(21600 / f.size))].slice(1).map((x, i) => (i < 4 ? x + 35 : x))] : r));
  for (const seconds of [true, false])
    for (const [version] of everyLook) {
      const now = at("2026-12-31T10:20");
      const m = market();
      const nt = addon(m, now, (f, rows) => {
        if (f.type === "second" && !seconds) throw new Error("no second candles");
        return fault(f, rows);
      }, { version });
      const guard = candleGuard({ now, settle: 1, waitMs: 300, outside: elsewhere(m, now), ...mem() });
      const what = `${version}, ${seconds ? "with" : "without"} second candles`;
      const first = await nt.look(guard, "NQ", "minute", 5, 700);
      await guard.settled();
      for (let k = 0; k < 20; k++) {
        for (const [value, count] of SIZES) {
          const r = await nt.look(guard, "NQ", "minute", value, count);
          right(r, m, now, value, count, `${what}, ${value}m x${count}, look ${k + 1}`);
          assert.ok(!r.guard.bad, `${what}, ${value}m: ${JSON.stringify(r.guard)}`);
          assert.ok(r.guard.rev && r.guard.rev !== first.guard.rev, "an open chart loads its candles again");
        }
        now.add(15);
      }
      // five minutes of looks at a feed that doesn't heal: loaded again a few times, not at each look
      for (const [value] of SIZES) assert.ok(nt.loads(`NQ minute ${value}`) <= 6, `${what}: ${value}m loaded ${nt.loads(`NQ minute ${value}`)} times`);
    }
});

test("held against Yahoo's candles: where all is well nothing changes, no second candles are loaded, and it's looked at again within the hour", async () => {
  const now = at("2027-02-10T14:00");
  const m = market();
  const nt = ninja(m, now);
  const outside = elsewhere(m, now);
  const guard = candleGuard({ now, settle: 1, waitMs: 300, outside, ...mem() });
  for (let k = 0; k < 3; k++) {
    const r = await nt.bars(guard, "minute", 5, 300);
    assert.deepEqual([r.guard, r.bars], [{ ok: true }, m.rows("minute", 5, 300, now() / 1000)]);
    await guard.settled();
    now.add(300);
  }
  assert.deepEqual([nt.asked().length, outside.asked], [0, ["NQ MAR27"]]);
  // the bridge was off for a quarter of an hour: at once. While it's on: every hour.
  now.add(900);
  await nt.bars(guard, "minute", 5, 300);
  await guard.settled();
  assert.equal(outside.asked.length, 2);
  for (let k = 0; k < 8; k++) {
    now.add(480);
    await nt.bars(guard, "minute", 5, 300);
    await guard.settled();
  }
  assert.equal(outside.asked.length, 3);
});

test("held against Yahoo's candles: a fault of Yahoo's own never gets onto the chart", async () => {
  const [spike, hole, off] = [ny("2026-12-30T11:00"), ny("2026-12-30T12:00"), ny("2026-12-30T13:00")];
  const fault = (rows) => wick(off, 0, 7)(wick(spike, 150)(rows)).filter((r) => !(r[0] >= hole && r[0] < hole + 1800));
  for (const seconds of [true, false]) {
    const now = at("2026-12-31T10:20");
    const m = market();
    const nt = ninja(m, now, undefined, { seconds });
    const guard = candleGuard({ now, settle: 1, waitMs: 300, outside: elsewhere(m, now, { fault: seconds ? fault : (rows) => wick(spike, 150)(rows) }), ...mem() });
    await nt.bars(guard, "minute", 5, 700);
    await guard.settled();
    for (const [value, count] of SIZES) {
      const r = await nt.bars(guard, "minute", value, count);
      right(r, m, now, value, count, `${value}m, ${seconds ? "with" : "without"} second candles`);
      assert.equal(r.guard.ok, true);
    }
  }
  // Yahoo not answering, or never coming back with an answer, holds nothing up
  for (const outside of [async () => null, async () => { throw new Error("down"); }, () => null]) {
    const now = at("2026-12-31T10:20");
    const m = market();
    const guard = candleGuard({ now, settle: 1, waitMs: 300, outside, ...mem() });
    const r = await ninja(m, now, newYearsEve()).bars(guard, "minute", 5, 300);
    await guard.settled();
    right(r, m, now, 5, 300, "as before");
  }
});

test("held against Yahoo's candles: a minute's last trades counted for the next one don't change NinjaTrader's", async () => {
  const now = at("2026-12-31T10:20");
  const m = market();
  // its minutes run from ten seconds before the full one
  const shifted = market({ price: (t) => m.price(t - 10) });
  for (const seconds of [true, false]) {
    const nt = ninja(m, now, undefined, { seconds });
    const guard = candleGuard({ now, settle: 1, waitMs: 300, outside: elsewhere(shifted, now), ...mem() });
    await nt.bars(guard, "minute", 5, 700);
    await guard.settled();
    for (const [value, count] of SIZES) {
      const r = await nt.bars(guard, "minute", value, count);
      right(r, m, now, value, count, `${value}m, ${seconds ? "with" : "without"} second candles`);
      assert.deepEqual(r.guard, { ok: true });
    }
  }
});

test("held against Yahoo's candles: the contract before a rollover is left alone, a wrong day isn't taken for one", () => {
  const now = at("2026-12-31T10:20");
  const m = market();
  const theirs = plain(m.rows("minute", 1, 6000, now() / 1000), 60);
  const usual = { price: 27700, range: 8, far: 80 };
  const opens = [...new Set(theirs.map((b) => sessionStart(b.time, BAR_ANCHORS.cme)))];
  const shift = (list, from, to, by) => list.map((b) => (b.time >= from && b.time < to ? { ...b, open: b.open + by(b), high: b.high + by(b), low: b.low + by(b), close: b.close + by(b) } : b));
  const days = (list) => [...new Set(list.map((b) => sessionStart(b.time, BAR_ANCHORS.cme)))];
  assert.deepEqual(days(sameContract(theirs, theirs, usual)), opens);
  // the contract before it, a steady 280 points lower, up to the last two sessions
  assert.deepEqual(days(sameContract(shift(theirs, 0, opens.at(-2), () => -280), theirs, usual)), opens.slice(-2));
  // a day of NinjaTrader's that's off by this much here and that much there, or off after a right one
  assert.deepEqual(days(sameContract(shift(theirs, opens.at(-3), opens.at(-2), (b) => 60 * Math.sin(b.time / 3000)), theirs, usual)), opens);
  assert.deepEqual(days(sameContract(shift(theirs, opens.at(-2), opens.at(-1), () => 90), theirs, usual)), opens);
  // one NinjaTrader has nothing of
  assert.deepEqual(days(sameContract(theirs.filter((b) => b.time < opens.at(-3) || b.time >= opens.at(-2)), theirs, usual)), opens);
  // another market altogether
  assert.deepEqual(sameContract(shift(theirs, 0, Infinity, () => -9000), theirs, usual), []);
});

test("a larger candle isn't judged by minutes that aren't all there", async () => {
  // the minute feed and Yahoo both lack four minutes, with the hour's high in one of them
  const now = at("2026-12-31T10:20");
  const top = ny("2026-12-30T12:02");
  const m = market({ price: (t) => 27700 + 6 * Math.sin(t / 190) + (t >= top && t < top + 60 ? 25 : 0) });
  const lack = (rows) => rows.filter((r) => !(r[0] >= top - 60 && r[0] < top + 180));
  const nt = ninja(m, now, (type, value, rows) => (type === "minute" && value === 1 ? lack(rows) : rows), { seconds: false });
  const guard = candleGuard({ now, settle: 1, waitMs: 300, outside: elsewhere(m, now, { fault: lack }), ...mem() });
  await nt.bars(guard, "minute", 5, 700);
  await guard.settled();
  for (const [value, count] of SIZES.slice(1)) right(await nt.bars(guard, "minute", value, count), m, now, value, count, `${value}m of the hour`);
});

test("the hour a stamp from the future comes true: no candle goes missing right before it", async () => {
  // gold on 31 December: everything since 6 PM in a candle stamped 2:45 PM Chicago, checked in the
  // background shortly before; then the clock gets there, and right candles follow
  const m = market();
  const kept = mem();
  const now = at("2026-12-31T15:40");
  const stamp = ny("2026-12-31T15:45");
  const spoil = (type, value, rows) => {
    if (type !== "minute") return rows;
    const step = value * 60;
    const s = sessionStart(stamp, BAR_ANCHORS.cme);
    const t = s + Math.floor((stamp - s) / step) * step;
    const inIt = rows.filter((r) => r[0] >= STOP && r[0] <= t);
    return [...rows.filter((r) => r[0] + step <= STOP), [t, 27300, Math.max(...inIt.map((r) => r[2])), 24000, inIt.at(-1)[4], 944], ...rows.filter((r) => r[0] > t)];
  };
  const guard = candleGuard({ now, settle: 1, waitMs: 300, outside: elsewhere(m, now), ...kept });
  const nt = ninja(m, now, spoil);
  for (let k = 0; k < 26; k++) {
    for (const [value, count] of [[1, 900], [3, 400], [5, 300], [5, 5], [15, 100], [60, 40]]) {
      const r = await nt.bars(guard, "minute", value, count);
      right(r, m, now, value, count, `${value}m x${count}, ${k} minutes after 3:40`);
      assert.ok(!r.guard.bad, JSON.stringify(r.guard));
    }
    await guard.settled();
    now.add(70);
  }
});

test("a small hole in the last two hours is looked into where a candle comes every minute, and left alone in a quiet market", async () => {
  const now = at("2027-02-10T14:00");
  const gap = [ny("2027-02-10T13:20"), ny("2027-02-10T13:22")];
  const lack = (type, value, rows) => (type === "minute" ? rows.filter((r) => !(r[0] >= gap[0] && r[0] + value * 60 <= gap[1])) : rows);
  const m = market();
  const busy = ninja(m, now, lack);
  right(await busy.bars(candleGuard({ now, settle: null, ...mem() }), "minute", 1, 300), m, now, 1, 300, "put in");
  // nobody trades in every fourth minute there
  const calm = market({ quiet: (t) => Math.floor(t / 60) % 4 === 0 });
  const nt = ninja(calm, now);
  assert.deepEqual((await nt.bars(candleGuard({ now, settle: null, ...mem() }), "minute", 1, 300)).guard, { ok: true });
  assert.equal(nt.asked().length, 0, "and asks for nothing");
});

test("without second candles a repaired stretch goes no further than Yahoo's candles do", async () => {
  // Yahoo an hour behind and NinjaTrader's minutes wrong since the evening: no candle made of half its
  // minutes, not while the session goes on, nor for good once it's over
  const m = market();
  const kept = mem();
  const now = at("2026-12-31T15:31");
  const nt = ninja(m, now, newYearsEve(), { seconds: false });
  const guard = candleGuard({ now, settle: 1, waitMs: 300, outside: elsewhere(m, now, { late: 3600 }), ...kept });
  const whole = async (what) => {
    for (const [value, count] of [[1, 900], [5, 300], [15, 100], [60, 40], [240, 12]]) {
      const r = await nt.bars(guard, "minute", value, count);
      const want = new Map(plain(m.rows("minute", value, count + 300, now() / 1000), value * 60).map((b) => [b.time, b]));
      const upto = now() / 1000 - 3600 - 180;
      for (const b of plain(r.bars, value * 60)) if (b.time >= STOP && b.time + value * 60 <= upto) assert.deepEqual([b.high, b.low, b.close], [want.get(b.time)?.high, want.get(b.time)?.low, want.get(b.time)?.close], `${what}: ${value}m at ${new Date(b.time * 1000).toISOString()}`);
    }
    await guard.settled();
  };
  for (let k = 0; k < 24; k++) {
    await whole(`${k * 7} minutes after 3:31`);
    now.add(420);
  }
  for (const r of Object.values(kept.repairs()).flat()) {
    const rows = r.rows.filter((x) => x[0] >= STOP);
    assert.equal(rows.at(-1)[0] + 60, r.upto, "noted as far as its minutes go");
    assert.equal(rows.length, (r.upto - STOP) / 60, "every minute since the evening");
  }
});

// NinjaTrader open, but its data connection went down at `cut`
const cutOff = (cut) => (type, value, rows) => rows.filter((r) => r[0] < (type === "day" ? tradingDate(cut) + 1 : cut));

test("NinjaTrader open without prices: every chart carries on with Yahoo's candles, late as they are, and is live again after", async () => {
  const m = market();
  const cut = ny("2027-02-10T10:00");
  const now = at("2027-02-10T10:05");
  const late = 900;
  let lost = { price: m.price(cut - 10), time: cut - 10 };
  const nt = ninja(m, now, cutOff(cut));
  const guard = candleGuard({ now, settle: null, outside: elsewhere(m, now, { late }), ...mem() });
  const ask = async (p, q) => (p === "/quote" ? { last: lost.price, time: lost.time } : nt.ask(p, q));
  const look = async (type, value, count) => {
    const params = { root: "NQ", type, value: String(value), count: String(count), merge: "plain" };
    return guard.check(await ask("/bars", params), params, ask);
  };
  // five minutes without a price: Yahoo has nothing newer, so nothing changes
  assert.equal((await look("minute", 1, 300)).guard.since, undefined);
  // 12 minutes, Yahoo 15 behind: it doesn't go further than Yahoo, but says since when
  now.add(7 * 60);
  const still = await look("minute", 5, 300);
  assert.equal(still.guard.since, cut - 10);
  assert.equal(still.guard.late, undefined);
  for (const mins of [40, 95, 240]) {
    now.add(mins * 60 + 20);
    const upto = Math.floor(now() / 1000) - late; // as far as Yahoo has it
    for (const [value, count] of [[1, 300], [1, 5], [5, 300], [5, 5], [15, 100], [60, 40], [240, 12]]) {
      const r = await look("minute", value, count);
      assert.equal(r.guard.since, cut - 10, `${value}m`);
      assert.ok(r.guard.late > cut && Math.abs(r.guard.late - upto) <= 120, `${value}m: ${r.guard.late - upto}`);
      const got = plain(r.bars, value * 60);
      const want = new Map(plain(m.rows("minute", value, count + 50, upto + 60), value * 60).map((b) => [b.time, b]));
      assert.equal(got.length, count);
      assert.ok(got.at(-1).time + value * 60 >= upto - 60, `${value}m ends at ${new Date(got.at(-1).time * 1000).toISOString()}`);
      for (const [i, b] of got.entries()) {
        if (i) assert.ok(b.time > got[i - 1].time);
        if (b.time + value * 60 <= upto - 60) assert.deepEqual([b.open, b.high, b.low, b.close], [want.get(b.time)?.open, want.get(b.time)?.high, want.get(b.time)?.low, want.get(b.time)?.close], `${value}m at ${new Date(b.time * 1000).toISOString()}, ${mins} min on`);
      }
    }
    // the day's candle has the day's range by then, and a chart in seconds says how old it is
    const day = (await look("day", 1, 20)).bars.at(-1);
    const all = m.rows("minute", 1, 1400, upto - 60).filter((r) => tradingDate(r[0]) === day[0]);
    assert.ok(day[2] >= Math.max(...all.map((r) => r[2])) - 1e-9 && day[3] <= Math.min(...all.map((r) => r[3])) + 1e-9, "the day's high and low");
    const s = await look("second", 30, 2000);
    assert.deepEqual([s.guard.since, s.guard.late], [cut - 10, undefined]);
  }
  // prices again
  lost = { price: m.price(Math.floor(now() / 10000) * 10), time: Math.floor(now() / 10000) * 10 };
  const back = ninja(m, now);
  const params = { root: "NQ", type: "minute", value: "5", count: "300", merge: "plain" };
  const r = await guard.check(await back.ask("/bars", params), params, back.ask);
  assert.equal(r.guard.since, undefined);
  right(r, m, now, 5, 300, "live again");
});

test("a quiet market, a closed one and a weekend aren't taken for a NinjaTrader without prices", async () => {
  // nobody trades from 8 to 9 PM, nor in every third minute
  const from = ny("2027-02-10T20:00");
  const m = market({ quiet: (t) => (t >= from && t < from + 3600) || Math.floor(t / 60) % 3 === 0 });
  const now = at("2027-02-10T20:40");
  let asked = 0;
  const outside = elsewhere(m, now, { late: 600 });
  const guard = candleGuard({ now, settle: null, outside: (name) => (asked++, outside(name)), ...mem() });
  for (const [type, value] of [["minute", 1], ["minute", 5], ["second", 30], ["day", 1]]) assert.equal((await ninja(m, now).bars(guard, type, value, 200)).guard?.since, undefined, `${value} ${type}`);
  // Friday's last trade, looked at on Saturday: nothing is asked of Yahoo for that
  const n = market();
  const saturday = at("2027-02-13T12:00");
  asked = 0;
  const g = candleGuard({ now: saturday, settle: null, outside: (name) => (asked++, elsewhere(n, saturday)(name)), ...mem() });
  assert.equal((await ninja(n, saturday).bars(g, "minute", 5, 200)).guard?.since, undefined);
  assert.equal(asked, 0);
});

test("a hole nothing reaches past yet: alerts wait and the feed is loaded again; filled as Yahoo gets there, or nobody traded", async () => {
  // gold on 31 December: right to 8:50, then nothing until 11:30, with Yahoo an hour behind
  const m = market();
  const [a, z] = [ny("2027-02-10T09:50"), ny("2027-02-10T12:30")];
  const gone = (type, value, rows) => rows.filter((r) => r[0] < a || r[0] >= z);
  const now = at("2027-02-10T12:32");
  const nt = ninja(m, now, gone, { seconds: false });
  const guard = candleGuard({ now, settle: 1, waitMs: 300, outside: elsewhere(m, now, { late: 3600 }), ...mem() });
  let r = await nt.bars(guard, "minute", 5, 300);
  await guard.settled();
  r = await nt.bars(guard, "minute", 5, 300);
  assert.ok(r.guard.bad && r.guard.short && r.guard.why === "missing", JSON.stringify(r.guard));
  assert.ok(r.guard.from > a + 3600 && r.guard.to === z, "filled as far as Yahoo has it");
  assert.ok(nt.all().some(([p, q]) => p === "/bars" && q.fresh === "1"), "loaded again");
  now.add(65 * 60);
  await nt.bars(guard, "minute", 5, 300);
  await guard.settled();
  r = await nt.bars(guard, "minute", 5, 300);
  assert.ok(!r.guard.bad, JSON.stringify(r.guard));
  right(r, m, now, 5, 300, "an hour on");
  // the same, and nobody traded: Yahoo has nothing there either
  const halt = market({ quiet: (t) => t >= a && t < z });
  const later = at("2027-02-10T13:45");
  const g = candleGuard({ now: later, settle: null, outside: elsewhere(halt, later, { late: 3600 }), ...mem() });
  assert.ok(!(await ninja(halt, later).bars(g, "minute", 5, 300)).guard.bad);
});

test("the background check goes back a week with Yahoo's candles, and the second candles only three days", async () => {
  // 24 December: MNQ's candles ended two hours before the early close; four minutes missing a day ago
  const m = market();
  const now = at("2027-02-10T13:38");
  const [a, z] = [ny("2027-02-04T11:00"), ny("2027-02-04T13:00")];
  const [c, d] = [ny("2027-02-09T05:34"), ny("2027-02-09T05:38")];
  const holes = (type, value, rows) => (type !== "minute" ? rows : rows.filter((r) => !(r[0] >= a && r[0] < z) && !(r[0] >= c && r[0] + value * 60 <= d)));
  const nt = ninja(m, now, holes);
  const kept = mem();
  const guard = candleGuard({ now, settle: 1, waitMs: 300, outside: elsewhere(m, now), ...kept });
  await nt.bars(guard, "minute", 5, 300);
  await guard.settled();
  right(await nt.bars(guard, "minute", 5, 1500), m, now, 5, 1500, "5m, a week");
  right(await nt.bars(guard, "minute", 1, 2500), m, now, 1, 2500, "1m");
  const most = Math.max(...nt.asked().filter(([, q]) => q.value === "60").map(([, q]) => Number(q.count)));
  assert.ok(most <= 6000, `${most} second candles asked for`);
  // and it's there from the start next time
  const again = candleGuard({ now, settle: null, outside: elsewhere(m, now), ...kept });
  right(await nt.bars(again, "minute", 5, 1500), m, now, 5, 1500, "after a restart");
});

test("a hole in both of NinjaTrader's versions: the minute cut off with it comes from Yahoo as well", async () => {
  // 30 December, 4:33 AM Chicago: the two agree on a low 13 points too low, then lack four minutes
  const m = market();
  const now = at("2027-02-10T13:38");
  const [a, z] = [ny("2027-02-10T05:34"), ny("2027-02-10T05:38")];
  const spoil = (type, value, rows) => {
    const step = value * (type === "minute" ? 60 : 1);
    return type === "day" ? rows : rows.filter((r) => !(r[0] >= a && r[0] + step <= z)).map((r) => (r[0] < a && r[0] + step >= a ? [r[0], r[1], r[2], r[3] - 13, r[4] - 12, r[5]] : r));
  };
  const nt = ninja(m, now, spoil);
  const guard = candleGuard({ now, settle: 1, waitMs: 300, outside: elsewhere(m, now), ...mem() });
  await nt.bars(guard, "minute", 1, 300);
  await guard.settled();
  for (const [value, count] of [[1, 1500], [5, 300], [15, 100]]) right(await nt.bars(guard, "minute", value, count), m, now, value, count, `${value}m`);
  assert.deepEqual(guard.checks().map(({ market, done, yahoo }) => ({ market, done, yahoo })), [{ market: "NQ|plain", done: true, yahoo: true }]);
});

test("a chart whose feed stands still goes on from the second candles: after the close too, and with the last price standing still", async () => {
  // MGC on 31 December: every minute feed stood where it was loaded, 12:37 PM Chicago, its seconds went on
  const m = market();
  const cut = ny("2027-02-10T13:37");
  const stuck = (type, value, rows) => {
    if (type !== "minute") return rows;
    const step = value * 60;
    const at = rows.findLast((r) => r[0] < cut)?.[0];
    const upto = m.rows("minute", 1, 300, cut - 1).filter((r) => r[0] >= at && r[0] < cut);
    const part = [at, upto[0][1], Math.max(...upto.map((r) => r[2])), Math.min(...upto.map((r) => r[3])), upto.at(-1)[4], upto.reduce((n, r) => n + r[5], 0)];
    return [...rows.filter((r) => r[0] < at), ...(at + step > cut ? [part] : rows.filter((r) => r[0] === at))];
  };
  for (const [when, last] of [["17:05", undefined], ["17:05", { price: m.price(cut - 10), time: cut - 10 }], ["14:31", undefined], ["14:31", { price: m.price(cut - 10), time: cut - 10 }], ["13:52", undefined]]) {
    const now = at(`2027-02-10T${when}`);
    const nt = ninja(m, now, stuck, { last });
    const guard = candleGuard({ now, settle: null, outside: elsewhere(m, now, { late: 1800 }), ...mem() });
    for (const [value, count] of [[1, 300], [3, 200], [5, 200], [15, 100], [60, 40], [240, 15]]) {
      // (within its newest candle it takes two minutes to tell that a feed stands still)
      let r;
      for (let k = 0; k < 6; k++) {
        r = await nt.bars(guard, "minute", value, count);
        if (k < 5) now.add(30);
      }
      right(r, m, now, value, count, `${value}m at ${when}${last ? ", the last price still too" : ""}`);
      assert.ok(!r.guard.bad && !r.guard.late, JSON.stringify(r.guard));
    }
  }
  // a quiet market whose candle doesn't change isn't one that stands still
  const calm = market({ quiet: (t) => t >= cut && t < cut + 1500 });
  const now = at("2027-02-10T13:40");
  const nt = ninja(calm, now);
  const guard = candleGuard({ now, settle: null, outside: elsewhere(calm, now, { late: 1800 }), ...mem() });
  for (let k = 0; k < 20; k++) {
    for (const value of [5, 60, 240]) {
      // (after ten minutes it does say since when there was no price)
      const { since, ...g } = (await nt.bars(guard, "minute", value, 200)).guard;
      assert.deepEqual([g, since && since < cut], [{ ok: true }, k >= 7 ? true : undefined], `${value}m, look ${k}`);
    }
    now.add(60);
  }
  // nor is one whose last price changes once more after the close (a settlement)
  const m2 = market();
  for (const when of ["17:20", "17:55"]) {
    const now2 = at(`2027-02-10T${when}`);
    const asked = [];
    const nt2 = ninja(m2, now2, (type, value, rows) => (asked.push(`${type}${value}`), rows), { last: { price: m2.price(now2() / 1000 - 60), time: now2() / 1000 - 60 } });
    const g2 = candleGuard({ now: now2, settle: null, outside: elsewhere(m2, now2, { late: 1800 }), ...mem() });
    for (let k = 0; k < 5; k++) {
      assert.deepEqual((await nt2.bars(g2, "minute", 5, 200)).guard, { ok: true }, when);
      now2.add(20);
    }
    assert.ok(!asked.some((a) => a.startsWith("second")), `${when}: ${asked}`);
  }
});

test("the background check goes as far back as Yahoo's minutes do, also past seven days", async () => {
  // MNQ on 24 December, looked at on the evening of the 31st: its last hours gone from NinjaTrader's minutes
  // and its seconds, seven days and some hours ago. Yahoo's seven days are days of trading, so it had them.
  const m = market();
  const [a, z] = [ny("2027-02-03T11:00"), ny("2027-02-03T16:59")];
  const gone = (type, value, rows) => rows.filter((r) => r[0] < a || r[0] > z);
  for (const when of ["2027-02-10T20:20", "2027-02-11T20:20"]) {
    const now = at(when);
    const nt = ninja(m, now, gone);
    const guard = candleGuard({ now, settle: 1, waitMs: 300, outside: elsewhere(m, now, { most: 10000 }), ...mem() });
    await nt.bars(guard, "minute", 5, 2200);
    await guard.settled();
    for (const [value, count] of [[5, 2200], [15, 750], [60, 190]]) right(await nt.bars(guard, "minute", value, count), m, now, value, count, `${value}m on ${when}`);
  }
});

// Yahoo has no minute candles from 10:59 to 11:08 PM Chicago on most nights, for NQ, MNQ and ES.
test("ten minutes of a night that Yahoo lacks: NinjaTrader's are kept, and a delayed chart has them at every size", async () => {
  const m = market({ quiet: (t) => t >= ny("2027-02-10T00:03") && t < ny("2027-02-10T00:04") });
  const now = at("2027-02-10T13:38");
  const nights = ["2027-02-04", "2027-02-05", "2027-02-09", "2027-02-10"].map((d) => ny(`${d}T00:00`) - 60);
  const single = ny("2027-02-09T05:34");
  const outside = elsewhere(m, now, { fault: (rows) => rows.filter((r) => r[0] !== single && !nights.some((n) => r[0] >= n && r[0] < n + 600)) });
  const nt = ninja(m, now);
  const kept = mem();
  const guard = candleGuard({ now, settle: 1, waitMs: 300, outside, ...kept });
  const before = await nt.bars(guard, "minute", 5, 1400);
  await guard.settled();
  const rows = guard.fills("NQ");
  assert.equal(rows.length, 39, "ten of each night, less the minute nobody traded in; the single one isn't a hole");
  assert.deepEqual(guard.fills("ES"), []);
  const after = await nt.bars(guard, "minute", 5, 1400);
  assert.deepEqual([after.bars, after.guard], [before.bars, { ok: true }], "NinjaTrader's own chart stays as it is");
  const minutes = plain((await outside("NQ MAR27")).map((b) => [b.time, b.open, b.high, b.low, b.close, b.volume]), 60).slice(0, -1); // (its last one isn't over)
  const sized = (list, step) => {
    const out = new Map();
    for (const b of list) {
      const s = sessionStart(b.time, BAR_ANCHORS.cme);
      const time = s + Math.floor((b.time - s) / step) * step;
      const c = out.get(time);
      if (!c) out.set(time, { ...b, time });
      else Object.assign(c, { high: Math.max(c.high, b.high), low: Math.min(c.low, b.low), close: b.close, volume: c.volume + b.volume });
    }
    return [...out.values()];
  };
  const end = minutes.at(-1).time;
  const all = plain(m.rows("minute", 1, 7100, now() / 1000), 60).filter((b) => b.time >= minutes[0].time && b.time <= end && b.time !== single);
  // after a restart too, with NinjaTrader off
  const again = candleGuard({ now, settle: null, ...kept }).fills("NQ");
  for (const size of [1, 2, 3, 5, 15, 30, 60, 90, 240]) {
    const [holed, want] = [sized(minutes, size * 60), sized(all, size * 60)];
    const got = fillHoles(holed, again, size * 60);
    assert.notDeepEqual(holed, want);
    assert.deepEqual(got, want, `${size}m`);
  }
  // the contract before a rollover runs 1% away: its chart isn't touched
  const other = sized(minutes, 300).map((b) => ({ ...b, open: b.open * 0.99, high: b.high * 0.99, low: b.low * 0.99, close: b.close * 0.99 }));
  assert.equal(fillHoles(other, again, 300), other);
  assert.equal(fillHoles([], again, 300).length, 0);
});

// MNQ on 1 January 2027: a stretch to put right, second candles that take longer than a chart waits, and
// Yahoo without ten minutes of each night. `slow.on`: they're late; `fault`: on NinjaTrader's minutes.
function lateSeconds(now, { name = "NQ MAR27", up = 0, fault = (rows) => rows } = {}) {
  const m = market();
  const slow = { on: true, never: false };
  const nights = ["2026-12-29", "2026-12-30", "2026-12-31"].map((d) => ny(`${d}T00:00`) - 60);
  const [gone, spike] = [ny("2026-12-28T10:00"), ny("2026-12-31T08:03")];
  const inHole = (t) => nights.some((n) => t >= n && t < n + 600);
  const outside = elsewhere(m, now, { fault: (rows) => rows.filter((r) => !inHole(r[0])) });
  const nt = ninja(m, now, (type, value, rows) => {
    if (type !== "minute") return rows;
    const step = value * 60;
    return fault(rows.filter((r) => !(r[0] >= gone && r[0] + step <= gone + 2700)).map((r) => (r[0] <= spike && r[0] + step > spike ? [r[0], r[1], r[2] + 70, ...r.slice(3)] : r)), step);
  });
  const ask = async (p, q) => {
    if (q?.type === "second" && slow.never) throw new Error("no second candles");
    if (q?.type === "second" && slow.on) await new Promise((r) => setTimeout(r, 420));
    const j = await nt.ask(p, q);
    return j.bars ? { ...j, instrument: name, bars: j.bars.map(([t, o, h, l, c, v]) => [t, o + up, h + up, l + up, c + up, v]) } : j;
  };
  const look = async (guard, value, count) => {
    const q = { root: "NQ", type: "minute", value: String(value), count: String(count), merge: "plain" };
    return guard.check(await ask("/bars", q), q, ask);
  };
  const want = (value, count) => plain(m.rows("minute", value, count, now() / 1000), value * 60).map((b) => [b.time, b.high, b.low]);
  const got = (r, value) => plain(r.bars, value * 60).map((b) => [b.time, b.high, b.low]);
  const known = { NQ: [[gone, spike + 60]] };
  return { m, slow, outside, look, want, got, known, nights, inHole };
}

test("second candles that come late: no candle of NinjaTrader's goes missing where Yahoo has none, and the chart stays as it is", async () => {
  for (const [value, count] of [[1, 4500], [5, 1000], [15, 330], [60, 84]]) {
    const now = at("2026-12-31T10:20");
    const x = lateSeconds(now);
    const store = mem();
    store.save(x.known);
    const guard = candleGuard({ now, settle: null, waitMs: 120, outside: x.outside, ...store });
    const first = await x.look(guard, value, count);
    assert.deepEqual(x.got(first, value).map((b) => b[0]), x.want(value, count).map((b) => b[0]), `${value}m: every candle is there without the second candles`);
    assert.ok(!first.guard.bad);
    assert.deepEqual(x.got(first, value).filter((b) => !x.inHole(b[0])), x.want(value, count).filter((b) => !x.inHole(b[0])), `${value}m: and right`);
    await new Promise((r) => setTimeout(r, 300));
    // they're in: the chart hears of it once, and from then on a slow answer changes nothing
    x.slow.on = false;
    const second = await x.look(guard, value, count);
    assert.notEqual(second.guard.rev, first.guard.rev, `${value}m: an open chart loads its candles again`);
    assert.deepEqual(x.got(second, value), x.want(value, count));
    x.slow.on = true;
    for (let k = 0; k < 3; k++) {
      const r = await x.look(guard, value, count);
      assert.deepEqual(r.bars, second.bars, `${value}m: slow again, the same candles`);
      assert.equal(r.guard.rev, second.guard.rev, `${value}m: and nothing to load again for`);
      await new Promise((r) => setTimeout(r, 200));
    }
    x.slow.never = true;
    assert.deepEqual((await x.look(guard, value, count)).bars, second.bars, `${value}m: and without any`);
  }
});

test("the second candles stop coming: the past stays right; wrong up to now, alerts wait after a minute", async () => {
  // a stretch that's over, ten minutes on: the newest candles are NinjaTrader's own
  for (const [value, count] of [[1, 4500], [5, 1000], [60, 84]]) {
    const now = at("2026-12-31T10:20");
    const x = lateSeconds(now);
    const store = mem();
    store.save(x.known);
    x.slow.on = false;
    const guard = candleGuard({ now, settle: null, waitMs: 120, outside: x.outside, ...store });
    await x.look(guard, value, count);
    x.slow.never = true;
    for (const more of [30, 600, 3600]) {
      now.add(more);
      const r = await x.look(guard, value, count);
      assert.deepEqual(x.got(r, value), x.want(value, count), `${value}m, ${more} s later`);
      assert.ok(!r.guard.bad, `${value}m, ${more} s later`);
    }
  }
  // as on 31 December: every new trade goes into a candle hours ahead
  const now = at("2026-12-31T13:02");
  const spoil = (type, value, rows) => {
    if (type !== "minute") return rows;
    const step = value * 60;
    const good = rows.filter((r) => r[0] + step <= ny("2026-12-31T11:00"));
    return [...good, [ny("2026-12-31T16:00"), good.at(-1)[4], 28031, 27558, rows.at(-1)[4], 41552]];
  };
  const nt = ninja(market(), now, spoil);
  let gone = false;
  const ask = async (p, q) => {
    if (gone && q?.type === "second") throw new Error("no second candles");
    return nt.ask(p, q);
  };
  const q = { root: "NQ", type: "minute", value: "5", count: "400", merge: "plain" };
  const guard = candleGuard({ now, settle: null, waitMs: 120, ...mem() });
  const look = async () => guard.check(await ask("/bars", q), q, ask);
  const first = await look();
  assert.ok(first.guard.fixed && !first.guard.bad);
  gone = true;
  now.add(30);
  const soon = await look();
  assert.ok(!soon.guard.bad, "half a minute without them is no reason to worry");
  assert.deepEqual(soon.bars.map((b) => b[0]), first.bars.map((b) => b[0]));
  now.add(60);
  const later = await look();
  assert.ok(later.guard.bad, "what traded since isn't known");
  assert.ok(later.bars.every((b) => b[0] <= now() / 1000 && b[2] < 28031), "and nothing impossible on the chart");
  gone = false;
  now.add(61);
  assert.ok(!(await look()).guard.bad, "right again once they come");
});

test("where Yahoo has no minutes, a candle of NinjaTrader's that can't be right doesn't stay", async () => {
  const now = at("2026-12-31T10:20");
  const off = ny("2026-12-30T00:03");
  const x = lateSeconds(now, { fault: (rows, step) => rows.map((r) => (r[0] <= off && r[0] + step > off ? [r[0], r[1], r[2] + 150, ...r.slice(3)] : r)) });
  const store = mem();
  store.save(x.known);
  const r = await x.look(candleGuard({ now, settle: null, waitMs: 120, outside: x.outside, ...store }), 1, 4500);
  const gone = x.want(1, 4500).map((b) => b[0]).filter((t) => !r.bars.some((b) => b[0] === t));
  assert.deepEqual(gone, [off]);
});

test("after a restart a chart is right from its first look, and not with another contract's prices", async () => {
  const now = at("2026-12-31T10:20");
  const store = mem();
  const x = lateSeconds(now);
  store.save(x.known);
  x.slow.on = false;
  const guard = candleGuard({ now, settle: 1, waitMs: 120, outside: x.outside, ...store });
  await x.look(guard, 5, 1000);
  await guard.settled();
  assert.deepEqual(x.got(await x.look(guard, 5, 1000), 5), x.want(5, 1000));
  assert.equal(store.settledAs.get("NQ|plain").name, "NQ MAR27");
  // started again, with NinjaTrader slow and Yahoo out of reach
  now.add(300);
  x.slow.on = true;
  for (const [value, count] of [[5, 1000], [1, 4500], [60, 80]]) {
    const r = await x.look(candleGuard({ now, settle: null, waitMs: 120, outside: async () => null, ...store }), value, count);
    assert.deepEqual(x.got(r, value), x.want(value, count), `${value}m`);
    assert.equal(r.guard.ok, true);
  }
  // the same hours on the next contract, 250 points higher: nothing of the one before is put in
  store.save({});
  const next = lateSeconds(now, { name: "NQ JUN27", up: 250 });
  next.slow.never = true;
  const r = await next.look(candleGuard({ now, settle: null, waitMs: 120, outside: async () => null, ...store }), 5, 1000);
  const low = Math.min(...next.want(5, 1000).map((b) => b[2]));
  assert.ok(r.bars.length > 900 && r.bars.every((b) => b[3] >= low + 249), "no candle of the contract before");
  // made-up prices of the demo bridge are never kept
  const demo = mem();
  const g = candleGuard({ now, settle: 1, waitMs: 120, outside: async () => null, ...demo });
  const nt = ninja(market(), now);
  const ask = async (p, q) => ({ ...(await nt.ask(p, q)), demo: true });
  const q = { root: "NQ", type: "minute", value: "5", count: "500", merge: "plain" };
  await g.check(await ask("/bars", q), q, ask);
  await g.settled();
  assert.equal(demo.settledAs.size, 0);
});

test("an add-on that sends nothing, loaded before NinjaTrader was ready: it's asked to load it again", async () => {
  const now = at("2027-02-10T14:00");
  const m = market();
  const nt = ninja(m, now);
  let ready = false;
  const fresh = [];
  const ask = async (p, q) => {
    if (p === "/bars" && q.fresh) fresh.push((ready = true));
    return p === "/bars" && !ready ? { instrument: "NQ MAR27", loaded: 1, bars: [] } : nt.ask(p, q);
  };
  const params = { root: "NQ", type: "minute", value: "5", count: "300", merge: "plain" };
  const guard = candleGuard({ now, settle: null, waitMs: 300, ...mem() });
  const r = await guard.check(await ask("/bars", params), params, ask);
  assert.equal(r.bars.length, 300);
  assert.equal(fresh.length, 1);
  // one that stays empty isn't loaded over and over
  let n = 0;
  const none = async (p, q) => (q.fresh && n++, { instrument: "XX MAR27", loaded: 1, bars: [] });
  for (let k = 0; k < 20; k++) assert.equal((await guard.check(await none("/bars", { ...params, root: "XX" }), { ...params, root: "XX" }, none)).bars.length, 0);
  assert.equal(n, 1);
});

test("the background check lets the charts that wait for their history go first", async () => {
  const now = at("2027-02-10T14:00");
  const m = market();
  const nt = ninja(m, now);
  let go;
  const busy = new Promise((r) => (go = r));
  const outside = elsewhere(m, now);
  const guard = candleGuard({ now, settle: 1, waitMs: 300, outside, calm: () => busy, ...mem() });
  await nt.bars(guard, "minute", 5, 300);
  await new Promise((r) => setTimeout(r, 100));
  const before = nt.all().filter(([p]) => p === "/bars").length;
  assert.equal(before, 1, "only the chart's own");
  go();
  await guard.settled();
  assert.ok(nt.all().filter(([p]) => p === "/bars").length > 1);
  assert.equal(guard.checks()[0].yahoo, true);
});
