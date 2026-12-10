// The same sign-ins on the PC and the always-on cloud copy: the lists merge record by record (the later
// change wins, someone removed on either side is removed on both), a changed password signs that
// person out on the other copy too, nothing malformed gets in, and whose alerts each copy checks.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";

process.env.QT_OFFLINE = "1";
process.env.QT_PEER_ALLOW_LOCAL = "1";
const DATA = (process.env.QT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qt-people-sync-")));
after(() => fs.rmSync(DATA, { recursive: true, force: true }));
const store = await import("../lib/store.js");
const people = await import("../lib/people.js");
const peer = await import("../lib/peer.js");

// a port nobody answers on: the other copy, switched off
const closedPort = await new Promise((resolve) => {
  const s = net.createServer().listen(0, "127.0.0.1", () => {
    const { port } = s.address();
    s.close(() => resolve(port));
  });
});
const PW = "correct horse battery";
const clean = (d) => JSON.parse(JSON.stringify(d));
// a second copy that knows nobody yet: the same module, its list emptied
const freshCopy = () => {
  store.write("people", {});
  store.write("sessions", {});
  people._reset();
};
const signedIn = (token) => people.fromRequest({ headers: { cookie: `${people.COOKIE}=${token}` } });

let pcList, alice, bob;
test("every change is time-stamped, and someone removed is remembered", () => {
  let told = 0;
  const off = people.onChange(() => told++);
  people.setOwner({ name: "Stevo", password: PW });
  alice = people.addPerson({ name: "Alice", password: PW }).id;
  bob = people.addPerson({ name: "Bob", password: PW }).id;
  const carol = people.addPerson({ name: "Carol", password: PW }).id;
  people.removePerson(carol);
  off();
  assert.equal(told, 5, "each change tells the sync, which sends it to the other copy");
  pcList = clean(people.forPeer());
  assert.ok(pcList.owner.at > 0 && pcList.people.every((x) => x.at > 0));
  assert.deepEqual(pcList.people.map((x) => x.name), ["Alice", "Bob"]);
  assert.ok(pcList.removed[carol] > 0);
  // hashes only: no password in what goes to the other copy
  assert.ok(!JSON.stringify(pcList).includes(PW));
});

test("a copy that knows nobody takes the whole list, and the same name and password work there", () => {
  freshCopy();
  assert.equal(people.ownerReady(), false);
  let told = 0;
  const off = people.onChange(() => told++);
  assert.equal(people.adoptFromPeer(pcList), true);
  off();
  assert.equal(told, 0, "what came from the other copy isn't sent straight back");
  assert.deepEqual(clean(people.forPeer()), pcList);
  assert.equal(people.adoptFromPeer(pcList), false, "the second time, nothing changes");
  assert.equal(people.ownerReady(), true);
  assert.ok(people.signIn({ name: "stevo", password: PW }).token);
  assert.equal(people.signIn({ name: "Alice", password: PW }).mustChange, true, "a password you gave them still has to be changed");
});

test("people from before the time stamps are kept", () => {
  freshCopy();
  const old = clean(pcList);
  delete old.owner.at;
  old.people.forEach((x) => delete x.at);
  delete old.removed;
  assert.equal(people.adoptFromPeer(old), true);
  assert.deepEqual(people.forPeer().people.map((x) => x.name), ["Alice", "Bob"]);
  assert.equal(people.forPeer().owner.name, "Stevo");
});

test("the later change wins, and a new password signs that person out here", () => {
  freshCopy();
  people.adoptFromPeer(pcList);
  const here = people.startSession(alice);
  const rec = pcList.people.find((x) => x.id === alice);
  const older = { ...rec, hash: "a".repeat(128), at: rec.at - 1000 };
  assert.equal(people.adoptFromPeer({ ...pcList, people: [older] }), false);
  assert.equal(people.forPeer().people.find((x) => x.id === alice).hash, rec.hash);
  assert.equal(signedIn(here)?.id, alice);
  const newer = { ...rec, hash: "b".repeat(128), at: rec.at + 1000 };
  assert.equal(people.adoptFromPeer({ ...pcList, people: [newer] }), true);
  assert.equal(people.forPeer().people.find((x) => x.id === alice).hash, "b".repeat(128));
  assert.equal(signedIn(here), null);
});

test("a new password for you on the other copy signs your devices out here too", () => {
  freshCopy();
  people.adoptFromPeer(pcList);
  const mine = people.startSession("owner");
  assert.equal(signedIn(mine)?.owner, true);
  people.adoptFromPeer({ ...pcList, owner: { ...pcList.owner, hash: "c".repeat(128), at: pcList.owner.at + 1 } });
  assert.equal(signedIn(mine), null);
});

test("someone removed on the other copy is removed here, and signed out", () => {
  freshCopy();
  people.adoptFromPeer(pcList);
  const theirs = people.startSession(bob);
  const at = pcList.people.find((x) => x.id === bob).at + 1;
  assert.equal(people.adoptFromPeer({ ...pcList, removed: { ...pcList.removed, [bob]: at } }), true);
  assert.deepEqual(people.forPeer().people.map((x) => x.name), ["Alice"]);
  assert.equal(signedIn(theirs), null);
  // and the old list doesn't bring them back
  assert.equal(people.adoptFromPeer(pcList), false);
  assert.deepEqual(people.forPeer().people.map((x) => x.name), ["Alice"]);
});

test("someone added again after being removed comes back", () => {
  freshCopy();
  const rec = pcList.people.find((x) => x.id === bob);
  people.adoptFromPeer({ ...pcList, removed: { [bob]: rec.at - 1 } });
  assert.ok(people.forPeer().people.some((x) => x.id === bob));
});

test("nothing malformed gets in", () => {
  freshCopy();
  const good = pcList.people.find((x) => x.id === alice);
  const bad = [
    { ...good, id: "../../owner" },
    { ...good, id: "f".repeat(16), hash: "not a hash" },
    { ...good, id: "e".repeat(16), salt: "x" },
    { ...good, id: "d".repeat(16), name: "  padded  " },
    { ...good, id: "c".repeat(16), name: "x".repeat(41) },
    { ...good, id: "b".repeat(16), name: 7 },
    null,
    "Alice",
  ];
  assert.equal(people.adoptFromPeer({ owner: { ...pcList.owner, hash: "short" }, people: bad, removed: { "not-an-id": Date.now() } }), false);
  assert.equal(people.ownerReady(), false);
  assert.deepEqual(people.forPeer().people, []);
  for (const doc of [null, "x", 5, [], {}]) assert.equal(people.adoptFromPeer(doc), false);
});

test("a sign-in change here goes to the other copy, with the rest of the workspace", () => {
  freshCopy();
  people.adoptFromPeer(pcList);
  const sent = peer.workspace().people;
  assert.deepEqual(clean(sent), pcList);
  // and the other copy's workspace brings its list even when its charts aren't newer
  freshCopy();
  store.write("state", { savedAt: Date.now() + 60000 });
  assert.equal(peer.adopt({ app: "quant-terminal", savedAt: 1, state: {}, people: pcList }), true);
  assert.equal(people.forPeer().owner.name, "Stevo");
  assert.equal(peer.adopt({ app: "quant-terminal", savedAt: 1, state: {}, people: pcList }), false);
});

// ---------- whose alerts each copy checks ----------
let tick = 0;
const writeConf = (file, value) => {
  const f = path.join(DATA, file);
  if (value === null) fs.rmSync(f, { force: true });
  else fs.writeFileSync(f, JSON.stringify(value));
  // a new time each write, so the settings are read again however fast the test runs
  if (value !== null) fs.utimesSync(f, new Date(), new Date(Date.now() + ++tick * 1000));
};
const link = (role, extra = {}) => writeConf("peer.json", { role, peer: `http://127.0.0.1:${closedPort}`, token: "t".repeat(48), ...extra });
const publicLink = (on) => writeConf("remote.json", { hosts: ["qt-cloud.example.ts.net"], ...(on ? { public: true } : {}) });

test("without a cloud copy, every alert runs on the PC", async () => {
  writeConf("peer.json", null);
  publicLink(true);
  assert.deepEqual(await peer.alertsToRun(), { owner: true, guests: true });
});

test("the PC checks the alerts of the people you let in unless the public link is on the cloud copy", async () => {
  publicLink(false);
  link("primary");
  assert.deepEqual(await peer.alertsToRun(), { owner: true, guests: true });
  link("primary", { cloudPublic: true });
  assert.deepEqual(await peer.alertsToRun(), { owner: true, guests: false });
});

test("the cloud copy checks theirs while it has the public link, and yours while the PC is off", async () => {
  publicLink(false);
  link("standby");
  assert.deepEqual(await peer.alertsToRun(), { owner: true, guests: false }, "the PC isn't answering here");
  publicLink(true);
  link("standby", { cloudPublic: true }); // only the PC's file says this; the cloud copy goes by its own public link
  assert.deepEqual(await peer.alertsToRun(), { owner: true, guests: true });
});
