// Drag handles for the side panel's width (and a panel's height). Sizes are kept in localStorage.

export const LIMITS = {
  bottom: { min: 120, keepChart: 160, fallback: 320 },
  side: { min: 220, keepChart: 360, fallback: 300 },
  // the tester, screener, heatmap and the rest open the side panel wider: about half the window
  tool: (width = globalThis.innerWidth || 1366) => ({ min: 340, keepChart: 360, fallback: Math.round(Math.min(900, Math.max(520, width * 0.48))) }),
};

// Clamp a dragged size so the panel stays usable and the chart keeps at least `keepChart` px.
export function clampSize(size, available, { min, keepChart }) {
  const max = Math.max(min, available - keepChart);
  return Math.round(Math.min(max, Math.max(min, size)));
}

function load(key, fallback) {
  try { return Number(localStorage.getItem(key)) || fallback; } catch { return fallback; }
}
function save(key, v) {
  try { localStorage.setItem(key, String(v)); } catch { /* storage off */ }
}

// axis "y": handle on the panel's top edge, dragging up makes it taller. axis "x": handle on the left
// edge, dragging left makes it wider; with edge "end", on the right edge (a panel on the left side).
// `key` and `limits` can be functions, for a panel whose size depends on what it shows; reset()
// puts back the size saved for what it shows now.
export function makeResizable(panel, container, { axis, edge = "start", key: keyOf, limits: limitsOf, onResize }) {
  const key = () => (typeof keyOf === "function" ? keyOf() : keyOf);
  const limits = () => (typeof limitsOf === "function" ? limitsOf() : limitsOf);
  const prop = axis === "y" ? "height" : "width";
  const avail = () => (axis === "y" ? container.clientHeight : container.clientWidth);
  const apply = (v) => { panel.style[prop] = `${clampSize(v, avail(), limits())}px`; };
  const reset = () => apply(load(key(), limits().fallback));
  reset();

  const handle = document.createElement("div");
  handle.className = `resize-handle resize-${axis}${edge === "end" ? " at-end" : ""}`;
  handle.title = "Drag to resize, double-click to reset";
  panel.prepend(handle);

  handle.addEventListener("pointerdown", (e) => {
    if (panel.classList.contains("collapsed")) return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    const start = axis === "y" ? e.clientY : e.clientX,
      startSize = panel.getBoundingClientRect()[prop];
    document.body.classList.add(`resizing-${axis}`);
    const move = (ev) => {
      const now = axis === "y" ? ev.clientY : ev.clientX;
      apply(startSize + (edge === "end" ? now - start : start - now));
      onResize?.();
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      document.body.classList.remove(`resizing-${axis}`);
      save(key(), parseFloat(panel.style[prop]));
      onResize?.();
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  });
  handle.addEventListener("dblclick", () => {
    apply(limits().fallback);
    save(key(), limits().fallback);
    onResize?.();
  });
  window.addEventListener("resize", () => apply(parseFloat(panel.style[prop]) || limits().fallback));
  return { reset };
}
