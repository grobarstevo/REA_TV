// The app in a real browser at phone, tablet and computer size, on the demo bridge's made-up prices:
// checks that each screen fits and works, and keeps a picture of it. GitHub runs it with every pull
// request (.github/workflows/tests.yml). By hand, on a computer with Chrome:
//
//   node scripts/screens.js [folder for the pictures] [only scenes whose name has this in it]
//
// It starts its own Quant Terminal and demo bridge on spare ports with a throwaway data folder, so
// it never touches yours, and the only accounts it knows are the demo bridge's made-up ones.
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { SCENES } from "./screens-list.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.resolve(process.argv[2] || path.join(os.tmpdir(), "qt-screens"));
const ONLY = process.argv[3] || "";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  for (const c of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"])
    try {
      return execFileSync("which", [c], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
    } catch {
      /* not that one */
    }
  return null;
}

// ---------- the browser, over its own debugging connection ----------
class Browser {
  static async open(bin, tmp) {
    const b = new Browser();
    b.proc = spawn(bin, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${path.join(tmp, "chrome")}`, "--no-first-run", "--no-default-browser-check", "--hide-scrollbars", "--mute-audio", "--no-sandbox", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
    const url = await new Promise((resolve, reject) => {
      let text = "";
      b.proc.stderr.on("data", (d) => {
        text += d;
        const m = /DevTools listening on (ws:\S+)/.exec(text);
        if (m) resolve(m[1]);
      });
      b.proc.on("exit", () => reject(new Error(`Chrome stopped: ${text.slice(-400)}`)));
    });
    b.ws = new WebSocket(url);
    b.n = 0;
    b.waiting = new Map();
    b.on = new Map(); // by session
    b.ws.onmessage = (m) => {
      const j = JSON.parse(m.data);
      if (j.id) {
        const w = b.waiting.get(j.id);
        b.waiting.delete(j.id);
        return j.error ? w.reject(new Error(`${w.method}: ${j.error.message}`)) : w.resolve(j.result);
      }
      b.on.get(j.sessionId)?.(j.method, j.params);
    };
    await new Promise((r) => (b.ws.onopen = r));
    return b;
  }
  send(method, params = {}, sessionId) {
    const id = ++this.n;
    this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    return new Promise((resolve, reject) => this.waiting.set(id, { resolve, reject, method }));
  }
  async page({ width, height, touch, dark = true }) {
    const { browserContextId } = await this.send("Target.createBrowserContext");
    const { targetId } = await this.send("Target.createTarget", { url: "about:blank", browserContextId, width, height });
    const { sessionId } = await this.send("Target.attachToTarget", { targetId, flatten: true });
    const p = new Page(this, sessionId, browserContextId);
    await p.send("Page.enable");
    await p.send("Runtime.enable");
    await p.send("Emulation.setTimezoneOverride", { timezoneId: "America/Chicago" });
    await p.send("Emulation.setLocaleOverride", { locale: "en-US" });
    await p.size({ width, height, touch });
    return p;
  }
}
class Page {
  constructor(b, sessionId, ctx) {
    Object.assign(this, { b, sessionId, ctx, errors: [] });
    b.on.set(sessionId, (method, params) => {
      if (method === "Runtime.exceptionThrown") this.errors.push(params.exceptionDetails.exception?.description || params.exceptionDetails.text);
      if (method === "Runtime.consoleAPICalled" && params.type === "error") this.errors.push(params.args.map((a) => a.value ?? a.description).join(" "));
      if (method === "Page.javascriptDialogOpening") this.send("Page.handleJavaScriptDialog", { accept: true, promptText: "Test" }).catch(() => {});
    });
  }
  send(m, p) {
    return this.b.send(m, p, this.sessionId);
  }
  async size({ width, height, touch }) {
    this.width = width;
    this.height = height;
    this.touch = touch;
    await this.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: touch ? 2 : 1, mobile: !!touch });
    await this.send("Emulation.setTouchEmulationEnabled", { enabled: !!touch, maxTouchPoints: touch ? 5 : 1 });
  }
  async go(url) {
    await this.send("Page.navigate", { url });
  }
  async js(expression) {
    const r = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
  async until(expression, ms = 15000, what = expression) {
    const end = Date.now() + ms;
    for (;;) {
      if (await this.js(`!!(${expression})`).catch(() => false)) return;
      if (Date.now() > end) throw new Error(`Never happened: ${what}`);
      await wait(100);
    }
  }
  // where to press: the middle of the first shown element that matches
  at(sel) {
    return this.js(`(() => { for (const e of document.querySelectorAll(${JSON.stringify(sel)})) { const r = e.getBoundingClientRect(); if (r.width && r.height && getComputedStyle(e).visibility !== "hidden") { const x = r.left + r.width / 2, y = r.top + r.height / 2; const top = document.elementFromPoint(x, y); return { x, y, covered: !(top && (e === top || e.contains(top) || top.contains(e))) ? (top ? top.outerHTML.slice(0, 120) : "off the screen") : "" }; } } return null; })()`);
  }
  async has(sel) {
    return !!(await this.at(sel));
  }
  async press(sel) {
    await this.until(`[...document.querySelectorAll(${JSON.stringify(sel)})].some((e) => e.getClientRects().length)`, 8000, `${sel} on the screen`);
    let at = await this.at(sel);
    // a message on top of it: tapped away first, as you would
    for (let k = 0; k < 4 && this.touch && /^<div class="toast/.test(at?.covered || ""); k++) {
      await this.pressAt(at.x, at.y);
      await wait(150);
      at = await this.at(sel);
    }
    if (!at) throw new Error(`${sel} is hidden`);
    if (at.covered) throw new Error(`${sel} can't be pressed: ${at.covered}`);
    await this.pressAt(at.x, at.y);
    await wait(250);
  }
  async pressAt(x, y) {
    if (this.touch) {
      await this.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      await wait(40);
      return this.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    }
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await this.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
    await this.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
  }
  async hover(x, y) {
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  }
  // a finger down at (x, y), held, moved by (dx, dy), and let go
  async drag(x, y, dx, dy, { hold = 0, steps = 8 } = {}) {
    await this.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    if (hold) await wait(hold);
    for (let i = 1; i <= steps && (dx || dy); i++) {
      await this.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + (dx * i) / steps, y: y + (dy * i) / steps }] });
      await wait(20);
    }
    await this.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await wait(200);
  }
  async type(text) {
    await this.send("Input.insertText", { text });
  }
  async picture(name) {
    const { data } = await this.send("Page.captureScreenshot", { format: "jpeg", quality: 88 });
    fs.writeFileSync(path.join(OUT, `${name}.jpg`), Buffer.from(data, "base64"));
  }
  // a video the page made (window.saved, in a scene), kept with the pictures
  async keepSaved(i, name) {
    const text = await this.js(`new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result.split(",")[1]); f.readAsDataURL(window.saved[${i}].b); })`);
    fs.writeFileSync(path.join(OUT, `${name}.${(await this.js(`window.saved[${i}].name`)).split(".").pop()}`), Buffer.from(text, "base64"));
  }
  // what this browser answers a site that asks for something: "denied", "granted", "prompt"
  async allow(name, setting, origin) {
    await this.b.send("Browser.setPermission", { permission: { name }, setting, origin, browserContextId: this.ctx });
  }
  async close() {
    await this.b.send("Target.disposeBrowserContext", { browserContextId: this.ctx }).catch(() => {});
  }
}

// ---------- the app, with everything made up ----------
async function startApp(tmp, name, { friend = false, cloud = false } = {}) {
  const [bridgePort, port] = [await freePort(), await freePort()];
  const data = path.join(tmp, "data");
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(data, "feeds.json"), JSON.stringify({ ninjatrader: { url: `http://127.0.0.1:${bridgePort}` } }));
  const env = { ...process.env, QT_NT_PORT: String(bridgePort), QT_DATA_DIR: data, QT_ORDERS_FILE: path.join(data, "QuantTerminalOrders.txt"), QT_NO_OPEN: "1", PORT: String(port), HOST: "127.0.0.1", QT_TRADES_MS: "1500" };
  const more = friend ? await withFriend(tmp, port, env) : cloud ? await withCloud(tmp, port, env) : null;
  const log = fs.openSync(path.join(OUT, `${name}.server.log`), "w");
  const openBridge = () => spawn(process.execPath, [path.join(root, "ninjatrader", "mock-bridge.js")], { env, stdio: ["ignore", log, log] });
  let nt = openBridge();
  const srv = spawn(process.execPath, [path.join(root, "server.js")], { env, stdio: ["ignore", log, log] });
  // NinjaTrader closed and opened again, for a scene
  // (and its made-up fault: wrong minute candles)
  const bridge = { close: () => nt.kill(), open: () => (nt = openBridge()), fault: (q) => fetch(`http://127.0.0.1:${bridgePort}/demo-fault?${new URLSearchParams(q)}`) };
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    if (await fetch(`${url}/api/health`).then((r) => r.ok, () => false)) break;
    if (i > 100) throw new Error("Quant Terminal didn't start");
    await wait(150);
  }
  return { url, bridge, friend: more?.url, cloud: more?.front, stop: () => [nt, srv, ...(more?.procs || [])].forEach((p) => p.kill()) };
}
// For the scenes with two people: this computer gets a cloud copy, and a friend has a computer of
// their own. Each has its own folder for indicators, so nothing is written among the app's.
async function withFriend(tmp, port, env) {
  const [cloud, theirs] = [await freePort(), await freePort()];
  const token = "screens".repeat(8);
  const made = (name) => `// ${name}: the first 30 minutes after the open, with its middle.\nexport default {\n  name: "${name}",\n  overlay: true,\n  inputs: [{ key: "len", label: "Bars", type: "int", default: 20 }],\n  outputs: [\n    { key: "high", label: "High", kind: "line", color: "#ff9800" },\n    { key: "low", label: "Low", kind: "line", color: "#42a5f5" },\n  ],\n  calc(bars, p, ta) {\n    return { high: ta.highest(ta.source(bars, "high"), p.len), low: ta.lowest(ta.source(bars, "low"), p.len) };\n  },\n};\n`;
  const folder = (n, own, files) => {
    const [data, custom] = [path.join(tmp, `${n}-data`), path.join(tmp, `${n}-custom`)];
    fs.mkdirSync(data, { recursive: true });
    fs.cpSync(path.join(root, "custom"), custom, { recursive: true });
    fs.writeFileSync(path.join(custom, "package.json"), '{"type":"module"}');
    for (const x of own) fs.writeFileSync(path.join(custom, `${x.toLowerCase().replace(/ /g, "-")}.js`), made(x));
    for (const [f, v] of Object.entries(files)) fs.writeFileSync(path.join(data, f), JSON.stringify(v));
    return { data, custom };
  };
  const mine = folder("mine", ["Opening Drive", "My Secret Setup"], {});
  fs.writeFileSync(path.join(env.QT_DATA_DIR, "peer.json"), JSON.stringify({ role: "primary", peer: `http://127.0.0.1:${cloud}`, token }));
  Object.assign(env, { QT_CUSTOM_DIR: mine.custom, QT_PEER_ALLOW_LOCAL: "1", QT_SHARED_MS: "4000" });
  const start = (p, f) => spawn(process.execPath, [path.join(root, "server.js")], { env: { ...env, QT_DATA_DIR: f.data, QT_CUSTOM_DIR: f.custom, PORT: String(p) }, stdio: "ignore" });
  const box = folder("cloud", [], { "peer.json": { role: "standby", peer: `http://127.0.0.1:${port}`, token }, "remote.json": { hosts: ["qt-cloud.example.ts.net"], public: true } });
  const friend = folder("friend", ["Lunch Range"], { "feeds.json": { ninjatrader: { url: `http://127.0.0.1:${env.QT_NT_PORT}` } } });
  const procs = [start(cloud, box), start(theirs, friend)];
  const url = `http://127.0.0.1:${theirs}`;
  for (let i = 0; i < 100 && !((await fetch(`${url}/api/health`).then((r) => r.ok, () => false)) && (await fetch(`http://127.0.0.1:${cloud}/api/health`).then((r) => r.ok, () => false))); i++) await wait(150);
  return { url, procs };
}

// For the scene about the public link: this computer gets a cloud copy, opened through a stand-in for
// Tailscale, which says of each visitor whether they came over your own Tailscale or the internet.
async function withCloud(tmp, port, env) {
  const [inner, outer] = [await freePort(), await freePort()];
  const token = "screens".repeat(8);
  const data = path.join(tmp, "cloud-data");
  fs.mkdirSync(data, { recursive: true });
  const peer = (dir, role, p) => fs.writeFileSync(path.join(dir, "peer.json"), JSON.stringify({ role, peer: `http://127.0.0.1:${p}`, token }));
  peer(data, "standby", port);
  peer(env.QT_DATA_DIR, "primary", inner);
  Object.assign(env, { QT_PEER_ALLOW_LOCAL: "1", QT_PEER_TTL_MS: "2000" });
  const proc = spawn(process.execPath, [path.join(root, "server.js")], { env: { ...env, QT_DATA_DIR: data, PORT: String(inner) }, stdio: "ignore" });
  const front = { url: `http://127.0.0.1:${outer}`, tailscale: false };
  const srv = http.createServer((q, s) => {
    const who = front.tailscale ? { "tailscale-user-login": "me@example.com", "x-forwarded-for": "100.64.0.9" } : { "tailscale-funnel-request": "?1", "x-forwarded-for": "203.0.113.9" };
    const r = http.request({ host: "127.0.0.1", port: inner, path: q.url, method: q.method, headers: { ...q.headers, ...who } }, (a) => {
      s.writeHead(a.statusCode, a.headers);
      a.pipe(s);
    });
    r.on("error", () => s.destroy());
    q.pipe(r);
  });
  await new Promise((r) => srv.listen(outer, "127.0.0.1", r));
  const procs = [proc, { kill: () => (srv.close(), srv.closeAllConnections()) }];
  for (let i = 0; i < 100 && !(await fetch(`http://127.0.0.1:${inner}/api/health`).then((r) => r.ok, () => false)); i++) await wait(150);
  return { front, procs };
}

const chrome = findChrome();
if (!chrome) {
  console.error("No Chrome here. Set CHROME to its path.");
  process.exit(2);
}
fs.mkdirSync(OUT, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "qt-screens-"));
const browser = await Browser.open(chrome, tmp);
const failed = [];
// Each scene has a Quant Terminal of its own, so what one changes never shows in another; three at a time.
async function play(s) {
  const app = await startApp(path.join(tmp, s.name), s.name, s);
  const p = await browser.page(s.size);
  const t = Date.now();
  // the friend's own page, in a scene with two people
  const others = [];
  const visit = async (size) => {
    const o = await browser.page(size);
    others.push(o);
    await o.go(app.friend);
    await o.until("document.querySelectorAll('.pane canvas').length > 0 && !document.querySelector('.pane-msg:not(.hidden)')", 25000, "the friend's charts loading");
    await wait(1200);
    return o;
  };
  try {
    if (s.before) await s.before({ url: app.url, page: p, wait });
    await p.go(app.url);
    await p.until("document.querySelectorAll('.pane canvas').length > 0 && !document.querySelector('.pane-msg:not(.hidden)')", 25000, "the charts loading");
    await wait(1800);
    await s.run({ page: p, wait, url: app.url, bridge: app.bridge, cloud: app.cloud, visit, shot: (n = s.name) => p.picture(n), keep: (i) => p.keepSaved(i, s.name) });
    p.errors.push(...others.flatMap((o) => o.errors.map((x) => `(friend) ${x}`)));
    if (p.errors.length) throw new Error(`The page reported: ${[...new Set(p.errors)].join(" | ").slice(0, 900)}`);
    console.log(`ok   ${s.name} (${((Date.now() - t) / 1000).toFixed(1)} s)`);
  } catch (e) {
    failed.push(s.name);
    console.log(`FAIL ${s.name}: ${e.message}${p.errors.length ? `\n     the page also reported: ${p.errors.join(" | ").slice(0, 600)}` : ""}`);
    if (process.env.GITHUB_ACTIONS) console.log(`::error title=${s.name}::${`${e.message} ${p.errors.join(" | ")}`.replace(/\s+/g, " ").slice(0, 900)}`);
    await p.picture(`FAILED ${s.name}`).catch(() => {});
  }
  for (const o of [p, ...others]) await o.close();
  app.stop();
}
const queue = SCENES.filter((s) => s.name.includes(ONLY));
await Promise.all([1, 2, 3].map(async () => {
  while (queue.length) await play(queue.shift());
}));
browser.proc.kill();
await wait(300);
fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
console.log(failed.length ? `\n${failed.length} failed. Pictures: ${OUT}` : `\nAll fine. Pictures: ${OUT}`);
process.exit(failed.length ? 1 : 0);
