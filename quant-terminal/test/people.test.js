// Sign-in and people: nobody signs in until you add someone; after that each person has their own
// workspace and alerts, never your live data, files, sync folder or settings, and this PC's own
// scripts get in with the local key.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

process.env.QT_OFFLINE = "1";
process.env.QT_SIGNIN_PER_MIN = "1000"; // these tests sign in far more often than people do (one test below uses the real limit)
process.env.QT_SIGNIN_PER_ADDRESS_MIN = "1000";
const DATA = (process.env.QT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qt-people-")));
const people = await import("../lib/people.js");
const { start } = await import("../server.js");
let server, base;
const H = { "x-qt": "1", "Content-Type": "application/json" };
const jar = {}; // name -> cookie
const cookieFrom = (r) => (r.headers.get("set-cookie") || "").split(";")[0];
const as = (who, extra = {}) => ({ ...H, ...(jar[who] ? { Cookie: jar[who] } : {}), ...extra });
const get = (p, who) => fetch(`${base}${p}`, { headers: as(who), redirect: "manual" });
const send = (method, p, body, who) => fetch(`${base}${p}`, { method, headers: as(who), body: body === undefined ? undefined : JSON.stringify(body) });
// Signing in with a password you were given: no session yet, a ticket to choose their own with.
async function firstSignIn(name, given, own) {
  const r = await send("POST", "/api/login", { name, password: given });
  const j = await r.json();
  assert.equal(r.status, 200, j.error);
  assert.equal(j.mustChange, true, "a password you gave them is for this first sign-in only");
  assert.equal(r.headers.get("set-cookie"), null, "and doesn't sign them in by itself");
  const done = await send("POST", "/api/login/new-password", { ticket: j.ticket, password: own });
  const d = await done.json();
  assert.equal(done.status, 200, d.error);
  assert.match(d.recoveryCode, CODE);
  return { cookie: cookieFrom(done), res: done, code: d.recoveryCode, ticket: j.ticket };
}
const CODE = /^[2-9A-HJKMNP-Z]{4}(-[2-9A-HJKMNP-Z]{4}){3}$/;

before(async () => {
  const s = await start(0);
  server = s.server;
  base = `http://127.0.0.1:${s.port}`;
});
after(() => {
  server.closeAllConnections?.(); // a page fetched without reading its body would keep its connection open
  server.close();
});

test("passwords are kept only as hashes, and short ones are refused", () => {
  assert.throws(() => people.addPerson({ name: "Sam", password: "longenough" }), /your own name and password first/);
  assert.throws(() => people.setOwner({ name: "Me", password: "short" }), /at least 8/);
  people.setOwner({ name: "Me", password: "owner-pass-1" });
  const file = fs.readFileSync(path.join(DATA, "people.json"), "utf8");
  assert.doesNotMatch(file, /owner-pass-1/);
  assert.match(file, /"hash"/);
  assert.equal(people.signInNeeded(), false, "nobody signs in until someone else is added");
});

test("until someone is added, the app works with no sign-in", async () => {
  assert.equal((await get("/api/state")).status, 200);
  assert.equal((await get("/")).status, 200);
  const me = await (await get("/api/me")).json();
  assert.equal(me.owner, true);
  assert.equal(me.signInNeeded, false);
});

test("adding the first person turns sign-in on, and keeps the browser that added them signed in as you", async () => {
  const r = await send("POST", "/api/people", { name: "Sam", password: "guest-pass-1" });
  assert.equal(r.status, 200);
  jar.me = cookieFrom(r);
  assert.match(jar.me, /^qt_session=/);
  assert.equal(people.signInNeeded(), true);
  const me = await (await get("/api/me", "me")).json();
  assert.deepEqual([me.owner, me.name, me.signInNeeded], [true, "Me", true]);
  assert.equal((await send("POST", "/api/people", { name: "sam", password: "another-pass" }, "me")).status, 400, "names are unique");
});

test("without signing in: the sign-in page, and nothing else", async () => {
  const page = await get("/");
  assert.equal(page.status, 302);
  assert.equal(page.headers.get("location"), "/login.html");
  assert.equal((await get("/login.html")).status, 200);
  assert.equal((await get("/js/login.js")).status, 200);
  const api = await get("/api/state");
  assert.equal(api.status, 401);
  assert.equal((await api.json()).signIn, true);
  assert.equal((await get("/api/alerts")).status, 401);
  const h = await (await get("/api/health")).json();
  assert.equal(h.ok, true);
  assert.equal(h.root, undefined, "no folders or settings to anyone signed out");
  assert.equal((await get("/custom/my-indicator.js")).status, 302, "nor your own indicators' code");
  assert.deepEqual(await (await get("/api/peer/public")).json(), {});
});

test("a wrong password is refused, and five in a row lock that name for a while", async () => {
  for (let i = 0; i < 4; i++) assert.equal((await send("POST", "/api/login", { name: "Nobody", password: "wrong-wrong" })).status, 401);
  assert.equal((await send("POST", "/api/login", { name: "Nobody", password: "wrong-wrong" })).status, 401);
  const locked = await send("POST", "/api/login", { name: "Nobody", password: "wrong-wrong" });
  assert.equal(locked.status, 429);
  assert.match((await locked.json()).error, /Wait 15 minutes/);
});

test("a guest signs in and gets their own workspace, separate from yours", async () => {
  const { res: r, cookie } = await firstSignIn("SAM", "guest-pass-1", "sams-own-pass");
  assert.match(r.headers.get("set-cookie"), /HttpOnly; SameSite=Lax/);
  jar.sam = cookie;
  const me = await (await get("/api/me", "sam")).json();
  assert.deepEqual([me.owner, me.name], [false, "Sam"]);

  await send("PUT", "/api/state", { watchlists: { Main: ["CME:NQ1!"] } }, "me");
  assert.deepEqual(await (await get("/api/state", "sam")).json(), {}, "a new person starts from the built-in views");
  await send("PUT", "/api/state", { watchlists: { Sam: ["BINANCE:BTCUSDT"] }, savedAt: 5 }, "sam");
  assert.deepEqual((await (await get("/api/state", "sam")).json()).watchlists, { Sam: ["BINANCE:BTCUSDT"] });
  assert.deepEqual((await (await get("/api/state", "me")).json()).watchlists, { Main: ["CME:NQ1!"] }, "yours is untouched");
  assert.ok(fs.existsSync(path.join(DATA, "people", people.list().people[0].id, "state.json")));
  assert.equal((await (await get("/api/state/stamp", "sam")).json()).savedAt, 5);
});

test("each person's alerts are their own", async () => {
  const mine = await (await send("POST", "/api/alerts", { symbol: "BINANCE:BTCUSDT", tf: "1D", left: "close", op: ">", right: 1, message: "mine" }, "me")).json();
  const theirs = await (await send("POST", "/api/alerts", { symbol: "BINANCE:ETHUSDT", tf: "1D", left: "close", op: ">", right: 1, message: "theirs" }, "sam")).json();
  const ids = async (who) => (await (await get("/api/alerts", who)).json()).map((a) => a.id);
  assert.ok((await ids("me")).includes(mine.id));
  assert.ok(!(await ids("me")).includes(theirs.id));
  assert.deepEqual(await ids("sam"), [theirs.id]);
  await send("DELETE", `/api/alerts/${mine.id}`, undefined, "sam");
  assert.ok((await ids("me")).includes(mine.id), "a guest can't delete yours");
});

test("a guest can't reach your files, keys, sync folder, people list, or the code that runs on this PC", async () => {
  for (const [method, p, body] of [
    ["GET", "/api/sync"],
    ["POST", "/api/sync/save", {}],
    ["GET", "/api/people"],
    ["POST", "/api/people", { name: "X", password: "xxxxxxxxxx" }],
    ["GET", "/api/probe"],
    ["POST", "/api/custom", { name: "x", code: "export default {}" }],
    ["POST", "/api/import/bars?name=x.csv", {}],
    ["POST", "/api/shutdown", {}],
    ["GET", "/api/peer/workspace"],
    ["GET", "/api/update"],
    ["POST", "/api/update", {}],
    ["POST", "/api/update/auto", { on: false }],
    ["POST", "/api/update/undo", {}],
    ["POST", "/api/update/addon", {}],
  ]) {
    const r = method === "GET" ? await get(p, "sam") : await send(method, p, body, "sam");
    assert.equal(r.status, 403, `${method} ${p}`);
  }
  assert.equal((await get("/api/custom", "sam")).status, 200, "they can use your indicators");
  assert.equal((await get("/custom/not-there.js", "sam")).status, 404, "and load their code (this one isn't there)");
  // they don't see your bridge: only that they're a guest, the version running (to reload after
  // updates), which copy this is (PRI or PUB on the bridge button), and a stamp for the market hours
  const theirs = await (await get("/api/bridge", "sam")).json();
  assert.deepEqual(Object.keys(theirs).sort(), ["build", "copy", "guest", "hours"], "they don't see your bridge");
  assert.deepEqual(Object.keys(await (await get("/api/hours", "sam")).json()).sort(), ["live", "us"], "when markets are open is for everyone");
  assert.equal(theirs.copy, "pc");
  assert.deepEqual(await (await get("/api/peer/public", "sam")).json(), {}, "nor where your cloud copy is");
  assert.equal((await (await get("/api/health", "sam")).json()).providers, undefined);
});

test("every answer carries the browser protections, and no other site can show these pages inside its own", async () => {
  for (const p of ["/login.html", "/js/login.js", "/api/health", "/api/state", "/"]) {
    const r = await get(p);
    assert.equal(r.headers.get("x-frame-options"), "DENY", p);
    assert.equal(r.headers.get("x-content-type-options"), "nosniff", p);
    assert.equal(r.headers.get("referrer-policy"), "no-referrer", p);
  }
  assert.match((await get("/login.html")).headers.get("content-security-policy"), /frame-ancestors 'none'/);
});

test("one person's live-update connections are capped: the oldest makes way", async () => {
  const first = await fetch(`${base}/api/events`, { headers: as("sam") });
  const reader = first.body.getReader();
  await reader.read(); // the first line
  // each answer is kept: one nothing refers to can be collected and its connection closed
  // (Node.js 26 does), and then the cap is never reached
  const more = [];
  for (let i = 0; i < 24; i++) {
    const c = new AbortController();
    const res = await fetch(`${base}/api/events`, { headers: as("sam"), signal: c.signal });
    more.push({ c, res });
    assert.equal(res.status, 200);
  }
  const r = await Promise.race([reader.read(), new Promise((res) => setTimeout(() => res({ done: "still open" }), 3000))]);
  assert.equal(r.done, true, "the oldest was closed");
  for (const { c } of more) c.abort();
});

test("a flood of sign-in tries is slowed for everyone (each one costs the PC real work)", async () => {
  people._reset();
  process.env.QT_SIGNIN_PER_MIN = "3";
  try {
    for (let i = 0; i < 3; i++) assert.equal((await send("POST", "/api/login", { name: `made-up-${i}`, password: "whatever1" })).status, 401);
    const r = await send("POST", "/api/login", { name: "made-up-x", password: "whatever1" });
    assert.equal(r.status, 429);
    assert.match((await r.json()).error, /Too many sign-ins on this Quant Terminal right now/);
  } finally {
    process.env.QT_SIGNIN_PER_MIN = "1000";
    people._reset();
  }
});

test("a sign-in unused for 90 days stops working by itself", async () => {
  const token = people.startSession("owner");
  const req = { headers: { cookie: `qt_session=${token}` } };
  assert.ok(people.fromRequest(req));
  const file = path.join(DATA, "sessions.json");
  const others = fs.readFileSync(file, "utf8"); // the tests after this one stay signed in
  const real = Date.now;
  Date.now = () => real() + 91 * 24 * 3600 * 1000;
  try {
    assert.equal(people.fromRequest(req), null);
    people.startSession("owner"); // the next sign-in, by anyone, clears the old ones out of the file
    assert.equal(Object.keys(JSON.parse(fs.readFileSync(file, "utf8"))).length, 1);
  } finally {
    Date.now = real;
    fs.writeFileSync(file, others);
    people._reset();
  }
});

test("a guest's alert links go only to Discord, Telegram or Slack", async () => {
  const bad = await send("PUT", "/api/notify", { webhook: "http://127.0.0.1:9/steal" }, "sam");
  assert.equal(bad.status, 400);
  const ok = await send("PUT", "/api/notify", { webhook: "https://discord.com/api/webhooks/1/abc" }, "sam");
  assert.equal(ok.status, 200);
  assert.equal((await (await get("/api/notify", "me")).json()).webhook || "", "", "yours is separate");
});

test("this PC's own scripts get in with the local key", async () => {
  const { key } = JSON.parse(fs.readFileSync(path.join(DATA, "local-key.json"), "utf8"));
  const r = await fetch(`${base}/api/health`, { headers: { "x-qt-local": key } });
  assert.ok((await r.json()).root, "the full health, as the owner");
  assert.equal((await fetch(`${base}/api/health`, { headers: { "x-qt-local": "x".repeat(key.length) } }).then((x) => x.json())).root, undefined);
});

test("a new password signs them out everywhere; removing them stops their sign-in at once", async () => {
  const id = people.list().people[0].id;
  assert.equal((await send("PATCH", `/api/people/${id}`, { password: "new-guest-pass" }, "me")).status, 200);
  assert.equal((await get("/api/state", "sam")).status, 401);
  assert.equal((await send("POST", "/api/login", { name: "Sam", password: "sams-own-pass" })).status, 401, "their own one stops working");
  jar.sam = (await firstSignIn("Sam", "new-guest-pass", "sams-own-pass-2")).cookie;
  assert.equal((await get("/api/state", "sam")).status, 200);
  assert.equal((await send("DELETE", `/api/people/${id}`, undefined, "me")).status, 200);
  assert.equal((await get("/api/state", "sam")).status, 200, "with nobody else left, sign-in is off again");
  assert.equal(people.signInNeeded(), false);
});

test("signing out ends that device's session", async () => {
  await send("POST", "/api/people", { name: "Alex", password: "alex-given-1" }, "me");
  jar.alex = (await firstSignIn("Alex", "alex-given-1", "alex-pass-1")).cookie;
  assert.equal((await get("/api/me", "alex")).status, 200);
  await send("POST", "/api/logout", {}, "alex");
  assert.equal((await get("/api/me", "alex")).status, 401);
  assert.equal((await get("/api/me", "me")).status, 200, "your own session stays");
});

test("anyone can change their own password: their other devices sign in again, this one stays", async () => {
  jar.alex = cookieFrom(await send("POST", "/api/login", { name: "Alex", password: "alex-pass-1" }));
  jar.alexPhone = cookieFrom(await send("POST", "/api/login", { name: "Alex", password: "alex-pass-1" }));
  const wrong = await send("POST", "/api/me/password", { current: "not-it-at-all", password: "alex-pass-2" }, "alex");
  assert.equal(wrong.status, 401);
  assert.match((await wrong.json()).error, /isn't your current password/);
  assert.equal((await get("/api/me", "alex")).status, 200, "a wrong guess doesn't sign them out");
  assert.equal((await send("POST", "/api/me/password", { current: "alex-pass-1", password: "short" }, "alex")).status, 400);
  assert.equal((await send("POST", "/api/me/password", { current: "alex-pass-1", password: "alex-pass-2" }, "alex")).status, 200);
  assert.equal((await get("/api/me", "alex")).status, 200, "this device stays signed in");
  assert.equal((await get("/api/me", "alexPhone")).status, 401, "their other devices sign in again");
  assert.equal((await send("POST", "/api/login", { name: "Alex", password: "alex-pass-1" })).status, 401, "the old one stops working");
  assert.equal((await send("POST", "/api/login", { name: "Alex", password: "alex-pass-2" })).status, 200);
  assert.equal((await send("POST", "/api/me/password", { current: "x", password: "yyyyyyyyyy" })).status, 401, "not without signing in");
});

test("you change yours the same way, and five wrong guesses lock it like signing in", async () => {
  for (let i = 0; i < 4; i++) assert.equal((await send("POST", "/api/me/password", { current: "wrong-guess", password: "owner-pass-2" }, "me")).status, 401);
  assert.equal((await send("POST", "/api/me/password", { current: "wrong-guess", password: "owner-pass-2" }, "me")).status, 401);
  assert.equal((await send("POST", "/api/me/password", { current: "owner-pass-1", password: "owner-pass-2" }, "me")).status, 429, "locked for 15 minutes");
});

test("a forgotten password is set again at the PC (scripts/password.js), without the old one", async () => {
  const { key } = JSON.parse(fs.readFileSync(path.join(DATA, "local-key.json"), "utf8"));
  const local = { ...H, "x-qt-local": key };
  // what the script does while the app runs: through the app, with this PC's key
  const list = await (await fetch(`${base}/api/people`, { headers: local })).json();
  assert.equal((await fetch(`${base}/api/people/owner`, { method: "PUT", headers: local, body: JSON.stringify({ name: list.owner.name, password: "owner-pass-3" }) })).status, 200);
  assert.equal((await send("POST", "/api/login", { name: "Me", password: "owner-pass-3" })).status, 200, "and the lock from the wrong guesses is lifted");
  // and with the app off, straight to the data folder
  assert.equal(people.setPasswordAtPC("alex", "alex-pass-9").name, "Alex");
  assert.equal((await get("/api/me", "alex")).status, 401, "signed out everywhere");
  jar.alex = (await firstSignIn("Alex", "alex-pass-9", "alex-own-9")).cookie; // and they choose their own with it
  assert.throws(() => people.setPasswordAtPC("nobody", "whatever-123"), /No one called nobody/);
  assert.throws(() => people.setPasswordAtPC("", "short"), /at least 8/);
});

test("the password script won't run where it can't hide what you type", async () => {
  const { execFileSync } = await import("node:child_process");
  let out = "";
  try {
    execFileSync(process.execPath, [path.join(import.meta.dirname, "..", "scripts", "password.js")], { env: { ...process.env, QT_DATA_DIR: DATA }, stdio: ["pipe", "pipe", "pipe"], input: "" });
  } catch (e) {
    out = String(e.stdout);
  }
  assert.match(out, /Run this yourself in a terminal window/);
});

// ---------- forgotten passwords, without you ----------
test("someone you add chooses their own password at their first sign-in, and gets a recovery code", async () => {
  jar.me = cookieFrom(await send("POST", "/api/login", { name: "Me", password: "owner-pass-3" }));
  assert.equal((await send("POST", "/api/people", { name: "Kim", password: "kim-given-1" }, "me")).status, 200);
  assert.equal(people.list().people.find((x) => x.name === "Kim").waiting, true, "your People list shows they haven't yet");
  const r = await send("POST", "/api/login", { name: "kim", password: "kim-given-1" });
  const { ticket } = await r.json();
  assert.equal((await send("POST", "/api/login/new-password", { ticket, password: "kim-given-1" })).status, 400, "not the one they were given");
  assert.equal((await send("POST", "/api/login/new-password", { ticket, password: "short" })).status, 400);
  assert.equal((await send("POST", "/api/login/new-password", { ticket: "made-up", password: "kim-own-pass" })).status, 401);
  const done = await send("POST", "/api/login/new-password", { ticket, password: "kim-own-pass" });
  const { recoveryCode } = await done.json();
  assert.match(recoveryCode, CODE);
  jar.kim = cookieFrom(done);
  assert.equal((await get("/api/state", "kim")).status, 200);
  assert.equal((await send("POST", "/api/login/new-password", { ticket, password: "kim-own-pass-2" })).status, 401, "a ticket works once");
  assert.equal((await send("POST", "/api/login", { name: "Kim", password: "kim-given-1" })).status, 401, "the given one is gone");
  const again = await (await send("POST", "/api/login", { name: "Kim", password: "kim-own-pass" })).json();
  assert.equal(again.mustChange, undefined);
  assert.equal(again.recoveryCode, null, "the code is shown once, at the sign-in that made it");
  const file = fs.readFileSync(path.join(DATA, "people.json"), "utf8");
  assert.doesNotMatch(file, new RegExp(recoveryCode.replace(/-/g, "-?")), "only a hash of the code is kept");
  assert.equal((await (await get("/api/me", "kim")).json()).hasRecovery, true);
  assert.equal(people.list().people.find((x) => x.name === "Kim").hasRecovery, true);
  jar.kimCode = recoveryCode;
});

test("forgot the password: the recovery code sets a new one on the sign-in page, without you", async () => {
  const code = jar.kimCode;
  const wrong = await send("POST", "/api/login/recover", { name: "Kim", code: "AAAA-BBBB-CCCC-DDDD", password: "kim-new-pass" });
  assert.equal(wrong.status, 401);
  assert.match((await wrong.json()).error, /name and recovery code don't match/);
  assert.equal((await send("POST", "/api/login/recover", { name: "Nobody-at-all", code, password: "kim-new-pass" })).status, 401, "same answer for a name nobody has");
  // typed in small letters without the dashes, with a password that's too short: refused, and the code still works
  const loose = code.toLowerCase().replace(/-/g, " ");
  assert.equal((await send("POST", "/api/login/recover", { name: "kim", code: loose, password: "short" })).status, 400);
  const r = await send("POST", "/api/login/recover", { name: "kim", code: loose, password: "kim-new-pass" });
  const j = await r.json();
  assert.equal(r.status, 200, j.error);
  assert.match(j.recoveryCode, CODE);
  assert.notEqual(j.recoveryCode, code, "a new code: the old one is used up");
  assert.equal((await get("/api/me", "kim")).status, 401, "every device they were signed in on signs in again");
  jar.kim = cookieFrom(r);
  assert.equal((await get("/api/me", "kim")).status, 200, "this one is signed in");
  assert.equal((await send("POST", "/api/login/recover", { name: "Kim", code, password: "kim-other-pass" })).status, 401, "the old code is used up");
  assert.equal((await send("POST", "/api/login", { name: "Kim", password: "kim-own-pass" })).status, 401);
  assert.equal((await send("POST", "/api/login", { name: "Kim", password: "kim-new-pass" })).status, 200);
  jar.kimCode = j.recoveryCode;
});

test("wrong recovery codes lock the name like wrong passwords", async () => {
  for (let i = 0; i < 5; i++) assert.equal((await send("POST", "/api/login/recover", { name: "Kim", code: `WRNG-${i}${i}${i}${i}-CODE-AAAA`, password: "kim-new-pass" })).status, 401);
  const locked = await send("POST", "/api/login/recover", { name: "Kim", code: jar.kimCode, password: "kim-new-pass-2" });
  assert.equal(locked.status, 429, "even the right code waits out the lock");
  people._reset(); // (the 15 minutes, passed)
});

test("you get a recovery code too, and make a new one in Settings > You with your password", async () => {
  assert.equal(people.list().owner.hasRecovery, true, "made at your first sign-in since codes came in");
  const next = await send("POST", "/api/login", { name: "Me", password: "owner-pass-3" });
  assert.equal((await next.json()).recoveryCode, null, "and shown only that once");
  jar.me = cookieFrom(next);
  assert.equal((await (await get("/api/me", "me")).json()).hasRecovery, true);
  assert.equal((await send("POST", "/api/me/recovery", { password: "not-mine-at-all" }, "me")).status, 401);
  const first = await (await send("POST", "/api/me/recovery", { password: "owner-pass-3" }, "me")).json();
  const second = await (await send("POST", "/api/me/recovery", { password: "owner-pass-3" }, "me")).json();
  assert.match(first.recoveryCode, CODE);
  assert.match(second.recoveryCode, CODE);
  assert.equal((await send("POST", "/api/login/recover", { name: "Me", code: first.recoveryCode, password: "owner-pass-4" })).status, 401, "a new code stops the old one");
  const back = await send("POST", "/api/login/recover", { name: "Me", code: second.recoveryCode, password: "owner-pass-4" });
  assert.equal(back.status, 200);
  assert.equal((await send("POST", "/api/me/recovery", { password: "owner-pass-4" })).status, 401, "not without signing in");
});

test("a password you give someone again is for their next sign-in only", async () => {
  const kim = people.list().people.find((x) => x.name === "Kim");
  jar.me = cookieFrom(await send("POST", "/api/login", { name: "Me", password: "owner-pass-4" }));
  assert.equal((await send("PATCH", `/api/people/${kim.id}`, { password: "kim-given-2" }, "me")).status, 200);
  assert.equal(people.list().people.find((x) => x.name === "Kim").waiting, true);
  await firstSignIn("Kim", "kim-given-2", "kim-own-3");
});
