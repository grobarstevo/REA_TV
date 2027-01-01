// The public link (Tailscale Funnel, or any tunnel on this PC): requests it passes on look like they
// come from this PC, so they must never get this PC's no-sign-in treatment. Friends sign in; wrong
// guesses lock out the one guessing, not the friend; and even the owner can't change what runs on
// the PC through it.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

process.env.QT_OFFLINE = "1";
process.env.QT_SIGNIN_PER_MIN = "1000";
process.env.QT_SIGNIN_PER_ADDRESS_MIN = "1000";
process.env.HOST = "127.0.0.1";
process.env.QT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qt-public-"));
const people = await import("../lib/people.js");
const { start, clientAddress, fromInternet, overTailscale } = await import("../server.js");

let server, base;
const H = { "x-qt": "1", "Content-Type": "application/json" };
// what Tailscale Funnel adds to a request from someone on the internet
const funnel = (ip) => ({ "Tailscale-Funnel-Request": "?1", "X-Forwarded-For": ip, "X-Forwarded-Proto": "https" });
// what Tailscale adds for one of your own devices on your tailnet
const tailnet = (ip) => ({ "Tailscale-User-Login": "me@example.com", "X-Forwarded-For": ip, "X-Forwarded-Proto": "https" });
const call = (method, p, { body, headers = {}, cookie } = {}) =>
  fetch(`${base}${p}`, { method, redirect: "manual", headers: { ...H, ...headers, ...(cookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
const cookieOf = (token) => people.cookieHeader(token).split(";")[0];
const login = (name, password, headers) => call("POST", "/api/login", { body: { name, password }, headers });

before(async () => {
  ({ server } = await start(0).then((s) => ((base = `http://127.0.0.1:${s.port}`), s)));
});
after(() => {
  server.closeAllConnections?.(); // a page fetched without reading its body would keep its connection open
  server.close();
});

test("where a request came from: the address the proxy added last, never one the visitor wrote", () => {
  const req = (remoteAddress, headers = {}) => ({ socket: { remoteAddress }, headers });
  assert.equal(clientAddress(req("127.0.0.1")), "127.0.0.1");
  assert.equal(clientAddress(req("::ffff:192.168.1.20")), "192.168.1.20", "a Wi-Fi device: its own address");
  assert.equal(clientAddress(req("127.0.0.1", { "x-forwarded-for": "203.0.113.9" })), "203.0.113.9");
  assert.equal(clientAddress(req("127.0.0.1", { "x-forwarded-for": "1.1.1.1, 203.0.113.9" })), "203.0.113.9", "the first is whatever they sent");
  assert.equal(clientAddress(req("192.168.1.20", { "x-forwarded-for": "1.1.1.1" })), "192.168.1.20", "only a proxy on this PC is believed");
  assert.equal(clientAddress(req("127.0.0.1", { "tailscale-funnel-request": "?1", "x-forwarded-for": "203.0.113.9", "cf-connecting-ip": "1.2.3.4" })), "203.0.113.9", "behind Tailscale, a CF-Connecting-IP is the visitor's own");
  assert.equal(clientAddress(req("127.0.0.1", { "cf-connecting-ip": "203.0.113.7" })), "203.0.113.7", "Cloudflare's own tunnel");
  assert.equal(fromInternet(req("127.0.0.1", { "tailscale-funnel-request": "?1", "x-forwarded-for": "203.0.113.9" })), true);
  assert.equal(fromInternet(req("127.0.0.1", { "x-forwarded-for": "203.0.113.9" })), true, "any other tunnel");
  assert.equal(fromInternet(req("127.0.0.1", { "tailscale-user-login": "me@example.com", "x-forwarded-for": "100.64.0.2" })), false, "your own tailnet device");
  assert.equal(fromInternet(req("127.0.0.1")), false, "this PC's own browser");
  assert.equal(fromInternet(req("192.168.1.20", { "tailscale-funnel-request": "?1" })), false, "a Wi-Fi device can't claim it");
  // whether the page can count on the private links opening on that device
  assert.equal(overTailscale(req("127.0.0.1", { "tailscale-user-login": "me@example.com", "x-forwarded-for": "100.64.0.2" })), true);
  for (const a of ["100.101.2.3", "100.127.255.1", "fd7a:115c:a1e0::5"]) assert.equal(overTailscale(req("127.0.0.1", { "x-forwarded-for": a })), true, a);
  assert.equal(overTailscale(req("127.0.0.1", { "tailscale-funnel-request": "?1", "x-forwarded-for": "203.0.113.9" })), false);
  assert.equal(overTailscale(req("127.0.0.1", { host: "qt-cloud.tail1234.ts.net", "x-forwarded-for": "100.20.0.2" })), false, "the public link, from an address that isn't Tailscale's");
  assert.equal(overTailscale(req("127.0.0.1", { "cf-connecting-ip": "203.0.113.9" })), null, "another tunnel: can't be told");
  assert.equal(overTailscale(req("127.0.0.1")), null);
});

test("before anyone is added, the public link still signs in (this PC itself doesn't)", async () => {
  assert.equal((await call("GET", "/api/state")).status, 200, "this PC: no sign-in yet");
  const r = await call("GET", "/api/state", { headers: funnel("203.0.113.9") });
  assert.equal(r.status, 401);
  assert.equal((await call("GET", "/", { headers: funnel("203.0.113.9") })).headers.get("location"), "/login.html");
  assert.equal((await call("GET", "/api/state", { headers: tailnet("100.64.0.2") })).status, 401, "your own devices through Tailscale sign in once too");
  assert.equal((await call("GET", "/login.html", { headers: funnel("203.0.113.9") })).status, 200, "the sign-in page opens");
  // and with no sign-in set up, it says so instead of letting anyone in
  const no = await login("anyone", "whatever1", funnel("203.0.113.9"));
  assert.equal(no.status, 400);
  assert.match((await no.json()).error, /No sign-in is set up yet/);
});

test("a stranger guessing at a friend's name locks only themselves out", async () => {
  people._reset();
  people.setOwner({ name: "Me", password: "owner-pass-1" });
  people.addPerson({ name: "Ana", password: "given-pass-1" });
  for (let i = 0; i < 5; i++) assert.equal((await login("Ana", `wrong-${i}-x`, funnel("203.0.113.9"))).status, 401);
  const locked = await login("Ana", "given-pass-1", funnel("203.0.113.9"));
  assert.equal(locked.status, 429, "the guesser waits 15 minutes");
  // writing a different first address doesn't get round it
  assert.equal((await login("Ana", "given-pass-1", funnel("198.51.100.1, 203.0.113.9"))).status, 429);
  const ana = await login("Ana", "given-pass-1", funnel("198.51.100.7"));
  assert.equal(ana.status, 200, "Ana, from her own phone, gets in");
  assert.equal((await ana.json()).mustChange, true);
});

test("guesses at a name from many addresses lock it on the public link after 25, never at home", async () => {
  people._reset();
  for (let i = 0; i < 25; i++) assert.equal((await login("Me", "wrong-pass-x", funnel(`203.0.113.${i + 10}`))).status, 401);
  assert.equal((await login("Me", "owner-pass-1", funnel("198.51.100.7"))).status, 429, "locked over the link");
  assert.equal((await login("Me", "owner-pass-1", tailnet("100.64.0.5"))).status, 200, "your own devices still get in");
  assert.equal((await login("Me", "owner-pass-1")).status, 200, "and so does this PC");
  people._reset();
});

test("a made-up address can't dodge the per-address limit over the public link", async () => {
  people._reset();
  for (let i = 0; i < 5; i++) assert.equal((await login("Ana", "wrong-pass-x", { ...funnel("203.0.113.9"), "CF-Connecting-IP": `10.9.9.${i}`, "X-Real-IP": `10.8.8.${i}` })).status, 401);
  assert.equal((await login("Ana", "wrong-pass-x", { ...funnel("203.0.113.9"), "CF-Connecting-IP": "10.9.9.99" })).status, 429, "still the same stranger");
  people._reset();
});

test("one address hammering the sign-in page can't keep everyone else out", async () => {
  people._reset();
  process.env.QT_SIGNIN_PER_ADDRESS_MIN = "3";
  try {
    for (let i = 0; i < 3; i++) assert.equal((await login(`made-up-${i}`, "whatever1", funnel("203.0.113.9"))).status, 401);
    const r = await login("made-up-x", "whatever1", funnel("203.0.113.9"));
    assert.equal(r.status, 429);
    assert.match((await r.json()).error, /Too many sign-in tries from here/);
    assert.equal((await login("Me", "owner-pass-1", funnel("198.51.100.7"))).status, 200, "the owner, elsewhere, still signs in");
  } finally {
    process.env.QT_SIGNIN_PER_ADDRESS_MIN = "1000";
    people._reset();
  }
});

test("over the public link, even the owner can't change what runs on the PC", async () => {
  const owner = cookieOf(people.startSession("owner"));
  const viaLink = { cookie: owner, headers: funnel("198.51.100.7") };
  for (const [method, p] of [
    ["POST", "/api/custom"],
    ["DELETE", "/api/custom/evil.js"],
    ["PUT", "/api/sync"],
    ["POST", "/api/shutdown"],
  ]) {
    const r = await call(method, p, { ...viaLink, body: {} });
    assert.equal(r.status, 403, `${method} ${p}`);
    assert.match((await r.json()).error, /public link/);
  }
  // reading is fine, and so is the rest of being the owner
  assert.equal((await call("GET", "/api/custom", viaLink)).status, 200);
  assert.equal((await call("GET", "/api/people", viaLink)).status, 200);
  // on the Wi-Fi or your own Tailscale it's allowed as before (the request goes on to its own checks)
  const own = await call("POST", "/api/custom", { cookie: owner, headers: tailnet("100.64.0.2"), body: {} });
  assert.notEqual(own.status, 403);
});

test("updates from a file, the machines' ticks and Tailscale's Reconnect: never over the public link, nor for a friend", async () => {
  const cookie = cookieOf(people.startSession("owner"));
  const ana = cookieOf(people.startSession(people.list().people.find((p) => p.name === "Ana").id));
  const all = [["POST", "/api/machines"], ["POST", "/api/tailscale"], ["POST", "/api/update/file"], ["DELETE", "/api/update/file"], ["POST", "/api/update/file/install"]];
  for (const [method, p] of all) {
    const body = method === "POST" ? {} : undefined;
    const net = await call(method, p, { body, cookie, headers: funnel("203.0.113.9") });
    assert.equal(net.status, 403, `${method} ${p} over the public link`);
    assert.match((await net.json()).error, /can't be done over the public link/);
    assert.equal((await call(method, p, { body, cookie: ana, headers: tailnet("100.64.0.3") })).status, 403, `${method} ${p} by a friend`);
    assert.equal((await call(method, p, { body, headers: tailnet("100.64.0.4") })).status, 401, `${method} ${p} signed out`);
  }
  for (const p of ["/api/machines", "/api/tailscale"]) assert.equal((await call("GET", p, { cookie: ana, headers: tailnet("100.64.0.3") })).status, 403);
  // you, on your own private link: it gets to the route, and what's wrong is said in its own words
  const mine = await call("POST", "/api/update/file/install", { body: {}, cookie, headers: tailnet("100.64.0.2") });
  assert.equal(mine.status, 400);
  assert.equal((await mine.json()).error, "Choose an update file first.");
  const st = await (await call("GET", "/api/update", { cookie, headers: tailnet("100.64.0.2") })).json();
  assert.equal(st.canFile, true);
  const far = await (await call("GET", "/api/update", { cookie, headers: funnel("203.0.113.9") })).json();
  assert.equal(far.canFile, undefined, "the page has no file button on the public link");
});

test("the sign-in cookie through the public link stays on HTTPS", async () => {
  people._reset();
  const r = await login("Me", "owner-pass-1", funnel("198.51.100.7"));
  assert.equal(r.status, 200);
  assert.match(r.headers.get("set-cookie") || "", /; Secure/);
});
