// Views and drawings deleted by mistake can be got back: from the page itself, and when another
// copy's workspace takes them away (lib/deleted.js).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { tidy } from "./helpers.js";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "qt-deleted-"));
const FOLDER = fs.mkdtempSync(path.join(os.tmpdir(), "qt-deleted-sync-"));
process.env.QT_DATA_DIR = DATA;
process.env.QT_OFFLINE = "1";
process.env.QT_NO_OPEN = "1";
globalThis.window ||= {};
window.LightweightCharts ||= { PriceScaleMode: {}, LineStyle: {} };
const deleted = await import("../lib/deleted.js");
const store = await import("../lib/store.js");
const people = await import("../lib/people.js");
const peer = await import("../lib/peer.js");
const sync = await import("../lib/sync.js");
const { putBack, drawingsText } = await import("../public/js/deleted.js");
after(() => {
  tidy(DATA);
  tidy(FOLDER);
});

const view = (symbol, tf = "5m", more = {}) => ({ layout: "1", active: 0, panes: [{ symbol, tf, type: "candles", indicators: [{ uid: "a", id: "ema" }] }], ...more });
const line = (id, type = "hline") => ({ id, type, points: [{ time: 1, price: 2 }] });
const NQ = view("CME:NQ1!");
const GC = view("CME:GC1!");
const S = (views, drawings = {}) => ({ views, drawings });

test("a deleted view and deleted drawings go on the list", () => {
  const was = S({ Main: NQ, Gold: GC }, { "CME:NQ1!": [line("1"), line("2"), line("3")] });
  const list = deleted.after([], was, S({ Main: NQ }, { "CME:NQ1!": [line("2")] }));
  assert.deepEqual(list.map((e) => e.kind).sort(), ["drawings", "view"]);
  assert.deepEqual(list.find((e) => e.kind === "view").view, GC);
  assert.deepEqual(list.find((e) => e.kind === "drawings").items.map((d) => d.id), ["1", "3"]);
});

test("a symbol whose drawings are all gone, or a workspace with nothing in it, counts too", () => {
  const was = S({ Main: NQ }, { "CME:NQ1!": [line("1")] });
  assert.equal(deleted.after([], was, S({ Main: NQ }, {})).length, 1);
  assert.equal(deleted.after([], was, {}).length, 2);
});

test("changing, moving, pinning or renaming isn't deleting", () => {
  const was = S({ Main: NQ, Gold: GC }, { X: [line("1")] });
  const moved = { ...line("1"), points: [{ time: 9, price: 9 }], color: "red" };
  assert.deepEqual(deleted.after([], was, S({ Gold: { ...GC, pinned: true }, Main: view("CME:ES1!") }, { X: [moved] })), []);
  assert.deepEqual(deleted.after([], was, S({ Main: NQ, "Gold 5m": { ...GC, sizes: {} } }, { X: [moved] })), []);
});

test("closing a tab and opening a new one with its old name still keeps the closed one", () => {
  const one = deleted.after([], S({ Main: NQ, "Chart 1": GC }), S({ Main: NQ }));
  const two = deleted.after(one, S({ Main: NQ }), S({ Main: NQ, "Chart 1": NQ }));
  assert.equal(two.length, 1);
  assert.deepEqual(two[0].view, GC);
});

test("Undo takes it off the list again", () => {
  const was = S({ Main: NQ, Gold: GC }, { X: [line("1"), line("2")] });
  const next = S({ Main: NQ }, { X: [] });
  const list = deleted.after([], was, next);
  assert.deepEqual(deleted.after(list, next, S({ Main: NQ }, { X: [line("1")] })).find((e) => e.kind === "drawings").items.map((d) => d.id), ["2"]);
  assert.deepEqual(deleted.after(list, next, was), []);
});

test("drawings deleted one after the other are one entry; after a minute, a new one", () => {
  const all = S({ Main: NQ }, { X: [line("1"), line("2"), line("3")] });
  const two = S({ Main: NQ }, { X: [line("2"), line("3")] });
  const three = S({ Main: NQ }, { X: [line("3")] });
  const t = Date.now();
  let l = deleted.after([], all, two, t);
  l = deleted.after(l, two, three, t + 5000);
  assert.deepEqual(l.map((e) => e.items.map((d) => d.id)), [["1", "2"]]);
  l = deleted.after(l, three, S({ Main: NQ }, {}), t + 200000);
  assert.deepEqual(l.map((e) => e.items.map((d) => d.id)), [["3"], ["1", "2"]]);
});

test("kept for 60 days, and never without end", () => {
  const t = Date.now();
  const l = deleted.after([], S({ Main: NQ, Gold: GC }), S({ Main: NQ }), t - 61 * 86400000);
  assert.equal(l.length, 1);
  assert.deepEqual(deleted.after(l, S({ Main: NQ }), S({ Main: NQ }), t), []);
  let many = [];
  for (let i = 0; i < 230; i++) many = deleted.after(many, S({ Main: NQ, [`v${i}`]: GC }), S({ Main: NQ }), t);
  assert.equal(many.length, 200);
  assert.equal(many[0].name, "v229", "the newest are the ones kept");
});

test("another copy's newer workspace takes some away: kept here", () => {
  store.write("deleted", []);
  store.write("state", { savedAt: 1000, ...S({ Main: NQ, Gold: GC }, { X: [line("1")] }) });
  assert.equal(peer.adopt({ app: "quant-terminal", savedAt: 2000, state: { savedAt: 2000, ...S({ Main: NQ }) }, alerts: [] }), true);
  assert.equal(store.read("state").views.Gold, undefined, "the newer workspace still wins");
  assert.deepEqual(deleted.all().map((e) => e.name || e.symbol).sort(), ["Gold", "X"]);
});

test("the sync folder's newer workspace, the same", () => {
  store.write("deleted", []);
  store.write("state", { savedAt: 1000, ...S({ Main: NQ, Gold: GC }) });
  sync.setFolder(FOLDER);
  sync.save();
  const file = path.join(FOLDER, fs.readdirSync(FOLDER).find((f) => f.endsWith(".json")));
  const doc = JSON.parse(fs.readFileSync(file, "utf8"));
  doc.savedAt = doc.state.savedAt = Date.now() + 1000;
  delete doc.state.views.Gold;
  doc.computer = "other";
  fs.writeFileSync(file, JSON.stringify(doc));
  assert.ok(sync.pickUp());
  assert.deepEqual(deleted.all().map((e) => e.name), ["Gold"]);
  assert.ok(!fs.readdirSync(FOLDER).some((f) => /deleted/.test(f)) && !fs.readFileSync(file, "utf8").includes('"kind":"view"'), "the list itself isn't sent");
});

test("each person has their own list", () => {
  const guest = { id: "abc", guest: true };
  store.write("deleted", []);
  people.runAs(guest, () => deleted.note(S({ Main: NQ, Gold: GC }), S({ Main: NQ })));
  assert.equal(deleted.all().length, 0);
  assert.equal(people.runAs(guest, () => deleted.all().length), 1);
});

test("a list that can't be written never stops a save", () => {
  const real = console.error;
  console.error = () => {};
  try {
    assert.doesNotThrow(() => deleted.note({ views: { a: NQ } }, null, { id: "x\0", guest: true }));
  } finally {
    console.error = real;
  }
});

test("getting one back: under its own name, or beside a new one with that name; drawings beside what's there", () => {
  const state = S({ Main: NQ, Gold: NQ }, { X: [line("2")] });
  assert.deepEqual(putBack(state, { kind: "view", name: "Old", view: GC }), { view: "Old" });
  assert.deepEqual(putBack(state, { kind: "view", name: "Gold", view: GC }), { view: "Gold (back)" });
  assert.deepEqual(putBack(state, { kind: "view", name: "Gold", view: GC }), { view: "Gold (back 2)" });
  assert.deepEqual(state.views.Gold, NQ, "yours isn't touched");
  putBack(state, { kind: "drawings", symbol: "X", items: [line("1"), line("2")] });
  assert.deepEqual(state.drawings.X.map((d) => d.id), ["2", "1"]);
  assert.match(drawingsText([line("1"), line("2"), line("3", "trend")]), /^2 × .+, .+/);
});

test("over the page's own address: delete, get it back, and it's off the list", async () => {
  store.write("deleted", []);
  store.write("sync", {});
  const { start } = await import("../server.js");
  const { server, port } = await start(0);
  const base = `http://127.0.0.1:${port}`;
  const json = (u, o) => fetch(base + u, o && { ...o, headers: { "Content-Type": "application/json", "X-QT": "1" } }).then((r) => r.json());
  const put = (s) => json("/api/state", { method: "PUT", body: JSON.stringify(s) });
  try {
    await put({ savedAt: Date.now(), ...S({ Main: NQ, Gold: GC }) });
    await put({ savedAt: Date.now(), ...S({ Main: NQ }) });
    const [e] = await json("/api/deleted");
    assert.equal(e.name, "Gold");
    const state = await json("/api/state");
    putBack(state, e);
    await put({ ...state, savedAt: Date.now() });
    assert.deepEqual(await json("/api/deleted"), []);
    assert.deepEqual((await json("/api/state")).views.Gold, GC);
  } finally {
    server.close();
    server.closeAllConnections?.();
  }
});
