// What scripts/screens.js looks at: each scene is a size, and what to press and check there.
const PHONE = { width: 390, height: 844, touch: true };
const SMALL = { width: 360, height: 640, touch: true };
const PHONE_SIDE = { width: 844, height: 390, touch: true };
const TABLET = { width: 820, height: 1180, touch: true };
const PC = { width: 1600, height: 900, touch: false };
const TAB = (t) => `#phoneTabs [data-tab="${t}"]`;
const PW = "screens-pass-1";

const ok = (v, what) => {
  if (!v) throw new Error(what);
};
// nothing wider than the screen, and every tab a finger can hit
async function fits(page) {
  const r = await page.js(`(() => {
    const wide = [...document.querySelectorAll("#phoneTop, #phoneBar, #phoneTabs, .side, .ps-card, .modal-card, .side .btn, #phoneBar button, .pt-pill, .wl-prow, .al-row, .ph-row")].filter((e) => { const r = e.getBoundingClientRect(); return r.width && getComputedStyle(e).visibility !== "hidden" && (r.right > innerWidth + 1 || r.left < -1); }).map((e) => e.id || e.className);
    const small = [...document.querySelectorAll("#phoneBar button, #phoneTabs button")].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.width < 40 || r.height < 38); }).map((e) => e.dataset.pb || e.dataset.tab);
    return { wide, small, scroll: document.scrollingElement.scrollWidth - innerWidth };
  })()`);
  ok(!r.wide.length, `off the side of the screen: ${r.wide.join(", ")}`);
  ok(!r.small.length, `too small to press: ${r.small.join(", ")}`);
  ok(r.scroll <= 0, `the page scrolls sideways by ${r.scroll}`);
}
const visiblePanes = (page) => page.js(`[...document.querySelectorAll(".pane")].filter((e) => getComputedStyle(e).visibility === "visible").length`);
// labels on the charts: none of the full ones on another
const noOverlap = async (page) => {
  const r = await page.js(`(() => { const out = []; for (const p of window.app.panes) { if (getComputedStyle(p.el).visibility === "hidden") continue; const b = p.labels.placed.filter((x) => x.mode === "full"); for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) { const m = b[i].box, n = b[j].box; if (m.x < n.x + n.w && n.x < m.x + m.w && m.y < n.y + n.h && n.y < m.y + m.h) out.push(p.cfg.tf + ": " + b[i].c.text + " / " + b[j].c.text); } } return out; })()`);
  ok(!r.length, `labels on top of each other: ${r.slice(0, 5).join("; ")}`);
};
// The Replay button of one finished trade: the newest that ended ten minutes ago or more, once its replay
// is ready. (One that ended just now has no candles after it yet, so there's little to trim.) By its id,
// as others get their replays ready while the list is being swiped.
async function replayButton(page) {
  await page.until(`window.app.extras?.day?.trades?.some((t) => t.exitTime) && document.querySelector("[data-replay]")`, 20000, "a finished trade");
  const id = await page.js(`(() => { const done = window.app.extras.day.trades.filter((t) => t.exitTime); return (done.filter((t) => t.exitTime < Date.now() - 600000).at(-1) || done.at(-1)).id; })()`);
  const button = `[data-trade="${id}"] [data-replay]`;
  await page.until(`document.querySelector(${JSON.stringify(button + ":not([disabled])")})`, 60000, "its replay ready");
  return button;
}
// The public link on a phone whose browser once said no to looking on your local network: over the
// internet it says it isn't on Tailscale; with Tailscale on it's off to the PC's link by itself.
async function goesPrivate({ page, wait, url, cloud, shot }) {
  const set = await page.js(`fetch("/api/people/owner", { method: "PUT", headers: { "Content-Type": "application/json", "x-qt": "1" }, body: JSON.stringify({ name: "Me", password: "${PW}" }) }).then((r) => r.status)`);
  ok(set === 200, `the name and password weren't taken (${set})`);
  const signIn = `fetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json", "x-qt": "1" }, body: JSON.stringify({ name: "Me", password: "${PW}" }) }).then((r) => r.ok)`;
  await page.allow("local-network", "denied", cloud.url);
  await page.go(`${cloud.url}/login.html`);
  await page.until(`location.origin === "${cloud.url}" && document.querySelector("#signIn")`, 8000, "the sign-in page");
  let signed = false; // (the cloud copy takes the name and password from the PC a moment later)
  for (let i = 0; i < 30 && !signed; i++) if (!(signed = await page.js(signIn))) await wait(500);
  ok(signed, "signing in on the public link didn't work");
  await page.go(cloud.url);
  await page.until(`window.app?.copy === "cloud" && window.app.me?.owner`, 20000, "the public link");
  await wait(2500);
  ok((await page.js("location.origin")) === cloud.url, "it left for the private link over the internet");
  await page.press("#bridgeBtn");
  await page.until(`[...document.querySelectorAll(".toast")].some((e) => /not through Tailscale/.test(e.textContent))`, 8000, "why it stays on the public link");
  await shot("phone-goes-private-why");
  cloud.tailscale = true; // turned on, and back to the page
  await wait(3000);
  await page.js(`window.app.preferPrivate()`);
  await page.until(`location.origin === "${url}" && window.app?.copy === "pc"`, 15000, "the PC's link by itself");
  await page.until("document.querySelectorAll('.pane canvas').length > 0 && !document.querySelector('.pane-msg:not(.hidden)')", 25000, "the charts there");
  await page.until(`/^PRI/.test(document.querySelector("#bridgeBtn").textContent.trim())`, 8000, "PRI on the button");
  await wait(1200);
  await fits(page);
  await shot();
}
// A trade's replay: the chart is really there, and both the entry and the exit are tagged on it
async function replayed(page, wait, shot, name) {
  const button = await replayButton(page);
  await reach(page, button);
  await page.press(button);
  await page.until(`document.querySelector(".rp-stage canvas")`, 8000, "the replay's chart");
  await wait(700);
  ok(await page.js(`getComputedStyle(document.querySelector(".rp-stage .pane")).visibility === "visible"`), "the replay's chart is hidden");
  await page.press('[data-r="exit"]');
  await wait(400);
  ok(await page.js(`(() => { const e = document.elementFromPoint(...(() => { const r = document.querySelector('[data-r="play"]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()); return !!e?.closest('[data-r="play"]'); })()`), "the Play button is out of view");
  await fits(page);
  await shot(name);
  await page.press(".modal-head [data-close]");
  await wait(200);
}
// signed in, with orders turned on for the demo bridge's made-up accounts
async function withOrders({ url, page, wait }) {
  await page.go(url);
  await wait(1500);
  const status = await page.js(`(async () => {
    const send = async (m, u, b) => (await fetch(u, { method: m, headers: { "x-qt": "1", "Content-Type": "application/json" }, body: JSON.stringify(b) })).status;
    const me = await (await fetch("/api/me")).json();
    if (!me.signInNeeded) await send("PUT", "/api/people/owner", { name: "Me", password: "${PW}" });
    await send("POST", "/api/login", { name: "Me", password: "${PW}" });
    return send("PUT", "/api/orders/setup", { accounts: [{ name: "Sim101", max: 3 }], password: "${PW}" });
  })()`);
  ok(status === 200, `turning orders on for the made-up account answered ${status}`);
}

// Full screen: the charts alone, over the whole screen, and everything back as it was
async function fullScreen({ page, wait, shot }, name) {
  const pc = name === "pc";
  const box = (sel) => page.js(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; })()`);
  const seen = async () => ({ bars: await page.has(pc ? ".topbar" : "#phoneTop"), tabs: await page.has(pc ? ".tabstrip" : "#phoneTabs"), side: await page.has(".side"), out: await page.has("#fullExit") });
  if (pc) await page.js(`window.app.panels.openSide("watchlist")`);
  await wait(500);
  const [was, wasSeen] = [await box("#grid"), JSON.stringify(await seen())];
  await fits(page);
  await shot(`${name}-full-button`);
  await page.press(pc ? "#fullBtn" : '[data-pb="full"]');
  await wait(900);
  const size = await page.js(`[innerWidth, innerHeight]`);
  ok(String(await box("#grid")) === String([0, 0, ...size]), `the charts are at ${await box("#grid")} on a screen of ${size}`);
  ok(JSON.stringify(await seen()) === JSON.stringify({ bars: false, tabs: false, side: false, out: true }), `still in view: ${JSON.stringify(await seen())}`);
  ok(await page.js(`!!document.fullscreenElement`), "the browser didn't go full screen");
  if (pc) {
    // the mouse off the charts: the candle you point at shows all its labels, also one on another
    const at = await page.at("#fullExit");
    await page.hover(at.x, at.y);
    await wait(400);
    ok(await page.js(`window.app.panes.every((p) => p.focusX() == null)`), "a chart still shows what the mouse pointed at before it left");
  }
  await noOverlap(page);
  // what the chart says at its top left is all there, also the longest warning
  if (!pc) {
    const cut = `[...document.querySelectorAll(".pane.active .legend .row")].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.innerText)`;
    ok(!(await page.js(cut)).length, `cut off: ${await page.js(cut)}`);
    ok(await page.js(`(() => { const t = document.querySelector(".pane.active .legend .closed-tag, .pane.active .legend .guard-tag"); if (!t) return true; const was = t.textContent; t.textContent = "prices 38 min old · alerts wait"; const r = !${cut}.length && t.getBoundingClientRect().right < document.querySelector("#fullExit").getBoundingClientRect().left; t.textContent = was; return r; })()`), "a warning is cut off");
  }
  await shot(`${name}-full-screen`);
  // a page opened from there has its way back
  await page.js(`window.app.panels.openSide("alerts")`);
  await wait(500);
  ok(await page.has(".side"), "a page can't be opened");
  await page.press(pc ? "#sideClose" : TAB("chart"));
  await wait(300);
  await page.press("#fullExit");
  await wait(900);
  ok(!(await page.js(`!!document.fullscreenElement`)), "the browser stayed full screen");
  ok(JSON.stringify(await seen()) === wasSeen, `not back as it was: ${JSON.stringify(await seen())}`);
  ok(String(await box("#grid")) === String(was), `the charts are at ${await box("#grid")}, not ${was}`);
  // left the browser's own way (Escape, a phone's Back): the rest is back too
  await page.press(pc ? "#fullBtn" : '[data-pb="full"]');
  await wait(600);
  await page.js(`document.exitFullscreen()`);
  await wait(600);
  ok(JSON.stringify(await seen()) === wasSeen, "the rows didn't come back with the browser's own way out");
  // a browser that doesn't let a page do it (an iPhone's Safari): the charts have the whole page
  await page.js(`(() => { document.documentElement.requestFullscreen = undefined; document.documentElement.webkitRequestFullscreen = undefined; })()`);
  await page.press(pc ? "#fullBtn" : '[data-pb="full"]');
  await wait(600);
  ok((await box("#grid"))[1] === 0 && !(await seen()).bars, "the charts don't have the whole page without it");
  if (!pc) await shot("phone-full-safari");
  if (pc) {
    await page.js(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await wait(300);
    ok((await seen()).bars, "Escape doesn't leave it");
    await page.js(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "F", shiftKey: true, bubbles: true }))`);
    await wait(300);
    ok(!(await seen()).bars && !(await page.js(`!document.querySelector("#modal").classList.contains("hidden")`)), "Shift+F doesn't do it");
  }
  await page.press("#fullExit");
  await wait(300);
  ok(JSON.stringify(await seen()) === wasSeen, "not back at the end");
}

// The candles go wrong, as on 31 December 2026: each chart puts itself right without a word; without
// second candles it says alerts wait; and with NinjaTrader right again the label goes.
async function wrongCandles({ page, wait, shot, bridge }, name) {
  await page.js(`(() => { window.app.setSymbol("CME:GC1!"); window.app.setTf("5m"); })()`);
  await page.until(`window.app.active.cfg.symbol === "CME:GC1!" && window.app.active.bars.length > 500 && !document.querySelector(".pane-msg:not(.hidden)")`, 15000, "gold on 5 minutes");
  const right = `(() => { const b = window.app.active.bars; return b.at(-1).time <= Date.now() / 1000 && Math.min(...b.slice(-300).map((x) => x.low)) > 1000 && !b.slice(-60).some((x, i, l) => i && x.time - l[i - 1].time > 300 && x.time - l[i - 1].time < 3000); })()`;
  const tag = `window.app.active.el.querySelector(".guard-tag")?.textContent || ""`;
  const since = Math.floor(Date.now() / 1000) - 3 * 3600;
  await bridge.fault({ kind: "minutes", since });
  await page.until(`window.app.active.guard?.fixed`, 15000, "the candles put right");
  await wait(1500);
  ok(await page.js(right), "a wrong or missing candle on the chart");
  ok((await page.js(tag)) === "" && !/rebuilt/i.test(await page.js(`document.body.innerText + [...document.querySelectorAll(".legend [title]")].map((e) => e.title).join(" ")`)), "a message about it on the chart");
  await shot(`${name}-candles-put-right`);
  // (gold's second candles came a moment ago and are remembered; ES has none yet)
  await bridge.fault({ kind: "minutes", since, seconds: "off" });
  await page.js(`window.app.setSymbol("CME:ES1!")`);
  await page.until(`${tag} === "candles wrong · alerts wait"`, 15000, "the label saying alerts wait");
  ok(await page.js(`window.app.active.bars.at(-1).time <= Date.now() / 1000 && Math.min(...window.app.active.bars.slice(-300).map((x) => x.low)) > 1000`), "an impossible candle on the chart");
  await wait(3500); // through the next look at the prices
  ok((await page.js(tag)) === "candles wrong · alerts wait", "the label didn't stay");
  await shot(`${name}-candles-wrong`);
  await page.press(".pane.active .guard-tag, .guard-tag");
  await wait(300);
  ok(/can't be rebuilt right now/.test(await page.js(`document.body.innerText`)), "pressing the label doesn't say what it means");
  await bridge.fault({ kind: "off" });
  await page.js(`window.app.active.guardAt = 0`);
  await page.until(`${tag} === ""`, 15000, "the label gone once the candles are right");
  ok(await page.js(right), "a candle missing after it");
}

// The bridge is off and Yahoo's prices stand still while futures trade, as on 31 December 2026: the
// chart says how old they are; at Yahoo's usual delay, how late.
async function oldPrices({ page, wait, shot }, name) {
  const yahoo = (min) => page.js(`(() => { window.realFetch ||= window.fetch; const say = { us: null, live: { "cme:index": { open: true, since: ${Math.floor(Date.now() / 1000)} - 86400, to: ${Math.floor(Date.now() / 1000)} + 86400 } } };
    window.fetch = async (u, o) => { if (String(u).includes("/api/hours")) return new Response(JSON.stringify(say), { headers: { "Content-Type": "application/json" } }); const r = await window.realFetch(u, o); if (!String(u).includes("/api/candles") || !r.ok) return r;
      const j = await r.json(), last = Math.floor(Date.now() / 1000) - ${min} * 60 - 5; return new Response(JSON.stringify({ ...j, provider: "Yahoo (delayed)", last, candles: j.candles.filter((b) => b.time <= last), notes: ["Delayed 10 minutes or more, because CME charges for live futures data."] }), { headers: { "Content-Type": "application/json" } }); };
    window.app.setSymbol("CME:NQ1!"); window.app.setTf("5m"); return window.app.takeHours("test" + Math.random()); })()`);
  const text = (c) => `window.app.active.el.querySelector(".${c}")?.textContent || ""`;
  await yahoo(38);
  await page.until(`(${text("guard-tag")}) === "prices 38 min old · alerts wait"`, 15000, "the label saying how old the prices are");
  await wait(600);
  await shot();
  await page.press(".pane.active .guard-tag, .guard-tag");
  await wait(300);
  ok(/newest price on this chart is from .+, 38 min ago, though this market is open/.test(await page.js(`document.body.innerText`)), "pressing the label doesn't say what it means");
  await yahoo(11);
  await page.js(`window.app.active.load({ keepView: true })`);
  await page.until(`(${text("delayed-tag")}) === "delayed 11 min" && (${text("guard-tag")}) === ""`, 15000, "the label saying how late they are");
  await shot(`${name}-delayed`);
}

// NinjaTrader is open but its data connection is down: the bridge button says so and since when, the
// charts carry on delayed, and it's live again by itself.
async function noPrices({ page, wait, shot }, name) {
  const btn = `document.querySelector("#bridgeBtn b").textContent`;
  const since = Math.floor(Date.now() / 1000) - 40 * 60;
  const say = (on) => page.js(`(() => { window.realFetch ||= window.fetch; const say = { us: null, live: { "cme:index": { open: true, since: ${Math.floor(Date.now() / 1000)} - 86400, to: ${Math.floor(Date.now() / 1000)} + 86400 } } };
    window.fetch = ${on ? `async (u, o) => { if (String(u).includes("/api/hours")) return new Response(JSON.stringify(say), { headers: { "Content-Type": "application/json" } }); const r = await window.realFetch(u, o); const c = String(u).includes("/api/candles"); if (!r.ok || (!c && !String(u).includes("/api/bridge"))) return r;
      const j = await r.json(), last = Math.floor(Date.now() / 1000) - 12 * 60; return new Response(JSON.stringify(c ? { ...j, provider: "Yahoo (delayed)", last, candles: j.candles.filter((b) => b.time <= last), notes: ["NinjaTrader is open but isn't getting prices."] } : { ...j, setUp: true, connected: true, demo: false, pricesSince: ${since} }), { headers: { "Content-Type": "application/json" } }); }` : "window.realFetch"};
    return window.app.takeHours("test" + Math.random()); })()`);
  await page.js(`(() => { window.app.setSymbol("CME:NQ1!"); window.app.setTf("5m"); })()`);
  await say(true);
  await page.until(`(${btn}) === "BRIDGE OFF" && /delayed 12 min/.test(window.app.active.el.querySelector(".delayed-tag")?.textContent || "")`, 30000, "the button off and the chart delayed");
  ok(/is open, but hasn't had a price since \d+:\d\d/.test(await page.js(`document.querySelector("#bridgeBtn").title`)), "the button doesn't say since when");
  await wait(500);
  await shot(`${name}-no-prices`);
  await say(false);
  await page.until(`(${btn}) !== "BRIDGE OFF" && !window.app.active.el.querySelector(".delayed-tag")`, 30000, "live again by itself");
}

// Delete a view and two drawings, then get both back from the list that `open` opens
async function getBack(page, wait, open, look) {
  await page.js(`(async () => { const a = window.app; const sym = a.active.cfg.symbol; const b = a.active.shown; const t = (k) => ({ time: b[b.length - k].time, price: b[b.length - k].close });
    a.saveDrawings(sym, [{ id: "s1", type: "trend", points: [t(40), t(5)] }, { id: "s2", type: "hline", points: [t(20)] }]);
    a.state.views["Gold swing"] = structuredClone(a.state.views[Object.keys(a.state.views)[0]]); await a.saveNow();
    a.active.clearDrawings(); await a.saveNow(); a.closeTab("Gold swing"); await a.saveNow(); })()`);
  await open();
  await page.until(`document.querySelectorAll(".del-row").length === 2`, 8000, "both on the list");
  await wait(300);
  await look();
  const row = (re) => page.js(`(() => { document.querySelectorAll("[data-this]").forEach((e) => e.removeAttribute("data-this")); const r = [...document.querySelectorAll(".del-row")].find((e) => ${re}.test(e.textContent)); r.querySelector("button").setAttribute("data-this", ""); r.scrollIntoView({ block: "center" }); })()`);
  await row("/Trend/");
  await page.press("[data-this]");
  await page.until(`window.app.active.drawings.items.length === 2`, 8000, "the drawings back on the chart");
  await wait(600);
  await open();
  await page.until(`document.querySelectorAll(".del-row").length === 1`, 8000, "only the view left on the list");
  await row("/Gold swing/");
  await page.press("[data-this]");
  await page.until(`window.app.state.activeView === "Gold swing"`, 8000, "the view back, and open");
  await wait(1500);
  const left = await page.js(`fetch("/api/deleted").then((r) => r.json())`);
  ok(!left.length, "still on the list after getting it back");
}

// Every word in Today's trades big enough to read on a phone
async function readable(page) {
  const tiny = await page.js(`(() => { const out = []; const w = document.createTreeWalker(document.querySelector(".trades-panel"), NodeFilter.SHOW_TEXT); while (w.nextNode()) { const e = w.currentNode.parentElement; if (w.currentNode.data.trim() && e.getClientRects().length && parseFloat(getComputedStyle(e).fontSize) < (e.closest(".sim-tag") ? 12 : 14)) out.push(w.currentNode.data.trim().slice(0, 30)); } return out; })()`);
  ok(!tiny.length, `too small to read in Today's trades: ${tiny.join(" | ")}`);
}

// Take a trade out of the day and put it back: the total follows, on the page and on the server.
// `look` gets a picture's name at each step.
async function removeTrade(page, wait, look) {
  const cards = `document.querySelectorAll(".trade-card").length`;
  await page.until(`${cards} > 1`, 15000, "the made-up trades");
  // one that has ended
  const pick = `(() => { const d = window.app.extras.day; const t = d.trades.find((x) => !x.open && x.net); return { id: t.id, net: t.net, n: d.trades.length, sum: d.trades.filter((x) => !x.open).reduce((a, x) => a + (x.net || 0), 0) }; })()`; // after commission
  const before = await page.js(pick);
  const shown = `document.querySelector(".trade-sum b").textContent`;
  const says = async (v) => ok((await page.js(shown)) === (await page.js(`import("/lib/trades.js").then((m) => m.money(${v}))`)), `the day says ${await page.js(shown)}, not ${v}`);
  await says(before.sum);
  ok(await page.js(`(() => { const b = document.querySelector(".trade-sum b"); return b.getBoundingClientRect().height < parseFloat(getComputedStyle(b).fontSize) * 1.8; })()`), "the day's total is broken over two lines");
  await look("before");
  await page.js(`document.querySelector('[data-trade="${before.id}"]').scrollIntoView({ block: "center" })`);
  await page.press(`[data-trade="${before.id}"] [data-remove]`);
  await page.until(`${cards} === ${before.n - 1}`, 8000, "the trade gone from the list");
  await says(before.sum - before.net);
  ok(await page.js(`/Removed\\. Today is now/.test(document.querySelector("#toasts").textContent)`), "what the day is now isn't said");
  ok(await page.js(`!window.app.extras.trades.some((t) => t.id === "${before.id}")`), "still drawn on the charts");
  await page.press(".trades-panel .del-box summary");
  await wait(300);
  await page.js(`document.querySelector(".trades-panel").parentElement.scrollTop = 0`);
  await look("after");
  await page.js(`document.querySelector('[data-back="${before.id}"]').scrollIntoView({ block: "center" })`);
  await wait(200);
  await look("list");
  // opened again, as after a restart of the page: still out
  await page.js(`window.app.extras.loadTrades()`);
  await wait(500);
  ok((await page.js(cards)) === before.n - 1, "back by itself");
  await page.press(`[data-back="${before.id}"]`);
  await page.until(`${cards} === ${before.n}`, 8000, "the trade back in the list");
  await says(before.sum);
}

// Two people, each on their own Quant Terminal: one makes a code, the other puts it in, and an
// indicator goes each way. What wasn't shared never shows on the other side.
async function shareBothWays(page, friend, wait, shot) {
  const editor = (p) => p.js(`window.app.panels.showBottom("editor")`);
  const say = (p) => p.js(`document.querySelector("#shBox").textContent`);
  const show = async (p, sel) => (await p.js(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: "center" })`), await wait(250));
  const press = async (p, sel) => (await show(p, sel), await p.press(sel));
  const phone = page.touch;
  const name = (n) => `${phone ? "phone" : "pc"}-share-${n}`;
  await editor(page);
  await page.until(`document.querySelector("#shName")`, 8000, "the place to connect");
  ok(!(await page.js(`!!document.querySelector("[data-share]")`)), "a Share button with nobody to share with");
  await show(page, "#shName");
  await page.js(`document.querySelector("#shName").value = "Sam"; document.querySelector("#shMe").value = "Stevo"`);
  if (phone) await fits(page);
  await shot(name("1-connect"));
  await press(page, '[data-sh="make"]');
  await page.until(`document.querySelector("#shMade")`, 15000, "the code");
  await show(page, "#shMade");
  if (phone) await fits(page);
  await shot(name("2-code"));
  const code = await page.js(`document.querySelector("#shMade").value`);

  await editor(friend);
  await friend.until(`document.querySelector("#shCode")`, 8000, "the place for the code");
  await friend.js(`document.querySelector("#shCode").value = ${JSON.stringify(code)}`);
  // news from the other side meanwhile doesn't wipe it
  await friend.js(`window.app.panels.sharedChanged()`);
  await wait(300);
  ok((await friend.js(`document.querySelector("#shCode").value`)) === code, "the typed code went away");
  await press(friend, '[data-sh="join"]');
  await friend.until(`/Connected with/.test(document.querySelector("#shBox").textContent)`, 15000, "the friend connected");
  ok(!/Opening Drive|Secret/.test(await say(friend)), "something shown that nobody shared");
  ok(/From Stevo/.test(await say(friend)), "whose they are isn't said");

  await press(page, '[data-file="opening-drive.js"] [data-share="on"]');
  await page.until(`document.querySelector('[data-file="opening-drive.js"] [data-share="off"]')`, 15000, "shared");
  await show(page, '[data-file="opening-drive.js"]');
  await wait(400);
  if (phone) await fits(page);
  await shot(name("3-shared"));
  await friend.until(`document.querySelector('[data-in="opening-drive"]')`, 15000, "the friend seeing it");
  ok(!/Secret/.test(await friend.js("document.body.textContent")), "the one that wasn't shared shows");
  await press(friend, '[data-in="opening-drive"] [data-sh="look"]');
  await friend.until(`document.querySelector(".sh-src")`, 8000, "the code to look at");
  await wait(300);
  if (phone) await fits(friend);
  await friend.picture(name("4-look-first"));
  await friend.press("[data-yes]");
  await friend.until(`document.querySelector('[data-in="opening-drive"] [data-sh="chart"]')`, 15000, "added");
  await press(friend, '[data-in="opening-drive"] [data-sh="chart"]');
  await friend.until(`window.app.active.cfg.indicators.some((x) => /^custom:from_/.test(x.id))`, 8000, "on the chart");

  await press(friend, '[data-file="lunch-range.js"] [data-share="on"]');
  await page.until(`document.querySelector('[data-in="lunch-range"]')`, 15000, "the other way");
  await show(page, '[data-in="lunch-range"]');
  await wait(300);
  if (phone) await fits(page);
  await shot(name("5-from-sam"));
  await press(page, '[data-in="lunch-range"] [data-sh="look"]');
  await page.until(`document.querySelector(".sh-src")`, 8000, "their code to look at");
  await page.press("[data-yes]");
  await page.until(`document.querySelector('[data-in="lunch-range"] [data-sh="chart"]')`, 15000, "added here");
  await press(page, '[data-in="lunch-range"] [data-sh="chart"]');
  // a change here: the friend keeps what they have until they take the new version
  await page.js(`fetch("/api/custom", { method: "POST", headers: { "x-qt": "1", "Content-Type": "application/json" }, body: JSON.stringify({ name: "Opening Drive", code: "// Opening Drive, wider\\nexport default { name: 'Opening Drive', outputs: [{ key: 'mid', label: 'Mid', kind: 'line', color: '#ff9800' }], calc(bars) { return { mid: bars.map((b) => (b.high + b.low) / 2) }; } };" }) }).then((r) => { if (!r.ok) throw new Error("not saved"); return window.app.panels.sharedChanged(); })`);
  await page.until(`/changed it since you shared it/.test(document.querySelector('[data-file="opening-drive.js"]').textContent)`, 8000, "saying it changed");
  await press(page, '[data-file="opening-drive.js"] [data-share="on"]');
  await friend.until(`document.querySelector('[data-in="opening-drive"] .sh-changed')`, 15000, "the friend seeing the change");
  await show(friend, '[data-in="opening-drive"]');
  await wait(300);
  if (phone) await fits(friend);
  await friend.picture(name("6-changed"));
  await press(friend, '[data-in="opening-drive"] [data-sh="look"]');
  await friend.until(`/wider/.test(document.querySelector(".sh-src")?.textContent)`, 8000, "the new code to look at");
  await friend.press("[data-yes]");
  await friend.until(`document.querySelector('[data-in="opening-drive"] .sh-added')`, 15000, "updated");
  await page.js(`window.app.openIndicatorPicker()`);
  await wait(300);
  ok(await page.js(`[...document.querySelectorAll("#indList .group")].some((g) => g.textContent === "From Sam")`), "not under From Sam in Indicators");
  await page.js(`window.app.closeModal()`);
  ok(!(await friend.js(`fetch("/api/state").then((r) => r.text())`)).includes("lunch_range"), "a chart of mine on their side");
}

// Swipe the list until this is on the screen, as you would: an open trade at the top can push a finished
// one's buttons under the edge of a small phone. (Or it's above it: a trade further up got its replay
// ready in the middle of the swipe, and is the first one now.)
async function reach(page, sel) {
  for (let k = 0; k < 12; k++) {
    const { under, over } = await page.js(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { under: Math.round(r.bottom - (innerHeight - 80)), over: Math.round(110 - r.top) }; })()`);
    if (under <= 0 && over <= 0) return;
    if (page.touch) await page.drag(page.width / 2, page.height * (under > 0 ? 0.7 : 0.3), 0, under > 0 ? -Math.min(page.height * 0.5, under + 30) : Math.min(page.height * 0.5, over + 30));
    else await page.js(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: "center" })`);
    await page.js(`new Promise((r) => setTimeout(r, 300))`);
  }
}
// Trim a replay, and save the part and the whole clip as real videos: the part has to be the shorter.
async function trimReplay(page, wait, look, keep) {
  const button = await replayButton(page);
  // files are looked at here instead of going to a downloads folder
  await page.js(`(() => { window.saved = []; const make = URL.createObjectURL; URL.createObjectURL = (b) => { const u = make.call(URL, b); if (b.type.startsWith("video")) window.saved.push({ b }); return u; }; const click = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.download) { if (window.saved.length) window.saved.at(-1).name ||= this.download; } else click.call(this); }; })()`);
  await reach(page, button);
  await page.press(button);
  await page.until(`document.querySelector(".rp-stage canvas") && Number(document.querySelector(".rp-seek").value) > 0`, 10000, "the replay playing");
  ok(await page.js(`[...document.querySelectorAll(".rp-stage canvas")].some((c) => { const r = c.getBoundingClientRect(); return r.width > 200 && r.height > 100 && getComputedStyle(c).visibility === "visible"; })`), "the replay's chart isn't in view");
  ok((await page.js(`document.querySelector('[data-r="video"]').textContent`)) === "Save video", "the whole clip is one press");
  await page.press('[data-r="trim"]');
  await wait(500);
  await look("trim");
  const at = () => page.js(`[...document.querySelectorAll(".rt-track input")].map((e) => Number(e.value))`);
  const last = await page.js(`Number(document.querySelector(".rp-seek").max)`);
  const [a, b] = await at();
  ok(a > 0 && b < last && b > a, `Trim starts around the trade, not at ${a} to ${b} of ${last}`);
  // drag each handle inwards, with a finger or the mouse
  const box = await page.js(`(() => { document.querySelector(".rp-trim").scrollIntoView({ block: "center" }); const r = document.querySelector(".rt-track").getBoundingClientRect(); return { x: r.left, y: r.top + r.height / 2, w: r.width }; })()`);
  const x = (k) => box.x + 11 + ((box.w - 22) * k) / last;
  const pull = async (from, dx) => {
    if (page.touch) return page.drag(from, box.y, dx, 0);
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: from, y: box.y });
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: from, y: box.y, button: "left", buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 6; i++) await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: from + (dx * i) / 6, y: box.y, button: "left", buttons: 1 });
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: from + dx, y: box.y, button: "left", clickCount: 1 });
    await wait(200);
  };
  await pull(x(b), 30);
  const [a2, b2] = await at();
  ok(a2 === a && b2 > b, `the end handle moves the end only: ${a}-${b} became ${a2}-${b2}`);
  await pull(x(a), -30);
  const [a3, b3] = await at();
  ok(a3 < a && b3 === b2, `the start handle moves the start only: ${a2}-${b2} became ${a3}-${b3}`);
  ok((await page.js(`Number(document.querySelector(".rp-seek").value)`)) === a3, "the chart shows where the clip will start");
  // another timeframe, and the same part
  await page.js(`(() => { const s = document.querySelector('[data-r="tf"]'); s.value = "1m"; s.dispatchEvent(new Event("change")); })()`);
  await wait(400);
  ok(JSON.stringify(await at()) === JSON.stringify([a3, b3]), "the part moved with the timeframe");
  await look("trimmed");
  await page.press('[data-r="around"]');
  const [from, to] = await at();
  ok(from === a && to === b, "Around the trade goes back to it");
  // both saves, looked at as videos
  const length = (i) => page.js(`(async () => { const v = document.createElement("video"); v.muted = true; v.src = URL.createObjectURL(new Blob([window.saved[${i}].b], { type: "application/octet-stream" })); await new Promise((r, no) => ((v.onloadedmetadata = r), (v.onerror = () => no(new Error("the video doesn't open"))))); if (!Number.isFinite(v.duration)) { v.currentTime = 1e7; await new Promise((r) => (v.ontimeupdate = r)); } return { seconds: v.duration, w: v.videoWidth, h: v.videoHeight, name: window.saved[${i}].name, size: window.saved[${i}].b.size }; })()`);
  await page.press('[data-r="part"]');
  await page.until("window.saved.length === 1 && window.saved[0].name", 60000, "the trimmed video");
  await wait(400);
  const part = await length(0);
  await look("saved");
  await page.press('[data-r="video"]');
  await page.until("window.saved.length === 2 && window.saved[1].name", 90000, "the whole video");
  await wait(400);
  const whole = await length(1);
  console.log(`     trimmed: ${JSON.stringify(part)} whole: ${JSON.stringify(whole)}`);
  ok(part.w === 1280 && part.h === 720 && part.size > 20000, "the trimmed video is empty");
  // (by what's in it: a short part is shown slower, and a video takes as long as the computer needs to
  // draw it, so on a slow one the part can even take longer)
  ok(part.seconds > 2 && to - from < last && part.size < whole.size * 0.95, `the trimmed video (${part.size} bytes) doesn't hold less than the whole one (${whole.size} bytes)`);
  ok(/-part-\d{4}-\d{4}\.(mp4|webm)$/.test(part.name) && !/part/.test(whole.name), `the files' names: ${part.name}, ${whole.name}`);
  await keep?.(0);
  await page.press('[data-r="trim"]');
  ok(!(await page.has(".rp-trim")) && (await page.js(`document.querySelector('[data-r="video"]').textContent`)) === "Save video", "Trim off is the whole clip again");
}

export const SCENES = [
  {
    name: "pc",
    size: PC,
    run: async ({ page, wait, shot }) => {
      await noOverlap(page);
      ok(!(await page.has("#phoneTabs")), "the phone's tabs on a computer");
      ok(await page.has("#rightbar"), "the computer's icons are gone");
      await shot();
      await page.press(".pane.active .legend-toggle");
      await wait(400);
      await shot("pc-indicators-open");
    },
  },
  {
    name: "phone",
    size: PHONE,
    run: async ({ page, wait, shot }) => {
      await fits(page);
      await noOverlap(page);
      ok((await visiblePanes(page)) === 1, "one chart at a time");
      ok(!(await page.has(".topbar")), "the computer's toolbar on a phone");
      await shot();
      await page.press(".pane.active .legend-toggle");
      await wait(300);
      await shot("phone-indicators-open");
      await page.press(".pane.active .legend .ind .name");
      await wait(400);
      await fits(page);
      await shot("phone-indicator-sheet");
      await page.press("#phoneSheet [data-x]");
      await page.press(".pane.active .legend-toggle");
    },
  },
  {
    name: "phone-tabs",
    size: PHONE,
    run: async ({ page, wait, shot }) => {
      await page.press(TAB("watchlist"));
      await wait(3500);
      await fits(page);
      await shot("phone-watchlist");
      await page.press(".wl-tools [data-edit]");
      await page.press('.wl-prow [data-act="flag"]');
      await fits(page);
      await shot("phone-watchlist-edit");
      await page.press(".wl-tools [data-edit]");
      await page.press('.wl-prow[data-sym="CME:GC1!"]');
      await page.until(`document.querySelector("#phoneTop [data-name]").textContent === "GC1!"`, 8000, "a tap on gold opens its chart");
      ok(await page.has("#phoneBar"), "back on the chart");
      await page.press(TAB("alerts"));
      await wait(900);
      await fits(page);
      await shot("phone-alerts");
      await page.press(".al-row");
      await wait(300);
      await fits(page);
      await shot("phone-alert-sheet");
      await page.press("#phoneSheet [data-x]");
      await page.press(".al-foot [data-new]");
      await wait(300);
      await fits(page);
      await shot("phone-create-alert");
      await page.press(".modal-head [data-close]");
      await page.press(TAB("book"));
      await wait(1200);
      await fits(page);
      await shot("phone-book");
      await page.press('#sideSeg [data-page="trades"]');
      await page.until(`document.querySelector(".trade-card")`, 15000, "the made-up trades");
      await fits(page);
      await readable(page);
      await shot("phone-trades");
      ok(!(await page.js(`document.querySelector("[data-marks]").checked`)) && !(await page.js(`window.app.extras.trades.length`)), "trades on the charts before anyone ticked it");
      await page.until(`document.querySelector("[data-replay]:not([disabled])")`, 20000, "a trade with its replay ready");
      await replayed(page, wait, shot, "phone-trade-replay");
      await page.press(TAB("menu"));
      await fits(page);
      await shot("phone-menu");
      await page.press(".ph-menu .ph-row:nth-of-type(1)"); // the NQ view: three charts
      await page.until(`document.querySelectorAll(".pane canvas").length > 10 && !document.querySelector(".pane-msg:not(.hidden)")`, 20000, "the NQ view");
      await wait(1800);
      ok((await visiblePanes(page)) === 1, "one chart at a time in a view of three");
      await fits(page);
      await page.press("#phoneTop [data-k='0']");
      await wait(1500);
      await noOverlap(page);
      await shot("phone-view-of-three");
    },
  },
  {
    name: "pc-90-minutes",
    size: PC,
    run: async ({ page, wait, shot }) => {
      await page.press("#tfBtn");
      await wait(300);
      await shot("pc-timeframes");
      ok(await page.js(`(() => { const r = document.querySelectorAll(".tf-pop .tp-row")[1].querySelectorAll("button"); return r[0].offsetTop === r[r.length - 1].offsetTop; })()`), "1 to 90 minutes are on one line");
      await page.press('.tf-pop [data-tf="90m"]');
      await page.until(`window.app.active.cfg.tf === "90m" && window.app.active.bars.length > 20 && window.app.active.bars.at(-1).time - window.app.active.bars.at(-2).time >= 1800`, 15000, "90-minute candles");
      await wait(1500);
      // each opens a whole number of 90 minutes after 6 PM New York, or is where the day starts again
      const odd = await page.js(`Promise.all([import("/lib/sessions.js"), import("/lib/series.js")]).then(([s, r]) => window.app.active.bars.filter((b) => r.bucketStart(b.time, "90m", s.anchorOf(window.app.active.cfg.symbol)) !== b.time).length)`);
      ok(odd === 0, `${odd} candles don't start on the 90-minute grid`);
      await shot();
    },
  },
  {
    name: "pc-share-indicator",
    size: PC,
    friend: true,
    run: async ({ page, wait, shot, visit }) => shareBothWays(page, await visit(PC), wait, shot),
  },
  {
    name: "phone-share-indicator",
    size: PHONE,
    friend: true,
    run: async ({ page, wait, shot, visit }) => shareBothWays(page, await visit(PHONE), wait, shot),
  },
  {
    name: "phone-remove-trade",
    size: PHONE,
    run: async ({ page, wait, shot }) => {
      await page.press(TAB("book"));
      await page.press('#sideSeg [data-page="trades"]');
      await removeTrade(page, wait, async (n) => {
        await fits(page);
        await readable(page);
        await shot(`phone-remove-${n}`);
      });
    },
  },
  {
    name: "pc-remove-trade",
    size: PC,
    run: async ({ page, wait, shot }) => {
      await page.press('#rightbar [data-side="trades"]');
      await removeTrade(page, wait, (n) => shot(`pc-remove-${n}`));
    },
  },
  {
    name: "phone-trim-replay",
    size: PHONE,
    run: async ({ page, wait, shot, keep }) => {
      await page.press(TAB("book"));
      await page.press('#sideSeg [data-page="trades"]');
      await trimReplay(page, wait, async (n) => {
        await fits(page);
        await shot(`phone-replay-${n}`);
      }, keep);
    },
  },
  {
    name: "phone-small-trim",
    size: SMALL,
    run: async ({ page, wait, shot }) => {
      await page.js(`window.app.panels.openSide("trades")`);
      const button = await replayButton(page);
      await reach(page, button);
      await page.press(button);
      await wait(800);
      await shot("phone-small-replay");
      await page.press('[data-r="trim"]');
      await wait(400);
      await fits(page);
      ok(await page.js(`document.querySelector(".rt-track").getBoundingClientRect().bottom < document.querySelector(".modal-foot").getBoundingClientRect().top`), "the handles are under the buttons");
      await page.press('[data-r="part"]');
      await wait(600);
      await page.press('[data-r="part"]'); // pressed again, it stops
      await page.until(`document.querySelector('[data-r="part"]').textContent === "Save trimmed"`, 8000, "Stop stopping it");
      await shot();
    },
  },
  {
    name: "pc-trim-replay",
    size: PC,
    run: async ({ page, wait, shot }) => {
      await page.press('#rightbar [data-side="trades"]');
      await trimReplay(page, wait, (n) => shot(`pc-replay-${n}`));
    },
  },
  {
    // NinjaTrader's minute candles go wrong while the charts are open (lib/candleguard.js)
    name: "pc-wrong-candles",
    size: PC,
    run: async (t) => wrongCandles(t, "pc"),
  },
  {
    // the server says NQ stopped trading (lib/markethours.js), then that it trades again
    name: "pc-market-stopped",
    size: PC,
    run: async ({ page, wait, shot }) => {
      const tag = `window.app.panes[0].el.querySelector(".closed-tag")?.textContent || ""`;
      const now = Math.floor(Date.now() / 1000);
      const say = (live) => page.js(`(async () => { window.realFetch ||= window.fetch; window.fetch = (u, o) => (String(u).includes("/api/hours") ? Promise.resolve(new Response(${JSON.stringify(JSON.stringify({ us: null, live }))}, { headers: { "Content-Type": "application/json" } })) : window.realFetch(u, o)); await window.app.takeHours("test" + Math.random()); })()`);
      const before = await page.js(tag);
      await say({ "cme:index": { open: false, since: now - 3600, to: now + 3600 } });
      await page.until(`/^No trades since /.test(${tag})`, 5000, "the label saying since when nothing traded");
      await wait(300);
      await shot();
      await say({});
      await page.until(`(${tag}) === ${JSON.stringify(before)}`, 5000, "the label gone once it trades again");
    },
  },
  { name: "pc-old-prices", size: PC, run: (t) => oldPrices(t, "pc") },
  { name: "pc-no-prices", size: PC, run: (t) => noPrices(t, "pc") },
  { name: "phone-no-prices", size: PHONE, run: (t) => noPrices(t, "phone") },
  { name: "phone-goes-private", size: PHONE, cloud: true, run: goesPrivate },
  {
    name: "phone-old-prices",
    size: PHONE,
    run: async (t) => {
      await oldPrices(t, "phone");
      await fits(t.page);
    },
  },
  {
    name: "phone-wrong-candles",
    size: PHONE,
    run: async (t) => {
      await wrongCandles(t, "phone");
      await fits(t.page);
    },
  },
  {
    name: "phone-back",
    size: PHONE,
    run: async ({ page, wait }) => {
      const back = async () => (await page.js("history.back()"), await wait(350));
      await page.press(TAB("menu"));
      await page.press(".ph-menu .ph-row:last-of-type ~ h4, .ph-menu .ph-row"); // any row under it
      await wait(300);
      await page.press(TAB("menu"));
      await page.js(`window.app.panels.openSide("calendar")`);
      await back();
      ok((await page.js(`document.querySelector("#sideTitle").textContent`)) === "Menu", "Back goes from a menu page to the menu");
      await back();
      ok(await page.has("#phoneBar"), "Back goes from the menu to the chart");
      await page.press('[data-pb="more"]');
      await back();
      ok(await page.js(`document.querySelector("#phoneSheet").hidden`), "Back closes a sheet");
      await page.press('[data-pb="indicators"]');
      await page.press(".modal-head [data-close]");
      await wait(300);
      ok(await page.js(`!history.state?.qtPage`), "nothing left behind for Back to close");
    },
  },
  {
    name: "phone-chart-tools",
    size: PHONE,
    run: async ({ page, wait, shot }) => {
      // the timeframe: a tap for all of them, a swipe for the next
      await page.press('[data-pb="tf"]');
      await fits(page);
      await shot("phone-timeframes");
      await page.press('.tf-pop [data-tf="15m"]');
      await page.until(`window.app.active.cfg.tf === "15m"`, 5000, "15m picked");
      const at = await page.at('[data-pb="tf"]');
      await page.drag(at.x, at.y, 0, -28);
      await page.until(`window.app.active.cfg.tf === "30m"`, 5000, "a swipe up on the timeframe is the next one");
      await page.js(`window.app.setTf("1h")`);
      await page.until(`window.app.active.cfg.tf === "1h"`, 5000, "1h picked");
      await page.drag(at.x, at.y, 0, -28);
      await page.until(`window.app.active.cfg.tf === "90m"`, 5000, "a swipe up from 1h is 90 minutes");
      const sy = await page.at('[data-pb="symbol"]');
      await page.js(`window.app.setSymbol("CME:NQ1!")`);
      await page.drag(sy.x, sy.y, 0, -28);
      await page.until(`window.app.active.cfg.symbol === "CME:ES1!"`, 5000, "a swipe up on the symbol is the next in the watchlist");
      await wait(1500);
      // a drawing: pick it, tap the chart, undo it
      await page.press('[data-pb="draw"]');
      await wait(300);
      await fits(page);
      await shot("phone-drawing-tools");
      await page.press('.dp [data-tool="trend"]');
      await wait(300);
      ok(await page.has("#phoneHint"), "what to do with the tool isn't said");
      await page.pressAt(90, 300);
      await wait(400);
      await page.pressAt(200, 420);
      await wait(400);
      await shot("phone-drawing");
      ok((await page.js("window.app.active.drawings.items.length")) === 1, "two taps draw a trend line");
      await page.press('[data-pb="undo"]');
      ok((await page.js("window.app.active.drawings.items.length")) === 0, "Undo takes it away");
      // hold a price for an alert
      await page.drag(120, 420, 0, 0, { hold: 700 });
      await page.press('.hold-chip [data-h="set"]');
      await page.until(`window.app.extras.alerts.some((a) => a.symbol === "CME:ES1!")`, 5000, "holding a price sets an alert");
      await wait(300);
      await shot("phone-alert-line");
      await page.press('[data-pb="more"]');
      await wait(300);
      await fits(page);
      await shot("phone-more");
    },
  },
  {
    // a view and drawings deleted by mistake, got back from the menu
    name: "phone-get-back",
    size: PHONE,
    run: async ({ page, wait, shot }) => {
      await getBack(page, wait, async () => {
        await page.press(TAB("menu"));
        await page.js(`[...document.querySelectorAll(".ph-menu .ph-row")].find((e) => /Get back/.test(e.textContent)).setAttribute("data-back-row", "")`);
        await page.js(`document.querySelector("[data-back-row]").scrollIntoView({ block: "center" })`);
        await page.press("[data-back-row]");
      }, async () => {
        await fits(page);
        await shot();
      });
    },
  },
  {
    name: "pc-get-back",
    size: PC,
    run: async ({ page, wait, shot }) => {
      await getBack(page, wait, async () => {
        await page.press('#rightbar [data-side="views"]');
        if (!(await page.js(`document.querySelector(".del-box").open`))) await page.press(".del-box summary");
      }, shot);
    },
  },
  {
    // opened a second time: the app's files come from the phone itself, and only the page is asked for
    name: "phone-reopen",
    size: PHONE,
    run: async ({ page, wait, url }) => {
      const asked = `performance.getEntriesByType("resource").filter((e) => /\\/(js|lib|css|vendor)\\//.test(new URL(e.name).pathname)).map((e) => ({ name: new URL(e.name).pathname, sent: e.transferSize }))`;
      ok((await page.js(asked)).filter((e) => e.name.startsWith("/v/")).length > 25, "the files at their versioned addresses");
      await page.go("about:blank");
      await page.go(url);
      await page.until("document.querySelectorAll('.pane canvas').length > 0", 25000, "the charts, the second time");
      await wait(800);
      const again = (await page.js(asked)).filter((e) => e.sent > 0);
      ok(!again.length, `asked for again: ${again.map((e) => e.name).join(", ")}`);
      const twice = await page.js(`performance.getEntriesByType("resource").map((e) => new URL(e.name).pathname).filter((p) => /^\\/(js|lib|css|vendor)\\//.test(p))`);
      ok(!twice.length, `loaded from a plain address as well: ${twice.join(", ")}`);
    },
  },
  {
    name: "phone-sideways",
    size: PHONE_SIDE,
    run: async ({ page, wait, shot }) => {
      await fits(page);
      const w = await page.js(`document.querySelector(".pane.active").getBoundingClientRect().width`);
      ok(w === 844, `the chart is ${w} wide, not the whole screen`);
      ok(!(await page.has("#phoneTabs")), "the tabs take the chart's height");
      await noOverlap(page);
      await shot();
      await page.press('[data-pb="more"]');
      await fits(page);
      await page.press("#phoneSheet [data-x]");
      await page.js(`window.app.panels.openSide("watchlist")`);
      await wait(2500);
      await fits(page);
      await shot("phone-sideways-watchlist");
      await page.press(TAB("chart"));
      // turned upright: the same app, laid out again
      await page.size(PHONE);
      await wait(700);
      await fits(page);
      ok(await page.has("#phoneTabs"), "the tabs are back upright");
    },
  },
  { name: "pc-full", size: PC, run: (t) => fullScreen(t, "pc") },
  { name: "phone-full", size: PHONE, run: (t) => fullScreen(t, "phone") },
  {
    name: "phone-sideways-full",
    size: PHONE_SIDE,
    run: async ({ page, wait, shot }) => {
      await fits(page);
      await page.press('[data-pb="full"]');
      await wait(800);
      const h = await page.js(`document.querySelector(".pane.active").getBoundingClientRect().height`);
      ok(h === 390, `the chart is ${h} high, not the whole screen`);
      await shot();
      await page.press("#fullExit");
      await wait(500);
      ok(await page.has("#phoneTop"), "the top row is back");
    },
  },
  {
    name: "phone-small",
    size: SMALL,
    run: async ({ page, wait, shot }) => {
      await fits(page);
      await page.js(`window.app.switchView("NQ")`);
      await wait(2500);
      await fits(page);
      await shot();
    },
  },
  {
    name: "tablet",
    size: TABLET,
    run: async ({ page, shot }) => {
      ok(!(await page.has("#phoneTabs")), "the phone's tabs on a tablet");
      ok(await page.has("#bridgeBtn"), "PRI/PUB isn't in view");
      await noOverlap(page);
      await shot();
    },
  },
  {
    name: "phone-orders",
    size: PHONE,
    before: withOrders,
    run: async ({ page, wait, shot }) => {
      await page.until(`document.body.classList.contains("orders-on")`, 10000, "orders turned on");
      await page.press(TAB("book"));
      await page.press('#sideSeg [data-page="orders"]');
      await wait(1500);
      await fits(page);
      await shot();
      await page.press('.tk-go [data-side="B"]');
      await wait(1800);
      await page.press(TAB("chart"));
      await wait(1500);
      await noOverlap(page);
      const line = `window.app.active.labels.placed.some((p) => /^Long 1 NQ/.test(p.c.text))`;
      ok(!(await page.js(line)), "the open position on the chart before anyone ticked it");
      await page.press(TAB("book"));
      await page.js(`document.querySelector("[data-marks]").scrollIntoView({ block: "center" })`);
      await page.press("[data-marks]");
      await page.press(TAB("chart"));
      await page.until(line, 6000, "the open position on the chart once it's ticked");
      await noOverlap(page);
      await shot("phone-position-line");
      await page.press(TAB("book"));
      ok((await page.js(`document.querySelector("#sideTitle").textContent`)) === "Place orders", "Book opens where you left it");
      await page.press("[data-flatall]");
      await wait(800);
    },
  },
  {
    name: "pc-orders",
    size: PC,
    before: withOrders,
    run: async ({ page, wait, bridge, shot }) => {
      await page.until(`document.body.classList.contains("orders-on")`, 10000, "orders turned on");
      await page.press('#rightbar [data-side="orders"]');
      await wait(1200);
      await page.press('.tk-go [data-side="B"]');
      await wait(2000);
      await noOverlap(page);
      await shot();
      // NinjaTrader closed: the buttons go off, the account is still a simulation one, and the ticket
      // works again by itself once NinjaTrader is back
      const buy = `document.querySelector('.tk-go [data-side="B"]')`;
      bridge.close();
      await page.until(`${buy}.disabled && /isn't answering/.test(document.querySelector("[data-why]").textContent)`, 10000, "the ticket saying NinjaTrader isn't answering");
      ok(await page.js(`/SIMULATION/.test(document.querySelector("[data-kind]").textContent)`), "a simulation account shown as real money while NinjaTrader is closed");
      ok(!(await page.js(`document.querySelector("[data-open]").textContent`)), "a position shown that nobody can vouch for");
      bridge.open();
      await page.until(`!${buy}.disabled`, 15000, "the ticket working again after NinjaTrader is back");
      await page.press("[data-flatall]");
      await wait(500);
    },
  },
];
