// People: you (the owner) and anyone you let in. Each person signs in with a name and password and
// gets their own workspace (views, watchlists, drawings, settings, alerts) under data/people/<id>/.
// Nobody signs in until you add a person: until then the app works as before, with no sign-in.
//
// data/people.json  { owner: { name, salt, hash }, people: [{ id, name, salt, hash, created }] }
// data/sessions.json  { <sha256 of the cookie>: { user, created, seen } }
// Passwords are kept only as scrypt hashes; the cookie itself is never written down.

import crypto from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import * as store from "./store.js";

export const COOKIE = "qt_session";
const YEAR = 365 * 24 * 3600;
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

// ---------- the people file ----------
const readPeople = () => {
  const p = store.read("people", {}) || {};
  return { owner: p.owner || null, people: Array.isArray(p.people) ? p.people : [] };
};
const writePeople = (p) => store.write("people", p);

// Sign-in is needed once there's anyone besides you.
export const signInNeeded = () => readPeople().people.length > 0;
export const ownerReady = () => !!readPeople().owner;

export function list() {
  const p = readPeople();
  const seen = lastSeenByUser();
  return {
    owner: p.owner ? { name: p.owner.name } : null,
    people: p.people.map(({ id, name, created }) => ({ id, name, created, lastSeen: seen[id] || null })),
  };
}

// Your own name and password, needed before you add anyone (you'll sign in with them too).
export function setOwner({ name, password }) {
  const p = readPeople();
  const n = cleanName(name || p.owner?.name);
  checkPassword(password);
  if (p.people.some((x) => sameName(x.name, n))) throw bad(`${n} is already one of your people.`);
  p.owner = { name: n, ...makeSecret(password) };
  writePeople(p);
  tries.delete(n.toLowerCase()); // a new password works at once, even after wrong guesses
  return { name: n };
}

export function addPerson({ name, password }) {
  const p = readPeople();
  if (!p.owner) throw bad("Set your own name and password first: you'll sign in with them once anyone else is added.");
  const n = cleanName(name);
  checkPassword(password);
  if (sameName(n, p.owner.name) || p.people.some((x) => sameName(x.name, n))) throw bad(`There's already someone called ${n}.`);
  const person = { id: crypto.randomBytes(8).toString("hex"), name: n, created: new Date().toISOString(), ...makeSecret(password) };
  p.people.push(person);
  writePeople(p);
  return { id: person.id, name: n };
}

export function resetPassword(id, password) {
  const p = readPeople();
  const person = p.people.find((x) => x.id === id);
  if (!person) throw bad("No one with that id.", 404);
  checkPassword(password);
  Object.assign(person, makeSecret(password));
  writePeople(p);
  tries.delete(String(person.name).toLowerCase()); // the new one works at once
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
  const t = tries.get(key);
  if (t && t.until > Date.now()) throw bad("Too many wrong passwords. Wait 15 minutes, then try again.", 429);
  if (!matches(rec, String(current || ""))) {
    const expired = t && t.until && t.until <= Date.now();
    const next = { n: (expired ? 0 : t?.n || 0) + 1, until: 0 };
    if (next.n >= LOCK_AFTER) next.until = Date.now() + LOCK_MS;
    tries.set(key, next);
    throw bad("That isn't your current password.", 401);
  }
  checkPassword(password);
  tries.delete(key);
  Object.assign(rec, makeSecret(password));
  writePeople(p);
  const keep = keepToken ? digest(keepToken) : null;
  dropSessions((v, k) => v.user === userId && k !== keep);
  return { ok: true, name: rec.name };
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
  Object.assign(rec, makeSecret(password));
  writePeople(p);
  tries.delete(String(rec.name).toLowerCase());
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

export function signIn({ name, password }) {
  const n = String(name || "").trim().toLowerCase();
  const t = tries.get(n);
  if (t && t.until > Date.now()) throw bad("Too many wrong passwords. Wait 15 minutes, then try again.", 429);
  const p = readPeople();
  let user = null;
  if (p.owner && sameName(p.owner.name, n) && matches(p.owner, password)) user = "owner";
  const person = p.people.find((x) => sameName(x.name, n));
  if (!user && person && matches(person, password)) user = person.id;
  // as slow for a name nobody has, so the time taken doesn't say who's on the list
  if (!user && !person && !(p.owner && sameName(p.owner.name, n))) hashOf(password, "no-such-person");
  if (!user) {
    if (tries.size > 1000) for (const [k, v] of tries) if (!(v.until > Date.now())) tries.delete(k);
    // counting starts again once a lock has run out
    const expired = t && t.until && t.until <= Date.now();
    const next = { n: (expired ? 0 : t?.n || 0) + 1, until: 0 };
    if (next.n >= LOCK_AFTER) next.until = Date.now() + LOCK_MS;
    tries.set(n, next);
    throw bad("That name and password don't match.", 401);
  }
  tries.delete(n);
  return { token: startSession(user), user: userOf(user) };
}

// A new signed-in session for this person; the cookie's value.
export function startSession(user) {
  const token = crypto.randomBytes(32).toString("base64url");
  const sessions = readSessions();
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
  if (!s || Date.now() - s.created > YEAR * 1000) return null;
  const user = userOf(s.user);
  if (user) touch(digest(token));
  return user;
}

export function userOf(id) {
  const p = readPeople();
  if (id === "owner") return p.owner ? { ...OWNER, name: p.owner.name } : null;
  const person = p.people.find((x) => x.id === id);
  return person ? { id: person.id, name: person.name, owner: false, guest: true } : null;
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
  tries.clear();
}
