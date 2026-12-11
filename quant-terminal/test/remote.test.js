// Remote access through Tailscale: the app answers your own Tailscale name (data/remote.json) and
// nothing else, changes from the phone are accepted only from that HTTPS page with the app header,
// and the files a phone needs to install the app are served.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";

process.env.QT_OFFLINE = "1";
process.env.QT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qt-remote-"));
fs.writeFileSync(path.join(process.env.QT_DATA_DIR, "remote.json"), JSON.stringify({ hosts: ["Trading-PC.tail1234.ts.net.", "evil.example.com"] }));
const { start } = await import("../server.js");
let server, port;
before(async () => {
  const s = await start(0);
  server = s.server;
  port = s.port;
});
after(() => {
  server.closeAllConnections?.(); // a page fetched without reading its body would keep its connection open
  server.close();
});

const req = (pathname, { method = "GET", headers = {}, body } = {}) =>
  new Promise((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, path: pathname, method, headers }, (res) => {
      let data = "";
      res.on("data", (d) => (data += d));
      res.on("end", () => resolve({ status: res.statusCode, type: res.headers["content-type"], data }));
    });
    r.on("error", reject);
    if (body) r.write(body);
    r.end();
  });
const TS = "trading-pc.tail1234.ts.net";

test("your Tailscale name gets the app; other names don't, even if listed", async () => {
  assert.equal((await req("/", { headers: { Host: TS } })).status, 200);
  assert.equal((await req("/api/health", { headers: { Host: TS } })).status, 200);
  assert.equal((await req("/", { headers: { Host: "evil.example.com" } })).status, 403, "only .ts.net names count");
  assert.equal((await req("/", { headers: { Host: "other-pc.tail1234.ts.net" } })).status, 403);
});

test("changes from the phone need the app header and the HTTPS Tailscale page", async () => {
  const H = { "Content-Type": "application/json", "x-qt": "1" };
  const put = (headers) => req("/api/state", { method: "PUT", headers: { ...H, ...headers }, body: "{}" });
  // tailscale serve can pass the request on as 127.0.0.1: the page's own Tailscale name still counts.
  assert.equal((await put({ Host: `127.0.0.1:${port}`, Origin: `https://${TS}` })).status, 200);
  assert.equal((await put({ Host: TS, Origin: `https://${TS}` })).status, 200);
  assert.equal((await put({ Host: `127.0.0.1:${port}`, Origin: `http://${TS}` })).status, 403, "HTTPS only");
  assert.equal((await put({ Host: `127.0.0.1:${port}`, Origin: "https://evil.example.com" })).status, 403);
  const noHeader = await req("/api/state", { method: "PUT", headers: { "Content-Type": "application/json", Host: TS, Origin: `https://${TS}` }, body: "{}" });
  assert.equal(noHeader.status, 403);
});

test("the phone can install it: app details, icons, service worker and the can't-reach page", async () => {
  const m = await req("/manifest.webmanifest");
  assert.equal(m.status, 200);
  assert.match(m.type, /manifest\+json/);
  const manifest = JSON.parse(m.data);
  assert.equal(manifest.display, "standalone");
  for (const icon of manifest.icons) assert.equal((await req(icon.src)).status, 200, icon.src);
  assert.equal((await req("/sw.js")).status, 200);
  assert.match((await req("/offline.html")).data, /Can't reach your PC/);
  assert.match((await req("/")).data, /rel="manifest"/);
});

test("the public link is on only when said so, and only with a Tailscale name to open it on", async () => {
  const R = await import("../lib/remote.js");
  const was = fs.readFileSync(R.REMOTE_FILE, "utf8");
  try {
    assert.equal(R.remotePublic(), false, "a file without it: off");
    R.setRemoteHosts(["trading-pc.tail1234.ts.net"], { public: true });
    assert.equal(R.remotePublic(), true);
    assert.deepEqual(JSON.parse(fs.readFileSync(R.REMOTE_FILE, "utf8")), { hosts: ["trading-pc.tail1234.ts.net"], public: true });
    R.setRemoteHosts(["trading-pc.tail1234.ts.net"]);
    assert.equal(R.remotePublic(), false, "setup (private) turns it off");
    fs.writeFileSync(R.REMOTE_FILE, JSON.stringify({ hosts: ["evil.example.com"], public: true }));
    assert.equal(R.remotePublic(), false, "no Tailscale name: nothing to be public on");
  } finally {
    fs.writeFileSync(R.REMOTE_FILE, was);
  }
});

test("a change saved within the same instant as the last is still seen (Windows file times move in ~15 ms steps)", async () => {
  const R = await import("../lib/remote.js");
  const was = fs.readFileSync(R.REMOTE_FILE, "utf8");
  // both saves get the very same file time, as two saves close together can on Windows
  const same = new Date(Math.floor(Date.now() / 1000) * 1000);
  const save = (o) => {
    fs.writeFileSync(R.REMOTE_FILE, JSON.stringify(o));
    fs.utimesSync(R.REMOTE_FILE, same, same);
  };
  try {
    save({ hosts: ["trading-pc.tail1234.ts.net"], public: true });
    assert.equal(R.remotePublic(), true);
    save({ hosts: ["trading-pc.tail1234.ts.net"], public: false });
    assert.equal(R.remotePublic(), false);
  } finally {
    fs.writeFileSync(R.REMOTE_FILE, was);
  }
});
