// One chart: candles + volume + any number of indicators, drawings, compare symbols, replay and live data.
import { api, fmtPrice, esc, ticker, exchange } from "./api.js";
import { BY_ID, compute, periodKey, withSession } from "../lib/indicators.js";
import { sessionOf, wallTime, anchorOf, barEnd, hoursOf, isMarketOpen, nextOpen, oldBy, stoppedSince } from "../lib/sessions.js";
import {
  parseTf,
  isIntraday,
  heikinAshi,
  renko,
  lineBreak,
  rangeBars,
  kagi,
  pointFigure,
} from "../lib/series.js";
import { DrawingLayer, TOOL_BY_ID, constrain45, snapToOHLC } from "./drawings.js";
import { VolumeProfile, SessionVolumeProfile, RangeVolumeProfile } from "./volume-profile.js";
import { PowerOfThree } from "./po3.js";
import { IndicatorShapes, IndicatorFills } from "./shapes.js";
import { ChartExtras, bindHold } from "./extras.js";
import { LabelLayer } from "./labels.js";
import { indicatorNames, settingsOf } from "../lib/names.js";
import { chartLook, textOn } from "../lib/look.js";
import { RoundTicks, tickLabels } from "../lib/ticks.js";

const LW = window.LightweightCharts;

export const CHART_TYPES = [
  ["candles", "Candles"],
  ["hollow", "Hollow candles"],
  ["bars", "Bars"],
  ["heikin", "Heikin Ashi"],
  ["line", "Line"],
  ["linemarkers", "Line with markers"],
  ["step", "Step line"],
  ["area", "Area"],
  ["baseline", "Baseline"],
  ["columns", "Columns"],
  ["renko", "Renko"],
  ["linebreak", "Line break"],
  ["range", "Range bars"],
  ["kagi", "Kagi"],
  ["pnf", "Point & figure"],
];
// Chart types built from price alone, with no meaningful volume per bar.
const PRICE_ONLY = ["renko", "linebreak", "kagi", "pnf"];
const BINANCE_WS_TF = {
  "1s": "1s",
  "1m": "1m",
  "3m": "3m",
  "5m": "5m",
  "15m": "15m",
  "30m": "30m",
  "1h": "1h",
  "2h": "2h",
  "4h": "4h",
  "6h": "6h",
  "8h": "8h",
  "12h": "12h",
  "1D": "1d",
  "3D": "3d",
  "1W": "1w",
  "1M": "1M",
};
const ICON = {
  gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/></svg>',
  eye: '<svg viewBox="0 0 24 24"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  up: '<svg viewBox="0 0 24 24"><path d="M6 15l6-6 6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>',
  reload: '<svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5"/></svg>',
};
const css = (name) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim();
let uidSeq = 0;
export const newUid = () =>
  `i${Date.now().toString(36)}${(uidSeq++).toString(36)}`;

// A chart line can't skip a blank point: it joins the neighbours. A segment takes the colour of
// the point it starts from, so hiding a gap means making the point before it transparent and
// parking the gap's points (invisibly) at the next real value.
const CLEAR = "rgba(0,0,0,0)";
// A #rrggbb colour at an opacity from 0 to 1.
function fade(color, a) {
  const m = /^#([0-9a-f]{6})$/i.exec(String(color || ""));
  if (!m) return color;
  const v = parseInt(m[1], 16);
  return `rgba(${v >> 16},${(v >> 8) & 255},${v & 255},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
}
// `alpha` (optional, 0 to 1 per bar) fades the line bar by bar, like Pine's color.new(c, transp) on a plot.
// `colors` (optional, one colour per bar, null for the line's own) colours it bar by bar, like a plot
// whose colour is a series: the stretch into a bar takes that bar's colour, as on TradingView.
function lineData(vals, breaks, timeAt, n, alpha, color, colors, dots = false) {
  const out = [];
  const next = new Array(vals.length);
  let nv = NaN;
  for (let i = vals.length - 1; i >= 0; i--) { if (Number.isFinite(vals[i])) nv = vals[i]; next[i] = nv; }
  let started = false;
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i], time = timeAt(i);
    if (!Number.isFinite(v)) {
      if (i >= n) continue;
      out.push(started && Number.isFinite(next[i]) ? { time, value: next[i], color: CLEAR } : { time });
      continue;
    }
    started = true;
    const gapAhead = i + 1 < vals.length && (!Number.isFinite(vals[i + 1]) || breaks?.[i + 1]);
    const a = alpha?.[i];
    const c = (colors && ((!dots && colors[i + 1 < vals.length ? i + 1 : i]) || colors[i])) || color; // dots: each its own
    out.push(gapAhead ? { time, value: v, color: CLEAR } : Number.isFinite(a) && a < 1 ? { time, value: v, color: fade(c, a) } : c !== color ? { time, value: v, color: c } : { time, value: v });
  }
  return out;
}
function histData(vals, colors, timeAt, n) {
  const out = [];
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i];
    if (i >= n && !Number.isFinite(v)) continue;
    if (!Number.isFinite(v)) out.push({ time: timeAt(i) });
    else out.push(colors ? { time: timeAt(i), value: v, color: colors[i] } : { time: timeAt(i), value: v });
  }
  return out;
}

// Higher-timeframe values onto chart bars. A chart bar sees a higher-timeframe bar only once that
// bar has finished, except inside the newest one, where it shows the still-forming value (as
// TradingView does in real time).
// When higher-timeframe bar j closes: when the next one opens, or sooner if the session closes
// first (CME's 2pm New York 4-hour bar closes at 5pm).
function htfEnd(hb, j, hSec, anchor, market) {
  const next = j + 1 < hb.length ? hb[j + 1].time : Infinity;
  return Math.min(next, barEnd(hb[j].time, hSec, anchor, market));
}

function mapToChart(res, hb, htf, cb, ctf, anchor = null, market = null) {
  const hSec = parseTf(htf).seconds, cSec = parseTf(ctf).seconds;
  const end = (j) => htfEnd(hb, j, hSec, anchor, market);
  const idx = new Array(cb.length).fill(-1);
  let j = -1;
  for (let i = 0; i < cb.length; i++) {
    const cEnd = barEnd(cb[i].time, cSec, anchor, market);
    while (j + 1 < hb.length && end(j + 1) <= cEnd) j++;
    idx[i] = j + 1 === hb.length - 1 && cb[i].time >= hb[hb.length - 1].time ? hb.length - 1 : j;
  }
  const out = {};
  const map = (v) => (Array.isArray(v) && v.length >= hb.length ? idx.map((x) => (x >= 0 ? v[x] : NaN)) : v);
  for (const [k, v] of Object.entries(res)) {
    if (k === "markers") continue;
    // per-bar colours, fades and candles are objects of arrays
    out[k] = ["lineColors", "lineAlpha", "candles"].includes(k) && v && typeof v === "object"
      ? Object.fromEntries(Object.entries(v).map(([kk, vv]) => [kk, map(vv)]))
      : map(v);
  }
  return out;
}

// The live clock's format, made once: 9:42:07 PM EST (or 21:42:07 GMT+1, as this device writes times).
let clockFmt = null;
const clockFormat = () => (clockFmt ||= new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "short" }));

export class ChartPane {
  constructor(app, el, cfg) {
    this.app = app;
    this.el = el;
    this.cfg = {
      symbol: "BINANCE:BTCUSDT",
      tf: "1D",
      type: "candles",
      indicators: [],
      compare: [],
      log: false,
      ...cfg,
    };
    this.bars = [];
    this.shown = [];
    this.times = [];
    this.indSeries = new Map();
    this.indResults = {};
    this.compareSeries = new Map();
    this.extraMarkers = [];
    this.replay = null;
    el.innerHTML =
      '<div class="chart"></div><div class="legend"></div><div class="bar-countdown"></div><div class="clock-panel"></div><div class="live-clock"></div><div class="pane-msg hidden"></div>';
    this.chartEl = el.querySelector(".chart");
    this.legendEl = el.querySelector(".legend");
    // tables in the top-left corner (a watermark, say) sit just under the legend, whatever its height
    if (typeof ResizeObserver !== "undefined")
      new ResizeObserver(() => {
        this.placeTopLeftPanels();
        const e = this.legendEl;
        this.legendBox = e.offsetWidth ? { x: e.offsetLeft, y: e.offsetTop, w: e.offsetWidth, h: e.offsetHeight } : null; // labels keep off it
      }).observe(this.legendEl);
    this.countdownEl = el.querySelector(".bar-countdown");
    this.clockEl = el.querySelector(".clock-panel");
    this.liveClockEl = el.querySelector(".live-clock");
    this.msgEl = el.querySelector(".pane-msg");
    this.createChart();
    this.countdownTimer = setInterval(() => {
      this.updateCountdown();
      this.updateClock();
      this.updateLiveClock();
      // the market closing or opening again changes the legend's "Market closed" note
      const closed = this.closedNote();
      if (closed !== this.closedShown || this.ageNote().tag !== this.ageShown) this.updateLegend();
    }, 500);
    this.updateLiveClock();
    el.addEventListener("mousedown", () => app.setActive(this), true);
  }

  // ---------- setup ----------
  look() {
    return chartLook(this.app.settings.look, { up: css("--up"), down: css("--down"), bg: css("--bg") });
  }

  themeOptions() {
    const L = this.look();
    return {
      layout: {
        attributionLogo: false, // credited in Settings > About the charts, as the library's licence asks
        background: { type: "solid", color: L.bg },
        textColor: css("--text"),
        fontSize: 11,
        panes: {
          separatorColor: css("--border"),
          separatorHoverColor: css("--accent-soft"),
          enableResize: true,
        },
      },
      grid: {
        vertLines: { color: css("--grid"), visible: L.vertGrid },
        horzLines: { color: css("--grid"), visible: L.horzGrid },
      },
      rightPriceScale: { borderColor: css("--border") },
      timeScale: { borderColor: css("--border") },
    };
  }

  createChart() {
    this.chart = LW.createChart(this.chartEl, {
      autoSize: true,
      ...this.themeOptions(),
      crosshair: { mode: LW.CrosshairMode.Normal },
      timeScale: {
        borderColor: css("--border"),
        rightOffset: 8,
        // zoom out further than the library's half a pixel a bar, so a 3-minute chart can show
        // the same stretch of time as a 15-minute one (Date range sync)
        minBarSpacing: 0.15,
        timeVisible: true,
        secondsVisible: false,
      },
      // exact prices on the coloured labels and the crosshair; the axis numbers in round steps,
      // without decimals when the step is whole (lib/ticks.js)
      localization: { priceFormatter: (p) => fmtPrice(p), tickmarksPriceFormatter: (ps) => tickLabels(ps, fmtPrice) },
    });
    this.chart.subscribeCrosshairMove((p) => this.onCrosshair(p));
    // Time and Date range sync: only moves you make yourself on this chart are passed on
    const touched = () => (this.userAt = performance.now());
    this.chartEl.addEventListener("wheel", touched, { passive: true });
    this.chartEl.addEventListener("pointerdown", touched);
    this.chartEl.addEventListener("pointermove", (e) => e.buttons && touched());
    this.chartEl.addEventListener("touchmove", touched, { passive: true });
    this.chartEl.addEventListener("pointerenter", () => (this.pointerInside = true));
    this.chartEl.addEventListener("pointerleave", () => {
      this.pointerInside = false;
      if (this.app.settings.syncCrosshair) this.app.clearSyncedCrosshair(this);
    });
    this.chart.timeScale().subscribeVisibleLogicalRangeChange((r) => this.app.onPaneScroll?.(this, r));
    this.chart.subscribeClick((p) => {
      if (this.app.tool === "cursor") this.onClick(p);
    });
    // Lightweight Charts drops a second click that lands within 500ms of the first (it waits for a
    // double-click), so drawing tools read native clicks instead.
    // On a touch screen the library keeps the click a tap would make to itself, so a tap is read from
    // the finger: down and up again in the same place.
    const drawAt = (e) => {
      if (this.app.tool === "cursor") return;
      const r = this.chartEl.getBoundingClientRect();
      const x = e.clientX - r.left,
        y = e.clientY - r.top;
      const inPlot =
        x >= 0 &&
        x <= this.chart.timeScale().width() &&
        y >= 0 &&
        y <= this.chart.panes()[0].getHeight();
      this.onClick({
        point: inPlot ? { x, y } : undefined,
        logical: inPlot ? this.chart.timeScale().coordinateToLogical(x) : null,
        paneIndex: 0,
        mods: e,
      });
    };
    let finger = null,
      tapped = 0;
    this.chartEl.addEventListener("touchstart", (e) => (finger = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null), { passive: true, capture: true });
    this.chartEl.addEventListener(
      "touchend",
      (e) => {
        const t = e.changedTouches[0];
        if (finger && t && !e.touches.length && Math.hypot(t.clientX - finger.x, t.clientY - finger.y) < 10 && this.app.tool !== "cursor") {
          tapped = Date.now();
          drawAt(t);
        }
        finger = null;
      },
      { passive: true, capture: true },
    );
    this.chartEl.addEventListener("click", (e) => Date.now() - tapped > 700 && drawAt(e));
    this.chartEl.addEventListener("mousemove", (e) => (this.mods = e), true);
    this.chartEl.addEventListener("mousedown", (e) => this.startDrag(e), true);
    // Click and drag moves the chart any way you like, through time and up and down in price, as
    // on TradingView: anywhere on the candles, over the indicator list too. A drawing under the
    // mouse moves the drawing instead. Ctrl+drag (Cmd on a Mac) moves the chart even with a
    // drawing tool picked. On a phone, the chart's own touch handling stays.
    this.el.addEventListener("touchstart", () => (this.touchedAt = Date.now()), { passive: true, capture: true });
    this.el.addEventListener(
      "mousedown",
      (e) => {
        if (e.button !== 0 || e.target.closest("button, input, select, .pane-grip")) return;
        if (Date.now() - (this.touchedAt || 0) < 1000) return; // the mouse event a tap makes
        const ctrl = e.ctrlKey || e.metaKey;
        if (!ctrl && this.app.tool !== "cursor") return; // drawing tools use the mouse themselves
        const r = this.chartEl.getBoundingClientRect();
        const x = e.clientX - r.left,
          y = e.clientY - r.top;
        if (x < 0 || y < 0 || x > this.chart.timeScale().width() || y > this.chart.panes()[0].getHeight()) return;
        if (!ctrl) {
          const d = this.drawings;
          if ((d.selected && d.handleAt(d.selected, x, y) >= 0) || d.hitTest(x, y)) return; // startDrag moves it
        }
        e.preventDefault();
        e.stopPropagation();
        this.freeMove(e);
      },
      true,
    );
    // Double-click an indicator's line on the chart for its settings.
    this.chartEl.addEventListener("dblclick", (e) => {
      if (this.app.tool !== "cursor") return;
      const ind = this.indicatorOfSeries(this.hoveredSeries);
      if (!ind) return;
      e.preventDefault();
      this.app.openIndicatorSettings(this, ind);
    });
    // The indicator list sits on the chart: scrolling over it zooms the chart, and dragging its
    // names moves the chart, as anywhere else. Only its buttons are its own.
    const canvasUnder = (e) => document.elementsFromPoint(e.clientX, e.clientY).find((x) => x.tagName === "CANVAS" && this.chartEl.contains(x));
    this.legendEl.addEventListener(
      "wheel",
      (e) => {
        const under = canvasUnder(e);
        if (!under) return;
        e.preventDefault();
        under.dispatchEvent(new WheelEvent("wheel", e));
      },
      { passive: false },
    );
    this.legendEl.addEventListener("mousedown", (e) => {
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.target.closest("button, [data-act]")) return;
      const under = canvasUnder(e);
      if (!under) return;
      e.preventDefault();
      under.dispatchEvent(new MouseEvent("mousedown", e));
    });
    this.drawings = new DrawingLayer(this);
    this.extras = new ChartExtras(this); // news lines, your trades, your price alerts
    this.labels = new LabelLayer(this); // every label on the candles, placed so none covers another
    bindHold(this); // press and hold a price on a phone to set an alert
    this.makeMainSeries();
  }

  // Standard candles on or off (every chart), keeping everything else as it is.
  showCandles() {
    this.main?.applyOptions({ visible: !this.app.settings.hideCandles });
  }

  applyTheme() {
    this.chart.applyOptions(this.themeOptions());
    this.mainType = null;
    this.render(false);
  }

  makeMainSeries() {
    for (const vp of this.vpPrims || []) { try { this.main?.detachPrimitive(vp); } catch { /* gone */ } }
    this.vpPrims = [];
    if (this.main) {
      this.main.detachPrimitive(this.drawings);
      this.main.detachPrimitive(this.extras);
      this.main.detachPrimitive(this.labels);
      this.main.detachPrimitive(this.roundTicks);
      this.chart.removeSeries(this.main);
    }
    if (this.volume) {
      this.chart.removeSeries(this.volume);
      this.volume = null;
    }
    const L = this.look();
    const { up, down } = L,
      accent = css("--accent");
    const t = this.cfg.type;
    // the chart's own candles can be hidden (the candle button's "Standard candles" box), e.g. under
    // an indicator that draws its own
    const common = { priceLineVisible: L.priceLine, lastValueVisible: true, visible: !this.app.settings.hideCandles };
    if (t === "bars")
      this.main = this.chart.addSeries(LW.BarSeries, {
        ...common,
        upColor: up,
        downColor: down,
      });
    else if (["line", "linemarkers", "step", "kagi"].includes(t))
      this.main = this.chart.addSeries(LW.LineSeries, {
        ...common,
        color: accent,
        lineWidth: 2,
        lineType: t === "step" || t === "kagi" ? 1 : 0,
        pointMarkersVisible: t === "linemarkers",
      });
    else if (t === "area")
      this.main = this.chart.addSeries(LW.AreaSeries, {
        ...common,
        lineColor: accent,
        topColor: "rgba(41,98,255,0.35)",
        bottomColor: "rgba(41,98,255,0.02)",
        lineWidth: 2,
      });
    else if (t === "baseline")
      this.main = this.chart.addSeries(LW.BaselineSeries, {
        ...common,
        topLineColor: up,
        bottomLineColor: down,
        topFillColor1: "rgba(8,153,129,0.25)",
        topFillColor2: "rgba(8,153,129,0.02)",
        bottomFillColor1: "rgba(242,54,69,0.02)",
        bottomFillColor2: "rgba(242,54,69,0.25)",
      });
    else if (t === "columns")
      this.main = this.chart.addSeries(LW.HistogramSeries, { ...common });
    else if (t === "hollow")
      this.main = this.chart.addSeries(LW.CandlestickSeries, {
        ...common,
        upColor: "rgba(0,0,0,0)",
        downColor: down,
        borderUpColor: up,
        borderDownColor: down,
        wickUpColor: L.wickUp,
        wickDownColor: L.wickDown,
        borderVisible: true,
      });
    else
      this.main = this.chart.addSeries(LW.CandlestickSeries, {
        ...common,
        upColor: up,
        downColor: down,
        borderVisible: L.borders,
        borderUpColor: L.borderUp,
        borderDownColor: L.borderDown,
        wickVisible: L.wicks,
        wickUpColor: L.wickUp,
        wickDownColor: L.wickDown,
      });
    this.main.attachPrimitive(this.drawings);
    this.main.attachPrimitive(this.extras);
    this.main.attachPrimitive((this.roundTicks ??= new RoundTicks()));
    this.main.attachPrimitive(this.labels);
    this.markers = LW.createSeriesMarkers(this.main, []);
    this.mainType = t;
    if (
      !PRICE_ONLY.includes(t) &&
      this.app.settings.volume !== false
    ) {
      this.volume = this.chart.addSeries(LW.HistogramSeries, {
        priceScaleId: "vol",
        priceFormat: { type: "volume" },
        lastValueVisible: false,
        priceLineVisible: false,
      });
      this.chart
        .priceScale("vol")
        .applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    }
  }

  // ---------- time helpers (drawings, legend, markers all go through these) ----------
  // Intraday bars sit on the time axis at the chosen zone's clock time on their own date
  // (wallTime), so bars from before a clock change keep their hour. Daily and longer bars are
  // dates, so they stay as they are. Positions go through the bars' real (UTC) times.
  get zone() {
    if (!isIntraday(this.cfg.tf)) return "UTC";
    const s = this.app.settings;
    return s.tz ?? (s.utc ? "UTC" : "");
  }
  get step() {
    const B = this.shown;
    return B.length > 1 ? B.at(-1).time - B.at(-2).time : parseTf(this.cfg.tf).seconds;
  }
  toChart(t) {
    return wallTime(t, this.zone);
  }

  logicalOf(utc) {
    const B = this.shown,
      n = B.length;
    if (!n) return null;
    if (utc <= B[0].time) return (utc - B[0].time) / this.step;
    if (utc >= B[n - 1].time) return n - 1 + (utc - B[n - 1].time) / this.step;
    let lo = 0,
      hi = n - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (B[m].time <= utc) lo = m;
      else hi = m;
    }
    return lo + (utc - B[lo].time) / (B[hi].time - B[lo].time);
  }

  timeOfLogical(l) {
    const B = this.shown,
      n = B.length;
    if (!n) return null;
    if (l <= 0) return B[0].time + l * this.step;
    if (l >= n - 1) return B[n - 1].time + (l - (n - 1)) * this.step;
    const i = Math.floor(l);
    return B[i].time + (l - i) * (B[i + 1].time - B[i].time);
  }

  // When the bar that opened at `t` ends (UTC seconds).
  barEndOf(t) {
    return barEnd(t, parseTf(this.cfg.tf).seconds, anchorOf(this.cfg.symbol), hoursOf(this.cfg.symbol));
  }

  timeToX(utc) {
    return this.logicalToX(this.logicalOf(utc));
  }

  // The chart gives a position only for whole bars; between two bars (a time part-way through a
  // bar, or a profile row a fraction of a bar wide) take the point that far between them.
  logicalToX(l) {
    if (l == null || !Number.isFinite(l)) return null;
    const ts = this.chart.timeScale(),
      f = Math.floor(l);
    if (f === l) return ts.logicalToCoordinate(l);
    const a = ts.logicalToCoordinate(f),
      b = ts.logicalToCoordinate(f + 1);
    return a == null || b == null ? null : a + (b - a) * (l - f);
  }

  formatPrice(v) {
    return fmtPrice(v);
  }

  // ---------- data ----------
  // Load the chart and draw it with all its indicators in one go: the candles, any compare
  // symbols, and the extra bars some indicators need (their own timeframe, or daily bars) are
  // fetched together first, so no indicator shows up later than the rest. `together` (from
  // app.setLayout) holds the drawing until every chart of the view has its data, so a view opens
  // as one: all its charts and their indicators at the same moment.
  async load({ keepView = false, together = null, quiet = false } = {}) {
    const token = (this.loadToken = {});
    this.stopLive();
    if (!quiet) {
      if (!keepView) this.loadFails = 0;
      this.showMsg(`Loading ${ticker(this.cfg.symbol)}…`);
    }
    const limit = this.app.settings.bars || 3000;
    let r = null,
      extra = [],
      err = null;
    try {
      [r, extra] = await Promise.all([
        api.candles(this.cfg.symbol, this.cfg.tf, limit),
        Promise.all(
          this.extraTfs().map((tf) =>
            api.candles(this.cfg.symbol, tf, 2000).then(
              (x) => [tf, { bars: x.candles, at: Date.now() }],
              (e) => [tf, { error: e.message, at: Date.now() }],
            ),
          ),
        ),
        this.loadCompare(),
      ]);
    } catch (e) {
      err = e;
    }
    if (together) await together();
    if (token !== this.loadToken || this.dead) return; // reloaded meanwhile, or the chart was closed
    if (err) {
      // A chart that's already showing this symbol keeps its candles when a reload fails (the
      // bridge switching over, NinjaTrader still loading its history, the server restarting) and
      // tries again soon, instead of going blank until someone reloads it.
      if (keepView && this.bars.length && !this.replay) {
        this.loadFails = (this.loadFails || 0) + 1;
        this.showMsg("");
        this.liveTimer = setTimeout(() => this.load({ keepView: true }), Math.min(30000, 1500 * 2 ** Math.min(this.loadFails, 5)));
        return;
      }
      this.bars = [];
      this.render(true);
      // No answer, or the source is down: try again by itself, each time a little later. A symbol or
      // timeframe that's wrong (a 4xx answer) stays as it is.
      const again = !(err.status >= 400 && err.status < 500 && err.status !== 429);
      this.showMsg(`Couldn't load ${this.cfg.symbol} on ${this.cfg.tf}.\n${err.message}${again ? "\nTrying again by itself…" : ""}`);
      if (again) {
        this.loadFails = (this.loadFails || 0) + 1;
        this.liveTimer = setTimeout(() => this.load({ quiet: true }), Math.min(60000, 2500 * 2 ** Math.min(this.loadFails - 1, 5)));
      }
      return;
    }
    this.loadFails = 0;
    // The bridge went off: the delayed prices run about 10 minutes behind, so the last candles
    // NinjaTrader drew are kept on the end until the delayed ones catch up (stitch).
    const tail = keepView ? this.liveTail(r) : [];
    this.heldUntil = tail.length ? tail.at(-1).time : 0;
    this.cfg.symbol = r.symbol;
    this.provider = r.provider;
    this.contract = r.contract || null;
    this.notes = r.notes || [];
    this.guard = r.guard || null;
    this.rev = r.rev || null;
    this.last = r.last || 0;
    this.bars = tail.length ? r.candles.filter((b) => b.time < tail[0].time).concat(tail) : r.candles;
    this.mtf = Object.fromEntries(extra);
    clearInterval(this.replayTimer);
    this.replay = null;
    this.el.querySelector(".replay-bar")?.remove();
    this.drawings.setItems(this.app.getDrawings(r.symbol));
    this.showMsg(this.bars.length ? "" : "No data for this symbol and timeframe.");
    if (!keepView) this.main?.priceScale().applyOptions({ autoScale: true }); // a new symbol or timeframe fits the candles again
    this.render(!keepView);
    this.startLive();
    this.app.onPaneLoaded(this);
  }

  // NinjaTrader's candles from the delayed data's latest one on, when a chart that was live from
  // NinjaTrader reloads onto delayed prices (the bridge went off), so the switch doesn't take the
  // last ~10 minutes of candles off the end. Only when the two agree on a candle both have (the
  // same contract), so a roll never joins two contracts' prices.
  liveTail(r) {
    const fresh = r.candles || [];
    if (this.provider !== "NinjaTrader" || !/delayed/i.test(r.provider || "") || r.symbol !== this.cfg.symbol || !fresh.length || !this.bars.length) return [];
    const cut = fresh.at(-1).time;
    if (this.bars.at(-1).time <= cut) return [];
    const at = new Map(this.bars.slice(-400).map((b) => [b.time, b]));
    for (let i = fresh.length - 2; i >= Math.max(0, fresh.length - 8); i--) {
      const mine = at.get(fresh[i].time);
      if (mine) return Math.abs(fresh[i].close - mine.close) <= Math.abs(mine.close) * 0.002 ? this.bars.filter((b) => b.time >= cut) : [];
    }
    return [];
  }

  // Every half a minute in view (and when the page is looked at again), the chart checks itself:
  // an indicator that should be on it but isn't (worked out before its extra bars came, or it
  // didn't draw), extra bars that failed to load, candles and their times out of step. Anything
  // off and the chart is drawn again, so nobody has to hide and show an indicator to get it back.
  selfCheck() {
    if (this.dead || this.replay || !this.bars.length || this.filling || !this.shown?.length) return;
    const now = Date.now();
    if (this.ws && now - this.wsAt > 60000) this.startLive(); // no price for a minute: see catchUp
    for (const [tf, h] of Object.entries(this.mtf || {})) if (h.error && now - h.at > 30000) this.loadMtf(tf);
    const own = parseTf(this.cfg.tf).seconds;
    let redo = this.times?.length !== this.shown.length;
    for (const ind of redo ? [] : this.cfg.indicators || []) {
      const def = BY_ID[ind.id];
      if (!def || ind.hidden) continue;
      const res = this.indResults?.[ind.uid];
      if (!res) redo = true;
      else if (res.error) continue;
      else if (res.pending) redo = Boolean(this.mtf?.[ind.tf]);
      else if ((def.outputs.some((o) => Array.isArray(res[o.key]) && !o.hidden) || res.candles) && !this.indSeries.has(ind.uid)) redo = true;
      else if (def.dailyBars && (!ind.tf || ind.tf === this.cfg.tf) && own < 86400 && !res.withDaily && this.mtf?.["1D"]?.bars?.length) redo = true;
      if (redo) break;
    }
    if (redo) this.render(false);
  }

  // A reload by hand (the ⟳ next to the symbol): the candles, the extra bars the indicators read,
  // and the indicators, all fetched again, keeping the view where it is.
  reload() {
    if (this.replay) return this.app.toast("Stop the replay first.");
    this.load({ keepView: true });
  }

  // Candles this chart missed: a phone or laptop asleep, a tab you weren't looking at, the bridge
  // switching over, a few refreshes that failed. Everything from the last candle it had to now is
  // fetched and put in its place, so none is missing; a long gap reloads the chart.
  async backfill(since) {
    if (this.filling || this.replay) return;
    this.filling = true;
    const token = this.loadToken;
    try {
      const sec = parseTf(this.cfg.tf).seconds;
      const want = Math.ceil((Date.now() / 1000 - since) / sec) + 10;
      if (want > (this.app.settings.bars || 3000) / 2) return void this.load({ keepView: true });
      const r = await api.candles(this.cfg.symbol, this.cfg.tf, Math.max(want, 10), true);
      if (token !== this.loadToken || this.dead || this.replay || !this.bars.length) return;
      if ((r.contract && this.contract && r.contract !== this.contract) || (r.provider && this.provider && r.provider !== this.provider && r.provider !== "fixture"))
        return void this.load({ keepView: true });
      this.spliceIn(r.candles);
    } catch {
      /* the next refresh notices the gap and tries again */
    } finally {
      this.filling = false;
    }
  }

  // Put freshly fetched candles in place: everything from their first one on is replaced by them,
  // so a candle that was missing is filled in and one that changed is corrected.
  spliceIn(fresh) {
    if (!fresh?.length || !this.bars.length) return;
    const from = fresh[0].time;
    const to = fresh.at(-1).time;
    let i = this.bars.length;
    while (i > 0 && this.bars[i - 1].time >= from) i--;
    this.bars = this.bars.slice(0, i).concat(fresh, this.bars.filter((b) => b.time > to));
    if (to >= this.heldUntil) this.heldUntil = 0;
    this.app.onPrice(this.cfg.symbol, this.bars.at(-1).close);
    this.lastFull = Date.now();
    this.render(false);
  }

  // The other timeframes this chart's indicators read: an indicator set to its own (higher)
  // timeframe, and daily bars for those that ask for them on an intraday chart.
  extraTfs() {
    const own = parseTf(this.cfg.tf).seconds;
    const out = new Set();
    for (const ind of this.cfg.indicators || []) {
      if (ind.hidden) continue;
      if (ind.tf && ind.tf !== this.cfg.tf) {
        if (parseTf(ind.tf).seconds >= own) out.add(ind.tf);
      } else if (BY_ID[ind.id]?.dailyBars && own < 86400) out.add("1D");
    }
    return [...out];
  }

  async loadCompare() {
    this.compareData = {};
    this.compareAt = Date.now();
    await Promise.all(
      this.cfg.compare.map(async (sym) => {
        try {
          this.compareData[sym] = (
            await api.candles(sym, this.cfg.tf, this.app.settings.bars || 3000)
          ).candles;
        } catch {
          this.compareData[sym] = [];
        }
      }),
    );
  }

  // The compared symbols' latest prices, every 10 seconds or so while the chart is live: only their
  // newest candles are fetched, and the line is moved, not drawn again.
  async refreshCompare() {
    if (!this.cfg.compare.length || this.replay || this.comparing) return;
    const every = this.app.every?.(10000) ?? 10000;
    if (Date.now() - (this.compareAt || 0) < every) return;
    this.comparing = true;
    const token = this.loadToken,
      sec = parseTf(this.cfg.tf).seconds;
    try {
      await Promise.all(
        this.cfg.compare.map(async (sym) => {
          const had = this.compareData?.[sym] || [];
          const since = had.length ? Math.ceil((Date.now() / 1000 - had.at(-1).time) / sec) : Infinity;
          const limit = Math.min(this.app.settings.bars || 3000, Math.max(5, since + 3));
          const fresh = (await api.candles(sym, this.cfg.tf, limit, had.length > 0).catch(() => null))?.candles;
          if (!fresh?.length || token !== this.loadToken || this.dead) return;
          this.compareData[sym] = had.filter((b) => b.time < fresh[0].time).concat(fresh);
        }),
      );
      if (token === this.loadToken && !this.dead && !this.replay) this.drawCompare();
    } finally {
      this.compareAt = Date.now();
      this.comparing = false;
    }
  }

  // A compared symbol's closes on this chart's own candles: at each one, its latest price by then.
  // Its own times aren't used: a market with other hours (Bitcoin over futures) put its extra
  // candles on the time axis, and everything placed by candle number (drawings, the legend's values,
  // where the chart opens) sat too far left.
  comparePoints(sym) {
    const data = this.compareData?.[sym] || [],
      out = [];
    let j = -1;
    this.shown.forEach((b, i) => {
      while (j + 1 < data.length && data[j + 1].time <= b.time) j++;
      if (j >= 0) out.push({ time: this.times[i], value: data[j].close });
    });
    return out;
  }

  drawCompare() {
    for (const [sym, s] of this.compareSeries) s.setData(this.comparePoints(sym));
  }

  showMsg(text) {
    this.msgEl.classList.toggle("hidden", !text);
    this.msgEl.innerHTML = esc(text).replace(/\n/g, "<br>");
  }

  visibleBars() {
    const raw = this.replay
      ? this.bars.slice(0, this.replay.index + 1)
      : this.bars;
    switch (this.cfg.type) {
      case "heikin":
        return heikinAshi(raw);
      case "renko":
        return renko(raw);
      case "linebreak":
        return lineBreak(raw);
      case "range":
        return rangeBars(raw);
      case "kagi":
        return kagi(raw);
      case "pnf":
        return pointFigure(raw);
      default:
        return raw;
    }
  }

  pointFor(b) {
    const time = this.toChart(b.time);
    switch (this.mainType) {
      case "line":
      case "linemarkers":
      case "step":
      case "area":
      case "baseline":
        return { time, value: b.close };
      case "kagi":
        return { time, value: b.close, color: b.color };
      case "columns":
        return {
          time,
          value: b.close,
          color: b.close >= b.open ? this.lookNow.up : this.lookNow.down,
        };
      default: {
        const c = this.barColorAt?.get(b.time);
        return { time, open: b.open, high: b.high, low: b.low, close: b.close, ...(c ? (this.mainType === "bars" ? { color: c } : { color: c, borderColor: c, wickColor: c }) : {}) };
      }
    }
  }

  volPoint(b) {
    return {
      time: this.toChart(b.time),
      value: b.volume || 0,
      color: (b.close >= b.open ? this.lookNow.up : this.lookNow.down) + "73",
    };
  }

  render(resetView) {
    this.lookNow = this.look();
    const prevRange = this.chart.timeScale().getVisibleLogicalRange();
    const atEnd =
      prevRange && this.shown.length && prevRange.to >= this.shown.length - 3;
    if (
      this.mainType !== this.cfg.type ||
      !!this.volume !==
        (!PRICE_ONLY.includes(this.cfg.type) &&
          this.app.settings.volume !== false)
    )
      this.makeMainSeries();
    this.shown = this.visibleBars();
    this.times = this.shown.map((b) => this.toChart(b.time));
    const last = this.shown.at(-1)?.close || 1;
    const precision = last >= 100 ? 2 : last >= 1 ? 4 : last >= 0.01 ? 6 : 8;
    this.main.applyOptions({
      priceFormat: { type: "price", precision, minMove: 1 / 10 ** precision },
    });
    if (this.cfg.type === "baseline" && this.shown.length)
      this.main.applyOptions({
        baseValue: {
          type: "price",
          price: this.shown[Math.max(0, this.shown.length - 150)].close,
        },
      });
    this.main.setData(this.shown.map((b) => this.pointFor(b)));
    this.volume?.setData(this.shown.map((b) => this.volPoint(b)));
    cancelAnimationFrame(this.glideFrame); // the chart is drawn afresh: nothing left to glide
    this.glideAt = this.shown.length ? this.pointFor(this.shown.at(-1)) : null;
    this.chart.applyOptions({
      timeScale: {
        timeVisible: isIntraday(this.cfg.tf),
        secondsVisible: parseTf(this.cfg.tf).seconds < 60,
      },
    });
    this.chart.priceScale("right").applyOptions({
      mode: this.cfg.compare.length
        ? LW.PriceScaleMode.Percentage
        : this.cfg.log
          ? LW.PriceScaleMode.Logarithmic
          : LW.PriceScaleMode.Normal,
    });
    this.renderCompare();
    this.renderIndicators();
    this.drawings.update();
    // Room right of the latest bar: 8 bars, more while PO3 draws its candles there.
    const room = this.rightRoom || 8;
    if (resetView && this.shown.length)
      this.chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, this.shown.length - (this.app.phone?.on ? this.barsInView() - room : 160)),
        to: this.shown.length + room,
      });
    if (!resetView && this.shown.length && (this.replay || atEnd)) {
      const w = prevRange ? Math.max(20, prevRange.to - prevRange.from) : 160;
      const n = this.shown.length;
      this.chart
        .timeScale()
        .setVisibleLogicalRange({ from: n - w + room, to: n + room });
    }
    this.updateLegend();
  }

  // How many bars a phone's chart opens with (room at the right included): about 6 pixels each
  barsInView() {
    return Math.max(45, Math.min(160, Math.round((this.chart.timeScale().width() || 330) / 6)));
  }

  renderCompare() {
    for (const s of this.compareSeries.values()) this.chart.removeSeries(s);
    this.compareSeries.clear();
    const palette = ["#ff9800", "#e91e63", "#00bcd4", "#8bc34a", "#9c27b0"];
    this.cfg.compare.forEach((sym, k) => {
      const s = this.chart.addSeries(LW.LineSeries, {
        color: palette[k % palette.length],
        lineWidth: 2,
        priceLineVisible: false,
        title: ticker(sym),
      });
      s.setData(this.comparePoints(sym));
      this.compareSeries.set(sym, s);
    });
  }

  // Indicator values for one instance: on the chart's bars, on another indicator's output
  // (source "ind:<uid>:<output>"), or on a higher timeframe mapped back without look-ahead.
  computeIndicator(ind, bars) {
    const daily = this.dailyBarsFor(ind, bars);
    const pair = this.pairBarsFor(ind, bars);
    const res = withSession(sessionOf(this.cfg.symbol), () => this.computeIndicatorIn(ind, bars), { symbol: this.cfg.symbol, daily, pair });
    if (daily && res && typeof res === "object") res.withDaily = true; // selfCheck: worked out with its daily bars
    return res;
  }

  // Daily bars for an indicator that asks for them (dailyBars: true in its definition, read with
  // ta.dailyBars()), so levels like the monthly or yearly open work on an intraday chart that only
  // holds a few days. Loaded once in the background; null until then, or on a daily or longer chart.
  // In replay only days that had started by the replayed bar are passed.
  dailyBarsFor(ind, bars) {
    if (!BY_ID[ind.id]?.dailyBars || (ind.tf && ind.tf !== this.cfg.tf) || !bars.length) return null;
    if (parseTf(this.cfg.tf).seconds >= 86400) return null;
    const h = this.mtf?.["1D"];
    if (!h) {
      this.mtf ||= {};
      this.loadMtf("1D");
      return null;
    }
    if (!h.bars?.length) return null;
    const last = bars.at(-1).time;
    return this.replay ? h.bars.filter((x) => x.time <= last) : h.bars;
  }

  // Another symbol's bars at this chart's timeframe, for an indicator that asks for one (pairSymbol
  // in its definition, read with ta.pairBars()): SMT compares NQ with ES. Loaded once in the
  // background, then its newest bars with each new bar here (and every 20 seconds in between).
  pairBarsFor(ind, bars) {
    const sym = !bars.length || ind.tf ? null : BY_ID[ind.id]?.pairSymbol?.(this.cfg.symbol, { ...ind.params });
    if (!sym) return null;
    const key = `${sym}|${this.cfg.tf}`;
    const had = (this.pairs ||= new Map()).get(key);
    const last = bars.at(-1).time;
    if (!this.pairLoading && (!had || (!this.replay && (had.bars.at(-1)?.time < last ? Date.now() - had.at > 3000 : Date.now() - had.at > (this.app.every?.(20000) ?? 20000))))) this.loadPair(sym, key, had);
    if (!had?.bars.length) return null;
    return { symbol: sym, bars: this.replay ? had.bars.filter((b) => b.time <= last) : had.bars };
  }
  async loadPair(sym, key, had) {
    this.pairLoading = true;
    const sec = parseTf(this.cfg.tf).seconds;
    const full = this.app.settings.bars || 3000;
    const gap = had?.bars.length ? Math.ceil((Date.now() / 1000 - had.bars.at(-1).time) / sec) + 5 : full;
    let bars = null;
    try {
      const r = await api.candles(sym, this.cfg.tf, Math.min(full, gap), !!had?.bars.length);
      bars = had?.bars.length && r.candles.length ? had.bars.filter((b) => b.time < r.candles[0].time).concat(r.candles) : r.candles;
    } catch {
      bars = had?.bars || [];
    }
    this.pairLoading = false;
    if (this.dead) return;
    for (const k of this.pairs.keys()) if (!k.endsWith(`|${this.cfg.tf}`)) this.pairs.delete(k);
    this.pairs.set(key, { bars, at: Date.now() });
    if (!had?.bars.length && bars.length && key.endsWith(`|${this.cfg.tf}`)) this.render(false); // the first time; after that, with the next refresh
  }

  computeIndicatorIn(ind, bars) {
    const src = String(ind.params?.source || "");
    if (ind.tf && ind.tf !== this.cfg.tf) {
      const h = this.mtf[ind.tf];
      if (!h) { this.loadMtf(ind.tf); return { pending: true }; }
      if (h.error) return { error: h.error };
      let hb = h.bars;
      if (this.replay && bars.length) {
        // replay: only higher-timeframe bars that had finished by the replayed bar
        const anchor = anchorOf(this.cfg.symbol), market = hoursOf(this.cfg.symbol);
        const cEnd = barEnd(bars.at(-1).time, parseTf(this.cfg.tf).seconds, anchor, market), hs = parseTf(ind.tf).seconds;
        hb = hb.filter((x, j) => htfEnd(hb, j, hs, anchor, market) <= cEnd);
      }
      if (!hb.length) return {};
      const res = compute(ind.id, hb, src.startsWith("ind:") ? { ...ind.params, source: "close" } : ind.params);
      return mapToChart(res, hb, ind.tf, bars, this.cfg.tf, anchorOf(this.cfg.symbol), hoursOf(this.cfg.symbol));
    }
    if (src.startsWith("ind:")) {
      const [, uid, key] = src.split(":");
      const vals = this.indResults[uid]?.[key];
      if (!Array.isArray(vals)) return { error: "Its source indicator is missing" };
      const synth = bars.map((x, i) => { const v = vals[i]; return { ...x, open: v, high: v, low: v, close: v }; });
      return compute(ind.id, synth, { ...ind.params, source: "close" });
    }
    return compute(ind.id, bars, ind.params);
  }

  async loadMtf(tf) {
    this.mtfLoading ||= {};
    if (this.mtfLoading[tf]) return;
    this.mtfLoading[tf] = true;
    // the chart may move to another symbol or timeframe while these bars are on their way
    const token = this.loadToken, sym = this.cfg.symbol, own = this.cfg.tf;
    let got;
    try {
      if (parseTf(tf).seconds < parseTf(own).seconds) throw new Error(`Pick a timeframe at or above the chart's (${own})`);
      const r = await api.candles(sym, tf, 2000);
      got = { bars: r.candles, at: Date.now() };
    } catch (e) {
      got = { error: e.message, at: Date.now() };
    }
    delete this.mtfLoading[tf];
    if (this.dead) return;
    if (token !== this.loadToken || sym !== this.cfg.symbol || own !== this.cfg.tf) {
      // they were the old symbol's: ask again for this one, if an indicator still waits for them
      if (this.mtf && !this.mtf[tf] && this.extraTfs().includes(tf)) this.loadMtf(tf);
      return;
    }
    (this.mtf ||= {})[tf] = got;
    this.render(false);
  }

  renderIndicators() {
    for (const list of this.indSeries.values())
      for (const s of list) {
        try { this.chart.removeSeries(s); } catch { /* already gone */ }
      }
    this.indSeries.clear();
    for (const vp of this.vpPrims || []) { try { this.main.detachPrimitive(vp); } catch { /* gone with the series */ } }
    this.vpPrims = [];
    while (this.chart.panes().length > 1) this.chart.removePane(this.chart.panes().length - 1);
    this.indResults = {};
    this.mtf ||= {};
    const bars = this.shown, n = bars.length;
    // the indicators' points go on the candles' times: line them up again if they drifted apart
    if (this.times?.length !== n) this.times = bars.map((b) => this.toChart(b.time));
    const timeAt = (i) => (i < n ? this.times[i] : this.toChart(bars[n - 1].time + (i - n + 1) * this.step));
    // indicators built on another indicator's output go after their source
    const byUid = new Map(this.cfg.indicators.map((x) => [x.uid, x]));
    const depth = (x, seen = new Set()) => {
      const src = String(x.params?.source || "");
      if (!src.startsWith("ind:") || seen.has(x.uid)) return 0;
      seen.add(x.uid);
      const parent = byUid.get(src.split(":")[1]);
      return parent ? 1 + depth(parent, seen) : 0;
    };
    const ordered = [...this.cfg.indicators].sort((x, y) => depth(x) - depth(y));
    let paneIdx = 0;
    const paneOf = {};
    let needRight = 8; // bars of room right of the latest bar (more while PO3 candles are drawn there)
    let clockPanel = null; // the Clock + Bar Countdown indicator's panel, when it's on
    const panels = []; // tables indicators show in a corner of the chart (Pine's table.new)
    const markers = [];
    const barColorAt = new Map();
    for (const ind of ordered) {
      const def = BY_ID[ind.id];
      if (!def) continue;
      let res;
      try { res = n ? this.computeIndicator(ind, bars) : {}; } catch (e) { res = { error: e.message }; }
      this.indResults[ind.uid] = res;
      if (ind.hidden || !n) continue;
      // One indicator that can't be drawn doesn't stop the ones after it from being drawn.
      let made = [];
      try {
        if (res.markers && !ind.tf) markers.push(...res.markers);
        if (Array.isArray(res.barColors) && !ind.tf)
          res.barColors.forEach((c, i) => c && i < n && barColorAt.set(bars[i].time, c));
        if (res.volumeProfile) {
          const vp = new VolumeProfile(this, res.volumeProfile);
          this.main.attachPrimitive(vp);
          this.vpPrims.push(vp);
        }
        if (res.rangeProfile) {
          const rp = new RangeVolumeProfile(this, res.rangeProfile);
          this.main.attachPrimitive(rp);
          this.vpPrims.push(rp);
        }
        if (res.clockPanel) clockPanel = res.clockPanel;
        if (res.panel && !ind.tf) panels.push(res.panel);
        // boxes, lines and labels a rewritten script draws (Pine's box.new, line.new, label.new)
        if (res.shapes && !ind.tf) {
          const sh = new IndicatorShapes(this, res.shapes);
          this.main.attachPrimitive(sh);
          this.vpPrims.push(sh);
          // room for drawings past the latest bar (SATS's TP/SL tags sit 12 bars ahead, MSB boxes 10)
          const last = bars[n - 1].time, ahead = (t) => Math.ceil((t - last) / this.step);
          let room = 0;
          for (const b of res.shapes.boxes || []) room = Math.max(room, ahead(b.to) + 2);
          for (const l of res.shapes.lines || []) room = Math.max(room, ahead(Math.max(l.from, l.to)) + 2);
          // a label centred on its point (Key Levels' names at the line ends) needs half its text's width too
          const spacing = this.chart.timeScale().options().barSpacing || 6;
          // (the label layer keeps the prices at the right on the chart, whatever room there is)
          const half = (l) => Math.ceil((Math.max(...String(l.text ?? "").split("\n").map((r) => r.length)) * 3.6) / spacing);
          let textRoom = 0;
          for (const l of res.shapes.labels || []) {
            const r = ahead(l.time) + (l.position === "right" ? Math.min(20, half(l) * 2 + 2) : l.position === "center" && !l.background ? half(l) + 1 : 2);
            if (l.position === "center" && !l.background && ahead(l.time) > 0) textRoom = Math.max(textRoom, r);
            else room = Math.max(room, r);
          }
          needRight = Math.max(needRight, Math.min(room, 40), Math.min(textRoom, 80));
        }
        if (res.po3) {
          const po3 = new PowerOfThree(this, res.po3);
          this.main.attachPrimitive(po3);
          this.vpPrims.push(po3);
          needRight = Math.max(needRight, 4 + 5 * res.po3.candles.length + (res.po3.prices ? 9 : 0)); // + room for its price labels
        }
        if (res.sessionProfile) {
          const sp = new SessionVolumeProfile(this, res.sessionProfile);
          sp.keyOf = (t, period) => periodKey(t, period, sessionOf(this.cfg.symbol));
          sp.tfSeconds = parseTf(this.cfg.tf).seconds;
          this.main.attachPrimitive(sp);
          this.vpPrims.push(sp);
        }
        // hidden outputs (alert signals like UT BOT Buy) are for alerts and the tester, not drawn
        const outs = def.outputs.filter((o) => Array.isArray(res[o.key]) && !o.hidden);
        if (!outs.length && !res.fills && !res.candles) continue;
        const src = String(ind.params?.source || "");
        const parentPane = src.startsWith("ind:") ? paneOf[src.split(":")[1]] : undefined;
        const pane = parentPane !== undefined ? parentPane : def.overlay ? 0 : ++paneIdx;
        paneOf[ind.uid] = pane;
        const list = (made = []);
        for (const out of outs) {
          const color = ind.colors?.[out.key] || out.color;
          const opts = {
            ...(def.noAutoscale ? { autoscaleInfoProvider: () => null } : {}),
            ...(def.volumeFormat ? { priceFormat: { type: "volume" } } : {}),
            color,
            priceLineVisible: false,
            lastValueVisible: out.axisLabel === false ? false : pane > 0 || out.axisLabel === true,
            crosshairMarkerVisible: false,
            title: out.axisLabel === true ? out.label || out.key : "",
          };
          const s = out.kind === "histogram"
            ? this.chart.addSeries(LW.HistogramSeries, opts, pane)
            : this.chart.addSeries(LW.LineSeries, { ...opts, lineWidth: out.lineWidth || 1, ...(out.dots ? { lineVisible: false, pointMarkersVisible: true, pointMarkersRadius: out.dotRadius || 1.5 } : {}) }, pane);
          const vals = res[out.key];
          s.setData(out.kind === "histogram" ? histData(vals, res.colors, timeAt, n) : lineData(vals, res.breaks, timeAt, n, res.lineAlpha?.[out.key], color, ind.colors?.[out.key] ? null : res.lineColors?.[out.key], out.dots));
          list.push(s);
        }
        // candles an indicator draws (Pine's plotcandle), each in its own colour
        if (res.candles) {
          const c = res.candles;
          const cs = this.chart.addSeries(LW.CandlestickSeries, { upColor: "#4caf50", downColor: "#ff5252", wickUpColor: "#4caf50", wickDownColor: "#ff5252", borderVisible: true, priceLineVisible: false, lastValueVisible: false }, pane);
          cs.setData(bars.map((b, i) => {
            const o = c.open[i], h = c.high[i], l = c.low[i], cl = c.close[i];
            if (![o, h, l, cl].every(Number.isFinite)) return { time: timeAt(i) };
            const col = c.colors?.[i];
            return col ? { time: timeAt(i), open: o, high: h, low: l, close: cl, color: col, wickColor: col, borderColor: col } : { time: timeAt(i), open: o, high: h, low: l, close: cl };
          }));
          list.push(cs);
        }
        // fills between two lines (Pine's fill), drawn under them
        if (res.fills && !ind.tf) {
          const arr = (x) => (typeof x === "string" ? res[x] : x);
          const fills = res.fills.map((f) => ({ ...f, a: arr(f.a) || [], b: arr(f.b) || [] }));
          const fp = new IndicatorFills(this, fills);
          if (pane === 0) {
            this.main.attachPrimitive(fp);
            this.vpPrims.push(fp);
          } else if (list[0]) list[0].attachPrimitive(fp);
        }
        if (!list.length) continue;
        if (parentPane === undefined)
          for (const lv of def.levels || [])
            list[0].createPriceLine({ price: lv, color: css("--muted"), lineWidth: 1, lineStyle: LW.LineStyle.Dashed, axisLabelVisible: false });
        this.indSeries.set(ind.uid, list);
      } catch (e) {
        console.warn(`Couldn't draw ${def.name}:`, e);
        for (const x of made) {
          try { this.chart.removeSeries(x); } catch { /* already gone */ }
        }
        this.indResults[ind.uid] = { ...res, error: "Couldn't draw this one" };
        this.drawFailed = true;
      }
    }
    // and the chart tries once more shortly (a few times at most), on its own
    if (this.drawFailed) {
      this.drawFailed = false;
      this.heals = (this.heals || 0) + 1;
      if (this.heals <= 3) {
        clearTimeout(this.healTimer);
        this.healTimer = setTimeout(() => !this.dead && this.bars.length && this.render(false), 2000 * this.heals);
      }
    } else this.heals = 0;
    this.clockPanel = clockPanel;
    this.updateClock();
    this.showPanels(panels);
    // the label layer goes on top of what the indicators just drew
    if (this.labels && this.vpPrims.length) {
      this.main.detachPrimitive(this.labels);
      this.main.attachPrimitive(this.labels);
    }
    // on a phone's narrow chart at most a third of it, or there'd be no candles left to look at
    if (this.app.phone?.on) needRight = Math.min(needRight, Math.max(8, Math.round(this.barsInView() / 3)));
    // Room right of the latest bar for PO3's candles; changed only when it changes, so the view stays put.
    if (this.rightRoom !== needRight) {
      this.rightRoom = needRight;
      this.chart.timeScale().applyOptions({ rightOffset: needRight });
    }
    // candle colours from indicators (Pine's barcolor), only on charts drawn from the real bars
    const recolor = ["candles", "hollow", "bars"].includes(this.cfg.type) ? barColorAt : new Map();
    if (recolor.size || this.barColorAt?.size) {
      this.barColorAt = recolor;
      this.main.setData(bars.map((b) => this.pointFor(b)));
    }
    this.chart.panes().forEach((p, i) => p.setStretchFactor(i === 0 ? 1 : 0.28));
    const all = [...markers, ...this.extraMarkers]
      .map((m) => ({ ...m, time: this.toChart(m.time) }))
      .filter((m) => !this.replay || m.time <= this.times.at(-1));
    all.sort((x, y) => x.time - y.time);
    // the arrows are the chart library's; their words ("Sell") go to the label layer, which leaves
    // out the ones there's no room for
    const worded = (m) => m.text && (m.position === "aboveBar" || m.position === "belowBar");
    this.markerWords = all.filter(worded);
    this.markers.setMarkers(all.map((m) => (worded(m) ? { ...m, text: "" } : m)));
  }

  // "14 on RSI 14 (1D)": the numeric inputs, what it's built on, and its timeframe.
  indicatorParamsLabel(ind) {
    const def = BY_ID[ind.id];
    if (!def) return "";
    // like TradingView's legend: no source and no on/off switches
    const onOff = (x) => x.type === "select" && x.options.length === 2 && x.options.includes("Yes") && x.options.includes("No");
    const nums = (def.inputs || [])
      .filter((x) => x.type !== "source" && !onOff(x))
      .map((x) => {
        const v = ind.params?.[x.key] ?? x.default;
        if (x.type !== "time") return v;
        return v ? new Date(v * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : x.key === "to" ? "latest" : "pick a bar";
      })
      .join(" ");
    const src = String(ind.params?.source || "");
    let on = "";
    if (src.startsWith("ind:")) {
      const parent = this.cfg.indicators.find((x) => x.uid === src.split(":")[1]);
      const pd = parent && BY_ID[parent.id];
      on = pd ? ` on ${(/\(([^)]+)\)$/.exec(pd.name)?.[1].split(" / ")[0] || pd.name)} ${this.indicatorParamsLabel(parent)}` : " on (missing)";
    }
    return `${nums}${on}${ind.tf && ind.tf !== this.cfg.tf ? ` (${ind.tf})` : ""}`;
  }

  // ---------- what the label layer asks ----------
  // Boxes no label may cover: the indicator list, and the names the chart library writes beside the
  // price scale (ORB High). The markers' words are handed over here too.
  labelReserved(ctx, size) {
    const out = [];
    if (this.legendBox) out.push({ ...this.legendBox, cover: true });
    ctx.font = '11px -apple-system, "Segoe UI", Roboto, sans-serif';
    for (const ind of this.cfg.indicators) {
      if (ind.hidden) continue;
      for (const o of BY_ID[ind.id]?.outputs || []) {
        if (o.axisLabel !== true) continue;
        const v = this.indResults[ind.uid]?.[o.key]?.findLast?.(Number.isFinite);
        const y = Number.isFinite(v) ? this.main.priceToCoordinate(v) : null;
        if (y == null) continue;
        const w = ctx.measureText(o.label || o.key).width + 12;
        out.push({ x: size.width - w, y: y - 9, w, h: 18 });
      }
    }
    return out;
  }
  // How high and low the candles reach between two places on the chart, in pixels.
  candleReach(x1, x2) {
    const ts = this.chart.timeScale(),
      a = ts.coordinateToLogical(x1),
      b = ts.coordinateToLogical(x2);
    if (a == null || b == null) return null;
    let hi = -Infinity,
      lo = Infinity;
    for (let i = Math.max(0, Math.ceil(a - 0.5)); i <= Math.min(this.shown.length - 1, Math.floor(b + 0.5)); i++) {
      if (this.shown[i].high > hi) hi = this.shown[i].high;
      if (this.shown[i].low < lo) lo = this.shown[i].low;
    }
    const top = hi > -Infinity ? this.main.priceToCoordinate(hi) : null,
      bottom = lo < Infinity ? this.main.priceToCoordinate(lo) : null;
    return top == null || bottom == null ? null : { top, bottom };
  }
  // The bar you're pointing at (the mouse, or where you last tapped), as a place on the chart.
  focusX() {
    const l = this.pointedAt ?? this.tappedAt;
    return l == null ? null : this.logicalToX(l);
  }
  // The chart's own background, a little see-through: what a price at the right is written on.
  paper(alpha = 0.82) {
    return fade(this.lookNow?.bg || css("--bg"), alpha);
  }
  // The words of the arrows in view, for the label layer.
  drawMarkerWords(ctx, size) {
    const list = this.markerWords;
    if (!list?.length || !this.shown.length) return;
    const ts = this.chart.timeScale();
    const arrow = Math.min(30, Math.max(12, ts.options().barSpacing || 6)); // the library's arrow, about
    let i = 0;
    for (const m of list) {
      const x = ts.timeToCoordinate(m.time);
      if (x == null || x < -40 || x > size.width + 40) continue;
      while (i < this.times.length && this.times[i] < m.time) i++;
      const b = this.shown[i];
      if (!b || this.times[i] !== m.time) continue;
      const up = m.position === "aboveBar";
      const y = this.main.priceToCoordinate(up ? b.high : b.low);
      if (y != null) this.labels.add(ctx, { kind: "note", x, y: y + (up ? -1 : 1) * (arrow + 5), side: up ? -1 : 1, size: 11, weight: 400, text: m.text, color: m.color, order: b.time });
    }
  }

  // ---------- legend ----------
  // The indicator a series on the chart belongs to (for double-click), or null.
  indicatorOfSeries(series) {
    if (!series) return null;
    for (const [uid, list] of this.indSeries) if (list.includes(series)) return this.cfg.indicators.find((x) => x.uid === uid) || null;
    return null;
  }

  onCrosshair(p) {
    this.hoveredSeries = p.hoveredSeries || null;
    this.pointedAt = p.point && p.logical != null && !p.paneIndex ? Math.round(p.logical) : null; // its labels show in full
    if (this.app.tool !== "cursor" && this.drawings.temp && p.point) {
      const pts = this.drawings.temp.points;
      const pt = this.adjustPoint(this.pointAt(p), pts.at(-2), this.mods);
      if (pt) {
        pts[pts.length - 1] = pt;
        this.drawings.update();
      }
    }
    const i =
      p.logical != null && p.point
        ? Math.max(0, Math.min(this.shown.length - 1, Math.round(p.logical)))
        : null;
    this.updateLegend(i);
    // only the chart under the mouse passes its crosshair on, so the others can't bounce it back
    if (this.app.settings.syncCrosshair && this.pointerInside && p.time && p.point)
      this.app.syncCrosshair(this, p);
  }

  // How old this chart's prices are, on a source that runs late or stands still: "delayed 11 min", or
  // "prices 38 min old" when the market traded on without them (oldBy in public/lib/sessions.js).
  ageNote(now = Date.now()) {
    const delayed = /delayed/i.test(this.provider || "");
    const min = Math.floor((now / 1000 - this.last) / 60);
    if (!this.last || this.replay || !isMarketOpen(this.cfg.symbol, now)) return { tag: delayed ? "delayed" : "", old: false };
    if (!oldBy(this.cfg.symbol, this.last, now)) return { tag: !delayed ? "" : min >= 1 && min < 20 ? `delayed ${min} min` : "delayed", old: false };
    const age = min < 90 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
    const at = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(this.last * 1000));
    return { tag: `prices ${age} old`, old: true, said: `The newest price on this chart is from ${at}, ${age} ago, though this market is open. ${(this.provider || "").split(" ")[0]} hasn't sent a newer one yet, so your alerts on it wait until it does.` };
  }

  // "Market closed · opens Sun 6:00 PM" while this chart's market is shut, or "" while it trades.
  // Stopped against the calendar (a halt, a closure nobody planned): "No trades since 12:00 PM".
  // Worked out once a minute (and again when the symbol or the market hours change).
  closedNote(now = Date.now()) {
    const minute = Math.floor(now / 60000);
    const m = this.closedMemo;
    if (m && m.minute === minute && m.symbol === this.cfg.symbol) return m.text;
    let text = "";
    try {
      const stopped = stoppedSince(this.cfg.symbol, now);
      if (stopped) {
        const at = new Date(stopped * 1000);
        const today = at.toDateString() === new Date(now).toDateString();
        text = `No trades since ${new Intl.DateTimeFormat(undefined, { ...(today ? {} : { weekday: "short" }), hour: "numeric", minute: "2-digit" }).format(at)}`;
      } else if (!isMarketOpen(this.cfg.symbol, now)) {
        const at = nextOpen(this.cfg.symbol, now);
        const sameDay = at && new Date(at).toDateString() === new Date(now).toDateString();
        const when = at ? new Intl.DateTimeFormat(undefined, { ...(sameDay ? {} : { weekday: "short" }), hour: "numeric", minute: "2-digit" }).format(at) : "";
        text = when ? `Market closed · opens ${when}` : "Market closed";
      }
    } catch {
      text = "";
    }
    this.closedMemo = { minute, symbol: this.cfg.symbol, text };
    return text;
  }

  updateLegend(index = null) {
    const n = this.shown.length;
    const i = index ?? n - 1;
    // Just the symbol and timeframe (no open, high, low, close). Where the data comes from shows
    // only when it's delayed (the bridge is off, or for someone you let in); the notes
    // about it show when you hover the name.
    const age = this.ageNote();
    this.ageShown = age.tag;
    const name = `${ticker(this.cfg.symbol)} · ${this.cfg.tf}`;
    const tip = [...(age.said ? [age.said] : []), ...(this.notes || []), "Click to change the symbol"].join("\n");
    let html = `<div class="row"><span class="title" data-act="symbol" title="${esc(tip)}">${esc(name)}</span><button class="legend-reload" data-act="reload" title="Reload this chart: its candles and indicators, fetched again">${ICON.reload}</button>${age.tag && !age.old ? `<span class="delayed-tag" title="${esc(tip)}">${esc(age.tag)}</span>` : ""}`;
    if (age.old) html += `<button class="guard-tag bad" data-act="age" title="${esc(age.said)}">${esc(age.tag)} · alerts wait</button>`;
    // While the market is shut (CME's 5 to 6pm New York break, the weekend, holidays), the chart
    // says so and when it opens again (this device's time), so a still chart doesn't look broken.
    const closed = (this.closedShown = this.closedNote());
    if (closed) html += `<span class="closed-tag" title="No trading right now, so the chart stays still until then">${esc(closed)}</span>`;
    // Wrong candles from NinjaTrader that can't be put right for now (the ones that can need no word).
    // The words are in the tip, and
    // on a phone (or with a click) in a note.
    if (this.guard?.short || this.guard?.bad)
      html += `<button class="guard-tag bad" data-act="guard" title="${esc(this.notes?.[0] || "")}">${this.guard.short ? "candles missing" : "candles wrong"}${this.guard.bad ? " · alerts wait" : ""}</button>`;
    html += "</div>";
    // The arrow under the indicators folds them away (TradingView's legend arrow); each chart
    // remembers it. Notes about where the data comes from stay visible either way.
    const count = this.cfg.compare.length + this.cfg.indicators.filter((x) => BY_ID[x.id]).length;
    // Folded until you open it (legendCollapsed: false), so nothing runs across the candles.
    const folded = this.cfg.legendCollapsed !== false && count > 0;
    const toggle = count
      ? `<div class="row"><button class="legend-toggle" data-act="fold" aria-expanded="${!folded}" title="${folded ? "Show the indicators, their values and settings" : "Fold the indicators away"}">${folded ? `${ICON.down}<span>${count}<i> indicator${count === 1 ? "" : "s"}</i></span>` : ICON.up}</button></div>`
      : "";
    this.legendEl.classList.toggle("open", !folded && count > 0);
    const names = folded ? {} : indicatorNames(this.cfg.indicators, BY_ID, this.cfg.tf);
    if (folded) html += toggle;
    for (const sym of folded ? [] : this.cfg.compare) {
      html += `<div class="row ind" data-compare="${esc(sym)}"><span class="name">${esc(ticker(sym))} (compare)</span><span class="acts"><button data-act="rmcompare" title="Remove">${ICON.x}</button></span></div>`;
    }
    for (const ind of folded ? [] : this.cfg.indicators) {
      const def = BY_ID[ind.id];
      if (!def) continue;
      const res = this.indResults[ind.uid] || {};
      const shown = def.outputs.filter((o) => !o.hidden && Number.isFinite(res[o.key]?.[i]));
      // the first few values; every one of them, and every setting, is in the tip (and on a phone, a tap)
      const MOST = 3;
      const vals = res.error
        ? `<span class="down">${esc(res.error)}</span>`
        : res.pending
          ? '<span class="muted">loading…</span>'
          : shown
              .slice(0, MOST)
              .map((o) => `<span style="color:${ind.colors?.[o.key] || o.color}">${fmtPrice(res[o.key][i])}</span>`)
              .join(" ") + (shown.length > MOST ? ` <span class="muted">+${shown.length - MOST}</span>` : "");
      const tip = [def.name, ...settingsOf(ind, def).map(([k, v]) => `${k}: ${v}`), ...(shown.length ? ["", ...shown.map((o) => `${o.label || o.key}  ${fmtPrice(res[o.key][i])}`)] : [])].join("\n");
      html += `<div class="row ind${ind.hidden ? " off" : ""}" data-uid="${ind.uid}"><span class="name" title="${esc(tip)}">${esc(names[ind.uid] || def.name)}</span><span class="vals">${vals}</span><span class="acts"><button data-act="settings" title="Settings">${ICON.gear}</button><button data-act="hide" title="${ind.hidden ? "Show" : "Hide"}">${ICON.eye}</button><button data-act="remove" title="Remove">${ICON.x}</button></span></div>`;
    }
    if (!folded) html += toggle;
    if (html !== this.legendHtml) this.legendEl.innerHTML = this.legendHtml = html; // only what changed: a press isn't lost
    this.legendEl.ondblclick = (e) => {
      if (e.target.closest("button")) return;
      const uid = e.target.closest("[data-uid]")?.dataset.uid;
      const ind = this.cfg.indicators.find((x) => x.uid === uid);
      if (ind) this.app.openIndicatorSettings(this, ind);
    };
    this.legendEl.onclick = (e) => {
      const btn = e.target.closest("[data-act]");
      // on a phone there's no hovering: a tap on an indicator opens what you can do with it
      const row = !btn && this.app.phone?.on && e.target.closest("[data-uid]");
      if (row) return this.app.phone.indicatorSheet(this, row.dataset.uid);
      if (!btn) return;
      const act = btn.dataset.act;
      if (act === "symbol") return this.app.openSymbolSearch();
      if (act === "reload") return this.reload();
      if (act === "guard") return this.app.toast(this.notes?.[0] || "");
      if (act === "age") return this.app.toast(this.ageNote().said || "");
      if (act === "fold") {
        this.cfg.legendCollapsed = !folded;
        this.app.persist();
        return this.updateLegend();
      }
      if (act === "rmcompare") {
        this.cfg.compare = this.cfg.compare.filter(
          (s) => s !== btn.closest("[data-compare]").dataset.compare,
        );
        this.app.persist();
        return this.load({ keepView: true });
      }
      const uid = btn.closest("[data-uid]")?.dataset.uid;
      const ind = this.cfg.indicators.find((x) => x.uid === uid);
      if (!ind) return;
      if (act === "remove") this.removeIndicator(uid);
      if (act === "hide") {
        ind.hidden = !ind.hidden;
        this.render(false);
        this.app.persist();
      }
      if (act === "settings") this.app.openIndicatorSettings(this, ind);
    };
  }

  // ---------- indicators ----------
  addIndicator(id, params = {}) {
    const uid = newUid();
    this.cfg.indicators.push({ uid, id, params });
    this.render(false);
    this.app.persist();
    return uid;
  }
  removeIndicator(uid) {
    this.cfg.indicators = this.cfg.indicators.filter((x) => x.uid !== uid);
    this.render(false);
    this.app.persist();
  }

  // ---------- drawing tools ----------
  pointAt(p) {
    if (p.paneIndex) return null; // drawings live on the price pane only
    if (!p.point || p.logical == null) return null;
    const logical =
      this.chart.timeScale().coordinateToLogical(p.point.x) ?? p.logical;
    const price = this.main.coordinateToPrice(p.point.y);
    const time = this.timeOfLogical(logical);
    return price == null || time == null ? null : { time, price };
  }

  onClick(p) {
    const tool = this.app.tool;
    if (tool === "anchor-pick") {
      const pick = this.app.pendingAnchor;
      const ind = pick?.pane === this && this.cfg.indicators.find((x) => x.uid === pick.uid);
      const pt = this.pointAt(p);
      if (!ind || !pt) return;
      // Snap to the raw bar under the click (works on Renko/Heikin Ashi too).
      let i = this.bars.findIndex((b) => b.time > pt.time) - 1;
      if (i < 0) i = this.bars.length - 1;
      ind.params = { ...ind.params, [pick.key]: this.bars[i].time };
      this.app.pendingAnchor = null;
      this.app.setTool("cursor");
      this.render(false);
      this.app.persist();
      this.app.toast("Anchored.");
      return;
    }
    if (tool === "replay-pick") {
      const pt = this.pointAt(p);
      if (!pt) return;
      // map the clicked time back to the raw bars (works for Renko/Heikin Ashi too)
      let i = this.bars.findIndex((b) => b.time > pt.time) - 1;
      if (i < 0) i = this.bars.length - 1;
      this.app.setTool("cursor");
      this.startReplay(Math.max(1, i));
      return;
    }
    if (tool === "cursor") {
      if (!p.point) return;
      this.tappedAt = p.logical != null && this.touchedAt && Date.now() - this.touchedAt < 1000 ? Math.round(p.logical) : null; // a tap on a small arrow opens it
      this.drawings.selected = this.drawings.hitTest(p.point.x, p.point.y);
      this.drawings.update();
      const trade = !this.drawings.selected && this.extras.tradeAt(p.point.x, p.point.y);
      if (trade) this.app.openTradeReplay?.(trade); // a tap on one of your trades: its replay
      return;
    }
    const def = TOOL_BY_ID[tool];
    const d = this.drawings;
    const pt = this.adjustPoint(this.pointAt(p), d.temp?.points.at(-2), p.mods);
    if (!def || !pt) return;
    if (!d.temp) {
      d.temp = { id: newUid(), type: tool, points: [pt] };
      if (def.points > 1) d.temp.points.push({ ...pt });
    } else {
      d.temp.points[d.temp.points.length - 1] = pt;
      if (d.temp.points.length < def.points) d.temp.points.push({ ...pt });
      else d.temp.done = true;
    }
    if (def.points === 1) d.temp.done = true;
    if (d.temp.done) {
      const item = d.temp;
      delete item.done;
      d.temp = null;
      if (item.type === "text") {
        const text = prompt("Note text:", "");
        if (!text) {
          d.update();
          this.app.setTool("cursor");
          return;
        }
        item.text = text;
      }
      d.items.push(item);
      d.selected = item;
      this.app.saveDrawings(this.cfg.symbol, d.items);
      if (!this.app.settings.stayInDrawMode) this.app.setTool("cursor");
    }
    d.update();
  }

  // Shift locks the line to 45° steps from `anchor`; Ctrl (Cmd on Mac) snaps to the bar's open, high, low or close.
  adjustPoint(pt, anchor, mods) {
    if (!pt || !mods) return pt;
    let { time, price } = pt;
    if (mods.shiftKey && anchor) {
      const a = { x: this.timeToX(anchor.time), y: this.main.priceToCoordinate(anchor.price) };
      const b = { x: this.timeToX(time), y: this.main.priceToCoordinate(price) };
      if (a.x != null && a.y != null && b.x != null && b.y != null) {
        const c = constrain45(a, b);
        const t = this.timeOfLogical(this.chart.timeScale().coordinateToLogical(c.x));
        const pr = this.main.coordinateToPrice(c.y);
        if (t != null) time = c.axis === "v" ? anchor.time : t;
        if (pr != null) price = c.axis === "h" ? anchor.price : pr;
      }
    }
    if ((mods.ctrlKey || mods.metaKey) && this.shown.length) {
      const l = this.logicalOf(time);
      const bar = this.shown[Math.max(0, Math.min(this.shown.length - 1, Math.round(l)))];
      time = bar.time;
      price = snapToOHLC(bar, price);
    }
    return { ...pt, time, price };
  }

  // Cursor tool: drag a drawing to move it, or drag one of its points to resize it.
  startDrag(e) {
    if (this.app.tool !== "cursor" || e.button !== 0) return;
    const r = this.chartEl.getBoundingClientRect();
    const x0 = e.clientX - r.left,
      y0 = e.clientY - r.top;
    if (y0 > this.chart.panes()[0].getHeight()) return;
    const d = this.drawings;
    const handle = d.selected ? d.handleAt(d.selected, x0, y0) : -1;
    const item = handle >= 0 ? d.selected : d.hitTest(x0, y0);
    if (!item) return;
    e.stopPropagation(); // keeps the chart from panning while the drawing moves
    e.preventDefault();
    d.selected = item;
    d.update();
    const orig = item.points.map((p) => ({ ...p }));
    const ts = this.chart.timeScale();
    const move = (ev) => {
      const x = ev.clientX - r.left,
        y = ev.clientY - r.top;
      if (handle >= 0) {
        const pt = this.pointAt({ point: { x, y }, logical: ts.coordinateToLogical(x) });
        const anchor = orig[handle === 0 ? 1 : 0];
        if (pt) item.points[handle] = this.adjustPoint(pt, anchor, ev);
      } else {
        item.points = orig.map((p) => {
          const time = this.timeOfLogical(ts.coordinateToLogical(this.timeToX(p.time) + x - x0));
          const price = this.main.coordinateToPrice(this.main.priceToCoordinate(p.price) + y - y0);
          return time == null || price == null ? p : { ...p, time, price };
        });
      }
      d.update();
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      if (item.points.some((p, i) => p.time !== orig[i].time || p.price !== orig[i].price))
        this.app.saveDrawings(this.cfg.symbol, d.items);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }

  // Dragging: the chart follows the mouse, sideways through time and up and down in price. Moving
  // the price lets go of the automatic fit; double-click the price scale (or change symbol or
  // timeframe) to fit the candles again.
  freeMove(e) {
    const ts = this.chart.timeScale();
    const ps = this.main.priceScale();
    const r0 = ts.getVisibleLogicalRange();
    const p0 = ps.getVisibleRange?.();
    const w = ts.width(),
      h = this.chart.panes()[0].getHeight();
    if (!r0 || !w || !h) return;
    const log = !!this.cfg.log && p0 && p0.from > 0;
    const f = log ? Math.log : (v) => v,
      g = log ? Math.exp : (v) => v;
    const x0 = e.clientX,
      y0 = e.clientY;
    let moved = false,
      priced = false;
    document.body.classList.add("moving-chart");
    const move = (ev) => {
      const dx = ev.clientX - x0,
        dy = ev.clientY - y0;
      if (!moved && Math.hypot(dx, dy) < 3) return;
      moved = true;
      this.userAt = performance.now(); // Time and Date range sync follow it
      const bars = ((r0.to - r0.from) / w) * dx;
      ts.setVisibleLogicalRange({ from: r0.from - bars, to: r0.to - bars });
      if (p0 && Math.abs(dy) > 2) {
        const shift = ((f(p0.to) - f(p0.from)) / h) * dy;
        ps.setVisibleRange({ from: g(f(p0.from) + shift), to: g(f(p0.to) + shift) });
        priced = true;
      }
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      document.body.classList.remove("moving-chart");
      if (!moved) {
        // a plain click: what a click on the chart does (with the cursor, select or let go of a drawing)
        const r = this.chartEl.getBoundingClientRect();
        const x = x0 - r.left,
          y = y0 - r.top;
        if (this.app.tool === "cursor") this.onClick({ point: { x, y }, logical: ts.coordinateToLogical(x), paneIndex: 0, mods: e });
        return;
      }
      // the click that ends a drag doesn't place a drawing point
      const eat = (ev) => {
        ev.stopPropagation();
        ev.preventDefault();
      };
      window.addEventListener("click", eat, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", eat, true), 50);
      if (priced && !this.app.freeMoveTold) {
        this.app.freeMoveTold = true;
        this.app.toast("Double-click the price scale to fit the candles again.");
      }
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }

  deleteSelectedDrawing() {
    const d = this.drawings;
    if (!d.selected) return false;
    d.items = d.items.filter((x) => x !== d.selected);
    d.selected = null;
    d.update();
    this.app.saveDrawings(this.cfg.symbol, d.items);
    return true;
  }

  clearDrawings() {
    this.drawings.items = [];
    this.drawings.selected = null;
    this.drawings.temp = null;
    this.drawings.update();
    this.app.saveDrawings(this.cfg.symbol, []);
  }

  // A drawing tool turns off dragging the chart (a drag draws), but the mouse wheel still zooms.
  setInteractive(on) {
    this.chart.applyOptions({
      handleScroll: on || { mouseWheel: true, pressedMouseMove: false, horzTouchDrag: false, vertTouchDrag: false },
      handleScale: on || { mouseWheel: true, pinch: false, axisPressedMouseMove: false, axisDoubleClickReset: true },
    });
    if (on && this.drawings.temp) {
      this.drawings.temp = null;
      this.drawings.update();
    }
  }

  // ---------- live updates ----------
  startLive() {
    this.stopLive();
    if (this.dead || this.replay || !this.bars.length) return;
    const ex = exchange(this.cfg.symbol);
    const wsTf = BINANCE_WS_TF[this.cfg.tf];
    if (ex === "BINANCE" && this.provider === "Binance" && wsTf)
      this.openSocket(ticker(this.cfg.symbol).toLowerCase(), wsTf, 0);
    else if (ex === "BINANCE" && this.provider === "Binance futures" && wsTf && wsTf !== "1s")
      this.openSocket(ticker(this.cfg.symbol).toLowerCase().replace(/\.p$/, ""), wsTf, 0, ["wss://fstream.binance.com/ws/"]);
    else this.poll();
  }

  openSocket(sym, interval, hostIdx, hosts = [
    "wss://stream.binance.com:9443/ws/",
    "wss://data-stream.binance.vision/ws/",
  ]) {
    if (hostIdx >= hosts.length) return this.poll();
    let opened = false;
    const ws = new WebSocket(`${hosts[hostIdx]}${sym}@kline_${interval}`);
    this.ws = ws;
    this.wsAt = Date.now();
    ws.onopen = () => {
      opened = true;
    };
    ws.onmessage = (m) => {
      this.wsAt = Date.now();
      const k = JSON.parse(m.data).k;
      if (k)
        this.merge([
          {
            time: k.t / 1000,
            open: +k.o,
            high: +k.h,
            low: +k.l,
            close: +k.c,
            volume: +k.v,
          },
        ]);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (!opened) this.openSocket(sym, interval, hostIdx + 1, hosts);
      else this.liveTimer = setTimeout(() => this.startLive(), 3000);
    };
  }

  poll() {
    // NinjaTrader's charts refresh twice a second (the last candle glides between them); less often
    // on the public link in a month it's near Google's free data allowance (app.every).
    const every = (ms, fast) => this.app.every?.(ms, fast) ?? ms;
    const kind = () =>
      this.provider === "NinjaTrader"
        ? every(500, true)
        : ["BINANCE", "COINBASE", "KRAKEN", "BYBIT", "BLOFIN"].includes(exchange(this.cfg.symbol))
          ? every(3000)
          : every(10000);
    // Each run of the refresh loop has its own number: a refresh still on its way when the chart
    // stops (a new symbol, a reload) is dropped, so it never puts another symbol's prices in.
    const gen = (this.liveGen = (this.liveGen || 0) + 1);
    const tick = async () => {
      this.liveTimer = null;
      this.ticking = true;
      try {
        const r = await api.candles(this.cfg.symbol, this.cfg.tf, 5, true);
        if (gen !== this.liveGen) return;
        // NQ1! rolled to the next contract (or the source changed): reload the whole chart, so it
        // shows one contract's history joined the way the source joins them, not two mixed together.
        if (r.contract && this.contract && r.contract !== this.contract) {
          this.app.toast(`${ticker(this.cfg.symbol)} rolled to ${r.contract}.`);
          return void this.load({ keepView: true });
        }
        // The source changed (the bridge came on after this chart loaded from Yahoo, or went off):
        // reload all of it, so the history and the label come from one place. When that came from the old
        // one again (NinjaTrader has the newest candles at hand, and is slow with the history), the next
        // try is 20 seconds later.
        const was = this.provider;
        const other = r.provider && was && r.provider !== was && r.provider !== "fixture";
        if (other && !(this.turned?.to === r.provider && Date.now() - this.turned.at < 20000))
          return void Promise.resolve(this.load({ keepView: true })).then(() => {
            this.turned = this.provider === was ? { to: r.provider, at: Date.now() } : null;
          });
        if (!other) {
          this.last = r.last || 0;
          if (this.guardChanged(r)) return void this.load({ keepView: true });
          this.merge(r.candles);
        }
      } catch {
        /* keep trying */
      } finally {
        if (gen === this.liveGen) this.ticking = false;
      }
      if (gen === this.liveGen && !this.liveTimer) this.liveTimer = setTimeout(tick, kind());
    };
    // Back on this tab, or the device woke up: refresh at once instead of waiting for the next turn.
    this.pollNow = () => {
      if (gen !== this.liveGen || this.ticking || !this.liveTimer) return;
      clearTimeout(this.liveTimer);
      tick();
    };
    this.liveTimer = setTimeout(tick, kind());
  }

  // NinjaTrader's candles went wrong while this chart was open, or can be rebuilt by now
  // (lib/candleguard.js): the whole chart is fetched again, at most twice a minute, so no wrong
  // candle stays on it. So is one with a candle on it from later than now.
  guardChanged(r) {
    const now = Date.now();
    const ahead = isIntraday(this.cfg.tf) && r.candles?.length && this.bars.at(-1)?.time > Math.max(r.candles.at(-1).time, now / 1000 + 120);
    const news = r.guard && (!this.guard || Boolean(this.guard.bad) !== Boolean(r.guard.bad));
    // (these few newest candles can be right again while older ones on the chart are still left out)
    const over = this.guard?.bad && !r.guard;
    // older ones were put right for good meanwhile
    const mended = (r.rev || null) !== (this.rev || null);
    if (!(ahead || news || over || mended) || now - (this.guardAt || 0) < 30000) return false;
    this.guardAt = now;
    return true;
  }

  // The chart is in view again (the tab, the phone screen, the laptop lid): catch up now.
  catchUp() {
    if (this.dead || this.replay || !this.bars.length) return;
    // a crypto feed that went quiet while the device slept: its connection can be dead without
    // saying so, so it's opened again (the candles missed meanwhile are fetched with the first price)
    if (this.ws && Date.now() - this.wsAt > 20000) this.startLive();
    this.pollNow?.();
  }

  stopLive() {
    this.liveGen = (this.liveGen || 0) + 1;
    this.ticking = false;
    this.pollNow = null;
    clearTimeout(this.liveTimer);
    this.liveTimer = null;
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      ws.close();
    }
  }

  merge(newBars) {
    if (!this.bars.length || this.replay || !newBars?.length) return;
    const fresh = newBars.some((b, i) => i && b.time <= newBars[i - 1].time)
      ? [...new Map(newBars.map((b) => [b.time, b])).values()].sort((a, b) => a.time - b.time)
      : newBars;
    // The last candles NinjaTrader drew before the bridge went off stay until the delayed prices
    // pass them (see liveTail).
    if (this.heldUntil) {
      if (fresh.at(-1).time <= this.heldUntil) return;
      this.heldUntil = 0;
    }
    // None of these candles is one the chart already has, and the first comes more than a candle
    // after its last: some in between were missed. Fetch them all first, so none is left out.
    const lastBefore = this.bars.at(-1).time;
    if (fresh[0].time > lastBefore && fresh[0].time - lastBefore > parseTf(this.cfg.tf).seconds * 1.5) return void this.backfill(lastBefore);
    let added = 0,
      changed = false,
      older = false;
    for (const b of fresh) {
      const last = this.bars.at(-1);
      if (b.time > last.time) {
        this.bars.push(b);
        added++;
        changed = true;
        continue;
      }
      // a candle the chart has: the latest one still forming, or one just before it that closed
      // or was corrected since
      let j = this.bars.length - 1;
      while (j > 0 && this.bars[j].time > b.time && this.bars.length - j < 12) j--;
      const had = this.bars[j];
      if (had.time !== b.time || (had.open === b.open && had.high === b.high && had.low === b.low && had.close === b.close && had.volume === b.volume)) continue;
      this.bars[j] = b;
      changed = true;
      if (j < this.bars.length - 1) older = true;
    }
    if (this.cfg.compare.length) this.refreshCompare();
    if (!changed) return;
    const last = this.bars.at(-1);
    this.app.onPrice(this.cfg.symbol, last.close);
    const simple = this.isSimple();
    const now = Date.now();
    // More than one new candle at once, or an earlier one changed: the whole chart is drawn again
    // (its candles and its indicators' times line up again), not just the latest candle.
    let full = added > 1 || older;
    if (simple && !full) {
      this.shown = this.bars;
      if (added) this.times.push(this.toChart(last.time));
      if (this.times.length !== this.bars.length) full = true;
      else this.drawLast(added > 0);
    }
    if (full) this.needFull = true;
    if (now - (this.mtfCheckedAt || 0) > 60000) {
      this.mtfCheckedAt = now;
      for (const [tf, h] of Object.entries(this.mtf || {})) if (now - h.at > 60000) this.loadMtf(tf);
    }
    // The indicators are worked out again as prices come in: at once when a new bar opens, otherwise
    // every 1.5 s, or less often when that would keep this device busy (8 charts on a phone).
    // Charts take turns (app.queueRefresh), so they never all redraw at once, and a tab you can't
    // see waits until you look at it.
    if (full || !simple || added || now - (this.lastFull || 0) > this.refreshEvery()) {
      this.lastFull = now;
      this.app.queueRefresh(this);
    }
  }

  // Draw the latest candle. A device that's falling behind (app.liveGap) draws it less often, but
  // always draws a new bar at once and the latest price in the end.
  drawLast(now = false) {
    clearTimeout(this.drawTimer);
    const gap = this.app.liveGap || 0,
      wait = gap - (Date.now() - (this.drawnAt || 0));
    if (!now && wait > 0) return (this.drawTimer = setTimeout(() => this.drawLast(true), wait));
    if (this.dead || !this.bars.length) return;
    this.drawnAt = Date.now();
    const last = this.bars.at(-1);
    try {
      this.glide(this.pointFor(last));
      this.volume?.update(this.volPoint(last));
    } catch {
      /* the chart was rebuilt meanwhile */
    }
  }

  // Chart types whose latest bar is the latest candle (not Heikin Ashi, Renko and the like).
  isSimple() {
    return ["candles", "hollow", "bars", "line", "linemarkers", "step", "area", "baseline", "columns"].includes(this.cfg.type);
  }

  // How often the indicators may be redone while prices come in: 1.5 s, or longer when this
  // device needs it, so all the charts' indicators together use at most about a quarter of it.
  refreshEvery() {
    const charts = this.app.panes?.length || 1;
    return Math.min(15000, Math.max(1500, (this.refreshMs || 0) * charts * 4));
  }

  // Redo the indicators (or the whole chart, for Heikin Ashi and the like) with the latest prices.
  refreshNow() {
    if (this.dead || !this.bars.length) return;
    const t = performance.now();
    this.lastFull = Date.now();
    const full = this.needFull || !this.isSimple();
    this.needFull = false;
    try {
      if (full) this.render(false);
      else {
        this.renderIndicators();
        this.updateLegend();
      }
    } catch (e) {
      // Something didn't draw: draw the whole chart again from its candles, so no indicator is
      // left off until someone hides and shows it.
      console.warn("Chart refresh failed, drawing it again:", e);
      if (!full) this.render(false);
    }
    const ms = performance.now() - t;
    this.refreshMs = this.refreshMs ? this.refreshMs * 0.7 + ms * 0.3 : ms;
  }

  // The latest candle glides to each new price over a third of a second instead of jumping, so
  // the chart moves the way prices do. Only the drawing glides: the bar, the indicators and the
  // alerts have the new price at once.
  // Every glide frame redraws the chart, so it's smooth on 1 or 2 charts, lighter (20 frames a
  // second) on 3 or 4, and with more charts, or on a device that's slow to redraw, the candle
  // steps straight to the new price, as TradingView's multi-chart layouts do.
  glide(to) {
    cancelAnimationFrame(this.glideFrame);
    const key = "close" in to ? "close" : "value";
    const from = this.glideAt;
    const same = from && from.time === to.time && Number.isFinite(from[key]) && Number.isFinite(to[key]);
    const charts = this.app.panes?.length || 1;
    const gap = charts <= 2 ? 0 : charts <= 4 && !(this.refreshMs > 200) ? 50 : -1;
    if (!same || gap < 0 || from[key] === to[key] || document.hidden || this.replay) {
      this.main.update(to);
      this.glideAt = to;
      return;
    }
    const start = performance.now(),
      MS = 320,
      a = from[key],
      b = to[key];
    let drawn = 0;
    const step = (now) => {
      const t = Math.min(1, (now - start) / MS);
      if (t < 1 && now - drawn < gap) return (this.glideFrame = requestAnimationFrame(step));
      drawn = now;
      const v = a + (b - a) * (1 - (1 - t) ** 3); // eases out
      const p = t >= 1 ? to : key === "close" ? { ...to, close: v, high: Math.max(from.high, v), low: Math.min(from.low, v) } : { ...to, value: v };
      try {
        this.main.update(p);
      } catch {
        return; // the chart was rebuilt meanwhile
      }
      this.glideAt = p;
      if (t < 1) this.glideFrame = requestAnimationFrame(step);
    };
    this.glideFrame = requestAnimationFrame(step);
  }

  // ---------- bar replay ----------
  startReplay(index) {
    this.stopLive();
    this.replay = {
      index: Math.max(1, Math.min(index, this.bars.length - 1)),
      playing: false,
      speed: 2,
    };
    let bar = this.el.querySelector(".replay-bar");
    if (!bar) {
      bar = document.createElement("div");
      bar.className = "replay-bar";
      bar.innerHTML = `<span class="hint">Replay</span>
        <button data-r="back" title="Step back">&#9664;&#9664;</button>
        <button data-r="play" title="Play / pause">&#9654;</button>
        <button data-r="fwd" title="Step forward">&#9654;&#9654;</button>
        <select data-r="speed" title="Speed"><option value="0.5">0.5x</option><option value="1">1x</option><option value="2" selected>2x</option><option value="5">5x</option><option value="10">10x</option></select>
        <button data-r="pick" title="Pick a new start bar">Jump to…</button>
        ${this.app.panes.length > 1 ? `<label class="hint" title="Replay every chart in the layout to the same moment"><input type="checkbox" data-r="sync" ${this.app.settings.syncReplay ? "checked" : ""}> All charts</label>` : ""}
        <button data-r="exit" title="Back to live">Exit</button>`;
      this.el.appendChild(bar);
      bar.addEventListener("click", (e) => {
        const r = e.target.closest("[data-r]")?.dataset.r;
        if (r === "back") this.replayStep(-1);
        if (r === "fwd") this.replayStep(1);
        if (r === "play") this.toggleReplay();
        if (r === "pick") this.app.setTool("replay-pick");
        if (r === "exit") this.stopReplay();
      });
      const sync = bar.querySelector('[data-r="sync"]');
      if (sync)
        sync.onchange = (e) => {
          this.app.settings.syncReplay = e.target.checked;
          this.app.persist();
          if (e.target.checked) this.app.onReplayStart?.(this);
          else this.app.onReplayStop?.(this, { keepSelf: true });
        };
      bar.querySelector('[data-r="speed"]').onchange = (e) => {
        this.replay.speed = Number(e.target.value);
        if (this.replay.playing) {
          this.toggleReplay();
          this.toggleReplay();
        }
      };
    }
    this.render(false);
    this.app.onReplayStart?.(this);
  }

  // Follow another chart's replay: show only the bars that had finished by `endTime`.
  replayTo(endTime) {
    const sec = parseTf(this.cfg.tf).seconds, anchor = anchorOf(this.cfg.symbol), market = hoursOf(this.cfg.symbol);
    let i = this.bars.length - 1;
    while (i > 0 && barEnd(this.bars[i].time, sec, anchor, market) > endTime) i--;
    if (!this.replay) {
      this.stopLive();
      this.replay = { index: i, playing: false, speed: 2, follower: true };
      this.el.querySelector(".replay-bar")?.remove();
      const tag = document.createElement("div");
      tag.className = "replay-bar follower";
      tag.innerHTML = '<span class="hint">Synced replay</span>';
      this.el.appendChild(tag);
    } else this.replay.index = i;
    this.render(false);
  }

  replayStep(dir) {
    if (!this.replay) return;
    const next = this.replay.index + dir;
    if (next < 1 || next >= this.bars.length) {
      if (this.replay.playing) this.toggleReplay();
      return;
    }
    this.replay.index = next;
    this.render(false);
    this.app.onReplayBar?.(this, this.bars[next]);
  }

  toggleReplay() {
    if (!this.replay) return;
    this.replay.playing = !this.replay.playing;
    clearInterval(this.replayTimer);
    if (this.replay.playing)
      this.replayTimer = setInterval(
        () => this.replayStep(1),
        1000 / this.replay.speed,
      );
    const btn = this.el.querySelector('[data-r="play"]');
    if (btn)
      btn.innerHTML = this.replay.playing ? "&#10074;&#10074;" : "&#9654;";
  }

  stopReplay() {
    clearInterval(this.replayTimer);
    const wasFollower = this.replay?.follower;
    this.replay = null;
    this.el.querySelector(".replay-bar")?.remove();
    this.render(true);
    this.startLive();
    if (!wasFollower) this.app.onReplayStop?.(this);
  }

  // ---------- export ----------
  screenshot() {
    const canvas = this.chart.takeScreenshot(true);
    const ctx = canvas.getContext("2d");
    ctx.font = "600 14px -apple-system, Segoe UI, Roboto, sans-serif";
    ctx.fillStyle = css("--text");
    ctx.fillText(`${ticker(this.cfg.symbol)} · ${this.cfg.tf}`, 12, 22);
    return canvas;
  }

  // ---------- tables indicators show in a corner (Pine's table.new) ----------
  // panel: { position: "top_right" | "top_left" | "bottom_right" | "bottom_left" | "middle_right"...,
  //          rows: [[{ text, color, background, span, align, size }]] }
  placeTopLeftPanels() {
    const box = this.panelEls?.top_left;
    if (box) box.style.top = `${Math.max(36, this.legendEl.offsetTop + this.legendEl.offsetHeight + 6)}px`;
  }

  showPanels(panels) {
    this.panelEls ||= {};
    for (const el of Object.values(this.panelEls)) el.innerHTML = "";
    const sizes = { tiny: 10, small: 11, normal: 13, large: 16, huge: 22 };
    for (const p of panels) {
      if (!Array.isArray(p.rows) || !p.rows.length) continue;
      const pos = /^(top|middle|bottom)_(left|center|right)$/.test(p.position) ? p.position : "top_right";
      let box = this.panelEls[pos];
      if (!box) {
        box = this.panelEls[pos] = document.createElement("div");
        box.className = `ind-panels ${pos.replace("_", " ")}`;
        this.el.appendChild(box);
      }
      const rows = p.rows
        .map((r) => `<tr>${r.map((c) => `<td${c.span > 1 ? ` colspan="${c.span}"` : ""} style="${c.color ? `color:${esc(c.color)};` : ""}${c.background ? `background:${esc(c.background)};` : ""}${c.align ? `text-align:${esc(c.align)};` : ""}${sizes[c.size] ? `font-size:${sizes[c.size]}px;` : ""}">${esc(String(c.text ?? "")).replace(/\n/g, "<br>")}</td>`).join("")}</tr>`)
        .join("");
      // offsetY: empty space above it, as a % of the chart's height (a watermark's "vertical offset")
      const gap = p.offsetY > 0 ? ` style="margin-top:${Math.round((this.el.clientHeight * Math.min(p.offsetY, 100)) / 100)}px"` : "";
      box.insertAdjacentHTML("beforeend", `<table class="ind-panel${p.plain ? " plain" : ""}"${gap}>${rows}</table>`);
    }
    this.placeTopLeftPanels();
  }

  // ---------- Clock + Bar Countdown + % Change (the indicator's panel, bottom right) ----------
  // The time in Chicago (or the zone picked), the time left in the bar, and the change since the
  // trading day opened (5pm Chicago on futures), green when up and red when down.
  updateClock() {
    const el = this.clockEl,
      c = this.clockPanel;
    if (!c || !this.shown.length) {
      if (el.style.display !== "none") el.style.display = "none";
      return;
    }
    const zone = { Chicago: "America/Chicago", "New York": "America/New_York", "My PC": undefined }[c.zone] ?? "America/Chicago";
    const clock = new Date().toLocaleTimeString("en-GB", { hour12: false, timeZone: zone });
    let left = "";
    try {
      const step = parseTf(this.cfg.tf).seconds;
      const s = Math.ceil(barEnd(this.bars.at(-1).time, step, anchorOf(this.cfg.symbol), hoursOf(this.cfg.symbol)) - Date.now() / 1000);
      if (step < 86400 && s > 0 && s <= step && !this.replay) {
        const two = (n) => String(n).padStart(2, "0");
        left = s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}` : `${two(Math.floor(s / 60))}:${two(s % 60)}`;
      }
    } catch {
      /* no countdown */
    }
    const last = this.shown.at(-1);
    const pct = c.dayOpen ? (((last.close ?? last.value) - c.dayOpen) / c.dayOpen) * 100 : null;
    const parts = [`🕒 ${clock}`];
    if (left) parts.push(`⏳ ${left}`);
    if (pct != null && Number.isFinite(pct)) parts.push(`${pct >= 0 ? "📈" : "📉"} ${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%`);
    const text = parts.join("  |  ");
    el.style.display = "block";
    el.classList.toggle("down", pct != null && pct < 0);
    if (el.textContent !== text) el.textContent = text;
  }

  // ---------- the live clock ----------
  // Bottom left of every chart, over the indicators: the time where you are (this device's time
  // zone), white and bold. Settings > Clock on the charts hides it.
  updateLiveClock() {
    const el = this.liveClockEl;
    const on = this.app.settings?.clock !== false;
    this.el.classList.toggle("has-clock", on);
    if (!on) return;
    const text = clockFormat().format(new Date());
    if (el.textContent !== text) el.textContent = text;
  }

  // ---------- bar close countdown ----------
  // Under the last price on the price scale, like TradingView: the time left in the forming bar,
  // in the same colour as the price label. Minute, second and hour charts only. Hidden in replay,
  // when the market's closed (the last bar has already ended), and when the price is off screen.
  updateCountdown() {
    const el = this.countdownEl;
    const hide = () => {
      if (el.style.display !== "none") el.style.display = "none";
    };
    if (this.app.settings.countdown === false || this.replay || !this.bars.length || !this.main || !this.shown.length) return hide();
    let step;
    try {
      step = parseTf(this.cfg.tf).seconds;
    } catch {
      return hide();
    }
    if (step >= 86400) return hide();
    const last = this.bars.at(-1);
    // to the bar's close: the session's close when that's sooner (the 2pm 4-hour bar on CME ends at 5pm)
    const left = Math.ceil(barEnd(last.time, step, anchorOf(this.cfg.symbol), hoursOf(this.cfg.symbol)) - Date.now() / 1000);
    if (!(left > 0 && left <= step)) return hide();
    const shownLast = this.shown.at(-1);
    const price = shownLast.close ?? shownLast.value;
    const y = Number.isFinite(price) ? this.main.priceToCoordinate(price) : null;
    const h = this.chartEl.clientHeight;
    if (y == null || y < 10 || y > h - 40) return hide();
    const width = this.chart.priceScale("right").width();
    if (!width) return hide();
    const hh = Math.floor(left / 3600),
      mm = Math.floor((left % 3600) / 60),
      ss = left % 60;
    const two = (n) => String(n).padStart(2, "0");
    const text = hh ? `${hh}:${two(mm)}:${two(ss)}` : `${two(mm)}:${two(ss)}`;
    const L = this.lookNow || this.look();
    const up = (shownLast.close ?? shownLast.value) >= (shownLast.open ?? this.shown.at(-2)?.close ?? shownLast.value);
    el.style.display = "block";
    el.style.top = `${Math.round(y + 8)}px`; // flush under the price label (about 18 px tall)
    // as wide as the price label above it
    this.priceCtx ??= document.createElement("canvas").getContext?.("2d") || {};
    this.priceCtx.font = '11px -apple-system, "Segoe UI", Roboto, sans-serif';
    const label = this.priceCtx.measureText?.(this.formatPrice(price)).width || width;
    const w = Math.min(width - 1, Math.max(Math.ceil(label) + 14, 48));
    el.style.width = `${w}px`;
    el.style.right = `${width - w}px`;
    el.style.background = up ? L.up : L.down;
    el.style.color = textOn(up ? L.up : L.down); // dark text on light candles
    if (el.textContent !== text) el.textContent = text;
  }

  destroy() {
    this.dead = true;
    clearTimeout(this.drawTimer);
    clearTimeout(this.healTimer);
    cancelAnimationFrame(this.glideFrame); // or the candle glides on for a moment on a chart that's gone
    this.stopLive();
    clearInterval(this.replayTimer);
    clearInterval(this.countdownTimer);
    this.chart.remove();
  }
}
