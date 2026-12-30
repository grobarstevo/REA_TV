// The replay of one of today's trades (Today's trades > Replay, or a tap on the trade on a chart):
// your own chart, with the indicators you have on that market, played from the lead-up to the entry
// until a little after the exit. Save it as a video or a picture before the day's are erased:
// the whole clip, or with Trim only the part between two handles.
//
// The candles come from the server's clip (lib/trades.js): 1-minute ones for the day before, so the
// indicators have their history, and fine ones (5 seconds or so) from the lead-up on, so the
// forming candle moves as it did. It's a real chart (ChartPane) that is fed those instead of live
// prices; nothing it does is saved to your views.
import { api, download, esc, fmtPrice } from "./api.js";
import { ChartPane } from "./chart.js";
import { bucketStart, parseTf } from "../lib/series.js";
import { anchorOf, offsetIn } from "../lib/sessions.js";
import { chartFamily, signed, money } from "../lib/trades.js";
import { lasted } from "./trades.js";

const TFS = ["1m", "2m", "3m", "5m", "15m"];
const FPS = 20;
const unpack = ([time, open, high, low, close, volume]) => ({ time, open, high, low, close, volume });

// The clip as frames at one timeframe: { full: every bar, frames: [{ i: which bar is forming, bar:
// it so far, t: the moment (UTC seconds) }] }. One frame per fine candle.
export function framesOf(clip, tf, anchor = null) {
  const minutes = clip.minutes.map(unpack);
  const fine = clip.fine.length ? clip.fine.map(unpack) : minutes.filter((b) => b.time >= clip.from);
  const step = clip.fine.length ? clip.step : 60;
  const start = fine[0]?.time ?? Infinity;
  const full = [],
    frames = [];
  for (const b of [...minutes.filter((x) => x.time < start), ...fine]) {
    const time = bucketStart(b.time, tf, anchor);
    let cur = full.at(-1);
    if (!cur || cur.time !== time) full.push((cur = { ...b, time }));
    else {
      cur.high = Math.max(cur.high, b.high);
      cur.low = Math.min(cur.low, b.low);
      cur.close = b.close;
      cur.volume += b.volume || 0;
    }
    if (b.time >= start) frames.push({ i: full.length - 1, bar: { ...cur }, t: b.time + step });
  }
  return { full, frames, step };
}

// Your chart's set-up for this market: the open chart if it's on it, else another in this view.
function setupFor(app, family) {
  const on = (p) => chartFamily(p.cfg.symbol) === family;
  const p = (app.active && on(app.active) && app.active) || app.panes.find(on);
  return { tf: TFS.includes(p?.cfg.tf) ? p.cfg.tf : "5m", indicators: structuredClone((p || app.active)?.cfg.indicators || []) };
}

class ClipPane extends ChartPane {
  constructor(app, el, clip, cfg) {
    const host = {
      settings: { ...app.settings, clock: false, countdown: false, syncCrosshair: false, hideCandles: app.settings.hideCandles },
      tool: "cursor",
      extras: { events: app.extras?.events || [], alerts: [], trades: [{ ...clip.trade, accounts: 1 }] },
      getDrawings: (s) => app.getDrawings(s),
      every: (ms) => ms,
      toast: () => {},
      queueRefresh: (p) => !p.dead && p.render(false),
    };
    for (const k of ["setActive", "persist", "saveDrawings", "clearSyncedCrosshair", "onPrice", "openSymbolSearch", "openIndicatorSettings", "setTool"]) host[k] = () => {};
    super(host, el, { symbol: clip.symbol, type: "candles", compare: [], log: false, legendCollapsed: true, ...cfg });
    host.panes = [this];
    this.clip = clip;
    this.mtf = {};
    this.drawings.setItems(app.getDrawings(clip.symbol));
    this.build();
  }
  build() {
    const { full, frames, step } = framesOf(this.clip, this.cfg.tf, anchorOf(this.clip.symbol));
    this.full = full;
    this.frames = frames;
    this.fineStep = step; // seconds a frame covers
    this.k = -1;
    this.fresh = true;
  }
  startLive() {} // nothing live in here
  reload() {}
  // Show frame k: a new bar draws the chart and its indicators again, otherwise only the last candle moves.
  show(k) {
    const f = this.frames[k];
    if (!f || this.dead) return;
    const same = !this.fresh && this.k >= 0 && this.frames[this.k].i === f.i;
    this.k = k;
    this.bars = same ? this.bars : this.full.slice(0, f.i + 1);
    this.bars[f.i] = f.bar;
    this.replay = { index: f.i, playing: false, until: f.t * 1000 };
    if (same) {
      this.shown = this.bars;
      this.main.update(this.pointFor(f.bar));
      this.extras.update();
      return;
    }
    const first = this.fresh;
    this.fresh = false;
    this.render(first);
    if (first) {
      const n = this.shown.length;
      this.chart.timeScale().setVisibleLogicalRange({ from: n - (this.el.clientWidth < 600 ? 45 : 80), to: n + 10 });
    }
  }
  // Whether everything its indicators read has arrived (daily bars, the SMT market)
  get waiting() {
    return Object.values(this.mtfLoading || {}).some(Boolean) || !!this.pairLoading;
  }
  // The frame a moment falls in
  frameAt(ms) {
    const i = this.frames.findIndex((f) => f.t * 1000 > ms);
    return i < 0 ? this.frames.length - 1 : i;
  }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const NY = "America/New_York";
const clockAt = (t) => {
  const d = new Date((t + offsetIn(NY, t)) * 1000);
  const h = d.getUTCHours();
  return `${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, "0")} ${h < 12 ? "AM" : "PM"} NY`;
};
const fileName = (t, ext, part = null) => {
  const d = new Date(t.entryTime);
  const two = (n) => String(n).padStart(2, "0");
  const hm = (x) => `${two(x.getHours())}${two(x.getMinutes())}`;
  return `${t.root}-${t.dir > 0 ? "long" : "short"}-${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${hm(d)}${part ? `-part-${part.map((s) => hm(new Date(s * 1000))).join("-")}` : ""}.${ext}`;
};

// One picture of the replay: a strip with the trade over the chart. No account names in it, so it's
// fine to share.
function paint(canvas, pane, { css }) {
  const ctx = canvas.getContext("2d"),
    { width: W, height: H } = canvas,
    head = 56;
  const t = pane.clip.trade,
    f = pane.frames[pane.k];
  const ended = t.exitTime && t.exitTime <= f.t * 1000;
  ctx.fillStyle = css("--panel");
  ctx.fillRect(0, 0, W, H);
  ctx.drawImage(pane.chart.takeScreenshot(true), 0, head, W, H - head);
  ctx.textBaseline = "middle";
  ctx.font = '700 22px -apple-system, "Segoe UI", Roboto, sans-serif';
  ctx.textAlign = "left";
  ctx.fillStyle = css("--text");
  const name = `${t.root} · ${pane.cfg.tf}`;
  ctx.fillText(name, 18, head / 2);
  let x = 18 + ctx.measureText(name).width + 22;
  ctx.fillStyle = css(t.dir > 0 ? "--up" : "--down");
  const side = `${t.dir > 0 ? "Long" : "Short"} ${t.qty}`;
  ctx.fillText(side, x, head / 2);
  x += ctx.measureText(side).width + 22;
  ctx.font = '500 20px -apple-system, "Segoe UI", Roboto, sans-serif';
  ctx.fillStyle = css("--muted");
  ctx.fillText(`${fmtPrice(t.entry)}${ended ? ` → ${fmtPrice(t.exit)}` : ""}   ${clockAt(f.t)}`, x, head / 2);
  if (ended) {
    ctx.font = '700 22px -apple-system, "Segoe UI", Roboto, sans-serif';
    ctx.textAlign = "right";
    ctx.fillStyle = css(t.points >= 0 ? "--up" : "--down");
    ctx.fillText(`${signed(t.points)} pts${t.pnl != null ? `  ${money(t.pnl)}` : ""}`, W - 18, head / 2);
  }
}

// An off-screen chart of its own, so the file is 1280 × 720 whatever the size of the screen.
async function offscreen(app, clip, cfg, fn, start = 0) {
  const box = document.createElement("div");
  box.className = "pane replay-offscreen";
  document.body.appendChild(box);
  const pane = new ClipPane(app, box, clip, cfg);
  const canvas = document.createElement("canvas");
  canvas.width = 1280;
  canvas.height = 720;
  const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  try {
    await wait(60); // it takes its size
    pane.show(start);
    for (let i = 0; i < 40 && pane.waiting; i++) await wait(100);
    return await fn(pane, canvas, () => paint(canvas, pane, { css }));
  } finally {
    pane.destroy();
    box.remove();
  }
}
// A trimmed part is [first frame, last frame] of a clip of n. One end moved to frame k: it stays
// inside the clip and at least a few frames from the other end, which doesn't move.
const LEAST = 4;
export function moveEnd([a, b], end, k, n) {
  const least = Math.min(LEAST, n - 1);
  return end ? [a, Math.min(n - 1, Math.max(a + least, k))] : [Math.max(0, Math.min(b - least, k)), b];
}
// The part Trim starts with: from 2 minutes before the entry to a minute after the exit.
export function aroundTrade(pane, t) {
  const n = pane.frames.length;
  const s = (sec) => Math.ceil(sec / pane.fineStep);
  const from = moveEnd([0, n - 1], 0, pane.frameAt(t.entryTime) - s(120), n);
  return moveEnd(from, 1, t.exitTime ? pane.frameAt(t.exitTime) + s(60) : n, n);
}
// Which frames go in the video, and how many times each: about 18 seconds at most however long the
// trade was, and a short part slowed down so there's something to see.
export function videoFrames([a, b], rests = new Set()) {
  const n = b - a + 1;
  const stride = Math.max(1, Math.ceil(n / 360));
  const list = [];
  for (let k = a; k <= b; k++) if (!((k - a) % stride) || rests.has(k) || k === b) list.push(k);
  return { list, times: Math.max(1, Math.min(6, Math.floor(160 / n))) };
}
export const videoType = () => ["video/mp4;codecs=avc1.42E01F", "video/mp4", "video/webm;codecs=vp9", "video/webm"].find((m) => window.MediaRecorder?.isTypeSupported?.(m)) || null;

async function makeVideo(app, clip, cfg, part, progress, stopped) {
  const type = videoType();
  if (!type) throw new Error("This browser can't make videos. Save the picture instead, or use Chrome.");
  return offscreen(app, clip, cfg, async (pane, canvas, draw) => {
    const stream = canvas.captureStream(FPS);
    const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 5e6 });
    const parts = [];
    rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
    const ended = new Promise((r) => (rec.onstop = r));
    const t = clip.trade;
    // it rests a moment on the entry and on the exit
    const rests = new Set([pane.frameAt(t.entryTime), t.exitTime ? pane.frameAt(t.exitTime) : -1]);
    const { list, times } = videoFrames(part, rests);
    draw();
    rec.start(1000);
    try {
      let due = performance.now();
      for (const [i, k] of list.entries()) {
        if (stopped()) return null;
        pane.show(k);
        for (let again = 0; again < times; again++) {
          due += 1000 / FPS;
          await wait(Math.max(4, due - performance.now()));
          draw();
        }
        progress(i / list.length);
        const rest = k === part[1] ? 1500 : rests.has(k) ? 800 : 0;
        // the picture is drawn again while it rests, or the recorder would skip the pause
        for (let i = 0; i < rest / 50; i++) {
          await wait(50);
          draw();
        }
        if (rest) due = performance.now();
      }
    } finally {
      rec.stop();
      await ended;
      stream.getTracks().forEach((x) => x.stop());
    }
    return new Blob(parts, { type: type.split(";")[0] });
  }, part[0]);
}

export async function openTradeReplay(app, id) {
  let clip;
  try {
    clip = await api.get(`/api/trades/replay?id=${encodeURIComponent(id)}`);
  } catch (e) {
    return app.toast(e.message, "err");
  }
  const t = clip.trade;
  const mine = setupFor(app, t.family);
  const cfg = { tf: mine.tf, indicators: mine.indicators };
  const long = t.dir > 0;
  const card = app.modal(
    `${t.root} ${long ? "long" : "short"} ${t.qty} · ${new Date(t.entryTime).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`,
    `<div class="rp-facts"><span>${fmtPrice(t.entry)} → ${fmtPrice(t.exit)}</span><b class="${t.points >= 0 ? "up" : "down"}">${signed(t.points)} pts${t.pnl != null ? ` · ${money(t.pnl)}` : ""}</b><span class="muted">${lasted(t.exitTime - t.entryTime)}${t.accounts > 1 ? ` · on ${t.accounts} accounts` : ""}</span></div>
    <div class="rp-stage"><div class="pane"></div></div>
    <input type="range" class="rp-seek" min="0" step="1" value="0" aria-label="Where in the replay">
    <div class="rp-trim" hidden>
      <div class="rt-track"><i></i><input type="range" min="0" step="1" data-end="0" aria-label="Where the trimmed clip starts"><input type="range" min="0" step="1" data-end="1" aria-label="Where the trimmed clip ends"></div>
      <div class="rt-row"><b class="rt-span"></b><button class="btn small" data-r="around" title="From 2 minutes before the entry to a minute after the exit">Around the trade</button></div>
    </div>
    <div class="rp-bar">
      <button class="btn" data-r="entry" title="Back to just before the entry">Entry</button>
      <button class="btn primary" data-r="play" title="Play or pause (Space)">▶ Play</button>
      <select class="in" data-r="speed" title="Speed">${[0.5, 1, 2, 4].map((v) => `<option value="${v}" ${v === 1 ? "selected" : ""}>${v}x</option>`).join("")}</select>
      <select class="in" data-r="tf" title="Timeframe">${TFS.map((x) => `<option ${x === cfg.tf ? "selected" : ""}>${x}</option>`).join("")}</select>
      <label class="hint-text"><input type="checkbox" data-r="inds" checked> My indicators</label>
      <button class="btn" data-r="trim" aria-pressed="false" title="Keep only a part of the clip">✂ Trim</button>
      <span class="muted rp-clock"></span>
    </div>`,
    { foot: `<span class="hint-text rp-note" style="margin-right:auto">Erased at the end of the day. Save it to keep it.</span><button class="btn" data-r="picture">Save picture</button><button class="btn primary" data-r="video">Save video</button><button class="btn primary" data-r="part" hidden>Save trimmed</button>` },
  );
  card.style.width = "min(1040px, 98vw)";
  card.classList.add("rp-card");
  const $r = (n) => card.querySelector(`[data-r="${n}"]`);
  const seek = card.querySelector(".rp-seek"),
    clock = card.querySelector(".rp-clock");
  const pane = new ClipPane(app, card.querySelector(".pane"), clip, cfg);
  let timer = null,
    gone = false,
    saving = null, // the button of the video being made
    stop = false, // it was pressed again
    part = null; // [first frame, last frame] while it's trimmed
  const trim = card.querySelector(".rp-trim"),
    ends = [...trim.querySelectorAll("input")];
  const at = (k) => {
    k = Math.max(0, Math.min(pane.frames.length - 1, k));
    pane.show(k);
    seek.value = k;
    clock.textContent = clockAt(pane.frames[k].t);
  };
  const pause = () => {
    clearTimeout(timer);
    timer = null;
    $r("play").textContent = "▶ Play";
  };
  // 1x plays the whole of it in about 25 seconds
  const play = () => {
    const [lo, hi] = part || [0, pane.frames.length - 1];
    if (pane.k >= hi || pane.k < lo) at(lo);
    $r("play").textContent = "❚❚ Pause";
    const t0 = performance.now(),
      k0 = pane.k,
      speed = Number($r("speed").value) || 1;
    const go = () => {
      if (gone) return;
      const k = Math.min(hi, k0 + Math.floor(((performance.now() - t0) / 1000) * (pane.frames.length / 25) * speed));
      if (k !== pane.k) at(k);
      if (k >= hi) return pause();
      timer = setTimeout(go, 1000 / 30);
    };
    go();
  };
  const toggle = () => (timer ? pause() : play());
  // a different timeframe or indicators: the same moment, drawn afresh
  const redo = () => {
    const ms = (pane.frames[Math.max(0, pane.k)]?.t || 0) * 1000 - 1;
    pane.cfg.tf = $r("tf").value;
    // the indicators you have at that timeframe, if a chart of yours is on it
    const twin = app.panes.find((p) => p.cfg.tf === pane.cfg.tf && chartFamily(p.cfg.symbol) === t.family);
    pane.cfg.indicators = $r("inds").checked ? structuredClone(twin?.cfg.indicators || mine.indicators) : [];
    pane.mtf = {};
    pane.build();
    seek.max = pane.frames.length - 1;
    at(pane.frameAt(ms));
  };
  // the handles, the part between them and what it says, as `part` has it
  const showPart = () => {
    card.classList.toggle("trimming", !!part);
    trim.hidden = $r("part").hidden = !part;
    $r("trim").textContent = part ? "✕ Trim off" : "✂ Trim";
    $r("trim").setAttribute("aria-pressed", String(!!part));
    if (!saving) $r("video").textContent = part ? "Save whole clip" : "Save video";
    $r("video").classList.toggle("primary", !part);
    if (!part) return;
    const last = Math.max(1, pane.frames.length - 1);
    ends.forEach((e, i) => ((e.max = last), (e.value = part[i])));
    // both at the right end: the first one is on top, or it could never be pulled back
    ends[0].style.zIndex = part[0] > last / 2 ? 3 : 1;
    trim.style.setProperty("--a", part[0] / last);
    trim.style.setProperty("--b", part[1] / last);
    const [a, b] = part.map((k) => pane.frames[k].t);
    trim.querySelector(".rt-span").textContent = `${clockAt(a).replace(/ [AP]M NY$/, "")} to ${clockAt(b)} · ${lasted((b - a) * 1000)}`;
  };
  app.modalGone = () => {
    gone = true;
    clearTimeout(timer);
    card.classList.remove("rp-card");
    pane.destroy();
  };
  await wait(30); // the box has its size
  if (gone) return;
  seek.max = pane.frames.length - 1;
  if (!pane.frames.length) {
    pane.showMsg("No candles were kept for this trade.");
    return;
  }
  at(0);
  seek.oninput = () => {
    pause();
    at(Number(seek.value));
  };
  $r("trim").onclick = () => {
    pause();
    part = part ? null : aroundTrade(pane, t);
    showPart();
    if (part) at(part[0]);
  };
  $r("around").onclick = () => {
    pause();
    part = aroundTrade(pane, t);
    showPart();
    at(part[0]);
  };
  // the chart follows the handle, so you see where the clip will start or end
  ends.forEach(
    (e, i) =>
      (e.oninput = () => {
        pause();
        part = moveEnd(part, i, Number(e.value), pane.frames.length);
        showPart();
        at(part[i]);
      }),
  );
  $r("play").onclick = toggle;
  $r("speed").onchange = () => timer && (pause(), play());
  $r("entry").onclick = () => {
    pause();
    at(pane.frameAt(t.entryTime) - Math.ceil(60 / pane.fineStep));
  };
  $r("tf").onchange = $r("inds").onchange = () => {
    pause();
    redo();
  };
  card.onkeydown = (e) => {
    if (/SELECT/.test(e.target.tagName)) return;
    if (e.key === " " && e.target.tagName !== "BUTTON") (e.preventDefault(), toggle());
  };
  const cfgNow = () => ({ tf: pane.cfg.tf, indicators: structuredClone(pane.cfg.indicators) });
  $r("picture").onclick = async () => {
    try {
      await offscreen(app, clip, cfgNow(), async (p, canvas, draw) => {
        p.show(p.frames.length - 1);
        await wait(120);
        draw();
        const blob = await new Promise((r) => canvas.toBlob(r, "image/png"));
        download(fileName(t, "png"), blob);
      });
    } catch (e) {
      app.toast(`Couldn't make the picture: ${e.message}`, "err");
    }
  };
  // The whole clip or the trimmed part; pressed again while it's being made, it stops.
  const save = async (b, frames) => {
    if (saving) return void (stop = true);
    saving = b;
    stop = false;
    pause();
    const others = [$r("video"), $r("part"), $r("trim"), $r("around"), ...ends].filter((x) => x !== b);
    others.forEach((x) => (x.disabled = true));
    try {
      const span = frames && frames.map((k) => pane.frames[k].t);
      const blob = await makeVideo(app, clip, cfgNow(), frames || [0, pane.frames.length - 1], (p) => !gone && (b.textContent = `${Math.round(p * 100)}% · Stop`), () => gone || stop);
      if (blob) {
        download(fileName(t, blob.type === "video/mp4" ? "mp4" : "webm", span), blob);
        if (!gone) app.toast(`${frames ? "The trimmed clip" : "The whole clip"} is in your downloads.`);
      }
    } catch (e) {
      app.toast(`Couldn't make the video: ${e.message}`, "err");
    }
    saving = null;
    if (gone) return;
    others.forEach((x) => (x.disabled = false));
    $r("part").textContent = "Save trimmed";
    showPart();
  };
  $r("video").onclick = () => save($r("video"), null);
  $r("part").onclick = () => save($r("part"), [...part]);
  play();
}
