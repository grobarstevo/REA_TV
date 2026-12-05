// Micha.Stocks Custom Watermark, rewritten from my TradingView script. Large faint text in a corner
// of the chart: the symbol and timeframe ("NQ1!, 5m"), whether price is above or below the daily
// 150-day moving average, and (off by default) the daily ATR(14) with its size as a % of price,
// marked green, yellow (3% or more) or red (6% or more).
//
// The daily average and ATR come from the symbol's daily bars, today's included as it trades, so
// they stay the same on any intraday timeframe, as in the script (request.security "D"). On a
// weekly or monthly chart those two rows are left out.
//
// Not carried over: the company name, market cap, industry and sector, and days until earnings.
// The app has no source for them (and on a futures chart TradingView has none either).
//
// My settings are the defaults: top left, no offset, huge text in the script's grey, symbol and
// timeframe on, ATR off, daily 150 MA on.
const YN = ["Yes", "No"];
const yes = (v) => v === "Yes";
const TEXT = "rgba(164,167,180,0.7)"; // color.rgb(164, 167, 180, 30)
const fmt2 = (x) => String(+x.toFixed(2)); // str.tostring(x, "#.##")

export default {
  name: "Micha.Stocks Custom Watermark",
  overlay: true,
  dailyBars: true, // the chart passes the symbol's daily bars (ta.dailyBars())
  inputs: [
    { key: "yPos", label: "Watermark vertical location", type: "select", options: ["Top", "Middle", "Bottom"], default: "Top", group: "Position" },
    { key: "xPos", label: "Watermark horizontal location", type: "select", options: ["Left", "Center", "Right"], default: "Left", group: "Position" },
    { key: "offsetY", label: "Vertical offset (%)", type: "int", default: 0, min: 0, max: 100, group: "Position" },
    { key: "size", label: "Text size", type: "select", options: ["Huge", "Large", "Normal", "Small"], default: "Huge", group: "Style" },
    { key: "symTime", label: "Symbol & time frame", type: "select", options: YN, default: "Yes", group: "Data" },
    { key: "showATR", label: "Show ATR (14-day) & %", type: "select", options: YN, default: "No", group: "Data" },
    { key: "showMA", label: "Show daily moving average position", type: "select", options: YN, default: "Yes", group: "Data" },
    { key: "maPeriod", label: "Moving average period (daily)", type: "int", default: 150, min: 1, max: 500, group: "Data" },
    { key: "atrRed", label: "ATR red threshold (%)", type: "float", default: 6, min: 0, group: "Thresholds" },
    { key: "atrYellow", label: "ATR yellow threshold (%)", type: "float", default: 3, min: 0, group: "Thresholds" },
  ],
  // hidden: the daily moving average as it stood on each bar (today's close so far included), for alerts
  outputs: [{ key: "dailyMA", label: "Daily MA", kind: "line", color: "#a4a7b4", hidden: true }],
  calc(bars, p, ta) {
    const n = bars.length;
    const dailyMA = new Array(n).fill(NaN);
    if (!n) return { dailyMA };
    const info = ta.chartInfo(bars);
    const tf = info.tfSeconds || (n > 1 ? bars[1].time - bars[0].time : 86400);

    // the daily candles: the symbol's daily bars, with today's (and the chart's other days) from the chart
    const dayKey = (t) => ta.periodKey(t, "day");
    let days = null,
      dayOf = null; // the chart bar's day, as an index into days
    if (tf < 86400) {
      days = dayUnits(bars, ta.dailyBars(), dayKey);
      const index = new Map(days.map((d, j) => [d.key, j]));
      dayOf = (i) => index.get(dayKey(bars[i].time));
    } else if (tf === 86400) {
      days = bars.map((b) => ({ o: b.open, h: b.high, l: b.low, c: b.close }));
      dayOf = (i) => i;
    }

    const len = p.maPeriod;
    if (days) {
      // each bar's MA: the previous len-1 daily closes and this bar's close as today's
      const sum = [0];
      for (const d of days) sum.push(sum[sum.length - 1] + d.c);
      for (let i = 0; i < n; i++) {
        const j = dayOf(i);
        if (j == null || j < len - 1) continue;
        dailyMA[i] = (sum[j] - sum[j - len + 1] + bars[i].close) / len;
      }
    }

    const rows = [];
    const size = String(p.size).toLowerCase();
    const row = (text) => rows.push([{ text, color: TEXT, size, align: "left" }]);
    if (yes(p.symTime)) row(`${String(info.symbol || "").split(":").pop() || "—"}, ${tfName(tf)}`);
    if (yes(p.showATR) && days && days.length > 14) {
      const atr = ta.atr(days.map((d) => ({ high: d.h, low: d.l, close: d.c })), 14).at(-1);
      const close = days[days.length - 1].c;
      if (Number.isFinite(atr) && close) {
        const pct = (atr / close) * 100;
        const mark = pct >= p.atrRed ? "🔴" : pct >= p.atrYellow ? "🟡" : "🟢";
        row(`ATR (Daily): ${fmt2(atr)} (${fmt2(pct)}%) ${mark}`);
      }
    }
    const ma = dailyMA[n - 1];
    if (yes(p.showMA) && Number.isFinite(ma))
      row(bars[n - 1].close > ma ? `Above Daily ${len} MA 🟢` : `Below Daily ${len} MA 🔴`);

    const out = { dailyMA };
    if (rows.length)
      out.panel = { position: `${p.yPos}_${p.xPos}`.toLowerCase(), plain: true, offsetY: p.offsetY, rows };
    return out;
  },
};

// The script's timeframe text: 1D, 1W, 1M, hours as "4H" (whole hours, rounded down) and minutes as "5m".
function tfName(s) {
  if (s >= 2419200) return "1M";
  if (s >= 604800) return s === 604800 ? "1W" : `${Math.round(s / 604800)}W`;
  if (s >= 86400) return s === 86400 ? "1D" : `${Math.round(s / 86400)}D`;
  if (s < 60) return `${s}S`;
  const m = Math.round(s / 60);
  return Math.floor(m / 60) > 0 ? `${Math.floor(m / 60)}H` : `${m}m`;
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
    } else days.push({ key: k, t: b.time, o: b.open, h: b.high, l: b.low, c: b.close });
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
    } else if (b.time < first.t) older.push({ key: k, t: b.time, o: b.open, h: b.high, l: b.low, c: b.close });
  }
  return [...older, ...days];
}
