// The order ticket (left panel, once you've turned orders on at the PC): buys and sells through your
// own NinjaTrader, on the account you pick. The rules are the server's and NinjaTrader's add-on's
// (lib/orders.js, QtOrders); this page only asks. What it shows as open or working is always what
// NinjaTrader said a moment ago, never what this page thinks it sent.
import { api, esc, fmtPrice } from "./api.js";
import { money } from "../lib/trades.js";
import { contractOf, toTick } from "../lib/contracts.js";
import { showsTrades } from "./extras.js";

const newId = () => [...crypto.getRandomValues(new Uint8Array(18))].map((b) => b.toString(16).padStart(2, "0")).join("");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const local = {
  get: (k, d) => {
    try {
      return JSON.parse(localStorage.getItem(`qt-ticket-${k}`)) ?? d;
    } catch {
      return d;
    }
  },
  set: (k, v) => {
    try {
      localStorage.setItem(`qt-ticket-${k}`, JSON.stringify(v));
    } catch {
      /* private window */
    }
  },
};

// Why the buttons can't be pressed right now, or "" when they can.
export function whyNot({ state, account, pane, busy, lost }) {
  if (!state) return "Loading…";
  if (busy) return "Sending…";
  if (lost) return "The last order had no answer. Check NinjaTrader before sending another.";
  if (!state.answering) return state.error || "NinjaTrader isn't answering.";
  if (state.paused) return "New orders are paused.";
  if (!account) return "Pick an account.";
  if (!account.connected) return "This account isn't connected in NinjaTrader.";
  if (state.unsure?.some((x) => x.account === account.name || x.account === "*")) return "An earlier order had no answer. Check NinjaTrader first.";
  if (!pane) return "Open a chart first.";
  if (pane.replay) return "This chart is in replay. Go back to live first.";
  if (!/^CME:/.test(pane.cfg.symbol)) return "Orders are for CME futures only.";
  if (!state.quote || state.symbol !== pane.cfg.symbol) return "Loading this market…";
  if (!state.quote.live) return "No live price from NinjaTrader right now.";
  if (pane.provider !== "NinjaTrader") return "This chart is on delayed prices.";
  return "";
}

// A press's result in words.
export function outcome(p) {
  if (!p) return null;
  const o = p.order || {};
  if (p.state === "sending") return { tone: "", text: `${p.what}: sending…` };
  if (p.state === "refused") return { tone: "down", text: p.error || "Nothing was sent." };
  if (p.state === "unknown") return { tone: "warn", text: `${p.what}: no answer came back, so it may or may not be in. Look in NinjaTrader before doing anything else.` };
  if (o.state === "Rejected") return { tone: "down", text: `${p.what}: rejected. NinjaTrader's Log tab says why.` };
  if (o.state === "Cancelled") return { tone: "", text: `${p.what}: cancelled.` };
  if (o.state === "Filled") return { tone: "up", text: `${p.what}: filled at ${fmtPrice(o.avg)}.` };
  if (o.filled) return { tone: "", text: `${p.what}: ${o.filled} filled so far.` };
  return { tone: "", text: `${p.what}: sent${o.state ? `, ${o.state.toLowerCase()}` : ""}.` };
}

// The orders nobody heard back about, in words: which, on what account and when, also after a restart
// (the server keeps them). `skip`: the one the ticket already shows as its last order.
export function unsureText(list, skip = null) {
  const time = (at) => new Date(at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return (list || [])
    .filter((x) => x.id !== skip)
    .map((x) => (x.account === "*" ? `${x.what}, so an order may be in on any account.` : `${x.what} on ${x.account}, ${time(x.at)}: no answer came back, so it may or may not be in.`));
}

export function initDesk(app) {
  const D = { on: false, unlocked: false, here: false, state: null, account: local.get("account", ""), last: null, busy: false, lost: null, ui: null };
  let timer = null,
    asking = null;

  const accountNow = () => D.state?.accounts?.find((a) => a.name === D.account) || null;
  const pane = () => app.active;
  // The chosen account's position and orders, as lines on the charts of that market
  const share = () => {
    const a = D.unlocked && D.state?.answering ? accountNow() : null;
    app.extras.desk = a ? { positions: a.positions, orders: a.orders } : null;
    app.panes.forEach((p) => p.extras?.update());
  };
  D.refresh = () =>
    (asking ||= (async () => {
      const symbol = pane()?.cfg.symbol || "";
      try {
        const r = await api.get(`/api/orders?symbol=${encodeURIComponent(symbol)}`);
        const was = D.on;
        Object.assign(D, { on: !!r.on, unlocked: !!r.unlocked, here: !!r.here });
        D.state = r.unlocked ? { ...r, symbol } : null;
        if (D.state?.accounts?.length && !accountNow()) D.account = (D.state.accounts.find((a) => a.sim) || { name: "" }).name; // never a real one by itself
        const s = D.last && r.sent?.find((x) => x.id === D.last.id);
        if (s) D.last = { ...D.last, state: "sent", order: s };
        if (was !== D.on) document.body.classList.toggle("orders-on", D.on);
      } catch (e) {
        if (e.status === 403 || e.status === 401) Object.assign(D, { on: false, unlocked: false, state: null });
        else if (D.state) D.state = { ...D.state, answering: false, error: "Quant Terminal isn't answering on the PC." };
        document.body.classList.toggle("orders-on", D.on);
      }
      share();
      D.ui?.update();
    })().finally(() => (asking = null)));
  const loop = async () => {
    clearTimeout(timer);
    try {
      if (D.unlocked && !document.hidden) await D.refresh();
    } catch (e) {
      console.error(e); // whatever went wrong with one look, the next one still comes
    }
    clearTimeout(timer);
    timer = setTimeout(loop, D.ui ? 1000 : 3000);
  };
  D.start = async () => {
    if (!app.me?.owner || app.copy === "cloud") return;
    await D.refresh();
    loop();
  };
  // back on the screen (a phone's app stays open for days): orders turned on or off meanwhile show too
  document.addEventListener("visibilitychange", () => !document.hidden && timer && (D.unlocked ? loop() : D.refresh()));

  // One press, one order. The buttons wait for its answer; nothing is ever sent again by itself.
  D.press = async (side, { qty, type, price, atm }) => {
    if (D.busy || D.lost) return;
    const p = pane(),
      a = accountNow();
    const stop = whyNot({ state: D.state, account: a, pane: p, busy: false, lost: null });
    if (stop) return;
    const id = newId();
    const what = `${side === "B" ? "Buy" : "Sell"} ${qty} ${D.state.quote.instrument} ${type}${type === "market" ? "" : ` ${fmtPrice(price)}`}`;
    D.busy = true;
    D.last = { id, what, state: "sending", account: a.name };
    D.ui?.update();
    try {
      const r = await api.post("/api/orders/place", { id, stamp: D.state.stamp, account: a.name, symbol: p.cfg.symbol, instrument: D.state.quote.instrument, side, type, qty, price: type === "market" ? undefined : price, atm: atm || undefined, seen: p.bars.at(-1)?.close });
      D.last = { ...r, what };
    } catch (e) {
      if (e.status >= 400 && e.status < 500) D.last = { ...D.last, state: "refused", error: e.message };
      else {
        // The answer was lost between here and the PC. Ask what became of it; never send it again.
        D.last = { ...D.last, state: "unknown" };
        D.lost = id;
        D.ui?.update();
        for (let i = 0; i < 6 && D.lost; i++) {
          await wait(i ? 2500 : 7000); // by then a late one would be refused
          const r = await api.get(`/api/orders/pressed?id=${id}`).catch(() => null);
          if (!r || r.state === "sending") continue;
          D.last = r.state === "never" ? { ...D.last, state: "refused", error: `${what}: it never reached the PC. Nothing was sent.` } : { ...r, what };
          D.lost = null;
        }
      }
    }
    D.busy = false;
    D.ui?.update();
    D.refresh();
  };
  // `ids`: the ones the ticket was showing when you pressed, so one that came up meanwhile still waits
  D.checked = async (ids = []) => {
    for (const x of (D.state?.unsure || []).filter((x) => ids.includes(x.id) || x.id === D.last?.id)) await api.post("/api/orders/checked", { id: x.id }).catch(() => {});
    D.lost = null;
    if (D.last?.state === "unknown") D.last = null;
    D.refresh();
  };
  const act = async (url, body) => {
    let r = null;
    try {
      r = await api.post(url, body);
    } catch (e) {
      app.toast(e.message, "err", 12000);
      if (e.status === 403) D.unlocked = false;
    }
    await wait(250);
    D.refresh();
    return r;
  };
  D.cancel = (ref) => act("/api/orders/cancel", { account: D.account, ref });
  D.flatten = async (all) => {
    const account = D.account;
    const r = await act("/api/orders/flatten", { account, ...(all ? { all: true } : { symbol: pane()?.cfg.symbol }) });
    if (r?.asked === 0) app.toast(`Nothing was open or working${all ? "" : " in this market"} on ${account}.`);
  };
  D.pause = (on) => act("/api/orders/pause", { on });
  D.lock = async () => {
    await act("/api/orders/lock");
    D.ui && renderTicket(D.ui.side, app);
  };
  return D;
}

// ---------- the panel ----------
export function renderTicket(side, app) {
  const D = app.desk;
  D.ui = null;
  const el = document.createElement("div");
  el.className = "ticket";
  side.replaceChildren(el);
  if (!D.on) {
    el.innerHTML = `<div class="pad hint-text">Placing orders is off. Turn it on at the PC: Settings > Placing orders.</div>`;
    return;
  }
  if (!D.unlocked) {
    el.innerHTML = `<form class="pad tk-lock"><p>Your password unlocks orders on this device for 12 hours.</p><input class="in" type="password" autocomplete="current-password" placeholder="Your Quant Terminal password" aria-label="Password"><button class="btn primary">Unlock</button><p class="down" data-err></p></form>`;
    el.querySelector("form").onsubmit = async (e) => {
      e.preventDefault();
      const input = el.querySelector("input");
      try {
        await api.post("/api/orders/unlock", { password: input.value });
        await D.refresh();
        renderTicket(side, app);
      } catch (err) {
        el.querySelector("[data-err]").textContent = err.message;
      }
      input.value = "";
    };
    return;
  }
  const form = { qty: 1, type: "market", price: null, atm: local.get("atm", ""), armed: null };
  el.innerHTML = `
    <div class="tk-kind" data-kind></div>
    <div class="pad">
      <label class="field">Account<select class="in" data-account></select></label>
      <div class="tk-market"><b data-market></b><span data-price></span></div>
      <div class="tk-types" role="group" aria-label="Order type"><button type="button" data-type="market">Market</button><button type="button" data-type="limit">Limit</button><button type="button" data-type="stop">Stop</button></div>
      <div class="tk-row" data-pricerow><span>Price</span><button type="button" class="btn" data-tick="-1" aria-label="Lower">−</button><input class="in" data-orderprice inputmode="decimal"><button type="button" class="btn" data-tick="1" aria-label="Higher">+</button></div>
      <div class="tk-row"><span>Contracts</span><button type="button" class="btn" data-qty="-1" aria-label="Fewer">−</button><input class="in" data-qtybox inputmode="numeric" value="1"><button type="button" class="btn" data-qty="1" aria-label="More">+</button></div>
      <label class="field">Stop and target (your ATM strategies in NinjaTrader)<select class="in" data-atm></select></label>
      <p class="hint-text" data-nostop>No stop is placed with this order.</p>
      <div class="tk-go"><button type="button" class="tk-buy" data-side="B"></button><button type="button" class="tk-sell" data-side="S"></button></div>
      <p class="tk-why" data-why></p>
      <div class="tk-last" data-last></div>
    </div>
    <div class="tk-open" data-open></div>
    <div class="pad tk-flat"><button type="button" class="btn danger" data-flat></button><button type="button" class="btn" data-flatall>Flatten everything</button></div>
    <div class="pad tk-more"><button type="button" class="btn small" data-pause></button><button type="button" class="btn small" data-lock>Lock on this device</button>
      <label class="check-row"><input type="checkbox" data-marks> Show my position, orders and trades on the charts</label>
      <label class="check-row" data-askrow><input type="checkbox" data-ask> Ask before each real-money order</label></div>`;
  const $ = (s) => el.querySelector(s);
  const acc = () => D.state?.accounts?.find((a) => a.name === D.account) || null;
  const tick = () => D.state?.quote?.tick || contractOf(app.active?.cfg.symbol)?.tick || 0.25;
  const ask = () => local.get("ask", true) !== false;
  let armTimer = null;
  const disarm = () => {
    clearTimeout(armTimer);
    form.armed = null;
  };
  const text = (node, t) => node.textContent !== t && (node.textContent = t);
  const options = (sel, html) => sel.dataset.html !== html && document.activeElement !== sel && ((sel.innerHTML = html), (sel.dataset.html = html));

  const update = () => {
    if (!el.isConnected) return void (D.ui = null);
    if (!D.on || !D.unlocked) return renderTicket(side, app);
    const st = D.state,
      a = acc(),
      real = !!a && !a.sim,
      q = st?.quote;
    const kind = $("[data-kind]");
    kind.className = `tk-kind ${a ? (real ? "real" : "sim") : ""}`;
    text(kind, `${st?.demo ? "PRACTICE DATA · " : ""}${a ? (real ? "REAL MONEY" : "SIMULATION") : "No account picked"}`);
    el.classList.toggle("is-real", real);
    options($("[data-account]"), `${a ? "" : '<option value="">Pick an account</option>'}${(st?.accounts || []).map((x) => `<option value="${esc(x.name)}" ${x.name === D.account ? "selected" : ""}>${x.sim ? "SIM" : "REAL"} · ${esc(x.name)}</option>`).join("")}`);
    text($("[data-market]"), q?.instrument || "");
    text($("[data-price]"), q?.last ? fmtPrice(q.last) : "");
    el.querySelectorAll("[data-type]").forEach((b) => b.classList.toggle("active", b.dataset.type === form.type));
    $("[data-pricerow]").hidden = form.type === "market";
    options($("[data-atm]"), `<option value="">None</option>${(st?.atms || []).map((t) => `<option ${t === form.atm ? "selected" : ""}>${esc(t)}</option>`).join("")}`);
    if (st?.atms && form.atm && !st.atms.includes(form.atm)) form.atm = "";
    $("[data-nostop]").hidden = !!form.atm;
    const why = whyNot({ state: st, account: a, pane: app.active, busy: D.busy, lost: D.lost });
    const over = a && form.qty > a.max ? `Your limit on this account is ${a.max}.` : "";
    const noPrice = form.type !== "market" && !(form.price > 0) ? "Give a price." : "";
    text($("[data-why]"), why || over || noPrice);
    for (const b of el.querySelectorAll("[data-side]")) {
      const buy = b.dataset.side === "B";
      b.disabled = !!(why || over || noPrice);
      if (b.disabled && form.armed === b.dataset.side) disarm();
      const line = `${buy ? "Buy" : "Sell"} ${form.qty}${form.type === "market" ? "" : ` ${form.type} ${form.price > 0 ? fmtPrice(form.price) : ""}`}`;
      b.classList.toggle("armed", form.armed === b.dataset.side);
      text(b, form.armed === b.dataset.side ? `Press again: ${line}, real money` : line);
    }
    // another account's last order isn't this one's, unless nobody knows what became of it
    const last = outcome(D.last && (D.last.account === D.account || D.last.state === "unknown") ? D.last : null),
      lastEl = $("[data-last]");
    lastEl.className = `tk-last ${st?.unsure?.length ? "warn" : last?.tone || ""}`;
    const unsure = D.lost || st?.unsure?.length;
    const waiting = unsureText(st?.unsure, last ? D.last?.id : null);
    lastEl.dataset.ids = JSON.stringify((st?.unsure || []).map((x) => x.id));
    const html = `${[last?.text, ...waiting].filter(Boolean).map((t) => `<p>${esc(t)}</p>`).join("")}${waiting.length ? "<p>Look in NinjaTrader before doing anything else.</p>" : ""}${unsure ? ' <button type="button" class="btn small" data-checked>I\'ve checked NinjaTrader</button>' : ""}`;
    if (lastEl.dataset.html !== html) ((lastEl.innerHTML = html), (lastEl.dataset.html = html));
    const open = a
      ? [
          ...a.positions.map((p) => `<div class="card"><div class="top"><b class="${p.qty > 0 ? "up" : "down"}">${p.qty > 0 ? "Long" : "Short"} ${Math.abs(p.qty)}</b> <span>${esc(p.instrument)}</span><b class="${(p.pnl || 0) >= 0 ? "up" : "down"}">${money(p.pnl)}</b></div><div class="sub">at ${fmtPrice(p.avg)}</div></div>`),
          ...a.orders.map((o) => `<div class="card"><div class="top"><span><b class="${o.side === "B" ? "up" : "down"}">${o.side === "B" ? "Buy" : "Sell"} ${o.qty - o.filled}</b> ${esc(o.instrument)}</span><button type="button" class="btn small" data-cancel="${esc(o.ref)}">Cancel</button></div><div class="sub">${esc(o.type.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase())} ${fmtPrice(o.stop || o.limit)} · ${esc(o.state.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase())}</div></div>`),
        ].join("") || (st?.answering ? '<div class="pad hint-text">Flat, no working orders.</div>' : "")
      : "";
    const openEl = $("[data-open]");
    if (openEl.dataset.html !== open) ((openEl.innerHTML = open), (openEl.dataset.html = open));
    // NQ: every contract month of it. On a chart of one contract, that contract only.
    const sym = app.active?.cfg.symbol || "";
    const market = /1!$/.test(sym) ? sym.replace(/^CME:|1!$/g, "") : q?.instrument || sym.replace(/^CME:/, "");
    text($("[data-flat]"), `Flatten ${market} and cancel its orders`);
    $("[data-flat]").disabled = $("[data-flatall]").disabled = !a;
    text($("[data-pause]"), st?.paused ? "Allow new orders again" : "Pause new orders");
    $("[data-askrow]").hidden = !st?.accounts?.some((x) => !x.sim);
    $("[data-ask]").checked = ask();
    $("[data-marks]").checked = showsTrades(app.settings);
  };
  D.ui = { update, side };
  const setQty = (n) => {
    form.qty = Math.max(1, Math.min(100, Math.floor(n) || 1));
    $("[data-qtybox]").value = form.qty;
    disarm();
    update();
  };
  const setPrice = (v) => {
    form.price = v > 0 ? Number(toTick(v, tick()).toFixed(8)) : null;
    $("[data-orderprice]").value = form.price ?? "";
    disarm();
    update();
  };
  el.onclick = (e) => {
    const b = e.target.closest("button");
    if (!b || b.disabled) return;
    const d = b.dataset;
    if (d.type) {
      form.type = d.type;
      if (d.type !== "market" && !form.price && D.state?.quote?.last) return setPrice(D.state.quote.last);
      disarm();
      return update();
    }
    if (d.qty) return setQty(form.qty + Number(d.qty));
    if (d.tick) return setPrice((form.price || D.state?.quote?.last || 0) + Number(d.tick) * tick());
    if (d.side) {
      if (e.detail > 1) return; // the second click of a double click isn't another order
      if (!acc()?.sim && ask() && form.armed !== d.side) {
        disarm();
        form.armed = d.side;
        armTimer = setTimeout(() => (disarm(), update()), 4000);
        return update();
      }
      disarm();
      return D.press(d.side, { ...form });
    }
    if (d.cancel) return ((b.disabled = true), D.cancel(d.cancel));
    if ("flat" in d) return D.flatten(false);
    if ("flatall" in d) return D.flatten(true);
    if ("pause" in d) return D.pause(!D.state?.paused);
    if ("lock" in d) return D.lock();
    if ("checked" in d) return D.checked(JSON.parse($("[data-last]").dataset.ids || "[]"));
  };
  $("[data-account]").onchange = (e) => {
    D.account = e.target.value;
    local.set("account", D.account);
    disarm();
    e.target.blur();
    D.refresh();
    update();
  };
  $("[data-atm]").onchange = (e) => {
    form.atm = e.target.value;
    local.set("atm", form.atm);
    disarm();
    e.target.blur();
    update();
  };
  $("[data-qtybox]").onchange = (e) => setQty(Number(e.target.value));
  $("[data-orderprice]").onchange = (e) => setPrice(Number(String(e.target.value).replace(/,/g, "")));
  $("[data-ask]").onchange = (e) => local.set("ask", e.target.checked);
  $("[data-marks]").onchange = (e) => app.extras.showTrades(e.target.checked);
  update();
  D.refresh();
}

// ---------- turning it on (at the PC) ----------
export async function openOrderSetup(app) {
  let d;
  try {
    d = await api.get("/api/orders/setup");
  } catch (e) {
    return app.toast(e.message, "err", 15000);
  }
  if (!d.ownerReady) return app.toast("Set your name and password first: Settings > People and sign-in.", "err", 10000);
  const now = new Map(d.now.map((a) => [a.name, a]));
  const row = (a) => `<label class="os-row"><input type="checkbox" data-name="${esc(a.name)}" data-sim="${a.sim ? 1 : 0}" ${now.has(a.name) ? "checked" : ""}><span>${esc(a.name)}</span><input class="in" type="number" min="1" max="100" value="${now.get(a.name)?.max || 1}" aria-label="Most contracts on ${esc(a.name)}"></label>`;
  const sims = d.accounts.filter((a) => a.sim),
    real = d.accounts.filter((a) => !a.sim);
  const card = app.modal(
    "Placing orders",
    `<p>Tick the accounts you want to trade from the charts, and the most contracts each may hold in one market. Everything else stays untouched.</p>
    <h4>Simulation</h4><div class="os-list">${sims.map(row).join("") || '<p class="hint-text">NinjaTrader shows none.</p>'}</div>
    <h4 class="down">Real money</h4>
    <div class="os-warn"><p><b>If your trade copier follows an account you tick, one order here can go to every account it copies to.</b></p><p>Accounts from prop firms count as real here, evaluation ones too. Go through the simulation checklist first (ninjatrader/ORDERS.md).</p></div>
    <div class="os-list">${real.map(row).join("") || '<p class="hint-text">NinjaTrader shows none right now.</p>'}</div>
    <label class="check-row" data-understoodrow hidden><input type="checkbox" data-understood> I understand that these orders are real, and that my copier may copy them.</label>
    <label class="field">Your Quant Terminal password<input class="in" type="password" autocomplete="current-password" data-pw></label><p class="down" data-err></p>`,
    { foot: `${app.desk.on ? '<button class="btn danger" data-off>Turn orders off</button>' : ""}<button class="btn primary" data-ok>${app.desk.on ? "Save" : "Turn on"}</button>` },
  );
  const picked = () =>
    [...card.querySelectorAll(".os-row")]
      .filter((r) => r.querySelector("[data-name]").checked)
      .map((r) => {
        const c = r.querySelector("[data-name]");
        return { name: c.dataset.name, live: c.dataset.sim !== "1", max: Number(r.querySelector("[type=number]").value) };
      });
  const row2 = card.querySelector("[data-understoodrow]");
  const show = () => (row2.hidden = !picked().some((a) => a.live));
  card.querySelector(".modal-body").addEventListener("change", show);
  show();
  const after = async (msg) => {
    await app.desk.refresh();
    app.closeModal();
    app.toast(msg);
    app.panels?.onOrders?.();
  };
  card.querySelector("[data-ok]").onclick = async () => {
    try {
      await api.put("/api/orders/setup", { accounts: picked(), password: card.querySelector("[data-pw]").value, understood: card.querySelector("[data-understood]").checked });
      await after("Placing orders is on. The ticket is in the icons on the left.");
    } catch (e) {
      card.querySelector("[data-err]").textContent = e.message;
    }
  };
  card.querySelector("[data-off]")?.addEventListener("click", async () => {
    await api.post("/api/orders/off").catch((e) => app.toast(e.message, "err"));
    await after("Placing orders is off.");
  });
}
