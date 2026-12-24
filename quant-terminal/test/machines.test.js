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
  const link = { url: "http://pc", cloudUrl: "http://cloud", token: "t", fetch: async (url, o) => (asked++, assert.equal(url, "http://pc/api/peer/key"), assert.equal(o.headers["x-qt-peer"], "t"), Response.json({ key: M.publicKey() })) };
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
    await assert.rejects(M.takeFromPc(b, { url: "http://pc", token: "t", fetch }, receive), (e) => e.status === 409 && /ask your PC for its key/.test(e.message));
  await assert.rejects(M.takeFromPc(b, { url: null, token: "t" }, receive), /ask your PC for its key/);
});

// ---------- the PC's side ----------
// A PC with a stand-in laptop and cloud copy. order: which version is older than which.
const NUMBERS = { [OLD]: 119, [NEW]: 120, [NEWER]: 121 };
function rig({ mine = NEW, laptop = OLD, on = true, direct = true, previous = null, cloud = OLD, running, github = false, takes = true, refuses = null, ts = "connected", undone = null } = {}) {
  const order = [OLD, NEW, NEWER];
  const r = { mine, laptop, on, previous, cloud, running, ts, sent: [], notes: [], followed: 0, clock: Date.parse("2026-12-24T18:00:00Z"), refuses, cloudLast: null };
  r.k = M.machineKeeper({
    role: () => "primary",
    laptopUrl: () => "http://laptop",
    token: () => "tok",
    current: async () => ({ sha: r.mine, short: r.mine.slice(0, 7), number: NUMBERS[r.mine] }),
    numberOf: async (s) => NUMBERS[s] || null,
    running: async () => (r.running ? { sha: r.running } : null),
    compare: async (s) => (s === r.mine ? "same" : !order.includes(s) ? "unknown" : order.indexOf(s) < order.indexOf(r.mine) ? "older" : "newer"),
    bundleFor: async (have) => ({ sha: r.mine, bundle: Buffer.from(`${have}..${r.mine}`) }),
    onGitHub: async () => github,
    wentBackFrom: () => undone,
    cloudBuild: async () => r.cloud,
    cloudFollow: async () => (r.followed++, (r.cloud = r.mine), { ok: true }),
    cloudLast: () => r.cloudLast,
    tailscale: async () => ({ state: r.ts, text: r.ts === "connected" ? "" : "Tailscale is off." }),
    sees: async (host) => (assert.equal(host, "laptop"), r.seen ?? null),
    notify: async (t) => r.notes.push(t),
    now: () => r.clock,
    settle: 1,
    fetch: async (url, o) => {
      if (!r.on || r.ts !== "connected") throw Object.assign(new Error("off"), { cause: { code: r.code } });
      if (r.answers) return new Response(r.answers.body || "", { status: r.answers.status });
      assert.equal(o.headers["x-qt-peer"], "tok");
      const p = url.replace("http://laptop", "");
      if (p === "/api/peer/ping") return Response.json({ role: "laptop", build: r.laptop, ...(direct ? { direct: 1, previous: r.previous, passing: r.passing === true } : {}) });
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
  assert.equal(row.text, "It's off or asleep, or its Tailscale is disconnected.");
  assert.equal(row.fix, undefined);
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

test("the list names versions by their numbers, and one this PC doesn't have by its code", async () => {
  const r = rig({ laptop: STRANGE });
  assert.deepEqual((await r.k.list()).list.map((m) => [m.id, m.number, m.short]), [["pc", 120, NEW.slice(0, 7)], ["laptop", null, STRANGE.slice(0, 7)], ["cloud", 119, OLD.slice(0, 7)]]);
  const no = rig({ refuses: { status: 409, error: "No." } });
  await no.k.followLaptop(true);
  assert.deepEqual(no.notes, ["Your laptop didn't take version 120: No."]);
});

test("a laptop that's on but can't be asked is never called off: the list says what's wrong", async () => {
  const r = rig();
  const says = async (how) => {
    Object.assign(r, { on: true, answers: null, seen: null, code: undefined }, how);
    const row = await r.row("laptop");
    assert.equal(row.state, "waiting");
    return row;
  };
  const closed = await says({ answers: { status: 502 } }); // what Tailscale there answers with nothing behind it
  assert.match(closed.text, /It's on and its Tailscale is connected, but Quant Terminal there doesn't answer/);
  assert.equal(closed.fix, true);
  assert.equal((await says({ on: false, seen: "on", code: "ECONNREFUSED" })).text, closed.text, "Tailscale says it's on");
  assert.match((await says({ on: false, seen: "on", code: "ENOTFOUND" })).text, /can't look up its address/);
  for (const answers of [{ status: 403, body: '{"error":"Not from your other Quant Terminal"}' }, { status: 200, body: '{"role":null}' }]) assert.match((await says({ answers })).text, /It's on, but it isn't linked to this PC/);
  assert.match((await says({ answers: { status: 500 } })).text, /It's on, but answers with an error \(500\)/);
  assert.match((await says({ on: false, seen: "gone", code: "ENOTFOUND" })).text, /no computer called "laptop" now/);
  for (const seen of ["off", null]) {
    const off = await says({ on: false, seen });
    assert.equal(off.text, "It's off or asleep, or its Tailscale is disconnected.");
    assert.equal(off.fix, undefined);
  }
  // it's reached again: brought along at the next look
  Object.assign(r, { on: true, answers: { status: 502 } });
  await r.k.look();
  assert.equal(r.laptop, OLD);
  r.answers = null;
  await r.k.look();
  assert.equal(r.laptop, NEW);
});

// ---------- the private link, put right by itself ----------
const served = (host, proxy, more = {}) => JSON.stringify({ TCP: { 443: { HTTPS: true } }, Web: { [`${host}:443`]: { Handlers: { "/": { Proxy: proxy } } } }, ...more });
function link({ says = "{}", self = "laptop.tail1.ts.net", hosts = [self], on = true, ts = "connected", busy = [], takes = true } = {}) {
  const r = { says, self, hosts, on, ts, asked: [], said: [], clock: 0 };
  r.k = T.linkKeeper({
    port: 3777,
    on: () => r.on,
    hosts: () => r.hosts,
    setHosts: (h) => (r.hosts = h),
    look: async () => ({ state: r.ts, text: "", self: r.self }),
    answers: async (p) => busy.includes(p),
    say: (t) => r.said.push(t),
    now: () => r.clock,
    ask: async (args) => {
      r.asked.push(args.join(" "));
      if (args[1] === "status") return { status: 0, stdout: r.says };
      if (takes) r.says = served(r.self, `http://127.0.0.1:${args[2]}`);
      return { status: takes ? 0 : 1, stdout: "" };
    },
  });
  return r;
}
const SERVE = "serve --bg 3777";

test("a private link that Tailscale forgot, or that goes to a port nobody is on, is put right by itself", async () => {
  for (const says of ["{}", "", served("laptop.tail1.ts.net", "http://127.0.0.1:3778"), served("laptop.tail1.ts.net", "http://localhost:3790/")]) {
    const r = link({ says });
    assert.match(await r.k.check(), /put right by itself/, says);
    assert.deepEqual(r.asked, ["serve status --json", SERVE]);
    assert.equal(await r.k.check(), null, "and that's it");
    assert.equal(r.asked.length, 3);
    assert.equal(r.said.length, 1);
  }
});

test("a laptop renamed in Tailscale answers to its new name", async () => {
  const r = link({ self: "travel.tail1.ts.net", hosts: ["laptop.tail1.ts.net"], says: served("laptop.tail1.ts.net", "http://127.0.0.1:3777") });
  await r.k.check();
  assert.deepEqual(r.hosts, ["travel.tail1.ts.net"]);
  assert.equal(r.asked.at(-1), SERVE);
  const same = link({ self: "travel.tail1.ts.net", hosts: ["laptop.tail1.ts.net"], says: served("travel.tail1.ts.net", "http://127.0.0.1:3777") });
  assert.match(await same.k.check(), /another name/);
  assert.equal(same.asked.length, 1, "Tailscale already has it");
});

test("the private link is left alone when it works, when it's something else of yours, and when it isn't on", async () => {
  const leaves = async (how, why) => {
    const r = link(how);
    assert.equal(await r.k.check(), null, why);
    assert.ok(!r.asked.includes(SERVE), why);
    assert.deepEqual(r.hosts, how.hosts || ["laptop.tail1.ts.net"], why);
  };
  await leaves({ says: served("laptop.tail1.ts.net", "http://127.0.0.1:3777") }, "it works");
  await leaves({ says: served("laptop.tail1.ts.net", "http://127.0.0.1:8080") }, "another app's port");
  await leaves({ says: served("laptop.tail1.ts.net", "http://192.168.1.9:3778") }, "another computer");
  await leaves({ says: JSON.stringify({ Web: { "laptop.tail1.ts.net:443": { Handlers: { "/": { Path: "C:\\\\files" } } } } }) }, "a folder you share");
  await leaves({ says: JSON.stringify({ TCP: { 443: { TCPForward: "127.0.0.1:9000" } } }) }, "a port you pass on");
  await leaves({ says: "this Tailscale doesn't know --json" }, "an answer it doesn't know");
  await leaves({ says: served("laptop.tail1.ts.net", "http://127.0.0.1:3778"), busy: [3778] }, "another Quant Terminal is on that port");
  await leaves({ on: false }, "not set up, or the public link");
  await leaves({ ts: "off" }, "Tailscale is disconnected");
  await leaves({ self: "", hosts: ["laptop.tail1.ts.net"] }, "Tailscale doesn't say its name");
  // refused: said once, and not tried every two minutes
  const no = link({ takes: false });
  for (let i = 0; i < 5; i++) await no.k.check();
  assert.equal(no.asked.filter((a) => a === SERVE).length, 1);
  assert.match(no.said.join(), /remote\.js setup/);
  no.clock += 3600001;
  await no.k.check();
  assert.equal(no.asked.filter((a) => a === SERVE).length, 2);
});

test("what Tailscale says about the laptop: its own full name only", () => {
  const peers = { a: { DNSName: "Laptop.tail1.ts.net.", Online: true }, b: { DNSName: "laptop-2.tail1.ts.net.", Online: false }, c: { DNSName: "old.tail1.ts.net." } };
  assert.equal(T.peerState(peers, "laptop.tail1.ts.net"), "on");
  assert.equal(T.peerState(peers, "laptop-2.tail1.ts.net"), "off");
  assert.equal(T.peerState(peers, "old.tail1.ts.net"), null);
  assert.equal(T.peerState(peers, "other.tail1.ts.net"), "gone");
  for (const none of [null, {}]) assert.equal(T.peerState(none, "laptop.tail1.ts.net"), null, "no list: it can't tell");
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
  const r = rig({ mine: OLD, laptop: NEW, previous: OLD, undone: NEW });
  assert.equal((await r.row("laptop")).state, "behind");
  assert.equal((await r.k.followLaptop()).ok, true);
  assert.deepEqual(r.sent.map((s) => [s.p, s.action]), [["/api/peer/update", "undo"]]);
  assert.equal(r.laptop, OLD);
});

test("a laptop that's newer, or on a version this PC never saw, isn't touched, and the list says so", async () => {
  let r = rig({ laptop: NEWER });
  assert.equal(await r.k.followLaptop(true), null);
  assert.equal((await r.row("laptop")).state, "newer");
  assert.match((await r.row("laptop")).text, /newer version than the PC/);
  r = rig({ laptop: STRANGE });
  assert.equal(await r.k.followLaptop(true), null);
  assert.match((await r.row("laptop")).text, /the PC doesn't have/);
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

test("only the PC brings machines along", async () => {
  const k = M.machineKeeper({ role: () => "laptop", laptopUrl: () => "http://x", current: async () => ({ sha: NEW, short: "b" }), fetch: async () => assert.fail("asked") });
  assert.equal(await k.followLaptop(true), null);
  await k.look();
  assert.deepEqual((await k.list()).list.map((x) => x.id), ["pc"]);
});

// ---------- the laptop asking the PC, and passing a version on ----------
test("the PC does what the laptop signed, and nothing else", async () => {
  // (both sides' keys are this one copy's here)
  const link = { url: "http://laptop", token: "t", cloudUrl: "http://cloud", fetch: async (u) => (assert.equal(u, "http://laptop/api/peer/key"), Response.json({ key: M.publicKey() })) };
  let sent;
  await M.askPc({ what: "with", with: { cloud: false } }, { url: "http://pc", token: "t", fetch: async (u, o) => (assert.equal(u, "http://pc/api/peer/from-laptop"), (sent = JSON.parse(o.body)), Response.json({ ok: true })) });
  assert.deepEqual(await M.fromLaptop(sent, link), { what: "with", with: { cloud: false } });
  const no = (b) => assert.rejects(M.fromLaptop(b, link), (e) => e.status === 403 && /doesn't know this laptop's signature/.test(e.message));
  await no({ ...sent, payload: sent.payload.replace("false", "true") });
  await no({ payload: sent.payload });
  await no({ payload: { what: "with" }, signature: sent.signature });
  await no(null);
  // a version signed for the laptop is not a request to the PC
  await no({ payload: "x", signature: M.sign(NEW, OLD, Buffer.from("x")) });
});

test("neither takes the cloud copy for the other, whatever address it's given", async () => {
  const link = { url: "http://cloud", token: "t", cloudUrl: "http://cloud", fetch: async () => assert.fail("asked the cloud copy") };
  assert.equal(await M.pcKey(link), null);
  await assert.rejects(M.fromLaptop({ payload: "{}", signature: "" }, link), /couldn't ask this laptop for its key/);
});

test("a laptop that updated itself while the PC was off isn't sent back", async () => {
  const r = rig({ mine: OLD, laptop: NEW, previous: OLD, undone: null });
  assert.equal(await r.k.followLaptop(true), null);
  assert.equal(r.sent.length, 0);
  assert.equal((await r.row("laptop")).state, "newer");
  r.passing = true;
  assert.match((await r.row("laptop")).text, /gets it from the laptop within a few minutes/);
});

// The laptop's side: a PC that's off, or on some version.
function lap({ pc = OLD, mine = NEW, direct = 1, answers = {} } = {}) {
  const r = { pc, mine, direct, asked: [], notes: [], answers };
  r.k = M.machineKeeper({
    role: () => "laptop",
    current: async () => ({ sha: r.mine, short: r.mine.slice(0, 7) }),
    running: async () => ({ sha: r.ran || r.mine }),
    compare: async (s) => (s === r.mine ? "same" : s === OLD ? "older" : s === NEWER ? "newer" : "unknown"),
    bundleFor: async (have) => ({ sha: r.mine, bundle: Buffer.from(`${have}..${r.mine}`) }),
    pcLink: () => ({ url: "http://pc", token: "t" }),
    notify: async (t) => r.notes.push(t),
    fetch: async (url, o) => {
      if (!r.pc) throw new Error("off");
      if (url.endsWith("/ping")) return Response.json({ role: "primary", build: r.pc, direct: r.direct, auto: true, wanted: true });
      const ask = JSON.parse(JSON.parse(o.body).payload);
      r.asked.push(ask);
      const a = r.answers[ask.what] || { status: 200, body: { canUpdate: true } };
      return Response.json(a.body, { status: a.status });
    },
  });
  return r;
}
test("installed on the laptop with the PC off: the PC gets it when it's back, once", async () => {
  const r = lap({ pc: null });
  await r.k.look();
  assert.equal(r.asked.length, 0, "nothing to pass on");
  M.passLater(NEW);
  await r.k.look();
  assert.equal(M.passing(), true, "the PC is still off");
  r.pc = OLD;
  r.ran = OLD;
  await r.k.look();
  assert.equal(r.asked.length, 0, "not before this laptop runs it");
  r.ran = NEW;
  await r.k.look();
  assert.deepEqual(r.asked.map((a) => a.what), ["file", "install"]);
  const { sha, bundle } = (await import("../lib/update.js")).readFile(r.asked[0].text);
  assert.deepEqual([sha, bundle.toString()], [NEW, `${OLD}..${NEW}`]);
  assert.equal(M.passing(), false);
  await r.k.look();
  assert.equal(r.asked.length, 2);
  assert.deepEqual(r.notes, []);
});

test("a PC that refuses it says why once; one that's ahead, or a laptop that went back, passes nothing on", async () => {
  let r = lap({ answers: { install: { status: 400, body: { error: "The new version failed its own tests." } } } });
  M.passLater(NEW);
  assert.deepEqual(await r.k.passOn(), { ok: false, text: "The new version failed its own tests." });
  assert.match(r.notes[0], /Your PC didn't take version bbbbbbb from your laptop: The new version failed/);
  assert.equal(M.passing(), false);
  r = lap({ answers: { install: { status: 409, body: { error: "An update is already running. Give it a minute." } } } });
  M.passLater(NEW);
  assert.equal(await r.k.passOn(), null);
  assert.equal(M.passing(), true, "tried again in a minute");
  for (const [pc, mine] of [[NEWER, NEW], [NEW, NEW], [OLD, OLD]]) {
    r = lap({ pc, mine });
    M.passLater(NEW);
    await r.k.passOn();
    assert.equal(r.asked.length, 0);
    assert.equal(M.passing(), false);
  }
  r = lap({ direct: 0 });
  M.passLater(NEW);
  await r.k.passOn();
  assert.equal(M.passing(), true, "a PC on a version from before this: when it's newer, or it takes it from GitHub");
});
