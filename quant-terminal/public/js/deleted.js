// "Deleted lately": views and drawings to get back, at the bottom of Views and of the drawing tools,
// on the phone and the computer alike. The server keeps the list (lib/deleted.js); getting one back
// puts it in the workspace here, and it saves and reaches your other devices like any change.
import { api, esc, ticker } from "./api.js";
import { TOOL_BY_ID } from "./drawings.js";

const when = (at) => new Date(at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export function drawingsText(items) {
  const n = {};
  for (const d of items) {
    const k = TOOL_BY_ID[d.type]?.label || "Drawing";
    n[k] = (n[k] || 0) + 1;
  }
  return Object.entries(n).map(([k, c]) => (c > 1 ? `${c} × ${k}` : k)).join(", ");
}

// Put it back in the workspace; what to say about it.
export function putBack(state, e) {
  if (e.kind === "view") {
    let name = e.name;
    for (let k = 1; Object.hasOwn(state.views, name); k++) name = `${e.name} (back${k > 1 ? ` ${k}` : ""})`;
    state.views[name] = structuredClone(e.view);
    if (name !== e.name) delete state.views[name].auto; // so it shows under that name
    return { view: name };
  }
  state.drawings ||= {};
  const here = state.drawings[e.symbol] || [];
  const have = new Set(here.map((d) => d.id));
  state.drawings[e.symbol] = [...here, ...structuredClone(e.items).filter((d) => !have.has(d.id))];
  return { symbol: e.symbol };
}

const nameOf = (e) => {
  const p = e.view.auto && (e.view.panes[e.view.active || 0] || e.view.panes[0]); // a tab made with +: named by what's on it
  return p ? `${ticker(p.symbol || "")} ${p.tf || ""}`.trim() : e.name;
};

let open = false; // stays open while the panel redraws
export const openDeleted = (app) => {
  open = true;
  app.panels.openSide("views");
  document.querySelector(".del-box")?.scrollIntoView();
};
export function deletedBox(app, kinds) {
  const box = document.createElement("details");
  box.className = "del-box";
  box.innerHTML = `<summary>Deleted lately</summary><div class="del-list"></div>`;
  const el = box.querySelector(".del-list");
  let list = [];
  const load = async () => {
    el.innerHTML = `<p class="hint-text pad">Looking…</p>`;
    try {
      if (app.saveTimer) await app.saveNow(); // so the one closed a moment ago is there too
      list = (await api.get("/api/deleted")).filter((e) => kinds.includes(e.kind));
    } catch (e) {
      el.innerHTML = `<p class="hint-text pad">Couldn't get the list: ${esc(e.message)}</p>`;
      return;
    }
    el.innerHTML =
      list
        .map(
          (e) =>
            `<div class="del-row"><div><b>${esc(e.kind === "view" ? nameOf(e) : ticker(e.symbol))}</b><span>${esc(e.kind === "view" ? app.viewSummary(e.view) : drawingsText(e.items))}</span><span>${esc(when(e.at))}</span></div><button type="button" class="btn" data-back="${esc(e.id)}">Get back</button></div>`,
        )
        .join("") + `<p class="hint-text pad">${list.length ? "Kept for 60 days." : "Nothing deleted in the last 60 days. What you delete from now on is kept here for 60 days."}</p>`;
  };
  box.ontoggle = () => {
    open = box.open;
    if (open) load();
  };
  el.onclick = async (ev) => {
    const b = ev.target.closest("[data-back]");
    const e = b && list.find((x) => x.id === b.dataset.back);
    if (!e) return;
    b.disabled = true;
    try {
      const r = putBack(app.state, e);
      if (r.view) await app.switchView(r.view);
      else for (const p of app.panes) if (p.cfg.symbol === r.symbol) p.drawings.setItems(app.getDrawings(r.symbol));
      await app.saveNow();
      await api.del(`/api/deleted/${e.id}`).catch(() => {}); // it's back: off the list
      app.renderViews();
      app.phone?.sync();
      app.toast(r.view ? `${app.tabLabel(r.view)} is back, and open.` : `Back on ${ticker(r.symbol)}: ${drawingsText(e.items)}.`);
      app.panels?.pickDone();
      if (box.isConnected && box.open) load();
    } catch (err) {
      b.disabled = false;
      app.toast(`Couldn't save it yet: ${err.message}`, "err");
    }
  };
  if (open) box.open = true;
  return box;
}
