// When Quant Terminal hits an error it can't carry on from, it starts itself again (on the PC
// nothing else would: the cloud copy has systemd for that), and tells you on Discord once it's back.
//
// - A promise that failed with nobody waiting for it: written to the log, and it carries on.
// - An error nothing caught: written to the log, then scripts/restart.js starts a fresh copy on the
//   same port, and this one stops (carrying on after one of these isn't safe).
// - Three of those within ten minutes: it stops trying, so a fault can't go round and round. The
//   log (data/server.log) says why, and node scripts/launch.js starts it again.
//
// data/crashes.json  { at: [times], note: "what to tell you once it's back" }
import { spawn } from "node:child_process";
import path from "node:path";
import * as store from "./store.js";

const WINDOW_MS = 10 * 60000;
const MAX_IN_WINDOW = 3;

const firstLine = (e) => String(e?.message || e || "unknown error").split("\n")[0].slice(0, 200);

// What to do about an error nothing caught: "restart" or "give up". Remembers it either way.
export function decide(err, now = Date.now()) {
  const was = store.read("crashes", {}) || {};
  const at = [...(Array.isArray(was.at) ? was.at : []).filter((t) => now - t < WINDOW_MS), now];
  const giveUp = at.length >= MAX_IN_WINDOW;
  const time = new Date(now).toISOString();
  store.write("crashes", {
    at,
    note: giveUp
      ? null
      : `Quant Terminal stopped on an error (${firstLine(err)}) at ${time} and started itself again. If it keeps happening, the details are in data/server.log on the PC.`,
  });
  return giveUp ? "give up" : "restart";
}

// Once running again: the note to send, said once.
export function takeNote() {
  const was = store.read("crashes", {}) || {};
  if (!was.note) return null;
  store.write("crashes", { ...was, note: null });
  return was.note;
}

// Set up the two handlers. restart(port) starts the fresh copy; exit ends this one.
// Under systemd (the cloud copy) it's systemd that starts it again, so this one only stops.
export function guard({ port, root, log = console.error, exit = (code) => process.exit(code), restart = process.env.INVOCATION_ID ? () => {} : startAgain } = {}) {
  process.on("unhandledRejection", (e) => log(`${new Date().toISOString()} A promise failed with nothing waiting for it (carrying on): ${e?.stack || e}`));
  process.on("uncaughtException", (e) => {
    log(`${new Date().toISOString()} Stopped on an error: ${e?.stack || e}`);
    let what = "give up";
    try {
      what = decide(e);
      if (what === "restart") restart(port, root);
    } catch (x) {
      log(`Couldn't start again: ${x.message}`);
    }
    if (what === "give up") log("Quant Terminal stopped on errors three times in ten minutes, so it isn't starting itself again. Start it with: node scripts/launch.js");
    exit(1);
  });
}

// The same restart the updates use, without going back a version (nothing changed).
function startAgain(port, root) {
  const child = spawn(process.execPath, [path.join(root, "scripts", "restart.js"), String(port), String(process.pid), "again"], {
    cwd: root,
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    env: process.env,
  });
  child.unref();
}
