// Indicators shared with a friend who runs their own Quant Terminal (lib/shared.js): the Share
// button on yours, what they share with you, and connecting. Drawn inside the Indicator editor.
import { api, esc } from "./api.js";

const when = (t) => {
  if (!t) return "";
  const d = new Date(t);
  const today = d.toDateString() === new Date().toDateString();
  return `${today ? "today" : d.toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
};

// The Share button of one of yours, or where it stands
export function shareButtons(s, file) {
  if (!s?.friend || s.cloud || file.startsWith("signal-")) return "";
  const who = esc(s.friend.name);
  const o = s.out[file];
  if (!o) return `<button class="btn small owner-only" data-share="on" title="${who} can then see it and choose to add it. Until you press this, it's only yours.">Share with ${who}</button>`;
  return `${o.changed ? `<button class="btn small owner-only" data-share="on" title="${who} still has the version from ${esc(when(o.at))}">Share the new version</button>` : ""}<button class="btn small owner-only" data-share="off" title="It goes from ${who}'s list. If ${who} added it already, that copy stays there.">Stop sharing</button>`;
}
export const shareTag = (s, file) => (s?.friend && s.out?.[file] ? `<span class="tag sh-added">Shared with ${esc(s.friend.name)}</span>` : "");
export const shareLine = (s, file) => {
  const o = s?.friend && s.out?.[file];
  if (!o || !(o.changed || o.waiting)) return "";
  return `<div class="sub">${o.changed ? `You changed it since you shared it (${esc(when(o.at))}). ${esc(s.friend.name)} doesn't see that yet.` : ""}${o.waiting ? ` It goes out as soon as ${s.friend.side === "friend" ? `${esc(s.friend.name)}'s side` : "your cloud copy"} answers.` : ""}</div>`;
};

// The whole section: what your friend shares, or connecting with one
export function sharedHtml(s, onCharts = () => false) {
  if (!s) return "";
  if (s.cloud) return `<h4>Shared with a friend</h4><p class="hint-text">Share and add indicators on your PC's or laptop's own link (PRI), not on the public one.</p>`;
  const only = `<p class="hint-text">Only the indicators you press Share on go across. Your layouts, favorites, watchlists, drawings, alerts, trades and sign-ins never do, and your friend's don't come here.</p>`;
  const enter = `<div class="row-flex"><input class="in" id="shCode" placeholder="QTFRIEND-…" autocomplete="off" spellcheck="false" aria-label="Your friend's code" style="flex:1;min-width:0"><button class="btn" data-sh="join">Connect</button></div>`;
  if (!s.friend)
    return `<h4>Share with a friend</h4>${s.ended ? `<p class="hint-text">The connection with ${esc(s.ended.name || "your friend")} has ended. What you added from there stays.</p>` : ""}${
      s.can === "make"
        ? `<p class="hint-text">For a friend with their own Quant Terminal, both ways.</p>${s.me ? "" : `<div class="row-flex" style="margin-bottom:6px"><input class="in" id="shMe" placeholder="Your name, as your friend sees it" maxlength="24" autocomplete="off" aria-label="Your name" style="flex:1;min-width:0"></div>`}<div class="row-flex"><input class="in" id="shName" placeholder="Your friend's name" maxlength="24" autocomplete="off" aria-label="Your friend's name" style="flex:1;min-width:0"><button class="btn primary" data-sh="make">Make a code</button></div><details class="sh-more"><summary>I was given a code</summary>${enter}</details>`
        : `<p class="hint-text">A friend with their own Quant Terminal can send you a code. Paste it here:</p>${enter}`
    }${only}<div id="shErr" class="down"></div>`;
  const who = esc(s.friend.name);
  if (!s.friend.joined)
    return `<h4>Share with ${who}</h4>${
      s.code
        ? `<p class="hint-text">Send this code to ${who} yourself, by text or Discord. Don't post it anywhere public or paste it in a chat with an AI. ${who} pastes it in the same place in their Quant Terminal: Indicator editor, Share with a friend.</p><textarea class="in sh-code" id="shMade" readonly rows="3" spellcheck="false" aria-label="The code for ${who}">${esc(s.code)}</textarea><div class="row-flex"><button class="btn primary" data-sh="copy">Copy the code</button><button class="btn" data-sh="leave">Cancel</button></div><p class="hint-text">It works once, until ${esc(when(s.friend.until))}, and it's only shown now.</p>`
        : `<p class="hint-text">Waiting for ${who} to put in the code you sent${s.friend.until ? ` (it works until ${esc(when(s.friend.until))})` : ""}. You can press Share on an indicator already.</p><div class="row-flex"><button class="btn" data-sh="again">Make a new code</button><button class="btn" data-sh="leave">Cancel</button></div>`
    }<div id="shErr" class="down"></div>`;
  const card = (x) => {
    const state = { new: ["New", x.file || !onCharts(x) ? "" : "It's on your charts, but not added on this computer yet"], added: ["Added", ""], changed: ["Changed", `${who} changed it. Yours stays as it is until you update it`] }[x.state];
    return `<div class="card ed-card" data-in="${esc(x.id)}"><div class="ed-name"><b>${esc(x.name)}</b><span class="tag sh-${x.state}">${state[0]}</span></div>${x.about ? `<div class="sub">${esc(x.about)}</div>` : ""}${state[1] ? `<div class="sub">${state[1]}</div>` : ""}<div class="row-flex">${x.state === "added" ? `<button class="btn small" data-sh="chart">Add to chart</button>` : `<button class="btn small primary" data-sh="look">${x.state === "changed" ? "Look and update" : "Look and add"}</button>`}${x.state === "new" ? "" : `<button class="btn small danger" data-sh="remove">Remove</button>`}<span class="sub sh-when">${esc(when(x.at))}</span></div></div>`;
  };
  return `<h4>From ${who}</h4>${s.in.map(card).join("") || `<p class="hint-text">Nothing yet. When ${who} presses Share on an indicator, it shows up here, and you choose whether to add it.</p>`}<p class="hint-text">Connected with ${who}${s.friend.seen ? `, last heard from ${esc(when(s.friend.seen))}` : ""}.${s.trouble ? ` ${esc(s.trouble.text)}` : ""} <button class="btn small" data-sh="leave">Disconnect</button></p>${only}<div id="shErr" class="down"></div>`;
}

// The presses in that section. `redraw(state)` shows the new state.
export async function sharedPress(app, s, btn, redraw) {
  const what = btn.dataset.sh;
  const box = btn.closest("#shBox");
  const err = (m) => {
    const e = box.querySelector("#shErr");
    if (e) e.textContent = m;
    else app.toast(m, "err");
  };
  const it = s.in?.find((x) => x.id === btn.closest("[data-in]")?.dataset.in);
  const who = s.friend?.name;
  const go = async (url, body) => {
    btn.disabled = true;
    try {
      redraw(await api.post(url, body));
      return true;
    } catch (e) {
      err(e.message);
      btn.disabled = false;
    }
  };
  if (what === "make" || what === "again") return go("/api/shared/friend", { name: what === "again" ? who : box.querySelector("#shName").value, me: box.querySelector("#shMe")?.value });
  if (what === "join") return (await go("/api/shared/join", { code: box.querySelector("#shCode").value })) && app.toast("Connected. What your friend shares shows up here.");
  if (what === "copy") {
    const t = box.querySelector("#shMade");
    t.select();
    const done = await navigator.clipboard?.writeText(t.value).then(() => true, () => false);
    return app.toast(done || document.execCommand("copy") ? "Copied. Send it to your friend yourself." : "Select it and copy it (Ctrl+C).");
  }
  if (what === "leave") {
    if (!confirm(s.friend.joined ? `Disconnect from ${who}? What you share with each other goes from both lists. What you each added already stays.` : `Cancel? The code you made for ${who} stops working.`)) return;
    return go("/api/shared/leave", {});
  }
  if (!it) return;
  if (what === "chart") {
    const def = await app.importCustom(it.file);
    if (def) app.active.addIndicator(def.id), app.toast(`Added ${def.name}`);
  }
  if (what === "remove" && confirm(`Remove ${it.name} from this computer? It goes from your charts here. ${who} still shares it, so you can add it again.`)) {
    await api.del(`/api/custom/${encodeURIComponent(it.file)}`);
    app.forgetCustom(it.file);
    redraw(await api.get("/api/shared"));
  }
  if (what === "look") return lookAt(app, s, it, redraw);
}

// The code first, then the choice: it's a program for the computer you trade on.
async function lookAt(app, s, it, redraw) {
  let code;
  try {
    code = await api.get(`/api/shared/code?id=${encodeURIComponent(it.id)}`);
  } catch (e) {
    return app.toast(e.message, "err");
  }
  const update = it.state === "changed";
  const who = esc(s.friend.name);
  const card = app.modal(
    `${update ? "Update" : "Add"} ${it.name}?`,
    `<p>${update ? `${who} changed this indicator. Updating replaces the version you have; the colors and inputs you set on your charts stay.` : `${who} made this indicator.`} It's a small program, and it runs on the computer you trade on, so only ${update ? "update" : "add"} it if you trust ${who}.</p><p class="hint-text">Quant refuses one that asks for the internet, your files or the app, and tries it out on its own first. That catches mistakes, but it's no guarantee.</p><pre class="sh-src" tabindex="0" aria-label="The code">${esc(typeof code === "string" ? code : JSON.stringify(code))}</pre><div class="down" id="shAddErr" style="white-space:pre-line"></div>`,
    { wide: true, foot: `<span class="hint-text" style="margin-right:auto">${it.lines} lines</span><button class="btn" data-no>Not now</button><button class="btn primary" data-yes>${update ? "Update it" : "Add it"}</button>` },
  );
  card.querySelector("[data-no]").onclick = () => app.closeModal();
  card.querySelector("[data-yes]").onclick = async (e) => {
    e.target.disabled = true;
    e.target.textContent = "Trying it out…";
    try {
      const r = await api.post("/api/shared/add", { id: it.id, hash: it.hash });
      app.customFrom[r.file] = s.friend.name;
      const def = await app.importCustom(r.file);
      for (const p of app.panes) p.render(false);
      app.closeModal();
      redraw(r);
      app.toast(update ? `Updated ${it.name}.` : `Added ${def?.name || it.name}. It's in Indicators, under From ${s.friend.name}.`);
    } catch (x) {
      card.querySelector("#shAddErr").textContent = x.message;
      e.target.disabled = false;
      e.target.textContent = update ? "Update it" : "Add it";
    }
  };
}
