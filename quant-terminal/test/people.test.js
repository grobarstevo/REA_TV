// Sign-in and people: nobody signs in until you add someone; after that each person has their own
// workspace and alerts, never your live data, files, sync folder or settings, and this PC's own
// scripts get in with the local key.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

process.env.QT_OFFLINE = "1";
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

before(async () => {
  const s = await start(39000 + Math.floor(Math.random() * 1000));
  server = s.server;
  base = `http://127.0.0.1:${s.port}`;
});
after(() => server.close());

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
  const r = await send("POST", "/api/login", { name: "SAM", password: "guest-pass-1" });
  assert.equal(r.status, 200);
  assert.match(r.headers.get("set-cookie"), /HttpOnly; SameSite=Lax/);
  jar.sam = cookieFrom(r);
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
  ]) {
    const r = method === "GET" ? await get(p, "sam") : await send(method, p, body, "sam");
    assert.equal(r.status, 403, `${method} ${p}`);
  }
  assert.equal((await get("/api/custom", "sam")).status, 200, "they can use your indicators");
  assert.deepEqual(await (await get("/api/bridge", "sam")).json(), { guest: true }, "they don't see your bridge");
  assert.deepEqual(await (await get("/api/peer/public", "sam")).json(), {}, "nor where your cloud copy is");
  assert.equal((await (await get("/api/health", "sam")).json()).providers, undefined);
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
  const r = await send("POST", "/api/login", { name: "Sam", password: "new-guest-pass" });
  jar.sam = cookieFrom(r);
  assert.equal((await get("/api/state", "sam")).status, 200);
  assert.equal((await send("DELETE", `/api/people/${id}`, undefined, "me")).status, 200);
  assert.equal((await get("/api/state", "sam")).status, 200, "with nobody else left, sign-in is off again");
  assert.equal(people.signInNeeded(), false);
});

test("signing out ends that device's session", async () => {
  await send("POST", "/api/people", { name: "Alex", password: "alex-pass-1" }, "me");
  jar.alex = cookieFrom(await send("POST", "/api/login", { name: "Alex", password: "alex-pass-1" }));
  assert.equal((await get("/api/me", "alex")).status, 200);
  await send("POST", "/api/logout", {}, "alex");
  assert.equal((await get("/api/me", "alex")).status, 401);
  assert.equal((await get("/api/me", "me")).status, 200, "your own session stays");
});
