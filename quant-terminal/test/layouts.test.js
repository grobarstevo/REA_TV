// Chart layouts (public/lib/layouts.js): 1 to 8 charts, every one a valid CSS grid (each chart a
// filled rectangle, so the browser doesn't throw the whole layout away), and the old ids still open.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LAYOUTS, BY_LAYOUT, layoutOf, cellsOf, gridCss, layoutIcon, dragTracks, normTracks } from "../public/lib/layouts.js";

test("every layout is a valid grid: charts a, b, c... each a filled rectangle, none overlapping", () => {
  for (const l of LAYOUTS) {
    const grid = l.rows.map((r) => r.split(" "));
    const cols = grid[0].length;
    assert.ok(grid.every((r) => r.length === cols), `${l.id}: every row as wide`);
    const letters = [...new Set(grid.flat())].sort();
    assert.deepEqual(letters, Array.from({ length: l.count }, (_, k) => String.fromCharCode(97 + k)), `${l.id}: letters a to ${l.count}`);
    const cells = cellsOf(l);
    let area = 0;
    cells.forEach(([r, c, rs, cs], k) => {
      const letter = String.fromCharCode(97 + k);
      for (let i = r; i < r + rs; i++) for (let j = c; j < c + cs; j++) assert.equal(grid[i][j], letter, `${l.id}: ${letter} is a rectangle`);
      area += rs * cs;
    });
    assert.equal(area, cols * grid.length, `${l.id}: the charts fill the grid`);
    assert.ok(l.count >= 1 && l.count <= 8, `${l.id}: 1 to 8 charts`);
    assert.match(gridCss(l).areas, /^"[a-h ]+"( "[a-h ]+")*$/);
    assert.equal((layoutIcon(l).match(/<rect /g) || []).length, l.count);
  }
});

test("every count from 1 to 8 has a choice, ids are unique, and saved layouts still open", () => {
  for (let n = 1; n <= 8; n++) assert.ok(LAYOUTS.some((l) => l.count === n), `${n} charts`);
  assert.equal(new Set(LAYOUTS.map((l) => l.id)).size, LAYOUTS.length);
  for (const id of ["1", "2v", "2h", "3", "3b", "4", "6", "8"]) assert.ok(BY_LAYOUT[id], id);
  assert.equal(layoutOf("3b").rows.join("/"), "a b/c c"); // my NQ and GC tabs: two on top, one below
  assert.equal(layoutOf("16").id, "8");
  assert.equal(layoutOf("nonsense").id, "1");
  assert.equal(layoutOf(3).id, "3");
});

test("dragging a divider between charts trades size between the two next to it, and it's kept", () => {
  const l = layoutOf("3b"); // two on top, one wide below
  assert.equal(gridCss(l).columns, "repeat(2, minmax(0, 1fr))", "same sizes until you drag");
  const cols = dragTracks([600, 600], 1, 150);
  assert.deepEqual(cols, [1.25, 0.75], "the left chart 150px wider, the right one 150px narrower");
  assert.equal(gridCss(l, { cols, rows: [1, 1] }).columns, "minmax(0, 1.25fr) minmax(0, 0.75fr)");
  assert.deepEqual(dragTracks([600, 600], 1, 5000), [1.8667, 0.1333], "the other chart keeps at least 80px");
  assert.deepEqual(dragTracks([300, 300, 300], 2, -100), [1, 0.6667, 1.3333], "only the two either side change");
  assert.equal(gridCss(l, { cols: [1, 1, 1] }).columns, "repeat(2, minmax(0, 1fr))", "sizes for another layout are ignored");
  assert.deepEqual(normTracks([200, 600]), [0.5, 1.5]);
});
