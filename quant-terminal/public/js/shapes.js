// Drawings an indicator returns as `shapes` (Pine's box.new, line.new and label.new):
//   boxes:  [{ from, to, top, bottom, fill, border, borderWidth, text, textColor, textSize, extend: "right" }]   from/to
//           are bar times; extend "right" runs the box to the chart's right edge (Pine's extend.right)
//   lines:  [{ from, p1, to, p2, color, width, style: "solid" | "dashed" | "dotted", extend: "right" | "left" | "both" }]
//           extend runs the line on past its ends to the chart's edge (Pine's extend.right and so on)
//   labels: [{ time, price, text, color, background, position: "above" | "below" | "center" | "right", size }]
//           text can run over several lines ("Active\n$21,000")
//   A label with a background is drawn like Pine's: a box with a small pointer at (time, price), below
//   it (label.style_label_up), above it (style_label_down) or to its right (style_label_left).
// Times past the latest bar (Pine's bar_index + 10) are drawn that many bars into the future.
// The labels go to the chart's label layer (js/labels.js), which keeps them off each other and off the
// candles; without one (another pane than the price's) they're drawn where they are.
import { isSignal } from "../lib/labels.js";

const SIZES = { tiny: 9, small: 10, normal: 12, large: 14, huge: 18 };

export class IndicatorShapes {
  constructor(pane, shapes = {}) {
    this.pane = pane;
    this.s = { boxes: [], lines: [], labels: [], ...shapes };
    const view = (z, fn) => ({
      zOrder: () => z,
      renderer: () => ({ draw: (target) => target.useMediaCoordinateSpace(({ context, mediaSize }) => fn(context, mediaSize)) }),
    });
    this._views = [view("bottom", (c, m) => this.drawBoxes(c, m)), view("top", (c, m) => this.drawLinesAndLabels(c, m))];
  }

  attached({ series, requestUpdate }) {
    this.series = series;
    this.requestUpdate = requestUpdate;
  }
  detached() {
    this.series = null;
  }
  updateAllViews() {}
  paneViews() {
    return this._views;
  }

  x(t) {
    return this.pane.logicalToX(this.pane.logicalOf(t));
  }
  y(p) {
    return this.series?.priceToCoordinate(p) ?? null;
  }

  drawBoxes(ctx, size) {
    if (!this.series) return;
    for (const b of this.s.boxes || []) {
      const x1 = this.x(b.from),
        x2 = b.extend === "right" ? size.width : this.x(b.to),
        y1 = this.y(b.top),
        y2 = this.y(b.bottom);
      if ([x1, x2, y1, y2].some((v) => v == null) || Math.max(x1, x2) < 0 || Math.min(x1, x2) > size.width) continue;
      const left = Math.min(x1, x2),
        top = Math.min(y1, y2),
        w = Math.abs(x2 - x1),
        h = Math.max(1, Math.abs(y2 - y1));
      if (b.fill) {
        ctx.fillStyle = b.fill;
        ctx.fillRect(left, top, w, h);
      }
      if (b.border) {
        ctx.strokeStyle = b.border;
        ctx.lineWidth = b.borderWidth || 1;
        const o = ctx.lineWidth % 2 ? 0.5 : 0;
        ctx.strokeRect(Math.round(left) + o, Math.round(top) + o, Math.round(w), Math.round(h));
      }
      if (b.text) {
        const fs = SIZES[b.textSize] || 9;
        ctx.font = `${fs}px -apple-system, "Segoe UI", Roboto, sans-serif`;
        ctx.fillStyle = b.textColor || b.border || "#999";
        ctx.textAlign = "right";
        ctx.textBaseline = "middle";
        if (h >= fs * 0.8) ctx.fillText(b.text, left + w - 4, top + h / 2);
      }
    }
  }

  drawLinesAndLabels(ctx, size) {
    if (!this.series) return;
    for (const l of this.s.lines || []) {
      let x1 = this.x(l.from),
        x2 = this.x(l.to),
        y1 = this.y(l.p1),
        y2 = this.y(l.p2);
      if ([x1, x2, y1, y2].some((v) => v == null)) continue;
      if (l.extend && size && x1 !== x2) {
        // run the line on to the chart's edges along its own slope, from its left or right end
        if (x1 > x2) [x1, y1, x2, y2] = [x2, y2, x1, y1];
        const slope = (y2 - y1) / (x2 - x1);
        if (l.extend === "right" || l.extend === "both") {
          const xe = Math.max(x2, size.width);
          y2 += slope * (xe - x2);
          x2 = xe;
        }
        if (l.extend === "left" || l.extend === "both") {
          const xs = Math.min(x1, 0);
          y1 -= slope * (x1 - xs);
          x1 = xs;
        }
      }
      ctx.strokeStyle = l.color || "#2962ff";
      ctx.lineWidth = l.width || 1;
      ctx.setLineDash(l.style === "dashed" ? [6, 4] : l.style === "dotted" ? [2, 3] : []);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    const layer = this.pane.labels;
    const last = layer && this.pane.shown?.at(-1)?.time;
    for (const t of this.s.labels || []) {
      const x = this.x(t.time),
        y = this.y(t.price);
      if (x == null || y == null) continue;
      const fs = SIZES[t.size] || 10;
      if (layer) {
        if (x > -200 && x < (size?.width ?? 1e9) + 200) layer.add(ctx, labelFor(t, x, y, fs, last));
        continue;
      }
      ctx.font = `600 ${fs}px -apple-system, "Segoe UI", Roboto, sans-serif`;
      if (t.background && ["above", "below", "right"].includes(t.position)) {
        this.drawTag(ctx, t, x, y, fs);
        continue;
      }
      if (t.position === "right") {
        // text only, starting just right of the point (label.style_label_left with no background)
        ctx.textAlign = "left";
        ctx.fillStyle = t.color || "#d1d4dc";
        ctx.fillText(t.text, x + 4, y + fs / 3);
        continue;
      }
      ctx.textAlign = "center";
      // one or more lines of text, as a block over, under or centred on the point
      const rows = String(t.text ?? "").split("\n"),
        lh = fs + 2,
        k = rows.length - 1;
      const ty = t.position === "below" ? y + fs + 2 : t.position === "center" ? y + fs / 3 - (k * lh) / 2 : y - 4 - k * lh;
      if (t.background) {
        const w = Math.max(...rows.map((r) => ctx.measureText(r).width)) + 8;
        ctx.fillStyle = t.background;
        ctx.fillRect(x - w / 2, ty - fs, w, fs + 4 + k * lh);
      }
      ctx.fillStyle = t.color || "#d1d4dc";
      rows.forEach((r, j) => ctx.fillText(r, x, ty + j * lh));
    }
  }

  // A label box with a pointer at (x, y): under it, over it, or to its right.
  drawTag(ctx, t, x, y, fs) {
    const w = ctx.measureText(t.text).width + 12,
      h = fs + 8,
      p = 5; // pointer length
    ctx.fillStyle = t.background;
    ctx.beginPath();
    if (t.position === "right") {
      ctx.moveTo(x, y);
      ctx.lineTo(x + p, y - h / 2);
      ctx.lineTo(x + p + w, y - h / 2);
      ctx.lineTo(x + p + w, y + h / 2);
      ctx.lineTo(x + p, y + h / 2);
    } else {
      const s = t.position === "below" ? 1 : -1,
        edge = y + s * p,
        far = edge + s * h;
      ctx.moveTo(x, y);
      ctx.lineTo(x + p, edge);
      ctx.lineTo(x + w / 2, edge);
      ctx.lineTo(x + w / 2, far);
      ctx.lineTo(x - w / 2, far);
      ctx.lineTo(x - w / 2, edge);
      ctx.lineTo(x - p, edge);
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = t.color || "#ffffff";
    ctx.textBaseline = "middle";
    ctx.textAlign = t.position === "right" ? "left" : "center";
    const ty = t.position === "right" ? y : y + (t.position === "below" ? 1 : -1) * (p + h / 2);
    ctx.fillText(t.text, t.position === "right" ? x + p + 6 : x, ty + 0.5);
    ctx.textBaseline = "alphabetic";
  }
}

// What the label layer needs to know about one of an indicator's labels.
export function labelFor(t, x, y, size, lastBar) {
  const c = { text: t.text, color: t.color || "#d1d4dc", background: t.background, size, x, y, order: t.time };
  const side = t.position === "below" ? 1 : t.position === "center" ? 0 : -1;
  if (t.background && side && t.position !== "right" && isSignal(t.text)) return { ...c, kind: "signal", side };
  // prices and names at the right: entry, stop, targets, the names at the ends of levels
  if (t.position === "right") return { ...c, kind: "level", x: x + 5, rank: t.background ? 3 : 6 };
  if (t.position === "center" && !t.background && t.time > lastBar) return { ...c, kind: "level", rank: 6 };
  return { ...c, kind: "note", side };
}

// Fills between two lines an indicator returns (Pine's fill()): [{ a, b, color, colors }], where a
// and b are one value per bar, color is the fill and colors (optional) one colour per bar. With
// colorsA and colorsB (one per bar) the fill fades from line a's colour to line b's, like Pine's
// gradient fill(plot1, plot2, top_value, bottom_value, top_color, bottom_color). The
// stretch between two bars takes the later bar's colour, like TradingView. Where either line has no
// value, there's no fill. Attached to the series of the pane the lines are in.
export class IndicatorFills {
  constructor(pane, fills = []) {
    this.pane = pane;
    this.fills = fills;
    this._view = {
      zOrder: () => "bottom",
      renderer: () => ({ draw: (target) => target.useMediaCoordinateSpace(({ context }) => this.draw(context)) }),
    };
  }
  attached({ series, requestUpdate }) {
    this.series = series;
    this.requestUpdate = requestUpdate;
  }
  detached() {
    this.series = null;
  }
  updateAllViews() {}
  paneViews() {
    return [this._view];
  }

  draw(ctx) {
    if (!this.series) return;
    const ts = this.pane.chart.timeScale(),
      range = ts.getVisibleLogicalRange();
    if (!range) return;
    for (const f of this.fills) {
      const n = Math.min(f.a.length, f.b.length);
      const from = Math.max(0, Math.floor(range.from) - 1),
        to = Math.min(n - 1, Math.ceil(range.to) + 1);
      let px = null,
        pa = null,
        pb = null;
      for (let i = from; i <= to; i++) {
        const a = f.a[i],
          b = f.b[i];
        if (!Number.isFinite(a) || !Number.isFinite(b)) {
          px = null;
          continue;
        }
        const x = ts.logicalToCoordinate(i),
          ya = this.series.priceToCoordinate(a),
          yb = this.series.priceToCoordinate(b);
        if (x == null || ya == null || yb == null) {
          px = null;
          continue;
        }
        const color = f.colorsA ? f.colorsA[i] && f.colorsB?.[i] : f.colors ? f.colors[i] : f.color;
        if (px != null && color) {
          if (f.colorsA) {
            const g = ctx.createLinearGradient(0, (pa + ya) / 2, 0, (pb + yb) / 2 + 0.01);
            g.addColorStop(0, f.colorsA[i]);
            g.addColorStop(1, f.colorsB[i]);
            ctx.fillStyle = g;
          } else ctx.fillStyle = color;
          ctx.beginPath();
          ctx.moveTo(px, pa);
          ctx.lineTo(x, ya);
          ctx.lineTo(x, yb);
          ctx.lineTo(px, pb);
          ctx.closePath();
          ctx.fill();
        }
        px = x;
        pa = ya;
        pb = yb;
      }
    }
  }
}
