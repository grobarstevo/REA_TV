// The phone's own screens, laid out like TradingView's app: Watchlist, Chart, Alerts, Book and Menu
// along the bottom, one full-screen chart with its own bar (symbol, timeframe, drawing, indicators,
// alert, more, undo, full screen), and the chart alone when the phone is turned sideways. The same app underneath:
// the pages are the side panels (js/panels.js), the charts are the view's own, and views, drawings,
// alerts and settings are shared with the computer. A computer or a tablet never sees any of this.
import { api, esc, fmtPrice, fmtPct, ticker, exchange } from "./api.js";
import { CHART_TYPES } from "./chart.js";
import { TOOL_BY_ID } from "./drawings.js";
import { BY_ID } from "../lib/indicators.js";
import { shownLists } from "./watchlist.js";
import { openDeleted } from "./deleted.js";
import { symbolLook, changeOf, indicatorNames, settingsOf } from "../lib/names.js";

// A phone: a narrow screen, or a phone's low one turned sideways (a finger, not a small window).
export const PHONE = "(max-width: 700px), (max-height: 500px) and (max-width: 1000px) and (pointer: coarse)";
export const onPhone = () => typeof matchMedia === "function" && matchMedia(PHONE).matches;

const $ = (s, el = document) => el.querySelector(s);
const ico = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const I = {
  watchlist: '<path d="M7 4h10v16l-5-3.5L7 20z"/><path d="M10 8h4M10 11.5h4"/>',
  chart: '<path d="M4 16l5-6 4 4 7-8"/><path d="M4 20h16"/>',
  alerts: '<circle cx="12" cy="13" r="7"/><path d="M12 9.5V13l2.5 2M5 4.5 3 6.5M19 4.5l2 2"/>',
  book: '<path d="M4 5h16M4 19h16M12 8v8M5 9h5M7 12h3M6 15h4M14 9h3M14 12h6M14 15h4"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  pencil: '<path d="M4 20l4.5-1L19 8.5 15.5 5 5 15.5z"/><path d="M13.5 7l3.5 3.5"/>',
  indicators: '<path d="M3 17l5-6 4 3 6-8 3 3"/>',
  bell: '<path d="M6 16V11a6 6 0 1 1 12 0v5l2 2H4zM10 20h4"/>',
  more: '<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>',
  undo: '<path d="M9 7L4 12l5 5M4 12h11a5 5 0 0 1 0 10h-2" transform="translate(0 -3)"/>',
  full: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
  views: '<path d="M12 3.5l2.6 5.3 5.9.9-4.25 4.1 1 5.8L12 16.9l-5.25 2.7 1-5.8L3.5 9.7l5.9-.9z"/>',
  trades: '<path d="M5 17l5-6 4 3 5-8"/><circle cx="5" cy="17" r="1.6"/><circle cx="19" cy="6" r="1.6"/>',
  orders: '<path d="M7 20V5M3.5 8.5 7 5l3.5 3.5M17 4v15M13.5 15.5 17 19l3.5-3.5"/>',
  calendar: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>',
  news: '<path d="M5 5h11v14H6.5A1.5 1.5 0 0 1 5 17.5z"/><path d="M16 9h3v8.5a1.5 1.5 0 0 1-3 0M8 9h5M8 12.5h5M8 16h3"/>',
  tester: '<path d="M4 19h16M5 15l4-4 3 3 6-7M15 7h3v3"/>',
  screener: '<path d="M4 5h16l-6 7.5V19l-4-2v-4.5z"/>',
  heatmap: '<rect x="4" y="4" width="7" height="9" rx="1"/><rect x="13" y="4" width="7" height="5" rx="1"/><rect x="13" y="11" width="7" height="9" rx="1"/><rect x="4" y="15" width="7" height="5" rx="1"/>',
  seasonals: '<path d="M3 13c3-6 6-6 9 0s6 6 9 0M3 20h18"/>',
  financials: '<path d="M5 20V11M10 20V5M15 20v-8M20 20v-5"/>',
  editor: '<path d="M9 8l-4 4 4 4M15 8l4 4-4 4"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2.5 12h3M18.5 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
  theme: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
  sync: '<path d="M20 12a8 8 0 0 1-14 5.3M4 12a8 8 0 0 1 14-5.3M18 3v4h-4M6 21v-4h4"/>',
  layout: '<rect x="4" y="5" width="16" height="14" rx="1"/><path d="M12 5v14M12 12h8"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  candles: '<path d="M8 3v18M16 4v16"/><rect x="5.5" y="7" width="5" height="10" rx="1"/><rect x="13.5" y="9" width="5" height="8" rx="1"/>',
  colours: '<circle cx="12" cy="12" r="8.5"/><circle cx="9" cy="9" r="1.2"/><circle cx="15" cy="9" r="1.2"/><circle cx="8.5" cy="14" r="1.2"/>',
  compare: '<circle cx="12" cy="12" r="8"/><path d="M12 8v8M8 12h8"/>',
  replay: '<path d="M4 12a8 8 0 1 0 3-6.2M4 4v4h4"/>',
  log: '<path d="M4 20V4M4 20h16M7 17c6 0 9-3 11-11"/>',
  camera: '<rect x="3" y="6" width="18" height="14" rx="2"/><circle cx="12" cy="13" r="3.5"/><path d="M8 6l2-3h4l2 3"/>',
  csv: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  reload: '<path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  up: '<path d="M6 15l6-6 6 6"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  flag: '<path d="M6 21V4h12l-3 4 3 4H6"/>',
  stop: '<rect x="7" y="7" width="10" height="10" rx="1"/>',
  play: '<path d="M8 5l11 7-11 7z"/>',
  updates: '<path d="M12 4v10M8 10l4 4 4-4M5 19h14"/>',
};
// Which bottom tab a page belongs under; the pages of one tab share a row of buttons at its top.
const TAB_OF = { watchlist: "watchlist", alerts: "alerts", book: "book", orders: "book", trades: "book" };
export const tabOf = (open, page) => (!open || page === "draw" ? "chart" : TAB_OF[page] || "menu");
const FLAGS = ["", "red", "green", "yellow"];

const badge = (sym) => {
  const l = symbolLook(sym);
  return `<i class="ph-badge" style="background:${l.color}">${esc(l.badge)}</i>`;
};
// a day's change, to as many decimals as a price of that size is written with (TSLA −2.63, EURUSD −0.0027)
const signedPrice = (v, price) => {
  if (v == null) return "";
  const d = Math.abs(price) >= 20 ? 2 : Math.abs(price) >= 0.1 ? 4 : 6;
  return `${v >= 0 ? "+" : "−"}${Math.abs(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: d })}`;
};

export function initPhone(app) {
  const P = { on: false };
  const mq = matchMedia(PHONE);
  const top = $("#phoneTop"),
    bar = $("#phoneBar"),
    tabs = $("#phoneTabs"),
    sheet = $("#phoneSheet"),
    hint = $("#phoneHint");
  const panels = () => app.panels;
  let now = { open: false, page: "" }; // the page that's open over the chart

  // ---------- which screens ----------
  const apply = () => {
    P.on = mq.matches;
    document.body.classList.toggle("phone", P.on);
    // the notch and the home bar are ours to lay out around, on a phone only
    const vp = $('meta[name="viewport"]');
    vp.content = `width=device-width, initial-scale=1${P.on ? ", viewport-fit=cover" : ""}`;
    app.placePill?.();
  };
  apply();
  mq.addEventListener("change", () => {
    apply();
    closeSheet();
    panels()?.redrawSide?.();
    app.panes.forEach((p) => p.updateLegend());
    P.sync();
  });

  // ---------- the bottom tabs ----------
  tabs.innerHTML = [["watchlist", "Watchlist"], ["chart", "Chart"], ["alerts", "Alerts"], ["book", "Book"], ["menu", "Menu"]]
    .map(([t, l]) => `<button type="button" data-tab="${t}">${ico(I[t])}<span>${l}</span></button>`)
    .join("");
  let bookPage = "book"; // the Book tab opens where you left it
  tabs.onclick = (e) => {
    const t = e.target.closest("[data-tab]")?.dataset.tab;
    if (!t) return;
    closeSheet();
    if (t === "chart") return panels().closeSide();
    const page = t === "book" ? (canShow(bookPage) ? bookPage : "book") : t;
    if (now.open && now.page === page) return void ($("#sideBody").scrollTop = 0);
    panels().openSide(page);
  };
  const canShow = (page) => page === "book" || (!!app.me?.owner && (page !== "orders" || !!app.desk?.on));

  // The panels say what's open (js/panels.js paintRightbar): the tabs, the page's title and its row follow.
  P.paint = (open, page) => {
    now = { open, page };
    document.body.classList.toggle("ph-page", open && page !== "draw");
    const tab = tabOf(open, page);
    if (tab === "book") bookPage = page;
    tabs.querySelectorAll("[data-tab]").forEach((b) => {
      b.classList.toggle("on", b.dataset.tab === tab);
      b.setAttribute("aria-current", b.dataset.tab === tab ? "page" : "false");
    });
    const child = tab === "menu" && page !== "menu";
    $("#sideBack").hidden = !child;
    const seg = $("#sideSeg");
    const group = tab === "book" && app.me?.owner ? [["book", "Order book"], ["orders", "Place orders"], ["trades", "Today's trades"]] : [];
    seg.hidden = !P.on || !group.length;
    seg.innerHTML = group.map(([p, l]) => `<button type="button" data-page="${p}" class="${p === page ? "on" : ""}${p === "orders" ? " orders-only" : ""}">${l}</button>`).join("");
    backGuard();
  };
  $("#sideSeg").onclick = (e) => {
    const p = e.target.closest("[data-page]")?.dataset.page;
    if (p && p !== now.page) panels().openSide(p);
  };
  $("#sideBack").onclick = () => panels().openSide("menu");

  // ---------- the top of the chart: what it shows, and its day ----------
  top.innerHTML = `<button type="button" class="pt-sym" data-sym><span data-badge></span><span class="pt-names"><b data-name></b><small data-day></small></span></button><div class="pt-charts" data-charts role="tablist" aria-label="The charts in this view"></div><span class="pt-pill" id="phonePill"></span>`;
  top.querySelector("[data-sym]").onclick = () => app.openSymbolSearch();
  top.querySelector("[data-charts]").onclick = (e) => {
    const k = e.target.closest("[data-k]")?.dataset.k;
    if (k != null) app.setActive(app.panes[Number(k)]);
  };
  const put = (el, html) => el.dataset.html !== html && ((el.innerHTML = html), (el.dataset.html = html));
  const day = () => {
    const sym = app.active?.cfg.symbol;
    if (!P.on || !sym) return;
    const q = panels()?.quotes?.()[sym];
    const price = app.prices[sym] ?? q?.price;
    const pct = q && Number.isFinite(q.changePct) && q.price ? ((price / (q.price / (1 + q.changePct / 100))) - 1) * 100 : null;
    const pts = changeOf(price, pct);
    const el = top.querySelector("[data-day]");
    el.className = pts == null ? "" : pts >= 0 ? "up" : "down";
    const text = pts == null ? (price ? fmtPrice(price) : "") : `${signedPrice(pts, price)} (${fmtPct(pct).replace("-", "−")})`;
    if (el.textContent !== text) el.textContent = text;
  };
  P.onQuotes = day;
  app.priceListeners.add((sym) => sym === app.active?.cfg.symbol && day());
  P.sync = () => {
    const p = app.active;
    if (!P.on || !p) return;
    put(top.querySelector("[data-badge]"), badge(p.cfg.symbol));
    put(top.querySelector("[data-name]"), esc(ticker(p.cfg.symbol)));
    day();
    const many = app.panes.length > 1;
    const sameSym = app.panes.every((x) => x.cfg.symbol === p.cfg.symbol);
    put(top.querySelector("[data-charts]"), many ? app.panes.map((x, k) => `<button type="button" role="tab" data-k="${k}" class="${x === p ? "on" : ""}" aria-selected="${x === p}">${sameSym ? "" : `${esc(ticker(x.cfg.symbol))} `}${esc(x.cfg.tf)}</button>`).join("") : "");
    top.querySelector("[data-charts] .on")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    const around = (list, i, name) => [list[i - 1], null, list[i + 1]].map((v, k) => (k === 1 ? "" : v ? name(v) : ""));
    const syms = symbols();
    const [sa, , sb] = around(syms, syms.indexOf(p.cfg.symbol), ticker);
    put($("[data-pb=symbol]", bar), `<i>${esc(sa)}</i><b>${esc(ticker(p.cfg.symbol))}</b><i>${esc(sb)}</i>`);
    const tfs = app.quickTfs();
    const at = tfs.indexOf(p.cfg.tf);
    const [ta, , tb] = at < 0 ? ["", "", ""] : around(tfs, at, (x) => x);
    put($("[data-pb=tf]", bar), `<i>${esc(ta)}</i><b>${esc(p.cfg.tf)}</b><i>${esc(tb)}</i>`);
    const n = app.undoCount();
    $("[data-pb=undo]", bar).disabled = !n;
  };
  const symbols = () => shownLists(app.state.watchlists, app.state.activeWatchlist, false).flatMap((l) => app.state.watchlists[l]);

  // ---------- the chart's own bar ----------
  bar.innerHTML = `<button type="button" class="pb-wheel" data-pb="symbol" aria-label="Symbol: tap to search, swipe up or down for the next in your watchlist"></button><button type="button" class="pb-wheel tf" data-pb="tf" aria-label="Timeframe: tap for all, swipe up or down for the next"></button>${[
    ["draw", "pencil", "Drawing tools"],
    ["indicators", "indicators", "Indicators"],
    ["alert", "bell", "Create alert"],
    ["more", "more", "More"],
    ["undo", "undo", "Undo the last drawing"],
    ["full", "full", "Full screen"],
  ]
    .map(([a, i, l]) => `<button type="button" data-pb="${a}" aria-label="${l}">${ico(I[i])}</button>`)
    .join("")}`;
  bar.onclick = (e) => {
    const b = e.target.closest("[data-pb]");
    if (!b || app.swiped) return;
    const a = b.dataset.pb;
    if (a === "symbol") app.openSymbolSearch();
    if (a === "tf") app.toggleTfMenu(b);
    if (a === "draw") return app.tool === "cursor" ? panels().openSide("draw") : app.setTool("cursor");
    if (a === "indicators") app.openIndicatorPicker();
    if (a === "alert") panels().openAlertDialog();
    if (a === "more") moreSheet(b);
    if (a === "undo") app.undoDrawing();
    if (a === "full") app.full.toggle();
  };
  app.bindWheel($("[data-pb=tf]", bar), { list: () => app.quickTfs(), at: () => app.active?.cfg.tf, pick: (tf) => app.setTf(tf) });
  app.bindWheel($("[data-pb=symbol]", bar), { list: symbols, at: () => app.active?.cfg.symbol, name: ticker, pick: (s) => app.setSymbol(s) });

  // ---------- a tool waiting for a tap on the chart ----------
  P.onTool = (tool) => {
    const def = tool !== "cursor" && TOOL_BY_ID[tool];
    const say = tool === "cursor" ? "" : tool === "replay-pick" ? "Tap the candle to start the replay from" : tool === "anchor-pick" ? "Tap the candle to anchor it to" : def?.points > 1 ? `${def.label}: tap each of its ${def.points} points` : `${def?.label || "Drawing"}: tap the chart`;
    hint.hidden = !say;
    hint.innerHTML = say ? `<span>${esc(say)}</span><button type="button">Cancel</button>` : "";
    const pen = $("[data-pb=draw]", bar);
    pen.classList.toggle("on", !!def);
    pen.innerHTML = ico(def ? def.icon : I.pencil);
  };
  hint.onclick = (e) => e.target.closest("button") && app.setTool("cursor");

  // ---------- a sheet from the bottom ----------
  // rows: { icon, label, value, on, danger, run, keep } (keep: stays open and is drawn again)
  function openSheet(title, body, make) {
    const draw = () => {
      const rows = make();
      sheet.innerHTML = `<div class="ps-card" role="dialog" aria-label="${esc(title)}"><div class="ps-head"><b>${esc(title)}</b><button type="button" data-x aria-label="Close">${ico(I.x)}</button></div><div class="ps-body">${body || ""}<div class="ph-list">${rows.map((r, i) => (r.head ? `<h4>${esc(r.head)}</h4>` : rowHtml(r, i))).join("")}</div></div></div>`;
      sheet.onclick = (e) => {
        if (e.target === sheet || e.target.closest("[data-x]")) return closeSheet();
        const r = rows[e.target.closest("[data-i]")?.dataset.i];
        if (!r) return;
        if (!r.keep) closeSheet();
        r.run();
        if (r.keep) draw();
      };
    };
    draw();
    sheet.hidden = false;
    backGuard();
  }
  const rowHtml = (r, i) => `<button type="button" class="ph-row${r.danger ? " danger" : ""}${r.on ? " on" : ""}${r.cls ? ` ${r.cls}` : ""}" data-i="${i}">${r.icon ? ico(I[r.icon]) : ""}<span>${esc(r.label)}${r.sub ? `<small>${esc(r.sub)}</small>` : ""}</span>${r.value != null ? `<em>${esc(r.value)}</em>` : ""}</button>`;
  function closeSheet() {
    if (sheet.hidden) return;
    sheet.hidden = true;
    sheet.innerHTML = "";
    backGuard();
  }
  addEventListener("keydown", (e) => e.key === "Escape" && closeSheet(), true);

  const typeName = (t) => CHART_TYPES.find(([v]) => v === t)?.[1] || t;
  function moreSheet(btn) {
    const p = app.active;
    if (!p) return;
    openSheet("This chart", "", () => [
      { icon: "candles", label: "Chart type", value: typeName(p.cfg.type), run: () => typeSheet(p) },
      { icon: "colours", label: "Candle colours", run: () => app.toggleCandleColors(btn) },
      { icon: "compare", label: "Compare with another symbol", run: () => $("#compareBtn").click() },
      { icon: "replay", label: app.replayOn() ? "Stop the replay" : "Bar replay", run: () => $("#replayBtn").click() },
      { icon: "log", label: "Logarithmic scale", value: p.cfg.log ? "On" : "Off", keep: true, run: () => $("#logBtn").click() },
      { icon: "layout", label: "Charts in this view and sync", value: String(app.panes.length), run: () => app.toggleLayoutMenu(btn) },
      { icon: "reload", label: "Reload this chart", run: () => p.reload() },
      { icon: "camera", label: "Save a picture", run: () => $("#snapBtn").click() },
      { icon: "csv", label: "Export its data (CSV)", run: () => app.exportCsv() },
      // sideways the tabs are hidden, so the chart has the whole screen
      ...(innerWidth > innerHeight ? [{ head: "Go to" }, ...["watchlist", "alerts", "book", "menu"].map((t) => ({ icon: t, label: t[0].toUpperCase() + t.slice(1), run: () => panels().openSide(t) }))] : []),
    ]);
  }
  const typeSheet = (p) =>
    openSheet("Chart type", "", () =>
      CHART_TYPES.map(([v, l]) => ({
        label: l,
        on: v === p.cfg.type,
        run: () => {
          $("#chartType").value = v;
          $("#chartType").onchange({ target: $("#chartType") });
        },
      })),
    );

  // A tap on an indicator in the chart's list: its values and settings, and what you can do with it.
  P.indicatorSheet = (pane, uid) => {
    const ind = pane.cfg.indicators.find((x) => x.uid === uid);
    const def = BY_ID[ind?.id];
    if (!def) return;
    const res = pane.indResults[uid] || {};
    const last = pane.shown.length - 1;
    const vals = def.outputs.filter((o) => !o.hidden && Number.isFinite(res[o.key]?.[last]));
    const pairs = (list) => `<dl class="ps-facts">${list.map(([k, v, c]) => `<div><dt>${esc(k)}</dt><dd${c ? ` style="color:${esc(c)}"` : ""}>${esc(v)}</dd></div>`).join("")}</dl>`;
    const set = settingsOf(ind, def);
    openSheet(
      indicatorNames(pane.cfg.indicators, BY_ID, pane.cfg.tf)[uid],
      `${res.error ? `<p class="down">${esc(res.error)}</p>` : ""}${vals.length ? pairs(vals.map((o) => [o.label || o.key, fmtPrice(res[o.key][last]), ind.colors?.[o.key] || o.color])) : ""}${set.length ? `<details><summary>${set.length} setting${set.length === 1 ? "" : "s"}</summary>${pairs(set)}</details>` : ""}`,
      () => [
        {
          icon: "eye",
          label: ind.hidden ? "Show it" : "Hide it",
          run: () => {
            ind.hidden = !ind.hidden;
            pane.render(false);
            app.persist();
          },
        },
        { icon: "settings", label: "Change its settings", run: () => app.openIndicatorSettings(pane, ind) },
        { icon: "trash", label: "Remove it from this chart", danger: true, run: () => pane.removeIndicator(uid) },
      ],
    );
  };

  // ---------- Menu ----------
  P.menu = (side) => {
    const views = app.state.views || {};
    const go = (page) => () => panels().openSide(page);
    const owner = !!app.me?.owner;
    const rows = [
      { head: "My views" },
      ...Object.keys(views).map((n) => ({
        icon: "views",
        label: app.tabLabel(n),
        sub: app.viewSummary(views[n]),
        on: n === app.state.activeView,
        run: async () => {
          await app.switchView(n);
          panels().closeSide();
        },
      })),
      { icon: "plus", label: "Add, copy, rename or remove views", run: go("views") },
      { icon: "reload", label: "Get back a deleted view or drawing", run: () => openDeleted(app) },
      ...(owner ? [{ head: "Trading" }, { icon: "trades", label: "Today's trades", sub: "With a replay of each", run: go("trades") }, { icon: "orders", label: "Place orders", cls: "orders-only", run: go("orders") }] : []),
      { head: "Markets" },
      ...[["calendar", "Calendar"], ["news", "News"], ["heatmap", "Heatmap"], ["screener", "Screener"], ["seasonals", "Seasonals"], ["financials", "Financials"]].map(([p, label]) => ({ icon: p, label, run: go(p) })),
      { head: "Tools" },
      ...[["tester", "Strategy tester"], ["editor", "Indicator editor"]].map(([p, label]) => ({ icon: p, label, run: go(p) })),
      { head: "App" },
      { icon: "settings", label: "Settings", run: () => app.openSettings() },
      { icon: "theme", label: "Theme", value: app.settings.theme === "dark" ? "Dark" : "Light", run: () => ($("#themeBtn").click(), P.menu(side)) },
      ...(owner ? [{ icon: "sync", label: "Save and sync", run: () => app.saveAndSync() }, { icon: "updates", label: "Updates", value: app.number ? `Version ${app.number}` : "", run: () => location.assign("/update.html") }] : []),
    ];
    const box = document.createElement("div");
    box.className = "ph-list ph-menu";
    box.innerHTML = rows.map((r, i) => (r.head ? `<h4>${esc(r.head)}</h4>` : rowHtml(r, i))).join("");
    box.onclick = (e) => rows[e.target.closest("[data-i]")?.dataset.i]?.run();
    side.replaceChildren(box);
  };

  // ---------- Watchlist ----------
  let editing = false,
    flagged = "";
  P.watchlist = (side) => {
    const s = app.state;
    const names = Object.keys(s.watchlists);
    side.innerHTML = `<div class="wl-ph"><div class="wl-tools"><select class="in" data-list aria-label="Watchlist">${names.map((n) => `<option ${n === s.activeWatchlist ? "selected" : ""}>${esc(n)}</option>`).join("")}</select><span class="wl-flags" data-flags></span><button type="button" class="btn" data-edit>${editing ? "Done" : "Edit"}</button></div><div data-rows></div><button type="button" class="ph-add" data-add>${ico(I.plus)} Add symbol</button></div>`;
    const box = side.firstElementChild;
    box.querySelector("[data-list]").onchange = (e) => {
      s.activeWatchlist = e.target.value;
      s.watchlistShowAll = false;
      flagged = "";
      app.persist();
      P.watchlist(side);
      panels().refreshQuotes();
    };
    box.querySelector("[data-edit]").onclick = () => {
      editing = !editing;
      P.watchlist(side);
    };
    box.querySelector("[data-add]").onclick = () =>
      app.openSymbolSearch(
        "",
        async (sym) => {
          try {
            const { id } = await api.get(`/api/resolve?symbol=${encodeURIComponent(sym)}`);
            const list = s.watchlists[s.activeWatchlist];
            if (!list.includes(id)) list.push(id);
            app.persist();
            P.drawWatchlist();
            panels().refreshQuotes();
          } catch (err) {
            app.toast(err.message, "err");
          }
        },
        `Add to ${s.activeWatchlist}`,
      );
    box.querySelector("[data-flags]").onclick = (e) => {
      const f = e.target.closest("[data-flag]")?.dataset.flag;
      if (!f) return;
      flagged = flagged === f ? "" : f;
      P.drawWatchlist();
    };
    box.querySelector("[data-rows]").onclick = (e) => {
      const row = e.target.closest("[data-sym]");
      if (!row) return;
      const sym = row.dataset.sym;
      const list = s.watchlists[s.activeWatchlist];
      const act = e.target.closest("[data-act]")?.dataset.act;
      if (!act) {
        if (editing) return;
        app.setSymbol(sym);
        return panels().closeSide();
      }
      const i = list.indexOf(sym);
      if (act === "remove") {
        list.splice(i, 1);
        app.toast(`Removed ${ticker(sym)}.`, "", 6000, {
          label: "Undo",
          run: () => {
            list.splice(i, 0, sym);
            app.persist();
            P.drawWatchlist();
          },
        });
      }
      if (act === "up" && i > 0) [list[i - 1], list[i]] = [list[i], list[i - 1]];
      if (act === "down" && i < list.length - 1) [list[i + 1], list[i]] = [list[i], list[i + 1]];
      if (act === "flag") {
        const next = FLAGS[(FLAGS.indexOf(s.flags?.[sym] || "") + 1) % FLAGS.length];
        s.flags = { ...s.flags, [sym]: next };
        if (!next) delete s.flags[sym];
      }
      app.persist();
      P.drawWatchlist();
    };
    P.drawWatchlist();
  };
  P.drawWatchlist = () => {
    const box = $("#sideBody .wl-ph");
    if (!box) return;
    const s = app.state,
      quotes = panels()?.quotes?.() || {},
      flags = s.flags || {};
    const list = s.watchlists[s.activeWatchlist] || [];
    const used = FLAGS.filter((f) => f && list.some((x) => flags[x] === f));
    if (flagged && !used.includes(flagged)) flagged = "";
    put(box.querySelector("[data-flags]"), used.map((f) => `<button type="button" data-flag="${f}" class="${f === flagged ? "on" : ""}" aria-label="Only the ${f} flags" aria-pressed="${f === flagged}"><i class="flag ${f}"></i></button>`).join(""));
    const cur = app.active?.cfg.symbol;
    const row = (sym) => {
      const q = quotes[sym] || {};
      const price = app.prices[sym] ?? q.price;
      const pts = changeOf(price, q.changePct);
      const name = symbolLook(sym).name || exchange(sym);
      const flag = flags[sym] ? `<i class="flag ${flags[sym]}"></i>` : "";
      if (editing)
        return `<div class="wl-prow edit" data-sym="${esc(sym)}"><button type="button" data-act="remove" class="rm" aria-label="Remove ${esc(ticker(sym))}">${ico(I.x)}</button>${badge(sym)}<span class="who"><b>${esc(ticker(sym))}</b><small>${esc(name)}</small></span><button type="button" data-act="flag" aria-label="Flag ${esc(ticker(sym))}">${flag || ico(I.flag)}</button><button type="button" data-act="up" aria-label="Move up">${ico(I.up)}</button><button type="button" data-act="down" aria-label="Move down">${ico(I.down)}</button></div>`;
      return `<button type="button" class="wl-prow${sym === cur ? " current" : ""}" data-sym="${esc(sym)}">${flag}${badge(sym)}<span class="who"><b>${esc(ticker(sym))}</b><small>${esc(name)}</small></span><span class="px"><b>${fmtPrice(price)}</b><small class="${pts == null ? "" : pts >= 0 ? "up" : "down"}">${pts == null ? "" : `${signedPrice(pts, price)} &nbsp;${fmtPct(q.changePct).replace("-", "−")}`}</small></span></button>`;
    };
    put(box.querySelector("[data-rows]"), list.filter((x) => !flagged || flags[x] === flagged).map(row).join("") || '<p class="pad hint-text">This list is empty.</p>');
  };

  // ---------- Alerts ----------
  const SEEN = "qt-alog-seen";
  const seenAt = () => Number(localStorage.getItem(SEEN)) || 0;
  let alertTab = "list";
  const stamp = (t) => (t ? new Date(t).toLocaleString(undefined, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "");
  P.alerts = async (side) => {
    if (!side.querySelector(".al-ph")) side.innerHTML = `<div class="al-ph"><div class="ph-seg" data-seg></div><div data-rows><p class="pad hint-text">Loading…</p></div><div class="al-foot"><button type="button" class="btn primary" data-new>Create alert</button></div></div>`;
    const box = side.querySelector(".al-ph");
    box.querySelector("[data-new]").onclick = () => panels().openAlertDialog();
    let list, log;
    try {
      [list, log] = await Promise.all([api.get("/api/alerts"), api.get("/api/alerts/log")]);
    } catch (e) {
      box.querySelector("[data-rows]").innerHTML = `<p class="pad hint-text">Can't show your alerts right now: ${esc(e.message)}</p>`;
      return;
    }
    app.extras?.setAlerts(list);
    if (!box.isConnected) return;
    const time = (e) => +new Date(e.at);
    const draw = () => {
      if (alertTab === "log")
        try {
          localStorage.setItem(SEEN, String(Math.max(0, ...log.map(time))));
        } catch {
          /* private window */
        }
      const fresh = log.filter((e) => time(e) > seenAt()).length;
      box.querySelector("[data-seg]").innerHTML = `<button type="button" data-t="list" class="${alertTab === "list" ? "on" : ""}">List</button><button type="button" data-t="log" class="${alertTab === "log" ? "on" : ""}">Log${fresh ? ` <i class="count">${fresh > 99 ? "99+" : fresh}</i>` : ""}</button>`;
      box.querySelector("[data-rows]").innerHTML =
        alertTab === "list"
          ? list
              .map((a) => {
                const state = !a.active ? '<span class="muted">Stopped</span>' : a.error ? '<span class="down">Can\'t be checked</span>' : '<span class="up">Active</span>';
                const where = a.watchlist ? `Every symbol on ${esc(a.watchlist)}` : `${esc(ticker(a.symbol))}, ${esc(a.tf)}`;
                return `<button type="button" class="al-row" data-id="${esc(a.id)}"><b>${esc(panels().describeAlert(a))}</b><small>${a.watchlist ? "" : badge(a.symbol)}<span>${where}</span><span>${state}</span>${a.lastFiredAt ? `<span>${esc(stamp(a.lastFiredAt))}</span>` : ""}</small></button>`;
              })
              .join("") || '<p class="pad hint-text">No alerts yet. Press and hold a price on the chart, or use the button below.</p>'
          : log
              .slice(0, 100)
              .map((e) => `<div class="al-row"><b>${esc(e.text)}</b><small><span>${esc(stamp(e.at))}</span></small></div>`)
              .join("") || '<p class="pad hint-text">Nothing has fired yet.</p>';
    };
    draw();
    box.querySelector("[data-seg]").onclick = (e) => {
      const t = e.target.closest("[data-t]")?.dataset.t;
      if (t) ((alertTab = t), draw());
    };
    box.querySelector("[data-rows]").onclick = (e) => {
      const a = list.find((x) => x.id === e.target.closest("[data-id]")?.dataset.id);
      if (!a) return;
      const send = (what) => async () => {
        try {
          if (what === "del") await api.del(`/api/alerts/${a.id}`);
          else await api.patch(`/api/alerts/${a.id}`, what);
        } catch (err) {
          app.toast(`That didn't go through: ${err.message}`, "err");
        }
        P.alerts(side);
      };
      openSheet(panels().describeAlert(a), a.active && a.error ? `<p class="down">Can't be checked right now: ${esc(a.error)}</p>` : `<p class="hint-text">${a.fired ? `Fired ${a.fired} time${a.fired === 1 ? "" : "s"}.` : "Not fired yet."}</p>`, () => [
        ...(a.watchlist ? [] : [{ icon: "chart", label: `Open ${ticker(a.symbol)} ${a.tf}`, run: () => openChart(a) }]),
        a.active ? { icon: "stop", label: "Stop it", run: send({ active: false, lastBar: null, lastBars: {} }) } : { icon: "play", label: "Start it again", run: send({ active: true, lastBar: null, lastBars: {} }) },
        { icon: "bell", label: "Pop up with a sound here too", value: a.quiet ? "Off" : "On", run: send({ quiet: !a.quiet }) },
        { icon: "trash", label: "Delete it", danger: true, run: send("del") },
      ]);
    };
  };
  function openChart(a) {
    // the view's own chart at that timeframe if there is one, else the chart you're on
    const p = app.panes.find((x) => x.cfg.symbol === a.symbol && x.cfg.tf === a.tf);
    if (p) app.setActive(p);
    else {
      if (app.active.cfg.symbol !== a.symbol) app.setSymbol(a.symbol);
      if (app.active.cfg.tf !== a.tf) app.setTf(a.tf);
    }
    panels().closeSide();
  }

  // ---------- the phone's own Back ----------
  // It closes what's open over the chart (a sheet, a box, a page) instead of leaving the app.
  let pushed = !!history.state?.qtPage,
    skipping = false;
  const above = () => P.on && (!sheet.hidden || !$("#modal").classList.contains("hidden") || now.open);
  function backGuard() {
    if (skipping) return;
    if (above() && !pushed) {
      pushed = true;
      history.pushState({ qtPage: true }, "");
    } else if (!above() && pushed) {
      pushed = false;
      skipping = true;
      history.back();
    }
  }
  P.backGuard = backGuard;
  addEventListener("popstate", () => {
    if (skipping) {
      skipping = false;
      return backGuard();
    }
    pushed = false;
    if (!sheet.hidden) closeSheet();
    else if (!$("#modal").classList.contains("hidden")) app.closeModal();
    else if (now.open) !$("#sideBack").hidden ? panels().openSide("menu") : panels().closeSide();
    backGuard();
  });
  return P;
}
