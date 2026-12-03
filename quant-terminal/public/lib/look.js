// Chart appearance: candle colours, background, grid, borders, wicks, last-price line.
// An empty colour means "follow the theme" (candles) or "same as the body" (wicks and borders).
export const LOOK_DEFAULTS = {
  up: "",
  down: "",
  wickUp: "",
  wickDown: "",
  borderUp: "",
  borderDown: "",
  bg: "",
  grid: "both",
  borders: false,
  wicks: true,
  priceLine: true,
};

// One-click candle colours for the palette button on the toolbar. Mostly light ones: they sit
// easier on the eye than dark, heavy colours. The first is mine, from my TradingView charts
// (2 Dec 2026): light cyan up, light coral down, wicks a shade apart.
export const CANDLE_PRESETS = [
  { name: "Mine (TradingView)", up: "#80deea", down: "#f77c80", wickUp: "#4dd0e1", wickDown: "#faa1a4" },
  { name: "Soft green / red", up: "#a5d6a7", down: "#ef9a9a", wickUp: "#81c784", wickDown: "#e57373" },
  { name: "Sky / peach", up: "#90caf9", down: "#ffcc80", wickUp: "#64b5f6", wickDown: "#ffb74d" },
  { name: "Mint / lavender", up: "#b2dfdb", down: "#d1c4e9", wickUp: "#80cbc4", wickDown: "#b39ddb" },
  { name: "Calm grey", up: "#e0e0e0", down: "#90a4ae", wickUp: "#bdbdbd", wickDown: "#78909c" },
  { name: "Classic", up: "#089981", down: "#f23645", wickUp: "#089981", wickDown: "#f23645" },
];

// My candles, the look a fresh install starts with.
const { name: _name, ...MINE } = CANDLE_PRESETS[0];
export const MY_LOOK = Object.freeze({ ...MINE });

const HEX = /^#[0-9a-f]{6}$/i;
const GRIDS = ["both", "vert", "horz", "none"];

export function chartLook(look = {}, theme = {}) {
  const l = { ...LOOK_DEFAULTS, ...look };
  const colour = (v, fallback) => (HEX.test(v || "") ? v : fallback);
  const grid = GRIDS.includes(l.grid) ? l.grid : "both";
  const up = colour(l.up, theme.up),
    down = colour(l.down, theme.down);
  return {
    up,
    down,
    wickUp: colour(l.wickUp, up),
    wickDown: colour(l.wickDown, down),
    borderUp: colour(l.borderUp, up),
    borderDown: colour(l.borderDown, down),
    bg: colour(l.bg, theme.bg),
    vertGrid: grid === "both" || grid === "vert",
    horzGrid: grid === "both" || grid === "horz",
    borders: !!l.borders,
    wicks: l.wicks !== false,
    priceLine: l.priceLine !== false,
  };
}

// Which preset a look matches (its index), or -1 for colours of my own.
export function presetOf(look = {}) {
  const same = (a, b) => String(a || "").toLowerCase() === String(b || "").toLowerCase();
  return CANDLE_PRESETS.findIndex((p) => ["up", "down", "wickUp", "wickDown"].every((k) => same(look[k], p[k])));
}

// Dark or white text, whichever reads better on a colour (the countdown under a light candle).
export function textOn(hex) {
  if (!HEX.test(hex || "")) return "#ffffff";
  const v = parseInt(hex.slice(1), 16);
  const lin = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const lum = 0.2126 * lin(v >> 16) + 0.7152 * lin((v >> 8) & 255) + 0.0722 * lin(v & 255);
  return lum > 0.3 ? "#131722" : "#ffffff";
}
