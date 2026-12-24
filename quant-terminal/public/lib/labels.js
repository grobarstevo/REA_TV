// Where the words on a chart go, so they never pile up. Every label any indicator, trade or alert
// wants drawn comes here as a candidate, and place() decides, the same way each time:
//
//   kind "signal"  a Buy or Sell. The newest few in view keep their full tag, moved clear of the
//                  candles; the older ones (and any that would sit on another label) become a small
//                  arrow in the same colour at the same place. Zoom in, or point at one, to read it.
//   kind "level"   a price at the right (entry, stop, target, a PO3 price, an alert). When two would
//                  overlap they move apart, highest price on top, with a short line back to the real
//                  price. Only a minor one (rank 5 and up: PO3's prices, a line's name) is left out,
//                  when it would end up far from its own price; zoom in and it's back.
//   kind "trade"   a trade's result, beside its exit: moved a little when something's there, and left
//                  out when there's no room near it (its arrows and line stay; point at it to read it).
//                  Those with `must` (the entry and the exit in a trade's replay) go first and are
//                  never left out.
//   kind "note"    the rest (BOS, MSB, EQH...). Shown when there's room; its line stays either way.
//
// A candidate: { kind, x, y, w, h, side: -1 above its point | 1 below | 0 centred, order (newer is
// larger), rank (levels: smaller goes first) }. A trade's y is its label's top, py its exit's price. No drawing here, so the tests can check it.

export const overlaps = (a, b, gap = 2) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

// How many signals keep their full tag: one for about every 130 pixels of chart, 2 at least.
export const fullTags = (width) => Math.max(2, Math.floor(width / 130));

const POINTER = 5; // a tag's pointer
const MINOR = 5; // levels from this rank on are left out rather than shown far from their price
const MAX_SHIFT = 90; // a tag this far from its bar says too little about it: an arrow is better

// where a tag's box goes for a signal whose box starts `off` pixels from its point
const tagBox = (c, off) => ({ x: c.x - c.w / 2, y: c.side < 0 ? c.y - off - c.h : c.y + off, w: c.w, h: c.h });

/**
 * @param {object[]} cands candidates (see above)
 * @param {{width:number,height:number}} size the chart's plot
 * @param {object} o
 *   reserved  boxes nothing may cover (the indicator list, the prices the chart library draws)
 *   candles   (x1, x2) => { top, bottom } | null: how high and low the candles reach there
 *   focusX    where you're pointing, or null: labels at that bar are always shown in full
 * @returns {object[]} [{ c, mode: "full" | "small" | "hidden", box, off }] in the order to draw them
 */
export function place(cands, size, { reserved = [], candles = () => null, focusX = null } = {}) {
  const taken = reserved.map((r) => ({ ...r }));
  const out = [];
  const free = (box, gap) => !taken.some((t) => overlaps(box, t, gap));
  const inside = (box) => box.y >= 0 && box.y + box.h <= size.height;
  const pointed = (c) => focusX != null && Math.abs(c.x - focusX) <= 5;
  const put = (c, mode, box, off = 0) => {
    if (box && mode !== "hidden") taken.push(box);
    out.push({ c, mode, box, off });
  };
  const seen = cands.filter((c) => c.x > -c.w && c.x < size.width + c.w && c.y > -40 && c.y < size.height + 40);
  const of = (kind) => seen.filter((c) => c.kind === kind);

  // The entry and the exit of the trade being replayed come before everything else, and are always
  // shown: at their place, or along from it and further out, and only then back over the candles.
  for (const c of of("trade").filter((x) => x.must).sort((a, b) => a.order - b.order)) {
    const at = ([dx, dy]) => ({ x: Math.max(2, Math.min(size.width - c.w - 2, c.x - c.w / 2 + dx)), y: Math.max(2, Math.min(size.height - c.h - 2, c.y + dy)), w: c.w, h: c.h });
    const spots = [];
    for (let dy = 0; dy <= 180; dy += 12) for (let dx = 0; dx <= 120; dx += 12) for (const x of dx ? [-dx, dx] : [0]) for (const y of dy ? [-dy, dy] : [0]) spots.push([x, y]);
    const cost = ([dx, dy]) => Math.hypot(dx, dy) + (dy * (c.side || 0) < 0 ? 200 : 0);
    put(c, "full", spots.sort((a, b) => cost(a) - cost(b)).map(at).find((b) => free(b, 1)) || at([0, 0]));
  }

  // Prices at the right: the more important first, each as near its own price as there's room.
  // One whose price is off the top or bottom isn't shown (the price scale isn't there either).
  const minor = (c) => (c.rank ?? 9) >= MINOR;
  // A tag goes against the price scale, off the newest candles and PO3's, with a line from its level;
  // plain words stay beside what they name (unless they ask for the scale too: dock).
  const left = (c) => Math.max(0, Math.min(c.dock || c.background ? Infinity : c.x, size.width - c.w - 2));
  // the indicator list opens over the prices and closes again: they stay where they are under it
  const open = (box) => !taken.some((t) => !t.cover && overlaps(box, t, 1));
  const levels = of("level")
    .filter((c) => c.y >= 0 && c.y <= size.height)
    .sort((a, b) => (a.rank ?? 9) - (b.rank ?? 9) || a.y - b.y);
  const major = [];
  for (const c of levels) {
    const at = (dy) => ({ x: left(c), y: Math.max(1, Math.min(size.height - c.h - 1, c.y - c.h / 2 + dy)), w: c.w, h: c.h });
    const far = minor(c) ? Math.max(18, c.h * 1.3) : size.height;
    let box = at(0),
      ok = open(box);
    for (let d = 3; !ok && d <= far; d += 3)
      for (const dy of [d, -d]) if (!ok && open((box = at(dy)))) ok = true;
    if (minor(c)) put(c, ok ? "full" : "hidden", ok ? box : at(0));
    else {
      put(c, "full", ok ? box : at(0));
      major.push(out.at(-1));
    }
    // the last of the major ones is in: put them in the order of their prices, so no two of the
    // short lines back to a price cross
    if (major.length && c === levels.findLast((x) => !minor(x))) inOrder(major, taken);
  }

  // Trade results, newest first
  for (const c of of("trade").filter((x) => !x.must).sort((a, b) => pointed(b) - pointed(a) || (b.order || 0) - (a.order || 0))) {
    const at = (dx, dy) => ({ x: c.x - c.w / 2 + dx, y: c.y + dy, w: c.w, h: c.h });
    const side = c.w / 2 + 9,
      level = (c.py ?? c.y) - c.h / 2 - c.y; // beside the exit instead of over or under it
    const spots = [[0, 0], [-side, level], [side, level]];
    for (let d = 6; d <= 42; d += 6) spots.push([0, d], [0, -d], [-side, level + d], [-side, level - d]);
    const far = ([dx, dy]) => Math.hypot(dx, dy);
    const box = spots.sort((a, b) => far(a) - far(b)).map(([dx, dy]) => at(dx, dy)).find((b) => inside(b) && b.x + b.w <= size.width && free(b, 1));
    put(c, box || pointed(c) ? "full" : "hidden", box || at(0, 0));
  }

  // Signals, newest first
  const signals = of("signal").sort((a, b) => b.order - a.order);
  let room = fullTags(size.width);
  for (const c of [...signals.filter(pointed), ...signals.filter((c) => !pointed(c))]) {
    const always = pointed(c);
    if (always || room > 0) {
      // clear of the candles the tag is as wide as
      const reach = candles(c.x - c.w / 2, c.x + c.w / 2);
      let off = POINTER;
      if (reach) off = Math.max(off, (c.side < 0 ? c.y - reach.top : reach.bottom - c.y) + 3);
      const first = off;
      let box = tagBox(c, off);
      // a little further out when another label is there already
      while (off - first < c.h * 2 && off < MAX_SHIFT && !free(box)) box = tagBox(c, (off += 6));
      const good = off < MAX_SHIFT && inside(box) && free(box);
      if (good || always) {
        put(c, "full", good ? box : tagBox(c, POINTER), good ? off : POINTER);
        room--;
        continue;
      }
    }
    put(c, "small", { x: c.x - 4, y: c.side < 0 ? c.y - 9 : c.y + 2, w: 8, h: 7 });
  }

  // The rest, newest first, where there's room
  for (const c of of("note").sort((a, b) => pointed(b) - pointed(a) || b.order - a.order)) {
    const box = { x: c.left ? c.x : c.x - c.w / 2, y: c.side < 0 ? c.y - c.h - 3 : c.side > 0 ? c.y + 3 : c.y - c.h / 2, w: c.w, h: c.h };
    put(c, pointed(c) || free(box) ? "full" : "hidden", box);
  }
  return out;
}

// Gives the places already found to the same labels, in the order of their prices (highest on top).
function inOrder(list, taken) {
  const slots = list.map((p) => p.box.y).sort((a, b) => a - b);
  const byPrice = [...list].sort((a, b) => a.c.y - b.c.y || (a.c.rank ?? 9) - (b.c.rank ?? 9));
  const next = byPrice.map((p, i) => ({ ...p.box, y: slots[i] }));
  const others = taken.filter((t) => !t.cover && !list.some((p) => p.box === t));
  const clash = (b, i) => others.some((t) => overlaps(b, t, 0)) || next.some((n, j) => j > i && overlaps(b, n, 0));
  if (next.some(clash)) return; // labels of different sizes: as they were
  byPrice.forEach((p, i) => (p.box.y = slots[i])); // the same boxes, so what's taken stays right
}

export const isSignal = (text) => /\b(buy|sell|long|short)\b/i.test(String(text || ""));
