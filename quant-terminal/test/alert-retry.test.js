// An alert for your phone keeps being tried while Discord is busy or doesn't answer, without
// sending one twice when it's sure the first got there. Discord is played by the test here:
// nothing leaves this computer.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { tidy } from "./helpers.js";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "qt-retry-"));
process.env.QT_DATA_DIR = DATA;
process.env.QT_OFFLINE = "1";
const outbox = await import("../lib/outbox.js");
const A = await import("../lib/alerts.js");
const store = await import("../lib/store.js");
const { feedWatch } = await import("../lib/watch.js");
const real = globalThis.fetch;
after(() => {
  globalThis.fetch = real;
  tidy(DATA);
});
Object.assign(outbox.timing, { first: 10, most: 40, within: 8000 });

const said = (status, body = "", headers = {}) => () => new Response(status === 204 ? null : typeof body === "string" ? body : JSON.stringify(body), { status, headers });
const broken = (code) => () => {
  throw Object.assign(new TypeError("fetch failed"), { cause: { code } });
};
let got = []; // every message that was tried: { url, text }
let answers = []; // what comes back, in turn; then always 204
let n = 0;
let hook = "";
beforeEach(() => {
  got = [];
  answers = [];
  hook = `https://discord.com/api/webhooks/${++n}/x`; // a link of its own, so no test waits for another
  globalThis.fetch = async (url, o) => {
    const b = JSON.parse(o.body);
    got.push({ url: String(url), text: b.content ?? b.text, at: Date.now() });
    return (answers.shift() || said(204))();
  };
  store.write("alerts", []);
  store.write("alert-log", []);
  A.reload();
});
const until = async (ok, what) => {
  for (let i = 0; i < 300; i++) {
    if (ok()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail(`waited for: ${what}`);
};
const discord = (t) => ({ content: t });

test("busy: it waits as long as Discord says, and sends it once more, unchanged", async () => {
  answers = [said(429, { retry_after: 0.15 })];
  await outbox.send(hook, "NQ over 100", discord);
  assert.deepEqual(got.map((g) => g.text), ["NQ over 100", "NQ over 100"]);
  assert.ok(got[1].at - got[0].at >= 140, "not before Discord said");
});

test("busy, told in the header or by Telegram, counts too", async () => {
  answers = [said(429, "", { "retry-after": "0.1" }), said(429, { parameters: { retry_after: 0.1 } })];
  await outbox.send(hook, "x", discord);
  assert.equal(got.length, 3);
  assert.ok(got[1].at - got[0].at >= 90 && got[2].at - got[1].at >= 90);
});

test("no connection: tried until there is one, and not called a repeat", async () => {
  answers = [broken("ENOTFOUND"), broken("ECONNREFUSED"), broken("EAI_AGAIN"), broken("ENOTFOUND")];
  await outbox.send(hook, "x", discord);
  assert.equal(got.length, 5);
  assert.equal(got[4].text, "x");
});

test("no answer: it may have arrived, so at most two more, and they say so", async () => {
  answers = [broken("ECONNRESET"), said(502), broken("ECONNRESET"), said(204)];
  await assert.rejects(outbox.send(hook, "x", discord), (e) => e.maybe === true);
  assert.equal(got.length, 3);
  assert.equal(got[0].text, "x");
  assert.match(got[1].text, /^x \(sent again: no answer the first time\)$/);
});

test("a deleted link isn't tried again", async () => {
  answers = [said(404)];
  await assert.rejects(outbox.send(hook, "x", discord), (e) => e.message === "HTTP 404" && !e.maybe);
  assert.equal(got.length, 1);
});

test("it gives up in the end, and says why", async () => {
  answers = Array.from({ length: 200 }, () => broken("ENOTFOUND"));
  await assert.rejects(outbox.send(hook, "x", discord, { within: 150 }), /no connection/);
  assert.ok(got.length > 1 && got.length < 20);
});

test("messages arrive in the order they happened, and one busy signal holds the rest", async () => {
  answers = [said(429, { retry_after: 0.1 })];
  await Promise.all(["1", "2", "3"].map((t) => outbox.send(hook, t, discord)));
  assert.deepEqual(got.map((g) => g.text), ["1", "1", "2", "3"]);
});

// always true on the test's daily Bitcoin bars
const over1 = (more = {}) => A.add({ symbol: "BINANCE:BTCUSDT", tf: "1D", left: "close", op: ">", right: 1, webhook: hook, ...more });

test("an alert goes out when Discord is free again; the other alerts don't wait for it", async () => {
  const heard = [];
  const off = A.onFire?.((e) => heard.push({ id: e.id, webhook: e.webhook }));
  answers = [said(429, { retry_after: 3.5 })];
  over1();
  const t = Date.now();
  await A.evaluate();
  assert.ok(Date.now() - t < 3400, "didn't wait for Discord");
  assert.equal(A.history()[0].webhook, "trying again");
  assert.deepEqual(A.history()[0].left, ["own"], "which link, not its address");
  await new Promise((r) => setTimeout(r, 900));
  await until(() => A.history()[0].webhook === "sent", "sent");
  assert.equal(got.length, 2);
  assert.equal(store.read("alert-log")[0].webhook, "sent", "on disk too");
  assert.ok(!JSON.stringify(store.read("alert-log")).includes("discord.com"), "no link in the log");
  if (typeof off === "function") off();
});

test("any other address gets it once, whatever it answers: it may place orders", async () => {
  const own = "https://orders.example/hook";
  answers = [said(503)];
  over1({ webhook: own });
  await A.evaluate();
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(got.length, 1);
  assert.match(A.history()[0].webhook, /^failed: HTTP 503, so it may not have arrived/);
});

test("stopped while trying: sent after the restart, if it's recent; never to another address", async () => {
  const a = over1({ active: true });
  const b = over1({ webhook: "https://orders.example/hook" });
  const e = (id, alertId, ago) => ({ id, alertId, text: id, at: new Date(Date.now() - ago).toISOString(), webhook: "trying again", left: ["own"] });
  const log = [e("new", a.id, 100), e("order", b.id, 100), e("old", a.id, 60000), { id: "done", alertId: a.id, text: "done", at: new Date().toISOString(), webhook: "sent" }];
  A.resumeSending(log);
  await until(() => log[0].webhook === "sent", "the new one");
  assert.deepEqual(got.map((g) => g.text), ["new (sent again: no answer the first time)"]);
  assert.match(log[1].webhook, /^failed: Quant Terminal restarted/);
  assert.match(log[2].webhook, /^failed: Quant Terminal restarted/);
});

test("live data stopped: no answer twice counts as told, so your phone isn't filled", async () => {
  store.write("feed-watch", {});
  let now = Date.now();
  let tries = 0;
  let up = true;
  const w = feedWatch({
    now: () => now,
    open: () => true,
    hours: () => true,
    feed: async () => ({ live: up, why: "closed" }),
    tell: async () => {
      tries++;
      throw Object.assign(new Error("it didn't answer"), { maybe: true });
    },
  });
  await w.tick();
  up = false;
  for (let i = 0; i < 20; i++) {
    now += 20000;
    await w.tick();
  }
  assert.equal(tries, 2);
  assert.equal(w.status().told, true);
});
