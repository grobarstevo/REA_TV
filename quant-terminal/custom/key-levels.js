// Key Levels, rewritten from my TradingView script by SpacemanBTC ("Key Levels SpacemanBTC IDWM",
// V13.1, base code by sbtnc). Horizontal lines from where each level formed to 30 bars past the
// latest bar, named at their right end: the 4-hour, daily, weekly, monthly, quarterly and yearly
// opens, the previous period's high, low and middle, the Monday range, and the London, New York
// and Asia session ranges. Levels at exactly the same price share one name ("Weekly Open / Daily
// Open"), like the script's "Merge Levels".
//
// The script reads each level from that timeframe's own candles (request.security). Here a level
// comes from the chart's bars where the chart holds that whole period, and from the symbol's daily
// bars (loaded once in the background) further back, so the monthly, quarterly and yearly levels
// work on a 5-minute chart too. A period the data doesn't reach back to the start of is left out
// rather than drawn at a wrong price. On CME futures a day is the trading session (6pm to 5pm New
// York), a week starts on Sunday evening, and "Monday" is that first session.
//
// My settings are the defaults: Standard display, merge on, distance 30, medium text, small solid
// lines; daily open; Monday range and middle; weekly, monthly open, previous high/low and middle;
// quarterly open and middle; yearly open and middle; 4-hour and sessions off.
//
// Not carried over: the colour pickers (the colours are the script's, below) and the session
// time boxes (London 08:00-16:00, New York 14:00-21:00, Asia 00:00-09:00 in the exchange's time
// zone, as in the script; Chicago on CME futures, UTC elsewhere).
const YN = ["Yes", "No"];
const COLORS = {
  daily: "#08bcd4",
  monday: "#ffffff",
  weekly: "#fffcbc",
  monthly: "#08d48c",
  yearly: "#FF5252", // color.red
  quarterly: "#FF5252",
  intra: "#FF9800", // color.orange
  session: "#ffffff",
};
const SESSIONS = {
  london: [8 * 60, 16 * 60],
  ny: [14 * 60, 21 * 60],
  asia: [0, 9 * 60],
};
const g = (group) => (x) => ({ ...x, group });
const display = g("Display");
const intra = g("4H");
const daily = g("Daily");
const monday = g("Monday Range");
const weekly = g("Weekly");
const monthly = g("Monthly");
const quarterly = g("Quarterly");
const yearly = g("Yearly");
const fx = g("FX Sessions");
const yes = (v) => v === "Yes";

export default {
  name: "Key Levels SpacemanBTC IDWM",
  overlay: true,
  dailyBars: true, // the chart passes the symbol's daily bars (ta.dailyBars())
  inputs: [
    display({ key: "displayStyle", label: "Display style", type: "select", options: ["Standard", "Right Anchored"], default: "Standard" }),
    display({ key: "merge", label: "Merge levels", type: "select", options: YN, default: "Yes" }),
    display({ key: "distance", label: "Distance", type: "int", default: 30, min: 5, max: 500 }),
    display({ key: "anchorDistance", label: "Anchor distance", type: "int", default: 250, min: 5, max: 500 }),
    display({ key: "textSize", label: "Text size", type: "select", options: ["Small", "Medium", "Large"], default: "Medium" }),
    display({ key: "lineWidth", label: "Line width", type: "select", options: ["Small", "Medium", "Large"], default: "Small" }),
    display({ key: "lineStyle", label: "Line style", type: "select", options: ["Solid", "Dashed", "Dotted"], default: "Solid" }),
    display({ key: "globalShort", label: "Global text shorthand", type: "select", options: YN, default: "No" }),
    intra({ key: "intraOpen", label: "4H open", type: "select", options: YN, default: "No" }),
    intra({ key: "intraRange", label: "4H prev H/L", type: "select", options: YN, default: "No" }),
    intra({ key: "intraMid", label: "4H prev mid", type: "select", options: YN, default: "No" }),
    intra({ key: "intraShort", label: "4H shorthand", type: "select", options: YN, default: "No" }),
    daily({ key: "dailyOpen", label: "Daily open", type: "select", options: YN, default: "Yes" }),
    daily({ key: "dailyRange", label: "Daily prev H/L", type: "select", options: YN, default: "No" }),
    daily({ key: "dailyMid", label: "Daily prev mid", type: "select", options: YN, default: "No" }),
    daily({ key: "dailyShort", label: "Daily shorthand", type: "select", options: YN, default: "No" }),
    monday({ key: "mondayRange", label: "Monday range", type: "select", options: YN, default: "Yes" }),
    monday({ key: "mondayMid", label: "Monday mid", type: "select", options: YN, default: "Yes" }),
    monday({ key: "mondayShort", label: "Monday shorthand", type: "select", options: YN, default: "No" }),
    weekly({ key: "weeklyOpen", label: "Weekly open", type: "select", options: YN, default: "Yes" }),
    weekly({ key: "weeklyRange", label: "Weekly prev H/L", type: "select", options: YN, default: "Yes" }),
    weekly({ key: "weeklyMid", label: "Weekly prev mid", type: "select", options: YN, default: "Yes" }),
    weekly({ key: "weeklyShort", label: "Weekly shorthand", type: "select", options: YN, default: "No" }),
    monthly({ key: "monthlyOpen", label: "Monthly open", type: "select", options: YN, default: "Yes" }),
    monthly({ key: "monthlyRange", label: "Monthly prev H/L", type: "select", options: YN, default: "Yes" }),
    monthly({ key: "monthlyMid", label: "Monthly prev mid", type: "select", options: YN, default: "Yes" }),
    monthly({ key: "monthlyShort", label: "Monthly shorthand", type: "select", options: YN, default: "No" }),
    quarterly({ key: "quarterlyOpen", label: "Quarterly open", type: "select", options: YN, default: "Yes" }),
    quarterly({ key: "quarterlyRange", label: "Quarterly prev H/L", type: "select", options: YN, default: "No" }),
    quarterly({ key: "quarterlyMid", label: "Quarterly prev mid", type: "select", options: YN, default: "Yes" }),
    quarterly({ key: "quarterlyShort", label: "Quarterly shorthand", type: "select", options: YN, default: "No" }),
    yearly({ key: "yearlyOpen", label: "Yearly open", type: "select", options: YN, default: "Yes" }),
    yearly({ key: "yearlyRange", label: "Yearly current H/L", type: "select", options: YN, default: "No" }),
    yearly({ key: "yearlyMid", label: "Yearly mid", type: "select", options: YN, default: "Yes" }),
    yearly({ key: "yearlyShort", label: "Yearly shorthand", type: "select", options: YN, default: "No" }),
    fx({ key: "london", label: "London range", type: "select", options: YN, default: "No" }),
    fx({ key: "newYork", label: "New York range", type: "select", options: YN, default: "No" }),
    fx({ key: "asia", label: "Asia range", type: "select", options: YN, default: "No" }),
    fx({ key: "sessionShort", label: "Sessions shorthand", type: "select", options: YN, default: "No" }),
  ],
  // hidden: no line of its own, but alerts can use it ("price crossing the daily open")
  outputs: [{ key: "dayOpen", label: "Daily open", kind: "line", color: "#08bcd4", hidden: true }],
  calc(bars, p, ta) {
    const n = bars.length;
    if (n < 2) return { dayOpen: bars.map(() => NaN) };
    const info = ta.chartInfo(bars);
    const tf = info.tfSeconds || bars[n - 1].time - bars[n - 2].time || 60;
    const last = bars[n - 1].time;
    const short = (own) => yes(p.globalShort) || yes(own);
    const text = (own, abbr, full) => (short(own) ? abbr : full);

    // ---- the data: days (or the chart's own bars on a daily or longer chart) ----
    const dayKey = (t) => ta.periodKey(t, "day");
    const units = tf >= 86400 ? bars.map((b) => unit(b, dayKey(b.time))) : dayUnits(bars, ta.dailyBars(), dayKey);
    const quarterKey = (t) => {
      const [y, m] = ta.periodKey(t, "month").split("-");
      return `${y}-q${Math.floor(+m / 3)}`;
    };
    // Each period's candles, oldest first. The first is never used: the data may start part-way
    // through it. So "current" needs two periods and "previous" three.
    const periods = {
      day: tf <= 86400 ? group(units, dayKey) : [],
      week: tf <= 604800 ? group(units, (t) => ta.periodKey(t, "week")) : [],
      month: tf <= 2678400 ? group(units, (t) => ta.periodKey(t, "month")) : [],
      quarter: group(units, quarterKey),
      year: group(units, (t) => ta.periodKey(t, "year")),
      h4: tf < 14400 ? group(bars.map((b) => unit(b)), (t) => ta.periodKey(t, "4h")) : [],
    };
    const cur = (list) => (list.length >= 2 ? list[list.length - 1] : null);
    const prev = (list) => (list.length >= 3 ? list[list.length - 2] : null);

    // ---- the levels, in the script's order (it decides which name comes first when two merge) ----
    const levels = [];
    const add = (on, price, from, label, color) => {
      if (on && Number.isFinite(price) && price !== 0 && Number.isFinite(from)) levels.push({ price, from, label, color });
    };

    // FX sessions, from the chart's bars as in the script (its odd bits kept: the low starts from the
    // close of the bar after the last session, and the open is only known once a session has begun on the chart)
    if (tf < 86400) {
      const local = /^CME:/.test(info.symbol) ? (t) => t + nyOffsetGuess(t) - 3600 : (t) => t;
      const st = sessionsOf(bars, local);
      const sh = p.sessionShort;
      add(yes(p.london), st.london.high, st.london.time, text(sh, "Lon-H", "London High"), COLORS.session);
      add(yes(p.london), st.london.low, st.london.time, text(sh, "Lon-L", "London Low"), COLORS.session);
      add(yes(p.london), st.london.open, st.london.time, text(sh, "Lon-O", "London Open"), COLORS.session);
      add(yes(p.newYork), st.ny.high, st.ny.time, text(sh, "NY-H", "New York High"), COLORS.session);
      add(yes(p.newYork), st.ny.low, st.ny.time, text(sh, "NY-L", "New York Low"), COLORS.session);
      add(yes(p.newYork), st.ny.open, st.ny.time, text(sh, "NY-O", "New York Open"), COLORS.session);
      add(yes(p.asia), st.asia.high, st.asia.time, text(sh, "AS-H", "Asia High"), COLORS.session);
      add(yes(p.asia), st.asia.low, st.asia.time, text(sh, "AS-L", "Asia Low"), COLORS.session);
      add(yes(p.asia), st.asia.open, st.asia.time, text(sh, "AS-O", "Asia Open"), COLORS.session);
    }

    // open, then the previous period's high, low and middle (the middle line starts where the high's does)
    const block = (now, before, { open, range, mid, own, names, color }) => {
      if (now) add(yes(open), now.o, now.t, text(own, names[0], names[1]), color);
      if (!before) return;
      add(yes(range), before.h, before.t, text(own, names[2], names[3]), color);
      add(yes(range), before.l, before.t, text(own, names[4], names[5]), color);
      add(yes(mid), (before.h + before.l) / 2, before.t, text(own, names[6], names[7]), color);
    };

    // 4-hour
    block(cur(periods.h4), prev(periods.h4), {
      open: p.intraOpen, range: p.intraRange, mid: p.intraMid, own: p.intraShort, color: COLORS.intra,
      names: ["4H-O", "4H Open", "P-4H-H", "Prev 4H High", "P-4H-L", "Prev 4H Low", "P-4H-M", "Prev 4H Mid"],
    });

    // Monday range: the week's first session
    const week = cur(periods.week);
    if (week && tf <= 86400) {
      const m = week.units[0];
      const sh = p.mondayShort;
      add(yes(p.mondayRange), m.h, m.t, text(sh, "MDAY-H", "Monday High"), COLORS.monday);
      add(yes(p.mondayRange), m.l, m.t, text(sh, "MDAY-L", "Monday Low"), COLORS.monday);
      add(yes(p.mondayMid), (m.h + m.l) / 2, m.t, text(sh, "MDAY-M", "Monday Mid"), COLORS.monday);
    }

    block(cur(periods.day), prev(periods.day), {
      open: p.dailyOpen, range: p.dailyRange, mid: p.dailyMid, own: p.dailyShort, color: COLORS.daily,
      names: ["DO", "Daily Open", "PDH", "Prev Day High", "PDL", "Prev Day Low", "PDM", "Prev Day Mid"],
    });
    block(cur(periods.week), prev(periods.week), {
      open: p.weeklyOpen, range: p.weeklyRange, mid: p.weeklyMid, own: p.weeklyShort, color: COLORS.weekly,
      names: ["WO", "Weekly Open", "PWH", "Prev Week High", "PWL", "Prev Week Low", "PWM", "Prev Week Mid"],
    });

    // Yearly: the script's order is low, high, open, mid, and all four are this year's
    const year = cur(periods.year);
    if (year) {
      const sh = p.yearlyShort;
      add(yes(p.yearlyRange), year.l, year.t, text(sh, "CYL", "Current Year Low"), COLORS.yearly);
      add(yes(p.yearlyRange), year.h, year.t, text(sh, "CYH", "Current Year High"), COLORS.yearly);
      add(yes(p.yearlyOpen), year.o, year.t, text(sh, "YO", "Yearly Open"), COLORS.yearly);
      add(yes(p.yearlyMid), (year.h + year.l) / 2, year.t, text(sh, "CYM", "Current Year Mid"), COLORS.yearly);
    }

    block(cur(periods.quarter), prev(periods.quarter), {
      open: p.quarterlyOpen, range: p.quarterlyRange, mid: p.quarterlyMid, own: p.quarterlyShort, color: COLORS.quarterly,
      names: ["QO", "Quarterly Open", "PQH", "Prev Quarter High", "PQL", "Prev Quarter Low", "PQM", "Prev Quarter Mid"],
    });

    // Monthly: the script's order is low, high, mid, then open
    const month = cur(periods.month),
      pm = prev(periods.month);
    {
      const sh = p.monthlyShort;
      if (pm) {
        add(yes(p.monthlyRange), pm.l, pm.t, text(sh, "PML", "Prev Month Low"), COLORS.monthly);
        add(yes(p.monthlyRange), pm.h, pm.t, text(sh, "PMH", "Prev Month High"), COLORS.monthly);
        add(yes(p.monthlyMid), (pm.h + pm.l) / 2, pm.t, text(sh, "PMM", "Prev Month Mid"), COLORS.monthly);
      }
      if (month) add(yes(p.monthlyOpen), month.o, month.t, text(sh, "MO", "Monthly Open"), COLORS.monthly);
    }

    // ---- drawing ----
    const right = last + tf * p.distance;
    const anchored = p.displayStyle === "Right Anchored";
    const width = { Small: 1, Medium: 2, Large: 3 }[p.lineWidth] || 1;
    const style = String(p.lineStyle || "Solid").toLowerCase();
    const size = { Small: "small", Medium: "normal", Large: "large" }[p.textSize] || "normal";
    const lines = [],
      labels = [];
    const named = []; // labels by price, for merging
    for (const lv of levels) {
      lines.push({ from: anchored ? last + tf * p.anchorDistance : lv.from, p1: lv.price, to: right, p2: lv.price, color: lv.color, width, style });
      const label = { time: right, price: lv.price, text: lv.label, color: lv.color, position: "center", size };
      const same = yes(p.merge) ? named.find((x) => x.price === lv.price) : null;
      if (same) {
        same.text = `${label.text} / ${same.text}`;
        same.color = lv.color;
      } else {
        named.push(label);
        labels.push(label);
      }
    }
    // each bar's trading-day open, from the chart (NaN on the first day, which may be cut short)
    const dayOpen = new Array(n).fill(NaN);
    if (tf < 86400) {
      let key = dayKey(bars[0].time),
        open = NaN;
      for (let i = 0; i < n; i++) {
        const k = dayKey(bars[i].time);
        if (k !== key) {
          key = k;
          open = bars[i].open;
        }
        dayOpen[i] = open;
      }
    } else for (let i = 0; i < n; i++) dayOpen[i] = bars[i].open;
    return { dayOpen, shapes: { lines, labels } };
  },
};

function unit(b, key) {
  return { key, t: b.time, o: b.open, h: b.high, l: b.low, c: b.close };
}

// Consecutive units with the same key, as one candle each.
function group(units, keyOf) {
  const out = [];
  for (const u of units) {
    const k = keyOf(u.t);
    const g = out[out.length - 1];
    if (g && g.key === k) {
      if (u.h > g.h) g.h = u.h;
      if (u.l < g.l) g.l = u.l;
      g.c = u.c;
      g.units.push(u);
    } else out.push({ key: k, t: u.t, o: u.o, h: u.h, l: u.l, c: u.c, units: [u] });
  }
  return out;
}

// The chart's bars as trading days, with the symbol's daily bars before them. The chart's first
// day may be cut short, so it takes its open (and any wider high or low) from that day's daily bar.
function dayUnits(bars, daily, dayKey) {
  const days = [];
  for (const b of bars) {
    const k = dayKey(b.time);
    const d = days[days.length - 1];
    if (d && d.key === k) {
      if (b.high > d.h) d.h = b.high;
      if (b.low < d.l) d.l = b.low;
      d.c = b.close;
    } else days.push(unit(b, k));
  }
  if (!daily?.length || !days.length) return days;
  const first = days[0];
  const older = [];
  for (const b of daily) {
    if (![b.open, b.high, b.low, b.close].every(Number.isFinite)) continue;
    const k = dayKey(b.time);
    if (k === first.key) {
      first.o = b.open;
      first.h = Math.max(first.h, b.high);
      first.l = Math.min(first.l, b.low);
      first.t = Math.min(first.t, b.time);
    } else if (b.time < first.t) older.push(unit(b, k));
  }
  return [...older, ...days];
}

// New York's offset from UTC (daylight saving from the second Sunday in March to the first in November).
function nyOffsetGuess(t) {
  const y = new Date(t * 1000).getUTCFullYear();
  const sunday = (month, nth) => {
    const first = new Date(Date.UTC(y, month, 1)).getUTCDay();
    return 1 + ((7 - first) % 7) + 7 * (nth - 1);
  };
  const start = Date.UTC(y, 2, sunday(2, 2), 7) / 1000,
    end = Date.UTC(y, 10, sunday(10, 1), 6) / 1000;
  return t >= start && t < end ? -4 * 3600 : -5 * 3600;
}

// The London, New York and Asia session ranges, worked out bar by bar as the script does.
function sessionsOf(bars, local) {
  const out = {};
  for (const [name, [from, to]] of Object.entries(SESSIONS)) {
    let hi = 0,
      lo = bars[0].close,
      time = bars[0].time,
      fh = 0,
      fl = 0,
      fo = 0,
      waiting = false; // the script's "one…false": true between sessions
    for (const b of bars) {
      const minute = Math.floor((((local(b.time) % 86400) + 86400) % 86400) / 60);
      const inside = from <= to ? minute >= from && minute < to : minute >= from || minute < to;
      if (inside) {
        if (b.high > hi) hi = b.high;
        if (b.low < lo) lo = b.low;
        if (waiting) {
          time = b.time;
          fo = b.open;
        }
        fh = hi;
        fl = lo;
        waiting = false;
      } else {
        if (!waiting) {
          fh = hi;
          fl = lo;
          waiting = true;
        }
        hi = 0;
        lo = b.close;
      }
    }
    out[name] = { high: fh, low: fl, open: fo, time };
  }
  return out;
}
