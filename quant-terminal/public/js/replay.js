// The replay of one of today's trades (Today's trades > Replay, or a tap on the trade on a chart):
// your own chart, with the indicators you have on that market, played from the lead-up to the entry
// until a little after the exit. It stops for a moment where you got in and where you got out, and
// both are tagged on the chart with the price and the time (extras.js, drawReplayed). Save it as a
// video or a picture before the day's are erased.
//
// The candles come from the server's clip (lib/trades.js): 1-minute ones for the day before, so the
// indicators have their history, and fine ones (5 seconds or so) from the lead-up on, so the
// forming candle moves as it did. It's a real chart (ChartPane) that is fed those instead of live
// prices; nothing it does is saved to your views.
import { api, download, esc, fmtPrice } from "./api.js";
import { ChartPane } from "./chart.js";
import { bucketStart, parseTf } from "../lib/series.js";
import { anchorOf } from "../lib/sessions.js";
import { chartFamily, legsOf, replayTf, signed, money } from "../lib/trades.js";
import { timeText } from "./extras.js";
import { facts, feeText, lasted, resultHtml, zoneOf } from "./trades.js";

const TFS = ["1m", "2m", "3m", "5m", "15m"];
const FPS = 20;
const REST = 1200; // how long it stops at the entry and at the exit, in ms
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

// Your chart's set-up for this market: the open chart if it's on it, else another in this view. On a
// finer timeframe when the trade would only be a candle or two of that chart's.
function setupFor(app, t) {
  const on = (p) => chartFamily(p.cfg.symbol) === t.family;
  const p = (app.active && on(app.active) && app.active) || app.panes.find(on);
  const mine = structuredClone((p || app.active)?.cfg.indicators || []);
  // the indicators you have at a timeframe, if a chart of yours is on it
  const at = (tf) => {
    const twin = app.panes.find((x) => x.cfg.tf === tf && on(x));
    return twin && p?.cfg.tf !== tf ? structuredClone(twin.cfg.indicators) : structuredClone(mine);
  };
  const tf = replayTf(TFS, TFS.includes(p?.cfg.tf) ? p.cfg.tf : "5m", (x) => parseTf(x).seconds, (t.exitTime || t.entryTime) - t.entryTime);
  return { tf, at };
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
      const n = this.shown.length,
        small = this.el.clientWidth < 600;
      // wide enough that the entry is still on the chart when the exit comes
      const played = this.full.length - n + 8;
      this.chart.timeScale().setVisibleLogicalRange({ from: n - Math.max(small ? 45 : 80, Math.min(played, small ? 140 : 320)), to: n + 10 });
    }
  }
  // Whether everything its indicators read has arrived (daily bars, the SMT market)
  get waiting() {
    return Object.values(this.mtfLoading || {}).some(Boolean) || !!this.pairLoading;
  }
  // Where it stops for a moment: at the entry and at the exit
  get stops() {
    const t = this.clip.trade;
    return [t.entryTime, t.exitTime].filter(Boolean).map((ms) => this.frameAt(ms));
  }
  // The frame a moment falls in
  frameAt(ms) {
    const i = this.frames.findIndex((f) => f.t * 1000 > ms);
    return i < 0 ? this.frames.length - 1 : i;
  }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fileName = (t, ext) => {
  const d = new Date(t.entryTime);
  const two = (n) => String(n).padStart(2, "0");
  return `${t.root}-${t.dir > 0 ? "long" : "short"}-${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}.${ext}`;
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
  const { entry, exit } = legsOf(t, f.t * 1000);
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
  const when = (ms) => timeText(ms, pane.zone);
  ctx.fillText(!entry ? when(f.t * 1000) : `In ${fmtPrice(entry.price)} at ${when(entry.from)}${ended ? `   Out ${fmtPrice(exit.price)} at ${when(exit.to)}` : `   Now ${when(f.t * 1000)}`}`, x, head / 2);
  if (ended) {
    ctx.font = '700 22px -apple-system, "Segoe UI", Roboto, sans-serif';
    ctx.textAlign = "right";
    const points = `${signed(t.points)} pts`;
    ctx.fillStyle = css(t.points >= 0 ? "--up" : "--down");
    ctx.fillText(points, W - 18, head / 2);
    if (t.net != null) {
      ctx.fillStyle = css(t.net >= 0 ? "--up" : "--down");
      ctx.fillText(`${money(t.net)} net`, W - 18 - ctx.measureText(points).width - 20, head / 2); // after commission
    }
  }
}

// An off-screen chart of its own, so the file is 1280 × 720 whatever the size of the screen.
async function offscreen(app, clip, cfg, fn) {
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
    pane.show(0);
    for (let i = 0; i < 40 && pane.waiting; i++) await wait(100);
    return await fn(pane, canvas, () => paint(canvas, pane, { css }));
  } finally {
    pane.destroy();
    box.remove();
  }
}
export const videoType = () => ["video/mp4;codecs=avc1.42E01F", "video/mp4", "video/webm;codecs=vp9", "video/webm"].find((m) => window.MediaRecorder?.isTypeSupported?.(m)) || null;

async function makeVideo(app, clip, cfg, progress, stopped) {
  const type = videoType();
  if (!type) throw new Error("This browser can't make videos. Save the picture instead, or use Chrome.");
  return offscreen(app, clip, cfg, async (pane, canvas, draw) => {
    const stream = canvas.captureStream(FPS);
    const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 5e6 });
    const parts = [];
    rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
    const ended = new Promise((r) => (rec.onstop = r));
    const n = pane.frames.length;
    const stride = Math.max(1, Math.ceil(n / 360)); // about 18 seconds, however long the trade was
    // it rests a moment on the entry and on the exit
    const rests = new Set(pane.stops);
    draw();
    rec.start(1000);
    try {
      let due = performance.now();
      for (let k = 0; k < n; k++) {
        if (k % stride && !rests.has(k) && k !== n - 1) continue;
        if (stopped()) return null;
        pane.show(k);
        due += 1000 / FPS;
        await wait(Math.max(4, due - performance.now()));
        draw();
        progress(k / n);
        const rest = k === n - 1 ? 1500 : rests.has(k) ? REST : 0;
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
  });
}

export async function openTradeReplay(app, id) {
  let clip;
  try {
    clip = await api.get(`/api/trades/replay?id=${encodeURIComponent(id)}`);
  } catch (e) {
    return app.toast(e.message, "err");
  }
  const t = clip.trade;
  const mine = setupFor(app, t);
  const cfg = { tf: mine.tf, indicators: mine.at(mine.tf) };
  const long = t.dir > 0;
  const zone = zoneOf(app.settings);
  const { entry, exit } = legsOf(t);
  const leg = (name, key, cls, l, ms) => `<button type="button" class="rp-leg ${cls}" data-r="${key}" title="Go to the ${name.toLowerCase()}"><span class="leg-tag ${cls}">${name}</span><b>${fmtPrice(l.price)}</b><span>${timeText(ms, zone)}</span><small>${l.act} ${l.qty}${l.fills > 1 ? `, avg of ${l.fills} fills` : ""}</small></button>`;
  const card = app.modal(
    `${t.root} ${long ? "long" : "short"} ${t.qty}`,
    `<div class="rp-legs">${leg("Entry", "entry", "in", entry, entry.from)}${exit ? leg("Exit", "exit", t.points >= 0 ? "win" : "loss", exit, exit.to) : ""}</div>
    <div class="rp-facts">${resultHtml(t)}<span class="muted">${facts([feeText(t), `held ${lasted(t.exitTime - t.entryTime)}`, t.accounts > 1 ? `on ${t.accounts} accounts${t.totalNet == null ? "" : `: ${money(t.totalNet)}`}` : ""])}</span></div>
    <div class="rp-stage"><div class="pane"></div></div>
    <div class="rp-track"><input type="range" class="rp-seek" min="0" step="1" value="0" aria-label="Where in the replay"><i class="in"></i><i class="${t.points >= 0 ? "win" : "loss"}"></i></div>
    <div class="rp-bar">
      <button class="btn primary" data-r="play" title="Play or pause (Space)">▶ Play</button>
      <select class="in" data-r="speed" title="Speed">${[0.5, 1, 2, 4].map((v) => `<option value="${v}" ${v === 1 ? "selected" : ""}>${v}x</option>`).join("")}</select>
      <select class="in" data-r="tf" title="Timeframe">${TFS.map((x) => `<option ${x === cfg.tf ? "selected" : ""}>${x}</option>`).join("")}</select>
      <label class="hint-text"><input type="checkbox" data-r="inds" checked> My indicators</label>
      <span class="muted rp-clock"></span>
    </div>`,
    { foot: `<span class="hint-text rp-note" style="margin-right:auto">Erased at the end of the day. Save it to keep it.</span><button class="btn" data-r="picture">Save picture</button><button class="btn primary" data-r="video">Save video</button>` },
  );
  card.style.width = "min(1040px, 98vw)";
  card.classList.add("rp-card");
  const $r = (n) => card.querySelector(`[data-r="${n}"]`);
  const seek = card.querySelector(".rp-seek"),
    clock = card.querySelector(".rp-clock"),
    note = card.querySelector(".rp-note");
  const pane = new ClipPane(app, card.querySelector(".pane"), clip, cfg);
  let timer = null,
    gone = false,
    saving = false;
  const at = (k) => {
    k = Math.max(0, Math.min(pane.frames.length - 1, k));
    pane.show(k);
    seek.value = k;
    clock.textContent = new Date(pane.frames[k].t * 1000).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit", timeZone: zone || undefined, timeZoneName: "short" });
  };
  // marks on the slider: where the entry and the exit are
  const marks = card.querySelectorAll(".rp-track i");
  const mark = () => {
    seek.max = pane.frames.length - 1;
    marks.forEach((m, i) => {
      const k = pane.stops[i];
      m.hidden = k == null;
      m.style.setProperty("--at", k == null ? 0 : k / Math.max(1, pane.frames.length - 1));
    });
  };
  const pause = () => {
    clearTimeout(timer);
    timer = null;
    $r("play").textContent = "▶ Play";
  };
  // 1x plays the whole of it in about 25 seconds, and stops for a moment at the entry and the exit
  const play = () => {
    if (pane.k >= pane.frames.length - 1) at(0);
    $r("play").textContent = "❚❚ Pause";
    let t0 = performance.now(),
      k0 = pane.k;
    const speed = Number($r("speed").value) || 1,
      stops = pane.stops;
    const go = () => {
      if (gone) return;
      const k = k0 + Math.floor((Math.max(0, performance.now() - t0) / 1000) * (pane.frames.length / 25) * speed);
      const stop = stops.find((s) => s > pane.k && s <= k);
      if (stop != null) {
        at(stop);
        k0 = stop;
        t0 = performance.now() + REST / Math.max(1, speed);
      } else if (k > pane.k) at(k);
      if (pane.k >= pane.frames.length - 1) return pause();
      timer = setTimeout(go, 1000 / 30);
    };
    go();
  };
  const toggle = () => (timer ? pause() : play());
  // a different timeframe or indicators: the same moment, drawn afresh
  const redo = () => {
    const ms = (pane.frames[Math.max(0, pane.k)]?.t || 0) * 1000 - 1;
    pane.cfg.tf = $r("tf").value;
    pane.cfg.indicators = $r("inds").checked ? mine.at(pane.cfg.tf) : [];
    pane.mtf = {};
    pane.build();
    mark();
    at(pane.frameAt(ms));
  };
  app.modalGone = () => {
    gone = true;
    clearTimeout(timer);
    card.classList.remove("rp-card");
    pane.destroy();
  };
  await wait(30); // the box has its size
  if (gone) return;
  mark();
  if (!pane.frames.length) {
    pane.showMsg("No candles were kept for this trade.");
    return;
  }
  at(0);
  seek.oninput = () => {
    pause();
    at(Number(seek.value));
  };
  $r("play").onclick = toggle;
  $r("speed").onchange = () => timer && (pause(), play());
  // the moment you got in, and the moment you got out
  $r("entry").onclick = () => (pause(), at(pane.stops[0]));
  if (exit) $r("exit").onclick = () => (pause(), at(pane.stops[1]));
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
  $r("video").onclick = async () => {
    if (saving) return (saving = false);
    saving = true;
    pause();
    const b = $r("video");
    try {
      const blob = await makeVideo(app, clip, cfgNow(), (p) => !gone && (b.textContent = `${Math.round(p * 100)}% · Stop`), () => gone || !saving);
      if (blob) {
        download(fileName(t, blob.type === "video/mp4" ? "mp4" : "webm"), blob);
        if (!gone) note.textContent = "Saved to your downloads.";
      }
    } catch (e) {
      app.toast(`Couldn't make the video: ${e.message}`, "err");
    }
    saving = false;
    if (!gone) b.textContent = "Save video";
  };
  play();
}
