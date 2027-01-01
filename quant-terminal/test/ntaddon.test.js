// NinjaTrader's add-on follows updates by itself: copied in while futures are closed, NinjaTrader
// compiles it, and if NinjaTrader doesn't load it, the one before goes back so the bridge (and your
// own NinjaScript compiling) keeps working.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { tidy } from "./helpers.js";

process.env.QT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qt-ntaddon-data-"));
const N = await import("../lib/ntaddon.js");
const store = await import("../lib/store.js");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "qt-ntaddon-"));
const home = path.join(tmp, "home");
const nt = path.join(home, "Documents", "NinjaTrader 8");
const addons = path.join(nt, "bin", "Custom", "AddOns");
const installed = path.join(addons, "QuantTerminalBridge.cs");
const source = path.join(tmp, "QuantTerminalBridge.cs");
const OLD = 'public const string Version = "1.0.0"; // old\n';
const NEW = 'public const string Version = "1.1.0"; // new\n';
fs.writeFileSync(source, NEW);

let clock = Date.UTC(2026, 11, 9, 22, 10); // 5:10 PM New York, the daily break
let quiet = true;
let running = "1.0.0"; // the version NinjaTrader has loaded; null: NinjaTrader closed
const said = [];
const look = () =>
  N.syncAddon({
    source,
    folders: N.ninjaTraderFolders(home),
    bridge: async () => (running ? { ok: true, version: running } : null),
    quiet: () => quiet,
    now: () => clock,
    notify: async (t) => said.push(t),
  });
const fresh = (content = OLD) => {
  fs.mkdirSync(addons, { recursive: true });
  fs.writeFileSync(installed, content);
  store.write("ntaddon", {});
  said.length = 0;
  quiet = true;
  running = "1.0.0";
};

test("the version is read from the add-on's own code", () => {
  assert.equal(N.versionOf(NEW), "1.1.0");
  assert.equal(N.versionOf(fs.readFileSync(N.ADDON, "utf8")), /Version = "([^"]+)"/.exec(fs.readFileSync(N.ADDON, "utf8"))[1]);
});

test("never installed here (setup does that once): nothing is written", async () => {
  fs.mkdirSync(path.join(nt, "bin", "Custom"), { recursive: true });
  assert.equal(await look(), "none");
  assert.equal(fs.existsSync(installed), false);
});

test("while futures trade, it waits", async () => {
  fresh();
  quiet = false;
  assert.equal(await look(), "wait");
  assert.equal(fs.readFileSync(installed, "utf8"), OLD);
});

test("futures closed: the new add-on goes in, and once NinjaTrader runs it, a message says so", async () => {
  fresh();
  assert.equal(await look(), "copied");
  assert.equal(fs.readFileSync(installed, "utf8"), NEW);
  assert.equal(fs.readFileSync(path.join(store.DATA_DIR, "ntaddon-previous.cs"), "utf8"), OLD, "the one before is kept");
  assert.equal(N.status().waiting, "1.1.0");
  running = "1.1.0"; // NinjaTrader compiled it
  assert.equal(await look(), "done");
  assert.match(said[0], /updated itself to 1\.1\.0/);
  assert.equal(N.status().waiting, null);
  assert.equal(await look(), "none", "and then nothing more to do");
});

test("NinjaTrader doesn't load it: nudged once, then the one before goes back, with what to do", async () => {
  fresh();
  assert.equal(await look(), "copied");
  assert.equal(await look(), "wait", "it gives NinjaTrader three minutes");
  clock += 3 * 60000;
  assert.equal(await look(), "nudged");
  assert.equal(fs.readFileSync(installed, "utf8"), NEW);
  clock += 3 * 60000;
  assert.equal(await look(), "putBack");
  assert.equal(fs.readFileSync(installed, "utf8"), OLD, "NinjaTrader keeps compiling, and the bridge works as before");
  assert.match(said[0], /didn't load the new Quant Terminal add-on \(1\.1\.0\).*1\.0\.0.*put back.*NinjaScript Editor.*Try again/);
  assert.equal(N.status().failed, "1.1.0");
  clock += 60 * 60000;
  assert.equal(await look(), "wait", "not over and over");
  assert.equal(fs.readFileSync(installed, "utf8"), OLD);
});

test("one that didn't load is tried again half a day later, only while futures are closed, and said once", async () => {
  fresh();
  await look();
  await fails();
  clock += 12 * 3600000;
  quiet = false;
  assert.equal(await look(), "wait", "futures are open");
  quiet = true;
  assert.equal(await look(), "copied");
  assert.equal(N.status().failed, null);
  await fails();
  assert.equal(fs.readFileSync(installed, "utf8"), OLD);
  assert.equal(said.length, 1, "one message, not one a day");
  clock += 12 * 3600000;
  assert.equal(await look(), "copied");
  running = "1.1.0"; // the editor window was open this time
  assert.equal(await look(), "done");
  assert.match(said[1], /updated itself to 1\.1\.0/);
  assert.equal(N.status().failed, null);
});

test("Try again: refused while futures are open, else it's tried at once", async () => {
  fresh();
  await look();
  await fails();
  await assert.rejects(N.tryAgain({ quiet: false }), { status: 409, message: /Futures are open/ });
  assert.equal(N.status().failed, "1.1.0");
  const stop = N.keepUpToDate({ source, folders: N.ninjaTraderFolders(home), bridge: async () => ({ ok: true, version: running }), quiet: () => quiet, now: () => clock, notify: async (t) => said.push(t) });
  const r = await N.tryAgain({ quiet: true });
  stop();
  assert.equal(r.addon.waiting, "1.1.0");
  assert.equal(fs.readFileSync(installed, "utf8"), NEW);
  running = "1.1.0";
  assert.equal(await look(), "done");
});

test("compiled by hand after it didn't load: the Updates page stops saying it failed", async () => {
  fresh();
  await look();
  await fails();
  running = "1.1.0";
  quiet = false;
  assert.equal(await look(), "done");
  assert.match(said.at(-1), /runs the new Quant Terminal add-on \(1\.1\.0\)/);
  assert.equal(N.status().failed, null);
  assert.equal(await look(), "none");
});

test("copied in by setup but not compiled yet: it's saved again to nudge NinjaTrader", async () => {
  fresh(NEW);
  assert.equal(await look(), "nudged");
  running = "1.1.0";
  assert.equal(await look(), "done");
});

test("NinjaTrader closed: copied in, and looked at again once it's running", async () => {
  fresh();
  running = null;
  assert.equal(await look(), "copied");
  assert.equal(await look(), "wait");
  running = "1.1.0";
  assert.equal(await look(), "done");
});

// Two updates in one futures break: the second arrives while NinjaTrader is still being given the
// first one, or has it running, or never had it.
const NEWER = 'public const string Version = "1.2.0"; // newer\n';
const second = async (fn) => {
  fs.writeFileSync(source, NEWER);
  try {
    await fn();
  } finally {
    fs.writeFileSync(source, NEW);
  }
};
const fails = async () => {
  clock += 3 * 60000;
  assert.equal(await look(), "nudged");
  clock += 3 * 60000;
  assert.equal(await look(), "putBack");
};

test("a second update before the first has run: if it doesn't load, back to the one that last ran, not the untried one", async () => {
  fresh();
  assert.equal(await look(), "copied");
  await second(async () => {
    assert.equal(await look(), "copied");
    assert.equal(fs.readFileSync(installed, "utf8"), NEWER);
    await fails();
    assert.equal(fs.readFileSync(installed, "utf8"), OLD);
    assert.match(said.at(-1), /\(1\.2\.0\).*\(1\.0\.0\) was put back/);
  });
});

test("a second update once the first runs, even before that was noticed: back to the first if it doesn't load", async () => {
  fresh();
  assert.equal(await look(), "copied");
  running = "1.1.0"; // running, but not looked at yet
  await second(async () => {
    assert.equal(await look(), "copied");
    await fails();
    assert.equal(fs.readFileSync(installed, "utf8"), NEW);
  });
});

test("a version skipped: straight from the oldest to the newest, in and out", async () => {
  fresh();
  await second(async () => {
    assert.equal(await look(), "copied");
    running = "1.2.0";
    assert.equal(await look(), "done");
    assert.match(said.at(-1), /updated itself to 1\.2\.0/);
    fresh();
    assert.equal(await look(), "copied");
    await fails();
    assert.equal(fs.readFileSync(installed, "utf8"), OLD);
  });
});

test("Quant Terminal put back to the version before: NinjaTrader's add-on follows it back", async () => {
  fresh(NEWER);
  running = "1.2.0";
  assert.equal(await look(), "copied");
  assert.equal(fs.readFileSync(installed, "utf8"), NEW);
  running = "1.1.0";
  assert.equal(await look(), "done");
});

test("the practice bridge is left alone", async () => {
  fresh();
  const r = await N.syncAddon({ source, folders: N.ninjaTraderFolders(home), bridge: async () => ({ demo: true, version: "demo" }), quiet: () => true, now: () => clock });
  assert.equal(r, "none");
  assert.equal(fs.readFileSync(installed, "utf8"), OLD);
});

test.after(() => tidy(tmp));
