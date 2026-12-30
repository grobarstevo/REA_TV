// Today's trades (left panel): what NinjaTrader filled today, one line per trade however many
// accounts a copier put it on, with a replay of each. One you remove (an experiment, one that
// wasn't copied) no longer counts, and waits under "Removed today". Erased at the end of the day.
import { api, esc, fmtPrice } from "./api.js";
import { legsOf, dayTotals, roundTurn, signed, money } from "../lib/trades.js";
import { showsTrades, timeText } from "./extras.js";

// The time zone the charts are in (Settings), so a time here is the one on the chart
export const zoneOf = (settings) => settings?.tz ?? (settings?.utc ? "UTC" : "");
export function lasted(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

const usd = (v) => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const tone = (v) => (v >= 0 ? "up" : "down");
// What a trade came to: dollars after commission, and points. Each in its own colour: a tick won can
// still be a dollar lost.
export const resultHtml = (t) => `${t.net == null ? "" : `<b class="${tone(t.net)}">${money(t.net)}</b>`}<b class="${tone(t.points)}">${signed(t.points)} pts</b>`;
// Facts on one line, each kept whole: a minus sign never ends up on the line before its amount.
export const facts = (list) => list.filter(Boolean).map((x) => `<span class="fact">${esc(x)}</span>`).join(" · ");
export const feeText = (t) => (t.fees ? `after ${usd(t.fees)} commission` : "");

// What the panel says when there are no trades to list, by what the server knows.
export function emptyNote(day) {
  if (day.error) return day.error;
  if (day.status === "off") return "Turned off below, and nothing is kept.";
  if (day.status === "oldAddon") return "NinjaTrader still runs the add-on from before this feature. It updates itself at the next futures break. To do it now: on the PC, run node scripts/ninjatrader.js setup in the quant-terminal folder, then press F5 in NinjaTrader's NinjaScript Editor.";
  if (day.status === "closed") return "NinjaTrader isn't answering, so new trades can't be read right now.";
  if (day.status === "waiting") return "Reading today's trades from NinjaTrader…";
  return "No trades yet today. Each one you take in NinjaTrader shows here by itself, with its replay.";
}

let open = false; // "Removed today" stays open while the panel draws itself again

export function renderTrades(side, app) {
  const day = app.extras?.day;
  const scrolled = side.querySelector(":scope > .trades-panel") ? side.scrollTop : 0;
  const el = document.createElement("div");
  el.className = "trades-panel";
  side.replaceChildren(el);
  if (!day) {
    el.innerHTML = '<div class="pad hint-text">Loading…</div>';
    return;
  }
  const list = [...(day.trades || [])].reverse();
  const s = day.settings || {};
  const removed = [...(day.removed || [])].reverse();
  const sum = dayTotals(list);
  const copied = list.some((t) => t.accounts > 1);
  const zone = zoneOf(app.settings);
  const what = (t) => `<b class="${t.dir > 0 ? "up" : "down"}">${t.dir > 0 ? "Long" : "Short"} ${t.qty}</b> <b>${esc(t.root)}</b>${t.sim ? ' <span class="sim-tag">SIM</span>' : ""}${t.accounts > 1 ? ` <span class="muted" title="The same trade on ${t.accounts} accounts">×${t.accounts}</span>` : ""}`;
  const back = (t) => `<div class="del-row"><div><span class="what">${what(t)}</span><span>${facts([timeText(t.entryTime, zone), t.open ? "still open" : t.net == null ? "" : money(t.net), t.open ? "" : `${signed(t.points)} pts`])}</span></div><button class="btn" data-back="${esc(t.id)}">Put back</button></div>`;
  const row = (name, cls, l, list, at) =>
    `<span class="leg-tag ${cls}">${name}</span>${
      l
        ? `<b title="${esc(list.map((f) => `${f.q} at ${fmtPrice(f.p)}, ${timeText(f.t, zone)}`).join("\n"))}">${fmtPrice(l.price)}</b><span>${timeText(at, zone)}</span><span class="muted">${l.act} ${l.qty}${l.fills > 1 ? " avg" : ""}</span>`
        : '<span class="muted leg-wait">Still open</span>'
    }`;
  const card = (t) => {
    const { entry, exit } = legsOf(t);
    const ready = t.replay === "ready" || t.replay === "partial";
    return `<div class="card trade-card" data-trade="${esc(t.id)}">
      <div class="top"><span>${what(t)}</span>
      <span class="trade-res">${t.open ? '<b class="muted">Open</b>' : resultHtml(t)}</span></div>
      <div class="legs">${row("Entry", "in", entry, t.entries, entry?.from)}${row("Exit", t.points == null ? "" : t.points >= 0 ? "win" : "loss", exit, t.exits, exit?.to)}</div>
      ${t.points == null ? "" : `<div class="sub">${facts([t.open && t.net != null ? `${money(t.net)} so far` : "", feeText(t), t.exitTime ? `held ${lasted(t.exitTime - t.entryTime)}` : "", t.accounts > 1 && t.totalNet != null ? `${money(t.totalNet)} on all ${t.accounts}` : ""])}</div>`}
      <div class="row-flex"><button class="btn small ${ready ? "primary" : ""}" data-replay ${ready ? "" : "disabled"}>${ready ? "▶ Replay" : t.open ? "Replay when it ends" : t.replay === "none" ? "No candles for it" : "Getting its replay…"}</button><button class="btn small" data-remove title="Take it out of today's list and total. You can put it back.">Remove</button></div>
    </div>`;
  };
  const rateBox = (k, label, root, s) => `<label>${label} $<input class="in" type="number" min="0" max="100" step="0.01" inputmode="decimal" data-rate="${k}" value="${s[k] ?? ""}" placeholder="${roundTurn(root).toFixed(2)}" aria-label="${label}: commission in and out, in dollars"></label>`;
  const opt = (v, label, cur) => `<option value="${esc(String(v))}" ${String(cur) === String(v) ? "selected" : ""}>${esc(label)}</option>`;
  el.innerHTML = `${
    sum.count
      ? `<div class="pad trade-sum"><div class="nums">${sum.net == null ? "" : `<b class="${tone(sum.net)}">${money(sum.net)}</b>`}${sum.points.length > 1 ? "<i></i>" : ""}${sum.points.map((p) => `<b class="${tone(p.points)}">${sum.points.length > 1 ? `<small>${esc(p.market)}</small> ` : ""}${signed(p.points)} pts</b>`).join("")}</div><span class="muted">${facts([`${sum.count} trade${sum.count === 1 ? "" : "s"}`, `${sum.wins} won`, removed.length && `${removed.length} removed`, copied && `${money(sum.totalNet)} over all accounts`])}<br>${sum.fees ? `after about ${usd(sum.fees)} commission` : "no commission taken off"}</span></div>`
      : ""
  }${day.settings ? `<label class="pad check-row trade-show"><input type="checkbox" data-marks ${showsTrades(app.settings) ? "checked" : ""}> Show my trades on the charts</label>` : ""}${list.map(card).join("") || `<div class="pad hint-text">${esc(removed.length && day.status === "ok" ? "Nothing counts toward today: you removed every trade. They're below, to put back." : emptyNote(day))}</div>`}
  ${removed.length ? `<details class="del-box" ${open ? "open" : ""}><summary>Removed today (${removed.length})</summary><div class="del-list">${removed.map(back).join("")}<p class="hint-text pad">Not counted, and not on your charts. NinjaTrader still has them. Erased with the rest of the day.</p></div></details>` : ""}
  ${list.length && day.status !== "ok" ? `<div class="pad hint-text">${esc(emptyNote(day))}</div>` : ""}
  ${
    day.settings
      ? `<h4 class="pad" style="margin:0;padding-bottom:0">Settings</h4><div class="pad trade-set">
    <label class="field">Account<select data-s="account">${opt("", "First account in (a copied trade once)", s.account)}${[...new Set([...(day.accounts || []), ...(s.account ? [s.account] : [])])].map((a) => opt(a, a, s.account)).join("")}</select></label>
    <label class="field">Replay starts<select data-s="lead">${day.choices.lead.map((m) => opt(m, `${m} minutes before the entry`, s.lead)).join("")}</select></label>
    <label class="field">and runs on<select data-s="tail">${day.choices.tail.map((m) => opt(m, `${m} minutes after the exit`, s.tail)).join("")}</select></label>
    <label class="field">Erase everything<select data-s="erase">${opt("midnight", "At midnight", s.erase)}${opt("futures", "When the futures day ends (6 PM New York)", s.erase)}</select></label>
    <div class="field">Commission per contract, in and out<div class="trade-rates">${rateBox("mini", "Full size", "NQ", s)}${rateBox("micro", "Micros", "MNQ", s)}</div><small class="hint-text">An estimate: NinjaTrader's usual rate for each market, exchange fees included (${usd(roundTurn("NQ"))} for NQ, ${usd(roundTurn("MNQ"))} for MNQ, ${usd(roundTurn("GC"))} for GC). If yours is different, type it here. Empty means the usual rate.</small></div>
    <label class="check-row"><input type="checkbox" data-on ${s.on ? "checked" : ""}> Read my trades from NinjaTrader</label>
    <p class="hint-text">Erased ${esc(new Date(day.erasesAt).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }))}: download a replay before then to keep it. Trades stay on your own computers: nobody you let in sees them, and neither does the public link.</p></div>`
      : ""
  }`;
  if (removed.length) el.querySelector(".del-box").ontoggle = (e) => (open = e.target.open);
  const move = async (id, out) => {
    try {
      app.extras.day = await api.put("/api/trades/removed", { id, removed: out });
      app.extras.applyTrades();
      const now = dayTotals(app.extras.day.trades);
      const today = !now.count ? "Nothing counts toward today now." : now.net == null ? "" : `Today is now ${money(now.net)}.`;
      if (out) app.toast(`Removed. ${today}`, "", 8000, { label: "Undo", run: () => move(id, false) });
      else app.toast(`It's back. ${today}`);
    } catch (err) {
      app.toast(err.message, "err");
    }
    if (el.isConnected) renderTrades(side, app);
    else app.panels?.onTrades?.();
  };
  el.onclick = (e) => {
    const b = e.target.closest("[data-remove], [data-back]");
    if (b) {
      b.disabled = true;
      return move(b.dataset.back || b.closest("[data-trade]").dataset.trade, !b.dataset.back);
    }
    const id = e.target.closest("[data-replay]") && e.target.closest("[data-trade]")?.dataset.trade;
    if (id) app.openTradeReplay(id);
  };
  const put = async (patch) => {
    try {
      app.extras.day = await api.put("/api/trades", patch);
      app.extras.applyTrades();
    } catch (err) {
      app.toast(err.message, "err");
    }
    if (el.isConnected) renderTrades(side, app);
  };
  side.scrollTop = scrolled; // a trade that came in doesn't move the list you're reading
  el.onchange = (e) => {
    const k = e.target.dataset.s;
    if (k) return put({ [k]: ["lead", "tail"].includes(k) ? Number(e.target.value) : e.target.value });
    if (e.target.dataset.rate) return put({ [e.target.dataset.rate]: e.target.value === "" ? null : Number(e.target.value) });
    if ("on" in e.target.dataset) return put({ on: e.target.checked });
    if ("marks" in e.target.dataset) app.extras.showTrades(e.target.checked);
  };
}
