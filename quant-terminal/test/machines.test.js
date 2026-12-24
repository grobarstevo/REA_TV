// Bringing your other machines to the PC's version (lib/machines.js): the laptop takes versions
// signed by the PC only, a machine that's off gets its turn when it's back, one you unticked is left
// alone, and Tailscale being off is said (lib/tailscale.js). Stand-in machines; nothing is sent.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.QT_OFFLINE = "1";
process.env.QT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qt-machines-"));
const M = await import("../lib/machines.js");
const T = await import("../lib/tailscale.js");
const store = await import("../lib/store.js");
const [OLD, NEW, NEWER, STRANGE] = ["a", "b", "c", "d"].map((c) => c.repeat(40));
beforeEach(() => store.write("machines", {}));

// ---------- Tailscale's own words ----------
test("Tailscale off, signed out or missing is told apart, and a sign-in link is never repeated", () => {
  const says = (state, more = {}) => T.readStatus({ status: 0, stdout: JSON.stringify({ BackendState: state, ...more }) });
  assert.equal(says("Running").state, "connected");
  assert.equal(T.readStatus({ status: 0, stdout: '{"Self":{"DNSName":"pc.x.ts.net."}}' }).state, "connected", "an older Tailscale that doesn't say");
  assert.equal(says("Stopped").state, "off");
  assert.match(says("Stopped").text, /disconnected on this computer/);
  assert.equal(says("NeedsLogin", { AuthURL: "https://login.tailscale.com/a/secret" }).state, "signin");
  assert.doesNotMatch(says("NeedsLogin", { AuthURL: "https://login.tailscale.com/a/secret" }).text, /https?:|secret/);
  assert.equal(says("Starting").state, "starting");
  const odd = T.readStatus({ status: 1, stderr: "something odd: https://login.tailscale.com/a/secret\n" });
  assert.equal(odd.state, "unknown");
  assert.doesNotMatch(odd.text, /https?:|secret/);
});

// ---------- the signature ----------
const body = (sha, have, bundle, signature) => ({ sha, have, bundle: bundle.toString("base64"), signature });
test("the laptop takes a version signed by the PC, exactly as it was sent, and no other", async () => {
  const bundle = Buffer.from("the changes");
  const took = [];
  const receive = async (v) => (took.push(v), { to: "bbbbbbb", sha: v.sha });
  let asked = 0;
  const link = { pcUrl: "http://pc", token: "t", fetch: async (url, o) => (asked++, assert.equal(url, "http://pc/api/peer/key"), assert.equal(o.headers["x-qt-peer"], "t"), Response.json({ key: M.publicKey() })) };
  const good = body(NEW, OLD, bundle, M.sign(NEW, OLD, bundle));
  await M.takeFromPc(good, link, receive);
  assert.equal(took[0].sha, NEW);
  assert.deepEqual(took[0].bundle, bundle);
  await M.takeFromPc(good, link, receive);
  assert.equal(asked, 1, "the PC's key is asked for once, then kept");

  const no = (b) => assert.rejects(M.takeFromPc(b, link, receive), (e) => e.status === 403 && /only takes versions from your PC/.test(e.message));
  await no({ ...good, bundle: Buffer.from("other changes").toString("base64") });
  await no({ ...good, sha: STRANGE });
  await no({ ...good, have: STRANGE });
  await no({ ...good, signature: "" });
  await no({ ...good, signature: undefined });
  const other = crypto.generateKeyPairSync("ed25519").privateKey;
  await no({ ...good, signature: crypto.sign(null, Buffer.from("x"), other).toString("base64") });
  await no(undefined);
  // someone answering in the PC's place later can't swap the key
  await no({ ...good, signature: "AAAA" });
  assert.equal(took.length, 2);
});

test("without the PC's key yet, the laptop takes nothing, and a key of another kind isn't one", async () => {
  const bundle = Buffer.from("x");
  const b = body(NEW, OLD, bundle, M.sign(NEW, OLD, bundle));
  const receive = async () => assert.fail("took it");
  const rsa = crypto.generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } }).publicKey;
  for (const fetch of [async () => { throw new Error("off"); }, async () => new Response("{}", { status: 404 }), async () => Response.json({ key: rsa }), async () => Response.json({ key: "nonsense" })])
    await assert.rejects(M.takeFromPc(b, { pcUrl: "http://pc", token: "t", fetch }, receive), (e) => e.status === 409 && /ask your PC for its key/.test(e.message));
  await assert.rejects(M.takeFromPc(b, { pcUrl: null, token: "t" }, receive), /ask your PC for its key/);
});

// ---------- the PC's side ----------
// A PC with a stand-in laptop and cloud copy. order: which version is older than which.
function rig({ mine = NEW, laptop = OLD, on = true, direct = true, previous = null, cloud = OLD, running, github = false, takes = true, refuses = null, ts = "connected" } = {}) {
  const order = [OLD, NEW, NEWER];
  const r = { mine, laptop, on, previous, cloud, running, ts, sent: [], notes: [], followed: 0, clock: Date.parse("2026-12-24T18:00:00Z"), refuses, cloudLast: null };
  r.k = M.machineKeeper({
    role: () => "primary",
    laptopUrl: () => "http://laptop",
    token: () => "tok",
    current: async () => ({ sha: r.mine, short: r.mine.slice(0, 7) }),
    running: async () => (r.running ? { sha: r.running } : null),
    compare: async (s) => (s === r.mine ? "same" : !order.includes(s) ? "unknown" : order.indexOf(s) < order.indexOf(r.mine) ? "older" : "newer"),
    bundleFor: async (have) => ({ sha: r.mine, bundle: Buffer.from(`${have}..${r.mine}`) }),
    onGitHub: async () => github,
    cloudBuild: async () => r.cloud,
    cloudFollow: async () => (r.followed++, (r.cloud = r.mine), { ok: true }),
    cloudLast: () => r.cloudLast,
    tailscale: async () => ({ state: r.ts, text: r.ts === "connected" ? "" : "Tailscale is off." }),
    notify: async (t) => r.notes.push(t),
    now: () => r.clock,
    settle: 1,
    fetch: async (url, o) => {
      if (!r.on || r.ts !== "connected") throw new Error("off");
      assert.equal(o.headers["x-qt-peer"], "tok");
      const p = url.replace("http://laptop", "");
      if (p === "/api/peer/ping") return Response.json({ role: "laptop", build: r.laptop, ...(direct ? { direct: 1, previous: r.previous } : {}) });
      const b = JSON.parse(o.body);
      r.sent.push({ p, ...b });
      if (r.refuses) return Response.json({ error: r.refuses.error }, { status: r.refuses.status });
      if (takes) r.laptop = b.action === "undo" ? r.previous : r.mine;
      return Response.json({ ok: true });
    },
  });
  r.row = async (id) => (await r.k.list()).list.find((x) => x.id === id);
  return r;
}

test("the PC sends the laptop only what it's missing, signed", async () => {
  const r = rig();
  assert.deepEqual((await r.k.list()).list.map((x) => [x.id, x.state]), [["pc", "same"], ["laptop", "behind"], ["cloud", "behind"]]);
  assert.deepEqual(await r.k.followLaptop(), { ok: true, text: "" });
  const [s] = r.sent;
  assert.equal(s.p, "/api/peer/install");
  assert.equal(Buffer.from(s.bundle, "base64").toString(), `${OLD}..${NEW}`);
  assert.equal(M.signedBy(M.publicKey(), { sha: s.sha, have: s.have, bundle: Buffer.from(s.bundle, "base64"), signature: s.signature }), true);
  assert.equal((await r.row("laptop")).state, "same");
  assert.equal(await r.k.followLaptop(), null, "nothing left to do");
  assert.deepEqual(r.notes, []);
});

test("a version this PC hasn't started on yet goes nowhere", async () => {
  const r = rig({ running: OLD });
  assert.equal(await r.k.followLaptop(true), null);
  r.running = NEW;
  assert.equal((await r.k.followLaptop()).ok, true);
});

test("a machine you unticked is left alone", async () => {
  const r = rig();
  assert.deepEqual(M.setWanted({ laptop: false }), { laptop: false, cloud: true });
  assert.deepEqual(M.setWanted({ cloud: "no", other: true }), { laptop: false, cloud: true }, "anything else changes nothing");
  assert.equal(await r.k.followLaptop(true), null);
  assert.deepEqual(await r.k.bringAll(), { go: ["cloud"], waiting: [] });
  assert.equal(r.sent.length, 0);
  assert.equal((await r.row("laptop")).want, false);
});

test("off, a machine waits, and gets the version when it's back", async () => {
  const r = rig();
  r.cloud = undefined;
  await r.k.list(); // seen once while it was on
  r.on = false;
  const row = await r.row("laptop");
  assert.equal(row.state, "waiting");
  assert.equal(row.short, OLD.slice(0, 7), "the version it last said");
  assert.match(row.text, /It's off/);
  assert.equal((await r.row("cloud")).state, "waiting");
  assert.deepEqual(await r.k.bringAll(), { go: [], waiting: ["laptop", "cloud"] });
  await r.k.look();
  await r.k.look();
  assert.equal(r.sent.length, 0);
  r.on = true;
  r.cloud = OLD;
  await r.k.look();
  assert.equal(r.laptop, NEW, "the laptop at the next look");
  for (let i = 0; i < 6; i++) await r.k.look();
  assert.equal(r.cloud, NEW, "the cloud copy within a few");
  assert.equal(r.followed, 1);
  assert.equal(r.sent.length, 1);
});

test("Tailscale off on the PC: both wait, the list says why, and they follow once it's back", async () => {
  const r = rig();
  r.ts = "off";
  r.cloud = undefined;
  assert.match((await r.row("laptop")).text, /Tailscale is disconnected here/);
  assert.equal((await r.k.list()).tailscale.state, "off");
  await r.k.look();
  assert.equal(r.followed, 0);
  r.ts = "connected";
  r.cloud = OLD;
  await r.k.look();
  assert.equal(r.laptop, NEW);
  assert.equal(r.cloud, NEW);
});

test("the once-a-minute look asks nobody when everyone runs this version", async () => {
  const r = rig({ laptop: NEW, cloud: NEW });
  await r.k.list();
  r.on = false;
  r.cloud = undefined;
  let looked = 0;
  const k = M.machineKeeper({ role: () => "primary", laptopUrl: () => "http://laptop", current: async () => ({ sha: NEW, short: "b" }), tailscale: async () => (looked++, { state: "connected" }), cloudBuild: async () => void looked++, fetch: async () => void looked++ });
  await k.look();
  assert.equal(looked, 0);
});

test("a laptop that refuses says why, once, and isn't asked again by itself for a while", async () => {
  const r = rig({ refuses: { status: 409, error: "This laptop has changes of its own." } });
  assert.deepEqual(await r.k.followLaptop(), { ok: false, text: "This laptop has changes of its own." });
  const row = await r.row("laptop");
  assert.equal(row.state, "failed");
  assert.equal(row.text, "This laptop has changes of its own.");
  assert.equal(await r.k.followLaptop(), null);
  assert.equal(r.sent.length, 1);
  await r.k.followLaptop(true); // Update now asks again
  assert.equal(r.sent.length, 2);
  assert.equal(r.notes.length, 1, "said once on Discord");
  r.clock += 7 * 3600000;
  await r.k.followLaptop();
  assert.equal(r.sent.length, 3);
  r.refuses = { status: 409, error: "An update is already running. Give it a minute." };
  assert.equal(await r.k.followLaptop(true), null, "busy with its own update: not a failure");
});

test("Go back on the PC takes the laptop back too, if it came from that version", async () => {
  const r = rig({ mine: OLD, laptop: NEW, previous: OLD });
  assert.equal((await r.row("laptop")).state, "behind");
  assert.equal((await r.k.followLaptop()).ok, true);
  assert.deepEqual(r.sent.map((s) => [s.p, s.action]), [["/api/peer/update", "undo"]]);
  assert.equal(r.laptop, OLD);
});

test("a laptop that's newer, or on a version this PC never saw, isn't touched, and the list says so", async () => {
  let r = rig({ laptop: NEWER });
  assert.equal(await r.k.followLaptop(true), null);
  assert.equal((await r.row("laptop")).state, "other");
  assert.match((await r.row("laptop")).text, /newer version than this PC/);
  r = rig({ laptop: STRANGE });
  assert.equal(await r.k.followLaptop(true), null);
  assert.match((await r.row("laptop")).text, /this PC doesn't have/);
});

test("a laptop from before this needs the version once by hand, or from GitHub when it's there", async () => {
  let r = rig({ direct: false });
  assert.equal(await r.k.followLaptop(true), null);
  const row = await r.row("laptop");
  assert.equal(row.state, "byhand");
  assert.match(row.text, /once by hand/);
  assert.deepEqual((await r.k.bringAll()).go, ["cloud"]);
  r = rig({ direct: false, github: true });
  assert.equal(await r.k.followLaptop(), null, "by itself at its own break, not now");
  assert.equal((await r.k.followLaptop(true)).ok, true, "Update now has it take it from GitHub");
  assert.equal(r.sent[0].action, "update");
});

test("Tailscale's 'confirm it's you' for the cloud copy comes with the line to run", async () => {
  const r = rig();
  r.cloudLast = { sha: NEW, ok: false, at: "", text: "Couldn't copy to the server: Tailscale wants you to confirm it's you first, and only you can." };
  const row = await r.row("cloud");
  assert.equal(row.state, "failed");
  assert.match(row.text, /On this PC, run: node ".*cloud\.js" deploy$/);
  r.cloudLast.sha = OLD;
  assert.equal((await r.row("cloud")).state, "behind", "how an older version went says nothing about this one");
});

test("only the PC brings machines along, and a new link forgets the old PC's key", async () => {
  const k = M.machineKeeper({ role: () => "laptop", laptopUrl: () => "http://x", current: async () => ({ sha: NEW, short: "b" }), fetch: async () => assert.fail("asked") });
  assert.equal(await k.followLaptop(true), null);
  await k.look();
  assert.deepEqual((await k.list()).list.map((x) => x.id), ["pc"]);
  assert.match(fs.readFileSync(new URL("../scripts/laptop.js", import.meta.url), "utf8"), /forgetPcKey\(\);\n {2}await ping/);
});
