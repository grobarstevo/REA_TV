// The phone's screens (public/js/phone.js) and what they share with the computer's: the parts that
// can be checked without a browser. scripts/screens.js checks the rest in one.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

globalThis.window ||= {};
window.LightweightCharts ||= { PriceScaleMode: {}, LineStyle: {} };
const { tabOf } = await import("../public/js/phone.js");
const { ChartPane } = await import("../public/js/chart.js");
const read = (f) => fs.readFileSync(new URL(`../public/${f}`, import.meta.url), "utf8");

test("which bottom tab a page is under", () => {
  assert.equal(tabOf(false, "watchlist"), "chart");
  assert.equal(tabOf(true, "draw"), "chart", "picking a drawing tool is still the chart");
  assert.deepEqual(["watchlist", "alerts", "book", "orders", "trades"].map((p) => tabOf(true, p)), ["watchlist", "alerts", "book", "book", "book"]);
  for (const p of ["menu", "views", "calendar", "news", "tester", "heatmap"]) assert.equal(tabOf(true, p), "menu");
});

test("every page the computer's icons open can be opened on a phone too", () => {
  const pages = [...read("index.html").matchAll(/data-side="(\w+)"/g)].map((m) => m[1]);
  const phone = read("js/phone.js");
  assert.ok(pages.length > 12);
  for (const p of pages) assert.ok(phone.includes(`"${p}"`), `${p} has no way in on a phone`);
});

test("orders and trades stay the owner's: the phone's ways in carry the same marks", () => {
  const phone = read("js/phone.js");
  assert.match(phone, /tab === "book" && app\.me\?\.owner \?/);
  assert.match(phone, /label: "Place orders", cls: "orders-only"/);
  assert.match(phone, /page !== "orders" \|\| !!app\.desk\?\.on/);
  assert.ok(!phone.includes("/api/orders"), "the ticket itself is the computer's (js/orders.js), rules and all");
});

test("the indicator list: folded until it's opened, and then it stays open", () => {
  const p = Object.create(ChartPane.prototype);
  const on = {};
  let saved = 0;
  Object.assign(p, {
    cfg: { symbol: "CME:NQ1!", tf: "5m", compare: [], indicators: [{ uid: "a", id: "ema", params: {} }] },
    shown: [{ close: 1 }],
    indResults: { a: { value: [5] } },
    app: { persist: () => saved++ },
    closedNote: () => "",
    legendEl: { classList: { toggle: (k, v) => (on[k] = v) }, set innerHTML(v) { this.html = v; } },
  });
  p.updateLegend();
  assert.equal(on.open, false);
  assert.match(p.legendEl.html, /<span>1<i> indicator<\/i><\/span>/);
  assert.ok(!p.legendEl.html.includes("data-uid"));
  p.legendEl.onclick({ target: { closest: (s) => (s === "[data-act]" ? { dataset: { act: "fold" } } : null) } });
  assert.equal(p.cfg.legendCollapsed, false);
  assert.equal(saved, 1);
  assert.match(p.legendEl.html, /data-uid="a"/);
  p.legendEl.onclick({ target: { closest: (s) => (s === "[data-act]" ? { dataset: { act: "fold" } } : null) } });
  assert.equal(p.cfg.legendCollapsed, true);
});
