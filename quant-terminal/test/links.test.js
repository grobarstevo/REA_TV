// From the public link to a private one (public/js/links.js): which links are tried, waiting for
// the browser's own question about your local network, and what the page says when it stays.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { privateUrl, lanPermission, answers, backAgain, candidates, elsewhere, mayOpen, openable, wayThere, whyPublic } from "../public/js/links.js";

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

test("a phone with Tailscale on goes to the PC whatever the browser says about your local network", () => {
  const on = { primary: PC, primaryUp: true, tailscale: true };
  for (const perm of ["denied", "prompt"]) {
    // the page opened over Tailscale: looking for the PC needs no permission, so it looks, by itself too
    assert.deepEqual(wayThere(on, perm, { inside: true, before: true }, HERE), { ask: 4000, open: true }, perm);
    // Tailscale turned on with the page open: no question, the link is opened instead
    assert.deepEqual(wayThere(on, perm, { inside: false }, HERE), { ask: 0, open: true }, perm);
  }
  // nothing to allow: an answer from there is needed, as it's known to be worth asking
  for (const perm of ["granted", null]) assert.deepEqual(wayThere(on, perm, {}, HERE), { ask: 4000, open: false }, String(perm));
  // the PC off and no laptop: nothing to go to, and nothing is used up (it looks again next time)
  assert.equal(wayThere({ ...on, primaryUp: false }, "prompt", { inside: true }, HERE), null);
});

test("over the internet no question comes up by itself; where Tailscale can't be told, once", () => {
  const out = { primary: PC, primaryUp: true, tailscale: false };
  assert.equal(wayThere(out, "prompt", {}, HERE), null);
  assert.equal(wayThere(out, "denied", { asked: true }, HERE), null);
  assert.equal(wayThere(out, "prompt", { asked: true }, HERE).question, true);
  assert.deepEqual(wayThere(out, "granted", {}, HERE), { ask: 4000, open: false });
  const unknown = { primary: PC, primaryUp: true };
  assert.deepEqual(wayThere(unknown, "prompt", {}, HERE), { ask: 60000, open: false, question: true });
  assert.equal(wayThere(unknown, "prompt", { before: true }, HERE), null);
  assert.equal(wayThere(unknown, "prompt", { before: true, asked: true }, HERE).question, true);
  const said = whyPublic(out, "denied", HERE);
  assert.match(said.text, /not through Tailscale/);
  assert.doesNotMatch(said.text, /Local network access/, "the browser's setting isn't the reason");
  assert.equal(said.open, undefined, "the link would only give the browser's error page");
  assert.match(said.text, /says Connected/);
  assert.doesNotMatch(said.text, /split tunneling|Private DNS/);
  const phone = whyPublic(out, "denied", HERE, "Mozilla/5.0 (Linux; Android 16; Pixel 9) Chrome/150.0").text;
  assert.match(phone, /App split tunneling: your browser must not be left out/, "Tailscale says Connected, and the browser still goes around it");
  assert.match(phone, /Private DNS .* Off or Automatic/, "which keeps Android from finding Tailscale's own names");
  assert.match(whyPublic({ primary: PC, primaryUp: false, laptop: LAP, tailscale: false }, null, HERE).text, /PC is off, but .* not through Tailscale, which your laptop's private link needs/);
});

test("without an answer from here, only what answers the cloud copy right now is opened, and not again and again", () => {
  assert.equal(openable({ primary: PC, primaryUp: true }, HERE)[1], "pc");
  assert.equal(openable({ primary: PC, primaryUp: false }, HERE), null);
  assert.equal(openable({ primary: PC, primaryUp: false, laptop: LAP }, HERE), null, "the laptop: not known to be on");
  assert.equal(openable({ primary: PC, primaryUp: false, laptop: LAP, laptopUp: true }, HERE)[0], LAP);
  const t = 1.8e12;
  assert.equal(mayOpen({}, t), true);
  assert.equal(mayOpen({ at: t - 300000 }, t), false);
  assert.equal(mayOpen({ at: t - 700000 }, t), true, "it opened, and later the PC went off and came back");
  const failed = backAgain({ at: t - 5000 }, t);
  assert.equal(failed.failed, t, "back within a minute: it didn't open");
  assert.equal(mayOpen(failed, t + 3600000), false);
  assert.equal(mayOpen(failed, t + 90000000), true);
  assert.deepEqual(backAgain({ at: t - 120000 }, t), { at: t - 120000 });
  assert.deepEqual(backAgain(null, t), {});
});
