// What the app adds on top of a chart, apart from indicators and drawings:
// - lines at big US releases (CPI, FOMC, NFP...), with a countdown and a warning before each;
// - your trades of the day from NinjaTrader, only once you tick it (Today's trades > Show my trades
//   on the charts): entries, exits and what each made, and what the order ticket's account holds;
// - your price alerts as lines, and on a phone or tablet, press and hold a price to set one.
// One layer per chart (ChartExtras) and one keeper for the page (initExtras), so 8 charts ask once.
import { api, fmtPrice, esc, ticker } from "./api.js";
import { keyEvents, newsSettings, dueWarning, countdown } from "../lib/news.js";
import { chartFamily, familyOf, legsOf, rootOf, signed, money } from "../lib/trades.js";
import { contractOf, toTick } from "../lib/contracts.js";
import { isIntraday } from "../lib/series.js";

const FONT = '-apple-system, "Segoe UI", Roboto, sans-serif';
const NEWS = "#f7a600",
  ALERT = "#2962ff",
  WIN = "#089981",
  LOSS = "#f23645";
export const ENTRY = "#2962ff"; // your entry in a replay: blue, as no indicator's Buy or Sell is

// Your trades and your open position are drawn on the charts only when you ask for it.
export const showsTrades = (settings) => settings?.tradeMarks === true;
// A moment as the chart's own time axis shows it, to the second: "9:42:07 AM"
export const timeText = (ms, zone = "") => new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit", timeZone: zone || undefined });

// ---------- the layer on each chart ----------
export class ChartExtras {
  constructor(pane) {
    this.pane = pane;
    this.hits = []; // where the trades were drawn, for a tap on one
    this._view = {
      zOrder: () => "top",
      renderer: () => ({ draw: (target) => target.useMediaCoordinateSpace(({ context, mediaSize }) => this.draw(context, mediaSize)) }),
    };
  }
  attached({ series, requestUpdate }) {
    this.series = series;
    this.requestUpdate = requestUpdate;
  }
  detached() {
    this.series = null;
  }
  updateAllViews() {}
  paneViews() {
    return [this._view];
  }
  update() {
    this.requestUpdate?.();
  }

  draw(ctx, size) {
    if (!this.series || !this.pane.shown?.length) return;
    const store = this.pane.app.extras;
    ctx.save();
    try {
      if (store?.events?.length && isIntraday(this.pane.cfg.tf)) this.drawNews(ctx, size, store.events);
      this.drawAlerts(ctx, size, store?.alerts || []);
      if (store?.desk && showsTrades(this.pane.app.settings)) this.drawDesk(ctx, size, store.desk);
      this.hits = [];
      if (this.pane.clip) this.drawReplayed(ctx, size, this.pane.clip.trade);
      else if (store?.trades?.length) this.drawTrades(ctx, size, store.trades);
      if (this.hold) this.drawLevel(ctx, size, this.hold.price, ALERT, "");
    } catch {
      /* off screen */
    }
    ctx.restore();
  }

  // The clock this chart is at: now, or the moment a replay has got to
  now() {
    const r = this.pane.replay;
    return r ? (r.until ?? this.pane.barEndOf(this.pane.shown.at(-1).time) * 1000) : Date.now();
  }
  drawNews(ctx, size, events) {
    const now = this.now() / 1000;
    let lastX = -1e9;
    for (const e of events) {
      const x = this.pane.timeToX(e.time);
      if (x == null || x < 0 || x > size.width) continue;
      const soon = e.time > now && e.time - now <= 3600;
      ctx.strokeStyle = NEWS;
      ctx.globalAlpha = e.time > now ? 0.9 : 0.4;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, 0);
      ctx.lineTo(Math.round(x) + 0.5, size.height);
      ctx.stroke();
      ctx.setLineDash([]);
      // its name at the bottom, clear of the indicator list at the top; not when it would sit on the last one
      const text = soon ? `${e.label} · ${countdown(e.time - now)}` : e.label;
      ctx.font = `600 10px ${FONT}`;
      const w = ctx.measureText(text).width + 10;
      const left = Math.max(2, Math.min(size.width - w - 2, x - w / 2));
      if (left < lastX + 4) continue;
      lastX = left + w;
      ctx.fillStyle = NEWS;
      ctx.fillRect(left, size.height - 20, w, 16);
      ctx.globalAlpha = 1;
      ctx.fillStyle = "#1b1300";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(text, left + 5, size.height - 11.5);
    }
    ctx.globalAlpha = 1;
  }

  // A level across the chart, with its price at the right.
  drawLevel(ctx, size, price, color, label, rank = 2) {
    const y = this.series.priceToCoordinate(price);
    if (y == null || y < 0 || y > size.height) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(0, Math.round(y) + 0.5);
    ctx.lineTo(size.width, Math.round(y) + 0.5);
    ctx.stroke();
    ctx.setLineDash([]);
    if (!label) return;
    if (this.pane.labels) return this.pane.labels.add(ctx, { kind: "level", rank, dock: true, x: size.width - 4, y, size: 10, text: label, color });
    ctx.font = `600 10px ${FONT}`;
    ctx.textAlign = "right";
    ctx.textBaseline = "bottom";
    ctx.fillStyle = color;
    ctx.fillText(label, size.width - 6, y - 2);
  }
  drawAlerts(ctx, size, alerts) {
    for (const a of alerts) if (a.symbol === this.pane.cfg.symbol) this.drawLevel(ctx, size, a.price, ALERT, `Alert ${fmtPrice(a.price)}`);
  }

  // The order ticket's account: what it holds and what's working in this market, as levels
  drawDesk(ctx, size, desk) {
    if (this.pane.replay || this.pane.clip) return;
    const fam = chartFamily(this.pane.cfg.symbol);
    const mine = (x) => fam && familyOf(rootOf(x.instrument)) === fam;
    for (const p of desk.positions.filter(mine)) this.drawLevel(ctx, size, p.avg, p.qty > 0 ? WIN : LOSS, `${p.qty > 0 ? "Long" : "Short"} ${Math.abs(p.qty)} ${rootOf(p.instrument)}  ${money(p.pnl)}`, 0);
    for (const o of desk.orders.filter(mine)) this.drawLevel(ctx, size, o.stop || o.limit, NEWS, `${o.side === "B" ? "Buy" : "Sell"} ${o.qty - o.filled} ${o.stop ? "stop" : "limit"} ${fmtPrice(o.stop || o.limit)}`, 1);
  }

  // Which candle a moment falls in, as a place on the time axis.
  barX(ms) {
    const l = this.pane.logicalOf(ms / 1000);
    if (l == null) return null;
    const n = this.pane.shown.length;
    return this.pane.logicalToX(l < n - 1 ? Math.floor(l) : Math.min(Math.floor(l), n - 1));
  }
  drawTrades(ctx, size, trades) {
    const fam = chartFamily(this.pane.cfg.symbol);
    if (!fam) return;
    const first = this.pane.shown[0].time * 1000;
    // in replay, only what had happened by then
    const upTo = this.pane.replay ? this.now() : Infinity;
    for (const t of trades) {
      if (t.family !== fam || t.entryTime < first || t.entryTime > upTo) continue;
      const long = t.dir > 0;
      const color = t.points == null ? ALERT : t.points >= 0 ? WIN : LOSS;
      const at = (f) => ({ x: this.barX(f.t), y: this.series.priceToCoordinate(f.p) });
      const ins = t.entries.filter((f) => f.t <= upTo).map(at),
        outs = t.exits.filter((f) => f.t <= upTo).map(at);
      const a = ins[0],
        b = outs.at(-1);
      if (!a || a.x == null || a.y == null) continue;
      if (b && b.x != null && b.y != null) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 3]);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      for (const p of ins) this.arrow(ctx, p, long ? 1 : -1, long ? WIN : LOSS);
      for (const p of outs) this.exitMark(ctx, p, color);
      const done = b && outs.length === t.exits.length && !t.open;
      const text = done ? `${signed(t.points)}${t.accounts > 1 ? ` ×${t.accounts}` : ""}` : `${long ? "Long" : "Short"} ${t.qty}`;
      const at2 = done ? b : a;
      if (at2.x != null && at2.y != null) {
        ctx.font = `600 11px ${FONT}`;
        const w = ctx.measureText(text).width + 8;
        const up = done ? long === t.points >= 0 : !long;
        const y = at2.y + (up ? -22 : 10);
        const back = done ? color : long ? WIN : LOSS;
        if (this.pane.labels) this.pane.labels.add(ctx, { kind: "trade", x: at2.x, y, py: at2.y, order: at2.x, size: 11, text, color: "#fff", background: back });
        else {
          ctx.fillStyle = back;
          ctx.fillRect(at2.x - w / 2, y, w, 14);
          ctx.fillStyle = "#fff";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(text, at2.x, y + 7.5);
        }
        this.hits.push({ id: t.id, x1: at2.x - w / 2 - 4, x2: at2.x + w / 2 + 4, y1: y - 6, y2: y + 20 });
      }
      this.hits.push({ id: t.id, x1: a.x - 9, x2: a.x + 9, y1: a.y - 12, y2: a.y + 12 });
    }
  }
  // The trade a replay is about: a line down the chart where you got in and where you got out, an
  // arrow at every fill's price, a tag on each with the price and the time, and the trade itself as a
  // box from your price to where it stands. Only what had happened by the moment it has got to.
  drawReplayed(ctx, size, t) {
    const { entry, exit } = legsOf(t, this.now());
    if (!entry) return;
    const done = !!exit && exit.fills === t.exits.length && !t.open;
    const last = this.pane.shown.at(-1);
    const xOf = (ms) => this.barX(ms),
      yOf = (p) => this.series.priceToCoordinate(p);
    const x1 = xOf(entry.from),
      x2 = done ? xOf(exit.to) : this.pane.logicalToX(this.pane.shown.length - 1);
    const y1 = yOf(entry.price);
    if (x1 == null || y1 == null) return;
    const now = done ? exit.price : last.close;
    const y2 = yOf(now);
    const color = (now - entry.price) * t.dir >= 0 ? WIN : LOSS;
    if (x2 != null && y2 != null) {
      ctx.globalAlpha = 0.2;
      ctx.fillStyle = color;
      ctx.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.max(1, Math.abs(x2 - x1)), Math.abs(y2 - y1));
      ctx.globalAlpha = 1;
      ctx.lineWidth = 2;
      this.line(ctx, x1, y1, x2, y1, ENTRY);
      if (done) this.line(ctx, x1, y2, x2, y2, color);
    }
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    this.line(ctx, x1, 0, x1, size.height, ENTRY);
    if (done && x2 != null) this.line(ctx, x2, 0, x2, size.height, color);
    ctx.setLineDash([]);
    const until = this.now();
    for (const f of t.entries) if (f.t <= until) this.arrow(ctx, { x: xOf(f.t), y: yOf(f.p) }, t.dir, ENTRY, 1.6);
    for (const f of t.exits) if (f.t <= until) this.arrow(ctx, { x: xOf(f.t), y: yOf(f.p) }, -t.dir, color, 1.6);
    const small = size.width < 420;
    const say = (l, name, ms, more = "") => {
      const part = name === "MY EXIT" && l.qty < t.qty ? ` of ${t.qty}` : "";
      const time = timeText(ms, this.pane.zone);
      if (small) return `${name} ${fmtPrice(l.price)}\n${time}${more || (part ? ` · ${l.qty}${part}` : "")}`;
      return `${name}: ${l.act} ${l.qty}${part}\n${fmtPrice(l.price)}${l.fills > 1 ? " average" : ""}\n${time}${more}`;
    };
    // a buy is tagged under the candles and a sell over them, so the two never share a place
    this.tag(ctx, size, say(entry, "MY ENTRY", entry.from), { x: x1, y: y1 }, t.dir, ENTRY, 1);
    if (exit) this.tag(ctx, size, say(exit, "MY EXIT", exit.to, done ? `\n${t.net == null ? "" : `${money(t.net)}  `}${signed(t.points)} pts` : ""), { x: xOf(exit.to), y: yOf(done ? exit.price : t.exits.findLast((f) => f.t <= until).p) }, -t.dir, color, 2);
  }
  line(ctx, x1, y1, x2, y2, color) {
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  // dir 1: under the candles there, -1: over them
  tag(ctx, size, text, p, dir, color, order) {
    if (p.x == null || p.y == null || !this.pane.labels) return;
    const px = size.width < 420 ? 11 : 12,
      h = text.split("\n").length * (px + 2) + 6;
    const reach = this.pane.candleReach?.(p.x - 60, p.x + 60);
    const y = dir > 0 ? Math.max(p.y + 18, reach?.bottom ?? 0) + 12 : Math.min(p.y - 18, reach?.top ?? size.height) - 12 - h;
    this.pane.labels.add(ctx, { kind: "trade", must: true, side: dir, x: p.x, y, py: p.y + dir * 16, order, size: px, weight: 700, text, color: "#fff", background: color });
  }
  // An arrow whose tip is at the exact fill price: under it pointing up for a buy, over it for a sell.
  arrow(ctx, p, dir, color, big = 1) {
    if (p.x == null || p.y == null) return;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.x - 5.5 * big, p.y + dir * 10 * big);
    ctx.lineTo(p.x + 5.5 * big, p.y + dir * 10 * big);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  exitMark(ctx, p, color) {
    if (p.x == null || p.y == null) return;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
    ctx.fillStyle = "#fff";
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  tradeAt(x, y) {
    return this.hits.find((h) => x >= h.x1 && x <= h.x2 && y >= h.y1 && y <= h.y2)?.id || null;
  }
}

// ---------- press and hold a price (phones and tablets) ----------
// Hold a finger still on the chart for half a second: a line appears under it and follows it up and
// down. Let go, nudge it by a tick if you like, and Set alert makes it: once, when price gets there.
// Holding on an alert's own line offers to remove it. A tap anywhere else puts it away.
const HOLD_MS = 480,
  STILL = 9; // pixels a resting finger may wander
export function bindHold(pane) {
  const el = pane.chartEl;
  let timer = null,
    start = null,
    on = false;
  const plot = (t) => {
    const r = el.getBoundingClientRect();
    const x = t.clientX - r.left,
      y = t.clientY - r.top;
    return x >= 0 && y >= 0 && x <= pane.chart.timeScale().width() && y <= pane.chart.panes()[0].getHeight() ? { x, y } : null;
  };
  const stop = () => {
    clearTimeout(timer);
    timer = null;
  };
  el.addEventListener(
    "touchstart",
    (e) => {
      stop();
      on = false;
      closeHold(pane);
      if (e.touches.length !== 1 || pane.app.tool !== "cursor" || pane.replay || !pane.bars.length || !pane.app.extras?.setAlert) return;
      const at = plot(e.touches[0]);
      if (!at || pane.drawings.hitTest(at.x, at.y)) return;
      start = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      timer = setTimeout(() => {
        timer = null;
        on = true;
        navigator.vibrate?.(12);
        const near = (pane.app.extras.alerts || []).find((a) => a.symbol === pane.cfg.symbol && Math.abs((pane.main.priceToCoordinate(a.price) ?? 1e9) - at.y) <= 14);
        openHold(pane, near ? near.price : priceAt(pane, at.y), near);
      }, HOLD_MS);
    },
    { passive: true },
  );
  el.addEventListener(
    "touchmove",
    (e) => {
      const t = e.touches[0];
      if (timer && (e.touches.length !== 1 || Math.hypot(t.clientX - start.x, t.clientY - start.y) > STILL)) return stop();
      if (!on || pane.extras.hold?.alert) return;
      const at = plot(t);
      if (at && Math.abs(t.clientY - start.y) > 3) moveHold(pane, priceAt(pane, at.y));
    },
    { passive: true },
  );
  el.addEventListener("touchend", stop, { passive: true });
  el.addEventListener("touchcancel", stop, { passive: true });
  // Android's own menu for a long press would cover it
  el.addEventListener("contextmenu", (e) => (timer || on) && e.preventDefault());
}
const tickOf = (pane) => contractOf(pane.cfg.symbol)?.tick || 0;
function priceAt(pane, y) {
  const p = pane.main.coordinateToPrice(y);
  const tick = tickOf(pane);
  return tick ? toTick(p, tick) : Number(p.toPrecision(7));
}
function closeHold(pane) {
  if (!pane.extras?.hold) return;
  pane.extras.hold.el.remove();
  pane.extras.hold = null;
  pane.extras.update();
}
function openHold(pane, price, alert = null) {
  if (!(price > 0)) return;
  closeHold(pane);
  const el = document.createElement("div");
  el.className = "hold-chip";
  el.innerHTML = alert
    ? `<span>Alert at <b>${esc(fmtPrice(alert.price))}</b></span><button type="button" data-h="remove" class="danger">Remove</button><button type="button" data-h="close" aria-label="Close">×</button>`
    : `<button type="button" data-h="down" aria-label="Lower">−</button><b data-price></b><button type="button" data-h="up" aria-label="Higher">+</button><button type="button" data-h="set" class="primary">Set alert</button><button type="button" data-h="close" aria-label="Close">×</button>`;
  pane.el.appendChild(el);
  pane.extras.hold = { price, el, alert };
  el.addEventListener("click", async (e) => {
    const act = e.target.closest("[data-h]")?.dataset.h;
    const h = pane.extras.hold;
    if (!act || !h) return;
    const step = tickOf(pane) || 10 ** Math.floor(Math.log10(h.price) - 3);
    if (act === "up" || act === "down") return moveHold(pane, Number((h.price + (act === "up" ? step : -step)).toFixed(8)));
    closeHold(pane);
    if (act === "set") await pane.app.extras.setAlert(pane, h.price);
    if (act === "remove") await pane.app.extras.removeAlert(alert.id);
  });
  moveHold(pane, price);
}
function moveHold(pane, price) {
  const h = pane.extras.hold;
  if (!h || !(price > 0)) return;
  h.price = price;
  const b = h.el.querySelector("[data-price]");
  if (b) b.textContent = fmtPrice(price);
  // over the line, or under it near the top, where a finger wouldn't hide it
  const y = pane.main.priceToCoordinate(price) ?? 60;
  h.el.style.top = `${Math.round(y > 96 ? y - 56 : y + 18)}px`;
  pane.extras.update();
}

// ---------- the page's keeper: news, trades and price alerts for every chart ----------
// Your price alerts that can be drawn as a level: price against a number.
export const priceAlerts = (list) =>
  (list || [])
    .filter((a) => a.active && a.symbol && !(a.conditions?.length > 1))
    .map((a) => {
      const c = a.conditions?.[0] || a;
      const price = typeof c.right === "number" ? c.right : Number.NaN;
      return c.left === "close" && Number.isFinite(price) ? { id: a.id, symbol: a.symbol, price } : null;
    })
    .filter(Boolean);
// The alert for a held price: it fires once, as soon as price gets there from where it is now.
export const holdAlert = (symbol, tf, price, now, text) => ({
  symbol,
  tf,
  left: "close",
  op: price >= now ? ">=" : "<=",
  right: price,
  trigger: "once",
  message: `{{ticker}} reached ${text}`,
});

export function initExtras(app) {
  const X = { events: [], trades: [], alerts: [], day: null };
  let rows = [];
  const told = new Set();
  const redraw = () => app.panes.forEach((p) => p.extras?.update());
  const S = () => newsSettings(app.settings);

  // ---- news ----
  X.applyNews = () => {
    const s = S();
    X.warnFor = s.warn ? keyEvents(rows, s) : [];
    X.events = s.lines ? keyEvents(rows, s) : [];
    redraw();
  };
  app.repeat(async () => {
    const got = await api.get("/api/calendar").catch(() => null);
    if (Array.isArray(got)) rows = got;
    X.applyNews();
  }, 30 * 60000, 1500);
  // The minute before, and what's next, once a second: a pill at the top of the chart you're on
  let pill = "";
  setInterval(() => {
    const s = S();
    const now = Date.now() / 1000;
    const e = dueWarning(X.warnFor || [], now, s.warn, told);
    if (e) {
      told.add(e.time);
      app.beep();
      app.notify("Big news coming up", `${e.titles.join(", ")} in ${countdown(e.time - now)}`);
    }
    const next = (X.warnFor || []).find((x) => x.time > now - 60 && x.time - now <= s.warn * 60);
    const text = next ? (next.time > now ? `${next.label} in ${countdown(next.time - now)}` : `${next.label} is out`) : "";
    if (text !== pill || text) {
      pill = text;
      for (const p of app.panes) {
        let el = p.el.querySelector(":scope > .news-pill");
        if (!text || p !== app.active) el?.remove();
        else {
          if (!el) {
            el = document.createElement("div");
            el.className = "news-pill";
            p.el.appendChild(el);
          }
          if (el.textContent !== text) el.textContent = text;
        }
      }
    }
    // the countdown on the lines, every 10 seconds
    if (X.events.length && Math.floor(now) % 10 === 0 && !document.hidden) redraw();
  }, 1000);

  // ---- price alerts ----
  X.setAlerts = (list) => {
    X.alerts = priceAlerts(list);
    redraw();
  };
  X.loadAlerts = async () => {
    const list = await api.get("/api/alerts").catch(() => null);
    if (list) X.setAlerts(list);
  };
  X.setAlert = async (pane, price) => {
    const now = pane.bars.at(-1)?.close;
    const tf = isIntraday(pane.cfg.tf) ? pane.cfg.tf : "1D";
    try {
      const a = await api.post("/api/alerts", holdAlert(pane.cfg.symbol, tf, price, now, fmtPrice(price)));
      X.loadAlerts();
      app.panels?.onAlertFired?.(); // the Alerts panel, if it's open
      app.toast(`Alert set: ${ticker(pane.cfg.symbol)} at ${fmtPrice(price)}.`, "", 6000, { label: "Undo", run: () => X.removeAlert(a.id) });
    } catch (e) {
      app.toast(e.message, "err");
    }
  };
  X.removeAlert = async (id) => {
    try {
      await api.del(`/api/alerts/${id}`);
    } catch (e) {
      app.toast(e.message, "err");
    }
    X.loadAlerts();
    app.panels?.onAlertFired?.();
  };
  setTimeout(X.loadAlerts, 1200);

  // ---- your trades ----
  X.loadTrades = async () => {
    if (!app.me?.owner) return;
    try {
      X.day = await api.get("/api/trades");
    } catch (e) {
      X.day = { error: e.message, trades: [] };
    }
    X.applyTrades();
    app.panels?.onTrades?.();
  };
  X.applyTrades = () => {
    X.trades = showsTrades(app.settings) ? X.day?.trades || [] : [];
    redraw();
  };
  X.showTrades = (on) => {
    app.settings.tradeMarks = !!on;
    app.persist();
    X.applyTrades();
  };
  setTimeout(X.loadTrades, 1000);
  return X;
}
