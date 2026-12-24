// A Quant Terminal update in one file: nothing comes from GitHub and nothing goes to it.
//
// The easy way: Settings > Updates > Install from a file, on your PC's own link; it goes to every
// machine ticked there. That page only reads this file.
//
// By hand (a computer whose Quant Terminal is from before that button), in a normal PowerShell
// window: node "the path of this file" "the REA_TV folder". It can be run again at any time and
// carries on from wherever the last try stopped. It does what "Update now" does, with the app's own
// updater: tests the new version on a separate copy, switches to it only if every test passes,
// checks that it starts, restarts the app, and waits for the cloud copy. Charts, settings and
// sign-ins are not touched. Settings > Updates > Go back undoes it.
//
// (In the repository this is scripts/update-file.mjs, without a version in it;
// scripts/pack-update.js puts one in.)
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const SHA = "";
const NUMBER = "";
const BRANCH = "";
const BUNDLE = "";

if (!SHA) {
  console.log("This is only the shell of an update file. Make one with: node scripts/pack-update.js");
  process.exit(1);
}
const args = process.argv.slice(2);
const repo = args.find((a) => !a.startsWith("--")) || path.join(os.homedir(), "REA_TV");
const root = path.join(repo, "quant-terminal");
const began = Date.now();
const said = [];
const say = (t) => {
  console.log(t);
  said.push(`${new Date().toISOString()} ${t.trim()}`);
};
const keep = () => {
  try {
    fs.appendFileSync(path.join(root, "data", "update-file.log"), said.join("\n") + "\n\n");
  } catch {
    /* only for a closer look */
  }
};
const end = (code, t) => {
  say(`\n${t}`);
  keep();
  process.exit(code);
};
const paste = "Copy everything in this window and paste it to Claude.";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// a line every 15 seconds, so it's plain that it's still going
async function showing(what, work) {
  const t0 = Date.now();
  const timer = setInterval(() => console.log(`   still ${what}, ${Math.round((Date.now() - t0) / 1000)} seconds so far. Leave this window open.`), 15000);
  try {
    return await work();
  } finally {
    clearInterval(timer);
  }
}
process.on("uncaughtException", (e) => end(1, `NOT FINISHED. Something unexpected: ${String(e.stderr || e.message).trim()}\n${paste}`));

say(`Quant Terminal update to version ${NUMBER}, Windows account "${os.userInfo().username}", Node ${process.version}.`);
if (!fs.existsSync(path.join(root, "server.js"))) end(1, `NOT FINISHED. Quant Terminal isn't in ${repo}. If this window says "Administrator" at the top, close it and use a normal one.`);
const load = (rel) => import(pathToFileURL(path.join(root, rel)).href);
const up = await load("lib/update.js");
const store = await load("lib/store.js");
const { answering, localHeaders } = await load("scripts/local-key.js");
const gitExe = await up.findGit();
if (!gitExe) end(1, `NOT FINISHED. Git wasn't found on this computer. ${paste}`);
const git = (...a) => execFileSync(gitExe, a, { cwd: root, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim();
const gitSaid = (e) => String(e.stderr || e.message).trim().split("\n").slice(-3).join(" ");
const has = (a, b) => {
  try {
    git("merge-base", "--is-ancestor", a, b);
    return true;
  } catch {
    return false;
  }
};
const same = (a, b) => !!a && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
// this folder's running copy: { port, health } (health.commit is the version it runs), or null
const running = async () => (await answering({ timeout: 8000 })).find((x) => same(x.health.root, root)) || null;

let before;
try {
  before = git("rev-parse", "HEAD");
} catch (e) {
  if (/dubious ownership/i.test(String(e.stderr))) end(1, `NOT FINISHED. This window runs as "${os.userInfo().username}", and the REA_TV folder belongs to another Windows account. Close it, open a normal PowerShell window (not as administrator) and run the same line there.`);
  end(1, `NOT FINISHED. Git said: ${gitSaid(e)} ${paste}`);
}
let app = await running();
// a version's plain number, as lib/update.js counts it (a copy without the whole history: its code)
const whole = git("rev-parse", "--is-shallow-repository") === "false";
const numberOf = (commit) => {
  try {
    return whole ? git("rev-list", "--count", commit) : git("rev-parse", "--short=7", commit);
  } catch {
    return commit || "unknown";
  }
};
say(`The files here are version ${numberOf(before)}. The app ${app ? `is running version ${numberOf(app.health.commit)}` : "isn't running"}.`);

let tests = null;
if (!has(SHA, "HEAD")) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "qt-update-file-"));
  try {
    const file = path.join(tmp, "update.bundle");
    fs.writeFileSync(file, Buffer.from(BUNDLE, "base64"));
    git("fetch", "--quiet", file, BRANCH);
  } catch (e) {
    end(1, `NOT FINISHED, nothing changed. The update couldn't be unpacked. Git said: ${gitSaid(e)} ${paste}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  if (!has("HEAD", SHA)) end(1, `NOT FINISHED, nothing changed. This copy has changes of its own that the update doesn't know. ${paste}`);
  // files edited on this computer that the update changes too: said now, not after minutes of tests
  const files = (...a) => git("diff", "--name-only", ...a).split("\n").filter(Boolean);
  const theirs = files("HEAD", SHA);
  const edited = files("HEAD").filter((f) => theirs.includes(f));
  if (edited.length) end(1, `NOT FINISHED, nothing changed. These files were edited on this computer, and the update changes them too: ${edited.join(", ")}. The edits have to be kept somewhere first. ${paste}`);
  if (args.includes("--without-tests")) say("1. Skipping the tests, as asked.");
  else {
    say("1. Testing the new version on a separate copy (a few minutes)...");
    try {
      ({ tests } = await showing("testing", () => up.testCheck(root, SHA)));
    } catch (e) {
      end(1, `NOT FINISHED, nothing changed. ${e.message}\n${paste}`);
    }
    say(`   All ${tests} tests passed.`);
  }
  say("2. Switching to it...");
  try {
    git("merge", "--ff-only", "--quiet", SHA);
  } catch (e) {
    end(1, `NOT FINISHED, nothing changed. Git said: ${gitSaid(e)} ${paste}`);
  }
  try {
    await up.startupCheck(root);
  } catch (e) {
    git("reset", "--keep", "--quiet", before);
    end(1, `NOT FINISHED, back on the version before. ${e.message} ${paste}`);
  }
  store.write("update", { previous: before, at: new Date().toISOString(), to: SHA, tests });
} else say("1. The new version's files are already here.");

const target = git("rev-parse", "HEAD").slice(0, 7);
app = await running();
if (app?.health.commit === target) say(`3. The app already runs version ${numberOf(target)}.`);
else {
  say(app ? "3. Restarting Quant Terminal..." : "3. Starting Quant Terminal...");
  const script = (name, ...a) => spawnSync(process.execPath, [path.join(root, "scripts", name), ...a], { cwd: root, encoding: "utf8", windowsHide: true, timeout: 60000, stdio: ["ignore", "pipe", "pipe"] });
  if (app) {
    const r = script("stop.js");
    await wait(2000);
    if (await running()) end(1, `NOT FINISHED. The new version is in place, but the old one is still running and didn't stop (${String(r.stdout || r.stderr).trim()}). Restart the PC, or: ${paste}`);
  }
  script("launch.js", "--no-open");
  app = null;
  for (let i = 0; i < 30 && !app; i++) if (!(app = await running())) await wait(1000);
  if (!app) end(1, `NOT FINISHED. The new version is in place, but the app didn't start. The end of its log:\n${fs.existsSync(path.join(root, "data", "server.log")) ? fs.readFileSync(path.join(root, "data", "server.log"), "utf8").trim().split("\n").slice(-8).join("\n") : "(none)"}\n${paste}`);
  if (app.health.commit !== target) end(1, `NOT FINISHED. The app runs version ${numberOf(app.health.commit)}, not ${numberOf(target)}. ${paste}`);
  say(`   It runs version ${numberOf(target)} now.`);
}

// the cloud copy: the app brings it along by itself some 20 seconds after it starts
let cloud = "";
if (store.read("peer", {})?.role === "primary") {
  say("4. Bringing the cloud copy along (a minute or two)...");
  const until = Date.now() + (Number(process.env.QT_FILE_CLOUD_MS) || 5 * 60000);
  const look = async () => {
    try {
      const r = await fetch(`http://127.0.0.1:${app.port}/api/update`, { headers: { "x-qt": "1", ...localHeaders() }, signal: AbortSignal.timeout(100000) });
      return await r.json();
    } catch {
      return {};
    }
  };
  const got = await showing("waiting for the cloud copy", async () => {
    let asked = 0;
    for (;;) {
      const st = await look();
      if (st.cloud?.sha?.startsWith(target)) return { ok: true };
      const tried = st.auto?.cloud?.sha?.startsWith(target) && !st.auto.cloud.ok ? st.auto.cloud : null;
      const age = tried ? Date.now() - new Date(tried.at) : Infinity;
      if (tried && age < Date.now() - (asked || began)) return { why: tried.text };
      // The app only looks at the cloud copy as it starts and at the futures break. When neither is
      // coming (it's been up a while, or its last try failed), ask for it, as Update now does.
      const idle = age < 5.9 * 3600000 || Date.now() - new Date(app.health.started) > 8 * 60000;
      if (!asked && st.ok && !st.behind && st.cloud?.on && !st.auto?.quietNow && idle) {
        asked = Date.now();
        await fetch(`http://127.0.0.1:${app.port}/api/update`, { method: "POST", headers: { "x-qt": "1", ...localHeaders() }, signal: AbortSignal.timeout(100000) }).catch(() => {});
      }
      if (Date.now() > until) return { why: st.cloud?.on === false ? "it isn't answering right now" : "it hasn't taken it yet" };
      await wait(8000);
    }
  });
  if (got.ok) say("   The cloud copy runs it too.");
  else {
    say(`   Not yet: ${got.why}`);
    cloud = ` Only your cloud link is still on the version before; it tries again by itself while this PC stays on. If it's still behind later: ${paste}`;
  }
}
end(0, `Done. Quant Terminal on this computer runs version ${numberOf(target)}. Press Ctrl+F5 on any page that has it open.${cloud}`);
