import { api, download, esc, ticker, exchange } from "./api.js";
import { ChartPane, CHART_TYPES, newUid } from "./chart.js";
import { TOOLS, TOOL_BY_ID } from "./drawings.js";
import {
  INDICATORS,
  BY_ID,
  registerIndicator,
  compute,
} from "../lib/indicators.js";
import { parseTf, normTf, tfWheelIndex, toCsv, MAX_BARS } from "../lib/series.js";
import { LOOK_DEFAULTS, MY_LOOK, CANDLE_PRESETS, presetOf, chartLook } from "../lib/look.js";
import { initPanels } from "./panels.js";
import { initDesk, openOrderSetup } from "./orders.js";
import { initExtras } from "./extras.js";
import { openTradeReplay } from "./replay.js";
import { initPhone, onPhone } from "./phone.js";
import { initFull } from "./full.js";
import { deletedBox } from "./deleted.js";
import { newsSettings } from "../lib/news.js";
import { CHART_ZONES, anchorOf, barEnd, hoursOf, setHours } from "../lib/sessions.js";
import { privateUrl, answers, candidates, elsewhere, backAgain, lanPermission, mayOpen, openable, wayThere, whyPublic } from "./links.js";
import { LAYOUTS, layoutOf, cellsOf, gridCss, layoutIcon, dragTracks, normTracks } from "../lib/layouts.js";

const $ = (s, el = document) => el.querySelector(s);
// The common timeframes, in order: a swipe up or down on the timeframe button steps through these.
const TS_AGAIN_MS = 25000; // Tailscale looked off: looked at again before saying so (tailscaleNote)
const GONE_MS = 30000; // no answer for this long: the computer behind the page is off (leaveGone)
const TF_QUICK = ["1m", "3m", "5m", "15m", "30m", "1h", "90m", "4h", "1D", "1W", "1M"];
// The timeframe menu (a click on the timeframe button), in order: NinjaTrader's seconds and
// minutes, hours, then day, week, month and year. 60 seconds is the 1-minute chart and 60 minutes
// the 1-hour chart.
const TF_MENU = [
  ["Second", [1, 2, 3, 4, 5, 10, 15, 30, 60].map((n) => [normTf(`${n}s`), n, `${n} second${n > 1 ? "s" : ""}`])],
  ["Minute", [1, 2, 3, 4, 5, 10, 15, 30, 60, 90].map((n) => [normTf(`${n}m`), n, `${n} minute${n > 1 ? "s" : ""}`])],
  ["Hour", [1, 2, 3, 4, 6, 8, 12].map((n) => [`${n}h`, n, `${n} hour${n > 1 ? "s" : ""}`])],
  ["Day", [["1D", 1, "1 day"]]],
  ["Week", [["1W", 1, "1 week"]]],
  ["Month", [["1M", 1, "1 month"]]],
  ["Year", [["1Y", 1, "1 year"]]],
];

// A small menu under its toolbar button, kept on screen. Closes on a click outside it or Escape;
// returns the function that stops listening for those.
function popUnder(pop, btn, close) {
  const r = btn.getBoundingClientRect();
  pop.style.top = `${Math.round(r.bottom + 6)}px`;
  pop.style.left = `${Math.round(Math.max(8, Math.min(r.left, innerWidth - pop.offsetWidth - 8)))}px`;
  const away = (e) => {
    if (e.type === "keydown" ? e.key !== "Escape" : pop.contains(e.target) || btn.contains(e.target)) return;
    if (e.type === "keydown") e.stopPropagation(); // this menu only, not full screen as well
    close();
  };
  // opened by a click, so the press that opened it is already over
  document.addEventListener("pointerdown", away, true);
  document.addEventListener("keydown", away, true);
  return () => {
    document.removeEventListener("pointerdown", away, true);
    document.removeEventListener("keydown", away, true);
  };
}
// Sync in layout, like TradingView's: what one chart passes to the others. Symbol and crosshair
// are on to start with, as on my TradingView.
const SYNC = [
  ["syncSymbol", "Symbol", "Change the symbol on one chart and every chart in the layout follows."],
  ["syncInterval", "Interval", "Change the timeframe on one chart and every chart follows. Off keeps each chart on its own timeframe, for multi-timeframe confirmation."],
  ["syncCrosshair", "Crosshair", "The crosshair moves on every chart at once, at the same moment in time."],
  ["syncTime", "Time", "Scroll or zoom one chart through history and the others scroll to the same moment. Each keeps its own zoom."],
  ["syncRange", "Date range", "Every chart shows the same stretch of time, from the same start to the same end, whatever its timeframe."],
];

// My TradingView favourites (2 Dec 2026), each chart's indicators in the order on my charts.
// NQ and GC: 3 minutes top left, 5 minutes top right, 15 minutes across the bottom.
// Mobile: one NQ 5-minute chart, for the phone.
// A password that's easy to read out or type on a phone: letters and digits with no look-alikes
// (no 0/o, 1/l/i), in groups of four. About 59 bits.
function makePassword() {
  const abc = "abcdefghjkmnpqrstuvwxyz23456789";
  const r = crypto.getRandomValues(new Uint32Array(12));
  return [...r].map((n, i) => (i && i % 4 === 0 ? "-" : "") + abc[n % abc.length]).join("");
}

// Each chart in a view gets every indicator any of them has (same settings), in the order they
// first appear. Indicators a chart already has stay as they are.
const indKey = (x) => `${x.id}|${JSON.stringify(x.params || {})}`;
// For charts that open at the same time: each waits (after fetching its data) until all of them
// have theirs, then they all draw in the same moment. Never more than 4 s, so one slow chart
// doesn't hold the others back; a single chart doesn't wait at all.
function allTogether(n, most = 4000) {
  if (n < 2) return null;
  let left = n,
    go;
  const all = new Promise((r) => (go = r));
  const timer = setTimeout(go, most);
  return () => {
    if (--left <= 0) {
      clearTimeout(timer);
      go();
    }
    return all;
  };
}

function sameIndicators(panes, from = null) {
  const all = [];
  for (const p of from ? [from] : panes) for (const x of p.indicators || []) if (!all.some((y) => indKey(y) === indKey(x))) all.push(x);
  let added = 0;
  for (const p of panes) {
    p.indicators ||= [];
    for (const x of all)
      if (!p.indicators.some((y) => indKey(y) === indKey(x))) {
        p.indicators.push({ ...structuredClone(x), uid: newUid(), hidden: false });
        added++;
      }
  }
  return added;
}

function myViews() {
  const chart = (symbol, tf, list) => ({
    symbol,
    tf,
    type: "candles",
    indicators: list.map(([id, params = {}]) => ({ uid: newUid(), id, params })),
  });
  const PO3 = ["po3"],
    UT1 = ["custom:ut-bot", { keyValue: 2, atrPeriod: 1 }], // my UT BOT Buy/Sell alerts
    UT300 = ["custom:ut-bot", { keyValue: 2, atrPeriod: 300, buyLabels: "Show", sellLabels: "Hide" }],
    ORB = ["orbny"],
    SMC = ["custom:smc"],
    SVP = ["svp"], // TradingView's Session Volume Profile HD
    MSB = ["custom:msb-ob"],
    SATS = ["custom:sats"],
    PIVOTS = ["pivots", { period: "auto" }],
    SR = ["custom:sr-breaks"]; // (my Clock + Bar Countdown panel is in Indicators, on no chart)
  // every chart in a view carries the same indicators (3 Dec 2026)
  const ALL = [PO3, UT1, UT300, ORB, MSB, PIVOTS, SMC, SATS, SVP];
  const three = (symbol) => ({
    layout: "3b",
    active: 2,
    panes: [chart(symbol, "3m", ALL), chart(symbol, "5m", ALL), chart(symbol, "15m", ALL)],
  });
  return {
    NQ: three("CME:NQ1!"),
    GC: three("CME:GC1!"),
    Mobile: { layout: "1", active: 0, panes: [chart("CME:NQ1!", "5m", [PO3, UT1, UT300, MSB, SR, ORB, SATS, PIVOTS])] },
  };
}
// Where someone you let in starts: one NQ chart, no indicators, to make their own.
const plainViews = () => ({ Main: { layout: "1", active: 0, panes: [{ symbol: "CME:NQ1!", tf: "5m", type: "candles", indicators: [] }] } });

// The window's own title bar (an installed app) takes the tab row's colour, in either theme.
function stripColour() {
  const c = getComputedStyle(document.documentElement).getPropertyValue("--strip").trim();
  if (c) document.querySelector('meta[name="theme-color"]')?.setAttribute("content", c);
}
// Which tab this device shows: kept on the device, so the phone can stay on Mobile while the PC
// stays on NQ (the tabs themselves are shared and synced).
const VIEW_KEY = "qt-view";
const localView = {
  get() {
    try {
      return localStorage.getItem(VIEW_KEY) || "";
    } catch {
      return "";
    }
  },
  set(name) {
    try {
      localStorage.setItem(VIEW_KEY, name);
    } catch {
      /* private window: the shared choice is used */
    }
  },
};
// My TradingView watchlist (3 Dec 2026), in its order. Futures are live through the bridge; the
// stocks, crypto, forex and gold are on their usual public data.
const TV_WATCHLIST = [
  "CME:NQ1!", "CME:ES1!", "CME:GC1!", "FX:XAUUSD",
  "US:TSLA", "US:NVDA", "US:AAPL", "US:AMZN", "US:META", "US:PLTR", "US:MSFT", "US:GOOGL",
  "BINANCE:BTCUSDT",
  "CME:CL1!", "CME:SI1!", "CME:YM1!", "CME:ZB1!",
  "YAHOO:^FTSE", "FX:USDJPY", "FX:EURUSD", "FX:USDCAD",
];
// Your name as the owner: filled in when you set your sign-in (Settings > People and sign-in).
const OWNER_NAME = "Stevo";
const DEFAULT_WATCHLISTS = { Main: TV_WATCHLIST };
const STARTER_LIST = ["CME:NQ1!", "CME:ES1!", "CME:GC1!", "CME:CL1!", "CME:SI1!", "CME:YM1!"];

class App {
  constructor() {
    this.panes = [];
    this.active = null;
    this.tool = "cursor";
    this.prices = {};
    this.customFrom = {}; // indicators added from a friend: file -> their name
    this.priceListeners = new Set();
    this.saveTimer = null;
  }

  async init() {
    // Who's signed in. A guest (someone you added in Settings > People) has their own charts and
    // the delayed futures data only; the server holds to that whatever the page shows.
    this.me = await api.get("/api/me").catch(() => ({ owner: true }));
    document.body.classList.toggle("is-guest", !this.me.owner);
    // no recovery code yet (signed in before codes existed): a nudge to make one
    if (this.me.signInNeeded && this.me.hasRecovery === false)
      setTimeout(() => this.toast("Make your recovery code in Settings > You, so a forgotten password is never a problem."), 2500);
    let state = {};
    try {
      state = await api.get("/api/state");
    } catch {
      /* first run */
    }
    // Your setup is yours: someone you let in starts plain (one chart, no indicators, the main
    // futures) and makes their own views.
    const guest = !this.me.owner;
    const views = guest ? plainViews() : myViews();
    const first = Object.keys(views)[0];
    this.state = {
      layout: views[first].layout,
      panes: views[first].panes,
      active: views[first].active,
      views,
      activeView: first,
      watchlists: guest ? { Main: STARTER_LIST } : DEFAULT_WATCHLISTS,
      activeWatchlist: "Main",
      drawings: {},
      settings: {},
      paper: null,
      strategies: {},
      ...state,
    };
    this.settings = {
      theme: "dark",
      volume: false, // volume bars under the candles: Settings > Volume on the price chart
      bars: 3000,
      utc: false,
      stayInDrawMode: false,
      // sync in layout: as on my TradingView (symbol and crosshair on)
      syncSymbol: true,
      syncInterval: false,
      syncCrosshair: true,
      syncTime: false,
      syncRange: false,
      look: guest ? {} : { ...MY_LOOK }, // my TradingView candles (the plain look for anyone else)
      ...this.state.settings,
    };
    // Volume bars start hidden (Dec 2026), on copies that saved their settings before too. Show
    // them again from Settings, or add the Volume indicator in its own pane.
    if (!this.settings.volumeHidden1) Object.assign(this.settings, { volume: false, volumeHidden1: true });
    // Main becomes my whole TradingView watchlist (Dec 2026), in its order; anything I'd added
    // to Main myself stays, after it.
    if (!this.settings.tvList1 && !guest) {
      const main = this.state.watchlists?.Main || [];
      this.state.watchlists = { ...this.state.watchlists, Main: [...TV_WATCHLIST, ...main.filter((x) => !TV_WATCHLIST.includes(x))] };
      this.settings.tvList1 = true;
    }
    // (An update never changes which indicators your charts have: each chart keeps what you put on
    // it. Indicators > Copy to every chart does that when you want it.)
    // Indicator lists start folded (Dec 2026), on charts saved before too: one press opens a chart's,
    // and it stays as you leave it.
    if (!this.settings.legendFold1) {
      for (const v of [this.state, ...Object.values(this.state.views || {})]) for (const p of v?.panes || []) delete p.legendCollapsed;
      this.settings.legendFold1 = true;
    }
    this.state.settings = this.settings;
    document.documentElement.dataset.theme = this.settings.theme;
    stripColour();
    await this.loadCustomIndicators();
    this.buildToolbar();
    this.phone = initPhone(this); // a phone's own screens (js/phone.js); on a computer it does nothing
    this.setTool("cursor");
    this.initTabs();
    this.initViews();
    this.startLoadMeter();
    this.startChartChecks();
    this.setLayout(this.state.layout, false);
    this.panels = initPanels(this);
    this.full = initFull(this); // full screen, on a computer and a phone (js/full.js)
    this.extras = initExtras(this); // news lines, your trades and price alerts on every chart
    this.desk = initDesk(this); // placing orders, once you've turned it on at the PC
    setTimeout(() => this.desk.start(), 1500);
    this.bindKeys();
    this.listenAlerts();
    this.repeat(() => this.checkBridge(), 5000);
    this.repeat(() => this.checkStamp(), 5000, 5000);
    // an alert or your phone link saved from this page moves the workspace's time stamp on the
    // server: this page knows about that one, so it doesn't reload as if another device had done it
    api.onStamp = (was, now) => {
      if (was <= (Number(this.state.savedAt) || 0) + 1500) this.state.savedAt = Math.max(Number(this.state.savedAt) || 0, now);
    };
    const flush = () => this.saveTimer && this.putState({ leaving: true });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) flush();
      else {
        this.goneSince = 0; // back in view: the wait before leaving starts over (leaveGone)
        // back from turning Tailscale on, maybe: no need to wait for the next look
        if (this.copy === "cloud" && Date.now() - (this.lookedAt || 0) > 5000) this.preferPrivate().catch(() => {});
      }
    });
    // back here right after opening a private link by itself (Back, or its can't-reach page)
    this.keepWent(backAgain(this.went()));
    addEventListener("pageshow", (e) => {
      if (!e.persisted) return;
      this.leaving = false;
      this.keepWent(backAgain(this.went()));
    });
    addEventListener("pagehide", flush);
    setTimeout(() => this.checkForUpdate(), 3000); // after the charts, which matter more right now
    // Installable as an app from Chrome on a phone (through Tailscale), with a plain page when the PC can't be reached.
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
    if (this.state.pickedUp) {
      const p = this.state.pickedUp;
      this.toast(`Picked up where you left off on ${p.computer} (${new Date(p.savedAt).toLocaleString()}).`, "", 7000);
      delete this.state.pickedUp;
    }
    // On the public link, signed in as you, a tap also looks for your private link right now, and
    // says why if it can't switch
    window.matchMedia("(max-width: 900px)").addEventListener("change", () => this.placePill());
    this.placePill();
    $("#bridgeBtn").onclick = () => {
      this.toast(this.bridgeNote || "Checking the NinjaTrader bridge…");
      if (this.copy === "cloud" && this.me?.owner) this.preferPrivate({ asked: true }).catch(() => {});
    };
  }

  // PRI/PUB and the bridge: at the end of the toolbar; on a small tablet, whose toolbar scrolls
  // sideways, in the tab row, and on a phone at the top of the chart, so it's always in view.
  placePill() {
    const narrow = window.matchMedia("(max-width: 900px)").matches;
    (this.full?.on ? $("#fullBar") : this.phone?.on || onPhone() ? $("#phonePill") : narrow ? $("#tabstrip") : $(".topbar"))?.append($("#bridgeBtn"));
  }

  // Another device (the phone, the other computer, the cloud copy) changed the workspace: reload
  // to show it, unless a change made here is still waiting to be saved.
  async checkStamp() {
    try {
      const { savedAt } = await api.get("/api/state/stamp");
      const mine = Number(this.state.savedAt) || 0;
      if (savedAt > mine + 1500 && !this.saveTimer) {
        this.toast("Updated from your other device.");
        setTimeout(() => location.reload(), 800);
      }
    } catch {
      /* the app answers again soon */
    }
  }

  // The NinjaTrader bridge button: live futures data when a NinjaTrader answers (this computer's,
  // your PC's or the laptop's: the cloud copy behind the public link reads them too), Yahoo's
  // 10-minute delayed data when none does. The same on every device and link. When that changes, CME charts reload so each one shows where its prices
  // come from now. Going off takes two checks in a row (5 seconds apart), so one slow answer
  // doesn't flip the button and reload every futures chart; coming on shows at once.
  // On the public link in a month it's near Google's free data allowance (this.saver 1 to 3, from
  // lib/datameter.js through /api/bridge), everything the page asks for again and again waits
  // longer: live futures and the order book (fast, twice a second) every 5 seconds, then 30, then
  // 5 minutes; the rest (other charts, watchlist prices, the page's own checks) at least every 30
  // seconds, then a minute, then 5 minutes. Elsewhere, ms as it is.
  every(ms, fast = false) {
    const s = this.saver || 0;
    if (!s) return ms;
    return fast ? [ms, 5000, 30000, 300000][s] : Math.max(ms, [0, 30000, 60000, 300000][s]);
  }
  // fn after `first` ms, then again and again, every(ms) apart
  repeat(fn, ms, first = 0) {
    const go = async () => {
      try {
        await fn();
      } catch {
        /* next time */
      }
      setTimeout(go, this.every(ms));
    };
    setTimeout(go, first);
  }

  // Signed in as you on the public link (the cloud copy): when this device can reach a private link
  // (Tailscale on here), go there, your PC's first, then your laptop's. Private links are full
  // speed and use none of Google's free data, and the PC and the laptop are each live from either
  // one's NinjaTrader, so a page on one stays there. When the one a page is on can't be reached,
  // the page goes to the other, else the public link: leaveGone while it's open, its can't-reach
  // page as the app opens (offline.js). Checked as the app opens, every 2 minutes, and when the page
  // comes back into view; people you let in stay where they are. links.js says how (wayThere).
  // asked: you tapped the button, so it says what it found when it stays here.
  async preferPrivate({ asked = false } = {}) {
    if (!this.me?.owner || this.leaving || this.looking) return;
    this.looking = true;
    this.lookedAt = Date.now();
    try {
      let j = (await api.get("/api/peer/public")) || {};
      let perm = await lanPermission();
      this.cameInside ??= j.tailscale === true;
      const way = wayThere(j, perm, { asked, before: this.lanAsked, inside: this.cameInside });
      let hint;
      if (way?.question) {
        // the browser asks you first: once by itself, then only when you tap
        this.lanAsked = true;
        hint = setTimeout(() => this.toast("Your browser is asking about your local network. Allow it, so this page can open your PC's private link by itself.", "", 12000), 1200);
      }
      if (way?.ask && (await this.findPrivate(j, way.ask).finally(() => clearTimeout(hint)))) return;
      if (way?.open) {
        // is that computer on right now?
        const now = String(Date.now());
        const k = (await api.get(`/api/peer/public?now=${now}`)) || {};
        if (k.now === now) {
          j = k;
          const to = openable(j);
          if (to && (asked || mayOpen(this.went()))) {
            this.keepWent({ at: Number(now) });
            return void this.goPrivate(to, true);
          }
        }
      }
      if (asked) {
        if (way?.question) perm = await lanPermission();
        this.sayWhyPublic(j, perm);
      }
    } finally {
      this.looking = false;
    }
  }
  // what this browser keeps about opening a private link by itself (links.js mayOpen)
  went() {
    try {
      return JSON.parse(localStorage.getItem("qt-went-private")) || {};
    } catch {
      return {};
    }
  }
  keepWent(rec) {
    try {
      if (rec.at) localStorage.setItem("qt-went-private", JSON.stringify(rec));
    } catch {
      /* no storage here: nothing is kept */
    }
  }
  sayWhyPublic(j, perm) {
    const { text, open } = whyPublic(j, perm);
    this.toast(text, "", 20000, open ? { label: open.label, run: () => location.assign(open.url) } : null);
  }
  // The first private link that answers from this device: off to it. True when one did.
  async findPrivate(j, ms) {
    for (const [u, copy, who] of candidates(j)) {
      if (!(await answers(u, copy, ms))) continue; // off, or this device can't reach it (no Tailscale here)
      this.goPrivate([u, copy, who]);
      return true;
    }
    return false;
  }
  // `back`: not tried from here first, so Back comes back to this page
  goPrivate([u, , who], back = false) {
    if (this.saveTimer || this.leaving) return; // a change made here is still being saved: next time
    this.leaving = true;
    this.toast(`${who} is on: switching to its private link (full speed, no Google data).`);
    setTimeout(() => (back ? location.assign(u) : location.replace(u)), 1500);
  }

  // The computer behind this page (your PC, or your laptop) went off with the page open: to your
  // other private link, else the public one, as opening the app then does (offline.js). Only after
  // GONE_MS of no answer with the page in view (an update restarts Quant Terminal for some seconds,
  // and a phone waking up needs a moment), and only to a link that answers from this device, so one
  // that's itself offline stays where it is.
  async leaveGone() {
    const now = Date.now();
    if (document.hidden || navigator.onLine === false) return void (this.goneSince = 0);
    this.goneSince ||= now;
    if (!this.me?.owner || !this.elsewhere || this.leaving || this.looking || now - this.goneSince < GONE_MS || now < (this.lookAgain || 0)) return;
    this.looking = true;
    try {
      if (await answers(location.origin, this.copy, 5000)) return void (this.goneSince = 0); // slow, not gone
      const who = this.copy === "laptop" ? "Your laptop" : "Your PC";
      for (const [u, copy, words] of elsewhere(this.elsewhere)) {
        if (!(await answers(u, copy, copy === "cloud" ? 10000 : 4000))) continue;
        if (this.leaving || document.hidden) return;
        // a change made here can't be saved with that computer off: yours to decide
        if (this.saveTimer) {
          this.toast(`${who} isn't answering, and your last change here isn't saved yet. It saves by itself when it's back, if you keep this page open.`, "err", 20000, { label: copy === "cloud" ? "Open the public link instead" : `Open your ${copy === "pc" ? "PC" : "laptop"}'s link instead`, run: () => location.assign(u) });
          return;
        }
        this.leaving = true;
        this.toast(`${who} isn't answering: ${words}.`, "", 8000);
        setTimeout(() => location.replace(u), 2000);
        return;
      }
    } finally {
      this.looking = false;
      this.lookAgain = Date.now() + 25000;
    }
  }

  // Market hours changed (lib/markethours.js): a holiday NYSE added, or a market that trades, or
  // stopped, against its calendar.
  async takeHours(stamp) {
    this.hoursStamp = stamp;
    try {
      setHours(await api.get("/api/hours"));
    } catch {
      this.hoursStamp = null; // asked for again at the next check
      return;
    }
    for (const p of this.panes) {
      p.closedMemo = null;
      if (p.bars?.length) p.updateLegend();
    }
  }

  async checkBridge() {
    let s;
    try {
      s = await api.get("/api/bridge", { timeout: 15000 });
      this.goneSince = 0;
      // where your other links are, kept for when this computer goes off
      if (s.copy && s.copy !== "cloud" && !s.guest && Date.now() - (this.elsewhereAt || 0) > 10 * 60000) {
        this.elsewhereAt = Date.now();
        api.get("/api/peer/public").then((j) => (this.elsewhere = j || null), () => (this.elsewhereAt = 0));
      }
    } catch (e) {
      // (still the copy this page came from: PRI or PUB stays on the button)
      s = { setUp: true, connected: false, silent: true, copy: this.copy };
      // nothing came back, or Tailscale answering for it (502): not an error of its own
      if (this.copy && this.copy !== "cloud" && (!e.status || (e.status >= 502 && e.status <= 504))) this.leaveGone().catch(() => {});
    }
    if (s.hours && s.hours !== this.hoursStamp) this.takeHours(s.hours);
    // Quant Terminal was updated (it restarted on a new version): reload, so this page runs it too.
    // Not while a change made here is waiting to be saved; the next check tries again.
    if (s.build) {
      if (this.build && s.build !== this.build && !this.saveTimer && !this.reloading) {
        this.reloading = true;
        this.toast("Quant Terminal was updated. Loading the new version…");
        setTimeout(() => location.reload(), 1500);
      }
      this.build ||= s.build;
      this.number = s.number || null; // the version's plain number (Settings, the phone's menu)
    }
    // the cloud copy has no NinjaTrader of its own: with none of yours answering, it's just "off"
    const state = s.guest ? "guest" : !s.setUp && !s.standby ? "off" : !s.connected ? "down" : s.demo ? "demo" : s.pricesSince ? "silent" : "live";
    const isOn = (x) => x === "live" || x === "demo";
    if (isOn(this.bridgeState) && !isOn(state) && !this.bridgeDoubt) {
      this.bridgeDoubt = true; // ask again next time before believing it
      return;
    }
    this.bridgeDoubt = false;
    // on the public link: off to a private one (the PC's or the laptop's) when this device can reach it
    this.copy = s.copy;
    if (!this.watchingPc && s.copy === "cloud") {
      this.watchingPc = true;
      this.repeat(() => this.preferPrivate(), 120000);
    }
    // the cloud copy near Google's free data allowance this month: the page asks less often (every())
    this.saver = Math.min(3, Number(s.saver) || 0);
    const saving = this.saver
      ? ` Saving data: on this link, prices refresh every ${["", "5 seconds", "30 seconds", "5 minutes"][this.saver]} until the 1st, to stay within Google Cloud's free allowance.${s.guest ? "" : " Your PC's own link is full speed."}`
      : "";
    const via = s.via ? ` on ${s.via}` : ""; // shown as plain text (the button's title, a toast)
    // Green BRIDGE ON or red BRIDGE OFF; hovering shows what that means for your charts.
    const [cls, main, note] = {
      live: ["on", "BRIDGE ON", (s.busy ? `Live data · NinjaTrader${via} is busy loading charts, so live prices may pause for a few seconds. No need to do anything.` : `Live data · Bridge connected. Futures are live from NinjaTrader${via}.`) + saving],
      demo: ["demo", "PRACTICE", "Practice data · Demo bridge. Futures show made-up prices, not real ones."],
      down: ["off", "BRIDGE OFF", s.silent ? `${{ pc: "Your PC", laptop: "Your laptop" }[s.copy] || "Quant Terminal"} isn't answering, so the charts have stopped. ${s.copy === "cloud" || !this.elsewhere ? "They carry on by themselves when it's back." : "If it stays off, this page opens your other link by itself."}` : s.standby || s.partner ? `10-minute delay · Bridge disconnected. NinjaTrader isn't logged in on your PC or your laptop (or ${s.standby ? "they're off" : `your ${s.partner} is off`}), so futures charts are 10 minutes or more behind, and say how much. Live data comes back by itself as soon as one is.` + saving : "10-minute delay · Bridge disconnected. NinjaTrader isn't answering, so futures charts are 10 minutes or more behind, and say how much. Open NinjaTrader and log in to your data; it reconnects by itself."],
      // open, but without prices since then: Yahoo's carry its charts on
      silent: ["off", "BRIDGE OFF", `Delayed · NinjaTrader${via} is open, but hasn't had a price since ${new Date((s.pricesSince || 0) * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}. Your charts carry on with prices 10 minutes or more behind. Check its data connection (the Control Center's bottom left corner); live comes back by itself.`],
      off: ["off", "BRIDGE OFF", "10-minute delay · Bridge not set up. Futures charts are 10 minutes or more behind, and say how much. Run: node scripts/ninjatrader.js setup"],
      guest: ["guest", "DELAYED", "10-minute delay · Live futures data is licensed to the person who runs this Quant Terminal, so your futures charts are 10 minutes or more behind, and say how much. Crypto and the rest are as usual." + saving],
    }[state];
    // which copy this page is on: PRI, your PC's or laptop's own link; PUB, the public link
    const copy = { pc: ["PRI", "Private link: your PC."], laptop: ["PRI", "Private link: your laptop."], cloud: ["PUB", "Public link: the always-on cloud copy (it uses Google Cloud's free data allowance)."] }[s.copy];
    const btn = $("#bridgeBtn");
    btn.className = `bridge-pill ${cls}`;
    const tag = btn.querySelector("em");
    if (tag) {
      tag.textContent = copy?.[0] || "";
      tag.className = copy?.[0] === "PUB" ? "pub" : "";
    }
    btn.querySelector("b").textContent = main;
    btn.title = copy ? `${copy[1]} ${note}` : note;
    this.bridgeNote = note;
    if (this.bridgeState && this.bridgeState !== state) {
      this.toast(note, state === "live" ? "" : "err");
      for (const p of this.panes) if (/(^|[\s:])CME:/.test(p.cfg.symbol)) p.load({ keepView: true });
    }
    this.bridgeState = state;
  }

  // ---------- persistence ----------
  // saveTimer is set from a change until the server has it, and while it is, nothing reloads the
  // page. A save that fails (the server restarting for an update, the Wi-Fi gone) is tried again
  // until it's in; one still waiting goes out at once when the page is hidden or closed.
  persist() {
    this.captureView();
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.putState(), 400);
  }
  async putState({ leaving = false } = {}) {
    clearTimeout(this.saveTimer);
    const mine = this.saveTimer; // a change made meanwhile starts a timer of its own
    try {
      await api.put("/api/state", this.state, { leaving });
      if (this.saveTimer === mine) this.saveTimer = null;
      if (this.saveTries) this.toast("Saved.");
      this.saveTries = 0;
    } catch (e) {
      this.saveTries = (this.saveTries || 0) + 1;
      if (this.saveTries === 1) this.toast(`Couldn't save yet: ${e.message}. Trying again by itself; keep this page open.`, "err", 6000);
      if (this.saveTimer === mine) this.saveTimer = setTimeout(() => this.putState(), Math.min(30000, 2000 * this.saveTries));
    }
  }
  // The charts on screen go into the active view, and the save is time-stamped for syncing.
  captureView() {
    this.state.panes = this.panes.map((p) => p.cfg);
    this.state.active = Math.max(0, this.panes.indexOf(this.active));
    if (this.state.views && this.state.activeView) {
      const was = this.state.views[this.state.activeView] || {};
      this.state.views[this.state.activeView] = {
        ...(was.pinned ? { pinned: true } : {}),
        ...(was.auto ? { auto: true } : {}),
        layout: this.state.layout,
        panes: structuredClone(this.state.panes),
        active: this.state.active,
        sizes: this.gridSizes(),
      };
    }
    this.state.savedAt = Date.now();
  }
  async saveNow() {
    this.captureView();
    clearTimeout(this.saveTimer);
    const mine = this.saveTimer;
    await api.put("/api/state", this.state).catch((e) => {
      if (this.saveTimer === mine) this.saveTimer = setTimeout(() => this.putState(), 2000); // still to be saved
      throw e;
    });
    if (this.saveTimer === mine) this.saveTimer = null;
  }

  // ---------- views: saved sets of charts, as tabs above the charts ----------
  initViews() {
    const s = this.state;
    if (!s.views || !Object.keys(s.views).length) {
      s.views = { Main: { layout: s.layout, panes: structuredClone(s.panes), active: s.active || 0 } };
      s.activeView = "Main";
    }
    // this device's own tab if it has one; a phone opens on "Mobile" the first time
    const mine = localView.get();
    const phone = onPhone();
    if (s.views[mine]) s.activeView = mine;
    else if (phone && s.views.Mobile) s.activeView = "Mobile";
    if (!s.views[s.activeView]) s.activeView = Object.keys(s.views)[0];
    const v = s.views[s.activeView];
    s.layout = v.layout || s.layout;
    s.panes = structuredClone(v.panes || s.panes);
    s.active = v.active || 0;
    s.gridSizes = v.sizes || null;
    this.renderViews();
  }
  // ---------- tabs: the open views, next to the logo ----------
  // Each tab is a view (its charts, layout, timeframes and indicators). Pinned tabs sit on the left
  // and can't be closed; + opens a new chart in a tab of its own, × closes one (with Undo). Right-click
  // (long-press on a phone) to pin, rename, duplicate or close; drag to move; double-click to rename.
  // The Tab key steps through them (Shift+Tab goes back).
  tabLabel(name) {
    const v = this.state.views?.[name];
    if (!v?.auto) return name;
    // a tab made with +: named by what's on it, as it changes
    const cfg = name === this.state.activeView && this.active ? this.active.cfg : v.panes?.[v.active || 0] || v.panes?.[0];
    return cfg ? `${ticker(cfg.symbol || "")} ${cfg.tf || ""}`.trim() : name;
  }
  // pinned first, each group in its own order
  orderTabs(names = Object.keys(this.state.views || {})) {
    const v = this.state.views;
    const sorted = [...names.filter((n) => v[n]?.pinned), ...names.filter((n) => v[n] && !v[n].pinned)];
    this.state.views = Object.fromEntries(sorted.map((n) => [n, v[n]]));
  }
  renderTopTabs(force = true) {
    const bar = $("#topTabBar");
    if (!bar) return;
    const views = this.state.views || {};
    const names = Object.keys(views);
    const labels = names.map((n) => this.tabLabel(n));
    const sig = JSON.stringify([names, labels, this.state.activeView, names.map((n) => !!views[n].pinned)]);
    if (!force && sig === this.tabSig) return;
    this.tabSig = sig;
    const pinIco = '<svg viewBox="0 0 24 24" class="tab-pin" aria-hidden="true"><path d="M9 4h6l-1 6 4 4H6l4-4zM12 14v6" /></svg>';
    bar.innerHTML =
      names
        .map((name, i) => {
          const v = views[name];
          const on = name === this.state.activeView;
          const closable = !v.pinned && names.length > 1;
          const what = this.viewSummary(v);
          return `<div class="top-tab${on ? " active" : ""}${v.pinned ? " pinned" : ""}" role="tab" tabindex="0" aria-selected="${on}" draggable="true" data-tab="${esc(name)}" title="${esc(`${labels[i]}: ${what}${v.pinned ? " · pinned" : ""}\nRight-click: pin, rename, duplicate, close. Drag to move.`)}">${v.pinned ? pinIco : ""}<span class="tab-name">${esc(labels[i])}</span>${closable ? `<span class="tab-close" role="button" aria-label="Close ${esc(labels[i])}" title="Close (middle-click works too)">×</span>` : ""}</div>`;
        })
        .join("");
    bar.querySelector(".top-tab.active")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }
  initTabs() {
    const bar = $("#topTabBar");
    if (!bar) return;
    const tabOf = (e) => e.target.closest?.(".top-tab")?.dataset.tab;
    let held = false; // a long-press just opened the menu: the click that follows doesn't count
    $("#tabAdd")?.addEventListener("click", () => this.newTab());
    bar.addEventListener("click", (e) => {
      if (held) return (held = false);
      const name = tabOf(e);
      if (!name) return;
      if (e.target.closest(".tab-close")) return this.closeTab(name);
      this.switchView(name);
    });
    bar.addEventListener("auxclick", (e) => {
      const name = tabOf(e);
      if (e.button === 1 && name) {
        e.preventDefault();
        this.closeTab(name);
      }
    });
    bar.addEventListener("mousedown", (e) => e.button === 1 && tabOf(e) && e.preventDefault()); // no scroll-wheel autoscroll
    bar.addEventListener("dblclick", (e) => {
      const name = tabOf(e);
      if (name && !e.target.closest(".tab-close")) this.renameView(name);
    });
    bar.addEventListener("keydown", (e) => {
      const name = tabOf(e);
      if (name && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        this.switchView(name);
      }
    });
    // a phone: hold a tab for the same menu (Android also sends a right-click for a long press: one menu)
    let timer = null;
    bar.addEventListener("contextmenu", (e) => {
      const name = tabOf(e);
      if (!name) return;
      e.preventDefault();
      clearTimeout(timer);
      this.tabMenu(name, e.clientX, e.clientY);
    });
    bar.addEventListener(
      "touchstart",
      (e) => {
        const name = tabOf(e);
        if (!name) return;
        const t = e.touches[0];
        clearTimeout(timer);
        timer = setTimeout(() => {
          held = true;
          this.tabMenu(name, t.clientX, t.clientY);
        }, 550);
      },
      { passive: true },
    );
    for (const ev of ["touchend", "touchmove", "touchcancel"]) bar.addEventListener(ev, () => clearTimeout(timer), { passive: true });
    // the mouse wheel scrolls a long row of tabs sideways
    bar.addEventListener(
      "wheel",
      (e) => {
        if (bar.scrollWidth <= bar.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
        bar.scrollLeft += e.deltaY;
        e.preventDefault();
      },
      { passive: false },
    );
    // drag a tab to move it (pinned ones stay in front)
    let dragged = null;
    bar.addEventListener("dragstart", (e) => {
      dragged = tabOf(e) || null;
      if (!dragged) return;
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", dragged);
      e.target.classList.add("dragging");
    });
    bar.addEventListener("dragover", (e) => {
      if (!dragged) return;
      e.preventDefault();
      const over = e.target.closest(".top-tab");
      bar.querySelectorAll(".drop-before, .drop-after").forEach((x) => x.classList.remove("drop-before", "drop-after"));
      if (!over || over.dataset.tab === dragged) return;
      const r = over.getBoundingClientRect();
      over.classList.add(e.clientX < r.left + r.width / 2 ? "drop-before" : "drop-after");
    });
    bar.addEventListener("drop", (e) => {
      if (!dragged) return;
      e.preventDefault();
      const over = e.target.closest(".top-tab");
      const target = over?.dataset.tab;
      const after = over?.classList.contains("drop-after");
      if (target && target !== dragged) this.moveTab(dragged, target, after);
      else if (!over && e.target.closest("#topTabBar")) this.moveTab(dragged, null);
    });
    bar.addEventListener("dragend", () => {
      dragged = null;
      bar.querySelectorAll(".dragging, .drop-before, .drop-after").forEach((x) => x.classList.remove("dragging", "drop-before", "drop-after"));
    });
  }
  // The right-click menu on a tab.
  tabMenu(name, x, y) {
    $("#tabMenu")?.remove();
    const v = this.state.views[name];
    if (!v) return;
    const names = Object.keys(this.state.views);
    const others = names.filter((n) => n !== name && !this.state.views[n].pinned);
    const canClose = !v.pinned && names.length > 1;
    const m = document.createElement("div");
    m.id = "tabMenu";
    m.className = "tab-menu";
    m.setAttribute("role", "menu");
    m.innerHTML = `
      <button role="menuitem" data-act="pin">${v.pinned ? "Unpin tab" : "Pin tab"}</button>
      <button role="menuitem" data-act="rename">Rename…</button>
      <button role="menuitem" data-act="dup">Duplicate</button>
      <hr>
      <button role="menuitem" data-act="close" ${canClose ? "" : "disabled"} title="${v.pinned ? "Unpin it first" : ""}">Close tab</button>
      <button role="menuitem" data-act="others" ${others.length ? "" : "disabled"}>Close other tabs${others.length ? ` (${others.length})` : ""}</button>`;
    document.body.appendChild(m);
    const r = m.getBoundingClientRect();
    m.style.left = `${Math.max(4, Math.min(x, innerWidth - r.width - 4))}px`;
    m.style.top = `${Math.max(4, Math.min(y, innerHeight - r.height - 4))}px`;
    const done = () => {
      m.remove();
      removeEventListener("pointerdown", outside, true);
      removeEventListener("keydown", esc_, true);
      removeEventListener("blur", done);
    };
    const outside = (e) => !m.contains(e.target) && done();
    const esc_ = (e) => e.key === "Escape" && (e.stopPropagation(), done());
    // at once (the right-click's own pointerdown has already happened), so a quick Escape counts
    addEventListener("pointerdown", outside, true);
    addEventListener("keydown", esc_, true);
    addEventListener("blur", done);
    m.onclick = (e) => {
      const act = e.target.closest("button:not([disabled])")?.dataset.act;
      if (!act) return;
      done();
      if (act === "pin") this.pinTab(name, !this.state.views[name]?.pinned);
      else if (act === "rename") this.renameView(name);
      else if (act === "dup") this.duplicateTab(name);
      else if (act === "close") this.closeTab(name);
      else if (act === "others") this.closeTabs(others);
    };
    m.querySelector("button")?.focus();
  }
  pinTab(name, on) {
    if (!this.state.views[name]) return;
    if (name === this.state.activeView) this.captureView();
    // read it after captureView: that swaps the open tab's record for a fresh one, so a flag set
    // on the old copy was lost (pinning the open tab never stuck)
    const v = this.state.views[name];
    if (on) v.pinned = true;
    else delete v.pinned;
    this.orderTabs();
    this.persist();
    this.renderViews();
    this.toast(on ? `Pinned ${this.tabLabel(name)}: it stays in front and can't be closed by mistake.` : `Unpinned ${this.tabLabel(name)}.`);
  }
  // `before`: the tab to put it next to (after it, with `after`); null: the end.
  moveTab(name, target, after = false) {
    const names = Object.keys(this.state.views).filter((n) => n !== name);
    const at = target ? names.indexOf(target) + (after ? 1 : 0) : names.length;
    names.splice(at < 0 ? names.length : at, 0, name);
    this.orderTabs(names);
    this.persist();
    this.renderViews();
  }
  freeTabName() {
    let n = 1;
    while (this.state.views[`Chart ${n}`]) n++;
    return `Chart ${n}`;
  }
  // + : a new chart in a tab of its own, starting from the chart you're on (its indicators too),
  // then the symbol search, to put something else on it (Esc keeps it).
  async newTab() {
    this.captureView();
    const from = structuredClone(this.active?.cfg || this.state.panes[0] || plainViews().Main.panes[0]);
    for (const x of from.indicators || []) x.uid = newUid();
    delete from.compare;
    const name = this.freeTabName();
    this.state.views[name] = { auto: true, layout: "1", active: 0, panes: [from] };
    await this.switchView(name);
    this.persist();
    this.openSymbolSearch("", null, `New tab: which symbol? (Esc keeps ${ticker(from.symbol || "")})`);
  }
  duplicateTab(name) {
    if (name === this.state.activeView) this.captureView();
    const v = structuredClone(this.state.views[name]);
    if (!v) return;
    delete v.pinned;
    for (const p of v.panes || []) for (const x of p.indicators || []) x.uid = newUid();
    let next = v.auto ? this.freeTabName() : `${name} copy`;
    for (let k = 2; this.state.views[next]; k++) next = `${name} copy ${k}`;
    // right after the one copied
    const names = Object.keys(this.state.views);
    this.state.views[next] = v;
    names.splice(names.indexOf(name) + 1, 0, next);
    this.orderTabs(names);
    this.persist();
    this.switchView(next);
  }
  // × : closes a tab that isn't pinned (never the last one). Undo puts it back where it was.
  closeTab(name) {
    return this.closeTabs([name]);
  }
  closeTabs(list) {
    const views = this.state.views;
    const names = Object.keys(views);
    const going = list.filter((n) => views[n] && !views[n].pinned);
    if (!going.length) {
      if (list.some((n) => views[n]?.pinned)) this.toast("That tab is pinned. Unpin it first (right-click it).");
      return;
    }
    if (going.length >= names.length) going.pop(); // one tab always stays
    if (!going.length) return;
    if (going.includes(this.state.activeView)) this.captureView();
    const closed = going.map((n) => ({ name: n, view: structuredClone(views[n]), label: this.tabLabel(n) }));
    const wasActive = going.includes(this.state.activeView) ? this.state.activeView : null;
    const order = names.slice();
    for (const n of going) delete views[n];
    if (wasActive) {
      // the tab to its right, as a browser does (or to its left at the end)
      const at = order.indexOf(wasActive);
      const next = order.slice(at + 1).find((n) => views[n]) || order.slice(0, at).reverse().find((n) => views[n]);
      this.state.activeView = "";
      this.switchView(next);
    }
    this.persist();
    this.renderViews();
    const what = closed.length === 1 ? closed[0].label : `${closed.length} tabs`;
    this.toast(`Closed ${what}.`, "", 8000, {
      label: "Undo",
      run: () => {
        for (const c of closed) if (!this.state.views[c.name]) this.state.views[c.name] = c.view;
        this.orderTabs(order.filter((n) => this.state.views[n]).concat(Object.keys(this.state.views).filter((n) => !order.includes(n))));
        this.persist();
        if (wasActive) this.switchView(wasActive);
        this.renderViews();
      },
    });
  }
  renderViews() {
    this.renderTopTabs(true);
    this.panels?.refreshPicker("views");
    const b = $('#rightbar [data-side="views"]');
    if (b) b.title = `Views: ${this.tabLabel(this.state.activeView)} is open. Click to switch, add one, copy one, or Save`;
  }
  viewSummary(v) {
    const panes = v?.panes || [];
    const syms = [...new Set(panes.map((p) => ticker(p.symbol || "")))].filter(Boolean);
    return `${panes.length} chart${panes.length === 1 ? "" : "s"}${syms.length ? ` · ${syms.slice(0, 2).join(", ")}` : ""} ${panes.map((p) => p.tf).filter(Boolean).slice(0, 4).join(" ")}`;
  }
  renderViewsPanel(el) {
    const names = Object.keys(this.state.views);
    const ico = (d) => `<svg viewBox="0 0 24 24">${d}</svg>`;
    const box = document.createElement("div");
    box.className = "vp";
    box.innerHTML = `<div class="vp-list">${names
      .map(
        (n) => `<div class="vp-row ${n === this.state.activeView ? "on" : ""}">
          <button class="vp-name" data-view="${esc(n)}" title="Open ${esc(this.tabLabel(n))}"><b>${this.state.views[n].pinned ? "📌 " : ""}${esc(this.tabLabel(n))}</b><span>${esc(this.viewSummary(this.state.views[n]))}</span></button>
          <button class="vp-act${this.state.views[n].pinned ? " on" : ""}" data-pin="${esc(n)}" title="${this.state.views[n].pinned ? "Unpin" : "Pin"} ${esc(this.tabLabel(n))}">${ico('<path d="M9 4h6l-1 6 4 4H6l4-4zM12 14v6"/>')}</button>
          <button class="vp-act" data-copy="${esc(n)}" title="Make a copy of ${esc(n)}">${ico('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>')}</button>
          <button class="vp-act" data-rename="${esc(n)}" title="Rename ${esc(n)}">${ico('<path d="M4 20l4.5-1L19 8.5 15.5 5 5 15.5z"/>')}</button>
          ${names.length > 1 && !this.state.views[n].pinned ? `<button class="vp-act" data-close="${esc(n)}" title="Close ${esc(this.tabLabel(n))}">${ico('<path d="M6 6l12 12M18 6L6 18"/>')}</button>` : ""}
        </div>`,
      )
      .join("")}</div>
      <div class="pad vp-foot">
        <button class="btn" data-add title="A new view starting from the charts you have now">+ New view</button>
        <button class="btn primary owner-only" data-save title="Save your views, watchlists, drawings and alerts, and sync them to your cloud folder">Save</button>
      </div>
      <p class="hint-text pad">A view is a set of charts with their layout, timeframes and indicators. Changes to the open view stay with it.<span class="guest-only"> Your changes save by themselves.</span></p>`;
    el.replaceChildren(box, deletedBox(this, ["view", "drawings"]));
    box.onclick = async (e) => {
      const t = e.target.closest("button");
      if (!t) return;
      const d = t.dataset;
      if (d.view) {
        await this.switchView(d.view);
        this.panels?.pickDone();
      } else if (d.pin) this.pinTab(d.pin, !this.state.views[d.pin]?.pinned);
      else if (d.copy) this.copyView(d.copy);
      else if (d.rename) this.renameView(d.rename);
      else if (d.close) this.deleteView(d.close);
      else if ("add" in d) this.addView();
      else if ("save" in d) this.saveAndSync(t);
    };
  }
  // Switching tabs changes nothing shared, so it isn't saved (another device would reload to it):
  // only a change waiting to be saved goes out first.
  async switchView(name) {
    if (name === this.state.activeView || !this.state.views[name]) return;
    if (this.saveTimer) await this.saveNow().catch(() => {});
    this.captureView();
    const v = this.state.views[name];
    this.state.activeView = name;
    localView.set(name);
    while (this.panes.length) this.panes.pop().destroy();
    this.state.panes = structuredClone(v.panes || []);
    this.state.active = v.active || 0;
    this.state.gridSizes = v.sizes || null;
    this.setLayout(v.layout || "1", false);
    this.renderViews();
  }
  addView() {
    const name = (prompt("Name this view (for example: NQ scalping)") || "").trim().slice(0, 40);
    if (!name || name === "__proto__") return;
    if (this.state.views[name]) return this.toast(`You already have a view called ${name}.`, "err");
    this.captureView();
    const copy = structuredClone(this.state.views[this.state.activeView]);
    delete copy.pinned;
    delete copy.auto; // you named it
    this.state.views[name] = copy;
    this.state.activeView = name;
    localView.set(name);
    this.persist();
    this.renderViews();
    this.toast(`New view "${name}": change its charts, and they stay with this tab.`);
  }
  // A copy of a view (its charts, layout, timeframes and indicators) under a new name, opened.
  copyView(name) {
    let next = `${name} copy`;
    for (let k = 2; this.state.views[next]; k++) next = `${name} copy ${k}`;
    next = (prompt(`Name the copy of ${name}`, next) || "").trim().slice(0, 40);
    if (!next) return;
    if (this.state.views[next]) return this.toast(`You already have a view called ${next}.`, "err");
    if (name === this.state.activeView) this.captureView();
    const copy = structuredClone(this.state.views[name]);
    delete copy.pinned;
    delete copy.auto; // you named it
    for (const p of copy.panes || []) for (const x of p.indicators || []) x.uid = newUid();
    this.state.views[next] = copy;
    this.persist();
    this.switchView(next);
    this.panels?.pickDone();
    this.toast(`Copied ${name} to "${next}", now open.`);
  }
  renameView(name) {
    if (!this.state.views[name]) return;
    const next = (prompt("Rename this tab", this.tabLabel(name)) || "").trim().slice(0, 40);
    if (!next || next === name || next === "__proto__") return;
    if (this.state.views[next]) return this.toast(`You already have a tab called ${next}.`, "err");
    if (this.state.activeView === name) this.captureView();
    this.state.views = Object.fromEntries(Object.entries(this.state.views).map(([k, v]) => [k === name ? next : k, v]));
    delete this.state.views[next].auto; // named by you from now on
    if (this.state.activeView === name) {
      this.state.activeView = next;
      localView.set(next);
    }
    this.persist();
    this.renderViews();
  }
  // The Views panel's ×: the same as closing the tab (with Undo).
  deleteView(name) {
    this.closeTab(name);
  }
  async saveAndSync(btn) {
    try {
      await this.saveNow();
      const r = await api.post("/api/sync/save");
      if (btn) {
        btn.textContent = "Saved ✓";
        setTimeout(() => (btn.textContent = "Save"), 2000);
      }
      this.toast(
        r.folder
          ? `Saved, and synced to ${r.folder}. Open Quant Terminal on another computer with the same folder and it picks up from here.`
          : "Saved on this computer. To sync to your other computers, set a sync folder (OneDrive, Dropbox or Google Drive) in Settings.",
        "",
        6000,
      );
    } catch (e) {
      this.toast(`Couldn't save: ${e.message}`, "err");
    }
  }

  getDrawings(symbol) {
    return structuredClone(this.state.drawings[symbol] || []);
  }
  saveDrawings(symbol, items) {
    // what was there before, for Undo (the phone's bar): the last 30 changes since the page opened
    (this.undo ||= []).push({ symbol, items: this.getDrawings(symbol) });
    if (this.undo.length > 30) this.undo.shift();
    this.state.drawings[symbol] = items.map(
      ({ id, type, points, text, color, rr }) => ({
        id,
        type,
        points,
        text,
        color,
        rr,
      }),
    );
    for (const p of this.panes)
      if (p.cfg.symbol === symbol && p.drawings.items !== items)
        p.drawings.setItems(this.getDrawings(symbol));
    this.persist();
    this.phone?.sync();
  }

  undoCount() {
    return this.undo?.length || 0;
  }
  undoDrawing() {
    const last = this.undo?.pop();
    if (!last) return;
    this.state.drawings[last.symbol] = last.items;
    for (const p of this.panes) if (p.cfg.symbol === last.symbol) p.drawings.setItems(this.getDrawings(last.symbol));
    this.persist();
    this.phone?.sync();
  }

  // ---------- custom indicators ----------
  async loadCustomIndicators() {
    try {
      const list = await api.get("/api/custom");
      for (const c of list) if (c.from) this.customFrom[c.file] = c.from;
      for (const c of list) await this.importCustom(c.file, c.mtime);
    } catch {
      /* none */
    }
  }
  async importCustom(file, v = Date.now()) {
    try {
      const mod = await import(`/custom/${encodeURIComponent(file)}?v=${v}`);
      const from = this.customFrom[file]; // added from a friend (shared.js): whose it is, in its name and group
      return registerIndicator({
        ...mod.default,
        ...(from ? { name: `${mod.default?.name} · ${from}`, group: `From ${from}` } : {}),
        id: `custom:${file.replace(/\.js$/, "")}`,
      });
    } catch (e) {
      this.toast(
        `Custom indicator ${file} failed to load: ${e.message}`,
        "err",
      );
      return null;
    }
  }

  // One removed from this computer: off the lists, and the charts drawn without it
  forgetCustom(file) {
    const id = `custom:${file.replace(/\.js$/, "")}`;
    const i = INDICATORS.findIndex((d) => d.id === id);
    if (i >= 0) INDICATORS.splice(i, 1);
    delete BY_ID[id];
    for (const p of this.panes) p.render(false);
  }

  // ---------- layout ----------
  setLayout(layout, save = true) {
    const L = layoutOf(layout);
    const count = L.count;
    this.state.layout = L.id;
    const grid = $("#grid");
    grid.dataset.count = count;
    const cfgs = this.panes.length
      ? this.panes.map((p) => p.cfg)
      : this.state.panes;
    while (this.panes.length > count) this.panes.pop().destroy();
    const tfs = ["1D", "4h", "1h", "15m", "1W", "5m", "30m", "2h"];
    // Charts opened together (a view, or the page) are drawn together, once they all have their data
    const together = allTogether(count - this.panes.length);
    for (let i = 0; i < count; i++) {
      if (this.panes[i]) continue;
      const el = document.createElement("div");
      el.className = "pane";
      grid.appendChild(el);
      // a new chart starts blank (no indicators) on the same symbol, another timeframe; a saved
      // chart comes back with its own indicators
      const base = cfgs[i] || {
        ...structuredClone(cfgs[0] || {}),
        tf: tfs[i % tfs.length],
        indicators: [],
        legendCollapsed: undefined,
      };
      const pane = new ChartPane(this, el, base);
      this.panes.push(pane);
      this.addGrip(pane);
      pane.load({ together });
    }
    [...grid.children].forEach((el) => {
      if (!this.panes.some((p) => p.el === el)) el.remove();
    });
    this.placePanes();
    this.setActive(
      this.panes[Math.min(this.state.active ?? 0, count - 1)] || this.panes[0],
    );
    this.paintLayoutBtn();
    if (save) this.persist();
  }

  // The charts into the layout's grid, in their order (the first one is top left).
  placePanes() {
    const grid = $("#grid");
    const layout = layoutOf(this.state.layout);
    const css = gridCss(layout, this.gridSizes());
    grid.style.gridTemplateColumns = css.columns;
    grid.style.gridTemplateRows = css.rows;
    grid.style.gridTemplateAreas = css.areas;
    grid.append(...this.panes.map((p) => p.el)); // moving a chart keeps it as it is
    this.panes.forEach((p, i) => (p.el.style.gridArea = String.fromCharCode(97 + i)));
    this.addDividers(layout);
  }

  // How the dividers between this view's charts were dragged, if they were (for this layout).
  gridSizes() {
    const g = this.state.gridSizes;
    return g && g.layout === layoutOf(this.state.layout).id ? g : null;
  }

  // Dividers between the charts: each chart has one on its right edge and one on its bottom edge
  // where another chart sits next to it. Drag one to make the charts on either side wider or
  // taller (mouse or finger); double-click it to make them all the same size again. Saved with
  // the view.
  addDividers(layout) {
    const cols = layout.rows[0].split(" ").length,
      rows = layout.rows.length;
    const cells = cellsOf(layout);
    this.panes.forEach((p, i) => {
      p.el.querySelectorAll(":scope > .pane-split").forEach((x) => x.remove());
      const [r, c, rs, cs] = cells[i] || [0, 0, 1, 1];
      if (c + cs < cols) p.el.append(this.divider("x", c + cs));
      if (r + rs < rows) p.el.append(this.divider("y", r + rs));
    });
  }
  divider(axis, k) {
    const el = document.createElement("div");
    el.className = `pane-split ${axis}`;
    el.title = "Drag to resize the charts, double-click to make them the same size";
    el.addEventListener("pointerdown", (e) => {
      if (e.button > 0) return;
      e.preventDefault();
      e.stopPropagation();
      el.setPointerCapture(e.pointerId);
      const grid = $("#grid");
      const px = (a) => getComputedStyle(grid)[a === "x" ? "gridTemplateColumns" : "gridTemplateRows"].split(" ").map(parseFloat);
      const start = axis === "x" ? e.clientX : e.clientY,
        tracks = px(axis);
      document.body.classList.add(`resizing-${axis}`);
      el.classList.add("on");
      let next = null;
      const move = (ev) => {
        next = dragTracks(tracks, k, (axis === "x" ? ev.clientX : ev.clientY) - start);
        grid.style[axis === "x" ? "gridTemplateColumns" : "gridTemplateRows"] = next.map((v) => `minmax(0, ${v}fr)`).join(" ");
      };
      const up = () => {
        el.removeEventListener("pointermove", move);
        el.removeEventListener("pointerup", up);
        el.removeEventListener("pointercancel", up);
        document.body.classList.remove(`resizing-${axis}`);
        el.classList.remove("on");
        if (!next) return;
        const other = axis === "x" ? "y" : "x";
        const rest = normTracks(px(other)); // the other way as it is now
        const old = this.gridSizes();
        this.state.gridSizes = {
          layout: layoutOf(this.state.layout).id,
          cols: axis === "x" ? next : old?.cols || rest,
          rows: axis === "y" ? next : old?.rows || rest,
        };
        this.persist();
      };
      el.addEventListener("pointermove", move);
      el.addEventListener("pointerup", up);
      el.addEventListener("pointercancel", up);
    });
    el.addEventListener("dblclick", (e) => {
      e.stopPropagation();
      this.state.gridSizes = null;
      this.placePanes();
      this.persist();
    });
    return el;
  }

  // A handle at the top of each chart: drag it onto another chart and the two swap places, so a
  // 3-chart layout can be rearranged without changing the layout. Mouse and touch.
  addGrip(pane) {
    const grip = document.createElement("div");
    grip.className = "pane-grip";
    grip.title = "Drag onto another chart to swap their places";
    grip.innerHTML = "<span></span><span></span><span></span><span></span><span></span><span></span>";
    pane.el.appendChild(grip);
    grip.addEventListener("pointerdown", (e) => {
      if (this.panes.length < 2 || e.button > 0) return;
      e.preventDefault();
      e.stopPropagation();
      grip.setPointerCapture(e.pointerId);
      pane.el.classList.add("dragging");
      document.body.classList.add("pane-dragging");
      let target = null;
      const move = (ev) => {
        const under = document.elementFromPoint(ev.clientX, ev.clientY)?.closest(".pane");
        const t = this.panes.find((p) => p.el === under && p !== pane) || null;
        if (t === target) return;
        target?.el.classList.remove("drop-target");
        target = t;
        target?.el.classList.add("drop-target");
      };
      const end = (ev) => {
        grip.removeEventListener("pointermove", move);
        grip.removeEventListener("pointerup", end);
        grip.removeEventListener("pointercancel", end);
        pane.el.classList.remove("dragging");
        document.body.classList.remove("pane-dragging");
        target?.el.classList.remove("drop-target");
        if (target && ev.type === "pointerup") this.swapPanes(pane, target);
      };
      grip.addEventListener("pointermove", move);
      grip.addEventListener("pointerup", end);
      grip.addEventListener("pointercancel", end);
    });
  }

  swapPanes(a, b) {
    const i = this.panes.indexOf(a),
      j = this.panes.indexOf(b);
    if (i < 0 || j < 0 || i === j) return;
    [this.panes[i], this.panes[j]] = [this.panes[j], this.panes[i]];
    this.placePanes();
    this.persist();
  }

  setActive(pane) {
    if (!pane || this.active === pane) return;
    this.active?.el.classList.remove("active");
    this.active = pane;
    pane.el.classList.add("active");
    this.syncToolbar();
    this.panels?.onActiveChange?.();
    if (pane.waiting) this.queueRefresh(pane); // a phone's chart that was behind the others
  }

  // A load meter: how much of each second the page was busy (Chrome counts it; elsewhere, a timer
  // that runs late says the same). When this device falls behind (8 live charts on a phone), live
  // candles are drawn less often (liveGap, up to every 4 s) until it catches up.
  startLoadMeter() {
    let due = performance.now() + 1000,
      blocked = 0,
      counted = false;
    try {
      new PerformanceObserver((l) => l.getEntries().forEach((e) => (blocked += e.duration))).observe({ type: "longtask" });
      counted = true;
    } catch {
      /* not this browser */
    }
    this.liveGap = 0;
    setInterval(() => {
      const late = performance.now() - due;
      due = performance.now() + 1000;
      const busy = counted ? blocked / 1000 : late > 150 ? 1 : late < 40 ? 0 : 0.3;
      blocked = 0;
      if (document.hidden) return;
      if (busy > 0.5) this.liveGap = Math.min(4000, Math.max(500, this.liveGap * 2));
      else if (busy < 0.2 && this.liveGap) this.liveGap = this.liveGap > 500 ? this.liveGap / 2 : 0;
    }, 1000);
  }

  // Charts redo their indicators one at a time, a frame apart, so 8 live charts never freeze the
  // screen together. A tab you can't see waits, and catches up when you look at it again. One
  // chart that fails to redraw never stops the others (it used to stop them all, so indicators
  // stayed half drawn until one was hidden and shown again).
  queueRefresh(pane) {
    // a phone shows one chart at a time: the view's others keep their candles, and redo their
    // indicators when you switch to them
    pane.waiting = !!this.phone?.on && pane !== this.active;
    if (pane.waiting) return;
    (this.refreshQ ||= new Set()).add(pane);
    if (!this.refreshWake) {
      this.refreshWake = true;
      document.addEventListener("visibilitychange", () => {
        const first = !document.hidden && this.refreshQ.values().next().value;
        if (first) {
          this.refreshQ.delete(first);
          this.queueRefresh(first);
        }
      });
    }
    if (this.refreshTimer || document.hidden) return;
    const step = () => {
      const next = this.refreshQ.values().next().value;
      if (!next || document.hidden) return (this.refreshTimer = null);
      this.refreshQ.delete(next);
      try {
        if (!next.dead) next.refreshNow();
      } catch (e) {
        console.warn("Chart refresh failed:", e);
      }
      this.refreshTimer = setTimeout(step, 16);
    };
    this.refreshTimer = setTimeout(step, 0);
  }

  // Charts look after their own candles and indicators: when this page is looked at again (the
  // tab, the phone's screen, the laptop's lid) or the network comes back, each catches up at once
  // (fetching any candles it missed), and every half a minute in view each checks that nothing is
  // missing: an indicator not drawn, extra bars that failed to load. The ⟳ next to a chart's
  // symbol reloads it by hand.
  startChartChecks() {
    const wake = () => {
      if (document.hidden) return;
      for (const p of this.panes || []) {
        try {
          p.catchUp?.();
          p.selfCheck?.();
        } catch (e) {
          console.warn("Chart check failed:", e);
        }
      }
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    window.addEventListener("pageshow", wake);
    setInterval(() => {
      if (document.hidden) return;
      for (const p of this.panes || []) {
        try {
          p.selfCheck?.();
        } catch (e) {
          console.warn("Chart check failed:", e);
        }
      }
    }, 30000);
  }

  onPaneLoaded(pane) {
    $("#replayBtn").classList.toggle("on", this.replayOn()); // a chart that loads again ends its replay
    if (pane === this.active) {
      this.syncToolbar();
      this.panels?.onActiveChange?.();
    }
  }

  // ---------- toolbar ----------
  buildToolbar() {
    // One timeframe button: a click opens every timeframe; on a phone, a swipe up or down on it
    // steps through the common ones
    $("#tfBtn").onclick = (e) => {
      e.stopPropagation();
      if (this.swiped) return;
      this.toggleTfMenu();
    };
    this.bindTfSwipe($("#tfBtn"));
    $("#chartType").innerHTML = CHART_TYPES.map(
      ([v, l]) => `<option value="${v}">${l}</option>`,
    ).join("");
    $("#chartType").onchange = (e) => {
      this.active.cfg.type = e.target.value;
      this.active.render(true);
      this.persist();
    };
    $("#candleBtn").onclick = (e) => {
      e.stopPropagation();
      this.toggleCandleColors();
    };
    this.paintCandleBtn();
    $("#symbolBtn").onclick = () => this.openSymbolSearch();
    $("#indicatorsBtn").onclick = () => this.openIndicatorPicker();
    $("#compareBtn").onclick = () =>
      this.openSymbolSearch(
        "",
        (sym) => {
          this.active.cfg.compare.push(sym);
          this.persist();
          this.active.load({ keepView: true });
        },
        "Compare with…",
      );
    $("#layoutBtn").onclick = (e) => {
      e.stopPropagation();
      this.toggleLayoutMenu();
    };
    $("#replayBtn").onclick = () => {
      // on/off: a second click turns replay off everywhere, whether it's still waiting for a bar
      // or already replaying on one chart or all of them
      if (this.replayOn()) return this.stopAllReplay();
      this.setTool("replay-pick");
      if (!this.phone?.on) this.toast("Click the bar you want replay to start from.");
    };
    $("#alertBtn").onclick = () => this.panels.openAlertDialog();
    $("#logBtn").onclick = () => {
      this.active.cfg.log = !this.active.cfg.log;
      this.active.render(false);
      this.syncToolbar();
      this.persist();
    };
    $("#snapBtn").onclick = () =>
      this.active
        .screenshot()
        .toBlob((b) =>
          download(
            `${ticker(this.active.cfg.symbol)}-${this.active.cfg.tf}.png`,
            b,
          ),
        );
    $("#csvBtn").onclick = () => this.exportCsv();
    $("#themeBtn").onclick = () => {
      this.settings.theme = this.settings.theme === "dark" ? "light" : "dark";
      document.documentElement.dataset.theme = this.settings.theme;
      stripColour();
      this.panes.forEach((p) => p.applyTheme());
      this.panels.onTheme?.();
      this.persist();
    };
    $("#settingsBtn").onclick = () => this.openSettings();
  }

  syncToolbar() {
    const p = this.active;
    if (!p) return;
    $("#symbolLabel").textContent = ticker(p.cfg.symbol);
    $("#symbolBtn").title =
      `${p.cfg.symbol} — change symbol (or just start typing)`;
    $("#tfLabel").textContent = p.cfg.tf;
    $("#chartType").value = p.cfg.type;
    $("#logBtn").classList.toggle("on", !!p.cfg.log);
    $("#replayBtn").classList.toggle("on", this.replayOn());
    this.renderTopTabs(false); // a tab made with + is named by its chart
    this.phone?.sync();
  }

  setTf(tf) {
    // Interval sync on: every chart in the layout takes the timeframe
    for (const p of this.settings.syncInterval ? this.panes : [this.active]) {
      if (p.cfg.tf === tf && p !== this.active) continue;
      p.cfg.tf = tf;
      p.load();
    }
    this.syncToolbar();
    this.persist();
  }

  setSymbol(sym, pane = this.active) {
    const targets = this.settings.syncSymbol ? this.panes : [pane];
    for (const p of targets) {
      p.cfg.symbol = sym;
      p.cfg.compare = p.cfg.compare.filter((s) => s !== sym);
      p.load();
    }
    this.syncToolbar();
    this.persist();
  }

  // Drawing tools, from the pencil on the right: pick one and the panel goes back the way it was,
  // so you draw on the whole chart. While a tool is on, the pencil shows it.
  renderDrawPanel(el) {
    const ico = (d) => `<svg viewBox="0 0 24 24">${d}</svg>`;
    const box = document.createElement("div");
    box.className = "dp";
    box.innerHTML = `<div class="dp-list">${TOOLS.map((t) => `<button data-tool="${t.id}" class="${t.id === this.tool ? "active" : ""}">${ico(t.icon)}<span>${t.label}</span></button>`).join("")}</div>
      <h4 class="dp-h">The drawing you clicked</h4>
      <div class="dp-list">
        <button data-act="alert">${ico('<path d="M6 16V11a6 6 0 1 1 12 0v5l2 2H4zM10 20h4"/>')}<span>Alert when price crosses it</span></button>
        <button data-act="delete">${ico('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>')}<span>Delete it<span class="key-tip"> (Delete key)</span></span></button>
        <button data-act="clear">${ico('<path d="M5 5l14 14M19 5L5 19"/>')}<span>Remove every drawing on ${esc(ticker(this.active?.cfg.symbol || ""))}</span></button>
      </div>
      <label class="dp-keep"><input type="checkbox" data-keep ${this.settings.stayInDrawMode ? "checked" : ""}> Keep the tool after each drawing</label>
      <p class="hint-text pad">Esc goes back to the cursor. Hold Shift for 45° lines, Ctrl to snap to a candle's open, high, low or close.</p>`;
    el.replaceChildren(box, deletedBox(this, ["drawings"]));
    box.onclick = (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.tool) this.setTool(b.dataset.tool);
      if (b.dataset.act === "alert") this.alertOnSelectedDrawing();
      if (b.dataset.act === "delete" && !this.active.deleteSelectedDrawing()) this.toast("Click a drawing on the chart first, then this.");
      if (b.dataset.act === "clear" && confirm(`Remove every drawing on ${ticker(this.active.cfg.symbol)}?`)) this.active.clearDrawings();
      this.panels?.pickDone();
    };
    box.querySelector("[data-keep]").onchange = (e) => {
      this.settings.stayInDrawMode = e.target.checked;
      this.persist();
    };
  }

  setTool(tool) {
    this.tool = tool;
    document.querySelectorAll(".dp [data-tool]").forEach((b) => b.classList.toggle("active", b.dataset.tool === tool));
    const pen = $('#rightbar [data-side="draw"]');
    if (pen) {
      this.penIcon ??= pen.innerHTML;
      const t = tool !== "cursor" && TOOL_BY_ID[tool];
      pen.classList.toggle("tool-on", !!t);
      pen.innerHTML = t ? `<svg viewBox="0 0 24 24">${t.icon}</svg>` : this.penIcon;
      pen.title = t ? `Drawing: ${t.label}. Esc goes back to the cursor` : "Drawing tools";
    }
    for (const p of this.panes) p.setInteractive(tool === "cursor");
    document.body.style.cursor = tool === "cursor" ? "" : "crosshair";
    // a tool that waits for a click on the chart (Replay's start bar, a drawing): the indicator list
    // and the tags over the candles let it through, or a click on them would do nothing
    document.body.classList.toggle("picking", tool !== "cursor");
    $("#replayBtn")?.classList.toggle("on", this.replayOn());
    this.phone?.onTool(tool);
  }

  // ---------- modals ----------
  modal(title, bodyHtml, { foot = "", wide = false } = {}) {
    const card = $("#modalCard");
    this.modalGone?.(); // what the box that's open now has running (a replay)
    this.modalGone = null;
    card.style.width = wide ? "min(780px, 96vw)" : "";
    card.innerHTML = `<div class="modal-head"><span>${esc(title)}</span><button data-close title="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div><div class="modal-body">${bodyHtml}</div>${foot ? `<div class="modal-foot">${foot}</div>` : ""}`;
    $("#modal").classList.remove("hidden");
    card.querySelector("[data-close]").onclick = () => this.closeModal();
    $("#modal").onmousedown = (e) => {
      if (e.target.id === "modal") this.closeModal();
    };
    this.phone?.backGuard();
    return card;
  }
  closeModal() {
    this.modalGone?.();
    this.modalGone = null;
    $("#modal").classList.add("hidden");
    $("#modalCard").innerHTML = "";
    this.phone?.backGuard();
  }

  openSymbolSearch(initial = "", onPick = null, title = "Symbol search") {
    const card = this.modal(
      title,
      `<input class="search-in" id="symQ" placeholder="BTC, AAPL, EURUSD, ^FTSE, VOD.L…" autocomplete="off" value="${esc(initial)}"><div class="list" id="symList"></div><div class="hint-text" style="margin-top:8px">Crypto: Binance (falls back to Coinbase and Kraken). US stocks and ETFs: Nasdaq. Forex: Kraken. Global indices, futures and non-US stocks use Yahoo symbols (YAHOO:^FTSE, YAHOO:GC=F) when Yahoo is reachable.</div>`,
    );
    const q = card.querySelector("#symQ"),
      list = card.querySelector("#symList");
    let sel = 0,
      results = [],
      found = "", // the text these results are for
      timer;
    const pick = (sym) => {
      this.closeModal();
      if (onPick) onPick(sym);
      else this.setSymbol(sym);
    };
    const draw = () => {
      list.innerHTML =
        results
          .map(
            (r, i) =>
              `<div class="item ${i === sel ? "sel" : ""}" data-i="${i}"><span><b>${esc(ticker(r.symbol))}</b> <span class="muted">${esc(r.name || "")}</span></span><span class="meta">${esc(r.type || "")} · ${esc(r.exchange || "")}</span></div>`,
          )
          .join("") ||
        (q.value.trim()
          ? `<div class="item" data-raw="1"><span>Open <b>${esc(q.value.trim().toUpperCase())}</b></span><span class="meta">press Enter</span></div>`
          : "");
    };
    const run = async () => {
      const v = q.value.trim();
      if (!v) {
        results = [];
        draw();
        return;
      }
      try {
        results = await api.search(v);
      } catch {
        results = [];
      }
      if (q.value.trim() === v) {
        sel = 0;
        found = v;
        draw();
      }
    };
    q.oninput = () => {
      clearTimeout(timer);
      timer = setTimeout(run, 180);
    };
    q.onkeydown = (e) => {
      if (e.key === "ArrowDown") {
        sel = Math.min(sel + 1, results.length - 1);
        draw();
        e.preventDefault();
      }
      if (e.key === "ArrowUp") {
        sel = Math.max(sel - 1, 0);
        draw();
        e.preventDefault();
      }
      if (e.key === "Enter") enter();
    };
    // Typed and entered before the list caught up: what's listed is for fewer letters ("AA" on the
    // way to "AAPL"), so look up all of it first.
    const enter = async () => {
      const v = q.value.trim();
      if (!v) return;
      if (found !== v) {
        clearTimeout(timer);
        await run();
        if (!q.isConnected || q.value.trim() !== v) return;
      }
      pick(results[sel]?.symbol || v);
    };
    list.onclick = (e) => {
      const it = e.target.closest(".item");
      if (!it) return;
      pick(
        it.dataset.raw ? q.value.trim() : results[Number(it.dataset.i)].symbol,
      );
    };
    q.focus();
    q.setSelectionRange(q.value.length, q.value.length);
    if (initial) run();
  }

  openIndicatorPicker() {
    const card = this.modal(
      "Indicators",
      `<input class="search-in" id="indQ" placeholder="Search ${INDICATORS.length} indicators…" autocomplete="off"><div class="list" id="indList"></div>`,
      {
        foot: `<span class="hint-text" style="margin-right:auto">No limit per chart. Write your own in the Indicator editor tab.</span>${this.panes.length > 1 ? '<button class="btn" data-every title="Add this chart\'s indicators, with their settings, to every other chart in this view">Copy to every chart</button>' : ""}<button class="btn" data-new>New custom indicator</button>`,
      },
    );
    const q = card.querySelector("#indQ"),
      list = card.querySelector("#indList");
    const draw = () => {
      const term = q.value.trim().toLowerCase();
      const groups = {};
      for (const d of INDICATORS) {
        if (
          term &&
          !`${d.name} ${d.id} ${d.group}`.toLowerCase().includes(term)
        )
          continue;
        (groups[d.group || "Other"] ||= []).push(d);
      }
      list.innerHTML = Object.entries(groups)
        .map(
          ([g, ds]) =>
            `<div class="group">${esc(g)}</div>${ds.map((d) => `<div class="item" data-id="${esc(d.id)}"><span>${esc(d.name)}</span><span class="meta">${d.overlay ? "on price" : "own pane"}</span></div>`).join("")}`,
        )
        .join("");
    };
    q.oninput = draw;
    list.onclick = (e) => {
      const it = e.target.closest("[data-id]");
      if (!it) return;
      const uid = this.active.addIndicator(it.dataset.id);
      const anchor = (BY_ID[it.dataset.id].inputs || []).find((i) => i.type === "time");
      if (anchor) {
        this.closeModal();
        this.pickAnchor(this.active, uid, anchor.key);
      } else this.toast(`Added ${BY_ID[it.dataset.id].name}`);
    };
    card.querySelector("[data-new]").onclick = () => {
      this.closeModal();
      this.panels.showBottom("editor");
    };
    card.querySelector("[data-every]")?.addEventListener("click", () => {
      const others = this.panes.filter((p) => p !== this.active);
      const n = sameIndicators(others.map((p) => p.cfg), this.active.cfg);
      for (const p of others) p.render(false);
      this.persist();
      this.closeModal();
      this.toast(n ? `Every chart in this view now has this chart's ${this.active.cfg.indicators.length} indicators.` : "Every chart already has them.");
    });
    draw();
    q.focus();
  }

  /** Wait for a click on the chart and anchor indicator `uid` there (Anchored VWAP). Escape keeps the current anchor. */
  pickAnchor(pane, uid, key) {
    this.pendingAnchor = { pane, uid, key };
    this.setTool("anchor-pick");
    if (!this.phone?.on) this.toast("Click the bar to anchor it to.");
  }

  openIndicatorSettings(pane, ind) {
    const def = BY_ID[ind.id];
    // inputs can be grouped under headings, like Pine's `group =`
    const fields = (def.inputs || [])
      .map((i, k, all) => {
        const head = i.group && i.group !== all[k - 1]?.group ? `<h4 class="form-sep">${esc(i.group)}</h4>` : "";
        return head + this.inputField(pane, ind, i);
      })
      .join("");
    // hidden outputs are alert signals, not drawn, so they get no colour
    const colors = def.outputs
      .filter((o) => !o.hidden)
      .map(
        (o) =>
          `<label class="field">${esc(o.label)}<input data-c="${o.key}" type="color" value="${(ind.colors?.[o.key] || o.color).slice(0, 7)}"></label>`,
      )
      .join("");
    this.indicatorSettingsCard(pane, ind, def, fields, colors);
  }

  inputField(pane, ind, i) {
    const v = ind.params?.[i.key] ?? i.default;
    if (i.type === "source") {
      // Indicators on indicators: any output of another indicator on this chart can be the source.
      const others = pane.cfg.indicators
        .filter((x) => x.uid !== ind.uid && !String(x.params?.source || "").includes(ind.uid) && BY_ID[x.id]?.outputs.length)
        .flatMap((x) => BY_ID[x.id].outputs.map((o) => [`ind:${x.uid}:${o.key}`, `${(/\(([^)]+)\)$/.exec(BY_ID[x.id].name)?.[1].split(" / ")[0] || BY_ID[x.id].name)} ${pane.indicatorParamsLabel(x)}: ${o.label}`]));
      const price = ["close", "open", "high", "low", "hl2", "hlc3", "ohlc4", "hlcc4"].map((s) => `<option ${s === v ? "selected" : ""}>${s}</option>`).join("");
      const inds = others.map(([val, label]) => `<option value="${esc(val)}" ${val === v ? "selected" : ""}>${esc(label)}</option>`).join("");
      return `<label class="field">${esc(i.label)}<select data-k="${i.key}"><optgroup label="Price">${price}</optgroup>${inds ? `<optgroup label="Another indicator">${inds}</optgroup>` : ""}</select></label>`;
    }
    if (i.type === "select")
      return `<label class="field">${esc(i.label)}<select data-k="${i.key}">${i.options.map((s) => `<option ${s === v ? "selected" : ""}>${s}</option>`).join("")}</select></label>`;
    if (i.type === "time") {
      const local = v ? new Date((v - new Date(v * 1000).getTimezoneOffset() * 60) * 1000).toISOString().slice(0, 16) : "";
      return `<label class="field">${esc(i.label)}<input data-k="${i.key}" data-type="time" type="datetime-local" value="${local}"><button class="btn small" type="button" data-pick="${i.key}">Pick on chart</button></label>`;
    }
    return `<label class="field">${esc(i.label)}<input data-k="${i.key}" data-type="${i.type}" type="number" step="${i.type === "int" ? 1 : "any"}" value="${v}"></label>`;
  }

  indicatorSettingsCard(pane, ind, def, fields, colors) {
    const card = this.modal(
      def.name,
      `<div class="form-grid">${fields || '<span class="hint-text">No inputs.</span>'}<label class="field">Timeframe<select data-tf>${["", "5m", "15m", "1h", "90m", "4h", "1D", "1W", "1M"].map((t) => `<option value="${t}" ${(ind.tf || "") === t ? "selected" : ""}>${t || `Same as chart (${pane.cfg.tf})`}</option>`).join("")}</select></label></div><p class="hint-text">A higher timeframe shows its value once each of its bars has closed, so history never peeks ahead.</p>${colors ? `<h4>Colours</h4><div class="form-grid">${colors}</div>` : ""}`,
      {
        foot: '<button class="btn" data-reset>Defaults</button><button class="btn primary" data-ok>Apply</button>',
      },
    );
    card.querySelector("[data-ok]").onclick = () => {
      ind.params = {};
      card.querySelectorAll("[data-k]").forEach((el) => {
        ind.params[el.dataset.k] =
          el.dataset.type === "time"
            ? el.value
              ? Math.floor(new Date(el.value).getTime() / 1000)
              : 0
            : el.dataset.type
              ? Number(el.value)
              : el.value;
      });
      ind.colors = {};
      card.querySelectorAll("[data-c]").forEach((el) => {
        ind.colors[el.dataset.c] = el.value;
      });
      ind.tf = card.querySelector("[data-tf]").value || undefined;
      this.closeModal();
      pane.render(false);
      this.persist();
    };
    card.querySelectorAll("[data-pick]").forEach((b) => {
      b.onclick = () => {
        this.closeModal();
        this.pickAnchor(pane, ind.uid, b.dataset.pick);
      };
    });
    card.querySelector("[data-reset]").onclick = () => {
      ind.params = {};
      ind.colors = {};
      this.closeModal();
      pane.render(false);
      this.persist();
    };
  }

  async openSettings() {
    const owner = !!this.me?.owner;
    const [sync, notify] = await Promise.all([
      owner ? api.get("/api/sync").catch(() => ({})) : {},
      api.get("/api/notify").catch(() => ({})),
    ]);
    const me = this.me || {};
    const account = me.signInNeeded
      ? `<h4>You</h4><p class="hint-text">Signed in as <b>${esc(me.name || "you")}</b> on this device. <button class="btn small" id="sMyPw" type="button">Change my password</button> <button class="btn small" id="sSignOut" type="button">Sign out</button></p>
        <p class="hint-text">${me.hasRecovery ? "Your recovery code lets you set a new password yourself on the sign-in page if you forget it." : '<b class="err-text">You have no recovery code yet.</b> Make one, so a forgotten password is never a problem.'} <button class="btn small" id="sRecovery" type="button">${me.hasRecovery ? "New recovery code" : "Make my recovery code"}</button></p>`
      : "";
    const peopleBit = owner
      ? `<h4>People</h4><p class="hint-text">Let someone else use this Quant Terminal from their phone or computer, with their own views, drawings, watchlists and alerts. They see futures about 10 minutes delayed and no order book: your live data stays yours. ${me.signInNeeded ? "" : "Once you add someone, every device signs in once. "}<button class="btn small" id="sPeople" type="button">People and sign-in…</button></p>`
      : "";
    const updates = owner
      ? `<h4>Updates</h4><p class="hint-text">${this.number ? `<b>You're on version ${this.number}.</b> ` : ""}Get the newest Quant Terminal from GitHub, from here or your phone, while the PC is on. <a class="btn small" href="/update.html">Check for updates…</a></p>
        <h4>Live data</h4><p class="hint-text">Futures are live on every device and link (the public link too) while NinjaTrader is logged in on your PC, or on your laptop once it's linked (below); with neither, they're about 10 minutes delayed.</p>
        <h4>Private links</h4><p class="hint-text">Your devices open your PC's own link (PRI on the bridge button) while it's on, and the public link (PUB) while it's off. Link your laptop and it works the same way: a private link of its own, for when the PC is off, and the PC and the laptop each live from either one's NinjaTrader. <button class="btn small" id="sLaptopLink" type="button">Your laptop as a private link…</button></p>`
      : "";
    const s = this.settings;
    const news = newsSettings(s);
    const look = { ...LOOK_DEFAULTS, ...s.look };
    const L = this.candleLook();
    const card = this.modal(
      "Settings",
      `${account}${updates}<div class="form-grid">
      <label class="field">Bars to load per chart<input id="sBars" type="number" min="200" max="${MAX_BARS}" step="100" value="${s.bars}"></label>
      <label class="field">Time axis<select id="sUtc">${CHART_ZONES.map(([v, label]) => `<option value="${v}" ${(s.tz ?? (s.utc ? "UTC" : "")) === v ? "selected" : ""}>${label}</option>`).join("")}</select></label>
      <label class="field">Volume on the price chart<select id="sVol"><option value="1" ${s.volume ? "selected" : ""}>Show</option><option value="0" ${!s.volume ? "selected" : ""}>Hide</option></select></label>
      <label class="field">Bar close countdown<select id="sCountdown"><option value="1" ${s.countdown !== false ? "selected" : ""}>Show</option><option value="0" ${s.countdown === false ? "selected" : ""}>Hide</option></select></label>
      <label class="field">Clock on the charts (bottom left)<select id="sClock"><option value="1" ${s.clock !== false ? "selected" : ""}>Show</option><option value="0" ${s.clock === false ? "selected" : ""}>Hide</option></select></label>
      <label class="field">After placing a drawing<select id="sStay"><option value="0" ${!s.stayInDrawMode ? "selected" : ""}>Back to cursor</option><option value="1" ${s.stayInDrawMode ? "selected" : ""}>Keep the tool</option></select></label>
      <label class="field">Crosshair across charts<select id="sSync"><option value="0" ${!s.syncCrosshair ? "selected" : ""}>Independent</option><option value="1" ${s.syncCrosshair ? "selected" : ""}>Synced</option></select></label>
    </div><h4>Chart look</h4><div class="form-grid">
      <label class="field">Up candles<input id="lUp" type="color" value="${L.up}"></label>
      <label class="field">Down candles<input id="lDown" type="color" value="${L.down}"></label>
      <label class="field">Up wicks<input id="lWickUp" type="color" value="${L.wickUp}"></label>
      <label class="field">Down wicks<input id="lWickDown" type="color" value="${L.wickDown}"></label>
      <label class="field">Background<select id="lBgOn"><option value="0" ${!look.bg ? "selected" : ""}>Follow the theme</option><option value="1" ${look.bg ? "selected" : ""}>My colour</option></select></label>
      <label class="field">Background colour<input id="lBg" type="color" value="${look.bg || "#131722"}"></label>
      <label class="field">Grid lines<select id="lGrid">${[["both", "Both"], ["vert", "Vertical only"], ["horz", "Horizontal only"], ["none", "None"]].map(([v, t]) => `<option value="${v}" ${look.grid === v ? "selected" : ""}>${t}</option>`).join("")}</select></label>
      <label class="field">Candle borders<select id="lBorders"><option value="0" ${!look.borders ? "selected" : ""}>Hide</option><option value="1" ${look.borders ? "selected" : ""}>Show</option></select></label>
      <label class="field">Wicks<select id="lWicks"><option value="1" ${look.wicks ? "selected" : ""}>Show</option><option value="0" ${!look.wicks ? "selected" : ""}>Hide</option></select></label>
      <label class="field">Last price line<select id="lLine"><option value="1" ${look.priceLine ? "selected" : ""}>Show</option><option value="0" ${!look.priceLine ? "selected" : ""}>Hide</option></select></label>
    </div><h4>News on the charts</h4><div class="form-grid">
      <label class="field">Lines at big US releases<select id="sNews"><option value="1" ${news.lines ? "selected" : ""}>Show</option><option value="0" ${!news.lines ? "selected" : ""}>Hide</option></select></label>
      <label class="field">Which ones<select id="sNewsImpact"><option value="High" ${news.impact === "High" ? "selected" : ""}>High impact (CPI, FOMC, NFP…)</option><option value="Medium" ${news.impact === "Medium" ? "selected" : ""}>Medium and high</option></select></label>
      <label class="field">Warn me before<select id="sNewsWarn">${[[0, "No warning"], [5, "5 minutes"], [10, "10 minutes"], [15, "15 minutes"]].map(([v, t]) => `<option value="${v}" ${news.warn === v ? "selected" : ""}>${t}</option>`).join("")}</select></label>
      ${owner ? `<label class="field">The warning on my phone too<select id="sNewsPhone"><option value="0" ${!news.phone ? "selected" : ""}>No</option><option value="1" ${news.phone ? "selected" : ""}>Yes</option></select></label>` : ""}
    </div>${owner ? `<h4>Live data alarm</h4><div class="form-grid">
      <label class="field" style="grid-column:1/-1">Message my phone if live futures data stops<select id="sFeedAlarm">${[["on", "Any time futures are open"], ["day", "Only 8 AM to 5 PM New York"], ["off", "Never"]].map(([v, t]) => `<option value="${v}" ${(s.feedAlarm || "on") === v ? "selected" : ""}>${t}</option>`).join("")}</select></label>
    </div><h4>Placing orders</h4><p class="hint-text">${this.desk?.on ? `On. The ticket is ${this.phone?.on ? "under Book" : "in the icons on the left"}.` : "Off. Buy and sell from the charts through your own NinjaTrader, on the accounts you pick."} ${this.desk?.here ? '<button class="btn small" id="sOrders" type="button">Set up…</button>' : "It's set at the PC itself, in its own browser."}</p>` : ""}<h4>Alerts to my phone</h4><div class="form-grid">
      <label class="field" style="grid-column:1/-1">Send every alert to (Telegram or Discord link)<input id="sNotify" value="${esc(notify.webhook || "")}" placeholder="https://api.telegram.org/bot<token>/sendMessage?chat_id=<your id>"></label>
    </div><p class="hint-text">Every alert goes here as well as to any link of its own: on your phone even while you're at the PC.${owner ? " With the always-on cloud copy, it keeps coming while the PC is off." : ""} <button class="btn small" id="sNotifyTest" type="button">Send a test</button> <button class="btn small" id="sBeep" type="button">Play the alert sound</button></p>
    ${peopleBit}${owner ? `<h4>Sync</h4><div class="form-grid">
      <label class="field" style="grid-column:1/-1">Sync folder (OneDrive, Dropbox or Google Drive)<input id="sSyncDir" value="${esc(sync.folder || "")}" placeholder="${esc(sync.suggested || "C:\\Users\\you\\OneDrive\\Quant Terminal")}"></label>
    </div><p class="hint-text">Save (above the charts) puts your views, watchlists, drawings, settings and alerts in this folder, and changes follow by themselves a few seconds later. Quant Terminal on another computer with the same folder picks up from there when it opens. ${sync.remote ? `Last saved there from ${esc(sync.remote.computer)}, ${new Date(sync.remote.savedAt).toLocaleString()}.` : "Nothing saved there yet."} Everything also stays in the <code>data</code> folder on this computer.</p>` : ""}
    <h4>About the charts</h4><p class="hint-text">Charts drawn with <a href="https://www.tradingview.com/lightweight-charts/" target="_blank" rel="noopener">TradingView Lightweight Charts™</a>, Copyright (c) 2026 <a href="https://www.tradingview.com/" target="_blank" rel="noopener">TradingView, Inc.</a>, under the Apache 2.0 licence.</p>`,
      { foot: '<button class="btn" data-reset>My default look</button><button class="btn primary" data-ok>Save</button>' },
    );
    card.querySelector("#sSignOut")?.addEventListener("click", () => this.signOut());
    card.querySelector("#sMyPw")?.addEventListener("click", () => this.changeMyPassword());
    card.querySelector("#sRecovery")?.addEventListener("click", () => this.makeRecoveryCode());
    card.querySelector("#sPeople")?.addEventListener("click", () => this.openPeople());
    card.querySelector("#sOrders")?.addEventListener("click", () => openOrderSetup(this));
    card.querySelector("#sLaptopLink")?.addEventListener("click", () => this.openLaptopLink());
    card.querySelector("#sBeep").onclick = () => {
      this.beepedAt = 0;
      this.beep();
    };
    card.querySelector("#sNotifyTest").onclick = () =>
      api
        .post("/api/webhook-test", { url: $("#sNotify").value.trim() })
        .then(() => this.toast("Test sent. Check your phone."))
        .catch((e) => this.toast(e.message, "err"));
    card.querySelector("[data-reset]").onclick = () => {
      s.look = { ...MY_LOOK };
      this.closeModal();
      this.persist();
      this.paintCandleBtn();
      { const together = allTogether(this.panes.length); this.panes.forEach((p) => { p.applyTheme(); p.load({ keepView: true, together }); }); }
    };
    card.querySelector("[data-ok]").onclick = () => {
      s.look = {
        ...s.look,
        up: $("#lUp").value,
        down: $("#lDown").value,
        wickUp: $("#lWickUp").value,
        wickDown: $("#lWickDown").value,
        bg: $("#lBgOn").value === "1" ? $("#lBg").value : "",
        grid: $("#lGrid").value,
        borders: $("#lBorders").value === "1",
        wicks: $("#lWicks").value === "1",
        priceLine: $("#lLine").value === "1",
      };
      Object.assign(s, {
        bars: Math.max(200, Math.min(MAX_BARS, Number($("#sBars").value) || 3000)),
        tz: $("#sUtc").value,
        utc: $("#sUtc").value === "UTC",
        volume: $("#sVol").value === "1",
        stayInDrawMode: $("#sStay").value === "1",
        syncCrosshair: $("#sSync").value === "1",
        countdown: $("#sCountdown").value === "1",
        clock: $("#sClock").value === "1",
        newsLines: $("#sNews").value === "1",
        newsImpact: $("#sNewsImpact").value,
        newsWarn: Number($("#sNewsWarn").value),
        ...(owner ? { newsPhone: $("#sNewsPhone").value === "1", feedAlarm: $("#sFeedAlarm").value } : {}),
      });
      this.extras?.applyNews();
      const hook = $("#sNotify").value.trim();
      if (hook !== (notify.webhook || ""))
        api
          .put("/api/notify", { webhook: hook })
          .then((r) => this.toast(r.webhook ? "Every alert now goes to your phone too." : "Alerts no longer go to a phone link."))
          .catch((e) => this.toast(e.message, "err"));
      const dir = $("#sSyncDir")?.value.trim() ?? (sync.folder || "");
      if (owner && dir !== (sync.folder || ""))
        api
          .put("/api/sync", { folder: dir })
          .then((r) => this.toast(r.folder ? `Sync folder set: ${r.folder}` : "Sync folder cleared."))
          .catch((e) => this.toast(e.message, "err"));
      this.closeModal();
      this.persist();
      this.paintCandleBtn();
      { const together = allTogether(this.panes.length); this.panes.forEach((p) => { p.applyTheme(); p.load({ keepView: true, together }); }); }
    };
  }

  // Your own password: the one you use now, then the new one twice. Your other devices sign in
  // again with the new one; this one stays signed in.
  changeMyPassword() {
    const card = this.modal(
      "Change my password",
      `<div class="form-grid">
        <input type="text" autocomplete="username" value="${esc(this.me?.name || "")}" hidden>
        <label class="field" style="grid-column:1/-1">Your password now<input id="mpNow" type="password" autocomplete="current-password"></label>
        <label class="field">New password (8 or more characters)<input id="mpNew" type="password" autocomplete="new-password"></label>
        <label class="field">The new one again<input id="mpAgain" type="password" autocomplete="new-password"></label>
      </div><p class="hint-text" id="mpMsg">Your other phones and computers will ask for the new one. Forgot the one you use now? Sign out, then use <b>Forgot your password?</b> with your recovery code.${this.me?.owner ? " Or at the PC, open a terminal in the quant-terminal folder and run <code>node scripts/password.js</code>." : ""}</p>`,
      { foot: '<button class="btn" data-close-x>Cancel</button><button class="btn primary" data-ok>Change it</button>' },
    );
    card.querySelector("[data-close-x]").onclick = () => this.closeModal();
    card.querySelector("#mpNow").focus();
    card.querySelector("[data-ok]").onclick = async () => {
      const msg = card.querySelector("#mpMsg"),
        now = card.querySelector("#mpNow").value,
        pw = card.querySelector("#mpNew").value;
      msg.classList.add("err-text");
      if (pw.length < 8) return (msg.textContent = "The new password needs 8 or more characters.");
      if (pw !== card.querySelector("#mpAgain").value) return (msg.textContent = "The two new ones don't match.");
      try {
        await api.post("/api/me/password", { current: now, password: pw });
        this.closeModal();
        this.toast("Your password is changed. Use the new one on your other devices.");
      } catch (e) {
        msg.textContent = e.message || "That didn't work. Try again.";
      }
    };
  }

  // A new recovery code (Settings > You), after your password: shown once, the old one stops working.
  makeRecoveryCode() {
    const card = this.modal(
      this.me?.hasRecovery ? "New recovery code" : "Make my recovery code",
      `<div class="form-grid">
        <input type="text" autocomplete="username" value="${esc(this.me?.name || "")}" hidden>
        <label class="field" style="grid-column:1/-1">Your password<input id="rcPw" type="password" autocomplete="current-password"></label>
      </div><p class="hint-text" id="rcMsg">If you forget your password, the code lets you set a new one yourself on the sign-in page (<b>Forgot your password?</b>).${this.me?.hasRecovery ? " Your old code stops working." : ""}</p>`,
      { foot: '<button class="btn" data-close-x>Cancel</button><button class="btn primary" data-ok>Show my code</button>' },
    );
    card.querySelector("[data-close-x]").onclick = () => this.closeModal();
    card.querySelector("#rcPw").focus();
    card.querySelector("[data-ok]").onclick = async () => {
      const msg = card.querySelector("#rcMsg");
      try {
        const { recoveryCode } = await api.post("/api/me/recovery", { password: card.querySelector("#rcPw").value });
        this.me = { ...this.me, hasRecovery: true };
        const done = this.modal(
          "Your recovery code",
          `<p class="hint-text">Save it now somewhere safe: a screenshot, your notes or your password manager. It's shown only this once.</p>
          <div class="recovery-code" tabindex="0">${esc(recoveryCode)}</div>`,
          { foot: '<button class="btn" data-copy>Copy it</button><button class="btn primary" data-close-x>I\'ve saved it</button>' },
        );
        done.querySelector("[data-close-x]").onclick = () => this.closeModal();
        done.querySelector("[data-copy]").onclick = (e) =>
          navigator.clipboard
            .writeText(recoveryCode)
            .then(() => (e.target.textContent = "Copied"))
            .catch(() => getSelection().selectAllChildren(done.querySelector(".recovery-code")));
      } catch (e) {
        msg.classList.add("err-text");
        msg.textContent = e.message || "That didn't work. Try again.";
      }
    };
  }

  async signOut() {
    if (this.saveTimer) await this.saveNow().catch(() => {});
    await api.post("/api/logout").catch(() => {});
    location.replace("/login.html");
  }

  // ---------- People: who else can sign in (yours alone) ----------
  // Each person gets their own views, drawings, watchlists, settings and alerts, starting from a
  // copy of the built-in views. They never get your live NinjaTrader data, order book, keys, files
  // or sync folder: the server keeps all of that to you.
  async openPeople(note = "") {
    let d;
    try {
      d = await api.get("/api/people");
    } catch (e) {
      return this.toast(e.message, "err");
    }
    const when = (t) => (t ? new Date(t).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "not yet");
    const link = d.public && d.addresses?.length ? d.addresses[0] : "";
    const wifi = d.wifi ? `http://${d.wifi}:${d.port || 3777}` : "";
    const how = link
      ? `<li>Send them your link: <code>${esc(link)}</code> <button class="btn small" data-copylink="${esc(link)}" type="button">Copy</button>. It opens in any browser, on a phone or a computer: they install nothing.</li>`
      : `<li>Your public link is off, so for now they can only get in on your Wi-Fi${wifi ? ` (<code>${esc(wifi)}</code>)` : ""}. To let them in from anywhere: at the PC, run <code>node scripts/remote.js public</code> once (Tailscale on this PC only; your friends install nothing). Then this page shows the link to send.</li>`;
    const own = d.owner
      ? `<p class="hint-text">You sign in as <b>${esc(d.owner.name)}</b>. <button class="btn small" data-ownpw type="button">Change your password</button></p>`
      : `<p class="hint-text">First, your own name and password. Once you add someone, every device signs in once (this one stays signed in), and you'd use these.</p>
        <div class="form-grid"><label class="field">Your name<input id="pOwnName" autocomplete="username" maxlength="40" value="${esc(OWNER_NAME)}"></label>
        <label class="field">Your password (8 or more characters)<input id="pOwnPw" type="password" autocomplete="new-password"></label></div>
        <div class="row-flex"><button class="btn primary" data-own type="button">Save me</button></div>`;
    const rows = d.people.length
      ? d.people
          .map(
            (x) => `<div class="card"><div class="top"><span><b>${esc(x.name)}</b> <span class="muted">· ${x.waiting ? "hasn't chosen their own password yet" : `last on ${esc(when(x.lastSeen))}${x.hasRecovery ? "" : " · no recovery code yet"}`}</span></span><span class="row-flex"><button class="btn small" data-pw="${esc(x.id)}" data-name="${esc(x.name)}" type="button">New password</button><button class="btn small danger" data-rm="${esc(x.id)}" data-name="${esc(x.name)}" type="button">Remove</button></span></div></div>`,
          )
          .join("")
      : '<p class="hint-text">Nobody else yet.</p>';
    const card = this.modal(
      "People and sign-in",
      `${note ? `<div class="people-note">${note}</div>` : ""}<h4>You</h4>${own}
      <h4>People</h4>${rows}
      ${d.owner ? `<h4>Add someone</h4><div class="form-grid">
        <label class="field">Their name<input id="pName" maxlength="40" autocomplete="off"></label>
        <label class="field">A password for them<span class="row-flex"><input id="pPw" autocomplete="off" spellcheck="false" style="flex:1"><button class="btn small" data-make type="button" title="Make a strong password">Make one</button></span></label>
      </div><div class="row-flex"><button class="btn primary" data-add type="button">Add</button></div>` : ""}
      <h4>How they get in</h4>
      <ol class="hint-text people-steps">
        ${how}
        <li>They sign in with the name and password you gave them. Then they choose their own password and save their recovery code: a forgotten password is theirs to sort out from then on, on the sign-in page. On a phone, Chrome's "Add to Home screen" (Safari: Share > Add to Home Screen) makes it an app.</li>
      </ol>
      <p class="hint-text">Anyone with the link sees only the sign-in page. Wrong guesses lock that name for 15 minutes for the one guessing, not for your friend. Over the link, even you can't change what runs on the PC (your own indicators' code, the sync folder): do that here or on the Wi-Fi.</p>
      <p class="hint-text">They see futures about 10 minutes delayed and no order book, even while your bridge is on: your NinjaTrader data is licensed to you. Remove someone and they're signed out at once; their saved charts stay in <code>data/people</code> until you delete that folder.</p>`,
      { wide: true },
    );
    const again = (msg) => this.openPeople(msg);
    const fail = (e) => this.toast(e.message, "err");
    card.querySelector("[data-own]")?.addEventListener("click", () =>
      api
        .put("/api/people/owner", { name: $("#pOwnName").value.trim(), password: $("#pOwnPw").value })
        .then(() => again("Saved. Now add someone below."))
        .catch(fail),
    );
    card.querySelector("[data-ownpw]")?.addEventListener("click", () => this.changeMyPassword());
    card.querySelector("[data-copylink]")?.addEventListener("click", (e) =>
      navigator.clipboard
        ?.writeText(e.currentTarget.dataset.copylink)
        .then(() => this.toast("Link copied."))
        .catch(() => this.toast("Couldn't copy: select the link and copy it.", "err")),
    );
    card.querySelector("[data-make]")?.addEventListener("click", () => ($("#pPw").value = makePassword()));
    card.querySelector("[data-add]")?.addEventListener("click", () => {
      const name = $("#pName").value.trim(),
        password = $("#pPw").value;
      api
        .post("/api/people", { name, password })
        .then(async () => {
          this.me = await api.get("/api/me").catch(() => ({ ...this.me, signInNeeded: true }));
          again(`Added <b>${esc(name)}</b>. Send them the link below, their name (<b>${esc(name)}</b>) and the password <code>${esc(password)}</code>. It works once: at their first sign-in they choose their own password and get a recovery code, so if they forget it they set a new one themselves, without you.`);
        })
        .catch(fail);
    });
    card.onclick = (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.pw) {
        const pw = makePassword();
        if (!confirm(`Give ${b.dataset.name} a new password? Only needed if they've lost their recovery code too. They're signed out everywhere until they use it.`)) return;
        api
          .patch(`/api/people/${encodeURIComponent(b.dataset.pw)}`, { password: pw })
          .then(() => again(`${esc(b.dataset.name)}'s new password: <code>${esc(pw)}</code>. Send it to them; it isn't shown again. It works once: when they sign in with it they choose their own and get a new recovery code.`))
          .catch(fail);
      } else if (b.dataset.rm) {
        if (!confirm(`Remove ${b.dataset.name}? They're signed out at once. Their saved charts stay in the data/people folder.`)) return;
        api
          .del(`/api/people/${encodeURIComponent(b.dataset.rm)}`)
          .then(() => again(`${esc(b.dataset.name)} can't sign in any more.`))
          .catch(fail);
      }
    };
  }

  // Your laptop as a second private link (scripts/laptop.js link): its own Quant Terminal, kept in
  // step with the PC through the cloud copy, that your devices open while the PC is off.
  async openLaptopLink() {
    let r;
    try {
      r = await api.get("/api/link-laptop");
    } catch (e) {
      return this.toast(e.message, "err");
    }
    const cmd = `node $HOME\\REA_TV\\quant-terminal\\scripts\\laptop.js link ${r.code}`;
    const card = this.modal(
      "Your laptop as a private link",
      `<p class="hint-text" id="llNow">${r.laptop ? `Linked: <code>${esc(r.laptop)}</code> · checking…` : "Not linked yet."}</p>
      <ol class="hint-text people-steps">
        <li>On the laptop: Quant Terminal running, and Tailscale signed in with the same account as on the PC.</li>
        <li>There, in PowerShell (a normal window), run this. If Quant Terminal is in another folder there, change the path to it.</li>
      </ol>
      <div class="form-grid"><label class="field" style="grid-column:1/-1">The command<input id="llCmd" readonly spellcheck="false" value="${esc(cmd)}"></label></div>
      <div class="row-flex"><button class="btn primary" data-copy type="button">Copy</button></div>
      <p class="hint-text">It ends with READY and the laptop's link. From then on, your devices open your PC's link while it's on, else the laptop's while it's on, else the public link. The PC and the laptop each read the other's NinjaTrader, so both are live while you're logged in on either one, with your same views, watchlists, alerts and sign-ins: changes on either one reach the other within a few minutes, through the cloud copy. Alerts keep coming from the PC, or the cloud copy while the PC is off, never twice.</p>
      <p class="hint-text">The command holds the key between your Quant Terminals: copy it only to your laptop, never into a chat or an email. To undo, on the laptop: <code>node $HOME\\REA_TV\\quant-terminal\\scripts\\laptop.js off</code></p>`,
      { wide: true },
    );
    card.querySelector("[data-copy]").onclick = () =>
      navigator.clipboard
        .writeText(cmd)
        .then(() => this.toast("Copied. Paste it into PowerShell on the laptop."))
        .catch(() => {
          card.querySelector("#llCmd").select();
          this.toast("Select the command and copy it (Ctrl+C).", "err");
        });
    if (r.laptop) {
      const ok = await answers(r.laptop, "laptop");
      const now = card.querySelector("#llNow");
      if (now) now.innerHTML = `Linked: <code>${esc(r.laptop)}</code> · ${ok ? "answering from this device" : "not answering from this device right now (off, asleep, or Quant Terminal not running there)"}.`;
    }
  }

  // ---------- candle colours (the two-candle button on the toolbar) ----------
  // One click on a preset, or your own colours, and every chart changes at once. Saved with your
  // settings, so it syncs like everything else.
  candleLook() {
    const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
    return chartLook(this.settings.look, { up: css("--up"), down: css("--down"), bg: css("--bg") });
  }

  paintCandleBtn() {
    const btn = $("#candleBtn");
    if (!btn) return;
    const L = this.candleLook();
    const set = (sel, prop, v) => btn.querySelector(sel)?.style.setProperty(prop, v);
    set(".b-up", "fill", L.up);
    set(".b-up", "stroke", L.up);
    set(".w-up", "stroke", L.wickUp);
    set(".b-down", "fill", L.down);
    set(".b-down", "stroke", L.down);
    set(".w-down", "stroke", L.wickDown);
  }

  // rebuild: redraw the box too (not while a colour picker is open in it, which that would close)
  setCandleLook(change, rebuild = true) {
    this.settings.look = { ...LOOK_DEFAULTS, ...this.settings.look, ...change };
    this.paintCandleBtn();
    this.persist();
    if (rebuild) this.renderCandlePop?.();
    else this.markCandlePreset?.();
    // colour pickers fire on every move: redraw the charts once per frame
    if (this.lookFrame) return;
    this.lookFrame = requestAnimationFrame(() => {
      this.lookFrame = null;
      this.panes.forEach((p) => p.applyTheme());
    });
  }

  toggleCandleColors(from = $("#candleBtn")) {
    const old = document.querySelector(".candle-pop");
    if (old) return this.closeCandleColors();
    const pop = document.createElement("div");
    pop.className = "candle-pop";
    pop.setAttribute("role", "dialog");
    pop.setAttribute("aria-label", "Candle colours");
    document.body.appendChild(pop);
    const mini = (p) =>
      `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3v18" style="stroke:${p.wickUp}"/><rect x="5.5" y="7" width="5" height="10" rx="1" style="fill:${p.up};stroke:${p.up}"/><path d="M16 4v16" style="stroke:${p.wickDown}"/><rect x="13.5" y="9" width="5" height="8" rx="1" style="fill:${p.down};stroke:${p.down}"/></svg>`;
    const presetNow = () => {
      const L = this.candleLook();
      return presetOf({ up: L.up, down: L.down, wickUp: L.wickUp, wickDown: L.wickDown });
    };
    this.markCandlePreset = () => {
      const current = presetNow();
      pop.querySelectorAll("[data-preset]").forEach((b) => b.classList.toggle("on", +b.dataset.preset === current));
    };
    this.renderCandlePop = () => {
      const L = this.candleLook();
      const look = this.settings.look || {};
      const current = presetNow();
      pop.innerHTML = `<div class="cp-head">Candle colours<span class="muted">every chart</span></div>
        <div class="cp-presets">${CANDLE_PRESETS.map((p, i) => `<button type="button" data-preset="${i}" class="${i === current ? "on" : ""}" title="${esc(p.name)}">${mini(p)}<span>${esc(p.name)}</span></button>`).join("")}</div>
        <div class="cp-own"><span class="muted">Your own</span>
          <label>Up<input type="color" data-k="up" value="${L.up}"></label>
          <label>wick<input type="color" data-k="wickUp" value="${L.wickUp}"></label>
          <label>Down<input type="color" data-k="down" value="${L.down}"></label>
          <label>wick<input type="color" data-k="wickDown" value="${L.wickDown}"></label>
        </div>
        <div class="cp-row"><label><input type="checkbox" data-t="wicks" ${L.wicks ? "checked" : ""}> Wicks</label><label><input type="checkbox" data-t="borders" ${L.borders ? "checked" : ""}> Borders</label>${look.borders ? `<label>Up border<input type="color" data-k="borderUp" value="${L.borderUp}"></label><label>Down<input type="color" data-k="borderDown" value="${L.borderDown}"></label>` : ""}</div>
        <div class="cp-row cp-hide"><label title="Hide the chart's own candles, for example when an indicator draws its own (LinReg Candles)"><input type="checkbox" data-show-candles ${this.settings.hideCandles ? "" : "checked"}> Standard candles</label></div>`;
      pop.querySelectorAll("[data-preset]").forEach((b) => {
        b.onclick = () => {
          const { name, ...colours } = CANDLE_PRESETS[+b.dataset.preset];
          this.setCandleLook({ ...colours, borderUp: "", borderDown: "" });
        };
      });
      pop.querySelectorAll("input[data-k]").forEach((inp) => {
        inp.oninput = () => this.setCandleLook({ [inp.dataset.k]: inp.value }, false);
      });
      pop.querySelectorAll("input[data-t]").forEach((inp) => {
        inp.onchange = () => this.setCandleLook({ [inp.dataset.t]: inp.checked });
      });
      pop.querySelector("[data-show-candles]").onchange = (e) => {
        this.settings.hideCandles = !e.target.checked;
        this.persist();
        for (const p of this.panes) p.showCandles();
      };
    };
    this.renderCandlePop();
    this.candlePopOff = popUnder(pop, from, () => this.closeCandleColors());
  }

  closeCandleColors() {
    document.querySelector(".candle-pop")?.remove();
    this.renderCandlePop = this.markCandlePreset = null;
    this.candlePopOff?.();
    this.candlePopOff = null;
  }

  // Every timeframe in one menu, for the chart you're on: seconds, minutes, day, week, month, year.
  toggleTfMenu(from = $("#tfBtn")) {
    if (document.querySelector(".tf-pop")) return this.closeTfMenu();
    const p = this.active;
    if (!p) return;
    const pop = document.createElement("div");
    pop.className = "tf-pop";
    pop.setAttribute("role", "dialog");
    pop.setAttribute("aria-label", "Timeframes");
    const btn = (tf, text, title) =>
      `<button type="button" data-tf="${tf}" class="${tf === p.cfg.tf ? "on" : ""}" title="${esc(title)}">${esc(text)}</button>`;
    pop.innerHTML = `<div class="tp-head">Timeframe<span class="muted">this chart</span></div>
      ${TF_MENU.map(([name, items]) => `<div class="tp-row"><span class="tp-name">${name}</span><div class="tp-btns">${items
        .map(([tf, n, title]) => btn(tf, n, `${title} (${tf})`))
        .join("")}</div></div>`).join("")}
      <div class="tp-any"><input class="in" data-any placeholder="Any: 7m, 90s, 3D, 15 min" title="Type any timeframe, then Enter: 30s, 7m, 2h, 3D, 2W, 1Y, or words: 15 min, week"><button type="button" class="btn small" data-go>Go</button></div>
      <p class="tp-note">Second charts on futures come from NinjaTrader (BRIDGE ON). On a phone, swipe up or down on the timeframe button to step through 1m to 1M.</p>`;
    const typed = () => {
      // typed in plain words too: "15 min", "30 sec", "2 hours", "week", "year"
      const v = normTf(pop.querySelector("[data-any]").value);
      if (!v) return;
      try {
        parseTf(v);
        this.closeTfMenu();
        this.setTf(v);
      } catch (err) {
        this.toast(err.message, "err");
      }
    };
    pop.onclick = (e) => {
      if (e.target.closest("[data-go]")) return typed();
      const tf = e.target.closest("[data-tf]")?.dataset.tf;
      if (!tf) return;
      this.closeTfMenu();
      this.setTf(tf);
    };
    pop.querySelector("[data-any]").onkeydown = (e) => {
      if (e.key === "Enter") typed();
    };
    document.body.appendChild(pop);
    this.tfPopOff = popUnder(pop, from, () => this.closeTfMenu());
  }

  closeTfMenu() {
    document.querySelector(".tf-pop")?.remove();
    this.tfPopOff?.();
    this.tfPopOff = null;
  }

  // Swipe up or down on the timeframe button to step through 1m, 3m, 5m ... 1M. A small wheel shows
  // where you'll land; the chart changes when you let go. Up goes to longer timeframes, down to shorter.
  quickTfs() {
    return TF_QUICK;
  }
  bindTfSwipe(btn) {
    this.bindWheel(btn, { list: () => TF_QUICK, at: () => this.active?.cfg.tf, pick: (tf) => this.setTf(tf), show: (tf) => ($("#tfLabel").textContent = tf) });
  }
  // The same for any list: `at` is what it's on now, `pick` takes the one you let go on.
  bindWheel(btn, { list, at: current, name = (x) => x, pick, show = () => {} }) {
    const STEP = 26; // finger travel per step, in pixels
    let y0 = null,
      items = [],
      from = 0,
      at = 0,
      moved = false,
      wheel = null;
    btn.addEventListener(
      "touchstart",
      (e) => {
        if (e.touches.length !== 1 || !this.active) return;
        y0 = e.touches[0].clientY;
        moved = false;
        items = list();
        const tf = items === TF_QUICK;
        from = at = tf ? tfWheelIndex(TF_QUICK, current()) : Math.max(0, items.indexOf(current()));
      },
      { passive: true },
    );
    btn.addEventListener(
      "touchmove",
      (e) => {
        if (y0 == null || items.length < 2) return;
        const dy = e.touches[0].clientY - y0;
        if (!moved && Math.abs(dy) < 8) return;
        e.preventDefault(); // the page doesn't scroll while you pick
        if (!moved) {
          moved = true;
          this.closeTfMenu();
          wheel = document.createElement("div");
          wheel.className = "tf-wheel";
          wheel.innerHTML = `<div class="tw-track">${items.map((t) => `<div>${esc(name(t))}</div>`).join("")}</div>`;
          document.body.appendChild(wheel);
          const r = btn.getBoundingClientRect();
          // over a button at the bottom of the screen, under one at the top
          wheel.style.top = `${Math.round(r.top > innerHeight / 2 ? r.top - wheel.offsetHeight - 8 : r.bottom + 4)}px`;
          wheel.style.left = `${Math.round(Math.max(4, r.left + r.width / 2 - wheel.offsetWidth / 2))}px`;
        }
        at = Math.max(0, Math.min(items.length - 1, from + Math.round(-dy / STEP)));
        const track = wheel.firstElementChild;
        track.style.transform = `translateY(${(2 - at) * 30}px)`;
        [...track.children].forEach((d, i) => d.classList.toggle("on", i === at));
        show(items[at]);
      },
      { passive: false },
    );
    const end = () => {
      if (y0 == null) return;
      y0 = null;
      wheel?.remove();
      wheel = null;
      if (!moved) return;
      this.swiped = true; // the tap that ends a swipe doesn't open the menu
      setTimeout(() => (this.swiped = false), 400);
      if (items[at] !== current()) pick(items[at]);
      else this.syncToolbar();
    };
    btn.addEventListener("touchend", end);
    btn.addEventListener("touchcancel", end);
  }

  // ---------- layout menu: every layout from 1 to 8 charts, and what the charts share ----------
  paintLayoutBtn() {
    const L = layoutOf(this.state.layout);
    const b = $("#layoutBtn");
    if (!b) return;
    b.innerHTML = layoutIcon(L);
    b.title = `Chart layout: ${L.name}. Click for every layout and the sync settings`;
  }

  toggleLayoutMenu(from = $("#layoutBtn")) {
    if (document.querySelector(".layout-pop")) return this.closeLayoutMenu();
    const pop = document.createElement("div");
    pop.className = "layout-pop";
    pop.setAttribute("role", "dialog");
    pop.setAttribute("aria-label", "Chart layout");
    const render = () => {
      const cur = layoutOf(this.state.layout).id;
      const rows = [];
      for (let n = 1; n <= 8; n++) {
        const ls = LAYOUTS.filter((l) => l.count === n);
        rows.push(`<div class="lp-row"><span class="lp-n">${n}</span><div class="lp-btns">${ls
          .map((l) => `<button type="button" data-layout="${l.id}" class="${l.id === cur ? "on" : ""}" title="${esc(l.name)}">${layoutIcon(l)}</button>`)
          .join("")}</div></div>`);
      }
      pop.innerHTML = `${rows.join("")}<div class="lp-sync"><div class="lp-head">Sync in layout</div>${SYNC.map(
        ([k, label, tip]) => `<label class="lp-toggle"><span>${label} <i class="lp-info" title="${esc(tip)}">i</i></span><input type="checkbox" data-sync="${k}" ${this.settings[k] ? "checked" : ""}><b aria-hidden="true"></b></label>`,
      ).join("")}</div>`;
    };
    render();
    pop.onclick = (e) => {
      const id = e.target.closest("[data-layout]")?.dataset.layout;
      if (!id) return;
      this.setLayout(id);
      render();
    };
    pop.onchange = (e) => {
      const k = e.target.dataset.sync;
      if (!k) return;
      this.settings[k] = e.target.checked;
      if (k === "syncCrosshair" && !e.target.checked) this.panes.forEach((p) => p.chart.clearCrosshairPosition());
      this.persist();
    };
    document.body.appendChild(pop);
    this.layoutPopOff = popUnder(pop, from, () => this.closeLayoutMenu());
  }

  closeLayoutMenu() {
    document.querySelector(".layout-pop")?.remove();
    this.layoutPopOff?.();
    this.layoutPopOff = null;
  }

  // Time and Date range sync: when you scroll or zoom one chart yourself, the others follow. Time
  // lines up the right edge on the same moment and keeps each chart's zoom; Date range shows the
  // same stretch of time on every chart. Charts moved this way don't pass it on.
  onPaneScroll(src, r) {
    const s = this.settings;
    if (!r || (!s.syncTime && !s.syncRange) || this.panes.length < 2 || !src.shown.length) return;
    if (performance.now() - (src.userAt || -1e9) > 800) return; // new bars and loading move charts too
    const left = src.timeOfLogical(r.from),
      right = src.timeOfLogical(r.to);
    for (const p of this.panes) {
      if (p === src || !p.shown.length || p.replay) continue;
      const ts = p.chart.timeScale();
      const to = p.logicalOf(right);
      if (s.syncRange) ts.setVisibleLogicalRange({ from: p.logicalOf(left), to });
      else {
        const cur = ts.getVisibleLogicalRange();
        if (cur) ts.setVisibleLogicalRange({ from: to - (cur.to - cur.from), to });
      }
    }
  }

  clearSyncedCrosshair(src) {
    for (const pane of this.panes) {
      if (pane === src) continue;
      pane.chart.clearCrosshairPosition();
      // the chart library doesn't report that: nothing is pointed at there any more either
      if (pane.pointedAt != null) pane.onCrosshair({});
    }
  }

  syncCrosshair(src, p) {
    const utc = src.timeOfLogical(p.logical);
    for (const pane of this.panes) {
      if (pane === src || !pane.shown.length) continue;
      const l = pane.logicalOf(utc);
      const i = Math.max(0, Math.min(pane.shown.length - 1, Math.round(l)));
      const b = pane.shown[i];
      if (b) pane.chart.setCrosshairPosition(b.close, pane.times[i], pane.main);
    }
  }

  exportCsv() {
    const p = this.active;
    const extra = {};
    for (const ind of p.cfg.indicators) {
      const def = BY_ID[ind.id];
      const res = p.indResults[ind.uid] || {};
      for (const o of def?.outputs || [])
        if (Array.isArray(res[o.key])) extra[`${ind.id}_${o.key}`] = res[o.key];
    }
    const f = {
      time: "unix+iso",
      pattern: "YYYY-MM-DD HH:mm:ss",
      utc: true,
      delimiter: ",",
      decimals: null,
      decimalComma: false,
      header: true,
      off: [],
      ...this.settings.csv,
    };
    const cols = ["open", "high", "low", "close", "volume", ...Object.keys(extra)];
    const opt = (v, label, cur) =>
      `<option value="${esc(v)}" ${String(cur) === v ? "selected" : ""}>${esc(label)}</option>`;
    const card = this.modal(
      "Export chart data (CSV)",
      `<div class="form-grid">
      <label class="field">Time<select id="cTime">${opt("unix+iso", "Unix seconds and ISO", f.time)}${opt("unix", "Unix seconds", f.time)}${opt("unixms", "Unix milliseconds", f.time)}${opt("iso", "ISO (2026-11-24T14:30:00Z)", f.time)}${opt("custom", "My own pattern", f.time)}</select></label>
      <label class="field">Pattern<input id="cPat" value="${esc(f.pattern)}" placeholder="DD/MM/YYYY HH:mm"></label>
      <label class="field">Pattern time zone<select id="cUtc">${opt("1", "UTC", f.utc ? "1" : "0")}${opt("0", "My local time", f.utc ? "1" : "0")}</select></label>
      <label class="field">Separator<select id="cDelim">${opt(",", "Comma ,", f.delimiter)}${opt(";", "Semicolon ;", f.delimiter)}${opt("\t", "Tab", f.delimiter)}${opt("|", "Pipe |", f.delimiter)}</select></label>
      <label class="field">Decimals<input id="cDec" type="number" min="0" max="12" value="${f.decimals ?? ""}" placeholder="As is"></label>
      <label class="field">Decimal mark<select id="cComma">${opt("0", "Point 1234.5", f.decimalComma ? "1" : "0")}${opt("1", "Comma 1234,5", f.decimalComma ? "1" : "0")}</select></label>
      <label class="field">Header row<select id="cHead">${opt("1", "Yes", f.header ? "1" : "0")}${opt("0", "No", f.header ? "1" : "0")}</select></label>
    </div><h4>Columns</h4><div class="row-flex" style="flex-wrap:wrap;gap:6px 16px">${cols.map((k) => `<label class="hint-text"><input type="checkbox" data-col="${esc(k)}" ${f.off.includes(k) ? "" : "checked"}> ${esc(k)}</label>`).join("")}</div>
    <p class="hint-text">Pattern tokens: YYYY YY MM DD HH mm ss. Put the separator inside the pattern (YYYY.MM.DD,HH:mm) to get separate date and time columns, the way MetaTrader writes them. Your choices are remembered.</p>`,
      { foot: '<button class="btn" data-reset>Defaults</button><button class="btn primary" data-ok>Download</button>' },
    );
    card.querySelector("[data-reset]").onclick = () => {
      delete this.settings.csv;
      this.persist();
      this.closeModal();
      this.exportCsv();
    };
    card.querySelector("[data-ok]").onclick = () => {
      const dec = $("#cDec").value;
      const off = [...card.querySelectorAll("[data-col]")].filter((el) => !el.checked).map((el) => el.dataset.col);
      this.settings.csv = {
        time: $("#cTime").value,
        pattern: $("#cPat").value || "YYYY-MM-DD HH:mm:ss",
        utc: $("#cUtc").value === "1",
        delimiter: $("#cDelim").value,
        decimals: dec === "" ? null : Math.max(0, Math.min(12, Number(dec))),
        decimalComma: $("#cComma").value === "1",
        header: $("#cHead").value === "1",
        off,
      };
      this.persist();
      const ext = this.settings.csv.delimiter === "\t" ? "tsv" : "csv";
      download(
        `${ticker(p.cfg.symbol)}-${p.cfg.tf}.${ext}`,
        toCsv(p.shown, extra, { ...this.settings.csv, columns: cols.filter((k) => !off.includes(k)) }),
      );
      this.closeModal();
    };
  }

  // ---------- keys ----------
  bindKeys() {
    document.addEventListener("keydown", (e) => {
      const typing = /INPUT|TEXTAREA|SELECT/.test(
        document.activeElement?.tagName,
      );
      if (e.key === "Escape") {
        if (!$("#modal").classList.contains("hidden")) return this.closeModal();
        if (this.tool !== "cursor") return this.setTool("cursor");
        if (this.active?.drawings.selected) {
          this.active.drawings.selected = null;
          this.active.drawings.update();
          return;
        }
        return this.full.leave();
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Tab" && $("#modal").classList.contains("hidden") && !document.activeElement?.closest?.(".side, .candle-pop, .tf-menu")) {
        e.preventDefault();
        document.activeElement?.blur?.();
        const names = Object.keys(this.state.views || {});
        if (names.length > 1) {
          const idx = names.indexOf(this.state.activeView);
          const nextIdx = e.shiftKey
            ? (idx - 1 + names.length) % names.length
            : (idx + 1) % names.length;
          this.switchView(names[nextIdx]);
        }
        return;
      }
      if (
        (e.key === "Delete" || e.key === "Backspace") &&
        this.active?.deleteSelectedDrawing()
      ) {
        e.preventDefault();
        return;
      }
      if (!$("#modal").classList.contains("hidden")) return;
      if (e.shiftKey && e.key === "F") {
        e.preventDefault();
        return e.repeat ? undefined : this.full.toggle();
      }
      if (/^[a-z0-9^]$/i.test(e.key)) {
        e.preventDefault();
        this.openSymbolSearch(e.key.toUpperCase());
      }
    });
  }

  // A drawn line as an alert condition: trend lines and rays are checked at the line's price on
  // each bar, on the server, so they fire with this tab closed.
  lineOperandFor(d) {
    const [a, b] = d.points;
    const line = (extend, label) => ({ kind: "line", label, line: { t1: a.time, p1: a.price, t2: b.time, p2: b.price, extend } });
    switch (d.type) {
      case "hline": return { kind: "value", v: Number(a.price.toPrecision(8)) };
      case "hray": return { kind: "line", label: "Horizontal ray", line: { t1: a.time, p1: a.price, t2: a.time + 1, p2: a.price, extend: "right" } };
      case "trend": return line("none", "Trend line (between its two points)");
      case "ray": return line("right", "Ray");
      case "extended": return line("both", "Extended line");
      case "channel": return line("none", "Channel's first line");
      default: return null;
    }
  }

  alertOnSelectedDrawing() {
    const d = this.active?.drawings.selected;
    if (!d) return this.toast("Click a line on the chart first to select it.");
    const right = this.lineOperandFor(d);
    if (!right) return this.toast("Alerts work on trend lines, rays, extended and horizontal lines.");
    this.panels.openAlertDialog({ rules: [{ left: { kind: "price", field: "close" }, op: "crosses", right }] });
  }

  // ---------- replay across charts ----------
  // Replay is on while it waits for its start bar or while any chart is replaying.
  replayOn() {
    return this.tool === "replay-pick" || this.panes.some((p) => p.replay);
  }
  stopAllReplay() {
    if (this.tool === "replay-pick") this.setTool("cursor");
    for (const p of this.panes) if (p.replay && !p.replay.follower) p.stopReplay(); // also stops the charts following it
    for (const p of this.panes) if (p.replay) p.stopReplay();
    this.syncToolbar();
  }
  syncReplayFrom(pane, bar) {
    if (!bar) return;
    const end = barEnd(bar.time, parseTf(pane.cfg.tf).seconds, anchorOf(pane.cfg.symbol), hoursOf(pane.cfg.symbol));
    for (const p of this.panes) if (p !== pane && p.bars.length && !(p.replay && !p.replay.follower)) p.replayTo(end);
  }
  onReplayStart(pane) {
    if (this.settings.syncReplay && !pane.replay?.follower) this.syncReplayFrom(pane, pane.bars[pane.replay.index]);
    this.syncToolbar();
    this.panels?.onReplayChange?.();
  }
  onReplayBar(pane, bar) {
    if (this.settings.syncReplay && !pane.replay?.follower) this.syncReplayFrom(pane, bar);
    this.panels?.onReplayBar?.(pane, bar);
  }
  onReplayStop(pane) {
    for (const p of this.panes) if (p !== pane && p.replay?.follower) p.stopReplay();
    this.syncToolbar();
    this.panels?.onReplayChange?.();
  }


  // ---------- prices, alerts, status ----------
  onPrice(symbol, price) {
    this.prices[symbol] = price;
    for (const fn of this.priceListeners) fn(symbol, price);
  }

  listenAlerts() {
    this.unlockSound();
    this.openAlertStream();
  }
  openTradeReplay(id) {
    return openTradeReplay(this, id);
  }

  // The browser reconnects by itself after a dropped connection, but not after an error answer (502
  // from Tailscale while Quant Terminal restarts): alerts stopped popping up until the next reload.
  openAlertStream(wait = 5000) {
    const es = new EventSource("/api/events");
    es.onopen = () => (wait = 5000);
    es.onerror = () => {
      if (es.readyState !== EventSource.CLOSED) return;
      es.close();
      setTimeout(() => this.openAlertStream(Math.min(60000, wait * 2)), wait);
    };
    es.addEventListener("alert", (m) => {
      const e = JSON.parse(m.data);
      // a Discord-only alert stays quiet here once it's sent, or while it's still being tried; if
      // sending failed it pops up anyway. (Any other one has popped up already when it fails later.)
      if (e.quiet ? !["sent", "trying again"].includes(e.webhook) : !this.poppedUp?.has(e.id)) {
        (this.poppedUp ||= new Set()).add(e.id);
        this.toast(e.text, "alert", 12000);
        this.beep();
        this.notify("Quant Terminal alert", e.text);
      }
      this.panels?.onAlertFired?.(e);
      this.extras?.loadAlerts(); // an "Only once" one has done its job: its line goes
    });
    // live data stopped or came back (it goes to your phone too), and your trades of the day changed
    es.addEventListener("notice", (m) => {
      const { text } = JSON.parse(m.data);
      this.toast(text, "alert", 15000);
      this.beep();
    });
    // indicators shared with a friend: something new from them, or one added on another of your pages
    es.addEventListener("shared", (m) => {
      this.toast(JSON.parse(m.data).text, "", 12000, { label: "Look", run: () => this.panels?.showBottom("editor") });
      this.panels?.sharedChanged?.();
    });
    es.addEventListener("indicators", async () => {
      await this.loadCustomIndicators();
      for (const p of this.panes) p.render(false);
      this.panels?.sharedChanged?.();
    });
    es.addEventListener("trades", () => {
      if (this.copy !== "cloud") this.extras?.loadTrades();
    });
  }

  // A notification from the system, if you allowed them. On Android a page can't make one itself
  // (it throws): the service worker does.
  async notify(title, body) {
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    try {
      new Notification(title, { body });
    } catch {
      const sw = await navigator.serviceWorker?.getRegistration?.().catch(() => null);
      sw?.showNotification(title, { body, icon: "/icons/icon-192.png" }).catch(() => {});
    }
  }

  // An alert's sound: three short soft beeps, enough to catch your attention across the room
  // without being a siren. Alerts that fire together beep once.
  beep() {
    const now = Date.now();
    if (now - (this.beepedAt || 0) < 1500) return;
    this.beepedAt = now;
    try {
      const ctx = this.audioCtx();
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
      const t0 = ctx.currentTime + 0.05;
      for (let i = 0; i < 3; i++) {
        const at = t0 + i * 0.26,
          o = ctx.createOscillator(),
          g = ctx.createGain();
        o.type = "sine";
        o.frequency.value = 880;
        g.gain.setValueAtTime(0, at);
        g.gain.linearRampToValueAtTime(0.14, at + 0.015); // soft start and end: no click
        g.gain.setValueAtTime(0.14, at + 0.12);
        g.gain.linearRampToValueAtTime(0, at + 0.15);
        o.connect(g).connect(ctx.destination);
        o.start(at);
        o.stop(at + 0.16);
      }
    } catch {
      /* no audio */
    }
  }

  audioCtx() {
    return (this.audio ||= new (window.AudioContext || window.webkitAudioContext)());
  }

  // Browsers only let a page make sound after you've tapped or clicked it once: get that out of
  // the way on your first tap, so the first alert isn't silent.
  unlockSound() {
    const go = () => {
      try {
        this.audioCtx().resume().catch(() => {});
      } catch {
        /* no audio */
      }
    };
    for (const ev of ["pointerdown", "keydown", "touchend"]) addEventListener(ev, go, { once: true, capture: true });
  }

  // action: { label, run } adds a button (Undo, say), used once.
  toast(text, kind = "", ms = 3500, action = null) {
    const el = document.createElement("div");
    el.className = `toast ${kind}`;
    el.textContent = text;
    if (action) {
      const b = document.createElement("button");
      b.className = "toast-act";
      b.type = "button";
      b.textContent = action.label;
      b.onclick = () => {
        el.remove();
        action.run();
      };
      el.append(" ", b);
    }
    // ms 0: it stays until you press its button or ×
    if (!ms) {
      const x = document.createElement("button");
      x.className = "toast-x";
      x.type = "button";
      x.title = "Close";
      x.textContent = "×";
      x.onclick = () => el.remove();
      el.classList.add("stays");
      el.append(x);
    }
    const box = $("#toasts");
    box.appendChild(el);
    if (this.phone?.on) {
      // on a phone they come in at the top, two at most, and a tap clears one
      if (ms && !action) el.onclick = () => el.remove();
      const passing = [...box.children].filter((x) => !x.matches(".stays, .err") && !x.querySelector(".toast-act"));
      for (const old of passing.slice(0, -2)) old.remove();
    }
    if (ms) setTimeout(() => el.remove(), ms);
    return el;
  }

  // Tailscale switched off on the computer this runs on: nothing else says why the phone can't open
  // the private link, and updates can't reach the other machines. Looked at again after TS_AGAIN_MS
  // before it says so (a computer that has just started or woken up needs a moment), and the note
  // goes by itself once Tailscale is connected, however that happened. ts: how it was just now;
  // now: say it at once.
  async tailscaleNote(ts, { now = false } = {}) {
    let note = null;
    let wait = now ? 0 : TS_AGAIN_MS;
    while (ts && ts.state !== "connected") {
      if (wait) {
        await new Promise((r) => setTimeout(r, wait));
        if (note && !note.isConnected) return; // you closed it, or pressed its button
        ts = await api.get("/api/tailscale").catch(() => ts);
        if (!ts || ts.state === "connected") break;
      }
      wait = note ? 15000 : TS_AGAIN_MS;
      if (note || ts.state === "starting") continue;
      const can = ts.state === "off" || ts.state === "unknown";
      note = this.toast(`${ts.text} Until it's connected, your phone can't open this computer's private link (PRI).`, "err", 0, {
        label: can ? "Reconnect" : "Updates…",
        run: can ? () => this.reconnectTailscale() : () => location.assign("/update.html"),
      });
      wait = 15000;
    }
    if (!note?.isConnected) return;
    note.remove();
    this.toast("Tailscale is connected again.");
  }

  // The button on that note: its own Connect, on this computer
  async reconnectTailscale() {
    this.toast("Connecting Tailscale…", "", 6000);
    try {
      const ts = await api.post("/api/tailscale", {});
      if (ts.state === "connected") this.toast("Tailscale is connected again.");
      else this.tailscaleNote(ts, { now: true });
    } catch (e) {
      this.toast(e.message, "err", 0);
    }
  }

  // As the app opens: is a newer Quant Terminal on GitHub? Says so only when there is one (up to
  // date, nothing shows), and only to you: people you let in can't update it. On the public link
  // the PC answers, and with the PC off nothing shows.
  async checkForUpdate() {
    if (!this.me?.owner) return;
    let st;
    try {
      st = await api.get("/api/update?startup=1");
    } catch {
      return;
    }
    if (st?.via !== "cloud") this.tailscaleNote(st?.tailscale).catch(() => {});
    const n = Number(st?.behind) || 0;
    if (!st?.ok || n < 1) return;
    const by = st.auto?.on && st.canUpdate && !st.testsFailed ? " It installs by itself next time futures are closed, or update now." : "";
    this.toast(`Quant Terminal is out of date: a newer version is on GitHub (${n} change${n === 1 ? "" : "s"}).${by}`, "", 0, {
      label: "Update…",
      run: () => location.assign("/update.html"),
    });
  }
}

const app = new App();
window.app = app;
app.init().catch((e) => {
  console.error(e);
  document.body.insertAdjacentHTML(
    "beforeend",
    `<div class="toast err" style="position:fixed;left:20px;bottom:20px">Startup failed: ${esc(e.message)}</div>`,
  );
});
