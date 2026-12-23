#!/usr/bin/env node
// Started by an update (lib/update.js): waits for the old Quant Terminal to stop, starts the new
// one on the same port, in the background like scripts/launch.js, and checks it answers. If it
// doesn't, it puts the version before back and starts that, so an update never leaves the app off.
// What happened goes in data/update.log.
//   node scripts/restart.js <port> <old process id>          after an update
//   node scripts/restart.js <port> <old process id> again    after an error (lib/crash.js)
//   node scripts/restart.js <port> <old process id> files    onto files already on this PC (a pull by hand)
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = process.env.QT_DATA_DIR || path.join(root, "data");
const port = Number(process.argv[2]) || 3777;
const oldPid = Number(process.argv[3]) || 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(dataDir, { recursive: true });
const note = (msg) => fs.appendFileSync(path.join(dataDir, "update.log"), `${new Date().toISOString()} ${msg}\n`);

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const portFree = () =>
  new Promise((resolve) => {
    const s = net.createServer();
    s.once("error", () => resolve(false));
    s.listen(port, "127.0.0.1", () => s.close(() => resolve(true)));
  });

// Whether the server just started answers (up to 20 seconds). One that crashes is given up on at once.
async function answers(child) {
  let gone = false;
  child.once("exit", () => (gone = true));
  for (let i = 0; i < 40 && !gone; i++) {
    await sleep(500);
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1500) });
      if ((await r.json()).app === "quant-terminal") return true;
    } catch {
      /* not yet */
    }
  }
  return false;
}

// A long-running server's log starts afresh once it's past 5 MB; the one before is kept beside it.
function openLog(file) {
  try {
    if (fs.statSync(file).size > 5e6) fs.renameSync(file, `${file}.old`);
  } catch {
    /* no log yet, or Windows has it open: carry on in it */
  }
  return fs.openSync(file, "a");
}

function startServer() {
  const fd = openLog(path.join(dataDir, "server.log"));
  const child = spawn(process.execPath, [path.join(root, "server.js")], {
    cwd: root,
    detached: true,
    stdio: ["ignore", fd, fd],
    windowsHide: true,
    env: { ...process.env, PORT: String(port) },
  });
  child.unref();
  return child;
}

for (let i = 0; i < 40 && oldPid && alive(oldPid); i++) await sleep(250);
for (let i = 0; i < 40 && !(await portFree()); i++) await sleep(250);
// "again": after an error (lib/crash.js), and "files": onto files already here; not an update, so
// there's no version to go back to
const mode = process.argv[4];
const again = mode === "again" || mode === "files";
if (await answers(startServer())) {
  note(mode === "again" ? `Started again on port ${port} after an error.` : mode === "files" ? `Started the version on this PC on port ${port}.` : `Started the new version on port ${port}.`);
  process.exit(0);
}
if (again) {
  note("Quant Terminal didn't start again. See data/server.log, or run: node scripts/launch.js");
  process.exit(1);
}
// The new version won't run: back to the one before, and start that.
const updFile = path.join(dataDir, "update.json");
let upd = {};
try {
  upd = JSON.parse(fs.readFileSync(updFile, "utf8")) || {};
} catch {
  /* nothing to go back to */
}
const prev = upd.previous;
if (prev) {
  try {
    execFileSync(process.env.QT_GIT || "git", ["reset", "--keep", "--quiet", prev], { cwd: root, windowsHide: true });
    // not offered again: the Updates page waits for a fixed version on GitHub
    fs.writeFileSync(updFile, JSON.stringify({ previous: null, failed: upd.to || null, at: new Date().toISOString() }, null, 2));
    note(`The new version didn't start, so this PC went back to ${prev.slice(0, 7)}.`);
  } catch (e) {
    note(`The new version didn't start, and going back failed: ${e.message}`);
  }
}
for (let i = 0; i < 20 && !(await portFree()); i++) await sleep(250);
note((await answers(startServer())) ? `Started again on port ${port}.` : `Quant Terminal didn't start. See data/server.log, or run: node scripts/launch.js`);
