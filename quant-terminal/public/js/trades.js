// Today's trades (left panel): what NinjaTrader filled today, one line per trade however many
// accounts a copier put it on, with a replay of each. Erased at the end of the day.
import { api, esc, fmtPrice } from "./api.js";
import { legsOf, signed, money } from "../lib/trades.js";
import { showsTrades, timeText } from "./extras.js";

// The time zone the charts are in (Settings), so a time here is the one on the chart
export const zoneOf = (settings) => settings?.tz ?? (settings?.utc ? "UTC" : "");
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
  const done = list.filter((t) => !t.open);
  const sum = done.reduce((a, t) => a + (t.pnl || 0), 0),
    all = done.reduce((a, t) => a + (t.totalPnl || 0), 0),
    wins = done.filter((t) => t.pnl > 0).length;
  const copied = list.some((t) => t.accounts > 1);
  const zone = zoneOf(app.settings);
  const row = (name, cls, l, list, at) =>
    `<span class="leg-tag ${cls}">${name}</span>${
      l
        ? `<b title="${esc(list.map((f) => `${f.q} at ${fmtPrice(f.p)}, ${timeText(f.t, zone)}`).join("\n"))}">${fmtPrice(l.price)}</b><span>${timeText(at, zone)}</span><span class="muted">${l.act} ${l.qty}${l.fills > 1 ? " avg" : ""}</span>`
        : '<span class="muted leg-wait">Still open</span>'
    }`;
  const card = (t) => {
    const long = t.dir > 0;
    const { entry, exit } = legsOf(t);
    const ready = t.replay === "ready" || t.replay === "partial";
    return `<div class="card trade-card" data-trade="${esc(t.id)}">
      <div class="top"><span><b class="${long ? "up" : "down"}">${long ? "Long" : "Short"} ${t.qty}</b> <b>${esc(t.root)}</b>${t.sim ? ' <span class="sim-tag">SIM</span>' : ""}${t.accounts > 1 ? ` <span class="muted" title="The same trade on ${t.accounts} accounts">×${t.accounts}</span>` : ""}</span>
      <b class="${t.open ? "muted" : t.points >= 0 ? "up" : "down"}">${t.open ? "Open" : `${signed(t.points)} pts`}</b></div>
      <div class="legs">${row("Entry", "in", entry, t.entries, entry?.from)}${row("Exit", t.points == null ? "" : t.points >= 0 ? "win" : "loss", exit, t.exits, exit?.to)}</div>
      ${t.pnl == null ? "" : `<div class="sub">${money(t.pnl)}${t.exitTime ? ` · held ${lasted(t.exitTime - t.entryTime)}` : ""}${t.accounts > 1 && t.totalPnl != null ? ` · ${money(t.totalPnl)} on all ${t.accounts}` : ""}</div>`}
      <div class="row-flex"><button class="btn small ${ready ? "primary" : ""}" data-replay ${ready ? "" : "disabled"}>${ready ? "▶ Replay" : t.open ? "Replay when it ends" : t.replay === "none" ? "No candles for it" : "Getting its replay…"}</button></div>
    </div>`;
  };
  const opt = (v, label, cur) => `<option value="${esc(String(v))}" ${String(cur) === String(v) ? "selected" : ""}>${esc(label)}</option>`;
  el.innerHTML = `${
    done.length
      ? `<div class="pad trade-sum"><b class="${sum >= 0 ? "up" : "down"}">${money(sum)}</b><span class="muted">${done.length} trade${done.length === 1 ? "" : "s"} · ${wins} won${copied ? ` · ${money(all)} over all accounts` : ""}<br>before fees</span></div>`
      : ""
  }${day.settings ? `<label class="pad check-row trade-show"><input type="checkbox" data-marks ${showsTrades(app.settings) ? "checked" : ""}> Show my trades on the charts</label>` : ""}${list.map(card).join("") || `<div class="pad hint-text">${esc(emptyNote(day))}</div>`}
  ${list.length && day.status !== "ok" ? `<div class="pad hint-text">${esc(emptyNote(day))}</div>` : ""}
  ${
    day.settings
      ? `<h4 class="pad" style="margin:0;padding-bottom:0">Settings</h4><div class="pad trade-set">
    <label class="field">Account<select data-s="account">${opt("", "First account in (a copied trade once)", s.account)}${[...new Set([...(day.accounts || []), ...(s.account ? [s.account] : [])])].map((a) => opt(a, a, s.account)).join("")}</select></label>
    <label class="field">Replay starts<select data-s="lead">${day.choices.lead.map((m) => opt(m, `${m} minutes before the entry`, s.lead)).join("")}</select></label>
    <label class="field">and runs on<select data-s="tail">${day.choices.tail.map((m) => opt(m, `${m} minutes after the exit`, s.tail)).join("")}</select></label>
    <label class="field">Erase everything<select data-s="erase">${opt("midnight", "At midnight", s.erase)}${opt("futures", "When the futures day ends (6 PM New York)", s.erase)}</select></label>
    <label class="check-row"><input type="checkbox" data-on ${s.on ? "checked" : ""}> Read my trades from NinjaTrader</label>
    <p class="hint-text">Erased ${esc(new Date(day.erasesAt).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }))}: download a replay before then to keep it. Trades stay on your own computers: nobody you let in sees them, and neither does the public link.</p></div>`
      : ""
  }`;
  el.onclick = (e) => {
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
    if ("marks" in e.target.dataset) app.extras.showTrades(e.target.checked);
  };
}
