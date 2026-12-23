// An alert that went out from one copy (the PC, or the cloud copy while the PC is off) doesn't go
// out again from the other, or again from the same one because the workspace arrived meanwhile.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { deadPort, tidy } from "./helpers.js";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "qt-handover-"));
process.env.QT_DATA_DIR = DATA;
process.env.QT_OFFLINE = "1";
process.env.QT_PEER_ALLOW_LOCAL = "1";
const dead = await deadPort();
fs.writeFileSync(path.join(DATA, "peer.json"), JSON.stringify({ role: "primary", peer: `http://127.0.0.1:${dead.port}`, token: "t".repeat(48) }));
const A = await import("../lib/alerts.js");
const peer = await import("../lib/peer.js");
const store = await import("../lib/store.js");
after(() => {
  dead.close();
  tidy(DATA);
});

const SAVED = 1_700_000_000_000;
store.write("state", { savedAt: SAVED, views: {} });
const doc = (alerts, savedAt = SAVED) => ({ app: "quant-terminal", version: 1, savedAt, state: { savedAt, views: {} }, alerts });
const take = (d) => {
  const took = peer.adopt(d);
  if (took) A.reload();
  return took;
};
const reset = () => {
  store.write("state", { savedAt: SAVED, views: {} });
  store.write("alerts", []);
  store.write("alert-log", []);
  A.reload();
};
// always true on the test's daily Bitcoin bars
const over1 = (more = {}) => A.add({ symbol: "BINANCE:BTCUSDT", tf: "1D", left: "close", op: ">", right: 1, ...more });
const copy = (x) => structuredClone(x);

test("an alert that went out from the other copy is stopped here too, with nothing else changed", async () => {
  reset();
  const a = over1();
  const there = { ...copy(a), active: false, fired: 1, lastFiredAt: new Date().toISOString(), lastBar: 5 };
  assert.equal(take(doc([there])), true, "worth keeping, though the workspace is as old as this one");
  assert.equal(A.list()[0].active, false);
  assert.equal(A.list()[0].fired, 1);
  assert.equal(store.read("state").savedAt, SAVED, "the same time stamp: open pages don't reload");
  await A.evaluate();
  assert.equal(A.list()[0].fired, 1, "not sent again");
  assert.equal(take(doc([there])), false, "and taken once");
});

test("a newer workspace that doesn't know an alert went out here doesn't start it again", async () => {
  reset();
  const a = over1();
  const before = copy(a);
  await A.evaluate();
  assert.equal(A.list()[0].fired, 1);
  take(doc([{ ...before, message: "renamed on the phone" }], SAVED + 60000));
  assert.equal(A.list()[0].message, "renamed on the phone", "the change is taken");
  assert.equal(A.list()[0].active, false, "and it stays stopped");
  await A.evaluate();
  assert.equal(A.list()[0].fired, 1);
});

test("restarted on the other copy after it went out: it runs again", async () => {
  reset();
  over1();
  await A.evaluate();
  const gone = copy(A.list()[0]);
  assert.equal(gone.active, false);
  take(doc([{ ...gone, active: true, lastBar: null }], SAVED + 60000));
  assert.equal(A.list()[0].active, true);
});

test("stopped on the other copy: it stays stopped, though it went out here since", () => {
  reset();
  const a = over1({ trigger: "oncePerBar" });
  store.write("alerts", [{ ...copy(a), fired: 3, lastFiredAt: new Date().toISOString(), lastBar: 99 }]);
  A.reload();
  take(doc([{ ...copy(a), active: false }], SAVED + 60000));
  assert.equal(A.list()[0].active, false);
  assert.equal(A.list()[0].fired, 3);
  assert.equal(A.list()[0].lastBar, 99, "that bar is done, wherever it went out from");
});

test("an alert deleted on the other copy stays deleted", async () => {
  reset();
  over1();
  await A.evaluate();
  take(doc([], SAVED + 60000));
  assert.equal(A.list().length, 0);
});

test("a workspace arriving while an alert is being sent doesn't send it twice", async () => {
  reset();
  let sent = 0;
  let arrived;
  const onArrive = new Promise((r) => (arrived = r));
  let answer;
  const hook = http.createServer((req, res) => {
    req.resume();
    if (++sent > 1) return res.end("ok");
    answer = () => res.end("ok");
    arrived();
  });
  await new Promise((r) => hook.listen(0, "127.0.0.1", r));
  try {
    const a = over1({ webhook: `http://127.0.0.1:${hook.address().port}/` });
    const before = copy(a);
    const run = A.evaluate();
    await onArrive;
    const kept = store.read("alerts")[0].active;
    take(doc([before], SAVED + 60000));
    answer();
    await run;
    await A.evaluate();
    assert.equal(sent, 1);
    assert.equal(A.list()[0].active, false);
    assert.equal(kept, false, "kept as sent before the message is on its way");
  } finally {
    hook.close();
    hook.closeAllConnections?.();
  }
});

test("once per bar: a bar that already went out on live prices isn't sent again from older, delayed ones", async () => {
  reset();
  over1({ trigger: "oncePerBar" });
  await A.evaluate();
  assert.equal(A.list()[0].fired, 1);
  const last = A.list()[0].lastBar;
  store.write("alerts", [{ ...copy(A.list()[0]), lastBar: last + 86400 }]); // the PC had seen a bar more
  A.reload();
  await A.evaluate();
  assert.equal(A.list()[0].fired, 1);
});

test("a check that changes nothing writes nothing", async () => {
  reset();
  A.add({ symbol: "BINANCE:BTCUSDT", tf: "1D", left: "close", op: "<", right: 1 });
  await A.evaluate();
  const file = path.join(DATA, "alerts.json");
  const old = new Date(Date.now() - 60000);
  fs.utimesSync(file, old, old);
  await A.evaluate();
  assert.ok(Date.now() - fs.statSync(file).mtimeMs > 50000, "alerts.json was written again for nothing");
});

test("an alert that can't be checked says why, and stops saying so once it can", async () => {
  reset();
  const a = over1({ trigger: "oncePerBar", op: "<" });
  store.write("alerts", [{ ...copy(a), indicators: { x: { id: "custom:gone" } }, left: "x.value" }]);
  A.reload();
  await A.evaluate();
  assert.ok(A.list()[0].error, "the Alerts panel can show it");
  A.update(a.id, { indicators: {}, left: "close" });
  await A.evaluate();
  assert.equal(A.list()[0].error, undefined);
});

test("each person can have 200 alerts", () => {
  reset();
  store.write("alerts", Array.from({ length: 200 }, (_, i) => ({ id: `a${i}`, symbol: "BINANCE:BTCUSDT", tf: "1D", left: "close", op: "<", right: 1, active: false })));
  A.reload();
  assert.throws(() => over1(), /200 alerts/);
});
