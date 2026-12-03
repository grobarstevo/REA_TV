// Chart layouts, 1 to 8 charts, like TradingView's layout menu. Each is a CSS grid drawn as rows of
// letters: chart 1 is "a", chart 2 "b" and so on, and a letter repeated spans those cells.
// "a b" / "c c" is two charts on top and one wide chart below. The first ids ("1", "2v", "3b"...)
// are the app's original layouts, kept so saved views still open.
export const LAYOUTS = [
  ["1", "1 chart", ["a"]],
  ["2v", "2 side by side", ["a b"]],
  ["2h", "2 stacked", ["a", "b"]],
  ["3cols", "3 side by side", ["a b c"]],
  ["3rows", "3 stacked", ["a", "b", "c"]],
  ["3", "1 big on the left, 2 on the right", ["a b", "a c"]],
  ["3right", "2 on the left, 1 big on the right", ["a c", "b c"]],
  ["3b", "2 on top, 1 wide below", ["a b", "c c"]],
  ["3top", "1 wide on top, 2 below", ["a a", "b c"]],
  ["4", "4 in a square", ["a b", "c d"]],
  ["4cols", "4 side by side", ["a b c d"]],
  ["4rows", "4 stacked", ["a", "b", "c", "d"]],
  ["4left", "1 big on the left, 3 on the right", ["a b", "a c", "a d"]],
  ["4right", "3 on the left, 1 big on the right", ["a d", "b d", "c d"]],
  ["4top", "1 wide on top, 3 below", ["a a a", "b c d"]],
  ["4bottom", "3 on top, 1 wide below", ["a b c", "d d d"]],
  ["5top2", "2 on top, 3 below", ["a a a b b b", "c c d d e e"]],
  ["5top3", "3 on top, 2 below", ["a a b b c c", "d d d e e e"]],
  ["5cols", "5 side by side", ["a b c d e"]],
  ["5left", "1 big on the left, 4 on the right", ["a b c", "a d e"]],
  ["5right", "4 on the left, 1 big on the right", ["a b e", "c d e"]],
  ["5top", "1 wide on top, 4 below", ["a a a a", "b c d e"]],
  ["5stack", "1 big on the left, 4 stacked on the right", ["a b", "a c", "a d", "a e"]],
  ["6", "3 across, 2 down", ["a b c", "d e f"]],
  ["6rows", "2 across, 3 down", ["a b", "c d", "e f"]],
  ["6cols", "6 side by side", ["a b c d e f"]],
  ["6big", "1 big, 5 around it", ["a a b", "a a c", "d e f"]],
  ["7top3", "3 on top, 4 below", ["a a a a b b b b c c c c", "d d d e e e f f f g g g"]],
  ["7top4", "4 on top, 3 below", ["a a a b b b c c c d d d", "e e e e f f f f g g g g"]],
  ["7left", "1 big on the left, 6 on the right", ["a a b c d", "a a e f g"]],
  ["8", "4 across, 2 down", ["a b c d", "e f g h"]],
  ["8rows", "2 across, 4 down", ["a b", "c d", "e f", "g h"]],
].map(([id, name, rows]) => ({ id, name, rows, count: new Set(rows.join(" ").split(" ")).size }));

export const BY_LAYOUT = Object.fromEntries(LAYOUTS.map((l) => [l.id, l]));

// A layout from a saved id. The old 16-chart layout became the 8-chart one.
export const layoutOf = (id) => BY_LAYOUT[String(id)] || (String(id) === "16" ? BY_LAYOUT["8"] : BY_LAYOUT["1"]);

// Each chart's cell in the grid: [row, column, rows tall, columns wide], 0-based, in chart order.
export function cellsOf(layout) {
  const grid = layout.rows.map((r) => r.split(" "));
  const out = [];
  for (let k = 0; k < layout.count; k++) {
    const letter = String.fromCharCode(97 + k);
    let r0 = Infinity, c0 = Infinity, r1 = -1, c1 = -1;
    grid.forEach((row, r) =>
      row.forEach((x, c) => {
        if (x !== letter) return;
        r0 = Math.min(r0, r);
        c0 = Math.min(c0, c);
        r1 = Math.max(r1, r);
        c1 = Math.max(c1, c);
      }),
    );
    out.push([r0, c0, r1 - r0 + 1, c1 - c0 + 1]);
  }
  return out;
}

// The layout as CSS grid settings. `sizes` ({ cols, rows }, relative widths and heights) is how
// you dragged the dividers between the charts; without it, every column and row is the same size.
export function gridCss(layout, sizes = null) {
  const cols = layout.rows[0].split(" ").length,
    rows = layout.rows.length;
  const track = (list, n) =>
    Array.isArray(list) && list.length === n && list.every((v) => Number.isFinite(v) && v > 0)
      ? list.map((v) => `minmax(0, ${+v.toFixed(4)}fr)`).join(" ")
      : `repeat(${n}, minmax(0, 1fr))`;
  return {
    columns: track(sizes?.cols, cols),
    rows: track(sizes?.rows, rows),
    areas: layout.rows.map((r) => `"${r}"`).join(" "),
  };
}

// Dragging the divider between track k-1 and track k by `delta` px: those two trade size, neither
// smaller than `min` px. Returns the new sizes as fractions that add up to the number of tracks.
export function dragTracks(px, k, delta, min = 80) {
  const t = px.slice();
  const d = Math.max(min - t[k - 1], Math.min(t[k] - min, delta));
  if (t[k - 1] + t[k] >= 2 * min) {
    t[k - 1] += d;
    t[k] -= d;
  }
  return normTracks(t);
}

// Track sizes in px as fractions that add up to the number of tracks.
export function normTracks(px) {
  const sum = px.reduce((a, b) => a + b, 0) || 1;
  return px.map((v) => +((v / sum) * px.length).toFixed(4));
}

// A small picture of the layout, for its button.
export function layoutIcon(layout, w = 22, h = 16) {
  const cols = layout.rows[0].split(" ").length,
    rows = layout.rows.length;
  const cw = (w - 2) / cols,
    ch = (h - 2) / rows;
  const rects = cellsOf(layout)
    .map(([r, c, rs, cs]) => `<rect x="${(1 + c * cw + 0.5).toFixed(2)}" y="${(1 + r * ch + 0.5).toFixed(2)}" width="${(cs * cw - 1).toFixed(2)}" height="${(rs * ch - 1).toFixed(2)}" rx="1"/>`)
    .join("");
  return `<svg class="layout-ico" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true">${rects}</svg>`;
}
