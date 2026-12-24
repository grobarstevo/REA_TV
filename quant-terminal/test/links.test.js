// From the public link to a private one (public/js/links.js): which links are tried, waiting for
// the browser's own question about your local network, and what the page says when it stays.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { privateUrl, lanPermission, answers, candidates, elsewhere, whyPublic } from "../public/js/links.js";

const HERE = "https://qt-cloud.tail1234.ts.net";
const PC = "https://trading-pc.tail1234.ts.net";
const LAP = "https://laptop.tail1234.ts.net";

test("only Tailscale addresses count as private links, and never the page's own", () => {
  assert.equal(privateUrl(PC, HERE), true);
  assert.equal(privateUrl(HERE, HERE), false);
  for (const u of ["https://evil.example.com", "http://trading-pc.tail1234.ts.net", "https://x.ts.net.evil.com", "javascript:alert(1)", "", null]) assert.equal(privateUrl(u, HERE), false, String(u));
});

test("the PC first, then the laptop; a PC known to be off isn't tried", () => {
  assert.deepEqual(candidates({ primary: PC, primaryUp: true, laptop: LAP }, HERE).map((x) => x[1]), ["pc", "laptop"]);
  assert.deepEqual(candidates({ primary: PC, primaryUp: false, laptop: LAP }, HERE).map((x) => x[1]), ["laptop"]);
  assert.deepEqual(candidates({}, HERE), []);
  assert.deepEqual(candidates(null, HERE), []);
});

test("the browser's question: asked under Chrome's name for it, and no question in other browsers", async () => {
  const asked = [];
  const perms = (state) => ({ query: async (d) => (asked.push(d.name), { state }) });
  assert.equal(await lanPermission(perms("prompt")), "prompt");
  assert.equal(await lanPermission(perms("denied")), "denied");
  assert.deepEqual(asked, ["local-network", "local-network"], "never the old name, which crashed some versions of Chrome");
  assert.equal(await lanPermission({ query: async () => { throw new TypeError("not a permission"); } }), null);
  assert.equal(await lanPermission(undefined), null);
});

test("an answer that comes late still counts when there's time for it, and only the right copy does", async () => {
  const srv = http.createServer((req, res) => setTimeout(() => res.end(JSON.stringify({ ok: true, app: "quant-terminal", copy: "pc" })), 300));
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const u = `http://127.0.0.1:${srv.address().port}`;
  assert.equal(await answers(u, "pc", 100), false);
  assert.equal(await answers(u, "pc", 5000), true);
  assert.equal(await answers(u, "laptop", 5000), false);
  srv.close();
  srv.closeAllConnections?.();
});

test("why this is the public link, and the private one to open by hand", () => {
  assert.match(whyPublic({}, null, HERE).text, /No private link is set up/);
  const off = whyPublic({ primary: PC, primaryUp: false }, null, HERE);
  assert.match(off.text, /PC is off or asleep/);
  assert.equal(off.open, undefined);
  const lap = whyPublic({ primary: PC, primaryUp: false, laptop: LAP }, null, HERE);
  assert.match(lap.text, /laptop is on, and Tailscale here/);
  assert.equal(lap.open.url, LAP);
  const noTs = whyPublic({ primary: PC, primaryUp: true, laptop: LAP }, "granted", HERE);
  assert.match(noTs.text, /Turn Tailscale on here/);
  assert.equal(noTs.open.url, PC);
  const blocked = whyPublic({ primary: PC, primaryUp: true }, "denied", HERE);
  assert.match(blocked.text, /Local network access/);
  assert.equal(blocked.open.url, PC);
});

test("a page left open goes to the other computer first, then the public link, never to itself or a stranger's address", () => {
  const PC = "https://pc.tail1.ts.net";
  const LAP = "https://lap.tail1.ts.net";
  const CLOUD = "https://cloud.tail1.ts.net";
  const to = (j, here) => elsewhere(j, here).map(([u, copy]) => [u, copy]);
  // what the PC says about the others, and what the laptop says
  assert.deepEqual(to({ standby: CLOUD, laptop: LAP }, PC), [[LAP, "laptop"], [CLOUD, "cloud"]]);
  assert.deepEqual(to({ standby: CLOUD, primary: PC }, LAP), [[PC, "pc"], [CLOUD, "cloud"]]);
  // at the PC itself (localhost), its own private link is no help, but it isn't offered there anyway
  assert.deepEqual(to({ standby: CLOUD }, "http://localhost:3777"), [[CLOUD, "cloud"]]);
  assert.deepEqual(to({}, PC), []);
  assert.deepEqual(to(null, PC), []);
  assert.deepEqual(to({ standby: "https://evil.example.com", laptop: "javascript:alert(1)" }, PC), []);
  assert.match(elsewhere({ standby: CLOUD }, PC)[0][2], /public link \(futures about 10 minutes delayed\)/);
});
