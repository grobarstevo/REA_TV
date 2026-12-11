// The PC answers on the home Wi-Fi (HOST 0.0.0.0) so the phone can reach it without Tailscale. A
// device on the Wi-Fi always signs in, even before you add anyone: anyone on the Wi-Fi can reach
// the app. This PC itself (and Tailscale, which passes requests on from this PC) works as before.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

process.env.QT_OFFLINE = "1";
process.env.QT_SIGNIN_PER_MIN = "1000";
process.env.QT_SIGNIN_PER_ADDRESS_MIN = "1000";
process.env.HOST = "0.0.0.0";
process.env.QT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qt-wifi-"));
const people = await import("../lib/people.js");
const { start } = await import("../server.js");

// this PC's own address on the network, as a phone on the Wi-Fi would use it
const lan = Object.values(os.networkInterfaces())
  .flat()
  .find((i) => i && i.family === "IPv4" && !i.internal)?.address;
let server, port;
const H = { "x-qt": "1", "Content-Type": "application/json" };
const at = (host, p, opts = {}) => fetch(`http://${host}:${port}${p}`, { redirect: "manual", ...opts, headers: { ...H, ...(opts.headers || {}) } });

before(async () => {
  ({ server, port } = await start(0));
});
after(() => {
  server.closeAllConnections?.(); // a page fetched without reading its body would keep its connection open
  server.close();
});

test("on this PC, nobody signs in until you add a person, as before", async () => {
  const r = await at("127.0.0.1", "/api/me");
  assert.equal(r.status, 200);
  assert.equal((await r.json()).owner, true);
  // the running version, so open pages reload themselves after an update
  const b = await (await at("127.0.0.1", "/api/bridge")).json();
  assert.ok(b.build === null || /^[0-9a-f]{7,}$/.test(b.build), String(b.build));
});

test("from the Wi-Fi, a device signs in first, even with nobody added", { skip: !lan && "no network address here" }, async () => {
  assert.equal(people.signInNeeded(), false, "nobody added");
  assert.equal((await at(lan, "/api/me")).status, 401);
  assert.equal((await at(lan, "/api/state")).status, 401);
  const page = await at(lan, "/");
  assert.equal(page.status, 302);
  assert.equal(page.headers.get("location"), "/login.html");
  assert.equal((await at(lan, "/api/health")).status, 200, "the health check stays open");
  assert.equal((await at(lan, "/login.html")).status, 200);
});

test("with no sign-in set up yet, the Wi-Fi device is told to set one at the PC", { skip: !lan && "no network address here" }, async () => {
  const r = await at(lan, "/api/login", { method: "POST", body: JSON.stringify({ name: "Me", password: "whatever-it-is" }) });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /At the PC, open Settings > People and sign-in/);
});

test("once you have a sign-in, the Wi-Fi device signs in with it and is you", { skip: !lan && "no network address here" }, async () => {
  people.setOwner({ name: "Owner", password: "made-up-test-pass" });
  const wrong = await at(lan, "/api/login", { method: "POST", body: JSON.stringify({ name: "Owner", password: "not-the-password" }) });
  assert.equal(wrong.status, 401);
  const r = await at(lan, "/api/login", { method: "POST", body: JSON.stringify({ name: "Owner", password: "made-up-test-pass" }) });
  assert.equal(r.status, 200);
  const cookie = (r.headers.get("set-cookie") || "").split(";")[0];
  assert.match(cookie, /^qt_session=/);
  const me = await at(lan, "/api/me", { headers: { Cookie: cookie } });
  assert.equal(me.status, 200);
  assert.equal((await me.json()).owner, true);
  assert.equal((await at(lan, "/api/state", { headers: { Cookie: cookie } })).status, 200);
  // and this PC still needs nothing
  assert.equal((await at("127.0.0.1", "/api/state")).status, 200);
});
