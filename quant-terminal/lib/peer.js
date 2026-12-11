// The always-on cloud copy and this PC keep each other up to date over Tailscale.
//
// - The PC is the "primary"; the cloud copy (Google Cloud, delayed data) is the "standby".
// - Each sends its workspace (views, watchlists, drawings, settings, alerts, the phone link) to the
//   other a few seconds after a change, and asks the other for a newer one every minute and on
//   start. Whichever was changed last wins, so changes made on the phone while the PC was off reach
//   the PC when it's back.
// - The standby's alerts only run while the PC can't be reached, so every alert reaches the phone
//   once: from the PC while it's on, from the cloud copy while it's off.
// - Requests between the two carry a shared secret (x-qt-peer), on top of Tailscale.
//
// data/peer.json (scripts/cloud.js writes both):
//   PC:    { "role": "primary", "peer": "https://qt-cloud.tail1234.ts.net", "token": "<secret>" }
//   cloud: { "role": "standby", "peer": "https://trading-pc.tail1234.ts.net", "token": "<secret>" }
import zlib from "node:zlib";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DATA_DIR, mayHaveChanged } from "./store.js";
import * as store from "./store.js";
import { othersForPeer, adoptOthers } from "./feeds.js";
import * as people from "./people.js";
import { remotePublic } from "./remote.js";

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
      if (["primary", "standby"].includes(j.role) && okUrl && typeof j.token === "string" && j.token.length >= 32)
        // cloudPublic (the PC's file): the public link is on the cloud copy (scripts/cloud.js public)
        value = { role: j.role, peer: url, token: j.token, cloudPublic: j.role === "primary" && j.cloudPublic === true };
      else console.error("data/peer.json needs a role (primary or standby), a Tailscale https address and a token, so the cloud link is off");
    } catch (e) {
      console.error(`data/peer.json isn't valid JSON, so the cloud link is off: ${e.message}`);
    }
    memo = { mtime: st.mtimeMs, size: st.size, value };
  }
  return memo.value;
}
export const role = () => peerConfig()?.role || null;
export const isStandby = () => role() === "standby";
export const newToken = () => crypto.randomBytes(24).toString("hex");

// Requests from the other side carry the shared secret.
export function checkToken(req) {
  const c = peerConfig();
  const got = Buffer.from(String(req.headers["x-qt-peer"] || ""));
  const want = Buffer.from(c?.token || "");
  return Boolean(c) && got.length === want.length && crypto.timingSafeEqual(got, want);
}

// What the phone needs to switch by itself (nothing secret): on the PC, where the always-on copy
// is; on the cloud copy, where the PC is and whether it's answering again.
export async function publicInfo() {
  if (role() === "primary") return { standby: peerConfig().peer };
  if (role() === "standby") return { primary: peerConfig().peer, primaryUp: await peerAlive() };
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
    // the PC's list of NinjaTrader on your other computers, for the cloud copy to use while it's off
    ...(role() === "primary" ? { ntOthers: othersForPeer() } : {}),
    // who can sign in (scrypt hashes only), so the same names and passwords work on both copies
    people: people.forPeer(),
  };
}

// Take the other side's workspace if it's newer than ours, and merge its sign-ins. Returns true when
// either changed anything here.
export function adopt(doc) {
  if (!doc || doc.app !== "quant-terminal" || !doc.state || typeof doc.state !== "object") return false;
  if (isStandby() && Array.isArray(doc.ntOthers)) adoptOthers(doc.ntOthers); // whatever the time stamps say
  // merged record by record, whatever the workspace's time stamp
  const peopleChanged = doc.people ? people.adoptFromPeer(doc.people) : false;
  const mine = Number(store.read("state", {}).savedAt) || 0;
  if (!(Number(doc.savedAt) > mine)) return peopleChanged;
  store.write("state", { ...doc.state, savedAt: Number(doc.savedAt) });
  if (Array.isArray(doc.alerts)) store.write("alerts", doc.alerts);
  if (doc.notify && typeof doc.notify === "object") store.write("notify", doc.notify);
  return true;
}

// gzip: send the body compressed (the workspace: from the cloud copy, that's Google data)
async function peerFetch(pathname, { method = "GET", body, timeout = 5000, gzip = false } = {}) {
  const c = peerConfig();
  if (!c) throw new Error("No cloud link set up");
  const res = await fetch(`${c.peer}${pathname}`, {
    method,
    headers: { "x-qt": "1", "x-qt-peer": c.token, ...(body ? { "Content-Type": "application/json" } : {}), ...(body && gzip ? { "Content-Encoding": "gzip" } : {}) },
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
let alive = { at: 0, ok: false };
export async function peerAlive() {
  if (!peerConfig()) return false;
  if (Date.now() - alive.at < ALIVE_MS) return alive.ok;
  let ok = false;
  try {
    ok = (await peerFetch("/api/peer/ping", { timeout: 4000 })).ok === true;
  } catch {
    ok = false;
  }
  alive = { at: Date.now(), ok };
  return ok;
}

// On the cloud copy: where to read your PC's NinjaTrader (through the PC, /api/peer/nt), while the
// PC answers; null when it doesn't. Whether it answers is checked in the background every 20
// seconds or so, so a chart never waits on a PC that's off.
let checking = null;
export function pcNinjaTrader() {
  const c = peerConfig();
  if (c?.role !== "standby") return null;
  if (Date.now() - alive.at >= ALIVE_MS) checking ??= peerAlive().finally(() => (checking = null));
  return alive.ok ? { url: `${c.peer}/api/peer/nt`, token: c.token } : null;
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

// The standby's alerts wait while the PC is up; the PC's always run.
export async function alertsShouldRun() {
  if (!isStandby()) return true;
  return !(await peerAlive());
}

// Whose alerts run on this copy: yours as above; those of the people you let in on whichever copy has
// the public link, where they use Quant Terminal (on the PC unless `cloud.js public` moved it), so
// each of theirs is sent once whether the PC is on or not.
export async function alertsToRun() {
  const c = peerConfig();
  const guests = !c ? true : c.role === "standby" ? remotePublic() : !c.cloudPublic;
  return { owner: await alertsShouldRun(), guests };
}

let pushTimer = null;
export function pushSoon(ms = 3000) {
  if (!peerConfig()) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    peerFetch("/api/peer/workspace", { method: "PUT", body: workspace(), timeout: 10000, gzip: true }).catch(() => {
      /* the other side is off; it asks for this when it's back */
    });
  }, ms);
  pushTimer.unref?.();
}

let pulledTag = null; // the other side's workspace as last taken (its ETag)
export async function pullIfNewer(onAdopt = () => {}) {
  const c = peerConfig();
  if (!c) return false;
  try {
    const res = await fetch(`${c.peer}/api/peer/workspace`, {
      headers: { "x-qt": "1", "x-qt-peer": c.token, ...(pulledTag ? { "If-None-Match": pulledTag } : {}) },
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

let pullTimer = null;
export function startPeerSync(onAdopt) {
  if (pullTimer) return;
  const tick = () => pullIfNewer(onAdopt).finally(() => {
    pullTimer = setTimeout(tick, PULL_MS);
    pullTimer.unref?.();
  });
  pullTimer = setTimeout(tick, 1500);
  pullTimer.unref?.();
}
export function stopPeerSync() {
  clearTimeout(pullTimer);
  clearTimeout(pushTimer);
  pullTimer = null;
}
