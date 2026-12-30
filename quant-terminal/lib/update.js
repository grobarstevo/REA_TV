// Updating Quant Terminal from GitHub, from any device: Settings > Updates (yours alone), or by
// itself at the futures break (lib/autoupdate.js).
//
// It only ever moves this PC's copy forward to what's on GitHub (a fast-forward), never over
// changes made here. Before anything here changes, the new version runs its own tests on a separate
// copy of it (a git worktree in a temp folder); if one fails, nothing changes. Then it must load
// (every server file, and every changed script the page runs); if it doesn't, it goes back. Then
// scripts/restart.js starts the new version on the same port, and if that doesn't answer, goes back
// to the one before and starts that. "Go back" puts the version before the last update back.
//
// A version can also come without GitHub: from an update file you choose on that page (readFile,
// stageFile; scripts/pack-update.js makes them), or on the laptop from your PC (receive;
// lib/machines.js). Those only move forward too, and never over changes made here.
//
// It needs this copy to be a git copy (git clone) with git on the PC, and GitHub to let git in
// without asking (the sign-in Git remembered when the copy was made). Each check says plainly what's
// missing if not.

import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as store from "./store.js";

export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

const ENV = { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GIT_ASKPASS: "", SSH_ASKPASS: "" };
const fail = (msg, status = 400) => Object.assign(new Error(msg), { status });

function run(cmd, args, { cwd = ROOT, timeout = 60000, env = ENV } = {}) {
  return new Promise((resolve, reject) =>
    execFile(cmd, args, { cwd, timeout, env, windowsHide: true, maxBuffer: 4e6 }, (err, stdout, stderr) =>
      err ? reject(Object.assign(err, { out: `${stderr || ""}${stdout || ""}`.trim() })) : resolve(String(stdout).trim()),
    ),
  );
}

// Where git is. Usually plain "git" on the PATH. But on Windows this app keeps the PATH it started
// with (every restart after an update inherits it), so Git installed after it first started isn't
// on it; and Git set up for Git Bash only (as Claude Code uses it) is never on it. So it also looks
// in the PATH Windows has now, and where Git for Windows, GitHub Desktop and Scoop put git.exe.
// QT_GIT can name git directly. Found once, then kept.
const isWin = process.platform === "win32";
let gitPath = null;
const expand = (s) => s.replace(/%([^%]+)%/g, (m, k) => process.env[k] ?? m);
async function gitPlaces() {
  const env = process.env;
  const out = [];
  if (env.QT_GIT) out.push(env.QT_GIT);
  out.push("git");
  if (!isWin) return out.concat(["/usr/bin/git", "/usr/local/bin/git", "/opt/homebrew/bin/git"]);
  for (const key of ["HKCU\\Environment", "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment"]) {
    try {
      const m = /^\s*Path\s+REG_(?:EXPAND_)?SZ\s+(.+)$/im.exec(await run("reg", ["query", key, "/v", "Path"], { timeout: 5000 }));
      // folders named in full only: a relative one would mean the app's own folder
      if (m) for (const dir of m[1].split(";").map((d) => expand(d.trim()))) if (path.isAbsolute(dir)) out.push(path.join(dir, "git.exe"));
    } catch {
      /* no such value */
    }
  }
  for (const base of [env.ProgramW6432, env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, "Programs")])
    if (base) out.push(path.join(base, "Git", "cmd", "git.exe"), path.join(base, "Git", "bin", "git.exe"));
  if (env.USERPROFILE) out.push(path.join(env.USERPROFILE, "scoop", "shims", "git.exe"));
  if (env.LOCALAPPDATA) {
    const desk = path.join(env.LOCALAPPDATA, "GitHubDesktop"); // its own git, newest version first
    try {
      const apps = fs.readdirSync(desk).filter((n) => n.startsWith("app-"));
      apps.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const a of apps) out.push(path.join(desk, a, "resources", "app", "git", "cmd", "git.exe"));
    } catch {
      /* no GitHub Desktop */
    }
  }
  return out;
}
export async function findGit() {
  if (gitPath) return gitPath;
  for (const cmd of new Set(await gitPlaces())) {
    if (cmd !== "git" && !fs.existsSync(cmd)) continue;
    try {
      await run(cmd, ["--version"], { timeout: 15000 });
      return (gitPath = cmd);
    } catch {
      /* not this one */
    }
  }
  return null;
}
async function git(args, opts) {
  const cmd = await findGit();
  if (!cmd) throw Object.assign(new Error("git wasn't found"), { code: "ENOENT" });
  return run(cmd, args, opts);
}

// Plain words for what git said.
function why(e) {
  const out = String(e.out || e.message || "");
  if (e.code === "ENOENT")
    return "Quant Terminal can't find Git on this PC, so it can't update itself. It looked on the PATH and in the folders Git for Windows, GitHub Desktop and Scoop use. If Git isn't installed, once at the PC ask Claude Code: \"install Git and make my REA_TV folder a git copy of my GitHub repository, so Quant Terminal can update itself\". If it is, ask Claude Code: \"Quant Terminal can't find my git.exe: set QT_GIT to its full path in start.bat\".";
  if (/not a git repository/i.test(out)) return "This copy was installed without git (a ZIP download), so it can't update itself. Once, at the PC, ask Claude Code: \"make my REA_TV folder a git copy of my GitHub repository, so Quant Terminal can update itself\". Your charts and settings in the data folder stay as they are.";
  if (/terminal prompts disabled|could not read Username|Authentication failed|403|401|Permission denied|Repository not found|correct access rights|does not appear to be a git repository/i.test(out))
    return "GitHub wants a sign-in, and it can't ask for one from here. Once, at the PC, ask Claude Code: \"make Git remember my GitHub sign-in for REA_TV so Quant Terminal can update itself\".";
  if (/Could not resolve host|unable to access|timed out|Connection/i.test(out) || e.killed) return "GitHub didn't answer from the PC. Check the PC's internet connection and try again.";
  if (/would be overwritten|Please commit your changes|untracked working tree files/i.test(out))
    return `Some files changed on this computer would be overwritten by the update, so nothing changed. Tell Claude, so those changes are kept: copy this line. (${out.split("\n").filter((l) => /^\s+\S/.test(l)).map((l) => l.trim()).slice(0, 5).join(", ")})`;
  if (/Not possible to fast-forward|diverged/i.test(out)) return "This PC has changes saved in git that aren't on GitHub, so it won't overwrite them. Once, at the PC, ask Claude Code to put this PC's changes on GitHub.";
  return out.split("\n").slice(-3).join(" ") || "Git didn't say why.";
}

// A version's plain number: how many changes led up to it. A newer version always has a higher one,
// every computer works out the same, and nobody has to raise it: one commit is one step. Counted from
// a version whose number is known, so a copy that doesn't have the whole history agrees too. Null
// when this computer doesn't have that version.
const COUNTED = { sha: "3db6529ccb1bf9f4322fd95444b2334da6197b3b", number: 119 };
const numbers = new Map();
export async function numberOf(sha, root = ROOT, from = COUNTED) {
  if (!SHA.test(String(sha || ""))) return null;
  const key = `${root} ${from.sha} ${sha}`;
  if (!numbers.has(key)) {
    const count = (...a) => git(["rev-list", "--count", ...a], { cwd: root, timeout: 10000 });
    try {
      const [gone, come] = (await count("--left-right", `${from.sha}...${sha}`)).split(/\s+/).map(Number);
      numbers.set(key, from.number - gone + come);
    } catch {
      const n = await count(sha).then(Number, () => null); // (a repository of its own)
      if (!n) return null;
      numbers.set(key, n);
    }
  }
  return numbers.get(key);
}
// In words, for the middle of a sentence: "version 120" (its code when it has no number here)
export const nameOf = (v) => (v?.number ? `version ${v.number}` : v?.short || v?.sha ? `version ${v.short || v.sha.slice(0, 7)}` : "the version before");
export const named = async (sha, root = ROOT) => nameOf({ sha, number: await numberOf(sha, root) });

// What this copy is on now: { sha, short, number, date, subject }, or null. A copy without git (the cloud
// copy) goes by the build.json that scripts/cloud.js puts next to it.
export async function current(root = ROOT) {
  try {
    const [sha, date, subject] = (await git(["log", "-1", "--format=%H%n%cI%n%s"], { cwd: root, timeout: 10000 })).split("\n");
    return { sha, short: sha.slice(0, 7), number: await numberOf(sha, root), date, subject };
  } catch {
    return buildInfo(root);
  }
}
export function buildInfo(root = ROOT) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(root, "build.json"), "utf8"));
    if (/^[0-9a-f]{40}$/.test(j.sha)) return { sha: j.sha, short: j.sha.slice(0, 7), number: Number(j.number) || null, date: String(j.date || ""), subject: String(j.subject || "") };
  } catch {
    /* not deployed that way */
  }
  return null;
}

// Files edited on this computer that version sha changes too: git won't put it over them, so an
// update says so at once, before minutes of tests. (An edit in any other file is no obstacle.)
export async function editedHere(sha, root = ROOT) {
  const list = (t) => t.split("\n").filter(Boolean);
  // (from the top of the repository, so the names of both are alike; a file whose line endings alone
  // differ isn't listed)
  const edited = list(await git(["diff", "--name-only", "HEAD"], { cwd: root }));
  if (!edited.length) return [];
  const theirs = new Set(list(await git(["diff", "--name-only", "HEAD", sha], { cwd: root })));
  return edited.filter((f) => theirs.has(f));
}
const editedText = (files) => why({ out: `would be overwritten\n${files.map((f) => `\t${f}`).join("\n")}` });

// Where updates come from: this branch's GitHub copy (origin/<branch>), or GitHub's main branch.
async function upstream(root) {
  try {
    return await git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], { cwd: root, timeout: 10000 });
  } catch {
    const head = await git(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], { cwd: root, timeout: 10000 }).catch(() => "");
    if (head) return head;
    throw fail("This copy doesn't know which GitHub branch to follow. Once, at the PC, ask Claude Code to set it to follow my repository's default branch.");
  }
}

// GitHub's own main branch for the repository (what a fresh copy would follow), or null if it
// can't say.
async function defaultBranch(root, remote) {
  try {
    const out = await git(["ls-remote", "--symref", remote, "HEAD"], { cwd: root, timeout: 30000 });
    return /^ref:\s*refs\/heads\/(\S+)\s+HEAD/m.exec(out)?.[1] || null;
  } catch {
    return null;
  }
}

// Ask GitHub what's new. { ok, current, behind, commits: [subjects], ahead, changed: [files], canUpdate, reason }
export async function check(root = ROOT) {
  try {
    await git(["rev-parse", "--is-inside-work-tree"], { cwd: root, timeout: 10000 });
    const up = await upstream(root);
    const [remote] = up.split("/");
    await git(["fetch", "--quiet", remote], { cwd: root, timeout: 90000 });
    // A copy following some other branch than GitHub's own (an old "main", say) never sees new
    // versions: it would say "up to date" forever. Say so instead.
    const home = await defaultBranch(root, remote);
    if (home && up !== `${remote}/${home}`)
      throw fail(
        `This PC follows the branch "${up.slice(remote.length + 1)}", but Quant Terminal's new versions go to "${home}" (GitHub's main branch for this repository), so it can't update. Once, at the PC, ask Claude Code: "switch REA_TV to the ${home} branch and restart Quant Terminal".`,
      );
    const now = await current(root);
    // only changes to the app itself (its own folder): notes kept elsewhere in the repository, such
    // as STATE.md, are no new version, and not worth a restart here and on the cloud copy
    const behind = Number(await git(["rev-list", "--count", `HEAD..${up}`, "--", "."], { cwd: root }));
    const ahead = Number(await git(["rev-list", "--count", `${up}..HEAD`], { cwd: root }));
    const commits = behind ? (await git(["log", "--format=%s", "-n", "30", `HEAD..${up}`, "--", "."], { cwd: root })).split("\n").filter(Boolean) : [];
    const changed = (await git(["status", "--porcelain", "--untracked-files=no"], { cwd: root })).split("\n").filter(Boolean).map((l) => l.replace(/^\s*\S{1,2}\s+/, ""));
    const latest = behind ? await git(["log", "-1", "--format=%H%n%h%n%cI", up], { cwd: root }).then((t) => t.split("\n")) : null;
    const upd = store.read("update", {}) || {};
    const failed = upd.failed;
    const testsFailed = latest && upd.testsFailed?.sha === latest[0] ? upd.testsFailed.why : "";
    const reason =
      ahead && behind
        ? why({ out: "diverged" })
        : latest && failed && latest[0] === failed
          ? `The newest version on GitHub (${await named(latest[0], root)}) didn't start on this PC, so it went back to this one. It's offered again once a fixed version is on GitHub.`
          : "";
    return {
      ok: true,
      current: now,
      from: up,
      behind,
      ahead,
      commits,
      latest: latest ? { sha: latest[0], short: latest[1], number: await numberOf(latest[0], root), date: latest[2] } : null,
      changed,
      canUpdate: behind > 0 && !reason,
      reason,
      // the newest version failed its tests here before (Update now tries again; the automatic one waits for a newer one)
      testsFailed,
      previous: store.read("update", {})?.previous || null,
      lastNote: lastNote(),
    };
  } catch (e) {
    return { ok: false, canUpdate: false, reason: e.status ? e.message : why(e), current: await current(root), previous: store.read("update", {})?.previous || null, lastNote: lastNote() };
  }
}

// What the last restart did (scripts/restart.js writes it): "Started the new version…", or that it
// went back because the new one wouldn't start.
function lastNote() {
  try {
    const line = fs.readFileSync(path.join(store.DATA_DIR, "update.log"), "utf8").trim().split("\n").pop();
    const m = /^(\S+) (.+)$/.exec(line || "");
    return m ? { at: m[1], text: m[2] } : null;
  } catch {
    return null;
  }
}

// The new version's own tests (npm test), run on a separate copy of it in a temp folder, before
// anything here changes. Returns { tests } (how many passed); throws naming the tests that failed.
const TEST_MS = Number(process.env.QT_UPDATE_TEST_MS) || 10 * 60000;
// As npm test runs them, but with a throwaway data folder: none of this app's own settings (QT_*,
// PORT) or test-runner settings come along. (QT_OFFLINE in particular would change what 38 of the
// tests check.)
export function testEnv(data, from = ENV) {
  const env = Object.fromEntries(Object.entries(from).filter(([k]) => !/^(QT_|PORT$|NODE_OPTIONS$|NODE_TEST_CONTEXT$)/.test(k)));
  return { ...env, QT_DATA_DIR: data, QT_NO_OPEN: "1" };
}
// What failed, from the tests' TAP output: each test by its name, and a whole test file (a set-up
// or clean-up step in it, or an error after its tests had ended: no test is named for those) by its
// file name and error. Each with the file it came from, to try that file once more.
// a YAML value as TAP writes it: "with \\ escapes" or 'with '' for a quote'
const unquote = (v) => {
  if (/^".*"$/.test(v))
    try {
      return JSON.parse(v);
    } catch {
      return v.slice(1, -1);
    }
  return /^'.*'$/.test(v) ? v.slice(1, -1).replace(/''/g, "'") : v;
};
export function failures(tap) {
  const lines = String(tap || "").split(/\r?\n/);
  const found = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*not ok \d+ - (.+)$/.exec(lines[i]);
    if (!m || /\s# TODO\b/i.test(m[1])) continue;
    // TAP writes \ as \\ and # as \# in a name (a Windows path comes out C:\\Users\\...)
    const name = m[1].trim().replace(/\\(.)/g, (_, c) => ({ n: "\n", t: "\t", r: "\r" })[c] ?? c);
    let location = "";
    let error = "";
    for (let j = i + 1; j < lines.length && !/^\s*(\.\.\.|(not )?ok \d+|# Subtest:)/.test(lines[j]); j++) {
      const loc = /^\s*location: '(.+?)(:\d+:\d+)?'$/.exec(lines[j]);
      if (loc) location = loc[1];
      const err = /^(\s*)error: (.*)$/.exec(lines[j]);
      if (err && !error) error = /^[|>][-+]?$/.test(err[2].trim()) ? (lines[j + 1] || "").trim() : unquote(err[2].trim());
    }
    const whole = /\.test\.m?js$/.test(name);
    if (whole && (!error || error === "test failed")) {
      // the runner's note just before it says what happened (say, an error after a test had ended)
      for (let j = i - 1; j >= 0 && !/^(not )?ok \d+/.test(lines[j]); j--) {
        const note = /^# (Error: .+)$/.exec(lines[j]);
        if (note) {
          const late = /created the error "(.+?)" and would have/.exec(note[1]);
          error = late ? `${late[1]}, after its test had ended` : note[1];
          break;
        }
      }
    }
    const short = (t) => (t.length > 160 ? t.slice(0, 157) + "..." : t);
    found.push(
      whole
        ? { name: `${path.basename(name.replace(/\\/g, "/"))} (${short(error || "it stopped with an error")})`, file: name }
        : { name, file: location },
    );
  }
  return found;
}

// The plain-words list of what failed: the first three, and how many more.
const failedText = (list, out) =>
  list.length ? list.slice(0, 3).map((f) => f.name).join("; ") + (list.length > 3 ? ` (and ${list.length - 3} more)` : "") : String(out || "").split("\n").filter(Boolean).slice(-3).join(" ") || "they didn't run";

// The test files these failures came from (as package.json names them), or null if one can't be told.
export function filesOf(list, files) {
  // either slash, and the doubled backslashes TAP writes in a quoted location
  const norm = (p) => String(p).replace(/[\\/]+/g, "/");
  const hit = new Set();
  for (const f of list) {
    const from = files.find((x) => norm(f.file) === norm(x) || norm(f.file).endsWith("/" + norm(x).replace(/^\.\//, "")));
    if (!from) return null;
    hit.add(from);
  }
  return [...hit];
}

// The whole test output of the last check, for a closer look: update-tests.txt in the data folder.
function keepOutput(sha, parts) {
  try {
    fs.writeFileSync(path.join(store.DATA_DIR, "update-tests.txt"), `Tests of ${sha} at ${new Date().toISOString()}\n\n${parts.join("\n\n")}\n`);
  } catch {
    /* only for a closer look */
  }
}

// The new version's tests, on a separate copy of it. A test file that fails is run once more on its
// own: on a real PC, antivirus holding a file or a port Windows keeps for itself can trip a test
// once, which says nothing about the new version. Failing twice is failing.
export async function testCheck(root, sha) {
  const top = await git(["rev-parse", "--show-toplevel"], { cwd: root, timeout: 10000 });
  const prefix = (await git(["rev-parse", "--show-prefix"], { cwd: root, timeout: 10000 })).trim();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "qt-update-tests-"));
  const copy = path.join(tmp, "copy");
  try {
    try {
      await git(["worktree", "add", "--detach", "--quiet", copy, sha], { cwd: top, timeout: 180000 });
    } catch (e) {
      throw fail(`Couldn't make a copy of the new version to test: ${why(e)}`);
    }
    const app = path.join(copy, prefix);
    let script = "";
    try {
      script = String(JSON.parse(fs.readFileSync(path.join(app, "package.json"), "utf8")).scripts?.test || "").trim();
    } catch {
      /* no package.json: nothing to run */
    }
    if (!script) return { tests: 0 };
    // only a plain "node --test file file …" is run, never a shell
    const m = /^node\s+--test\s+([\w./ -]+)$/.exec(script);
    if (!m) throw fail("The new version's tests aren't a plain node --test command, so it wasn't installed.");
    const files = m[1].trim().split(/\s+/);
    let runs = 0;
    const runTests = (list) => {
      const data = path.join(tmp, `data-${++runs}`); // a throwaway data folder each time
      fs.mkdirSync(data);
      return run(process.execPath, ["--test", "--test-reporter=tap", ...list], { cwd: app, timeout: TEST_MS, env: testEnv(data) });
    };
    const said = (e) => String(e.out || "");
    const refuse = (e) => fail(`The new version failed its own tests, so nothing changed: ${e.killed ? `they took over ${Math.round(TEST_MS / 60000)} minutes` : failedText(failures(said(e)), said(e))}.`);
    const passed = (out) => Number(/^# pass (\d+)/m.exec(out)?.[1]) || 0;
    let first;
    try {
      return { tests: passed(await runTests(files)) };
    } catch (e) {
      first = e;
    }
    const list = failures(said(first));
    const again = first.killed ? null : filesOf(list, files);
    if (!list.length || !again?.length) {
      keepOutput(sha, [said(first)]);
      throw refuse(first);
    }
    try {
      const out = await runTests(again);
      keepOutput(sha, [said(first), `--- ${again.join(" ")} once more: passed ---`, out]);
      return { tests: passed(said(first)) + list.filter((f) => !/\.test\.m?js \(/.test(f.name)).length, again: list.map((f) => f.name) };
    } catch (e) {
      keepOutput(sha, [said(first), `--- ${again.join(" ")} once more: failed again ---`, said(e)]);
      throw refuse(e);
    }
  } finally {
    await git(["worktree", "remove", "--force", copy], { cwd: top, timeout: 60000 }).catch(() => {});
    try {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {
      /* a file still held: left in the temp folder */
    }
    await git(["worktree", "prune"], { cwd: top, timeout: 30000 }).catch(() => {});
  }
}

// The new version has to load before it's switched to: the server and every file it brings in,
// and every changed script the page runs (a mistake there would leave no button to fix it with).
export async function startupCheck(root = ROOT, changedFiles = []) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "qt-update-check-"));
  const env = { ...process.env, QT_DATA_DIR: tmp, QT_OFFLINE: "1", QT_NO_OPEN: "1" };
  try {
    const server = pathToFileURL(path.join(root, "server.js")).href;
    await run(process.execPath, ["--input-type=module", "-e", `await import(${JSON.stringify(server)}); process.exit(0);`], { cwd: root, env, timeout: 60000 });
    for (const f of changedFiles.filter((x) => /\.m?js$/.test(x) && fs.existsSync(path.join(root, x))))
      await run(process.execPath, ["--check", path.join(root, f)], { cwd: root, env, timeout: 30000 });
  } catch (e) {
    throw fail(`The new version didn't pass its start-up check, so nothing changed: ${String(e.out || e.message).split("\n").find((l) => /Error|error/.test(l)) || String(e.out || e.message).slice(0, 300)}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// One update (or going back) at a time.
let busy = false;
const once = (fn) => async (...args) => {
  if (busy) throw fail("An update is already running. Give it a minute.", 409);
  busy = true;
  try {
    return await fn(...args);
  } finally {
    busy = false;
  }
};

// Moved to a new version: it has to load, or this goes back to the one before. Returns the new one.
async function loadsOrBack(root, before) {
  const after = await current(root);
  // where this copy lives inside the repository (quant-terminal/), to name its changed files
  const prefix = (await git(["rev-parse", "--show-prefix"], { cwd: root }).catch(() => "")).trim();
  const files = (await git(["diff", "--name-only", before, after.sha, "--", "."], { cwd: root }).catch(() => ""))
    .split("\n")
    .filter(Boolean)
    .map((f) => (prefix && f.startsWith(prefix) ? f.slice(prefix.length) : f));
  try {
    await startupCheck(root, files);
  } catch (e) {
    await git(["reset", "--keep", "--quiet", before], { cwd: root }).catch(() => {});
    throw e;
  }
  return after;
}

// Move to what's on GitHub. Returns { from, to, commits, tests }; throws with plain words if it
// can't. skipTests: only for a version whose tests already failed here, when you choose to install
// it anyway (the start-up check and going back by itself still apply).
// file: to the version an update file brought (stageFile) instead, without asking GitHub.
export const apply = once(async (root = ROOT, { skipTests = false, file = false } = {}) => {
  const st = file ? await fileStatus(root) : await check(root);
  if (!st.ok || !st.canUpdate) throw fail(st.reason || "You're already up to date.", st.ok ? 409 : 400);
  if (skipTests && !st.testsFailed) throw fail("Installing without the tests is only for a version that failed them here. Press Update now.", 409);
  const before = st.current.sha;
  const target = st.latest.sha;
  const mine = await editedHere(target, root);
  if (mine.length) throw fail(editedText(mine), 409);
  let tested = { tests: 0 };
  try {
    if (!skipTests) tested = await testCheck(root, target);
  } catch (e) {
    const upd = store.read("update", {}) || {};
    store.write("update", { ...upd, testsFailed: { sha: target, why: e.message, at: new Date().toISOString() } });
    throw e;
  }
  try {
    // exactly the version that was tested, even if GitHub moved on meanwhile
    await git(["merge", "--ff-only", "--no-overwrite-ignore", "--quiet", target], { cwd: root });
  } catch (e) {
    throw fail(why(e));
  }
  const after = await loadsOrBack(root, before);
  store.write("update", { previous: before, at: new Date().toISOString(), to: after.sha, tests: tested.tests, ...(tested.again ? { passedOnSecondTry: tested.again } : {}) });
  return { from: await named(before, root), to: nameOf(after), sha: after.sha, commits: st.commits, tests: tested.tests };
});

// Back to the version before the last update (if this PC's files allow it).
export const undo = once(async (root = ROOT) => {
  const prev = store.read("update", {})?.previous;
  if (!prev) throw fail("There's no earlier version to go back to.");
  const now = await current(root);
  try {
    await git(["reset", "--keep", "--quiet", prev], { cwd: root });
  } catch (e) {
    throw fail(why(e));
  }
  store.write("update", { previous: null, undone: now?.sha || null, at: new Date().toISOString() });
  return { to: await named(prev, root), sha: prev };
});

// ---------- a version without GitHub: from an update file, or from the PC ----------
const SHA = /^[0-9a-f]{40}$/;
const ancestor = (root, a, b) => git(["merge-base", "--is-ancestor", a, b], { cwd: root, timeout: 20000 }).then(() => true, () => false);
const known = (root, sha) => git(["cat-file", "-e", `${sha}^{commit}`], { cwd: root, timeout: 20000 }).then(() => true, () => false);

// An update file (scripts/pack-update.js makes them: a script that can also be run by hand). It's
// only read here, never run: the version it brings, and the changes themselves (a git bundle).
export function readFile(text) {
  const t = String(text || "");
  const sha = /^const SHA = "([0-9a-f]{40})";$/m.exec(t)?.[1];
  const b64 = /^const BUNDLE = "([A-Za-z0-9+/=]+)";$/m.exec(t)?.[1];
  if (!sha || !b64) throw fail("That isn't a Quant Terminal update file. They're called quant-update-….mjs: choose one of those, as it was downloaded.");
  return { sha, bundle: Buffer.from(b64, "base64") };
}

// The same, made here from a bundle: how the laptop hands your PC a version (lib/machines.js).
export const fileText = ({ sha, bundle }) => `const SHA = "${sha}";\nconst BUNDLE = "${bundle.toString("base64")}";\n`;

// Take a version's changes from a bundle into this copy's git (nothing here changes yet) under a
// name of its own, so git keeps them. The bundle has to hold exactly the version it says.
async function takeBundle(root, { sha, bundle }, ref) {
  if (!SHA.test(String(sha || "")) || !Buffer.isBuffer(bundle) || !bundle.length) throw fail("That update came incomplete. Try it again.");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "qt-update-in-"));
  try {
    const file = path.join(tmp, "update.bundle");
    fs.writeFileSync(file, bundle);
    const heads = (await git(["bundle", "list-heads", file], { cwd: root })).split("\n").map((l) => l.trim().split(/\s+/));
    const name = heads.find(([s]) => s === sha)?.[1];
    if (!name) throw fail("That update doesn't hold the version it says it does, so it wasn't used.");
    await git(["fetch", "--quiet", "--no-tags", file, `+${name}:${ref}`], { cwd: root, timeout: 120000 });
  } catch (e) {
    if (e.status) throw e;
    if (/prerequisite commits/i.test(String(e.out))) throw fail("That update is made for a newer version than this computer has. Update this computer from GitHub first, then use it.");
    throw fail(`That update couldn't be read: ${why(e)}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

// The update file you chose, checked and kept ready for Update. Returns fileStatus().
const FILE_REF = "refs/quant/file";
export async function stageFile(text, root = ROOT) {
  const f = readFile(text);
  try {
    await git(["rev-parse", "--is-inside-work-tree"], { cwd: root, timeout: 10000 });
  } catch (e) {
    throw fail(why(e));
  }
  await takeBundle(root, f, FILE_REF);
  store.write("update-file", { sha: f.sha, at: new Date().toISOString() });
  const st = await fileStatus(root);
  if (!st.canUpdate) await dropFile(root);
  return st;
}
export async function dropFile(root = ROOT) {
  store.write("update-file", {});
  await git(["update-ref", "-d", FILE_REF], { cwd: root }).catch(() => {});
}
// What the chosen file would bring: { ok, canUpdate, reason, current, latest, commits, testsFailed },
// as check() says it for GitHub. { ok: false } when there's none.
export async function fileStatus(root = ROOT) {
  const sha = (store.read("update-file", {}) || {}).sha;
  if (!SHA.test(String(sha || "")) || !(await known(root, sha))) return { ok: false, canUpdate: false, reason: "Choose an update file first.", commits: [] };
  const now = await current(root);
  const [short, date] = (await git(["log", "-1", "--format=%h%n%cI", sha], { cwd: root })).split("\n");
  const latest = { sha, short, number: await numberOf(sha, root), date };
  const upd = store.read("update", {}) || {};
  const base = { ok: true, current: now, latest, commits: [], testsFailed: upd.testsFailed?.sha === sha ? upd.testsFailed.why : "" };
  if (await ancestor(root, sha, "HEAD")) return { ...base, canUpdate: false, reason: now.sha === sha ? `This computer already runs that file's version (${latest.number || short}).` : `This computer already runs a newer version (${now.number || now.short}) than that file's (${latest.number || short}).` };
  if (!(await ancestor(root, "HEAD", sha))) return { ...base, canUpdate: false, reason: "This computer has changes of its own that the file doesn't know, so it won't put it over them. Tell Claude: \"the update file says my copy has changes of its own\"." };
  const commits = (await git(["log", "--format=%s", "-n", "30", `HEAD..${sha}`], { cwd: root })).split("\n").filter(Boolean);
  if (upd.failed === sha) return { ...base, commits, canUpdate: false, reason: `That file's version (${latest.number || short}) didn't start on this PC before, so it went back to this one. It needs a fixed one.` };
  return { ...base, commits, canUpdate: true, reason: "" };
}

// The version Go back would put back, or null.
export const previous = () => (store.read("update", {}) || {}).previous || null;
// The version you went back from here (Go back), or null.
export const undone = () => (store.read("update", {}) || {}).undone || null;

// How another of your machines' version stands to this one's: "same", "older" (it can be brought
// here), "newer", or "unknown" (this computer has never seen it, or they've gone separate ways).
export async function compare(theirs, root = ROOT) {
  const me = await current(root);
  if (!me || !SHA.test(String(theirs || ""))) return "unknown";
  if (theirs === me.sha) return "same";
  if (!(await known(root, theirs))) return "unknown";
  return (await ancestor(root, theirs, me.sha)) ? "older" : (await ancestor(root, me.sha, theirs)) ? "newer" : "unknown";
}
// Whether this computer's version is on GitHub too (as of the last time it asked).
export async function onGitHub(root = ROOT) {
  const up = await upstream(root).catch(() => null);
  return !!up && ancestor(root, "HEAD", up);
}

// This computer's version for one that runs `have`: { sha, bundle }, only what it's missing.
export async function bundleFor(have, root = ROOT) {
  const me = await current(root);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "qt-update-out-"));
  try {
    const file = path.join(tmp, "update.bundle");
    await git(["update-ref", "refs/quant/send", me.sha], { cwd: root });
    await git(["bundle", "create", file, "refs/quant/send", `^${have}`], { cwd: root, timeout: 120000 });
    return { sha: me.sha, bundle: fs.readFileSync(file) };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

// On the laptop: the version your PC sends (its signature already checked, lib/machines.js). The PC
// has run its tests; here it has to load, and restart.js goes back if it won't start. Returns
// { to, sha, already } like apply().
export const receive = once(async ({ sha, bundle }, root = ROOT) => {
  const before = await current(root);
  if (!before || !(await known(root, "HEAD"))) throw fail(why({ out: "not a git repository" }));
  if (before.sha === sha) return { already: true, to: nameOf(before), sha };
  await takeBundle(root, { sha, bundle }, "refs/quant/received");
  if (!(await ancestor(root, "HEAD", sha)))
    throw fail((await ancestor(root, sha, "HEAD")) ? `This laptop already runs a newer version (${before.number || before.short}).` : "This laptop has changes of its own that the PC doesn't know, so nothing was put over them.", 409);
  if ((store.read("update", {}) || {}).failed === sha) throw fail(`Version ${(await numberOf(sha, root)) || sha.slice(0, 7)} didn't start on this laptop before, so it kept the one it has.`, 409);
  try {
    await git(["merge", "--ff-only", "--no-overwrite-ignore", "--quiet", sha], { cwd: root });
  } catch (e) {
    throw fail(why(e));
  }
  const after = await loadsOrBack(root, before.sha);
  store.write("update", { previous: before.sha, at: new Date().toISOString(), to: after.sha, tests: 0, from: "PC" });
  return { to: nameOf(after), sha: after.sha };
});

// Start the version now on disk in place of this one, on the same port. scripts/restart.js outlives
// this process: it waits for the port, starts the new one, and goes back a version if it won't run.
// mode "files": onto files already here (nothing to go back to)
export function restart(port, mode) {
  const child = spawn(process.execPath, [path.join(ROOT, "scripts", "restart.js"), String(port), String(process.pid), ...(mode ? [mode] : [])], {
    cwd: ROOT,
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    // the git found here, for going back if the new version won't start (and for the new version)
    env: gitPath && gitPath !== "git" ? { ...process.env, QT_GIT: gitPath } : process.env,
  });
  child.unref();
  setTimeout(() => process.exit(0), 400);
}
