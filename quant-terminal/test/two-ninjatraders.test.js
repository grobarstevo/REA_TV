// NinjaTrader on two of your computers (lib/feeds.js ntSource, ntBars): which one a chart comes from,
// also when the nearer one is open but has nothing to give.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qt-two-nt-"));
process.env.QT_DATA_DIR = dir;
process.env.QT_NT_PICK_MS = "1"; // chosen anew for each case
process.env.QT_NT_STATUS_MS = "0";

const now = () => Math.floor(Date.now() / 1000);
// A pretend NinjaTrader: quote fresh | old | none (open, not logged in); bars: a close, 0 for none, or an error status
async function ninja(name) {
  const nt = { name, quote: "fresh", bars: 0, asked: [] };
  nt.server = http.createServer((req, res) => {
    const p = new URL(req.url, "http://x").pathname;
    nt.asked.push(p);
    const say = (status, body) => (res.writeHead(status, { "Content-Type": "application/json" }), res.end(JSON.stringify(body)));
    if (p === "/health") return say(200, { ok: true });
    if (p === "/quote") return say(200, nt.quote === "none" ? { instrument: "NQ 03-27" } : { instrument: "NQ 03-27", last: 1, time: nt.quote === "fresh" ? now() : now() - 7200 });
    if (p === "/bars" && nt.bars >= 400 && nt.bars < 600) return say(nt.bars, { error: "couldn't load it" });
    if (p === "/bars") return say(200, { instrument: "NQ 03-27", bars: nt.bars ? Array.from({ length: 30 }, (_, i) => [(Math.floor(now() / 60) - 30 + i) * 60, nt.bars, nt.bars, nt.bars, nt.bars, 5]) : [] });
    say(404, { error: "Unknown path" });
  });
  await new Promise((ok) => nt.server.listen(0, "127.0.0.1", ok));
  nt.url = `http://127.0.0.1:${nt.server.address().port}`;
  nt.close = () => (nt.server.close(), nt.server.closeAllConnections?.());
  return nt;
}
const HERE = 1111;
const THERE = 2222;
const here = await ninja("this laptop");
const there = await ninja("your PC");
after(() => (here.close(), there.close()));
fs.writeFileSync(path.join(dir, "feeds.json"), JSON.stringify({ ninjatrader: { url: here.url } }));
const F = await import("../lib/feeds.js");
F.usePeerNinjaTraders(() => [{ name: "your PC", url: there.url, token: "t", pc: true }]);

async function chart(h, t) {
  Object.assign(here, h, { asked: [] });
  Object.assign(there, t, { asked: [] });
  await new Promise((r) => setTimeout(r, 5));
  const r = await F.ninjaTraderCandles("NQ", "1m", 20);
  return (Array.isArray(r) ? r : r.candles).at(-1)?.close ?? null;
}

test("live on both: this computer's own, and the other isn't asked for bars", async () => {
  assert.equal(await chart({ quote: "fresh", bars: HERE }, { quote: "fresh", bars: THERE }), HERE);
  assert.ok(!there.asked.includes("/bars"));
});

test("open here but not logged in: the other computer's, live or with the market closed", async () => {
  assert.equal(await chart({ quote: "none", bars: 0 }, { quote: "fresh", bars: THERE }), THERE);
  assert.equal(await chart({ quote: "none", bars: 0 }, { quote: "old", bars: THERE }), THERE);
  assert.ok(!here.asked.includes("/bars"));
});

test("market closed, and nothing here for this chart (or it can't load it): the other computer's", async () => {
  for (const bars of [0, 502, 504]) assert.equal(await chart({ quote: "old", bars }, { quote: "old", bars: THERE }), THERE, `bars ${bars}`);
  assert.equal(await chart({ quote: "old", bars: HERE }, { quote: "old", bars: THERE }), HERE);
});

test("live here: a chart it can't load for a moment is never swapped for the other's older bars", async () => {
  here.quote = "fresh";
  await assert.rejects(chart({ quote: "fresh", bars: 503 }, { quote: "old", bars: THERE }), /couldn't load it/);
  assert.equal(await chart({ quote: "fresh", bars: 0 }, { quote: "old", bars: THERE }), null);
  assert.ok(!there.asked.includes("/bars"));
});

test("nothing on either: empty or the first one's reason, and closed on both says so", async () => {
  assert.equal(await chart({ quote: "old", bars: 0 }, { quote: "old", bars: 0 }), null);
  await assert.rejects(chart({ quote: "old", bars: 504 }, { quote: "old", bars: 0 }), /couldn't load it/);
  here.close();
  assert.equal(await chart({}, { quote: "old", bars: THERE }), THERE);
  there.close();
  await new Promise((r) => setTimeout(r, 5));
  const st = await F.ninjaTraderStatus();
  assert.equal(st.connected, false);
  assert.match(st.reason, /NinjaTrader isn't running/);
});
