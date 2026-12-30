// Indicators shared between two people who each run their own Quant Terminal (you and a friend).
//
// - An indicator you made stays private until you press Share on it. What goes is the file as it was
//   at that moment: change it later and the new version goes only when you share it again.
// - What your friend shares is kept as text, never run, until you press Add. An indicator is a program
//   on the computer you trade on, so nothing installs or updates by itself.
// - Only the indicator's file goes across: no colours or inputs you changed, layouts, watchlists,
//   drawings, alerts, trades or sign-ins. Nothing goes to GitHub.
//
// The two copies never talk to each other directly. The cloud copy (lib/peer.js) of the one who
// started it keeps a small box: each side puts in what it shares and takes out what the other does,
// so it works with either PC off. Your PC and laptop reach the box with their own key (x-qt-peer);
// your friend's copy with a key of its own that opens the box and nothing else. That key comes from
// a code you make and send them: it works once, for 7 days, so it's worth nothing afterwards.
//
// data/shared.json       this copy: who it's with, what's shared out, what came in, what was added
// data/shared/*.mjs      the ones you added (served and run as custom:from_<friend>_<name>)
// data/shared-box.json   the cloud copy's box
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as store from "./store.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
export const CUSTOM_DIR = process.env.QT_CUSTOM_DIR || path.join(root, "custom"); // another folder: the tests only
export const ADDED_DIR = path.join(store.DATA_DIR, "shared");

// The indicators that come with Quant Terminal. Everyone has them, so they need no sharing, and
// they're the only ones people you let in on your own link can see. (test/shared.test.js keeps this
// the same as what's in Git.)
export const SHIPPED = new Set(
  "adx-di chandelier-exit cm-macd dynamic-sr ema-ribbon-squeeze ict-killzones key-levels linreg-candles liquidity-zones msb-ob ripster-ema-clouds rolling-poc sats smas smc smt-divergence sott sr-breaks stc supertrend-kivanc ut-bot watermark"
    .split(" ")
    .map((n) => `${n}.js`),
);

const MOST = 60; // indicators from one side
const MOST_CODE = 200e3; // bytes of one
const MOST_IN_ALL = 3e6;
const CODE_DAYS = 7;
const ID_RE = /^[a-z0-9][a-z0-9-]{0,59}$/;
const ADDED_RE = /^from_[a-z0-9_]{1,90}\.js$/; // your own files never have a _ (server.js slug)
const TS_URL = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net$/;
const LOCAL_URL = /^http:\/\/127\.0\.0\.1:\d{2,5}$/; // tests only (QT_PEER_ALLOW_LOCAL=1)

const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
// a name as shown: one short line, no control characters
const line = (s, most) => String(s ?? "").replace(/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g, " ").replace(/\s+/g, " ").trim().slice(0, most);
export const personName = (s) => line(s, 24);
const okUrl = (u) => TS_URL.test(u) || (process.env.QT_PEER_ALLOW_LOCAL === "1" && LOCAL_URL.test(u));

// ---------- the files ----------
export const isAdded = (file) => ADDED_RE.test(file);
export const pathOf = (file) => (isAdded(file) ? path.join(ADDED_DIR, file.replace(/\.js$/, ".mjs")) : path.join(CUSTOM_DIR, path.basename(file)));
// Every indicator file here: [{ file, kind: "shipped" | "mine" | "from", from, path }]
export function files() {
  const at = (dir) => {
    try {
      return fs.readdirSync(dir);
    } catch {
      return [];
    }
  };
  const added = doc().added;
  return [
    ...at(CUSTOM_DIR).filter((f) => f.endsWith(".js") && !isAdded(f)).map((file) => ({ file, kind: SHIPPED.has(file) ? "shipped" : "mine" })),
    ...at(ADDED_DIR).filter((f) => isAdded(f.replace(/\.mjs$/, ".js"))).map((f) => f.replace(/\.mjs$/, ".js")).map((file) => ({ file, kind: "from", from: added[file]?.from || "your friend" })),
  ].map((x) => ({ ...x, path: pathOf(x.file) }));
}
export const kindOf = (file) => (isAdded(file) ? "from" : SHIPPED.has(file) ? "shipped" : "mine");
const idOf = (file) => file.replace(/\.js$/, "");

// ---------- what this copy knows ----------
function doc() {
  const d = obj(store.read("shared", {}));
  return { ...d, friend: d.friend || null, out: obj(d.out), in: obj(d.in), added: obj(d.added), told: obj(d.told) };
}
const save = (patch) => store.write("shared", { ...doc(), ...patch });
export const friend = () => doc().friend;

// ---------- a look at the code ----------
// An indicator works out numbers from the bars it's given: it needs nothing else. One that names the
// internet, files, the page or a way to build code from text isn't shared or added, and says where.
// It's a check for mistakes and the obvious, not a guarantee, and the app says so.
const NEVER = /\b(fetch|XMLHttpRequest|WebSocket|EventSource|importScripts|globalThis|localStorage|sessionStorage|indexedDB|sendBeacon|child_process|constructor|__proto__|eval|WebAssembly)\b/;
const NOT_IN_CODE = /(?<![.\w$])(import|require|process|window|self|document|navigator|location|Function|Worker|SharedWorker|Buffer|Image|Audio)\b(?!\s*:)/;
const OF_THE_PAGE = /\.\s*(document|location|defaultView|ownerDocument|contentWindow|cookie|postMessage)\b/; // top.document
export function reaches(code) {
  const lines = String(code).split("\n");
  for (let i = 0; i < lines.length; i++) {
    const word = NEVER.exec(lines[i])?.[1];
    if (word) return { word, line: i + 1 };
  }
  // these are ordinary words too ("Efficiency window"), so only outside text and comments. One that
  // the code declares itself (const window = ...) is its own.
  const bare = plainCode(code);
  if (bare == null) return { word: "a text or comment that never ends", line: lines.length };
  const own = new Set([...bare.matchAll(/\b(?:const|let|var|function)\s+([A-Za-z_$][\w$]*)/g)].map((m) => m[1]));
  const rows = bare.split("\n");
  for (let i = 0; i < rows.length; i++) {
    const page = OF_THE_PAGE.exec(rows[i])?.[1];
    if (page) return { word: page, line: i + 1 };
    for (const m of rows[i].matchAll(new RegExp(NOT_IN_CODE, "g"))) if (!own.has(m[1])) return { word: m[1], line: i + 1 };
  }
  return null;
}
// The code with its texts, comments and patterns blanked (line breaks kept); null when one never ends.
function plainCode(src) {
  const s = String(src);
  let out = "",
    i = 0;
  const depth = []; // inside ${ } of a template: how many { are open there
  const blank = (to) => {
    out += s.slice(i, to).replace(/[^\n]/g, " ");
    i = to;
  };
  const template = () => {
    // from just after ` or }, to the end of the text or the next ${
    let k = i;
    for (; k < s.length; k++) {
      if (s[k] === "\\") k++;
      else if (s[k] === "`") return blank(k + 1), true;
      else if (s[k] === "$" && s[k + 1] === "{") return blank(k + 2), depth.push(0), true;
    }
    return false;
  };
  while (i < s.length) {
    const c = s[i];
    if (c === "/" && s[i + 1] === "/") {
      const end = s.indexOf("\n", i);
      blank(end < 0 ? s.length : end);
    } else if (c === "/" && s[i + 1] === "*") {
      const end = s.indexOf("*/", i + 2);
      if (end < 0) return null;
      blank(end + 2);
    } else if (c === '"' || c === "'") {
      let k = i + 1;
      while (k < s.length && s[k] !== c && s[k] !== "\n") k += s[k] === "\\" ? 2 : 1;
      if (s[k] !== c) return null;
      blank(k + 1);
    } else if (c === "`") {
      blank(i + 1);
      if (!template()) return null;
    } else if (c === "}" && depth.length && depth.at(-1) === 0) {
      depth.pop();
      blank(i + 1);
      if (!template()) return null;
    } else if (c === "/" && /(^|[=(,:[!&|?{};+\-*%<>~^]|\b(return|typeof|case|in|of))\s*$/.test(out.slice(-40))) {
      // a pattern (/.../), not a division
      let k = i + 1,
        set = false;
      for (; k < s.length && s[k] !== "\n" && (set || s[k] !== "/"); k++) {
        if (s[k] === "\\") k++;
        else if (s[k] === "[") set = true;
        else if (s[k] === "]") set = false;
      }
      if (s[k] !== "/") return null;
      blank(k + 1);
    } else {
      if (depth.length && c === "{") depth[depth.length - 1]++;
      if (depth.length && c === "}") depth[depth.length - 1]--;
      out += c;
      i++;
    }
  }
  return depth.length ? null : out;
}
function look(code, who) {
  if (Buffer.byteLength(code) > MOST_CODE) throw bad(`It's over ${MOST_CODE / 1000} KB, too big for a shared indicator.`);
  const r = reaches(code);
  if (r) throw bad(`${who} uses "${r.word}" on line ${r.line}, which an indicator doesn't need: it could reach the internet, your files or the app. So it can't be shared this way.`);
}

// Tried first on its own, away from the running app: one that never finishes, or uses up the memory,
// is stopped after 15 seconds instead of freezing the charts and alerts here.
export function tryOut(code, ms = 15000) {
  fs.mkdirSync(ADDED_DIR, { recursive: true });
  const file = path.join(ADDED_DIR, `check-${crypto.randomBytes(6).toString("hex")}.mjs`);
  fs.writeFileSync(file, code);
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL("./shared-check.js", import.meta.url), { workerData: { url: pathToFileURL(file).href }, env: {}, execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 256 } });
    const done = (fn, v) => {
      clearTimeout(timer);
      w.terminate();
      fn(v);
    };
    const timer = setTimeout(() => done(reject, bad(`It didn't finish in ${Math.round(ms / 1000)} seconds, so it isn't added: it would freeze your charts.`)), ms);
    w.once("message", (m) => (m.error ? done(reject, bad(m.error)) : done(resolve, m)));
    w.once("error", (e) => done(reject, bad(`It doesn't run: ${e.message}`)));
    w.once("exit", () => done(reject, bad("It stopped before it finished.")));
  }).finally(() => fs.rmSync(file, { force: true }));
}

// ---------- share, add, delete ----------
// The first lines of comment in the file: what it says it is.
function aboutOf(code) {
  const m = /^(?:\s*\/\/[^\n]*\n)+/.exec(`${code}\n`);
  return m ? line(m[0].replace(/^\s*\/\/+/gm, " "), 220) : "";
}
export function share(file, name) {
  if (!friend()) throw bad("Connect with your friend first.");
  if (kindOf(file) !== "mine") throw bad(isAdded(file) ? "Only the person who made it can share it." : "This one comes with Quant Terminal, so they have it already.");
  const id = idOf(file);
  if (!ID_RE.test(id) || id.startsWith("signal-")) throw bad("This one can't be shared: it's made from a file you imported.");
  let code;
  try {
    code = fs.readFileSync(pathOf(file), "utf8");
  } catch {
    throw bad("It isn't there any more.", 404);
  }
  look(code, `"${name}"`);
  const out = doc().out;
  if (!out[id] && Object.keys(out).length >= MOST) throw bad(`You already share ${MOST}, the most there can be.`);
  if (Object.values({ ...out, [id]: { code } }).reduce((n, x) => n + Buffer.byteLength(x.code), 0) > MOST_IN_ALL) throw bad("That's too much code to share at once. Stop sharing one you don't need there.");
  save({ out: { ...out, [id]: { name: line(name, 80) || id, about: aboutOf(code), code, hash: sha(code), at: Date.now() } } });
}
export function unshare(file) {
  const out = { ...doc().out };
  if (!out[idOf(file)]) return false;
  delete out[idOf(file)];
  save({ out });
  return true;
}
export const received = (id) => doc().in[id] || null;

const under = (s, most) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, most);
const addedName = (from, id) => `from_${under(from, 20) || "friend"}_${id.replace(/-/g, "_")}.js`;
// Add one your friend shares, or take its new version: the very text you were shown (hash).
export async function add(id, hash) {
  const d = doc();
  const it = d.in[id];
  if (!it) throw bad("It isn't shared any more.", 404);
  if (it.hash !== hash) throw bad("It changed just now. Look at it again, then add it.", 409);
  look(it.code, `"${it.name}"`);
  await tryOut(it.code);
  const from = d.friend?.name || "your friend";
  const file = Object.keys(d.added).find((f) => d.added[f].id === id && d.added[f].from === from) || addedName(from, id);
  install(file, it.code, { id, hash, from, name: it.name });
  return file;
}
function install(file, code, about) {
  fs.mkdirSync(ADDED_DIR, { recursive: true });
  store.writeFile(pathOf(file), code);
  save({ added: { ...doc().added, [file]: { ...about, at: Date.now() } } });
}
export function forget(file) {
  const added = { ...doc().added };
  delete added[file];
  save({ added });
}

// What the Indicator editor shows. Never the friend's key.
export function view() {
  const d = doc();
  const now = Object.fromEntries(Object.entries(d.added).map(([file, a]) => [a.id, { file, ...a }]).filter(([, a]) => a.from === d.friend?.name));
  const out = {};
  for (const [id, it] of Object.entries(d.out)) {
    let disk = null;
    try {
      disk = sha(fs.readFileSync(pathOf(`${id}.js`), "utf8"));
    } catch {
      /* deleted by hand */
    }
    out[`${id}.js`] = { at: it.at, changed: disk !== it.hash, waiting: it.sent !== it.hash };
  }
  return {
    friend: d.friend ? { name: d.friend.name, side: d.friend.side, joined: d.friend.side === "friend" || !!d.friend.joined, seen: d.friend.seen || null, until: d.friend.until || null } : null,
    ended: d.friend ? null : d.ended || null,
    out,
    in: Object.entries(d.in)
      .map(([id, it]) => ({ id, name: it.name, about: it.about, at: it.at, hash: it.hash, lines: it.code.split("\n").length, state: !now[id] ? "new" : now[id].hash === it.hash ? "added" : "changed", file: now[id]?.file || null, wouldBe: idOf(now[id]?.file || addedName(d.friend?.name, id)) }))
      .sort((a, b) => b.at - a.at),
    checkedAt: d.checkedAt || null,
    trouble: d.trouble || null,
  };
}

// ---------- the box (the cloud copy) ----------
const box = () => store.read("shared-box", null);
const keep = (b) => store.write("shared-box", b);
export function openBox({ name, host, code }) {
  if (!/^[0-9a-f]{64}$/.test(String(code)) || !personName(name)) throw bad("That isn't a new connection.");
  const b = { id: crypto.randomBytes(8).toString("hex"), name: personName(name), host: personName(host) || "your friend", code: { hash: code, until: Date.now() + CODE_DAYS * 86400e3 }, key: null, seen: null, lists: {}, added: {} };
  keep(b);
  return { id: b.id, name: b.name, until: b.code.until };
}
export const closeBox = () => fs.rmSync(path.join(store.DATA_DIR, "shared-box.json"), { force: true });
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
// Your friend's copy, the first time: the code from you becomes a key only their copy has.
export function join(secret) {
  const b = box();
  if (!b?.code || !same(b.code.hash, sha(String(secret || "")))) throw bad("This code has been used already, or a newer one was made. Ask for a new one.", 403);
  if (b.code.until < Date.now()) throw bad(`This code is over ${CODE_DAYS} days old. Ask for a new one.`, 403);
  const key = crypto.randomBytes(32).toString("base64url");
  keep({ ...b, code: null, key: sha(key), seen: Date.now() });
  return { key, name: b.host };
}
export const opens = (key) => {
  const b = box();
  return !!b?.key && typeof key === "string" && same(b.key, sha(key));
};
function itemOf(p) {
  const code = obj(p).code;
  if (typeof code !== "string" || !code || Buffer.byteLength(code) > MOST_CODE) return null;
  return { name: line(p.name, 80) || "Indicator", about: line(p.about, 220), code, hash: sha(code), at: Date.now() };
}
// One side says what it shares ({ id: hash }) and what it has of the other's; the answer is what the
// box still needs from it (want), and the other side's list, with the code of what it doesn't have.
export function exchange(side, ask) {
  const b = box();
  if (!b) return { friend: null };
  const who = side === "friend" ? { name: b.host } : { id: b.id, name: b.name, joined: !!b.key, seen: b.seen, until: b.code?.until || null };
  // another connection than the one this computer knows: what it shared with someone else stays out
  if (side !== "friend" && ask.box !== b.id) return { friend: who, reset: true };
  const had = obj(b.lists[side]);
  const list = {},
    want = [];
  for (const [id, hash] of Object.entries(obj(ask.list)).slice(0, MOST)) {
    if (!ID_RE.test(id)) continue;
    const put = itemOf(obj(ask.put)[id]);
    if (put && put.hash === hash) list[id] = put;
    else if (had[id]?.hash === hash) list[id] = had[id];
    else {
      want.push(id);
      if (had[id]) list[id] = had[id]; // the version before, until the new one is here
    }
  }
  const lists = { ...b.lists, [side]: list };
  if (Object.values(lists).flatMap((l) => Object.values(l)).reduce((n, x) => n + x.code.length, 0) > 3 * MOST_IN_ALL) throw bad("The box is full.", 413);
  const added = side === "friend" ? b.added : { ...b.added, [side]: addedList(ask.added) };
  const seen = side === "friend" && Date.now() - (b.seen || 0) > 10 * 60000 ? Date.now() : b.seen;
  const next = { ...b, lists, added, seen };
  if (JSON.stringify(next) !== JSON.stringify(b)) keep(next);
  // the other side: your friend's, or yours from the PC and the laptop (the later one of the same name)
  const theirs = {};
  for (const l of side === "friend" ? [lists.laptop, lists.pc] : [lists.friend]) for (const [id, it] of Object.entries(obj(l))) if (!theirs[id] || it.at >= theirs[id].at) theirs[id] = it;
  const have = obj(ask.have);
  const items = Object.fromEntries(Object.entries(theirs).map(([id, { code, ...it }]) => [id, have[id] === it.hash ? it : { ...it, code }]));
  return { friend: who, want, items };
}
const addedList = (l) =>
  (Array.isArray(l) ? l : [])
    .slice(0, 3 * MOST)
    .map((a) => ({ file: String(obj(a).file), id: String(obj(a).id), hash: String(obj(a).hash), from: personName(obj(a).from), name: line(obj(a).name, 80) }))
    .filter((a) => isAdded(a.file) && ID_RE.test(a.id));
// The ones you added on your PC or laptop also show on your charts when only the cloud copy is on.
// It has their code already. Returns the files that changed here: { added: [], gone: [] }.
export function mirror() {
  const b = box();
  if (!b) return { added: [], gone: [] };
  const wanted = Object.fromEntries(Object.values(b.added).flat().map((a) => [a.file, a]));
  const done = { added: [], gone: [] };
  for (const [file, a] of Object.entries(wanted)) {
    const it = obj(b.lists.friend)[a.id];
    if (doc().added[file]?.hash === a.hash || it?.hash !== a.hash || reaches(it.code)) continue;
    install(file, it.code, { id: a.id, hash: a.hash, from: a.from, name: a.name });
    done.added.push(file);
  }
  for (const file of Object.keys(doc().added))
    if (!wanted[file]) {
      fs.rmSync(pathOf(file), { force: true });
      forget(file);
      done.gone.push(file);
    }
  return done;
}

// ---------- connecting ----------
export const newSecret = () => crypto.randomBytes(24).toString("base64url");
export const secretHash = sha;
export const codeOf = (url, secret) => `QTFRIEND-${Buffer.from(JSON.stringify({ u: url, s: secret })).toString("base64url")}`;
export function readCode(text) {
  const m = /QTFRIEND-([A-Za-z0-9_-]+)/.exec(String(text || "").replace(/\s+/g, ""));
  try {
    const { u, s } = JSON.parse(Buffer.from(m[1], "base64url").toString("utf8"));
    const url = String(u).replace(/\/+$/, "").toLowerCase();
    if (okUrl(url) && typeof s === "string" && s.length >= 32) return { url, secret: s };
  } catch {
    /* not one */
  }
  throw bad("That isn't a friend code. It starts with QTFRIEND- and is one long line: copy all of it.");
}
// A new connection starts empty: nothing shared with someone before goes to someone else.
const startWith = (f) => save({ friend: f, out: {}, in: {}, told: {}, ended: null, trouble: null, checkedAt: null });
export const hosting = (f) => startWith({ side: "host", ...f });
export const joined = (f) => startWith({ side: "friend", since: Date.now(), ...f });
// What you added stays; what was shared and what came in goes.
export const disconnect = (ended = null) => save({ friend: null, out: {}, in: {}, told: {}, ended, trouble: null });

// Your friend's copy asking the box over the internet.
export async function askFriend(url, pathname, { key, body = {}, timeout = 15000, fetch = globalThis.fetch } = {}) {
  let res;
  try {
    res = await fetch(`${url}${pathname}`, { method: "POST", headers: { "x-qt": "1", "Content-Type": "application/json", ...(key ? { "x-qt-friend": key } : {}) }, body: JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(timeout) });
  } catch {
    throw bad("Your friend's side isn't answering right now. It's tried again by itself.", 502);
  }
  return { status: res.status, body: obj(await res.json().catch(() => null)) };
}

// ---------- keeping up ----------
let running = null;
// Say what's shared here and take what's shared there. `ask` sends one request to the box and gives
// { status, body }; `copy` is this copy's name (pc, laptop) for the one who has the box. Returns what's
// new since last time: [{ name, state: "new" | "changed" }].
export const check = (how) => (running ||= round(how).finally(() => (running = null)));
async function round({ ask, copy = "friend" }) {
  const send = async (extra = {}) => {
    const d = doc();
    const hashes = (l) => Object.fromEntries(Object.entries(l).map(([id, it]) => [id, it.hash]));
    const added = Object.entries(d.added).map(([file, a]) => ({ file, id: a.id, hash: a.hash, from: a.from, name: a.name }));
    const r = await ask({ ...(d.friend?.side === "friend" ? {} : { device: copy, box: d.friend?.id, added }), list: hashes(d.out), have: hashes(d.in), ...extra });
    if (r.status !== 200) throw Object.assign(bad(r.body.error || "The other side isn't answering right now. It's tried again by itself.", 502), { gone: r.status === 403 && r.body.gone === true });
    return r.body;
  };
  try {
    let r = await send();
    if (r.friend && r.reset) {
      startWith({ side: "host", ...r.friend });
      r = await send();
    }
    if (!r.friend) {
      if (friend()) disconnect({ name: friend().name, at: Date.now() });
      return [];
    }
    let news = take(r);
    if (r.want?.length) {
      const out = doc().out;
      r = await send({ put: Object.fromEntries(r.want.filter((id) => out[id]).map((id) => [id, { name: out[id].name, about: out[id].about, code: out[id].code }])) });
      news = [...news, ...take(r)];
    }
    return news;
  } catch (e) {
    if (e.gone) disconnect({ name: friend()?.name, at: Date.now() });
    else if (friend()) save({ trouble: { text: e.message, at: Date.now() } });
    if (e.gone) return [];
    throw e;
  }
}
function take(r) {
  const d = doc();
  const next = {},
    told = {},
    news = [];
  for (const [id, it] of Object.entries(obj(r.items)).slice(0, 2 * MOST)) {
    if (!ID_RE.test(id)) continue;
    const got = typeof it.code === "string" ? itemOf(it) : d.in[id];
    if (!got || got.hash !== it.hash) continue; // not what it says it is
    next[id] = { ...got, name: line(it.name, 80) || id, about: line(it.about, 220), at: Number(it.at) || Date.now() };
    const mine = Object.values(d.added).find((a) => a.id === id && a.from === d.friend?.name);
    if (d.told[id] !== it.hash && mine?.hash !== it.hash) news.push({ name: next[id].name, state: mine ? "changed" : d.told[id] ? "again" : "new" });
    told[id] = it.hash;
  }
  const want = new Set(r.want || []);
  const out = Object.fromEntries(Object.entries(d.out).map(([id, it]) => [id, want.has(id) ? it : { ...it, sent: it.hash }]));
  const { id, joined, seen, until } = r.friend;
  save({ in: next, told, out, friend: d.friend.side === "friend" ? d.friend : { ...d.friend, id, joined: !!joined, seen: seen || null, until: until || null }, checkedAt: Date.now(), trouble: null });
  return news;
}
