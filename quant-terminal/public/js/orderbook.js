// Order book (side tab): Level 2 for the active chart's CME future, from your NinjaTrader through
// the Quant Terminal add-on. Sellers (asks) above, buyers (bids) below, best prices in the middle.
import { api, esc, fmtNum, ticker } from "./api.js";

const LEVELS = 10;
const FAST_MS = 500;
const SLOW_MS = 3000;
let seq = 0;

const decimals = (tick) => {
  const s = String(tick || "");
  if (s.includes("e-")) return Math.min(8, Number(s.split("e-")[1]) || 2);
  return Math.min(8, (s.split(".")[1] || "").length);
};

export function renderOrderBook(el, app) {
  const sym = app.active?.cfg.symbol;
  const id = ++seq;
  el.innerHTML = `<div class="ob">
    <div class="pad row-flex"><b>${esc(ticker(sym || ""))}</b><span class="hint-text">Order book (Level 2)</span><span class="spacer"></span><span class="ob-src" data-src></span></div>
    <div class="pad hint-text" data-note>Loading the order book…</div>
    <div data-book hidden>
      <table class="ob-table">
        <thead><tr><th>Bids</th><th>Price</th><th>Asks</th></tr></thead>
        <tbody data-rows></tbody>
      </table>
      <div class="pad ob-foot" data-foot></div>
    </div>
  </div>`;
  const root = el.firstElementChild;
  const $ = (s) => root.querySelector(s);
  // stops when another tab replaces it, or the side panel is closed (it starts again on opening)
  const alive = () => root.isConnected && root.offsetParent !== null && id === seq;

  const show = (r) => {
    const dec = decimals(r.tickSize);
    const px = (p) => (p == null ? "—" : p.toFixed(dec));
    const asks = r.asks.slice().reverse(); // highest first, best ask just above the middle
    const max = Math.max(1, ...r.asks.map((a) => a[1]), ...r.bids.map((b) => b[1]));
    const bar = (size, cls) => `<i class="ob-bar ${cls}" style="width:${Math.round((100 * size) / max)}%"></i>`;
    const ticks = r.bids[0] && r.asks[0] && r.tickSize ? Math.round((r.asks[0][0] - r.bids[0][0]) / r.tickSize) : null;
    const mid = [r.last != null ? `Last ${px(r.last)}` : "", ticks != null ? `Spread ${ticks} tick${ticks === 1 ? "" : "s"}` : ""];
    const rows = [
      ...asks.map(([p, q]) => `<tr class="ob-ask"><td></td><td class="ob-px">${px(p)}</td><td class="ob-size">${bar(q, "ask")}<span>${fmtNum(q, 0)}</span></td></tr>`),
      `<tr class="ob-mid"><td colspan="3">${mid.filter(Boolean).join(" · ")}</td></tr>`,
      ...r.bids.map(([p, q]) => `<tr class="ob-bid"><td class="ob-size">${bar(q, "bid")}<span>${fmtNum(q, 0)}</span></td><td class="ob-px">${px(p)}</td><td></td></tr>`),
    ];
    $("[data-rows]").innerHTML = rows.join("");
    const bidSum = r.bids.reduce((s, b) => s + b[1], 0);
    const askSum = r.asks.reduce((s, a) => s + a[1], 0);
    const share = bidSum + askSum ? Math.round((100 * bidSum) / (bidSum + askSum)) : 50;
    $("[data-foot]").textContent = `Top ${LEVELS} levels: bids ${fmtNum(bidSum, 0)}, asks ${fmtNum(askSum, 0)} (${share}% bids)`;
    $("[data-src]").innerHTML = r.demo
      ? `<span class="ob-demo">PRACTICE DATA</span>`
      : `${esc(r.instrument || "")} · NinjaTrader`;
    $("[data-note]").hidden = !r.demo && (r.bids.length || r.asks.length) > 0;
    $("[data-note]").textContent = r.demo
      ? "Made-up prices from the demo bridge, for testing only."
      : "Waiting for the order book from NinjaTrader…";
    $("[data-book]").hidden = false;
  };

  const tick = async () => {
    if (!alive()) return;
    // less often on the public link near Google's free data allowance (app.every)
    let wait = app.every?.(FAST_MS, true) ?? FAST_MS;
    if (document.hidden) wait = Math.max(SLOW_MS, wait);
    else
      try {
        show(await api.get(`/api/depth?symbol=${encodeURIComponent(sym)}&levels=${LEVELS}`));
      } catch (e) {
        if (!alive()) return;
        $("[data-book]").hidden = true;
        $("[data-src]").textContent = "";
        $("[data-note]").hidden = false;
        $("[data-note]").textContent = e.message;
        wait = Math.max(SLOW_MS, wait);
      }
    if (alive()) setTimeout(tick, wait);
  };
  if (!sym) {
    $("[data-note]").textContent = "Open a chart first.";
    return;
  }
  tick();
}
