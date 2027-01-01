// NinjaTrader's add-on follows updates by itself: copied in while futures are closed, NinjaTrader
// compiles it, and if NinjaTrader doesn't load it, the one before goes back so the bridge (and your
// own NinjaScript compiling) keeps working. An add-on that loads new versions itself (from 1.4.0 on)
// gets them in a place of their own, without NinjaTrader's editor.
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

// ---------- from 1.4.0 on: the add-on loads new versions itself ----------
const A = 'public const string Version = "2.0.0"; internal static class QtHost { }\n';
const B = A.replace("2.0.0", "2.1.0");
const live = path.join(nt, "QuantTerminal", "QuantTerminalBridge.cs");
let health = null; // what NinjaTrader's add-on says
const at = (version, load = null) => ({ ok: true, version, host: { number: 1, builtIn: "2.0.0", load } });
const lookB = (bridge = async () => health) => N.syncAddon({ source, folders: N.ninjaTraderFolders(home), bridge, quiet: () => quiet, now: () => clock, notify: async (t) => said.push(t) });
const own = async (fn) => {
  fresh(A);
  fs.rmSync(path.dirname(live), { recursive: true, force: true });
  fs.rmSync(path.join(store.DATA_DIR, "ntaddon-previous.cs"), { force: true });
  fs.writeFileSync(source, B);
  health = at("2.0.0");
  try {
    await fn();
  } finally {
    fs.writeFileSync(source, NEW);
  }
};

test("an add-on that loads new versions itself: no editor, and NinjaTrader's own copy only follows once it runs", () =>
  own(async () => {
    quiet = false;
    assert.equal(await lookB(), "wait", "not while futures trade");
    assert.equal(fs.existsSync(live), false);
    quiet = true;
    assert.equal(await lookB(), "placed");
    assert.equal(fs.readFileSync(live, "utf8"), B);
    assert.equal(fs.readFileSync(installed, "utf8"), A, "the one NinjaTrader compiles stays until the new one is proven");
    assert.equal(await lookB(), "wait");
    health = at("2.1.0", { version: "2.1.0", ok: true });
    assert.equal(await lookB(), "done");
    assert.match(said[0], /updated itself to 2\.1\.0 and it's running\.$/);
    assert.equal(fs.readFileSync(installed, "utf8"), B);
    assert.equal(await lookB(), "none");
  }));

test("one that doesn't load: the last good one goes back there, its reason is passed on, and it's tried again later", () =>
  own(async () => {
    assert.equal(await lookB(), "placed");
    health = at("2.0.0", { version: "2.1.0", ok: false, error: "it didn't compile: line 7" });
    quiet = false; // said at once, whatever the hour: nothing restarts
    assert.equal(await lookB(), "putBack");
    assert.equal(fs.readFileSync(live, "utf8"), A);
    assert.equal(fs.readFileSync(installed, "utf8"), A);
    assert.match(said[0], /couldn't load its new version \(2\.1\.0\), so 2\.0\.0 goes on.*line 7.*Claude/);
    quiet = true;
    assert.equal(await lookB(), "wait");
    clock += 12 * 3600000;
    health = at("2.0.0", { version: "2.0.0", ok: true });
    assert.equal(await lookB(), "placed");
    health = at("2.0.0", { version: "2.1.0", ok: false, error: "again" });
    assert.equal(await lookB(), "putBack");
    assert.equal(said.length, 1, "one message a version");
  }));

test("it says nothing for three minutes: taken as not loaded", () =>
  own(async () => {
    assert.equal(await lookB(), "placed");
    clock += 3 * 60000;
    assert.equal(await lookB(), "putBack");
    assert.equal(fs.readFileSync(live, "utf8"), A);
  }));

test("NinjaTrader closed: it's ready for when that starts, however long that takes", () =>
  own(async () => {
    health = null;
    assert.equal(await lookB(), "placed");
    clock += 40 * 3600000;
    assert.equal(await lookB(), "wait");
    health = at("2.0.0"); // just started: its own copy answers first
    clock += 1000;
    fs.utimesSync(live, new Date(), new Date());
    health = at("2.1.0", { version: "2.1.0", ok: true });
    assert.equal(await lookB(), "done");
  }));

test("a second update before the first loaded: if that one fails, back to the one that ran", () =>
  own(async () => {
    assert.equal(await lookB(), "placed");
    fs.writeFileSync(source, A.replace("2.0.0", "2.2.0"));
    assert.equal(await lookB(), "placed");
    health = at("2.0.0", { version: "2.2.0", ok: false, error: "no" });
    assert.equal(await lookB(), "putBack");
    assert.equal(fs.readFileSync(live, "utf8"), A);
  }));

test("getting the first one that loads itself in still takes the editor, and it says that's the last time", () =>
  own(async () => {
    fs.writeFileSync(installed, OLD);
    health = { ok: true, version: "1.0.0" };
    assert.equal(await lookB(), "copied");
    assert.equal(fs.readFileSync(installed, "utf8"), B);
    health = null; // NinjaTrader closed meanwhile: not taken for one that loads itself
    clock += 3600000;
    assert.equal(await lookB(), "wait");
    assert.equal(fs.existsSync(live), false);
    health = at("2.1.0");
    assert.equal(await lookB(), "done");
    assert.match(said[0], /From now on, new versions load by themselves/);
    assert.equal(fs.readFileSync(live, "utf8"), B, "both copies in step");
  }));

test("an add-on that tried loading there and couldn't: said at once, and the next one goes in with the editor", () =>
  own(async () => {
    fs.writeFileSync(source, A);
    const cant = (version) => ({ ...at(version), host: { ...at(version).host, canLoad: false, why: "it didn't compile: CS0012." } });
    health = cant("2.0.0");
    assert.equal(await lookB(), "none");
    assert.match(said[0], /\(2\.0\.0\) works, but can't load newer versions by itself.*CS0012.*NinjaScript Editor window is open/);
    assert.equal(await lookB(), "none");
    assert.equal(said.length, 1, "said once");
    fs.writeFileSync(source, B);
    assert.equal(await lookB(), "copied");
    assert.equal(fs.readFileSync(installed, "utf8"), B);
    health = cant("2.1.0");
    assert.equal(await lookB(), "done");
    assert.doesNotMatch(said.at(-1), /by themselves/);
  }));

test("setup puts it in both places, so an older one left there never takes over", () =>
  own(async () => {
    fs.mkdirSync(path.dirname(live), { recursive: true });
    fs.writeFileSync(live, A);
    assert.equal(N.install(nt, B).same, false);
    assert.equal(fs.readFileSync(live, "utf8"), B);
    assert.equal(N.install(nt, B).same, true);
  }));

test("the line on the Updates page: what runs, what it waits for, and a button only where it helps", () => {
  const base = { want: "2.1.0", has: "2.0.0", quiet: true, now: 200000, s: {} };
  const d = (o) => N.describe({ ...base, ...o });
  assert.deepEqual([d({ h: at("2.1.0") }).state, d({ h: at("2.1.0") }).button], ["same", ""]);
  assert.match(d({ h: { ...at("2.1.0"), host: { canLoad: true } } }).text, /the newest\. New ones load by themselves \(tried out there\)/);
  const cant = d({ h: { ...at("2.1.0"), host: { canLoad: false, why: "CS0012." } } });
  assert.deepEqual([cant.state, cant.button], ["failed", ""]);
  assert.match(cant.text, /2\.1\.0, the newest\. But it can't load newer ones by itself there\. It said: CS0012\. Send that/);
  assert.match(d({ h: at("2.0.0") }).text, /2\.0\.0\. 2\.1\.0 goes in within a minute, by itself/);
  assert.equal(d({ h: at("2.0.0") }).button, "Load it now");
  assert.equal(d({ h: at("2.0.0"), quiet: false }).button, "", "never while futures trade");
  assert.match(d({ h: { version: "1.3.2" }, quiet: false }).text, /once futures are closed.*editor window open, this once.*NinjaScript Editor/);
  const going = d({ h: at("2.0.0"), s: { phase: "placed", version: "2.1.0", at: 170000 } });
  assert.equal(going.state, "working");
  assert.match(going.text, /loading 2\.1\.0, 2\.0\.0 runs meanwhile \(30 seconds so far/);
  assert.match(d({ h: { version: "1.3.2" }, s: { phase: "copied", version: "2.1.0", at: 0 } }).text, /200 seconds|3 minutes so far, up to 6 minutes\)\. In NinjaTrader: New > NinjaScript Editor/);
  const no = d({ h: at("2.0.0"), s: { gaveUp: "2.1.0", error: "line 7" } });
  assert.deepEqual([no.state, no.button], ["failed", "Try again"]);
  assert.match(no.text, /It said: line 7\. Send that to Claude/);
  assert.match(d({ h: { version: "1.3.2" }, s: { gaveUp: "2.1.0" } }).text, /didn't load\. In NinjaTrader.*Only needed this once/);
  assert.equal(d({ h: null }).state, "closed");
  assert.equal(d({ h: null, s: { phase: "placed", version: "2.1.0", at: 0 } }).state, "closed");
  assert.equal(d({ h: { demo: true } }), null);
});

test("Quant Terminal's own tests never touch a real NinjaTrader", () => {
  assert.deepEqual(N.ninjaTraderFolders(), []);
});

test.after(() => tidy(tmp));
