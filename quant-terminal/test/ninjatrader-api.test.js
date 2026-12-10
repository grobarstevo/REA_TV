// The no-bridge test (scripts/ninjatrader-api.js) against a pretend NinjaTrader API on this
// machine: the sign-in, the market-data socket's frames and heartbeat, price, order book and chart
// bars, and the cases that must stop at once: a wrong password (one try only), the sign-in pause,
// and another app holding the market-data connection. The password never shows in the output.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import crypto from "node:crypto";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { frontContract } from "../lib/feeds.js";

const here = path.dirname(fileURLToPath(import.meta.url));
// NQ's front month on the day the tests run (it rolls a week before each quarter's expiry)
const FRONT = frontContract("NQ");
const SCRIPT = path.join(here, "..", "scripts", "ninjatrader-api.js");
const PASSWORD = "pa55-word-NOT-for-output";
const SECRET = "secret-NOT-for-output";

let mode = "ok"; // ok | wrong | ticket | quota | nodata
const signIns = [];
const frames = [];

// a WebSocket server in a few lines: text frames only, which is all the API sends
function wsSend(sock, text) {
  if (sock.destroyed) return;
  const data = Buffer.from(text);
  const head = data.length < 126 ? Buffer.from([0x81, data.length]) : Buffer.from([0x81, 126, data.length >> 8, data.length & 255]);
  sock.write(Buffer.concat([head, data]));
}
function wsFrames(onText) {
  let buf = Buffer.alloc(0);
  return (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      if (buf.length < 2) return;
      const op = buf[0] & 15;
      let len = buf[1] & 127,
        at = 2;
      if (len === 126) (len = buf.readUInt16BE(2)), (at = 4);
      else if (len === 127) (len = Number(buf.readBigUInt64BE(2))), (at = 10);
      if (buf.length < at + 4 + len) return;
      const mask = buf.subarray(at, at + 4);
      const data = Buffer.from(buf.subarray(at + 4, at + 4 + len)).map((b, i) => b ^ mask[i % 4]);
      buf = buf.subarray(at + 4 + len);
      if (op === 1) onText(data.toString());
      if (op === 8) return onText(null);
    }
  };
}

const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    if (req.url !== "/v1/auth/accesstokenrequest") return res.writeHead(404).end();
    const j = JSON.parse(body);
    signIns.push(j);
    const send = (o) => res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(o));
    if (mode === "wrong") return send({ errorText: "Incorrect username or password. Please try again." });
    if (mode === "ticket" && !j["p-ticket"]) return send({ "p-ticket": "tkt-1", "p-time": 1, "p-captcha": false });
    send({ accessToken: "rest-token", mdAccessToken: "md-token", expirationTime: "2026-12-04T00:00:00Z", userId: 7, hasLive: true, hasMarketData: mode !== "nodata" });
  });
});
server.on("upgrade", (req, sock) => {
  const accept = crypto.createHash("sha1").update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
  sock.on("error", () => {}); // the script hangs up as it finishes
  sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  wsSend(sock, "o");
  sock.on(
    "data",
    wsFrames((text) => {
      if (text == null || sock.shut) return sock.end();
      frames.push(text);
      if (text === "[]") return;
      const [endpoint, id, , body] = text.split("\n");
      const reply = (o) => wsSend(sock, `a${JSON.stringify([{ s: 200, i: Number(id), ...o }])}`);
      const event = (o) => wsSend(sock, `a${JSON.stringify([o])}`);
      if (endpoint === "authorize") {
        if (body !== "md-token") return reply({ s: 401 });
        reply({});
        if (mode === "quota") {
          sock.shut = true; // the real API answers nothing more after this
          event({ e: "shutdown", d: { reasonCode: "ConnectionQuotaReached" } });
          wsSend(sock, 'c[1000,"ConnectionQuotaReached"]');
          setTimeout(() => sock.end(), 50);
        }
        return;
      }
      const { symbol } = JSON.parse(body || "{}");
      if (endpoint === "md/subscribeQuote") {
        reply({ d: {} });
        event({ e: "md", d: { quotes: [{ timestamp: "2026-12-03T15:00:00Z", contractId: 1, entries: { Trade: { price: 21443.75, size: 2 }, Bid: { price: 21443.5, size: 9 }, Offer: { price: 21443.75, size: 4 }, HighPrice: { price: 21497.75 }, LowPrice: { price: 21309 } } }] } });
      } else if (endpoint === "md/subscribeDOM") {
        reply({ d: {} });
        const lv = (p, k) => Array.from({ length: 10 }, (_, i) => ({ price: p + k * i * 0.25, size: 5 + i }));
        event({ e: "md", d: { doms: [{ contractId: 1, timestamp: "2026-12-03T15:00:00Z", bids: lv(21443.5, -1), offers: lv(21443.75, 1) }] } });
      } else if (endpoint === "md/getChart") {
        assert.equal(symbol, FRONT);
        reply({ d: { historicalId: 11, realtimeId: 12 } });
        const bars = Array.from({ length: 10 }, (_, i) => ({ timestamp: `2026-12-03T14:${50 + i}:00Z`, open: 21440, high: 21445, low: 21438, close: 21443, upVolume: 30, downVolume: 20 }));
        event({ e: "chart", d: { charts: [{ id: 11, td: 20261203, bars }] } });
        event({ e: "chart", d: { charts: [{ id: 11, eoh: true }] } });
      } else reply({ d: {} });
    }),
  );
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const port = server.address().port;
const sockets = new Set();
server.on("connection", (c) => (sockets.add(c), c.on("close", () => sockets.delete(c))));
after(() => {
  for (const c of sockets) c.destroy();
  server.close();
});

function run(answers, arg = "NQ") {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [SCRIPT, "test", arg], {
      env: { ...process.env, QT_TV_REST: `http://127.0.0.1:${port}/v1`, QT_TV_MD: `ws://127.0.0.1:${port}/v1/websocket`, QT_TV_WAIT_MS: "2000" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    p.stdin.end(answers.join("\n") + "\n");
    p.on("exit", (code) => resolve({ code, out }));
  });
}
const ANSWERS = ["me@example", PASSWORD, "1234", SECRET, ""];

test("live price, order book and chart bars through the API, with no bridge", { skip: typeof WebSocket !== "function" && "needs Node 22+" }, async () => {
  mode = "ok";
  signIns.length = frames.length = 0;
  const r = await run(ANSWERS);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /1\. Price: LIVE\. Last 21,443\.75/);
  assert.match(r.out, /2\. Order book \(Level 2\): LIVE\. 10 bid levels, 10 ask levels/);
  assert.match(r.out, /3\. Chart bars: YES\. 10 one-minute bars/);
  assert.match(r.out, /RESULT: LIVE DATA WORKS through the API, order book included/);
  // what NinjaTrader was sent: the sign-in as its docs ask, a fixed device name, the front month
  assert.equal(signIns.length, 1);
  const s = signIns[0];
  assert.equal(s.name, "me@example");
  assert.equal(s.password, PASSWORD);
  assert.equal(s.cid, 1234);
  assert.equal(s.sec, SECRET);
  assert.equal(s.appId, "Quant Terminal");
  assert.match(s.deviceId, /^quant-terminal-[0-9a-f]{24}$/);
  assert.ok(frames.some((f) => f.startsWith("md/subscribeQuote\n") && f.endsWith(`{"symbol":"${FRONT}"}`)));
  // the password and secret never show
  assert.ok(!r.out.includes(PASSWORD) && !r.out.includes(SECRET));
});

test("a wrong password stops after one try, with the warning about the lock", { skip: typeof WebSocket !== "function" && "needs Node 22+" }, async () => {
  mode = "wrong";
  signIns.length = 0;
  const r = await run(ANSWERS);
  assert.equal(r.code, 1);
  assert.equal(signIns.length, 1, "never tried twice");
  assert.match(r.out, /Sign-in didn't work: Incorrect username or password/);
  assert.match(r.out, /lock API sign-ins for about an hour/);
  assert.ok(!r.out.includes(PASSWORD));
});

test("when NinjaTrader asks the sign-in to wait, it waits once and sends the ticket back", { skip: typeof WebSocket !== "function" && "needs Node 22+" }, async () => {
  mode = "ticket";
  signIns.length = 0;
  const r = await run(ANSWERS);
  assert.equal(r.code, 0, r.out);
  assert.equal(signIns.length, 2);
  assert.equal(signIns[1]["p-ticket"], "tkt-1");
  assert.match(r.out, /asks to wait 1 seconds/);
});

test("another app holding the market-data connection is named, not a mystery", { skip: typeof WebSocket !== "function" && "needs Node 22+" }, async () => {
  mode = "quota";
  const r = await run(ANSWERS);
  assert.equal(r.code, 1);
  assert.match(r.out, /another app already holds this account's market-data connection/);
  assert.match(r.out, /RESULT: NO LIVE DATA/);
});

test("nothing is sent when an answer is missing, or the symbol is unknown", async () => {
  mode = "ok";
  signIns.length = 0;
  let r = await run(["me@example", "", "1234", SECRET, ""]);
  assert.equal(r.code, 1);
  assert.match(r.out, /Nothing was sent/);
  r = await run(ANSWERS, "BANANA");
  assert.equal(r.code, 1);
  assert.match(r.out, /isn't a symbol this test knows/);
  assert.equal(signIns.length, 0);
});
