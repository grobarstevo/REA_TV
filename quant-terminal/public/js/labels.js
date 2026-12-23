// The one layer that writes the labels on a chart (Buy and Sell tags, entry and target prices, trade
// results, BOS and the like). The indicators' drawings, PO3, your trades and your alerts hand their
// labels over while they draw (add), and this layer, always the last, places them all together so
// none sits on another (lib/labels.js) and writes them.
import { place } from "../lib/labels.js";

const FONT = '-apple-system, "Segoe UI", Roboto, sans-serif';
const fontOf = (c) => `${c.weight || 600} ${c.size || 10}px ${FONT}`;

export class LabelLayer {
  constructor(pane) {
    this.pane = pane;
    this.cands = [];
    this.placed = [];
    this._view = {
      zOrder: () => "top",
      renderer: () => ({ draw: (target) => target.useMediaCoordinateSpace(({ context, mediaSize }) => this.draw(context, mediaSize)) }),
    };
  }
  attached({ series, requestUpdate }) {
    this.series = series;
    this.requestUpdate = requestUpdate;
  }
  detached() {
    this.series = null;
    this.cands = [];
  }
  updateAllViews() {}
  paneViews() {
    return [this._view];
  }

  // c: { kind, x, y, side, order, rank, text, color, background, size, left }; its size is measured here
  add(ctx, c) {
    ctx.font = fontOf(c);
    c.rows = String(c.text ?? "").split("\n");
    c.lh = (c.size || 10) + 2;
    const padX = c.background || c.kind === "level" ? 6 : 1;
    c.w = Math.max(...c.rows.map((r) => ctx.measureText(r).width)) + 2 * padX;
    c.h = c.rows.length * c.lh + (c.background ? 6 : 2);
    this.cands.push(c);
  }

  draw(ctx, size) {
    if (this.series) this.pane.drawMarkerWords?.(ctx, size);
    const cands = this.cands;
    this.cands = [];
    if (!this.series || !cands.length) return void (this.placed = []);
    this.placed = place(cands, size, { reserved: this.pane.labelReserved?.(ctx, size) || [], candles: (a, b) => this.pane.candleReach?.(a, b) || null, focusX: this.pane.focusX?.() ?? null });
    const Z = { small: 0, note: 1, signal: 2, level: 3, trade: 4 };
    const z = (p) => (p.mode === "small" ? Z.small : Z[p.c.kind]);
    ctx.save();
    for (const p of [...this.placed].reverse().sort((a, b) => z(a) - z(b))) {
      if (p.mode === "small") this.arrow(ctx, p.c);
      else if (p.mode === "full") this.write(ctx, p);
    }
    ctx.restore();
  }

  // an older signal: a small arrow at its point, in its own colour
  arrow(ctx, c) {
    const s = c.side < 0 ? -1 : 1;
    ctx.fillStyle = c.background || c.color;
    ctx.beginPath();
    ctx.moveTo(c.x, c.y + s * 2);
    ctx.lineTo(c.x + 4, c.y + s * 9);
    ctx.lineTo(c.x - 4, c.y + s * 9);
    ctx.closePath();
    ctx.fill();
  }

  write(ctx, { c, box, off }) {
    const { x, y, w, h } = box;
    const mid = y + h / 2;
    const fill = c.background || (c.kind === "level" ? this.pane.paper?.() || "rgba(19,23,34,.82)" : null);
    if (c.kind === "signal") {
      const s = c.side < 0 ? -1 : 1,
        edge = s < 0 ? y + h : y;
      ctx.fillStyle = ctx.strokeStyle = fill || c.color;
      if (off > 6) {
        // moved clear of the candles: a thin line back to its bar
        ctx.lineWidth = 1;
        ctx.globalAlpha = 0.7;
        ctx.beginPath();
        ctx.moveTo(c.x, c.y);
        ctx.lineTo(c.x, edge);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      ctx.beginPath();
      ctx.moveTo(c.x, edge - s * 5);
      ctx.lineTo(c.x + 5, edge + s * 0.5);
      ctx.lineTo(c.x - 5, edge + s * 0.5);
      ctx.closePath();
      ctx.fill();
    }
    const from = c.background && !c.dock ? Math.min(c.x, x - 9) : x - 9;
    if (c.kind === "level" && (Math.abs(mid - c.y) > 2 || from < x - 10 || (!c.dock && x < c.x - 2))) {
      // not beside its own price or its line: a thin line from there to it
      ctx.strokeStyle = c.background || c.color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(from, c.y);
      ctx.lineTo(x - 6, c.y);
      ctx.lineTo(x, mid);
      ctx.stroke();
    } else if (c.kind === "level" && c.background && !c.dock) {
      ctx.fillStyle = c.background;
      ctx.beginPath();
      ctx.moveTo(x - 5, mid);
      ctx.lineTo(x + 0.5, y + 3);
      ctx.lineTo(x + 0.5, y + h - 3);
      ctx.closePath();
      ctx.fill();
    }
    if (c.kind === "trade" && c.py != null && (c.py < y - 16 || c.py > y + h + 16)) {
      ctx.strokeStyle = fill || c.color; // moved: a line back to its exit
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(c.x, c.py);
      ctx.lineTo(x + w / 2, mid);
      ctx.stroke();
    }
    if (fill) {
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, y, w, h, 3);
      else ctx.rect(x, y, w, h);
      if (c.background) {
        // on the chart's own colour first: a see-through tag would show the lines it covers
        ctx.fillStyle = this.pane.paper?.(1) || "#131722";
        ctx.fill();
      }
      ctx.fillStyle = fill;
      ctx.fill();
    }
    ctx.font = fontOf(c);
    ctx.fillStyle = c.color || "#d1d4dc";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    c.rows.forEach((r, j) => {
      const ty = mid + (j - (c.rows.length - 1) / 2) * c.lh + 0.5;
      if (!fill) {
        // no tag behind it: a thin edge in the chart's colour, so it reads over candles
        ctx.strokeStyle = this.pane.paper?.(0.85) || "rgba(19,23,34,.85)";
        ctx.lineWidth = 3;
        ctx.lineJoin = "round";
        ctx.strokeText?.(r, x + w / 2, ty);
      }
      ctx.fillText(r, x + w / 2, ty);
    });
  }
}
