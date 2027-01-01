#!/usr/bin/env node
// Quant Terminal server. Node 18+ and nothing else: no npm install, no build step.
//   node server.js            start on http://localhost:3777 (or the next free port)
//   node server.js --open     start and open your browser
//   PORT=4000 node server.js  pick a port

import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import zlib from "node:zlib";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as data from "./lib/providers.js";
import * as feeds from "./lib/feeds.js";
import * as imports from "./lib/imports.js";
import * as alerts from "./lib/alerts.js";
import { assets } from "./lib/assets.js";
import * as sync from "./lib/sync.js";
import * as deleted from "./lib/deleted.js";
import { remoteHosts, remotePublic, setRemoteHosts } from "./lib/remote.js";
import * as peer from "./lib/peer.js";
import * as store from "./lib/store.js";
import * as info from "./lib/market-info.js";
import * as people from "./lib/people.js";
import * as update from "./lib/update.js";
import * as autoupdate from "./lib/autoupdate.js";
import * as machines from "./lib/machines.js";
import * as tailscale from "./lib/tailscale.js";
import * as crash from "./lib/crash.js";
import * as ntaddon from "./lib/ntaddon.js";
import * as watch from "./lib/watch.js";
import * as markethours from "./lib/markethours.js";
import { tradeKeeper } from "./lib/trades.js";
import * as orders from "./lib/orders.js";
import { registerIndicator, INDICATORS, BY_ID, withSession } from "./public/lib/indicators.js";
import * as shared from "./lib/shared.js";
import { sessionOf, isMarketOpen } from "./public/lib/sessions.js";
import { conditionFn, backtest, magnifierTf } from "./public/lib/backtest.js";
import { quantChecks } from "./public/lib/quant.js";
import { parseTf } from "./public/lib/series.js";
import { relaunchForProxy, proxyNote } from "./lib/proxy.js";
import * as datameter from "./lib/datameter.js";

// On the cloud copy, your PC's NinjaTrader is a live source too (read through the PC while it's
// on), ahead of your other computers', so every link has live futures whenever one of them does.
feeds.usePeerNinjaTraders(peer.peerNinjaTraders);

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, "public");
const CUSTOM = shared.CUSTOM_DIR; // your own indicators; the ones you added from a friend: shared.ADDED_DIR
const VERSION = JSON.parse(
  fs.readFileSync(path.join(ROOT, "package.json"), "utf8"),
).version;
const HOST = process.env.HOST || "0.0.0.0";
const STARTED = new Date().toISOString(); // tells the Updates page the app restarted
const START_PORT = Number(process.env.PORT) || 3777;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

// ---------- helpers ----------
const httpError = (status, message) => Object.assign(new Error(message), { status });

// On every answer: files are only what they say they are, no other site can show Quant Terminal
// inside its own page (to trick a click), and links out don't tell other sites where you came from.
const SAFE = { "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer" };

// Text answers of 1 KB or more go compressed to browsers that take it (all of them do): a chart's
// history is about 15 times smaller, which keeps the cloud copy within Google's free data.
const GZIP_MIN = 1024;
const GZIP_TYPES = /json|text|javascript|svg|csv/;
const takesGzip = (res) => /\bgzip\b/.test(String(res.req?.headers?.["accept-encoding"] || ""));

function send(res, status, body, headers = {}) {
  const isStr = typeof body === "string" || Buffer.isBuffer(body);
  const h = {
    ...SAFE,
    "Content-Type": isStr ? "text/plain; charset=utf-8" : "application/json",
    "Cache-Control": "no-store",
    ...headers,
  };
  let out = isStr ? body : JSON.stringify(body);
  const size = Buffer.byteLength(out);
  if (size >= GZIP_MIN && size < 8e6 && !h["Content-Encoding"] && GZIP_TYPES.test(h["Content-Type"]) && takesGzip(res)) {
    out = zlib.gzipSync(out);
    h["Content-Encoding"] = "gzip";
    h.Vary = "Accept-Encoding";
  }
  res.writeHead(status, h);
  res.end(out);
}

// gzip: a compressed body may come (only the other copy sends one: the workspace, peer.pushSoon),
// unpacked to no more than `limit` either
async function readBody(req, limit = 2e6, { gzip = false } = {}) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit)
      throw Object.assign(new Error("Request too large"), { status: 413 });
    chunks.push(c);
  }
  let buf = Buffer.concat(chunks);
  if (gzip && /^gzip$/i.test(String(req.headers["content-encoding"] || ""))) {
    try {
      buf = zlib.gunzipSync(buf, { maxOutputLength: limit });
    } catch {
      throw httpError(400, "The request body isn't valid gzip, or it's too large");
    }
  }
  const text = buf.toString("utf8");
  if (!text) return {};
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw httpError(400, "The request body isn't valid JSON");
  }
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw httpError(400, "The request body must be a JSON object");
  return body;
}

// A raw text body (CSV imports), up to `limit` bytes.
async function readText(req, limit = 300e6) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw httpError(413, `The file is over ${Math.round(limit / 1e6)} MB`);
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString("utf8");
}

// The server only answers to this machine's browser, and to your own devices through Tailscale
// (the names in data/remote.json, see lib/remote.js). Writes need a custom header, which a random
// website can't add to a cross-site request, so other pages can't drive your terminal.
function allowed(req) {
  const host = (req.headers.host || "")
    .replace(/:\d+$/, "")
    .replace(/^\[|\]$/g, "")
    .toLowerCase();
  const remote = remoteHosts();
  const okHosts = new Set(["localhost", "127.0.0.1", "::1", ...lanAddresses(), ...remote]);
  if (!okHosts.has(host)) return false;
  if (req.method !== "GET" && req.method !== "HEAD") {
    if (req.headers["x-qt"] !== "1") return false;
    const origin = req.headers.origin;
    if (origin) {
      try {
        const o = new URL(origin);
        // tailscale serve may pass the request on as 127.0.0.1; the page's own Tailscale name still counts.
        const fromTailscale = o.protocol === "https:" && remote.includes(o.hostname.toLowerCase());
        if (o.host !== req.headers.host && !fromTailscale) return false;
      } catch {
        return false; // "null" and other opaque origins
      }
    }
  }
  return true;
}

function lanAddresses() {
  if (HOST === "127.0.0.1" || HOST === "localhost") return [];
  return Object.values(os.networkInterfaces())
    .flat()
    .filter(Boolean)
    .map((i) => i.address);
}

const CSP = "script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'";

// The app's files, each compressed once and kept while it's unchanged (every request checks its
// size and time), and sent whole with its exact size. A big file (none of the app's own are) is
// streamed as it is.
const STATIC_MAX = 5e6;
const staticMemo = new Map(); // file -> { tag, raw, gz }
const appFiles = assets(PUBLIC); // the page's files, kept on the phone between visits (lib/assets.js)
function serveStatic(res, baseDir, rel, keep = null) {
  const file = path.normalize(path.join(baseDir, rel));
  if (!file.startsWith(baseDir + path.sep)) return send(res, 403, "Forbidden");
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, "Not found");
    const type = MIME[path.extname(file)] || "application/octet-stream";
    // Checked each time, but sent again only when the file changed (an update): the phone keeps
    // the app's files between visits instead of downloading them every time it opens.
    const tag = `W/"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
    const headers = {
      ...SAFE,
      "Content-Type": type,
      // Only the app's own script files run: text that slips into the page as HTML can't execute.
      ...(path.extname(file) === ".html" ? { "Content-Security-Policy": CSP } : {}),
      "Cache-Control": keep?.(st) ? "public, max-age=31536000, immutable" : "no-cache",
      ETag: tag,
    };
    if (String(res.req?.headers?.["if-none-match"] || "").split(/\s*,\s*/).includes(tag)) {
      res.writeHead(304, headers);
      return res.end();
    }
    if (st.size > STATIC_MAX) {
      res.writeHead(200, headers);
      return fs.createReadStream(file).pipe(res);
    }
    let m = staticMemo.get(file);
    if (!m || m.tag !== tag) {
      let raw;
      try {
        raw = fs.readFileSync(file);
      } catch {
        return send(res, 404, "Not found");
      }
      m = { tag, raw, gz: raw.length >= GZIP_MIN && GZIP_TYPES.test(type) ? zlib.gzipSync(raw) : null };
      staticMemo.set(file, m);
    }
    const body = m.gz && takesGzip(res) ? m.gz : m.raw;
    if (body === m.gz) Object.assign(headers, { "Content-Encoding": "gzip", Vary: "Accept-Encoding" });
    headers["Content-Length"] = body.length;
    res.writeHead(200, headers);
    res.end(body);
  });
}

// ---------- custom indicators (your own "Pine scripts", as plain JS files in /custom) ----------
const slug = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60) || "indicator";
const customErrors = {};

function listCustom() {
  fs.mkdirSync(CUSTOM, { recursive: true });
  // People you let in get the ones that come with Quant Terminal; the rest is between you and
  // whoever you shared it with (lib/shared.js).
  const mine = !people.current().guest;
  return shared
    .files()
    .filter((f) => mine || f.kind === "shipped")
    .map((f) => ({
      file: f.file,
      id: `custom:${f.file.replace(/\.js$/, "")}`,
      name: BY_ID[`custom:${f.file.replace(/\.js$/, "")}`]?.name || null,
      mtime: fs.statSync(f.path).mtimeMs,
      kind: f.kind,
      ...(f.from ? { from: f.from } : {}),
      error: customErrors[f.file] || null,
    }));
}

async function loadCustom(file) {
  try {
    const full = shared.pathOf(file);
    const mod = await import(
      `${pathToFileURL(full).href}?v=${fs.statSync(full).mtimeMs}`
    );
    registerIndicator({
      ...mod.default,
      ...(shared.isAdded(file) ? { name: `${mod.default?.name} · ${shared.files().find((f) => f.file === file)?.from}` } : {}),
      id: `custom:${file.replace(/\.js$/, "")}`,
    });
    delete customErrors[file];
  } catch (e) {
    customErrors[file] = e.message;
  }
}

// ---------- indicators shared with a friend (lib/shared.js) ----------
// Who has the box: the one with a cloud copy asks it with its own key; the friend's copy goes to the
// address in the code it was given.
const sharesFromHere = () => ["primary", "laptop"].includes(peer.role());
function askBox(body) {
  const f = shared.friend();
  return f?.side === "friend" ? shared.askFriend(f.url, "/api/friend/shared", { key: f.key, body }) : peer.ask("/api/peer/shared", { method: "POST", body, timeout: 15000 });
}
async function sharedNow() {
  if (shared.friend()?.side !== "friend" && !sharesFromHere()) return [];
  const news = await shared.check({ ask: askBox, copy: peer.copyName() });
  const who = shared.friend()?.name;
  for (const n of news) broadcast("shared", { text: n.state === "new" ? `${who} shared an indicator with you: ${n.name}. You choose whether to add it.` : `${who} changed an indicator they share: ${n.name}. Yours stays as it is until you update it.` }, "owner");
  return news;
}
let sharedAt = 0;
async function sharedRoutes(req, res, p, q) {
  const is = (path, method) => p === path && req.method === method;
  if (peer.isStandby()) return send(res, req.method === "GET" ? 200 : 409, { cloud: true, error: "Do this on your PC's or laptop's own link (PRI)." });
  const show = (extra = {}) => send(res, 200, { ...shared.view(), can: sharesFromHere() ? "make" : "join", me: shared.friend()?.me || people.list().owner?.name || null, ...extra });
  // the box is told at once; when it doesn't answer, it's told later by itself
  const tell = () => sharedNow().catch(() => {});
  if (is("/api/shared", "GET")) {
    // opened: what's new on the other side now, at most every 15 seconds
    if (q.check === "1" && Date.now() - sharedAt > 15000) {
      sharedAt = Date.now();
      await tell();
    }
    return show();
  }
  if (is("/api/shared/code", "GET")) {
    const it = shared.received(q.id);
    return it ? send(res, 200, it.code) : send(res, 404, { error: "It isn't shared any more." });
  }
  if (req.method !== "POST") return send(res, 404, { error: "Not found" });
  const b = await readBody(req);
  if (p === "/api/shared/friend") {
    if (!sharesFromHere()) throw httpError(409, "Making a code needs a cloud copy of your own. Your friend can make one, and you put it in here.");
    if (shared.friend()?.side === "friend" || shared.friend()?.joined) throw httpError(409, `You're connected with ${shared.friend().name}. Disconnect first.`);
    const name = shared.personName(b.name);
    if (!name) throw httpError(400, "Type your friend's name.");
    const me = people.list().owner?.name || shared.personName(b.me) || shared.friend()?.me;
    if (!me) throw httpError(400, "Type your own name too, so your friend sees who it's from.");
    const secret = shared.newSecret();
    let r;
    try {
      r = await peer.ask("/api/peer/friend", { method: "POST", body: { name, host: me, code: shared.secretHash(secret) }, timeout: 15000 });
    } catch {
      throw httpError(502, "Your cloud copy isn't answering right now. Try again in a minute.");
    }
    if (r.status !== 200) throw httpError(409, r.status === 404 ? "Your cloud copy runs an older version. Update it first (Settings > Updates)." : r.body.error || "Your cloud copy didn't take it.");
    shared.hosting({ ...r.body, me });
    return show({ code: shared.codeOf(peer.peerConfig().peer, secret) });
  }
  if (p === "/api/shared/join") {
    if (shared.friend()) throw httpError(409, `You're connected with ${shared.friend().name}. Disconnect first.`);
    const { url, secret } = shared.readCode(b.code);
    const r = await shared.askFriend(url, "/api/friend/join", { body: { secret } });
    if (r.status !== 200 || !r.body.key) throw httpError(409, r.body.error || "That code didn't work. Ask for a new one.");
    shared.joined({ url, key: String(r.body.key), name: shared.personName(r.body.name) || "your friend" });
    await tell();
    return show();
  }
  if (p === "/api/shared/leave") {
    const f = shared.friend();
    // the box goes too, so nothing of yours stays there; not reachable now: it ends here all the same
    if (f?.side === "friend") await shared.askFriend(f.url, "/api/friend/leave", { key: f.key }).catch(() => {});
    else if (f) {
      const r = await peer.ask("/api/peer/friend", { method: "POST", body: { end: true }, timeout: 15000 }).catch(() => null);
      if (r?.status !== 200) throw httpError(502, "Your cloud copy isn't answering right now, and what you share is there. Try again in a minute.");
    }
    shared.disconnect();
    return show();
  }
  if (p === "/api/shared/share") {
    const file = path.basename(String(b.file || ""));
    if (b.on === false) shared.unshare(file);
    else {
      // as it is on disk now: your agent may have put it there, or changed it, since the app started
      if (shared.files().some((f) => f.file === file && f.kind === "mine")) await loadCustom(file);
      if (customErrors[file]) throw httpError(400, `Fix it first, it doesn't load here either: ${customErrors[file]}`);
      shared.share(file, BY_ID[`custom:${file.replace(/\.js$/, "")}`]?.name || file);
    }
    await tell();
    return show();
  }
  if (p === "/api/shared/add") {
    const file = await shared.add(String(b.id || ""), String(b.hash || ""));
    await loadCustom(file);
    if (customErrors[file]) throw httpError(400, customErrors[file]);
    broadcast("indicators", {}, "owner");
    tell(); // the cloud copy has it too then
    return show({ file });
  }
  return send(res, 404, { error: "Not found" });
}
// Now and then by itself, only while connected: a check is about 1 KB, and it comes out of the cloud
// copy's free data. Opening the Indicator editor checks at once.
const SHARED_MS = Number(process.env.QT_SHARED_MS) || 3 * 3600e3;
function keepShared() {
  const again = () => shared.friend() && !peer.isStandby() && sharedNow().catch(() => {});
  setTimeout(again, Math.min(30000, SHARED_MS)).unref();
  setInterval(again, SHARED_MS).unref();
}

// ---------- server-sent events (alerts pop up in the browser) ----------
const clients = new Set();
const EVENTS_PER_PERSON = 24,
  EVENTS_IN_ALL = 400;
function broadcast(type, payload, to = null) {
  const msg = `event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of clients) if (!to || res.qtUser === to) res.write(msg);
}
alerts.onFire((e) => broadcast("alert", e, e.user || "owner")); // each person sees their own

// Your trades of the day (lib/trades.js), once this copy is running. They stay on your own
// computers: never for people you let in, never on the cloud copy, never over the public link.
let trades = null;
let feedWatcher = null; // the live data watch (lib/watch.js), once running
const TRADES_PRIVATE = "Your trades only show on your private links (PRI): your PC's, or your laptop's.";
const tradesAllowed = (req) => !peer.isStandby() && !fromInternet(req);
// Placing orders (lib/orders.js): this computer's own NinjaTrader, off until turned on here.
const desk = orders.orderDesk({ url: feeds.ordersNinjaTrader, target: data.orderTarget });
async function orderRoutes(req, res, p, q) {
  if (!tradesAllowed(req)) return send(res, 403, { error: "Orders only work on your private links (PRI): your PC's, or your laptop's.", privateOnly: true });
  const token = orders.tokenOf(req);
  const here = onThisPC(req) && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host || "");
  const cookie = (t, age) => res.setHeader("Set-Cookie", `${orders.COOKIE}=${t}; Path=/api/orders; HttpOnly; SameSite=Strict; Max-Age=${age}${viaHttps(req) ? "; Secure" : ""}`);
  const outline = () => ({ ...desk.outline(token), here });
  const from = `${fromInternet(req) ? "net" : "home"}:${clientAddress(req)}`;
  const is = (path, method) => p === path && req.method === method;

  if (is("/api/orders", "GET")) return send(res, 200, orders.isUnlocked(token) && orders.readSwitch() ? { ...(await desk.state(token, q.symbol)), here } : outline());
  // Which accounts, and how many contracts: at this computer itself, with your password
  if (p === "/api/orders/setup") {
    if (!here) return send(res, 403, { error: "This is only set at the computer NinjaTrader runs on, in its own browser (http://localhost)." });
    if (req.method === "GET") return send(res, 200, { accounts: await desk.accounts(), now: orders.readSwitch()?.accounts || [], ownerReady: people.ownerReady() });
    if (req.method === "PUT") {
      const b = await readBody(req);
      people.checkOwnerPassword(b.password, from);
      if ((b.accounts || []).some((a) => a.live) && b.understood !== true) throw orders.bad("Tick the box about real money first.");
      desk.set(b);
      cookie(orders.unlock(), 12 * 3600);
      return send(res, 200, { ...outline(), on: true, unlocked: true });
    }
  }
  if (is("/api/orders/off", "POST")) return desk.off(), cookie("", 0), send(res, 200, outline());
  if (is("/api/orders/unlock", "POST")) {
    people.checkOwnerPassword((await readBody(req)).password, from);
    if (!orders.readSwitch()) throw orders.bad("Placing orders is off. Turn it on at the PC: Settings > Placing orders.", 403);
    cookie(orders.unlock(), 12 * 3600);
    return send(res, 200, { ...outline(), unlocked: true });
  }
  if (is("/api/orders/lock", "POST")) return orders.lock(token), cookie("", 0), send(res, 200, { ...outline(), unlocked: false });
  if (is("/api/orders/pause", "POST") && !orders.isUnlocked(token)) return desk.pause(true), send(res, 200, outline());
  if (!orders.isUnlocked(token)) return send(res, 403, { error: "Unlock orders on this device first.", locked: true });
  const b = req.method === "POST" ? await readBody(req) : {};
  if (is("/api/orders/pause", "POST")) return desk.pause(b.on !== false), send(res, 200, outline());
  if (is("/api/orders/place", "POST")) return send(res, 200, await desk.place(token, b));
  if (is("/api/orders/pressed", "GET")) return send(res, 200, desk.pressed(q.id));
  if (is("/api/orders/checked", "POST")) return send(res, 200, desk.checked(b.id));
  if (is("/api/orders/cancel", "POST")) return send(res, 200, await desk.cancel(b));
  if (is("/api/orders/flatten", "POST")) return send(res, 200, await desk.flatten(b));
  return send(res, 404, { error: "Not found" });
}
setInterval(() => {
  for (const res of clients) res.write(": keep-alive\n\n");
}, 25000).unref();

async function mapLimit(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k], k);
      }
    }),
  );
  return out;
}

// A change to the workspace made here on the server (alerts, the phone link): time-stamp it so the
// other computer and the cloud copy take it, then send it on.
// The page that asked for it hears the time stamp before and after (public/js/api.js), so it doesn't
// take its own change for another device's and reload.
function workspaceChanged({ stamp = false, res = null } = {}) {
  if (people.current().guest) return; // a guest's own files: nothing to sync or stamp
  if (stamp) {
    const state = store.read("state", {});
    const now = Date.now();
    store.write("state", { ...state, savedAt: now });
    res?.setHeader("x-qt-stamp", `${Number(state.savedAt) || 0} ${now}`);
  }
  sync.saveSoon();
  peer.pushSoon();
}

// ---------- routes ----------
async function handle(req, res) {
  if (!allowed(req))
    return send(
      res,
      403,
      "Forbidden: Quant Terminal only answers to this computer.",
    );
  const url = new URL(req.url, "http://localhost");
  let p;
  try {
    p = decodeURIComponent(url.pathname);
  } catch {
    return send(res, 400, "Bad URL");
  }
  const q = Object.fromEntries(url.searchParams);

  // Who's asking (lib/people.js). On this PC itself, nobody signs in until you add a person, and
  // it's all yours. Anything else always signs in once, people or not: a device on your Wi-Fi, and
  // anything passed on by a proxy on this PC (your public link, Tailscale), since anyone who can
  // reach those could otherwise walk in. This PC's own scripts show the local key.
  let user = people.OWNER;
  if (!people.isLocal(req) && (people.signInNeeded() || !onThisPC(req))) {
    user = people.fromRequest(req);
    if (!user && !openToAll(p)) {
      if (p.startsWith("/api/")) return send(res, 401, { error: "Sign in first.", signIn: true });
      res.writeHead(302, { ...SAFE, Location: "/login.html", "Cache-Control": "no-store" });
      return res.end();
    }
  }
  if (user?.guest && ownerOnly(p, req.method)) return send(res, 403, { error: "Only the owner can do this." });
  if (!people.isLocal(req) && fromInternet(req) && pcOnly(p, req.method))
    return send(res, 403, { error: "That changes what runs on the PC itself, so it can't be done over the public link, even signed in as you. Do it at the PC, on the home Wi-Fi, or over your own Tailscale." });
  // Without a sign-in nothing private is shown, except to your other Quant Terminal (the cloud
  // copy), whose requests carry its own key (checked in lib/peer.js) and work on your workspace.
  const as = user || (p.startsWith("/api/peer/") ? people.OWNER : { id: "nobody", guest: true });
  return people.runAs(as, () => route(req, res, url, p, q, user));
}

const loopback = (a) => a === "::1" || a.startsWith("127.") || a.startsWith("::ffff:127.");
// Passed on by a proxy on this PC: Tailscale (your tailnet, or Funnel: the public link), or any
// other tunnel. Proxies say so in these headers; a browser on this PC never sends them.
const PROXY_HEADERS = ["x-forwarded-for", "forwarded", "x-real-ip", "tailscale-funnel-request", "cf-connecting-ip"];
const viaProxy = (req) => PROXY_HEADERS.some((h) => req.headers[h]);
// A request from this PC itself: its own browser and its scripts. Anything else came over the
// network (your Wi-Fi), or through a proxy (Tailscale, the public link).
function onThisPC(req) {
  return loopback(req.socket?.remoteAddress || "") && !viaProxy(req);
}
// From the internet: the public link (Tailscale Funnel) or another tunnel. Not your own devices
// over Tailscale, which Tailscale names (Tailscale-User-Login; Funnel strips that from outsiders).
export function fromInternet(req) {
  if (!loopback(req.socket?.remoteAddress || "") || !viaProxy(req)) return false;
  if (req.headers["tailscale-funnel-request"] || req.headers["cf-connecting-ip"]) return true;
  return !req.headers["tailscale-user-login"];
}
// Whether a visitor's device came in over your Tailscale itself (true) or by the public link, over the
// internet (false); null when it can't be told. The private links open only over Tailscale, so the
// page on the cloud copy goes by this (public/js/links.js). It opens nothing: that's fromInternet.
export function overTailscale(req) {
  if (!loopback(req.socket?.remoteAddress || "") || !viaProxy(req)) return null;
  if (req.headers["tailscale-funnel-request"]) return false;
  if (req.headers["tailscale-user-login"]) return true;
  if (/^(100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|fd7a:115c:a1e0:)/i.test(clientAddress(req))) return true;
  return /\.ts\.net(:\d+)?$/i.test(req.headers.host || "") ? false : null;
}
// Where a request really came from: the address a proxy on this PC passed on (the last one it
// added: earlier ones are whatever the visitor sent), or the connection's own. Tailscale (your
// tailnet and the public link) writes X-Forwarded-For itself and passes other headers on as sent,
// so behind it a CF-Connecting-IP or X-Real-IP is the visitor's own invention, a new "address"
// for every guess; only Cloudflare's own tunnel writes CF-Connecting-IP.
export function clientAddress(req) {
  const a = req.socket?.remoteAddress || "";
  if (!loopback(a)) return a.replace(/^::ffff:/, "");
  const h = req.headers;
  const tailscale = !!(h["tailscale-funnel-request"] || h["tailscale-user-login"]);
  const said = String((!tailscale && h["cf-connecting-ip"]) || h["x-forwarded-for"] || (!tailscale && h["x-real-ip"]) || "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean)
    .pop();
  return (said || a).replace(/^::ffff:/, "").slice(0, 64);
}
// Changes to what runs on the PC itself: your own indicators' code (it runs here), the sync folder,
// stopping the app, an update from a file, which machines it goes to. Not over the public link,
// even signed in as you: a password stolen there can't run code on this PC or point it elsewhere.
function pcOnly(p, method) {
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return false;
  return p === "/api/custom" || p.startsWith("/api/custom/") || p.startsWith("/api/shared/") || /^\/api\/(sync|shutdown|machines|tailscale|update\/file(\/install)?)$/.test(p);
}

// What answers without signing in: the sign-in page and the app's files (no data in them), and the
// other Quant Terminal (the cloud copy), which shows its own key, and the friend you share
// indicators with (/api/friend/), whose copy shows a key of its own. Not your own indicators' code
// (/custom/).
function openToAll(p) {
  if (!p.startsWith("/api/")) return p !== "/" && p !== "/index.html" && !p.startsWith("/custom/");
  return ["/api/login", "/api/login/new-password", "/api/login/recover", "/api/me", "/api/health", "/api/here"].includes(p) || p.startsWith("/api/peer/") || p.startsWith("/api/friend/");
}
// Yours alone: your files and keys, imports, the sync folder, the cloud copy, the people list,
// custom indicator code (it runs on this PC), stopping the app, and updating it.
function ownerOnly(p, method) {
  if (/^\/api\/(probe|imports?|sync|shutdown|people|update|machines|tailscale|link-laptop|trades|orders|shared)(\/|$)/.test(p)) return true;
  if ((p === "/api/custom" && method !== "GET") || p.startsWith("/api/custom/")) return true;
  return p.startsWith("/api/peer/") && p !== "/api/peer/public";
}
// Whether the page came over HTTPS (Tailscale, the public link), so the sign-in cookie is marked to
// stay on it.
function viaHttps(req) {
  const host = (req.headers.host || "").replace(/:\d+$/, "").toLowerCase();
  return req.headers["x-forwarded-proto"] === "https" || !!req.headers["tailscale-funnel-request"] || remoteHosts().includes(host);
}

// The page itself, asked for at every opening: which version of its files to use is in it.
function servePage(res) {
  let html;
  try {
    html = appFiles.page(fs.readFileSync(path.join(PUBLIC, "index.html"), "utf8"));
  } catch {
    return serveStatic(res, PUBLIC, "index.html"); // a file being replaced this very moment: the page as it is
  }
  const tag = `W/"${crypto.createHash("sha256").update(html).digest("base64url").slice(0, 22)}"`;
  const headers = { "Content-Type": MIME[".html"], "Content-Security-Policy": CSP, "Cache-Control": "no-cache", ETag: tag };
  if (String(res.req?.headers?.["if-none-match"] || "").split(/\s*,\s*/).includes(tag)) {
    res.writeHead(304, { ...SAFE, ...headers });
    return res.end();
  }
  send(res, 200, html, headers);
}

async function route(req, res, url, p, q, user) {
  const isOwner = !!user && !user.guest;
  if (!p.startsWith("/api/")) {
    if (p === "/" || p === "/index.html")
      return servePage(res);
    const kept = appFiles.find(p);
    if (kept) return serveStatic(res, PUBLIC, kept.rel, kept.keep);
    if (p.startsWith("/custom/")) {
      const file = path.basename(p.slice(8));
      if (!isOwner && !shared.SHIPPED.has(file)) return send(res, 404, "Not found"); // yours, not for people you let in
      return shared.isAdded(file) ? serveStatic(res, shared.ADDED_DIR, path.basename(shared.pathOf(file))) : serveStatic(res, CUSTOM, file);
    }
    return serveStatic(res, PUBLIC, p.slice(1));
  }

  try {
    // Which Quant Terminal answers at this address, for your pages elsewhere checking whether your
    // PC's or your laptop's private link answers from that device (app.js preferPrivate, offline.js)
    if (p === "/api/here")
      return send(res, 200, { ok: true, app: "quant-terminal", copy: peer.copyName() }, { "Access-Control-Allow-Origin": "*" });
    if (p === "/api/health") {
      // the details (folders, keys set up, alerts) are yours; anyone else sees that it's running
      if (!isOwner) return send(res, 200, { ok: true, app: "quant-terminal", version: VERSION });
      return send(res, 200, {
        ok: true,
        app: "quant-terminal",
        root: ROOT,
        // whether the request carried this copy's own key (its data folder's), so a second start can
        // tell its own copy from another copy of the same folder with other data (server.js alreadyRunning)
        sameData: people.isLocal(req),
        version: VERSION,
        commit: (await commitNow())?.short || null,
        number: (await commitNow())?.number || null,
        // the markets whose candles were checked in the background, when, and whether against Yahoo's too
        candles: feeds.candleChecks(),
        started: STARTED,
        node: process.version,
        platform: process.platform,
        providers: data.health,
        feeds: feeds.configured(),
        peer: peer.role() ? { role: peer.role(), alertsRunning: alerts.running_, ...(peer.isStandby() ? { dataSent: datameter.status() } : {}) } : null,
        yahoo: data.yahooAvailable() ? "available" : "rate limited",
        alerts: alerts.list().filter((a) => a.active).length,
      });
    }
    if (p === "/api/probe") return send(res, 200, await data.probeAll());
    if (p === "/api/resolve")
      return send(res, 200, await data.resolve(q.symbol));
    if (p === "/api/search") return send(res, 200, await data.search(q.q));
    if (p === "/api/spread") return send(res, 200, await data.getSpread(q.symbol));
    if (p === "/api/depth") return send(res, 200, await data.getDepth(q.symbol, q.levels));
    // a guest's futures are always the delayed ones: the state of your bridge isn't theirs to see
    // build: the version running, so open pages reload themselves after an update (no Ctrl+F5)
    // holidays, early closes and closures (lib/markethours.js); asked for when the stamp in
    // /api/bridge changes
    if (p === "/api/hours") return send(res, 200, markethours.hoursNow());
    if (p === "/api/bridge") {
      const build = (await commitNow())?.short || null;
      // saver: the cloud copy is near Google's free data allowance this month (lib/datameter.js), so
      // every page on it asks less often, friends' too
      const saver = peer.isStandby() ? datameter.status().saver : 0;
      // copy: which Quant Terminal answers, shown as PRI or PUB on the button (lib/peer.js copyName)
      const copy = peer.copyName();
      if (user?.guest) return send(res, 200, { guest: true, build, copy, hours: markethours.hoursStamp(), ...(saver ? { saver } : {}) });
      // whether your other computers' NinjaTrader can be asked (checked once a minute)
      const partner = (await peer.peerNinjaTradersChecked(), peer.partnerName());
      return send(res, 200, { ...(await feeds.ninjaTraderStatus()), standby: peer.isStandby(), build, hours: markethours.hoursStamp(), number: (await commitNow())?.number || null, copy, ...(partner ? { partner } : {}), ...(saver ? { saver } : {}) });
    }
    // ---------- your trades of the day and their replays (lib/trades.js) ----------
    if (p === "/api/trades" || p === "/api/trades/replay" || p === "/api/trades/removed") {
      if (!tradesAllowed(req)) return send(res, 403, { error: TRADES_PRIVATE, privateOnly: true });
      if (!trades) return send(res, 503, { error: "Quant Terminal is still starting." });
      if (p === "/api/trades" && req.method === "GET") return send(res, 200, trades.list());
      if (p === "/api/trades" && req.method === "PUT") return send(res, 200, trades.set(await readBody(req)));
      // out of the day's list and total, or back in: only what's shown here, never NinjaTrader
      if (p === "/api/trades/removed" && req.method === "PUT") {
        const { id, removed } = await readBody(req);
        const day = trades.remove(String(id || ""), removed !== false);
        return day ? send(res, 200, day) : send(res, 404, { error: "That trade isn't here any more. Trades are erased at the end of the day." });
      }
      if (p === "/api/trades/replay" && req.method === "GET") {
        const clip = trades.replay(q.id);
        return clip ? send(res, 200, clip) : send(res, 404, { error: "That replay isn't here any more. Replays are erased at the end of the day." });
      }
    }
    if (p === "/api/orders" || p.startsWith("/api/orders/")) return await orderRoutes(req, res, p, q);
    // ---------- signing in, and the people you let in ----------
    if (p === "/api/me") {
      if (!user) return send(res, 401, { error: "Sign in first.", signIn: true });
      return send(res, 200, { name: user.name || "", owner: isOwner, signInNeeded: people.signInNeeded(), ownerReady: people.ownerReady(), hasRecovery: !!user.hasRecovery });
    }
    // Signing in. With a password you were given, there's no session yet: the page asks for your
    // own (new-password). Forgot it? Your recovery code sets a new one (recover). Each of these
    // that signs you in may hand back a recovery code, shown once on the next page.
    if ((p === "/api/login" || p === "/api/login/new-password" || p === "/api/login/recover") && req.method === "POST") {
      const body = await readBody(req);
      // tries over the public link count apart from tries at home, so strangers can't lock you out there
      const from = `${fromInternet(req) ? "net:" : ""}${clientAddress(req)}`;
      const r = p === "/api/login" ? people.signIn(body, from) : p === "/api/login/recover" ? people.recover(body, from) : people.chooseOwnPassword(body);
      if (r.mustChange) return send(res, 200, { mustChange: true, ticket: r.ticket, name: r.user.name });
      res.setHeader("Set-Cookie", people.cookieHeader(r.token, { secure: viaHttps(req) }));
      return send(res, 200, { name: r.user.name, owner: !r.user.guest, recoveryCode: r.recoveryCode || null });
    }
    // A new recovery code (Settings > You), with your password.
    if (p === "/api/me/recovery" && req.method === "POST") {
      if (!user) return send(res, 401, { error: "Sign in first.", signIn: true });
      return send(res, 200, people.newRecoveryCode(user.guest ? user.id : "owner", await readBody(req)));
    }
    // Anyone changing their own password (Settings > You): the current one, then the new one.
    if (p === "/api/me/password" && req.method === "POST") {
      if (!user) return send(res, 401, { error: "Sign in first.", signIn: true });
      return send(res, 200, people.changeOwnPassword(user.guest ? user.id : "owner", await readBody(req), people.cookieOf(req)));
    }
    if (p === "/api/logout" && req.method === "POST") {
      people.signOut(people.cookieOf(req));
      res.setHeader("Set-Cookie", people.cookieHeader("", { secure: viaHttps(req) }));
      return send(res, 200, { ok: true });
    }
    if (p === "/api/people") {
      if (req.method === "GET")
        return send(res, 200, {
          ...people.list(),
          signInNeeded: people.signInNeeded(),
          addresses: remoteHosts().map((h) => `https://${h}`),
          public: remotePublic(),
          wifi: HOST === "127.0.0.1" || HOST === "localhost" ? null : lanAddresses().find((a) => /^\d+\.\d+\.\d+\.\d+$/.test(a) && !a.startsWith("127.")) || null,
          port: req.socket?.localPort || null,
        });
      if (req.method === "POST") {
        const first = !people.signInNeeded();
        const r = people.addPerson(await readBody(req));
        alerts.reload();
        // the first person turns sign-in on: the browser that added them stays signed in as you
        if (first && !people.fromRequest(req))
          res.setHeader("Set-Cookie", people.cookieHeader(people.startSession("owner"), { secure: viaHttps(req) }));
        return send(res, 200, r);
      }
    }
    if (p === "/api/people/owner" && req.method === "PUT") return send(res, 200, people.setOwner(await readBody(req), people.cookieOf(req)));
    if (p.startsWith("/api/people/")) {
      const id = p.split("/")[3];
      if (req.method === "PATCH") return send(res, 200, people.resetPassword(id, (await readBody(req)).password));
      if (req.method === "DELETE") {
        const r = people.removePerson(id);
        alerts.reload();
        return send(res, 200, r);
      }
    }
    if (p === "/api/candles")
      return send(
        res,
        200,
        await data.getCandles(q.symbol, q.tf || "1D", q.limit, { live: q.live === "1" }),
      );
    if (p === "/api/quotes")
      return send(
        res,
        200,
        await data.getQuotes(
          (q.symbols || "").split(",").filter(Boolean).slice(0, 200),
        ),
      );
    if (p === "/api/calendar")
      return send(res, 200, await data.economicCalendar());
    if (p === "/api/earnings") return send(res, 200, await info.earnings(Number(q.days) || 5));
    if (p === "/api/dividends") return send(res, 200, await info.dividends(Number(q.days) || 5));
    if (p === "/api/news") return send(res, 200, await info.news(q.symbol));
    if (p === "/api/financials") return send(res, 200, await info.financials(q.symbol, q.frequency));
    if (p === "/api/screener") {
      const u = q.universe || "crypto";
      const rows =
        u === "crypto"
          ? await data.cryptoScreener()
          : u === "india"
            ? await data.indiaScreener()
            : await data.nasdaqScreener(u === "etf" ? "etf" : "stocks");
      return send(res, 200, rows);
    }
    if (p === "/api/scan" && req.method === "POST") {
      const body = await readBody(req);
      if (!Array.isArray(body.symbols) || !Array.isArray(body.rules ?? []))
        throw httpError(400, "Send { symbols: [...], rules: [...] }");
      const symbols = body.symbols.slice(0, 150);
      const rules = body.rules || [];
      const results = await mapLimit(symbols, 4, async (symbol) => {
        try {
          const { candles, symbol: id } = await data.getCandles(
            symbol,
            body.tf || "1D",
            400,
          );
          const make = conditionFn(candles, body.indicators || {});
          const i = candles.length - 1;
          const passes = withSession(sessionOf(id), () => rules.map((r) => make(r)(i)));
          return {
            symbol,
            pass: passes.every(Boolean),
            passes,
            close: candles[i].close,
          };
        } catch (e) {
          return { symbol, error: e.message };
        }
      });
      return send(res, 200, results);
    }
    // The strategy tester on the server, for your own code (docs/api.md). Same rule format as the tester.
    if (p === "/api/backtest" && req.method === "POST") {
      const body = await readBody(req);
      const strategy = body.strategy;
      if (!body.symbol || !strategy || typeof strategy !== "object" || Array.isArray(strategy))
        throw httpError(400, "Send { symbol, tf, strategy: { indicators, entryLong, exitLong, ... } }");
      const tf = body.tf || "1D";
      const { symbol, provider, candles } = await data.getCandles(body.symbol, tf, body.limit || 1500);
      if (candles.length < 2) throw httpError(422, "Not enough bars to test on");
      let subBars = null;
      if (strategy.intrabar === "magnifier") {
        const sec = parseTf(tf).seconds;
        const span = candles.at(-1).time - candles[0].time + sec;
        const m = magnifierTf(sec, span);
        if (m) {
          const r = await data.getCandles(symbol, m.tf, Math.ceil(span / m.seconds) + 10);
          subBars = r.candles.filter((c) => c.time >= candles[0].time && c.time < candles.at(-1).time + sec);
        }
      }
      let r, q;
      try {
        withSession(sessionOf(symbol), () => {
          r = backtest(candles, strategy, { subBars });
          if (body.quantChecks) q = quantChecks(candles, strategy, { subBars });
        });
      } catch (e) {
        throw httpError(400, e.message);
      }
      return send(res, 200, {
        symbol,
        tf,
        provider,
        bars: candles.length,
        from: candles[0].time,
        to: candles.at(-1).time,
        stats: r.stats,
        trades: r.trades,
        ...(body.equity ? { equity: r.equity } : {}),
        ...(q
          ? {
              quantChecks: {
                passed: q.passed,
                total: q.gates.length,
                gates: q.gates.map(({ label, value, pass }) => ({ label, value, pass })),
                walkForward: q.walkForward,
                monteCarlo: q.monteCarlo,
              },
            }
          : {}),
      });
    }
    // Your own data files (lib/imports.js): bars chart as CSV:<NAME>; a signal becomes an indicator.
    if (p === "/api/imports") return send(res, 200, imports.listImports());
    if (p === "/api/import/bars" && req.method === "POST")
      return send(res, 200, imports.importBars(q.name, await readText(req)));
    if (p === "/api/import/signal" && req.method === "POST") {
      const name = imports.cleanName(q.name);
      const sig = imports.parseSignals(await readText(req, 100e6));
      const file = `signal-${name.toLowerCase()}.js`;
      const full = path.join(CUSTOM, file);
      fs.mkdirSync(CUSTOM, { recursive: true });
      const before = fs.existsSync(full) ? fs.readFileSync(full, "utf8") : null;
      fs.writeFileSync(full, imports.signalIndicatorSource(name, sig, q.name));
      await loadCustom(file);
      const error = customErrors[file];
      if (error) {
        if (before == null) fs.rmSync(full, { force: true });
        else fs.writeFileSync(full, before);
        delete customErrors[file];
        throw httpError(400, error);
      }
      const id = `custom:${file.replace(/\.js$/, "")}`;
      return send(res, 200, { ok: true, name, id, file, rows: sig.rows, changes: sig.changes.length, from: sig.from, to: sig.to, strategy: imports.signalStrategy(id) });
    }
    if (p === "/api/indicators")
      return send(
        res,
        200,
        INDICATORS.filter((d) => isOwner || !d.id.startsWith("custom:") || shared.SHIPPED.has(`${d.id.slice(7)}.js`)).map((d) => ({
          id: d.id,
          name: d.name,
          inputs: (d.inputs || []).map(({ key, type, default: def, options }) => ({ key, type, default: def, ...(options ? { options } : {}) })),
          outputs: (d.outputs || []).map((o) => o.key),
        })),
      );
    if (p === "/api/state" && user?.guest) {
      // a guest's own views, watchlists, drawings and settings, in data/people/<id>/state.json
      const file = people.fileOf("state");
      if (req.method === "GET") return send(res, 200, store.read(file, {}));
      if (req.method === "PUT") {
        const patch = await readBody(req, 5e6); // yours may be bigger
        const was = store.read(file, {});
        const next = { ...was, ...patch };
        delete next.pickedUp;
        deleted.note(was, next);
        store.write(file, next);
        return send(res, 200, { ok: true });
      }
    }
    if (p === "/api/state") {
      if (req.method === "GET") {
        // On your laptop: anything newer from the PC (through the cloud copy) first.
        await peer.freshen(() => alerts.reload());
        // A newer workspace in your sync folder (from another computer) is picked up on opening.
        let pickedUp = null;
        try {
          pickedUp = sync.pickUp();
          if (pickedUp) alerts.reload();
        } catch (e) {
          console.error(`Couldn't read the sync folder: ${e.message}`);
        }
        return send(res, 200, pickedUp ? { ...store.read("state", {}), pickedUp } : store.read("state", {}));
      }
      if (req.method === "PUT") {
        const patch = await readBody(req, 20e6);
        const was = store.read("state", {});
        const next = { ...was, ...patch };
        delete next.pickedUp;
        deleted.note(was, next);
        store.write("state", next);
        workspaceChanged();
        return send(res, 200, { ok: true });
      }
    }
    // views and drawings deleted lately, each person's own (lib/deleted.js)
    if (p === "/api/deleted" && req.method === "GET") return send(res, 200, deleted.all());
    if (p.startsWith("/api/deleted/") && req.method === "DELETE") {
      deleted.forget(p.slice("/api/deleted/".length));
      return send(res, 200, { ok: true });
    }
    if (p === "/api/sync") {
      if (req.method === "GET") return send(res, 200, sync.status());
      if (req.method === "PUT") return send(res, 200, sync.setFolder((await readBody(req)).folder));
    }
    if (p === "/api/sync/save" && req.method === "POST") return send(res, 200, sync.save());
    // When the workspace was last changed: open pages reload when another device changed it.
    if (p === "/api/state/stamp") {
      // on your laptop, a change made on the PC shows within a couple of minutes
      if (!user?.guest) await peer.freshen(() => alerts.reload(), 120000);
      return send(res, 200, { savedAt: Number(store.read(people.fileOf("state"), {}).savedAt) || 0 });
    }
    // On the PC, from your own devices only: the code that makes your laptop a private link too
    // (scripts/laptop.js link). It holds the key between your copies, so never over the public link.
    if (p === "/api/link-laptop") {
      if (fromInternet(req)) return send(res, 403, { error: "Only from your own devices: at the PC, on the home Wi-Fi, or over your own Tailscale." });
      if (peer.role() !== "primary") return send(res, 409, { error: "Set up the cloud copy first (node scripts/cloud.js), then link the laptop." });
      const c = peer.peerConfig();
      machines.forgetLaptopKey(); // it may be another laptop you're linking
      return send(res, 200, { code: `QTLINK-${Buffer.from(JSON.stringify({ p: c.peer, t: c.token })).toString("base64url")}`, laptop: peer.links().laptop || null });
    }
    // The always-on cloud copy and the PC (lib/peer.js).
    // Where your cloud copy is, for your devices' can't-reach-the-PC page. Not for guests: the
    // cloud copy has no sign-in of its own, so it stays yours alone.
    if (p === "/api/peer/public") return send(res, 200, isOwner ? await peer.publicInfo({ now: String(q.now || "").slice(0, 20) || null, tailscale: overTailscale(req) }) : {});
    // the friend you share indicators with, asking your cloud copy's box (lib/shared.js): their key
    // is checked before anything they send is read, and it opens nothing else
    if (p.startsWith("/api/friend/")) {
      if (!peer.isStandby() || req.method !== "POST") return send(res, 404, { error: "Not found" });
      if (p === "/api/friend/join") return send(res, 200, shared.join((await readBody(req, 2000)).secret));
      if (!shared.opens(req.headers["x-qt-friend"])) return send(res, 403, { error: "This connection has ended.", gone: true });
      if (p === "/api/friend/leave") return shared.closeBox(), send(res, 200, { ok: true });
      if (p === "/api/friend/shared") return send(res, 200, shared.exchange("friend", await readBody(req, 7e6)));
      return send(res, 404, { error: "Not found" });
    }
    if (p.startsWith("/api/peer/")) {
      if (!peer.checkToken(req)) return send(res, 403, { error: "Not from your other Quant Terminal" });
      const fromLaptop = peer.noteCaller(req); // on the cloud copy: your laptop, and where it is
      if (p === "/api/peer/ping")
        return send(res, 200, { ok: true, role: peer.role(), savedAt: peer.workspace().savedAt, build: (await commitNow())?.sha || null, signIn: people.ownerReady(), public: remotePublic(), feed: feedWatcher?.status() || null, ...(peer.role() === "laptop" ? { direct: 1, previous: update.previous(), passing: machines.passing(), addon: await ntaddon.report() } : {}), ...(peer.role() === "primary" ? { direct: 1, auto: autoupdate.settings().on !== false, wanted: machines.wanted().laptop } : {}), ...(peer.isStandby() ? { dataSent: datameter.status(), alertsRunning: alerts.running_ } : {}) });
      // the other copy checks every few minutes (peer.pullIfNewer): unchanged since it last took it,
      // an empty 304, not the whole workspace again (from the cloud copy, that's Google data)
      if (p === "/api/peer/workspace" && req.method === "GET") {
        const { text: doc, tag } = peer.workspaceDoc();
        if (req.headers["if-none-match"] === tag) {
          res.writeHead(304, { ...SAFE, ETag: tag, "Cache-Control": "no-store" });
          return res.end();
        }
        return send(res, 200, doc, { "Content-Type": "application/json", ETag: tag });
      }
      // your side of the indicators shared with a friend (lib/shared.js): this cloud copy has the box
      if (p === "/api/peer/friend" || p === "/api/peer/shared") {
        if (!peer.isStandby()) return send(res, 404, { error: "Only the cloud copy keeps these" });
        const ask = await readBody(req, 7e6);
        if (p === "/api/peer/friend") {
          if (ask.end) return shared.closeBox(), send(res, 200, { ok: true });
          if (!remotePublic()) return send(res, 409, { error: "Your public link is off, and your friend's copy needs it to reach your cloud copy. Turn it on first: node scripts/cloud.js public on" });
          return send(res, 200, shared.openBox(ask));
        }
        const answer = shared.exchange(ask.device === "laptop" ? "laptop" : "pc", ask);
        const { added, gone } = shared.mirror();
        for (const f of added) await loadCustom(f);
        if (added.length || gone.length) broadcast("indicators", {}, "owner");
        return send(res, 200, answer);
      }
      // the PC, before it says live data stopped: has the cloud copy said so already? And telling the
      // cloud copy that the PC has (lib/watch.js)
      if (p === "/api/peer/feed") {
        if (req.method === "POST") peer.noteFeed((await readBody(req)).told === true);
        return send(res, 200, { feed: feedWatcher?.status() || null });
      }
      // the cloud copy reading this PC's NinjaTrader for your charts there (read-only). Your fills
      // only go between the PC and the laptop, never to the cloud copy.
      const ntPass = /^\/api\/peer\/nt(\/(?:health|bars|quote|depth|fills))$/.exec(p);
      if (ntPass && req.method === "GET") {
        if (ntPass[1] === "/fills" && (peer.isStandby() || !["pc", "laptop"].includes(req.headers["x-qt-copy"]))) return send(res, 403, { error: "Trades stay on your own computers" });
        const r = await feeds.passToLocalNinjaTrader(ntPass[1], q);
        if (ntPass[1] === "/fills" && trades) {
          trades.takeMarks(req.headers["x-qt-removed"]);
          if (r.status === 200) r.body.removed = trades.marks();
        }
        return send(res, r.status, r.body);
      }
      // the cloud copy's Updates page, asking the PC (updateViaPc)
      if (p === "/api/peer/update" && req.method === "GET") return send(res, 200, await updateStatus({ recent: q.startup === "1" }));
      if (p === "/api/peer/update" && req.method === "POST") {
        const { action, skipTests, on, machine } = await readBody(req);
        if (!["update", "undo", "auto", "addon"].includes(action)) return send(res, 400, { error: "Unknown update action" });
        return await updateDo(res, action, { skipTests: skipTests === true, on, machine }, req.socket.localPort);
      }
      // your PC bringing the laptop its version (lib/machines.js): each one's public key, which the
      // other asks for once, and on the laptop a version signed with it. Never from the internet.
      if (p === "/api/peer/key" && req.method === "GET")
        return peer.role() === "primary" || peer.role() === "laptop" ? send(res, 200, { key: machines.publicKey() }) : send(res, 404, { error: "Only your PC and your laptop have one" });
      // the laptop's Updates page, asking the PC, signed with the laptop's key (laptopViaPc)
      if (p === "/api/peer/from-laptop" && req.method === "POST") {
        if (peer.role() !== "primary" || fromInternet(req)) return send(res, 403, { error: "Only your laptop asks your PC this, over your own private links." });
        let ask;
        try {
          ask = await machines.fromLaptop(await readBody(req, 60e6), linkTo("laptop"));
        } catch (e) {
          return send(res, e.status || 400, { error: e.message, cant: true });
        }
        return await updateAsk(res, ask, req.socket.localPort);
      }
      if (p === "/api/peer/install" && req.method === "POST") {
        if (peer.role() !== "laptop" || fromInternet(req)) return send(res, 403, { error: "Only your laptop takes versions from your PC, over your own private links." });
        const done = await machines.takeFromPc(await readBody(req, 60e6), pcLink());
        const now = done.already && (await commitNow())?.sha === done.sha;
        send(res, 200, { ok: true, ...done, restarting: !now });
        if (!now) update.restart(req.socket.localPort, done.already ? "files" : undefined);
        return;
      }
      if (p === "/api/peer/workspace" && req.method === "PUT") {
        const sent = await readBody(req, 20e6, { gzip: true });
        const adopted = peer.adopt(sent);
        if (adopted) {
          alerts.reload();
          sync.saveSoon();
          if (fromLaptop) peer.pushSoon(1000); // and on to the PC
        }
        return send(res, 200, { adopted, tag: peer.workspaceDoc(sent).tag });
      }
    }
    if (p === "/api/events") {
      // one per open page; a few dozen at most per person (the oldest goes), a few hundred in all
      const who = user?.guest ? user.id : "owner";
      const theirs = [...clients].filter((c) => c.qtUser === who);
      if (theirs.length >= EVENTS_PER_PERSON) {
        clients.delete(theirs[0]);
        theirs[0].end();
      }
      if (clients.size >= EVENTS_IN_ALL) return send(res, 503, { error: "Too many pages open on this Quant Terminal. Close a few." });
      res.writeHead(200, {
        ...SAFE,
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      res.write("retry: 3000\n\n");
      res.qtUser = who;
      clients.add(res);
      req.on("close", () => clients.delete(res));
      return;
    }
    if (p === "/api/alerts") {
      if (req.method === "GET") return send(res, 200, alerts.list());
      if (req.method === "POST") {
        const a = alerts.add(await readBody(req));
        workspaceChanged({ stamp: true, res });
        return send(res, 200, a);
      }
    }
    if (p === "/api/alerts/log") return send(res, 200, alerts.history());
    if (p === "/api/notify") {
      if (req.method === "GET") return send(res, 200, alerts.notifySettings());
      if (req.method === "PUT") {
        const r = alerts.setNotify(await readBody(req));
        workspaceChanged({ stamp: true, res });
        return send(res, 200, r);
      }
    }
    if (p === "/api/alerts/check" && req.method === "POST") {
      await alerts.evaluate();
      return send(res, 200, { ok: true });
    }
    if (p.startsWith("/api/alerts/")) {
      const id = p.split("/")[3];
      if (req.method === "DELETE") {
        alerts.remove(id);
        workspaceChanged({ stamp: true, res });
        return send(res, 200, { ok: true });
      }
      if (req.method === "PATCH") {
        const a = alerts.update(id, await readBody(req));
        workspaceChanged({ stamp: true, res });
        return send(res, 200, a);
      }
    }
    if (p === "/api/webhook-test" && req.method === "POST") {
      const { url: hook } = await readBody(req);
      if (!/^https?:\/\/[^\s]+$/i.test(String(hook || "")))
        throw httpError(400, "Webhook must be an http(s) URL");
      if (user?.guest && !alerts.guestHookOk(hook)) throw httpError(400, "Use a Discord, Telegram or Slack link.");
      const r = await fetch(hook, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: "Quant Terminal test alert",
          content: "Quant Terminal test alert",
        }),
        signal: AbortSignal.timeout(10000),
      });
      return send(res, 200, { ok: r.ok, status: r.status });
    }
    if (p === "/api/custom") {
      if (req.method === "GET") return send(res, 200, listCustom());
      if (req.method === "POST") {
        let { name, code } = await readBody(req);
        code = String(code || "");
        // Agents often write CommonJS; it means the same thing, so take it.
        if (!/export\s+default/.test(code) && /module\.exports\s*=/.test(code))
          code = code.replace(/module\.exports\s*=/, "export default");
        if (!/export\s+default/.test(code))
          throw httpError(
            400,
            /\/\/\s*@version|^\s*(indicator|study|strategy)\s*\(/m.test(code)
              ? "This is Pine Script. Quant Terminal indicators are JavaScript, so it can't run as is. Ask your Claude or Codex: \"turn this Pine Script into a Quant Terminal custom indicator\" and paste the code it writes here, or let it save the file for you."
              : "The file must `export default { name, calc(bars, params, ta) { ... } }`. Start from the template (New indicator), or ask your Claude or Codex to write it in the format in docs/custom-indicators.md.",
          );
        const file = `${slug(name)}.js`;
        const full = path.join(CUSTOM, file);
        fs.mkdirSync(CUSTOM, { recursive: true });
        const before = fs.existsSync(full) ? fs.readFileSync(full, "utf8") : null;
        fs.writeFileSync(full, code);
        await loadCustom(file);
        const error = customErrors[file];
        if (error) {
          // Refused: put back what was there (or nothing), so a broken save never replaces a working file.
          // The refused code never registered, so the working version is still the one loaded.
          if (before == null) fs.rmSync(full, { force: true });
          else fs.writeFileSync(full, before);
          delete customErrors[file];
          return send(res, 400, { error, file });
        }
        return send(res, 200, { ok: true, file, id: `custom:${file.replace(/\.js$/, "")}` });
      }
    }
    if (p.startsWith("/api/custom/") && req.method === "DELETE") {
      const file = path.basename(p.slice(12));
      fs.rmSync(shared.pathOf(file), { force: true });
      if (shared.isAdded(file)) shared.forget(file);
      const unshared = shared.unshare(file); // gone here, so your friend's list doesn't offer it any more
      if (unshared || shared.isAdded(file)) sharedNow().catch(() => {});
      return send(res, 200, { ok: true });
    }
    if (p === "/api/shared" || p.startsWith("/api/shared/")) return await sharedRoutes(req, res, p, q);
    // Settings > Updates, the same from any of your devices: what's new, update to it, or go back a
    // version. The PC (a git copy) does it and restarts (scripts/restart.js), then brings your other
    // machines to the same version (lib/machines.js). The cloud copy's page and the laptop's ask the
    // PC; with the PC off, the laptop's page says so and does it there (here=1). An update from a
    // file, the machines' ticks and Tailscale's connection: on your own private links only.
    if (p === "/api/tailscale" && req.method === "POST" && !peer.isStandby()) return send(res, 200, await tailscale.reconnect());
    // how it is now (null where it doesn't matter): a page's note about it goes once it's connected
    if (p === "/api/tailscale" && req.method === "GET" && !peer.isStandby()) return send(res, 200, peer.role() ? await tailscale.state({ fresh: true }) : null);
    const what = UPDATE_PAGE[`${req.method} ${p}`];
    if (what) {
      if (peer.isStandby() && !["status", "update", "undo", "auto", "addon"].includes(what)) return send(res, 409, { error: "Open this on your PC's or laptop's own link (PRI): the public link can't do that." });
      const ask = { what };
      // ?startup=1: the app asking as it opens (app.js checkForUpdate); a recent answer will do
      if (what === "status") ask.recent = q.startup === "1";
      if (what === "auto") ask.on = (await readBody(req)).on;
      if (what === "addon") ask.machine = (await readBody(req)).machine; // whose: "laptop", or the PC's
      if (what === "with") ask.with = (await readBody(req)).with;
      if (what === "file") ask.text = (await readBody(req, 40e6)).text;
      if (what === "update" || what === "install") ask.skipTests = q.skipTests === "1";
      if (peer.isStandby()) {
        const { what: action, recent, ...body } = ask;
        return updateViaPc(res, action, body, { recent });
      }
      const far = fromInternet(req);
      if (peer.role() === "laptop" && q.here !== "1") return await laptopViaPc(res, ask, far);
      return await updateAsk(res, ask, req.socket.localPort, { far });
    }
    if (p === "/api/shutdown" && req.method === "POST") {
      // Lets the installer stop a running copy before updating it, on any OS.
      send(res, 200, { ok: true });
      setTimeout(() => process.exit(0), 100);
      return;
    }
    return send(res, 404, { error: "Unknown endpoint" });
  } catch (e) {
    // Upstream failures are a bad gateway, whatever status the provider used.
    const code = e.upstream ? 502 : e.status >= 400 && e.status < 600 ? e.status : 500;
    // Something unexpected: the details (which can name folders on this PC) go to the log, and to you.
    if (code === 500) console.error(`${new Date().toISOString()} ${req.method} ${p}: ${e.stack || e.message}`);
    return send(res, code, { error: code === 500 && !isOwner ? "Something went wrong on the PC. Try again." : e.message });
  }
}

// Updates by themselves, and bringing the cloud copy along (lib/autoupdate.js), when running; and
// your other machines (lib/machines.js).
let updater = null;
let keeper = null;
// where the other one of the PC and the laptop is (cloudUrl: never taken for either)
const linkTo = (name) => ({ url: peer.links()[name] || null, token: peer.peerConfig()?.token || "", cloudUrl: peer.peerConfig()?.peer });
const pcLink = () => linkTo("pc");

// What the Updates page can ask for (updateAsk).
const UPDATE_PAGE = {
  "GET /api/update": "status",
  "POST /api/update": "update",
  "POST /api/update/undo": "undo",
  "POST /api/update/auto": "auto",
  "POST /api/update/addon": "addon",
  "GET /api/machines": "list",
  "POST /api/machines": "with",
  "POST /api/update/file": "file",
  "DELETE /api/update/file": "drop",
  "POST /api/update/file/install": "install",
};
// Done here: on the PC (for its own page, or the laptop's), or on a copy of its own. far: over the
// public link, where nothing about files is offered.
async function updateAsk(res, ask, port, { far = false } = {}) {
  const machinesNow = async () => (keeper ? keeper.list() : { list: [], tailscale: null });
  if (ask.what === "status") {
    const st = await updateStatus({ recent: ask.recent === true });
    return send(res, 200, far ? st : { ...st, canFile: true, file: await update.fileStatus() });
  }
  if (ask.what === "list") return send(res, 200, await machinesNow());
  if (ask.what === "with") {
    machines.setWanted(ask.with);
    return send(res, 200, await machinesNow());
  }
  if (ask.what === "file") return send(res, 200, await update.stageFile(ask.text));
  if (ask.what === "drop") {
    await update.dropFile();
    return send(res, 200, { ok: true });
  }
  if (ask.what === "install") return await updateDo(res, "file", { skipTests: ask.skipTests === true }, port);
  if (["update", "undo", "auto", "addon"].includes(ask.what)) return await updateDo(res, ask.what, { skipTests: ask.skipTests === true, on: ask.on, machine: ask.machine }, port);
  return send(res, 400, { error: "Unknown update action" });
}
// On the laptop: the PC does it, asked over its private link with the laptop's own signature. With
// the PC off (or on a version from before this) the page is told, and offers to do it here instead.
async function laptopViaPc(res, ask, far) {
  const status = ask.what === "status";
  const here = await commitNow();
  const link = pcLink();
  const alone = async (why) => {
    if (!status) return send(res, 503, { error: `${why} Nothing was changed. Press Check again: the update can then go on this laptop by itself.` });
    const st = await updateStatus({ recent: ask.recent });
    return send(res, 200, { ...st, ...(far ? {} : { canFile: true, file: await update.fileStatus() }), alone: why });
  };
  const pc = await machines.pcAnswers(link);
  if (!pc) return alone("Your PC is off or out of reach.");
  if (pc.direct !== 1) return alone("Your PC runs a version from before this.");
  let r;
  try {
    r = await machines.askPc(ask, link, { list: 30000, with: 30000, file: 2 * 60000, status: 150000 }[ask.what] || 15 * 60000);
  } catch {
    return alone("Your PC stopped answering.");
  }
  if (r.status !== 200) return r.body?.cant ? alone(r.body.error) : send(res, r.status, { error: r.body?.error || `Your PC said ${r.status}.` });
  const body = { ...r.body, via: "laptop" };
  // about this laptop, not the PC: the version it runs, and its Tailscale
  if (status) body.here = here;
  if (status || ask.what === "list" || ask.what === "with") body.tailscale = await tailscale.state();
  if (far) for (const k of ["canFile", "file"]) delete body[k];
  return send(res, 200, body);
}

// What the Updates page shows. On the PC, also the cloud copy's version, so the page gives one
// answer for both: { on: false } when it isn't answering. The app asks too as it opens (recent):
// an answer from the last 10 minutes does for that, so opening it on every phone and tab looks at
// GitHub once. The Updates page always looks again.
const UPDATE_RECENT_MS = 10 * 60000;
let lastUpdateStatus = { at: 0, st: null };
async function updateStatus({ recent = false } = {}) {
  // (Tailscale's connection and NinjaTrader's add-on are always as they are now)
  const ts = peer.role() && !peer.isStandby() ? await tailscale.state() : null;
  const addon = { ...ntaddon.status(), ...(await ntaddon.report()) };
  if (recent && lastUpdateStatus.st && Date.now() - lastUpdateStatus.at < UPDATE_RECENT_MS) return { ...lastUpdateStatus.st, addon, tailscale: ts };
  const st = { ...(await update.check()), auto: autoupdate.status(), addon };
  if (peer.role() === "primary") {
    const b = await peer.peerBuild();
    st.cloud = b === undefined ? { on: false } : { on: true, sha: b, number: await update.numberOf(b) };
    if (keeper && !recent) st.machines = (await keeper.list()).list;
  }
  lastUpdateStatus = { at: Date.now(), st };
  return { ...st, tailscale: ts };
}

// Update now, Go back, or the switch for updates by themselves, done here (on the PC).
async function updateDo(res, action, { skipTests = false, on, machine } = {}, port) {
  if (action === "auto") return send(res, 200, autoupdate.setOn(on));
  if (action === "addon" && machine === "laptop" && peer.role() === "primary") return send(res, 200, await keeper.laptopAddon());
  if (action === "addon") return send(res, 200, await ntaddon.tryAgain({ quiet: autoupdate.quietNow() }));
  if (action === "update" && peer.role() === "primary" && updater) {
    // nothing new on GitHub (or it isn't answering), but another of your machines runs another
    // version: bring the ticked ones to this one (cloudOnly: this PC itself doesn't restart)
    const st = await update.check();
    if (!st.canUpdate && st.current) {
      // the files here changed under the running copy (a git pull by hand): onto them first
      const ran = await commitNow();
      if (ran?.sha && ran.sha !== st.current.sha) {
        await update.startupCheck();
        send(res, 200, { ok: true, to: update.nameOf(st.current), sha: st.current.sha, restarting: true });
        return update.restart(port, "files");
      }
      const { go, waiting } = await keeper.bringAll();
      if (go.length || waiting.length) return send(res, 200, { ok: true, cloudOnly: true, bringing: go, waiting, to: update.nameOf(st.current), sha: st.current.sha });
    }
  }
  const done = action === "undo" ? await update.undo() : await update.apply(undefined, { skipTests, file: action === "file" });
  if (action === "file") await update.dropFile();
  // on the laptop, by itself while the PC is off: the PC gets it when it's back
  if (peer.role() === "laptop" && action !== "undo") machines.passLater(done.sha);
  send(res, 200, { ok: true, ...done, restarting: true });
  update.restart(port); // and once it's up again, the cloud copy and the laptop follow
}

// On the cloud copy (no git of its own): the PC does it. What the PC said goes back as it was,
// with this copy's own version (here), as the page shows what this link runs.
const PC_OFF = "Your PC is off or not answering, so updates wait until it's back on. Everything else here works as usual.";
async function updateViaPc(res, action, body, { recent = false } = {}) {
  const here = await commitNow();
  const status = action === "status";
  let r;
  try {
    r = await peer.ask(`/api/peer/update${status && recent ? "?startup=1" : ""}`, status ? { timeout: 150000 } : { method: "POST", body: { action, ...body }, timeout: 15 * 60000 });
  } catch {
    return status ? send(res, 200, { ok: false, canUpdate: false, pcOff: true, reason: PC_OFF, current: here, here, via: "cloud" }) : send(res, 503, { error: PC_OFF });
  }
  const said =
    r.status === 404
      ? "Your PC runs an older Quant Terminal that can't be updated from here yet. Open Updates on your PC's own link once and press Update now."
      : r.body?.error || `Your PC said ${r.status}.`;
  if (status) return send(res, 200, r.status === 200 ? { ...r.body, here, via: "cloud" } : { ok: false, canUpdate: false, reason: said, current: here, here, via: "cloud" });
  return send(res, r.status === 404 ? 409 : r.status, r.status === 200 ? { ...r.body, via: "cloud" } : { error: said });
}

// The version this copy runs (its git commit), looked up once.
let commitP = null;
const commitNow = () => (commitP ??= update.current());

// ---------- start ----------
function openBrowser(url) {
  const cmd =
    process.platform === "win32"
      ? ["cmd", ["/c", "start", '""', url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  try {
    const child = spawn(cmd[0], cmd[1], { detached: true, stdio: "ignore" });
    child.on("error", () => {});
    child.unref();
  } catch {
    /* no desktop: the URL is printed anyway */
  }
}

export function start(port = START_PORT, tries = 20) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      handle(req, res).catch((e) => {
        console.error(`${new Date().toISOString()} ${req.method} ${req.url}: ${e.stack || e.message}`);
        if (!res.headersSent) send(res, 500, { error: "Something went wrong on the PC. Try again." });
      });
    });
    // in use, or (Windows) in a range Windows keeps for itself (Hyper-V, WSL, Docker): the next one
    server.once("error", (e) => {
      if ((e.code === "EADDRINUSE" || e.code === "EACCES") && tries > 0 && port > 0)
        resolve(start(port + 1, tries - 1));
      else reject(e);
    });
    server.listen(port, HOST, () => {
      people.makeLocalKey(); // for this PC's own scripts (stop, launch, remote)
      resolve({ server, port: server.address().port }); // port 0: the one the system chose
    });
  });
}

// This folder's copy, if it's running already (it answers this PC's own key and names this folder).
// All the ports at once: on Windows a port nobody is on takes about 2 seconds to say so, so one
// after another kept a restart waiting some 40 seconds. Only a copy that knows this one's key (the
// same data folder) counts: Windows gives out ports in order, so another copy of this folder with
// its own data (the tests' "cloud copy") can be on the very next port.
async function alreadyRunning() {
  const key = store.read("local-key", {})?.key;
  if (!key) return null;
  const ours = async (p) => {
    try {
      const h = await (await fetch(`http://127.0.0.1:${p}/api/health`, { headers: { "x-qt-local": key }, signal: AbortSignal.timeout(5000) })).json();
      // (sameData: an older copy doesn't say, and counts as before)
      return h.app === "quant-terminal" && h.root && path.resolve(h.root).toLowerCase() === path.resolve(ROOT).toLowerCase() && h.sameData !== false;
    } catch {
      return false; // not here
    }
  };
  const ports = Array.from({ length: 21 }, (_, i) => START_PORT + i);
  const found = await Promise.all(ports.map(ours));
  return ports.find((_, i) => found[i]) ?? null;
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
const relaunched = isMain ? relaunchForProxy() : null;
if (relaunched) process.exit(await relaunched);
// One copy per folder: a second (start.bat double-clicked while it runs by itself) would send
// every alert twice. It opens the one running instead.
const runningPort = isMain ? await alreadyRunning() : null;
if (runningPort) {
  const url = `http://localhost:${runningPort}`;
  console.log(`\n  Quant Terminal is already running: ${url}\n  (Only one copy runs at a time, so alerts aren't sent twice.)\n`);
  if (process.argv.includes("--open") || process.env.QT_OPEN === "1") openBrowser(url);
  process.exit(0);
}
if (isMain) {
  for (const c of listCustom()) await loadCustom(c.file);
  const { port } = await start();
  // Which version this is, looked up now: asked later, after a branch switch or a pull, it would
  // name the files on disk rather than the code running (and the first health check would wait on git).
  commitNow();
  const url = `http://localhost:${port}`;
  // an error nothing caught: logged, and it starts itself again (lib/crash.js)
  crash.guard({ port, root: ROOT });
  // The cloud copy's alerts wait while the PC answers; the two keep each other up to date.
  alerts.setGate(peer.alertsToRun);
  // one of yours went out from here: the other copy hears of it, so it doesn't send it again when it
  // takes over (the PC going to sleep, or coming back)
  alerts.onFire((e) => e.user === "owner" && peer.pushSoon());
  // a sign-in changed here (someone added, a new password): the cloud copy takes it within seconds
  people.onChange(() => peer.pushSoon());
  // notes from this copy to your phone; from the laptop, they say so
  const tellOwner = (text, opts) => people.runAs(people.OWNER, () => alerts.tellOwner(peer.role() === "laptop" ? `Laptop: ${text}` : text, opts));
  // the same for whoever has other work waiting: up to 10 seconds, while it keeps being tried behind
  const tellSoon = (text, opts) => {
    const done = tellOwner(text, opts);
    done.catch((e) => console.error(`A note to your phone didn't get through: ${e.message}`));
    return Promise.race([done, new Promise((r) => setTimeout(r, 10000).unref())]);
  };
  const seeded = alerts.seedMyAlerts();
  if (seeded) console.log(`  Added your ${seeded} TradingView alerts (UT Bot on NQ and GC). They go to the Discord link in Settings > Alerts to my phone.`);
  alerts.start();
  peer.startPeerSync(() => alerts.reload());
  // the cloud copy counts what it sends out, to stay within Google's free allowance
  if (peer.isStandby()) datameter.start();
  // updates by themselves at the futures break, and the cloud copy follows (lib/autoupdate.js)
  updater = autoupdate.autoUpdater({
    restart: () => update.restart(port),
    runningBuild: commitNow,
    restartOnly: () => update.restart(port, "files"),
    notify: tellSoon,
    peerRole: peer.role,
    peerUrl: () => peer.peerConfig()?.peer,
    cloudBuild: peer.peerBuild,
    cloudWanted: () => machines.wanted().cloud,
    laptopFollow: () => keeper.followLaptop(),
    leaveToPc: async () => {
      if (peer.role() !== "laptop") return false;
      if ((await machines.pcAnswers(pcLink()))?.direct === 1) return true;
      const pc = machines.pcSaid();
      return !pc.auto || !pc.wanted;
    },
  });
  keeper = machines.machineKeeper({
    addon: ntaddon.report,
    role: peer.role,
    laptopUrl: () => peer.links().laptop || null,
    running: commitNow,
    token: () => peer.peerConfig()?.token || "",
    cloudBuild: peer.peerBuild,
    cloudFollow: updater.cloudFollow,
    cloudGoing: updater.cloudGoing,
    cloudLast: () => autoupdate.settings().cloud || null,
    tailscale: () => tailscale.state(),
    sees: tailscale.sees,
    pcLink,
    notify: tellSoon,
  });
  updater.start();
  keeper.start();
  keepShared();
  // A linked PC's or laptop's private link, put right by itself (lib/tailscale.js). Only the copy
  // with its data in its own folder: one with a data folder of its own (the tests') never touches
  // this computer's real Tailscale.
  if (!process.env.QT_DATA_DIR) tailscale.linkKeeper({ port, on: () => ["primary", "laptop"].includes(peer.role()) && remoteHosts().length > 0 && !remotePublic(), hosts: remoteHosts, setHosts: setRemoteHosts, every: Number(process.env.QT_LINK_MS) || undefined }).start();
  // on the laptop: your PC's key, asked for once, so it can bring this laptop its versions
  (function askPc() {
    if (peer.role() === "laptop") machines.pcKey(pcLink()).catch(() => {});
    setTimeout(askPc, 60000).unref();
  })();
  // live data stopping while futures are open, and big news coming up (lib/watch.js)
  let lastNotice = "";
  const notice = (text) => broadcast("notice", { text }, "owner");
  markethours.startHours({ slow: peer.isStandby });
  feedWatcher = watch.feedWatch({
    role: peer.role,
    feed: () => watch.feedNow({ status: feeds.ninjaTraderStatus, quote: feeds.ninjaTraderQuote }),
    pc: peer.pcFeed,
    other: peer.otherFeed,
    tell: async (text, kind) => {
      if (text !== lastNotice) notice((lastNotice = text)); // once on the page, however often it's tried
      if (kind !== "stopped") return tellSoon(text);
      await tellOwner(text, { within: 15000 }); // not in by then: the watch looks again, and tries again
      peer.otherFeed(true);
    },
  });
  watch.startWatches([
    feedWatcher,
    watch.candleWatch({ state: feeds.candleState, role: peer.role, mayTell: peer.alertsShouldRun, tell: (text) => (notice(text), tellSoon(text)) }),
    watch.newsWatch({ calendar: data.economicCalendar, mayTell: peer.alertsShouldRun, tell: (text) => tellSoon(text, { within: 90000 }) }),
  ]);
  // your trades of the day and their replays; not on the cloud copy
  trades = tradeKeeper({
    fills: (since, removed) => {
      if (peer.isStandby()) throw httpError(404, "Not on the cloud copy");
      return feeds.ninjaTraderFills(since, peer.copyName(), removed);
    },
    candles: async (symbol, tf, limit) => {
      const r = await data.getCandles(symbol, tf, limit, { live: true });
      if (r.provider !== "NinjaTrader") throw new Error("NinjaTrader isn't answering");
      return r.candles;
    },
    front: (root) => feeds.ninjaTraderContract(root)?.name || null,
    onChange: () => broadcast("trades", {}, "owner"),
  });
  (function again() {
    // a set up NinjaTrader only; every 3 seconds, or every 30 while futures are closed
    const go = peer.isStandby() || !feeds.hasNinjaTrader() ? Promise.resolve() : trades.tick().catch((e) => console.error(`Trades: ${e.message}`));
    go.then(() => setTimeout(again, Number(process.env.QT_TRADES_MS) || (isMarketOpen("CME:NQ1!") ? 3000 : 30000)).unref());
  })();
  // NinjaTrader's add-on follows updates by itself, while futures are closed (lib/ntaddon.js)
  ntaddon.keepUpToDate({
    bridge: feeds.localNinjaTrader,
    quiet: () => autoupdate.quietNow(),
    notify: tellSoon,
  });
  const crashNote = crash.takeNote();
  if (crashNote) tellSoon(crashNote).catch(() => {});
  if (peer.role()) console.log(`  Linked with your ${peer.isStandby() ? "PC" : "cloud copy"} at ${peer.peerConfig().peer}`);
  console.log(
    `\n  Quant Terminal ${VERSION} is running\n\n  Open:  ${url}\n  Stop:  Ctrl+C\n  Data:  ${store.DATA_DIR}\n`,
  );
  if (proxyNote()) console.log(`  ${proxyNote()}\n`);
  if (HOST !== "127.0.0.1" && HOST !== "localhost")
    console.log(
      `  Also on your network: ${lanAddresses()
        .filter((a) => a.includes(".") && a !== "127.0.0.1")
        .map((a) => `http://${a}:${port}`)
        .join("  ")}\n`,
    );
  if (process.argv.includes("--open") || process.env.QT_OPEN === "1")
    openBrowser(url);
  const bye = () => {
    console.log("\n  Stopped.");
    process.exit(0);
  };
  process.on("SIGINT", bye);
  process.on("SIGTERM", bye);
}
