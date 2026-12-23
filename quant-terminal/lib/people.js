// People: you (the owner) and anyone you let in. Each person signs in with a name and password and
// gets their own workspace (views, watchlists, drawings, settings, alerts) under data/people/<id>/.
// Nobody signs in until you add a person: until then the app works as before, with no sign-in.
//
// data/people.json  { owner: { name, salt, hash, recovery }, people: [{ id, name, salt, hash, created,
//                    recovery, mustChange }] }
// data/sessions.json  { <sha256 of the cookie>: { user, created, seen } }
// Passwords and recovery codes are kept only as scrypt hashes; the cookie is never written down.
//
// Forgotten passwords, without you: everyone gets a recovery code, shown once, to them alone. With
// it they set a new password themselves on the sign-in page (and get a new code). A password you set
// for someone is only for their next sign-in: there they choose their own, so you never know it.

import crypto from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import * as store from "./store.js";

export const COOKIE = "qt_session";
const YEAR = 365 * 24 * 3600;
const IDLE_MS = 90 * 24 * 3600 * 1000;
const MIN_PASSWORD = 8;

// ---------- who's asking: set for each request, read anywhere below it ----------
const ctx = new AsyncLocalStorage();
export const OWNER = Object.freeze({ id: "owner", owner: true, guest: false });
export const runAs = (user, fn) => ctx.run(user, fn);
export const current = () => ctx.getStore() || OWNER;
// A guest sees the public data only: never the owner's NinjaTrader feed, order book or data keys,
// which are licensed to the owner.
export const publicOnly = () => !!ctx.getStore()?.guest;
// Where a person's own files go: "state" for the owner, "people/<id>/state" for a guest.
export const fileOf = (name, user = current()) => (user?.guest ? `people/${user.id}/${name}` : name);

// ---------- passwords ----------
function hashOf(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString("hex");
}
function makeSecret(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  return { salt, hash: hashOf(password, salt) };
}
function matches(rec, password) {
  if (!rec?.salt || !rec?.hash) return false;
  const a = Buffer.from(hashOf(password, rec.salt), "hex");
  const b = Buffer.from(rec.hash, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
function checkPassword(pw) {
  if (typeof pw !== "string" || pw.length < MIN_PASSWORD) throw bad(`Use a password of at least ${MIN_PASSWORD} characters.`);
  if (pw.length > 200) throw bad("That password is too long.");
}
function cleanName(name) {
  const n = String(name || "").trim().replace(/\s+/g, " ");
  if (!n || n.length > 40) throw bad("Give a name of 1 to 40 characters.");
  return n;
}
const sameName = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

// ---------- recovery codes ----------
// 16 characters from 31 that can't be mistaken for each other (no 0/O, 1/I/L): about 79 bits, far
// past guessing, written as XXXX-XXXX-XXXX-XXXX. Typed in any case, with or without the dashes.
const CODE_CHARS = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
function makeCode() {
  let c = "";
  for (let i = 0; i < 16; i++) c += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
  return c.match(/.{4}/g).join("-");
}
const plainCode = (code) => String(code || "").toUpperCase().replace(/[^0-9A-Z]/g, "");
// A new code for this person (any old one stops working); the code, to show them once.
function giveCode(rec) {
  const code = makeCode();
  rec.recovery = { ...makeSecret(plainCode(code)), made: new Date().toISOString() };
  return code;
}

// ---------- the people file ----------
const readPeople = () => {
  const p = store.read("people", {}) || {};
  return { owner: p.owner || null, people: Array.isArray(p.people) ? p.people : [] };
};
// Each change is time-stamped per record (`at`), and someone removed is remembered (`removed`) for
// 180 days, so the PC and the cloud copy can merge their lists (adoptFromPeer below).
const REMOVED_KEEP_MS = 180 * 24 * 3600 * 1000;
const withoutAt = (r) => (r ? JSON.stringify({ ...r, at: undefined }) : "");
const listeners = new Set();
export const onChange = (fn) => (listeners.add(fn), () => listeners.delete(fn));
const writePeople = (p) => {
  const before = store.read("people", {}) || {};
  const now = Date.now();
  if (p.owner && withoutAt(p.owner) !== withoutAt(before.owner)) p.owner = { ...p.owner, at: now };
  const old = new Map((Array.isArray(before.people) ? before.people : []).map((x) => [x.id, x]));
  p.people = p.people.map((x) => (withoutAt(x) === withoutAt(old.get(x.id)) ? x : { ...x, at: now }));
  const removed = { ...(before.removed && typeof before.removed === "object" ? before.removed : {}) };
  for (const id of old.keys()) if (!p.people.some((x) => x.id === id)) removed[id] = now;
  for (const [id, t] of Object.entries(removed)) if (!(now - Number(t) < REMOVED_KEEP_MS)) delete removed[id];
  store.write("people", { owner: p.owner, people: p.people, ...(Object.keys(removed).length ? { removed } : {}) });
  for (const fn of listeners) fn();
};

// Sign-in is needed once there's anyone besides you.
export const signInNeeded = () => readPeople().people.length > 0;
export const ownerReady = () => !!readPeople().owner;

export function list() {
  const p = readPeople();
  const seen = lastSeenByUser();
  return {
    owner: p.owner ? { name: p.owner.name, hasRecovery: !!p.owner.recovery } : null,
    people: p.people.map(({ id, name, created, recovery, mustChange }) => ({
      id,
      name,
      created,
      lastSeen: seen[id] || null,
      hasRecovery: !!recovery,
      // still to choose their own password (new, or given a new one by you)
      waiting: !!mustChange,
    })),
  };
}

// Your own name and password, needed before you add anyone (you'll sign in with them too). Setting
// it again (at the PC, scripts/password.js) signs your other devices out; `keepToken` is the session
// that stays (none from the PC). Your recovery code stays as it was.
export function setOwner({ name, password }, keepToken = null) {
  const p = readPeople();
  const n = cleanName(name || p.owner?.name);
  checkPassword(password);
  if (p.people.some((x) => sameName(x.name, n))) throw bad(`${n} is already one of your people.`);
  const had = !!p.owner;
  p.owner = { ...(p.owner?.recovery ? { recovery: p.owner.recovery } : {}), name: n, ...makeSecret(password) };
  writePeople(p);
  forgive(n); // a new password works at once, even after wrong guesses
  if (had) {
    const keep = keepToken ? digest(keepToken) : null;
    dropSessions((v, k) => v.user === "owner" && k !== keep);
  }
  return { name: n };
}

export function addPerson({ name, password }) {
  const p = readPeople();
  if (!p.owner) throw bad("Set your own name and password first: you'll sign in with them once anyone else is added.");
  const n = cleanName(name);
  checkPassword(password);
  if (sameName(n, p.owner.name) || p.people.some((x) => sameName(x.name, n))) throw bad(`There's already someone called ${n}.`);
  // the password you give them is for their first sign-in only: there they choose their own
  const person = { id: crypto.randomBytes(8).toString("hex"), name: n, created: new Date().toISOString(), mustChange: true, ...makeSecret(password) };
  p.people.push(person);
  writePeople(p);
  return { id: person.id, name: n };
}

export function resetPassword(id, password) {
  const p = readPeople();
  const person = p.people.find((x) => x.id === id);
  if (!person) throw bad("No one with that id.", 404);
  checkPassword(password);
  Object.assign(person, makeSecret(password), { mustChange: true }); // they choose their own with it
  writePeople(p);
  forgive(person.name); // the new one works at once
  dropSessions((s) => s.user === id); // signed out everywhere
  return { id, name: person.name };
}

// Anyone changing their own password: the one they use now, then the new one. Their other devices
// are signed out (this one stays signed in). Wrong guesses count towards the same 15-minute lock
// as signing in.
export function changeOwnPassword(userId, { current, password }, keepToken = null) {
  const p = readPeople();
  const rec = userId === "owner" ? p.owner : p.people.find((x) => x.id === userId);
  if (!rec) throw bad("Sign in first.", 401);
  const key = String(rec.name).toLowerCase();
  checkLock(key);
  if (!matches(rec, String(current || ""))) {
    wrongTry(key);
    throw bad("That isn't your current password.", 401);
  }
  checkPassword(password);
  forgive(key);
  Object.assign(rec, makeSecret(password));
  writePeople(p);
  const keep = keepToken ? digest(keepToken) : null;
  dropSessions((v, k) => v.user === userId && k !== keep);
  return { ok: true, name: rec.name };
}

// Your own password again, for something that shouldn't rest on a page left open (lib/orders.js).
// Wrong guesses count towards the same lock as signing in.
export function checkOwnerPassword(password, from = "") {
  const { owner } = readPeople();
  if (!owner) throw bad("Set your name and password first: Settings > People and sign-in.", 409);
  const key = String(owner.name).toLowerCase();
  checkLock(key, from);
  if (!matches(owner, String(password || ""))) {
    wrongTry(key, from);
    throw bad("That isn't your password.", 403);
  }
  forgive(key, from);
}

// At the PC only (scripts/password.js): a new password for you, or for someone by name, without
// the old one. Everyone it's for is signed out everywhere.
export function setPasswordAtPC(name, password) {
  const p = readPeople();
  checkPassword(password);
  let rec = null,
    id = null;
  if (!name || (p.owner && sameName(p.owner.name, name))) {
    if (!p.owner) throw bad("You haven't set a sign-in yet: Settings > People and sign-in.");
    rec = p.owner;
    id = "owner";
  } else {
    rec = p.people.find((x) => sameName(x.name, name));
    if (!rec) throw bad(`No one called ${name}. The names are: ${[p.owner?.name, ...p.people.map((x) => x.name)].filter(Boolean).join(", ")}.`, 404);
    id = rec.id;
  }
  Object.assign(rec, makeSecret(password), id === "owner" ? {} : { mustChange: true });
  writePeople(p);
  forgive(rec.name);
  dropSessions((v) => v.user === id);
  return { name: rec.name };
}

// Their sign-in stops at once. Their saved charts stay in data/people/<id>/ unless you delete them.
export function removePerson(id) {
  const p = readPeople();
  const before = p.people.length;
  p.people = p.people.filter((x) => x.id !== id);
  if (p.people.length === before) throw bad("No one with that id.", 404);
  writePeople(p);
  dropSessions((s) => s.user === id);
  return { ok: true };
}

// ---------- the same sign-ins on your cloud copy (lib/peer.js) ----------
// So you, and the people you let in, sign in on the always-on cloud copy with the same names and
// passwords: the list goes both ways with the rest of your workspace, to your other Quant Terminal
// only (its key, over Tailscale). It holds scrypt hashes, never a password or a recovery code.
export function forPeer() {
  const p = store.read("people", {}) || {};
  return {
    owner: p.owner || null,
    people: Array.isArray(p.people) ? p.people : [],
    removed: p.removed && typeof p.removed === "object" ? p.removed : {},
  };
}

const okRecord = (r) => r && typeof r === "object" && typeof r.name === "string" && cleanOk(r.name) && /^[a-f0-9]{32}$/.test(String(r.salt)) && /^[a-f0-9]{128}$/.test(String(r.hash));
function cleanOk(name) {
  try {
    return cleanName(name) === name;
  } catch {
    return false;
  }
}

// The other copy's list merged into this one, record by record: the later change wins, and someone
// removed on either side is removed on both. Whoever's password changed there is signed out here too.
// Returns true when this copy's list changed.
export function adoptFromPeer(doc) {
  if (!doc || typeof doc !== "object") return false;
  const mine = forPeer();
  const at = (r) => Number(r?.at) || 0;
  const removed = { ...mine.removed };
  for (const [id, t] of Object.entries(doc.removed && typeof doc.removed === "object" ? doc.removed : {}))
    if (/^[a-f0-9]{16}$/.test(id) && Number(t) > (Number(removed[id]) || 0)) removed[id] = Number(t);
  const out = new Set();
  let owner = mine.owner;
  if (okRecord(doc.owner) && (!owner || at(doc.owner) > at(owner))) {
    if (owner && owner.hash !== doc.owner.hash) out.add("owner");
    owner = { ...doc.owner };
  }
  const byId = new Map(mine.people.map((x) => [x.id, x]));
  for (const r of Array.isArray(doc.people) ? doc.people : []) {
    if (!okRecord(r) || !/^[a-f0-9]{16}$/.test(String(r.id))) continue;
    const have = byId.get(r.id);
    if (!have || at(r) > at(have)) {
      if (have && have.hash !== r.hash) out.add(r.id);
      byId.set(r.id, { ...r });
    }
  }
  // (someone from before the time stamps has none, and stays unless they were removed)
  for (const [id, r] of byId)
    if (id in removed && Number(removed[id]) >= at(r)) {
      byId.delete(id);
      out.add(id);
    }
  const merged = { owner, people: [...byId.values()], removed };
  if (JSON.stringify(merged) === JSON.stringify(mine)) return false;
  // as it came: their time stamps kept, so the two lists settle on the same thing
  store.write("people", { owner, people: merged.people, ...(Object.keys(removed).length ? { removed } : {}) });
  if (out.size) dropSessions((v) => out.has(v.user));
  return true;
}

// The laptop, linked to the cloud copy for the first time: the sign-ins there, as they are, in place
// of whatever this laptop had (everyone signed in here signs in again).
export function replaceFromPeer(doc) {
  store.write("people", {});
  adoptFromPeer(doc);
  dropSessions(() => true);
}

// ---------- this PC's own scripts ----------
// stop.js, launch.js and the rest run on this PC and can read the data folder, so they show this key
// instead of signing in. It changes each time the app starts.
let localKey = null;
export function makeLocalKey() {
  localKey = crypto.randomBytes(24).toString("hex");
  store.write("local-key", { key: localKey, note: "Lets Quant Terminal's own scripts on this PC talk to it. Changes at every start." });
  return localKey;
}
export function isLocal(req) {
  const k = req.headers["x-qt-local"];
  if (!localKey || typeof k !== "string" || k.length !== localKey.length) return false;
  return crypto.timingSafeEqual(Buffer.from(k), Buffer.from(localKey));
}

// ---------- signing in ----------
// A few wrong passwords for a name, and that name waits 15 minutes.
const tries = new Map(); // name -> { n, until }
const LOCK_AFTER = 5,
  LOCK_MS = 15 * 60 * 1000;

// `from`: the address the try came from (server.js), so a stranger guessing at a name locks only
// themselves out, not the person with that name.
export function signIn({ name, password }, from = "") {
  const n = String(name || "").trim().toLowerCase();
  checkLock(n, from);
  const p = readPeople();
  if (!p.owner) throw bad("No sign-in is set up yet. At the PC, open Settings > People and sign-in, set your name and password, then sign in here.");
  let user = null;
  if (p.owner && sameName(p.owner.name, n) && matches(p.owner, password)) user = "owner";
  const person = p.people.find((x) => sameName(x.name, n));
  if (!user && person && matches(person, password)) user = person.id;
  // as slow for a name nobody has, so the time taken doesn't say who's on the list
  if (!user && !person && !(p.owner && sameName(p.owner.name, n))) hashOf(password, "no-such-person");
  if (!user) {
    wrongTry(n, from);
    throw bad("That name and password don't match.", 401);
  }
  forgive(n, from);
  const rec = user === "owner" ? p.owner : person;
  // a password you gave them: no session yet, just a few minutes to choose their own
  if (rec.mustChange) return { mustChange: true, ticket: newTicket(user), user: userOf(user) };
  // nobody leaves without a recovery code: one is made at their first sign-in, shown on the next page
  let recoveryCode = null;
  if (!rec.recovery) {
    recoveryCode = giveCode(rec);
    writePeople(p);
  }
  return { token: startSession(user), user: userOf(user), recoveryCode };
}

// Wrong tries are counted per name and address: the fifth from one address locks that name there
// for 15 minutes, so a stranger guessing at a friend's name over the public link locks only
// themselves out. A name tried from many internet addresses together ("net:" from server.js)
// locks over the public link after 25, but never at home (this PC, the Wi-Fi, your tailnet), so
// strangers can't keep you out of your own app. (Without an address, as from this PC's own
// scripts and the signed-in pages: per name, five.)
const LOCK_ALL = 25;
const fromNet = (from) => String(from).startsWith("net:");
const keysOf = (name, from) => (!from ? [[name, LOCK_AFTER]] : [[`${name}@${from}`, LOCK_AFTER], ...(fromNet(from) ? [[`${name}@net`, LOCK_ALL]] : [])]);
function wrongTry(name, from = "") {
  if (tries.size > 1000) for (const [k, v] of tries) if (!(v.until > Date.now())) tries.delete(k);
  for (const [key, after] of keysOf(name, from)) {
    const t = tries.get(key);
    // counting starts again once a lock has run out
    const expired = t && t.until && t.until <= Date.now();
    const next = { n: (expired ? 0 : t?.n || 0) + 1, until: 0 };
    if (next.n >= after) next.until = Date.now() + LOCK_MS;
    tries.set(key, next);
  }
}
// Right password (or a new one set): that address's wrong tries go, or with no address, all of them.
function forgive(name, from = "") {
  const n = String(name).toLowerCase();
  if (from) return tries.delete(`${n}@${from}`);
  for (const k of [...tries.keys()]) if (k === n || k.startsWith(`${n}@`)) tries.delete(k);
}
// And all together: each try costs the PC real work (scrypt), so a flood of tries at made-up names
// can't slow it down. 30 a minute is far more than people signing in ever need, and one address
// gets 10 of them, so one stranger hammering the sign-in page can't keep everyone else out. The
// public link and home each have their own 30, so a flood over the link never blocks you at home.
const allPerMin = () => Number(process.env.QT_SIGNIN_PER_MIN) || 30;
const perAddressPerMin = () => Number(process.env.QT_SIGNIN_PER_ADDRESS_MIN) || 10;
let recent = [];
function busyGate(from = "") {
  const now = Date.now();
  recent = recent.filter((t) => now - t.at < 60000);
  if (from && recent.filter((t) => t.from === from).length >= perAddressPerMin()) throw bad("Too many sign-in tries from here right now. Wait a minute, then try again.", 429);
  if (recent.filter((t) => fromNet(t.from) === fromNet(from)).length >= allPerMin()) throw bad("Too many sign-ins on this Quant Terminal right now. Wait a minute, then try again.", 429);
  recent.push({ at: now, from });
}
function checkLock(name, from = "") {
  busyGate(from);
  for (const [key] of keysOf(name, from)) {
    const t = tries.get(key);
    if (t && t.until > Date.now()) throw bad("Too many wrong tries. Wait 15 minutes, then try again.", 429);
  }
}

// ---------- choosing your own password, and getting back in without it ----------
// After signing in with a password you were given: a ticket for 10 minutes, used once, to choose
// your own. Kept in memory only.
const tickets = new Map(); // ticket -> { user, until }
const TICKET_MS = 10 * 60 * 1000;
function newTicket(user) {
  for (const [k, v] of tickets) if (v.until < Date.now()) tickets.delete(k);
  const ticket = crypto.randomBytes(24).toString("base64url");
  tickets.set(ticket, { user, until: Date.now() + TICKET_MS });
  return ticket;
}

// Your own password, in place of the one you were given. Signs you in, with a new recovery code.
export function chooseOwnPassword({ ticket, password }) {
  const t = tickets.get(String(ticket || ""));
  if (!t || t.until < Date.now()) throw bad("That took too long. Sign in again with the password you were given.", 401);
  checkPassword(password);
  const p = readPeople();
  const rec = t.user === "owner" ? p.owner : p.people.find((x) => x.id === t.user);
  if (!rec) throw bad("You can't sign in here any more.", 401);
  if (matches(rec, password)) throw bad("Choose a new password, not the one you were given.");
  tickets.delete(ticket);
  Object.assign(rec, makeSecret(password));
  delete rec.mustChange;
  const recoveryCode = giveCode(rec);
  writePeople(p);
  dropSessions((v) => v.user === t.user);
  return { token: startSession(t.user), user: userOf(t.user), recoveryCode };
}

// Forgot your password: your name, your recovery code and a new password. The code is used up and
// you get a new one; every device you were signed in on signs in again. Wrong codes count towards
// the same 15-minute lock as wrong passwords.
export function recover({ name, code, password }, from = "") {
  const key = String(name || "").trim().toLowerCase();
  checkLock(key, from);
  const p = readPeople();
  const isOwner = !!p.owner && sameName(p.owner.name, key);
  const rec = isOwner ? p.owner : p.people.find((x) => sameName(x.name, key));
  const plain = plainCode(code);
  if (!rec?.recovery || !matches(rec.recovery, plain)) {
    if (!rec?.recovery) hashOf(plain, "no-such-code"); // as slow either way
    wrongTry(key, from);
    throw bad("That name and recovery code don't match.", 401);
  }
  checkPassword(password); // a too-short password doesn't use the code up
  const user = isOwner ? "owner" : rec.id;
  forgive(key);
  Object.assign(rec, makeSecret(password));
  delete rec.mustChange;
  const recoveryCode = giveCode(rec);
  writePeople(p);
  dropSessions((v) => v.user === user);
  return { token: startSession(user), user: userOf(user), recoveryCode };
}

// A new recovery code for someone signed in (Settings > You), with their password: the old code
// stops working.
export function newRecoveryCode(userId, { password }) {
  const p = readPeople();
  const rec = userId === "owner" ? p.owner : p.people.find((x) => x.id === userId);
  if (!rec) throw bad("Sign in first.", 401);
  const key = String(rec.name).toLowerCase();
  checkLock(key);
  if (!matches(rec, String(password || ""))) {
    wrongTry(key);
    throw bad("That isn't your password.", 401);
  }
  forgive(key);
  const recoveryCode = giveCode(rec);
  writePeople(p);
  return { recoveryCode };
}

// A new signed-in session for this person; the cookie's value.
export function startSession(user) {
  const token = crypto.randomBytes(32).toString("base64url");
  const sessions = readSessions();
  for (const [k, s] of Object.entries(sessions)) if (expired(s)) delete sessions[k]; // so the file doesn't grow for good
  sessions[digest(token)] = { user, created: Date.now(), seen: Date.now() };
  writeSessions(sessions);
  return token;
}

export function signOut(token) {
  if (!token) return;
  const sessions = readSessions();
  delete sessions[digest(token)];
  writeSessions(sessions);
}

// The person a request's cookie belongs to, or null.
export function fromRequest(req) {
  const token = cookieOf(req);
  if (!token) return null;
  const s = readSessions()[digest(token)];
  if (!s || expired(s)) return null;
  const user = userOf(s.user);
  if (user) touch(digest(token));
  return user;
}

export function userOf(id) {
  const p = readPeople();
  if (id === "owner") return p.owner ? { ...OWNER, name: p.owner.name, hasRecovery: !!p.owner.recovery } : null;
  const person = p.people.find((x) => x.id === id);
  return person ? { id: person.id, name: person.name, owner: false, guest: true, hasRecovery: !!person.recovery } : null;
}

export function cookieOf(req) {
  const m = /(?:^|;\s*)qt_session=([A-Za-z0-9_-]{20,})/.exec(req.headers.cookie || "");
  return m ? m[1] : null;
}

export function cookieHeader(token, { secure = false } = {}) {
  const base = `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax`;
  return `${base}; Max-Age=${token ? YEAR : 0}${secure ? "; Secure" : ""}`;
}

// ---------- sessions ----------
// a year at most, and 90 days unused: a lost or old device stops being signed in by itself
const expired = (s) => Date.now() - s.created > YEAR * 1000 || Date.now() - (s.seen || s.created) > IDLE_MS;
const digest = (token) => crypto.createHash("sha256").update(token).digest("hex");
let sessionsMemo = null;
function readSessions() {
  sessionsMemo ??= store.read("sessions", {}) || {};
  return sessionsMemo;
}
function writeSessions(s) {
  sessionsMemo = s;
  store.write("sessions", s);
}
function dropSessions(test) {
  const s = readSessions();
  for (const [k, v] of Object.entries(s)) if (test(v, k)) delete s[k];
  writeSessions(s);
}
// When each session was last used, written down now and then rather than on every request.
let touchTimer = null;
function touch(key) {
  const s = readSessions()[key];
  if (!s) return;
  s.seen = Date.now();
  touchTimer ??= setTimeout(() => {
    touchTimer = null;
    writeSessions(readSessions());
  }, 60000);
  touchTimer.unref?.();
}
function lastSeenByUser() {
  const out = {};
  for (const s of Object.values(readSessions())) if (!out[s.user] || s.seen > out[s.user]) out[s.user] = new Date(s.seen).toISOString();
  return out;
}
// for tests: forget what's in memory
export function _reset() {
  sessionsMemo = null;
  recent = [];
  tries.clear();
  tickets.clear();
}
