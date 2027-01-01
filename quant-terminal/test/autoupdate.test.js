// Updates by themselves (lib/autoupdate.js): only while futures are closed, a message after each,
// a failed version left alone, and the cloud copy brought along.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { tidy } from "./helpers.js";

process.env.QT_OFFLINE = "1";
process.env.QT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qt-autoupdate-"));
const A = await import("../lib/autoupdate.js");
const store = await import("../lib/store.js");

const at = (iso) => new Date(iso);
// New York times (from the comments) in winter and summer time
const MON_510PM = "2026-12-07T22:10:00Z";
const MON_510PM_SUMMER = "2026-07-06T21:10:00Z";
const MON_3PM = "2026-12-07T20:00:00Z";
const MON_550PM = "2026-12-07T22:50:00Z";
const SAT_10AM = "2026-12-05T15:00:00Z";
const SUN_530PM = "2026-12-06T22:30:00Z";
const SUN_610PM = "2026-12-06T23:10:00Z";
const FRI_459PM = "2026-12-04T21:59:00Z";
const FRI_5PM = "2026-12-04T22:00:00Z";

test("it installs only while futures are closed, with time to spare before 6 PM", () => {
  assert.equal(A.quietNow(at(MON_510PM)), true, "the daily break");
  assert.equal(A.quietNow(at(MON_510PM_SUMMER)), true, "in summer time too");
  assert.equal(A.quietNow(at(MON_3PM)), false, "trading");
  assert.equal(A.quietNow(at(MON_550PM)), false, "too close to the 6 PM open");
  assert.equal(A.quietNow(at(SAT_10AM)), true, "Saturday");
  assert.equal(A.quietNow(at(SUN_530PM)), true, "Sunday before the open");
  assert.equal(A.quietNow(at(SUN_610PM)), false, "Sunday after the open");
  assert.equal(A.quietNow(at(FRI_459PM)), false, "Friday still trading");
  assert.equal(A.quietNow(at(FRI_5PM)), true, "Friday after the close");
  // holidays and early closes, as CME has them
  for (const [when, want, what] of [
    ["2026-12-31T21:59:00Z", false, "New Year's Eve, still trading"],
    ["2027-01-01T01:30:00Z", true, "New Year's Eve, 8:30 PM: shut until Sunday"],
    ["2027-01-01T15:10:00Z", true, "New Year's Day"],
    ["2026-12-24T18:30:00Z", false, "24 December, 1:30 PM: metals trade until 1:45"],
    ["2026-12-24T18:50:00Z", true, "24 December, 1:50 PM: everything shut"],
    ["2026-12-25T15:00:00Z", true, "Christmas"],
    ["2027-01-18T18:30:00Z", false, "Martin Luther King Day, 1:30 PM: metals and currencies still trade"],
    ["2027-01-18T22:50:00Z", false, "ten minutes before they open again"],
  ])
    assert.equal(A.quietNow(at(when)), want, what);
});

test("the next chance is the next break", () => {
  assert.equal(A.nextQuiet(at(MON_3PM)).toISOString(), "2026-12-07T22:00:00.000Z", "Monday 5 PM New York");
  assert.equal(A.nextQuiet(at(SUN_610PM)).toISOString(), "2026-12-07T22:00:00.000Z", "from Sunday evening, Monday 5 PM");
  assert.equal(A.nextQuiet(at(SAT_10AM)).toISOString(), at(SAT_10AM).toISOString(), "now, when it's already quiet");
});

test("the cloud copy's machine name comes from its address", () => {
  assert.equal(A.cloudName("https://qt-cloud.tail1234.ts.net"), "qt-cloud");
  assert.equal(A.cloudName(""), null);
  assert.equal(A.cloudName("http://evil;rm -rf"), null);
});

// An updater with everything swapped for stand-ins.
function rig({ when = MON_510PM, newer = "b".repeat(40), applyFails = null, role = "primary", cloudSha, mine = "a".repeat(40) } = {}) {
  const r = { clock: at(when), applied: 0, restarted: 0, notes: [], deployed: [], mine, cloudSha };
  r.u = A.autoUpdater({
    now: () => r.clock,
    check: async () => ({ ok: true, canUpdate: !!newer, latest: newer ? { sha: newer, short: newer.slice(0, 7) } : null }),
    apply: async () => {
      r.applied++;
      if (applyFails) throw Object.assign(new Error(applyFails), { status: applyFails.includes("already") ? 409 : 400 });
      r.mine = newer;
      return { sha: newer, to: newer.slice(0, 7), tests: 412, commits: ["Faster charts", "Laptop link"] };
    },
    current: async () => ({ sha: r.mine, short: r.mine.slice(0, 7) }),
    restart: () => r.restarted++,
    notify: async (t) => r.notes.push(t),
    peerRole: () => role,
    peerUrl: () => "https://qt-cloud.tail1234.ts.net",
    cloudBuild: async () => r.cloudSha,
    deploy: async (name) => (r.deployed.push(name), r.deployResult || { ok: true, text: "" }),
  });
  return r;
}
const reset = () => store.write("autoupdate", {});

test("during the break it installs the new version and restarts; the new one says so on Discord", async () => {
  reset();
  const r = rig();
  assert.equal(await r.u.tick(), "updated");
  assert.equal(r.applied, 1);
  assert.equal(r.restarted, 1);
  assert.equal(r.notes.length, 0, "nothing said until the new version is running");
  // ...the new version starts
  const text = await rig({ mine: "b".repeat(40) }).u.afterRestart();
  assert.match(text, /updated itself to version bbbbbbb \(all 412 tests passed\) and it's running\. New: Faster charts; Laptop link/);
  assert.equal(A.settings().pending, null, "said once");
  assert.equal(A.status().last.kind, "good");
});

test("if the new version wouldn't start, the one before (back by itself) says so", async () => {
  reset();
  await rig().u.tick();
  const back = rig({ mine: "a".repeat(40) });
  const text = await back.u.afterRestart();
  assert.match(text, /didn't start, so it went back to version aaaaaaa/);
  assert.deepEqual(back.notes, [text]);
});

test("while futures trade, nothing happens", async () => {
  reset();
  const r = rig({ when: MON_3PM });
  assert.equal(await r.u.tick(), null);
  assert.equal(r.applied, 0);
});

test("turned off, nothing happens (not even the cloud copy)", async () => {
  reset();
  A.setOn(false);
  const r = rig({ cloudSha: "c".repeat(40) });
  assert.equal(await r.u.tick(), null);
  assert.equal(r.applied, 0);
  assert.deepEqual(r.deployed, []);
  assert.equal(A.setOn(true).on, true);
});

test("a version that failed is said once and left alone until a newer one comes", async () => {
  reset();
  const r = rig({ applyFails: "The new version failed its own tests, so nothing changed: two is two." });
  assert.equal(await r.u.tick(), "failed");
  assert.match(r.notes[0], /didn't update itself to version bbbbbbb: The new version failed its own tests.*It tries again when a newer version is on GitHub/);
  assert.equal(await r.u.tick(), null);
  assert.equal(r.applied, 1, "not tried again");
  assert.equal(r.notes.length, 1, "not said again");
  const newer = rig({ newer: "d".repeat(40) });
  assert.equal(await newer.u.tick(), "updated");
});

test("an Update now running at the same moment isn't counted as a failure", async () => {
  reset();
  const r = rig({ applyFails: "An update is already running. Give it a minute." });
  assert.equal(await r.u.tick(), null);
  assert.equal(A.settings().skip, undefined);
  assert.equal(r.notes.length, 0);
});

test("the cloud copy (standby) never updates itself: the PC brings it its updates", async () => {
  reset();
  const r = rig({ role: "standby" });
  assert.equal(await r.u.tick(), null);
  assert.equal(r.applied, 0);
});

test("the cloud copy follows the PC's version, and isn't pestered when it couldn't", async () => {
  reset();
  // up to date already: nothing to copy
  let r = rig({ newer: null, cloudSha: "a".repeat(40) });
  await r.u.tick();
  assert.deepEqual(r.deployed, []);
  // off: nothing to copy to
  r = rig({ newer: null, cloudSha: undefined });
  await r.u.tick();
  assert.deepEqual(r.deployed, []);
  // an older copy, or one that doesn't say (made before this)
  for (const cloudSha of ["c".repeat(40), null]) {
    reset();
    r = rig({ newer: null, cloudSha });
    await r.u.tick();
    assert.deepEqual(r.deployed, ["qt-cloud"]);
  }
  // it didn't take it: one message, and not tried again for a while
  reset();
  r = rig({ newer: null, cloudSha: "c".repeat(40) });
  r.deployResult = { ok: false, text: "Couldn't copy to the server." };
  await r.u.tick();
  await r.u.tick();
  assert.equal(r.deployed.length, 1);
  assert.equal(r.notes.length, 1);
  assert.match(r.notes[0], /cloud copy didn't take version aaaaaaa: Couldn't copy to the server\. At the PC, run: node scripts\/cloud\.js deploy/);
  assert.equal(A.status().cloud.ok, false, "the Updates page shows it");
  r.clock = new Date(r.clock.getTime() + 7 * 3600000 + 86400000 * 5); // Saturday, hours later
  await r.u.tick();
  assert.equal(r.deployed.length, 2, "tried again later");
  // not on the PC without a cloud copy
  reset();
  r = rig({ newer: null, role: null, cloudSha: "c".repeat(40) });
  await r.u.tick();
  assert.deepEqual(r.deployed, []);
});

test("right after the PC starts (an update, or Go back, from any device), the cloud copy follows, even while futures trade", async () => {
  reset();
  process.env.QT_CLOUD_SOON_MS = "5";
  const r = rig({ when: MON_3PM, newer: null, cloudSha: "c".repeat(40) });
  r.u.start();
  for (let i = 0; i < 100 && !r.deployed.length; i++) await new Promise((ok) => setTimeout(ok, 10));
  r.u.stop();
  delete process.env.QT_CLOUD_SOON_MS;
  assert.deepEqual(r.deployed, ["qt-cloud"]);
  assert.equal(r.applied, 0, "the PC itself doesn't update outside the break");
});

test("asked for on the Updates page, the cloud copy is tried again even after a recent failed try", async () => {
  reset();
  const r = rig({ newer: null, cloudSha: "c".repeat(40) });
  r.deployResult = { ok: false, text: "Couldn't copy to the server." };
  await r.u.cloudFollow();
  await r.u.cloudFollow();
  assert.equal(r.deployed.length, 1, "by itself, not again for a while");
  r.deployResult = { ok: true, text: "" };
  await r.u.cloudFollow(true);
  assert.equal(r.deployed.length, 2);
});

test("deployCloud reports what the deploy said when it didn't work", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "qt-autoupdate-root-"));
  fs.mkdirSync(path.join(root, "scripts"));
  fs.writeFileSync(path.join(root, "scripts", "cloud.js"), 'console.log("1. Packing"); console.log("NOT READY: " + process.argv.slice(2).join(" ")); process.exitCode = 1;\n');
  const r = await A.deployCloud("qt-cloud", root);
  assert.deepEqual(r, { ok: false, text: "NOT READY: deploy qt-cloud --auto" }, "what went wrong, not the steps before it");
  // a warning Node prints on its own isn't a reason
  fs.writeFileSync(path.join(root, "scripts", "cloud.js"), 'console.log("NOT READY: it is off."); console.error("(node:123) ExperimentalWarning: something\\n(Use `node --trace-warnings ...` to show where the warning was created)"); process.exitCode = 1;\n');
  assert.deepEqual(await A.deployCloud("qt-cloud", root), { ok: false, text: "NOT READY: it is off." });
  fs.writeFileSync(path.join(root, "scripts", "cloud.js"), 'console.log("READY.");\n');
  assert.deepEqual(await A.deployCloud("qt-cloud", root), { ok: true, text: "" });
  tidy(root);
});

// A git pull by hand (or Claude Code's at the start of a session) changes the files under the
// running copy: it keeps the old code, and GitHub's side says "up to date".
function pulledByHand({ when = MON_510PM, checkFails = null } = {}) {
  const r = { clock: at(when), restarts: 0, updates: 0, notes: [], checks: 0 };
  r.u = A.autoUpdater({
    now: () => r.clock,
    check: async () => ({ ok: true, canUpdate: false, latest: null }),
    apply: async () => r.updates++,
    current: async () => ({ sha: "d".repeat(40), short: "ddddddd" }),
    runningBuild: async () => ({ sha: "c".repeat(40), short: "ccccccc" }),
    restart: () => r.updates++,
    restartOnly: () => r.restarts++,
    startupCheck: async () => {
      r.checks++;
      if (checkFails) throw new Error(checkFails);
    },
    notify: async (t) => r.notes.push(t),
    peerRole: () => null,
  });
  return r;
}

test("files pulled by hand under the running copy: it restarts onto them at the break, and says so after", async () => {
  reset();
  const busy = pulledByHand({ when: MON_3PM });
  assert.equal(await busy.u.tick(), null, "never while trading");
  assert.equal(busy.restarts, 0);
  const r = pulledByHand();
  assert.equal(await r.u.tick(), "restarted");
  assert.deepEqual([r.checks, r.restarts, r.updates], [1, 1, 0]);
  // the new process, running the files here
  const after = A.autoUpdater({ current: async () => ({ sha: "d".repeat(40), short: "ddddddd" }), notify: async (t) => r.notes.push(t) });
  assert.match(await after.afterRestart(), /restarted itself to run the version already on this PC \(version ddddddd\)/);
  assert.equal(r.notes.length, 1);
  // tried once per version: no loop if it comes back up on the old one somehow
  assert.equal(await pulledByHand().u.tick(), null);
});

test("files pulled by hand that don't load: it keeps running and says why, once", async () => {
  reset();
  const r = pulledByHand({ checkFails: "The new version didn't pass its start-up check, so nothing changed: SyntaxError" });
  assert.equal(await r.u.tick(), "failed");
  assert.equal(r.restarts, 0);
  assert.match(r.notes[0], /files on this PC changed to version ddddddd, but it kept running the version before: .*SyntaxError/);
  assert.equal(await r.u.tick(), null, "said once");
  assert.equal(r.notes.length, 1);
});

test("the laptop leaves updating to the PC while it's on", async () => {
  let pcOn = true;
  let applied = 0;
  const u = A.autoUpdater({
    now: () => at(MON_510PM),
    check: async () => ({ ok: true, canUpdate: true, latest: { sha: "c".repeat(40), short: "ccccccc" } }),
    apply: async () => (applied++, { sha: "c".repeat(40), tests: 1, commits: [] }),
    current: async () => ({ sha: "b".repeat(40), short: "bbbbbbb" }),
    restart: () => {},
    peerRole: () => "laptop",
    notify: async () => {},
    leaveToPc: async () => pcOn,
  });
  assert.equal(await u.tick(), null);
  assert.equal(applied, 0);
  pcOn = false;
  assert.equal(await u.tick(), "updated");
  assert.equal(applied, 1);
});

// ---------- the ticks on the Updates page ----------
test("the cloud copy unticked is left alone, one copy goes at a time, and never a version not started here yet", async () => {
  let wanted = false;
  let ran = "a".repeat(40);
  let copies = 0;
  let going = 0;
  const u = A.autoUpdater({
    current: async () => ({ sha: "b".repeat(40), short: "bbbbbbb" }),
    runningBuild: async () => ({ sha: ran }),
    peerRole: () => "primary",
    peerUrl: () => "https://qt-cloud.tail1.ts.net",
    cloudBuild: async () => "0".repeat(40),
    cloudWanted: () => wanted,
    deploy: async () => {
      copies++;
      assert.equal(++going, 1, "two at once");
      assert.equal(u.cloudGoing(), true);
      await new Promise((ok) => setTimeout(ok, 20));
      going--;
      return { ok: true, text: "" };
    },
    notify: async () => {},
  });
  assert.equal(await u.cloudFollow(true), null, "unticked");
  wanted = true;
  assert.equal(await u.cloudFollow(true), null, "this PC still runs the one before");
  ran = "b".repeat(40);
  await Promise.all([u.cloudFollow(true), u.cloudFollow(), u.cloudFollow(true)]);
  assert.equal(copies, 1);
  assert.equal(u.cloudGoing(), false);
});
