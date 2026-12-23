// HTF Power of Three: the higher-timeframe candle (the trading day by default) drawn to the right of
// the latest bar, as on TradingView. Body pink when it's down and green when it's up, wicks to the
// high and low, a dotted line at the open from where the candle opened, the timeframe above it and,
// optionally, its open, high, low and close beside it. Built from the chart's own bars, so it moves
// with every tick.
// My TradingView PO3 colours: light green / light pink bodies, grey wicks, a grey border on up
// candles and black on down ones.
const UP = "#a5d6a7";
const DOWN = "#f8a5a5";
const BORDER_UP = "#5d606b";
const BORDER_DOWN = "#000000";
const WICK = "#5d606b";
const css = (n, d) => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || d;

export class PowerOfThree {
  constructor(pane, params = {}) {
    this.pane = pane;
    this.p = { tf: "1D", candles: [], size: "Medium", openLine: true, hlLines: true, labels: "Small", prices: true, ...params };
    this._view = {
      zOrder: () => "top",
      renderer: () => ({
        draw: (target) => target.useMediaCoordinateSpace(({ context, mediaSize }) => this.draw(context, mediaSize)),
      }),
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

  draw(ctx, size) {
    const pane = this.pane,
      bars = pane.shown,
      ts = pane.chart.timeScale(),
      s = this.series;
    const candles = this.p.candles || [];
    if (!s || !bars?.length || !candles.length) return;
    const lastX = ts.logicalToCoordinate(bars.length - 1);
    if (lastX == null) return;
    const spacing = ts.options().barSpacing || 6;
    const mult = { Small: 2, Medium: 3, Large: 4.5 }[this.p.size] || 3;
    const w = Math.max(9, Math.min(60, spacing * mult));
    const gap = Math.max(6, spacing * 2);
    const y = (v) => s.priceToCoordinate(v);
    const muted = css("--muted", "#787b86");
    const font = this.p.labels === "Normal" ? 12 : 10;
    ctx.save();
    candles.forEach((c, i) => {
      const x = lastX + spacing * 2 + gap + i * (w + gap);
      const [yo, yh, yl, yc] = [y(c.open), y(c.high), y(c.low), y(c.close)];
      if ([yo, yh, yl, yc].some((v) => v == null)) return;
      const up = c.close >= c.open;
      // wick, then body
      ctx.strokeStyle = WICK;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(x + w / 2) + 0.5, yh);
      ctx.lineTo(Math.round(x + w / 2) + 0.5, yl);
      ctx.stroke();
      ctx.fillStyle = up ? UP : DOWN;
      const top = Math.min(yo, yc),
        h = Math.max(1, Math.abs(yc - yo));
      ctx.fillRect(Math.round(x), top, Math.round(w), h);
      ctx.strokeStyle = up ? BORDER_UP : BORDER_DOWN;
      ctx.strokeRect(Math.round(x) + 0.5, Math.round(top) + 0.5, Math.round(w) - 1, Math.max(0, h - 1));
      // the open line, and the high and low lines, for the candle that's forming, from where it opened
      if (i === candles.length - 1 && (this.p.openLine || this.p.hlLines)) {
        const startX = ts.logicalToCoordinate(pane.logicalOf ? pane.logicalOf(c.start) : 0);
        if (startX != null && startX < x) {
          const level = (yy, dash) => {
            ctx.setLineDash(dash);
            ctx.strokeStyle = muted;
            ctx.beginPath();
            ctx.moveTo(Math.max(0, startX), Math.round(yy) + 0.5);
            ctx.lineTo(x, Math.round(yy) + 0.5);
            ctx.stroke();
          };
          if (this.p.openLine) level(yo, [3, 3]);
          if (this.p.hlLines) {
            level(yh, [1, 3]);
            level(yl, [1, 3]);
          }
          ctx.setLineDash([]);
        }
      }
      ctx.font = `${font}px -apple-system, "Segoe UI", Roboto, sans-serif`;
      ctx.fillStyle = muted;
      ctx.textAlign = "center";
      if (this.p.labels !== "Off") ctx.fillText(this.p.tf, x + w / 2, Math.max(font + 2, yh - 6));
      if (this.p.prices && i === candles.length - 1) {
        ctx.textAlign = "left";
        const fmt = (v) => pane.formatPrice(v);
        const tx = x + w + 4;
        const rows = [["H", c.high, yh], ["O", c.open, yo], ...(Math.abs(yc - yo) > font + 2 ? [["C", c.close, yc]] : []), ["L", c.low, yl]];
        if (pane.labels) {
          for (const [k, v, yy] of rows) pane.labels.add(ctx, { kind: "level", rank: 5, x: tx, y: yy, size: font, weight: 400, text: `${k} ${fmt(v)}`, color: css("--text", "#ffffff") });
          ctx.font = `${font}px -apple-system, "Segoe UI", Roboto, sans-serif`;
        } else if (tx + 40 < size.width) {
          ctx.fillStyle = "#ffffff";
          for (const [k, v, yy] of rows) ctx.fillText(`${k} ${fmt(v)}`, tx, yy + font / 2);
        }
      }
    });
    ctx.restore();
  }
}
