// Thin wrapper over the local server. Writes carry the x-qt header the server requires.
// leaving: the page is being closed, and a request marked keepalive still goes through (browsers
// allow up to 64 KB that way). timeout: give up after so many ms (a computer that went to sleep
// doesn't refuse, it just never answers).
async function req(method, url, body, { leaving = false, timeout = 0 } = {}) {
  const sent = body !== undefined ? JSON.stringify(body) : undefined;
  const res = await fetch(url, {
    method,
    keepalive: leaving && !!sent && sent.length < 60000,
    headers:
      body !== undefined
        ? { "Content-Type": "application/json", "x-qt": "1" }
        : { "x-qt": "1" },
    body: sent,
    ...(timeout ? { signal: AbortSignal.timeout(timeout) } : {}),
  });
  // this request moved the workspace's time stamp on the server: "<before> <now>"
  const stamp = /^(\d+) (\d+)$/.exec(res.headers?.get("x-qt-stamp") || "");
  if (stamp) api.onStamp?.(Number(stamp[1]), Number(stamp[2]));
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  // signed out (or never signed in on this device): to the sign-in page
  if (res.status === 401 && data?.signIn) {
    location.replace("/login.html");
    throw new Error("Sign in first.");
  }
  if (!res.ok) throw Object.assign(new Error(data?.error || (res.status >= 502 && res.status <= 504 ? "Quant Terminal isn't answering right now" : data) || `HTTP ${res.status}`), { status: res.status });
  return data;
}

export const api = {
  get: (u, opts) => req("GET", u, undefined, opts),
  post: (u, b) => req("POST", u, b ?? {}),
  put: (u, b, opts) => req("PUT", u, b ?? {}, opts),
  patch: (u, b) => req("PATCH", u, b ?? {}),
  del: (u) => req("DELETE", u),
  // live: the chart's own refresh of its newest bars
  candles: (symbol, tf, limit = 3000, live = false) =>
    req(
      "GET",
      `/api/candles?symbol=${encodeURIComponent(symbol)}&tf=${encodeURIComponent(tf)}&limit=${limit}${live ? "&live=1" : ""}`,
    ),
  quotes: (symbols) =>
    req("GET", `/api/quotes?symbols=${encodeURIComponent(symbols.join(","))}`),
  search: (q) => req("GET", `/api/search?q=${encodeURIComponent(q)}`),
};

export function download(name, content, type = "text/csv") {
  const blob =
    content instanceof Blob ? content : new Blob([content], { type });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
}

// One number format per number of decimals, made once: making one is slow, and the charts format
// prices all the time (price scale, labels, legends).
const priceFormats = new Map();
export function fmtPrice(v) {
  if (v == null || !Number.isFinite(v)) return "—";
  const a = Math.abs(v);
  if (a >= 1e6) return fmtNum(v);
  const d = a >= 1000 ? 2 : a >= 1 ? (a >= 100 ? 2 : 4) : a >= 0.01 ? 6 : 8;
  let f = priceFormats.get(d);
  if (!f) priceFormats.set(d, (f = new Intl.NumberFormat(undefined, { minimumFractionDigits: Math.min(d, 2), maximumFractionDigits: d })));
  return f.format(v);
}

export function fmtNum(v, d = 2) {
  if (v == null || !Number.isFinite(v)) return "—";
  const a = Math.abs(v);
  if (a >= 1e12) return `${(v / 1e12).toFixed(2)}T`;
  if (a >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (a >= 1e4) return `${(v / 1e3).toFixed(1)}K`;
  return v.toFixed(d);
}

export const fmtPct = (v) =>
  v == null || !Number.isFinite(v)
    ? "—"
    : `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
export const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
// "BINANCE:BTCUSDT" -> "BTCUSDT"; a spread "SPREAD:BINANCE:BTCUSDT / BINANCE:ETHUSDT" -> "BTCUSDT/ETHUSDT".
export const ticker = (id) => {
  const s = String(id || "");
  if (s.startsWith("SPREAD:")) return s.slice(7).split(" ").map((x) => (x.includes(":") ? x.split(":").pop() : x)).join("");
  return s.split(":").pop();
};
export const exchange = (id) => String(id || "").split(":")[0];
