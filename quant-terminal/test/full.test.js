// Full screen (public/js/full.js): the charts alone, in and out by the button, the browser's own way out,
// and a browser that won't do it. The look of it is checked in scripts/screens-list.js.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { initFull } from "../public/js/full.js";

function page({ can = true, says = "yes" } = {}) {
  const el = (over = {}) => ({ hidden: true, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, ...over });
  const parts = { "#fullBtn": el(), "#fullExit": el(), "#fullBar": el() };
  const classes = new Set();
  const heard = {};
  const doc = {
    fullscreenElement: null,
    body: { classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) } },
    querySelector: (s) => parts[s],
    addEventListener: (type, fn) => (heard[type] = fn),
    documentElement: {},
    async exitFullscreen() {
      doc.fullscreenElement = null;
      heard.fullscreenchange?.();
    },
  };
  if (can)
    doc.documentElement.requestFullscreen = async () => {
      if (says === "no") throw new TypeError("not allowed");
      doc.fullscreenElement = doc.documentElement;
      heard.fullscreenchange?.();
    };
  const folds = [];
  const app = { panels: { fold: (yes) => folds.push(yes) }, placed: 0, placePill: () => app.placed++, toast() {} };
  const full = initFull(app, doc);
  return { doc, parts, classes, folds, app, full };
}
const alone = (p) => [p.full.on, p.classes.has("full"), !p.parts["#fullBar"].hidden, !!p.doc.fullscreenElement];

test("the button fills the screen with the charts, and everything is back afterwards", async () => {
  const p = page();
  await p.parts["#fullBtn"].onclick();
  assert.deepEqual(alone(p), [true, true, true, true]);
  assert.deepEqual(p.folds, [true], "the side panel folds away");
  await p.full.enter(); // again: nothing more
  assert.deepEqual(p.folds, [true]);
  p.parts["#fullExit"].onclick();
  await null;
  assert.deepEqual(alone(p), [false, false, false, false]);
  assert.deepEqual(p.folds, [true, false]);
  assert.equal(p.app.placed, 2, "the bridge button goes along, and back");
  p.full.leave(); // Escape without it
  assert.deepEqual(p.folds, [true, false]);
});

test("leaving it the browser's own way (Escape, a phone's Back) brings the rest back too", async () => {
  const p = page();
  await p.full.toggle();
  await p.doc.exitFullscreen();
  assert.deepEqual(alone(p), [false, false, false, false]);
  assert.deepEqual(p.folds, [true, false]);
});

test("a browser that can't or won't still gives the charts the whole page", async () => {
  for (const p of [page({ can: false }), page({ says: "no" })]) {
    await p.full.toggle();
    assert.deepEqual(alone(p), [true, true, true, false]);
    await p.full.toggle();
    assert.deepEqual(alone(p), [false, false, false, false]);
  }
});

test("Shift+F and Escape are on the keyboard, and the phone's bar has the button", () => {
  const app = readFileSync(new URL("../public/js/app.js", import.meta.url), "utf8");
  assert.match(app, /e\.shiftKey && e\.key === "F"/);
  assert.match(app, /return this\.full\.leave\(\)/);
  assert.match(readFileSync(new URL("../public/js/phone.js", import.meta.url), "utf8"), /\["full", "full", "Full screen"\]/);
});
