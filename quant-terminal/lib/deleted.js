// Views and drawings you deleted, kept for 60 days so you can get them back (Views and the drawing
// tools, "Deleted lately").
//
// Every way the workspace changes on this copy comes through here: a page saving, the other copy's
// newer workspace (lib/peer.js), the sync folder (lib/sync.js). Whatever was there before and isn't
// after goes on the list, whoever deleted it and on whichever device, so an older copy that won by
// mistake is covered too. The list stays on this copy, in data/deleted.json: it isn't sent to the
// others (each keeps its own) and never goes to GitHub. Getting one back puts it in the workspace as
// an ordinary change, made by the page, so it reaches your other copies like any other.
import crypto from "node:crypto";
import * as store from "./store.js";
import * as people from "./people.js";

const KEEP_MS = 60 * 24 * 3600 * 1000;
const MOST = 200; // of each kind
const MOST_BYTES = 4e6;
const TOGETHER_MS = 60000; // drawings of one symbol deleted within a minute are one entry

const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : []);
// what a view looks like: enough to tell the same view, under this name or another, from a new one
const look = (v) => JSON.stringify(list(v?.panes).map((p) => [p.symbol, p.tf, p.type, list(p.indicators).map((x) => x.id)]));
const keyOf = (d) => d.id ?? JSON.stringify(d);

// What `next` no longer has of `was`: { views: [{ name, view }], drawings: [{ symbol, items }] }.
export function missing(was, next) {
  const a = obj(was?.views);
  const b = obj(next?.views);
  const before = Object.keys(a);
  const now = Object.keys(b);
  const fresh = now.filter((n) => !(n in a));
  const views = [];
  for (const name of before) {
    if (name in b) continue;
    // renamed: the same charts under a new name
    const to = fresh.findIndex((n) => look(b[n]) === look(a[name]));
    if (to >= 0) fresh.splice(to, 1);
    else if (list(a[name]?.panes).length) views.push({ name, view: a[name] });
  }
  const drawings = [];
  const after = obj(next?.drawings);
  for (const [symbol, items] of Object.entries(obj(was?.drawings))) {
    const have = new Set(list(after[symbol]).map(keyOf));
    const gone = list(items).filter((d) => !have.has(keyOf(d)));
    if (gone.length) drawings.push({ symbol, items: gone });
  }
  return { views, drawings };
}

// The list after a change: what's gone is added, and what's back (Undo, or got back) comes off.
export function after(entries, was, next, at = Date.now()) {
  const views = obj(next?.views);
  const drawings = obj(next?.drawings);
  let out = list(entries)
    .map((e) => {
      if (!(at - e.at < KEEP_MS)) return null;
      if (e.kind === "view") return Object.hasOwn(views, e.name) && look(views[e.name]) === look(e.view) ? null : e;
      const have = new Set(list(drawings[e.symbol]).map(keyOf));
      const items = list(e.items).filter((d) => !have.has(keyOf(d)));
      return items.length ? (items.length === e.items.length ? e : { ...e, items }) : null;
    })
    .filter(Boolean);
  const gone = missing(was, next);
  const id = () => crypto.randomUUID();
  for (const v of gone.views) out.unshift({ id: id(), kind: "view", at, name: v.name, view: v.view });
  for (const d of gone.drawings) {
    const last = out.find((e) => e.kind === "drawings" && e.symbol === d.symbol);
    if (last && at - last.at < TOGETHER_MS) {
      const have = new Set(last.items.map(keyOf));
      out = [{ ...last, at, items: [...last.items, ...d.items.filter((x) => !have.has(keyOf(x)))] }, ...out.filter((e) => e !== last)];
    } else out.unshift({ id: id(), kind: "drawings", at, symbol: d.symbol, items: d.items });
  }
  // the oldest make room
  const count = {};
  let bytes = 0;
  return out.filter((e) => (count[e.kind] = (count[e.kind] || 0) + 1) <= MOST && (bytes += JSON.stringify(e).length) <= MOST_BYTES);
}

const file = (user) => people.fileOf("deleted", user);
export const all = () => list(store.read(file(), [])).filter((e) => Date.now() - e.at < KEEP_MS);

// Called just before the workspace is written. Never in the way of that: a list that can't be kept
// is said in the log, and the save goes on.
export function note(was, next, user = people.current()) {
  try {
    const old = list(store.read(file(user), []));
    const now = after(old, was, next);
    if (JSON.stringify(now) !== JSON.stringify(old)) store.write(file(user), now);
  } catch (e) {
    console.error(`Couldn't keep what was deleted: ${e.message}`);
  }
}
export function forget(id) {
  store.write(file(), list(store.read(file(), [])).filter((e) => e.id !== id));
}
