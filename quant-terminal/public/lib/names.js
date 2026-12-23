// Short names: indicators in a chart's list, and what a symbol is called in the phone's watchlist.
// Nothing here changes what an indicator is or how it's worked out, only what it's called on screen.

// Indicators whose own name is long. Everything else is shortened by shortName's rules.
const SHORT = {
  "custom:sr-breaks": "S/R Breaks",
  "custom:smc": "SMC",
  "custom:key-levels": "Key Levels",
  "custom:dynamic-sr": "S/R Levels",
  "custom:rolling-poc": "Rolling POC",
  "custom:cm-macd": "MACD MTF",
  "custom:smas": "SMAs",
  "custom:sott": "Stoch Trend",
  "custom:supertrend-kivanc": "Supertrend",
  "custom:watermark": "Watermark",
  "custom:ict-killzones": "Killzones",
  "custom:smt-divergence": "SMT",
  "custom:liquidity-zones": "Liquidity Zones",
  "custom:ripster-ema-clouds": "EMA Clouds",
  "custom:ema-ribbon-squeeze": "EMA Squeeze",
  clockbar: "Clock",
  pivots: "Pivots",
  pdhl: "Prev. Day H/L",
  ribbon: "MA Ribbon",
  guppy: "Guppy MA",
  vpvr: "VPVR",
  frvp: "FRVP",
  markov: "Markov Regime",
};

export function shortName(def) {
  if (!def) return "";
  if (SHORT[def.id]) return SHORT[def.id];
  const name = String(def.name || def.id || "");
  // "Relative Strength Index (RSI)" is RSI; "(bull, bear, sideways)" isn't a name
  const abbr = /\(([^)]+)\)$/.exec(name)?.[1].split(" / ")[0];
  if (abbr && abbr.length <= 12 && !abbr.includes(",")) return abbr;
  const plain = name.replace(/\s*\([^)]*\)\s*$/, "").replace(/^\[[^\]]*\]\s*/, "").replace(/^LuxAlgo\s*-\s*/, "") || name;
  return plain.length > 26 ? `${plain.slice(0, 25).trimEnd()}…` : plain;
}

const valueOf = (ind, input) => ind.params?.[input.key] ?? input.default;

// What to call each indicator on a chart: { uid: name }. Two of the same kind are told apart by the
// first setting they differ in ("UT Bot · ATR period 300"), or numbered when their settings match.
export function indicatorNames(list, byId, chartTf = "") {
  const out = {};
  const groups = new Map();
  for (const ind of list) {
    const def = byId[ind.id];
    if (!def) continue;
    const tf = ind.tf && ind.tf !== chartTf ? ` (${ind.tf})` : "";
    const name = `${shortName(def)}${tf}`;
    out[ind.uid] = name;
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push({ ind, def });
  }
  for (const [name, twins] of groups) {
    if (twins.length < 2) continue;
    // numbers say more than Show and Hide, so they're tried first
    const inputs = [...(twins[0].def.inputs || [])].sort((a, b) => (typeof a.default === "number" ? 0 : 1) - (typeof b.default === "number" ? 0 : 1));
    const differs = twins.every((t) => t.def === twins[0].def) && inputs.find((i) => i.type !== "time" && new Set(twins.map((t) => String(valueOf(t.ind, i)))).size === twins.length);
    twins.forEach((t, k) => {
      const v = differs && valueOf(t.ind, differs);
      const label = differs && String(differs.label || differs.key).replace(/\s*\([^)]*\)/g, "");
      out[t.ind.uid] = differs ? `${name} · ${String(v).startsWith("ind:") ? `#${k + 1}` : `${label} ${v}`}` : `${name} #${k + 1}`;
    });
  }
  return out;
}

// Every setting in words, for the tooltip and the phone's indicator sheet: [["ATR period", "300"], ...]
export const settingsOf = (ind, def) =>
  (def?.inputs || []).map((i) => {
    const v = valueOf(ind, i);
    if (i.type === "time") return [i.label, v ? new Date(v * 1000).toLocaleDateString() : "not set"];
    return [i.label, String(v).startsWith("ind:") ? "another indicator" : String(v)];
  });

// ---------- symbols ----------
const FUTURES = {
  NQ: ["Nasdaq 100 E-mini", "100", "#0a8fbf"],
  MNQ: ["Nasdaq 100 Micro", "100", "#0a8fbf"],
  ES: ["S&P 500 E-mini", "500", "#c2183a"],
  MES: ["S&P 500 Micro", "500", "#c2183a"],
  YM: ["Dow E-mini", "30", "#1597d4"],
  MYM: ["Dow Micro", "30", "#1597d4"],
  RTY: ["Russell 2000 E-mini", "2K", "#7e57c2"],
  M2K: ["Russell 2000 Micro", "2K", "#7e57c2"],
  GC: ["Gold", "Au", "#c79200"],
  MGC: ["Gold Micro", "Au", "#c79200"],
  SI: ["Silver", "Ag", "#8d90a0"],
  HG: ["Copper", "Cu", "#b3622c"],
  CL: ["Crude oil", "Oil", "#3a3f4d"],
  MCL: ["Crude oil Micro", "Oil", "#3a3f4d"],
  NG: ["Natural gas", "Gas", "#3f6fb0"],
  ZN: ["10-year Treasury note", "10Y", "#33691e"],
  ZB: ["30-year Treasury bond", "30Y", "#33691e"],
  "6E": ["Euro", "€", "#1f4fb5"],
  "6B": ["British pound", "£", "#1f4fb5"],
};
const NAMES = {
  TSLA: "Tesla", NVDA: "NVIDIA", AAPL: "Apple", AMZN: "Amazon", META: "Meta Platforms", PLTR: "Palantir", MSFT: "Microsoft", GOOGL: "Alphabet A", GOOG: "Alphabet C",
  AMD: "AMD", NFLX: "Netflix", SPY: "S&P 500 ETF", QQQ: "Nasdaq 100 ETF", DIA: "Dow ETF", IWM: "Russell 2000 ETF",
  "^FTSE": "UK 100", "^GSPC": "S&P 500", "^IXIC": "Nasdaq Composite", "^DJI": "Dow Jones", "^VIX": "Volatility index",
  XAUUSD: "Gold, spot", XAGUSD: "Silver, spot",
};
const COINS = { BTC: "Bitcoin", ETH: "Ethereum", SOL: "Solana", XRP: "XRP", DOGE: "Dogecoin", ADA: "Cardano", BNB: "BNB" };
const MONEY = { USD: "U.S. dollar", EUR: "Euro", GBP: "British pound", JPY: "Japanese yen", CAD: "Canadian dollar", CHF: "Swiss franc", AUD: "Australian dollar", NZD: "New Zealand dollar", RSD: "Serbian dinar" };
const COLOURS = ["#5c6bc0", "#00897b", "#c2185b", "#6d4c41", "#455a64", "#7b1fa2", "#2e7d32", "#ad5a00"];

// { name, badge, color }: its full name ("" when nobody here knows it), and the letters and colour of
// its round badge. Letters of our own, not anyone's logo.
export function symbolLook(id) {
  const [ex, t = ""] = String(id || "").includes(":") ? String(id).split(/:(.*)/s) : ["", String(id || "")];
  const root = ex === "CME" ? /^([A-Z0-9]{2,3}?)(?:\d!|[FGHJKMNQUVXZ]20\d{2})$/.exec(t)?.[1] : null;
  if (root && FUTURES[root]) {
    const [name, badge, color] = FUTURES[root];
    return { name: `${name} futures`, badge, color };
  }
  const color = COLOURS[[...t].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % COLOURS.length];
  if (NAMES[t]) return { name: NAMES[t], badge: /^XAU/.test(t) ? "Au" : /^XAG/.test(t) ? "Ag" : t.replace(/^\^/, "").slice(0, 1), color: /^XAU/.test(t) ? "#c79200" : color };
  const coin = /^([A-Z0-9]+?)(USDT|USDC|USD|EUR)(?:\.P)?$/.exec(t);
  if (coin && COINS[coin[1]]) return { name: `${COINS[coin[1]]} / ${MONEY[coin[2]] || coin[2]}`, badge: coin[1].slice(0, 1), color: coin[1] === "BTC" ? "#e07b00" : color };
  if (/^[A-Z]{6}$/.test(t) && MONEY[t.slice(0, 3)] && MONEY[t.slice(3)]) return { name: `${MONEY[t.slice(0, 3)]} / ${MONEY[t.slice(3)]}`, badge: t.slice(0, 2), color };
  return { name: "", badge: t.replace(/[^A-Z0-9]/gi, "").slice(0, 1).toUpperCase() || "?", color };
}

// The day's change in points, from the price and its percent change (all a quote gives).
export function changeOf(price, pct) {
  if (!Number.isFinite(price) || !Number.isFinite(pct) || pct <= -100) return null;
  return price - price / (1 + pct / 100);
}
