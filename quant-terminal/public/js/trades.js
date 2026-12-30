// Today's trades (left panel): what NinjaTrader filled today, one line per trade however many
// accounts a copier put it on, with a replay of each. One you remove (an experiment, one that
// wasn't copied) no longer counts, and waits under "Removed today". Erased at the end of the day.
import { api, esc, fmtPrice } from "./api.js";
import { signed, money, dayTotal } from "../lib/trades.js";

const clock = (ms) => new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
export function lasted(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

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
  const { count, won, sum, all } = dayTotal(list);
  const copied = list.some((t) => t.accounts > 1);
  const what = (t) => `<b class="${t.dir > 0 ? "up" : "down"}">${t.dir > 0 ? "Long" : "Short"} ${t.qty}</b> <b>${esc(t.root)}</b>${t.sim ? ' <span class="sim-tag">SIM</span>' : ""}${t.accounts > 1 ? ` <span class="muted" title="The same trade on ${t.accounts} accounts">×${t.accounts}</span>` : ""}`;
  const back = (t) => `<div class="del-row"><div><span class="what">${what(t)}</span><span>${clock(t.entryTime)} · ${t.open ? "still open" : t.pnl != null ? money(t.pnl) : `${signed(t.points)} pts`}</span></div><button class="btn" data-back="${esc(t.id)}">Put back</button></div>`;
  const card = (t) => {
    const ready = t.replay === "ready" || t.replay === "partial";
    return `<div class="card trade-card" data-trade="${esc(t.id)}">
      <div class="top"><span>${what(t)}</span>
      <b class="${t.open ? "muted" : t.points >= 0 ? "up" : "down"}">${t.open ? "Open" : `${signed(t.points)} pts`}</b></div>
      <div class="sub">${clock(t.entryTime)}${t.exitTime ? ` to ${clock(t.exitTime)} · ${lasted(t.exitTime - t.entryTime)}` : ""} · ${fmtPrice(t.entry)}${t.exit != null ? ` → ${fmtPrice(t.exit)}` : ""}</div>
      ${t.pnl == null ? "" : `<div class="sub">${money(t.pnl)}${t.accounts > 1 && t.totalPnl != null ? ` · ${money(t.totalPnl)} on all ${t.accounts}` : ""}</div>`}
      <div class="row-flex"><button class="btn small ${ready ? "primary" : ""}" data-replay ${ready ? "" : "disabled"}>${ready ? "▶ Replay" : t.open ? "Replay when it ends" : t.replay === "none" ? "No candles for it" : "Getting its replay…"}</button><button class="btn small" data-remove title="Take it out of today's list and total. You can put it back.">Remove</button></div>
    </div>`;
  };
  const opt = (v, label, cur) => `<option value="${esc(String(v))}" ${String(cur) === String(v) ? "selected" : ""}>${esc(label)}</option>`;
  el.innerHTML = `${
    count
      ? `<div class="pad trade-sum"><b class="${sum >= 0 ? "up" : "down"}">${money(sum)}</b><span class="muted">${count} trade${count === 1 ? "" : "s"} · ${won} won${removed.length ? ` · ${removed.length} removed` : ""}${copied ? ` · <i>${money(all)}</i> over all accounts` : ""}<br>before fees</span></div>`
      : ""
  }${list.map(card).join("") || `<div class="pad hint-text">${esc(removed.length && day.status === "ok" ? "Nothing counts toward today: you removed every trade. They're below, to put back." : emptyNote(day))}</div>`}
  ${removed.length ? `<details class="del-box" ${open ? "open" : ""}><summary>Removed today (${removed.length})</summary><div class="del-list">${removed.map(back).join("")}<p class="hint-text pad">Not counted, and not on your charts. NinjaTrader still has them. Erased with the rest of the day.</p></div></details>` : ""}
  ${list.length && day.status !== "ok" ? `<div class="pad hint-text">${esc(emptyNote(day))}</div>` : ""}
  ${
    day.settings
      ? `<h4 class="pad" style="margin:0;padding-bottom:0">Settings</h4><div class="pad trade-set">
    <label class="field">Account<select data-s="account">${opt("", "First account in (a copied trade once)", s.account)}${[...new Set([...(day.accounts || []), ...(s.account ? [s.account] : [])])].map((a) => opt(a, a, s.account)).join("")}</select></label>
    <label class="field">Replay starts<select data-s="lead">${day.choices.lead.map((m) => opt(m, `${m} minutes before the entry`, s.lead)).join("")}</select></label>
    <label class="field">and runs on<select data-s="tail">${day.choices.tail.map((m) => opt(m, `${m} minutes after the exit`, s.tail)).join("")}</select></label>
    <label class="field">Erase everything<select data-s="erase">${opt("midnight", "At midnight", s.erase)}${opt("futures", "When the futures day ends (6 PM New York)", s.erase)}</select></label>
    <label class="check-row"><input type="checkbox" data-marks ${app.settings.tradeMarks === false ? "" : "checked"}> Show my trades on the charts</label>
    <label class="check-row"><input type="checkbox" data-on ${s.on ? "checked" : ""}> Read my trades from NinjaTrader</label>
    <p class="hint-text">Erased ${esc(new Date(day.erasesAt).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }))}: download a replay before then to keep it. Trades stay on your own computers: nobody you let in sees them, and neither does the public link.</p></div>`
      : ""
  }`;
  if (removed.length) el.querySelector(".del-box").ontoggle = (e) => (open = e.target.open);
  const move = async (id, out) => {
    try {
      app.extras.day = await api.put("/api/trades/removed", { id, removed: out });
      app.extras.applyTrades();
      const now = dayTotal(app.extras.day.trades);
      const today = now.count ? `Today is now ${money(now.sum)}.` : "Nothing counts toward today now.";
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
    if ("on" in e.target.dataset) return put({ on: e.target.checked });
    if ("marks" in e.target.dataset) {
      app.settings.tradeMarks = e.target.checked;
      app.persist();
      app.extras.applyTrades();
    }
  };
}
