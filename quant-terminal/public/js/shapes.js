// Drawings an indicator returns as `shapes` (Pine's box.new, line.new and label.new):
//   boxes:  [{ from, to, top, bottom, fill, border, text, textColor, textSize, extend: "right" }]   from/to
//           are bar times; extend "right" runs the box to the chart's right edge (Pine's extend.right)
//   lines:  [{ from, p1, to, p2, color, width, style: "solid" | "dashed" | "dotted" }]
//   labels: [{ time, price, text, color, background, position: "above" | "below" | "center" | "right", size }]
//   A label with a background is drawn like Pine's: a box with a small pointer at (time, price), below
//   it (label.style_label_up), above it (style_label_down) or to its right (style_label_left).
// Times past the latest bar (Pine's bar_index + 10) are drawn that many bars into the future.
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
    const l = this.pane.logicalOf(t);
    return l == null ? null : this.pane.chart.timeScale().logicalToCoordinate(l);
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
        ctx.lineWidth = 1;
        ctx.strokeRect(Math.round(left) + 0.5, Math.round(top) + 0.5, Math.round(w), Math.round(h));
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

  drawLinesAndLabels(ctx) {
    if (!this.series) return;
    for (const l of this.s.lines || []) {
      const x1 = this.x(l.from),
        x2 = this.x(l.to),
        y1 = this.y(l.p1),
        y2 = this.y(l.p2);
      if ([x1, x2, y1, y2].some((v) => v == null)) continue;
      ctx.strokeStyle = l.color || "#2962ff";
      ctx.lineWidth = l.width || 1;
      ctx.setLineDash(l.style === "dashed" ? [6, 4] : l.style === "dotted" ? [2, 3] : []);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    for (const t of this.s.labels || []) {
      const x = this.x(t.time),
        y = this.y(t.price);
      if (x == null || y == null) continue;
      const fs = SIZES[t.size] || 10;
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
      const ty = t.position === "below" ? y + fs + 2 : t.position === "center" ? y + fs / 3 : y - 4;
      if (t.background) {
        const w = ctx.measureText(t.text).width + 8;
        ctx.fillStyle = t.background;
        ctx.fillRect(x - w / 2, ty - fs, w, fs + 4);
      }
      ctx.fillStyle = t.color || "#d1d4dc";
      ctx.fillText(t.text, x, ty);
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
