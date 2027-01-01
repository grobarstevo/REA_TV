// The always-on cloud copy and this PC keep each other up to date over Tailscale.
//
// - The PC is the "primary"; the cloud copy (Google Cloud, delayed data) is the "standby".
// - Each sends its workspace (views, watchlists, drawings, settings, alerts, the phone link) to the
//   other a few seconds after a change, and asks the other for a newer one every minute and on
//   start. Whichever was changed last wins, so changes made on the phone while the PC was off reach
//   the PC when it's back.
// - The standby's alerts only run while the PC can't be reached, so every alert reaches the phone
//   once: from the PC while it's on, from the cloud copy while it's off. When one goes out, the
//   other copy hears of it at once (or, if it was off, before it checks any alert itself).
// - Requests between the two carry a shared secret (x-qt-peer), on top of Tailscale.
// - The laptop can be a third copy, a private link for when the PC is off ("laptop"): it keeps up
//   with the cloud copy the same way (the cloud copy passes its changes on to the PC), shows its own
//   NinjaTrader, and never runs alerts (the PC or the cloud copy does). The cloud copy learns where
//   it is from its requests (x-qt-self) and tells the PC; your devices go to the PC's link first,
//   then the laptop's, then the public one (offline.js, app.js preferPrivate).
//
// data/peer.json (scripts/cloud.js writes the first two, scripts/laptop.js the third):
//   PC:     { "role": "primary", "peer": "https://qt-cloud.tail1234.ts.net", "token": "<secret>" }
//   cloud:  { "role": "standby", "peer": "https://trading-pc.tail1234.ts.net", "token": "<secret>" }
//   laptop: { "role": "laptop", "peer": "https://qt-cloud.tail1234.ts.net", "token": "<secret>" }
import zlib from "node:zlib";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DATA_DIR, mayHaveChanged } from "./store.js";
import * as store from "./store.js";
import * as people from "./people.js";
import * as deleted from "./deleted.js";
import { remotePublic, remoteHosts } from "./remote.js";
import { withLatestRuns } from "./alert-merge.js";

export const PEER_FILE = path.join(DATA_DIR, "peer.json");
const TS_URL = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net$/;
const LOCAL_URL = /^http:\/\/127\.0\.0\.1:\d{2,5}$/; // tests only (QT_PEER_ALLOW_LOCAL=1)
// Each request between the PC and the cloud copy is data out of Google's server (its answer, when
// the PC asks; the request itself, when the cloud copy asks), so they're kept few: is the PC on, once
// a minute; anything new in the workspace, every 5 minutes (a change is sent at once anyway, so this
// only catches up after one side was off), with an empty answer when nothing changed.
const ALIVE_MS = Number(process.env.QT_PEER_TTL_MS) || 60000;
const PULL_MS = Number(process.env.QT_PEER_PULL_MS) || 5 * 60000;

let memo = { mtime: -1, value: null };
export function peerConfig() {
  let st;
  try {
    st = fs.statSync(PEER_FILE);
  } catch {
    return null;
  }
  if (mayHaveChanged(st, memo)) {
    let value = null;
    try {
      const j = JSON.parse(fs.readFileSync(PEER_FILE, "utf8")) || {};
      const url = String(j.peer || "").replace(/\/+$/, "").toLowerCase();
      const okUrl = TS_URL.test(url) || (process.env.QT_PEER_ALLOW_LOCAL === "1" && LOCAL_URL.test(url));
      if (["primary", "standby", "laptop"].includes(j.role) && okUrl && typeof j.token === "string" && j.token.length >= 32)
        // cloudPublic (the PC's file): the public link is on the cloud copy (scripts/cloud.js public)
        value = { role: j.role, peer: url, token: j.token, cloudPublic: j.role === "primary" && j.cloudPublic === true };
      else console.error("data/peer.json needs a role (primary, standby or laptop), a Tailscale https address and a token, so the cloud link is off");
    } catch (e) {
      console.error(`data/peer.json isn't valid JSON, so the cloud link is off: ${e.message}`);
    }
    memo = { mtime: st.mtimeMs, size: st.size, value };
  }
  return memo.value;
}
export const role = () => peerConfig()?.role || null;
export const isStandby = () => role() === "standby";
// Which Quant Terminal this is: "cloud" (the public link), "laptop", or "pc" (also a copy with no link).
export const copyName = () => (isStandby() ? "cloud" : role() === "laptop" ? "laptop" : "pc");
export const newToken = () => crypto.randomBytes(24).toString("hex");

// Requests from the other side carry the shared secret.
export function checkToken(req) {
  const c = peerConfig();
  const got = Buffer.from(String(req.headers["x-qt-peer"] || ""));
  const want = Buffer.from(c?.token || "");
  return Boolean(c) && got.length === want.length && crypto.timingSafeEqual(got, want);
}

// Where your other Quant Terminals are (addresses only, nothing secret): { pc, laptop }. The cloud
// copy knows the PC's (its peer) and learns the laptop's from the laptop's own requests; it passes
// both on in its workspace, and the PC and the laptop keep them (adopt).
const linkUrl = (u) => {
  const url = String(u || "").replace(/\/+$/, "").toLowerCase();
  return TS_URL.test(url) || (process.env.QT_PEER_ALLOW_LOCAL === "1" && LOCAL_URL.test(url)) ? url : null;
};
export const links = () => store.read("peer-links", {}) || {};
function keepLink(name, url) {
  const u = linkUrl(url);
  if (u && links()[name] !== u) store.write("peer-links", { ...links(), [name]: u });
}
let laptopSeen = 0;
// This laptop's own private address: its Tailscale name (scripts/laptop.js link sets it up).
export function selfUrl() {
  if (process.env.QT_PEER_ALLOW_LOCAL === "1" && process.env.QT_PEER_SELF) return linkUrl(process.env.QT_PEER_SELF);
  const h = remoteHosts()[0];
  return h ? linkUrl(`https://${h}`) : null;
}
// Which copy a request between them is from, and what the laptop's say about it
const selfHeaders = () =>
  role() === "laptop" ? { "x-qt-copy": "laptop", ...(selfUrl() ? { "x-qt-self": selfUrl() } : {}) } : role() === "primary" ? { "x-qt-copy": "pc" } : {};
// On the cloud copy: a request from the laptop (its secret already checked) says where it is, and
// one from the PC that the PC is on: its alerts are the PC's again from now, not a minute later.
export function noteCaller(req) {
  if (!isStandby()) return false;
  if (req.headers["x-qt-copy"] === "pc") alive = { ...alive, at: Date.now(), ok: true };
  if (req.headers["x-qt-copy"] !== "laptop") return false;
  laptopSeen = Date.now();
  keepLink("laptop", req.headers["x-qt-self"]);
  return true;
}

// What your devices need to switch by themselves (nothing secret): on the PC, where the laptop and
// the always-on copy are; on the laptop, where the PC and the always-on copy are; on the cloud copy,
// where the PC and the laptop are, and whether the PC answers. `now`: whether each answers this very
// moment (a page about to open one without trying it first asks that), with what was asked sent back,
// so an answer kept from earlier (public/sw.js) doesn't pass for a new one. `tailscale`: whether the
// device asking came in over Tailscale itself, which is what the private links need (null: can't tell).
export async function publicInfo({ now = null, tailscale = null } = {}) {
  const l = links();
  if (role() === "primary") return { standby: peerConfig().peer, ...(l.laptop ? { laptop: l.laptop } : {}) };
  if (role() === "laptop") return { standby: peerConfig().peer, ...(l.pc ? { primary: l.pc } : {}) };
  if (role() === "standby") {
    if (now) alive = { ...alive, at: 0 }; // really asked: that the PC called here a moment ago doesn't say its link opens
    const [primaryUp, laptopUp] = await Promise.all([peerAlive(), now && l.laptop ? answersFresh(l.laptop) : null]);
    return {
      primary: peerConfig().peer,
      primaryUp,
      ...(l.laptop ? { laptop: l.laptop, laptopSeen: laptopSeen ? new Date(laptopSeen).toISOString() : null } : {}),
      ...(laptopUp == null ? {} : { laptopUp }),
      ...(tailscale == null ? {} : { tailscale }),
      ...(now ? { now } : {}),
    };
  }
  return {};
}

export function workspace() {
  const state = store.read("state", {});
  return {
    app: "quant-terminal",
    version: 1,
    savedAt: Number(state.savedAt) || 0,
    computer: os.hostname(),
    state,
    alerts: store.read("alerts", []),
    notify: store.read("notify", {}),
    // from the cloud copy: where the PC and the laptop are, so each knows where the other is
    ...(role() === "standby" ? { links: { pc: peerConfig().peer, laptop: links().laptop || null } } : {}),
    // who can sign in (scrypt hashes only), so the same names and passwords work on both copies
    people: people.forPeer(),
  };
}

// Take the other side's workspace if it's newer than ours, and merge its sign-ins and which alerts
// went out there. Returns true when any of that changed anything here.
export function adopt(doc) {
  if (!doc || doc.app !== "quant-terminal" || !doc.state || typeof doc.state !== "object") return false;
  if (role() === "laptop" && !joined()) return join(doc);
  if (doc.links && role() === "laptop") keepLink("pc", doc.links.pc);
  if (doc.links && role() === "primary") keepLink("laptop", doc.links.laptop);
  // merged record by record, whatever the workspace's time stamp
  const peopleChanged = doc.people ? people.adoptFromPeer(doc.people) : false;
  const mine = Number(store.read("state", {}).savedAt) || 0;
  const alertsHere = store.read("alerts", []);
  if (!(Number(doc.savedAt) > mine)) {
    // no newer, but an alert may have gone out there since (that doesn't count as a change to the
    // workspace, so open pages don't reload for it)
    const merged = withLatestRuns(alertsHere, doc.alerts);
    if (JSON.stringify(merged) === JSON.stringify(alertsHere)) return peopleChanged;
    store.write("alerts", merged);
    return true;
  }
  deleted.note(store.read("state", {}), doc.state, people.OWNER);
  store.write("state", { ...doc.state, savedAt: Number(doc.savedAt) });
  if (Array.isArray(doc.alerts)) store.write("alerts", withLatestRuns(doc.alerts, alertsHere));
  if (doc.notify && typeof doc.notify === "object") store.write("notify", doc.notify);
  return true;
}

// The laptop, linked: its first workspace from the cloud copy is taken as it is, sign-ins included,
// whatever this laptop had before (newer or not), so a laptop that was used on its own never
// overwrites the PC's views, alerts or passwords. Until then it sends nothing.
const joined = () => !!peerConfig() && links().joined === peerConfig().peer;
function join(doc) {
  deleted.note(store.read("state", {}), doc.state, people.OWNER);
  store.write("state", { ...doc.state, savedAt: Number(doc.savedAt) || 0 });
  store.write("alerts", Array.isArray(doc.alerts) ? doc.alerts : []);
  store.write("notify", doc.notify && typeof doc.notify === "object" ? doc.notify : {});
  if (doc.people) people.replaceFromPeer(doc.people);
  if (doc.links) keepLink("pc", doc.links.pc);
  store.write("peer-links", { ...links(), joined: peerConfig().peer });
  return true;
}

// gzip: send the body compressed (the workspace: from the cloud copy, that's Google data)
async function peerFetch(pathname, { method = "GET", body, timeout = 5000, gzip = false } = {}) {
  const c = peerConfig();
  if (!c) throw new Error("No cloud link set up");
  const res = await fetch(`${c.peer}${pathname}`, {
    method,
    headers: { "x-qt": "1", "x-qt-peer": c.token, ...selfHeaders(), ...(body ? { "Content-Type": "application/json" } : {}), ...(body && gzip ? { "Content-Encoding": "gzip" } : {}) },
    body: body ? (gzip ? zlib.gzipSync(JSON.stringify(body)) : JSON.stringify(body)) : undefined,
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) throw new Error(`The other copy answered ${res.status}`);
  return res.json();
}

// A request to the other copy that passes on what it said, error or not: { status, body }. Throws
// only when it doesn't answer. (The cloud copy's Updates page asks the PC this way.)
export async function ask(pathname, { method = "GET", body, timeout = 10000 } = {}) {
  const c = peerConfig();
  if (!c) throw new Error("No cloud link set up");
  const res = await fetch(`${c.peer}${pathname}`, {
    method,
    headers: { "x-qt": "1", "x-qt-peer": c.token, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeout),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

// Is the other side answering? Asked by the standby's alert loop, so the answer is kept a while.
let alive = { at: 0, ok: false, feed: null };
export async function peerAlive() {
  if (!peerConfig()) return false;
  if (Date.now() - alive.at < ALIVE_MS) return alive.ok;
  let ok = false,
    feed = alive.feed;
  try {
    const j = await peerFetch("/api/peer/ping", { timeout: 4000 });
    ok = j.ok === true;
    feed = j.feed || null;
  } catch {
    ok = false;
  }
  alive = { at: Date.now(), ok, feed };
  return ok;
}
// The live data watch (lib/watch.js). On the cloud copy: whether the PC answers, and what its last
// answer said about its live prices ({ live, told }).
export async function pcFeed() {
  const up = await peerAlive();
  return { up, feed: alive.feed };
}
// On the PC: whether the cloud copy has already told you that live data stopped, asked just before
// the PC would. And telling the cloud copy at once that the PC has, so it doesn't say it again if
// the PC goes off a moment later. Null when it isn't answering.
export async function otherFeed(told = undefined) {
  if (role() !== "primary") return null;
  try {
    return (await peerFetch("/api/peer/feed", told === undefined ? { timeout: 4000 } : { method: "POST", body: { told }, timeout: 4000 })).feed || null;
  } catch {
    return null;
  }
}
// The cloud copy hearing that from the PC.
export function noteFeed(told) {
  alive = { at: Date.now(), ok: true, feed: { live: told ? false : (alive.feed?.live ?? null), told: !!told } };
}

// Whether another of your copies answers (its /api/peer/ping), checked in the background at most
// once a minute, so a chart never waits on a computer that's off: url -> { at, ok, checking }
const seen = new Map();
function answersNow(url) {
  const c = peerConfig();
  const s = seen.get(url) || { at: 0, ok: false, checking: null };
  if (Date.now() - s.at >= ALIVE_MS && !s.checking) {
    s.checking = fetch(`${url}/api/peer/ping`, { headers: { "x-qt": "1", "x-qt-peer": c.token, ...selfHeaders() }, signal: AbortSignal.timeout(4000) })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.ok === true)
      .catch(() => false)
      .then((ok) => seen.set(url, { at: Date.now(), ok, checking: null }));
    seen.set(url, s);
  }
  return s.ok;
}

// The same this very moment (3 seconds old at most), waiting for the answer.
async function answersFresh(url) {
  const s = seen.get(url);
  if (s && !s.checking && Date.now() - s.at > 3000) s.at = 0;
  answersNow(url);
  await seen.get(url).checking;
  return seen.get(url).ok;
}

// Your other computers' NinjaTrader, read through their own Quant Terminal (/api/peer/nt, with the
// key your copies share), while they answer: on the PC, the laptop's; on the laptop, the PC's; on
// the cloud copy, the PC's, then the laptop's. lib/feeds.js uses whichever has live prices, after
// this computer's own, so the PC and the laptop are each live from either one's NinjaTrader.
let checking = null;
export function peerNinjaTraders() {
  const c = peerConfig();
  if (!c) return [];
  const l = links();
  const out = [];
  if (c.role === "standby") {
    if (Date.now() - alive.at >= ALIVE_MS) checking ??= peerAlive().finally(() => (checking = null));
    if (alive.ok) out.push({ name: "your PC", url: c.peer, pc: true });
  }
  if (c.role === "laptop" && l.pc && answersNow(l.pc)) out.push({ name: "your PC", url: l.pc, pc: true });
  if ((c.role === "standby" || c.role === "primary") && l.laptop && answersNow(l.laptop)) out.push({ name: "your laptop", url: l.laptop });
  return out.map((x) => ({ ...x, url: `${x.url}/api/peer/nt`, token: c.token }));
}
// The other computer whose NinjaTrader this one reads ("laptop" on the PC, "PC" on the laptop), for
// the bridge button's words; null when there's none.
export function partnerName() {
  const r = role();
  if (r === "primary" && links().laptop) return "laptop";
  if (r === "laptop" && links().pc) return "PC";
  return null;
}
// The same, waiting (4 seconds at most) for any check under way: the bridge button's first answer
// is right.
export async function peerNinjaTradersChecked() {
  peerNinjaTraders();
  await Promise.all([checking, ...[...seen.values()].map((s) => s.checking)].filter(Boolean));
  return peerNinjaTraders();
}

// The version the other copy runs (its commit), so the PC can bring the cloud copy its updates:
// null when it doesn't say (an older copy), undefined when it isn't answering.
export async function peerBuild() {
  if (!peerConfig()) return undefined;
  try {
    return (await peerFetch("/api/peer/ping", { timeout: 5000 })).build ?? null;
  } catch {
    return undefined;
  }
}

// The standby's alerts wait while the PC is up; the PC's always run; the laptop's never do (the PC
// or the cloud copy sends them, so each comes once). Asked every few seconds, so a gap means the PC
// has just started or was asleep: the cloud copy sent the alerts meanwhile, and which ones went out
// comes first (10 seconds at most), so an "Only once" one doesn't go out again from here.
const GAP_MS = 45000;
let askedAt = 0;
export async function alertsShouldRun() {
  if (role() === "laptop") return false;
  if (isStandby()) return !(await peerAlive());
  if (onTaken && peerConfig() && Date.now() - askedAt > GAP_MS) await pullIfNewer(onTaken);
  askedAt = Date.now();
  return true;
}

// Whose alerts run on this copy: yours as above; those of the people you let in on whichever copy has
// the public link, where they use Quant Terminal (on the PC unless `cloud.js public` moved it), so
// each of theirs is sent once whether the PC is on or not.
export async function alertsToRun() {
  const c = peerConfig();
  const guests = !c ? true : c.role === "laptop" ? false : c.role === "standby" ? remotePublic() : !c.cloudPublic;
  return { owner: await alertsShouldRun(), guests };
}

let pushTimer = null;
export function pushSoon(ms = 3000) {
  if (!peerConfig() || (role() === "laptop" && !joined())) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    peerFetch("/api/peer/workspace", { method: "PUT", body: workspace(), timeout: 10000, gzip: true })
      .then((r) => {
        // it has exactly this now: no need to fetch the whole of it back at the next check
        if (typeof r?.tag === "string") pulledTag = r.tag;
      })
      .catch(() => {
        /* the other side is off; it asks for this when it's back */
      });
  }, ms);
  pushTimer.unref?.();
}

// The workspace as it's sent to the other copy, and its ETag. `had`: what the other copy has just
// sent; the tag is only given back when nothing here differs from it.
// (Alerts joined from two copies can have the same things in another order: that's no difference. In
// the rest the order counts, as in the list of your views.)
const sorted = (v) => JSON.stringify(v, (k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
export function workspaceDoc(had = null) {
  const doc = workspace();
  const text = JSON.stringify(doc);
  const tag = `"${crypto.createHash("sha256").update(text).digest("base64url").slice(0, 27)}"`;
  const same = !had || (["savedAt", "state", "notify", "people"].every((k) => JSON.stringify(doc[k]) === JSON.stringify(had[k])) && sorted(doc.alerts) === sorted(had.alerts));
  return { text, tag: same ? tag : null };
}

let pulledTag = null; // the other side's workspace as last taken (its ETag)
let pulledAt = 0;
let pulling = null; // one at a time; whoever asks meanwhile gets the same answer
export function pullIfNewer(onAdopt = () => {}) {
  pulling ??= pull(onAdopt).finally(() => (pulling = null));
  return pulling;
}
async function pull(onAdopt) {
  const c = peerConfig();
  if (!c) return false;
  pulledAt = Date.now();
  try {
    const res = await fetch(`${c.peer}/api/peer/workspace`, {
      headers: { "x-qt": "1", "x-qt-peer": c.token, ...selfHeaders(), ...(pulledTag ? { "If-None-Match": pulledTag } : {}) },
      signal: AbortSignal.timeout(10000),
    });
    if (res.status === 304 || !res.ok) return false; // nothing new since last time, or not answering properly
    const doc = await res.json();
    pulledTag = res.headers.get("etag");
    if (adopt(doc)) {
      onAdopt(doc);
      return true;
    }
  } catch {
    /* the other side is off */
  }
  return false;
}

// The laptop, as a page opens there: anything newer from the cloud copy first (changes made on the
// PC reach it this way, the PC having sent them to the cloud copy), at most every 20 seconds, and
// no longer than 4 seconds' wait.
export async function freshen(onAdopt = () => {}, gap = 20000) {
  if (role() !== "laptop" || Date.now() - pulledAt < gap) return false;
  return Promise.race([pullIfNewer(onAdopt), new Promise((r) => setTimeout(() => r(false), 4000).unref?.())]);
}

let pullTimer = null;
let linkWatch = null;
let onTaken = null; // what to do when something newer was taken, once the sync has started
export function startPeerSync(onAdopt) {
  if (pullTimer) return;
  onTaken = onAdopt;
  const tick = () => pullIfNewer(onAdopt).finally(() => {
    pullTimer = setTimeout(tick, PULL_MS);
    pullTimer.unref?.();
  });
  pullTimer = setTimeout(tick, 1500);
  pullTimer.unref?.();
  // linked while running (scripts/laptop.js link): take the workspace at once, not 5 minutes later
  let was = peerConfig();
  linkWatch = setInterval(() => {
    const now = peerConfig();
    if (now && now !== was) pullIfNewer(onAdopt);
    was = now;
  }, 5000);
  linkWatch.unref?.();
}
export function stopPeerSync() {
  clearTimeout(pullTimer);
  clearTimeout(pushTimer);
  clearInterval(linkWatch);
  pullTimer = null;
  onTaken = null;
}
