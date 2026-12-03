// Chart layouts (public/lib/layouts.js): 1 to 8 charts, every one a valid CSS grid (each chart a
// filled rectangle, so the browser doesn't throw the whole layout away), and the old ids still open.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LAYOUTS, BY_LAYOUT, layoutOf, cellsOf, gridCss, layoutIcon } from "../public/lib/layouts.js";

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
