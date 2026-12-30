// Updating from GitHub (Settings > Updates), against throwaway git copies: a "GitHub" (a bare
// repository), the place new versions are made, and "the PC", which follows it. The app sits in a
// folder inside the repository, as quant-terminal/ does in REA_TV.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { tidy } from "./helpers.js";

process.env.QT_OFFLINE = "1";
process.env.QT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qt-update-data-"));
const U = await import("../lib/update.js");
const store = await import("../lib/store.js");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "qt-update-"));
const git = (cwd, ...args) =>
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main", ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
const write = (dir, file, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
};
const commit = (dir, msg, files) => {
  for (const [f, t] of Object.entries(files)) write(dir, f, t);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", msg);
  git(dir, "push", "-q", "origin", "HEAD");
};

// GitHub, the copy where new versions are made, and the PC. Each clone keeps files exactly as written
// (Git for Windows turns \n into \r\n by default, and these tests compare what's in the files).
const hub = path.join(tmp, "hub.git");
const dev = path.join(tmp, "dev");
const pc = path.join(tmp, "pc");
git(tmp, "init", "-q", "--bare", hub);
git(tmp, "clone", "-q", "--config", "core.autocrlf=false", hub, dev);
commit(dev, "First version", {
  "app/package.json": '{ "type": "module" }\n',
  "app/server.js": 'import { two } from "./lib/two.js";\nexport const v = two();\n',
  "app/lib/two.js": "export const two = () => 2;\n",
  "app/public/js/page.js": "console.log('page');\n",
});
git(tmp, "clone", "-q", "--config", "core.autocrlf=false", hub, pc);
const PC = path.join(pc, "app");
const head = () => git(pc, "rev-parse", "HEAD");

test("up to date: nothing to do, and it says so", async () => {
  const st = await U.check(PC);
  assert.equal(st.ok, true, st.reason);
  assert.equal(st.behind, 0);
  assert.equal(st.canUpdate, false);
  assert.match(st.current.subject, /First version/);
  await assert.rejects(U.apply(PC), /already up to date/);
});

test("a new version on GitHub shows up with what changed, and updating moves the PC to it", async () => {
  commit(dev, "Charts load faster", { "app/lib/two.js": "export const two = () => 1 + 1;\n" });
  commit(dev, "New Updates page", { "app/public/js/page.js": "console.log('page 2');\n" });
  const before = head();
  const st = await U.check(PC);
  assert.equal(st.behind, 2);
  assert.deepEqual(st.commits, ["New Updates page", "Charts load faster"]);
  assert.equal(st.canUpdate, true);
  const r = await U.apply(PC);
  assert.equal(r.sha, git(dev, "rev-parse", "HEAD"));
  assert.equal(head(), r.sha);
  assert.equal(fs.readFileSync(path.join(PC, "public/js/page.js"), "utf8"), "console.log('page 2');\n");
  assert.equal(store.read("update").previous, before, "remembers the version before, to go back to");
  assert.equal((await U.check(PC)).behind, 0);
});

test("notes elsewhere in the repository aren't a new version", async () => {
  commit(dev, "STATE: where things stand", { "STATE.md": "all good\n" });
  const st = await U.check(PC);
  assert.equal(st.behind, 0);
  assert.equal(st.canUpdate, false);
  assert.deepEqual(st.commits, []);
  await assert.rejects(U.apply(PC), /already up to date/);
  // with a real change after them, the PC moves to the newest, notes and all, and lists the change
  commit(dev, "Quicker still", { "app/lib/two.js": "export const two = () => 1 + 1;\n// quick\n" });
  const more = await U.check(PC);
  assert.deepEqual(more.commits, ["Quicker still"]);
  await U.apply(PC);
  assert.equal(head(), git(dev, "rev-parse", "HEAD"));
  assert.ok(fs.existsSync(path.join(pc, "STATE.md")));
});

test("a version whose server won't start is refused, and the PC stays where it was", async () => {
  commit(dev, "Broken server", { "app/lib/two.js": "export const two = () => {;\n" });
  const before = head();
  await assert.rejects(U.apply(PC), /start-up check, so nothing changed/);
  assert.equal(head(), before);
  assert.equal(fs.readFileSync(path.join(PC, "lib/two.js"), "utf8"), "export const two = () => 1 + 1;\n// quick\n");
  commit(dev, "Fix the server", { "app/lib/two.js": "export const two = () => 2;\n" });
});

test("so is a version with a mistake in a page script (it would leave no button to fix it)", async () => {
  commit(dev, "Broken page", { "app/public/js/page.js": "console.log('oops';\n" });
  const before = head();
  await assert.rejects(U.apply(PC), /start-up check/);
  assert.equal(head(), before);
  commit(dev, "Fix the page", { "app/public/js/page.js": "console.log('page 3');\n" });
  await U.apply(PC);
  assert.equal(head(), git(dev, "rev-parse", "HEAD"));
});

test("a version that fails its own tests is refused before anything here changes", async () => {
  commit(dev, "Add tests", {
    "app/package.json": '{ "type": "module", "scripts": { "test": "node --test test/two.test.js" } }\n',
    "app/test/two.test.js": 'import { test } from "node:test";\nimport assert from "node:assert/strict";\nimport { two } from "../lib/two.js";\ntest("two is two", () => assert.equal(two(), 2));\n',
  });
  const ok = await U.apply(PC);
  assert.equal(ok.tests, 1, "its one test ran, on a separate copy, and passed");
  commit(dev, "Three", { "app/lib/two.js": "export const two = () => 3;\n" }); // starts fine, but wrong
  const before = head();
  await assert.rejects(U.apply(PC), /failed its own tests, so nothing changed: two is two/);
  assert.equal(head(), before, "the PC stays where it was");
  assert.equal(fs.readFileSync(path.join(PC, "lib/two.js"), "utf8"), "export const two = () => 2;\n");
  assert.equal(git(pc, "worktree", "list").split("\n").length, 1, "the test copy is cleaned away");
  const st = await U.check(PC);
  assert.match(st.testsFailed, /two is two/, "the Updates page says why");
  assert.equal(st.canUpdate, true, "Update now can still try again");
  commit(dev, "Two again", { "app/lib/two.js": "export const two = () => 2;\n" });
  assert.equal((await U.check(PC)).testsFailed, "", "a newer version starts afresh");
  await U.apply(PC);
  assert.equal(head(), git(dev, "rev-parse", "HEAD"));
});

test("a version whose tests failed can be installed anyway, by choice, still with the start-up check", async () => {
  commit(dev, "Three again", { "app/lib/two.js": "export const two = () => 3;\n" });
  const before = head();
  await assert.rejects(U.apply(PC, { skipTests: true }), /only for a version that failed them here/, "not before the tests have failed");
  await assert.rejects(U.apply(PC), /two is two/);
  const r = await U.apply(PC, { skipTests: true });
  assert.equal(r.tests, 0);
  assert.equal(head(), git(dev, "rev-parse", "HEAD"));
  assert.equal(store.read("update").previous, before, "and Go back is there");
  commit(dev, "Two once more", { "app/lib/two.js": "export const two = () => 2;\n" });
  await U.apply(PC);
});

// A test file whose clean-up trips once, as antivirus holding a file can on a real Windows PC.
const tripsOnce = `import { test, after } from "node:test";
import fs from "node:fs";
const mark = new URL("./tripped", import.meta.url);
test("fine", () => {});
after(() => {
  if (fs.existsSync(mark)) return;
  fs.writeFileSync(mark, "1");
  const e = new Error("EBUSY: resource busy or locked, rmdir 'C:\\\\Temp\\\\qt-x'");
  e.code = "EBUSY";
  throw e;
});
`;

test("a test file that trips once is run once more on its own, and the version goes in", async () => {
  commit(dev, "A test that trips once", {
    "app/package.json": '{ "type": "module", "scripts": { "test": "node --test test/two.test.js test/once.test.js" } }\n',
    "app/test/once.test.js": tripsOnce,
  });
  const r = await U.apply(PC);
  assert.equal(head(), git(dev, "rev-parse", "HEAD"));
  assert.equal(r.tests, 2, "two is two, and fine");
  assert.deepEqual(store.read("update").passedOnSecondTry, ["once.test.js (EBUSY: resource busy or locked, rmdir 'C:\\Temp\\qt-x')"]);
  const kept = fs.readFileSync(path.join(process.env.QT_DATA_DIR, "update-tests.txt"), "utf8");
  assert.match(kept, /test\/once\.test\.js once more: passed/);
});

test("failing twice is failing, and a whole file is named with its error (not the summary's last lines)", async () => {
  commit(dev, "A clean-up that always trips", {
    "app/test/once.test.js": tripsOnce.replace("if (fs.existsSync(mark)) return;\n", ""),
  });
  const before = head();
  await assert.rejects(U.apply(PC), (e) => {
    assert.match(e.message, /failed its own tests, so nothing changed: once\.test\.js \(EBUSY: resource busy or locked/);
    assert.doesNotMatch(e.message, /duration_ms/);
    return true;
  });
  assert.equal(head(), before);
  assert.match(fs.readFileSync(path.join(process.env.QT_DATA_DIR, "update-tests.txt"), "utf8"), /once more: failed again/);
  commit(dev, "Back to one test file", {
    "app/package.json": '{ "type": "module", "scripts": { "test": "node --test test/two.test.js" } }\n',
  });
  await U.apply(PC);
});

test("what failed is read from the test output: tests by name, whole files by name and error", () => {
  const dir = fs.mkdtempSync(path.join(tmp, "tap-"));
  write(dir, "a.test.js", 'import { test, after } from "node:test";\ntest("adds up", () => { throw new Error("nope"); });\ntest.todo("later", () => { throw new Error("not yet"); });\nafter(() => { throw new Error("EPERM: operation not permitted, unlink \'x\'"); });\n');
  write(dir, "b.test.js", 'import { test } from "node:test";\ntest("ends early", () => { setTimeout(() => { throw new Error("late boom"); }, 5); });\n');
  write(dir, "package.json", '{ "type": "module" }\n');
  let out = "";
  try {
    execFileSync(process.execPath, ["--test", "--test-reporter=tap", "a.test.js", "b.test.js"], { cwd: dir, encoding: "utf8", env: U.testEnv(dir), stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    out = e.stdout;
  }
  const f = U.failures(out);
  const names = f.map((x) => x.name);
  assert.ok(names.includes("adds up"), names.join(" | "));
  assert.ok(!names.some((n) => /later/.test(n)), "a test marked to do isn't a failure");
  assert.ok(names.includes("a.test.js (EPERM: operation not permitted, unlink 'x')"), names.join(" | "));
  assert.ok(names.includes("b.test.js (Error: late boom, after its test had ended)"), names.join(" | "));
  for (const x of f) assert.match(x.file.replace(/\\/g, "/"), /(^|\/)[ab]\.test\.js$/, "each knows its file");
});

test("on Windows too, where the test output doubles each backslash in a path", () => {
  const tap = [
    "not ok 2 - C:\\\\Users\\\\RUNNER~1\\\\AppData\\\\Local\\\\Temp\\\\qt-update-tests-x\\\\copy\\\\app\\\\test\\\\once.test.js",
    "  ---",
    "  location: 'C:\\\\Users\\\\RUNNER~1\\\\AppData\\\\Local\\\\Temp\\\\qt-update-tests-x\\\\copy\\\\app\\\\test\\\\once.test.js:5:1'",
    "  failureType: 'hookFailed'",
    `  error: "EBUSY: resource busy or locked, rmdir 'C:\\\\Temp\\\\qt-x'"`,
    "  ...",
    "not ok 3 - adds \\# up",
    "  ---",
    "  location: 'C:\\\\Users\\\\me\\\\copy\\\\app\\\\test\\\\two.test.js:4:1'",
    "  error: 'nope'",
    "  ...",
  ].join("\r\n");
  const f = U.failures(tap);
  assert.deepEqual(f.map((x) => x.name), ["once.test.js (EBUSY: resource busy or locked, rmdir 'C:\\Temp\\qt-x')", "adds # up"]);
  assert.deepEqual(U.filesOf(f, ["test/two.test.js", "test/once.test.js", "test/three.test.js"]), ["test/once.test.js", "test/two.test.js"]);
  assert.equal(U.filesOf([{ name: "x", file: "" }], ["test/two.test.js"]), null, "a failure from no known file: no second try");
});

test("the tests run as npm test runs them: none of this app's own settings come along", () => {
  const env = U.testEnv("/tmp/x", { PATH: "/bin", QT_OFFLINE: "1", QT_PEER_ALLOW_LOCAL: "1", PORT: "3777", NODE_TEST_CONTEXT: "child", NODE_OPTIONS: "--inspect", HOME: "/h" });
  assert.deepEqual(env, { PATH: "/bin", HOME: "/h", QT_DATA_DIR: "/tmp/x", QT_NO_OPEN: "1" });
});

test("only a plain node --test command is run as the tests, never a shell", async () => {
  commit(dev, "Odd tests", { "app/package.json": '{ "type": "module", "scripts": { "test": "node --test test/two.test.js && echo hi > ../owned.txt" } }\n' });
  const before = head();
  await assert.rejects(U.apply(PC), /aren't a plain node --test command/);
  assert.equal(head(), before);
  assert.ok(!fs.existsSync(path.join(pc, "owned.txt")));
  commit(dev, "Plain tests", { "app/package.json": '{ "type": "module", "scripts": { "test": "node --test test/two.test.js" } }\n' });
  await U.apply(PC);
});

test("versions have plain numbers: one more with each change, and every computer counts the same", async () => {
  const at = (dir, sha, from) => U.numberOf(sha, path.join(dir, "app"), from);
  const first = git(dev, "rev-parse", "HEAD");
  const n = await at(dev, first);
  commit(dev, "One more", { "app/notes.txt": "1\n" });
  const second = git(dev, "rev-parse", "HEAD");
  assert.equal(await at(dev, second), n + 1);
  assert.equal(await U.named(second, path.join(dev, "app")), `version ${n + 1}`);
  assert.equal((await U.current(path.join(dev, "app"))).number, n + 1);
  // work from two places brought together: higher than both
  git(dev, "checkout", "-q", "-b", "side", first);
  commit(dev, "On the side", { "app/side.txt": "1\n" });
  git(dev, "checkout", "-q", "main");
  git(dev, "merge", "-q", "--no-edit", "side");
  git(dev, "push", "-q", "origin", "HEAD");
  const both = git(dev, "rev-parse", "HEAD");
  assert.ok((await at(dev, both)) > n + 1);
  // a copy without the whole history: counted from a version whose number is known, before it or after
  const part = path.join(tmp, "part");
  git(tmp, "clone", "-q", "--depth", "3", pathToFileURL(hub).href, part);
  assert.equal(git(part, "rev-parse", "--is-shallow-repository"), "true");
  const known = { sha: second, number: n + 1 };
  assert.equal(await at(part, both, known), await at(dev, both));
  assert.equal(await at(part, first, known), n);
  assert.equal(await at(dev, first, known), n);
  // one this computer doesn't have: no number, and its code is said instead
  assert.equal(await at(dev, "f".repeat(40)), null);
  assert.equal(await U.named("f".repeat(40), path.join(dev, "app")), "version fffffff");
  await U.apply(PC); // (the PC keeps up, for the tests after this one)
});

test("a copy without git (the cloud copy) knows its version from build.json", async () => {
  const cloud = path.join(tmp, "cloud");
  fs.mkdirSync(cloud);
  assert.equal(await U.current(cloud), null);
  const sha = "a".repeat(40);
  fs.writeFileSync(path.join(cloud, "build.json"), JSON.stringify({ sha, date: "2026-12-04T17:00:00Z", subject: "From the PC" }));
  assert.deepEqual(await U.current(cloud), { sha, short: "aaaaaaa", number: null, date: "2026-12-04T17:00:00Z", subject: "From the PC" });
  fs.writeFileSync(path.join(cloud, "build.json"), JSON.stringify({ sha, number: 41, date: "", subject: "" })); // the PC writes its number there
  assert.equal(U.nameOf(await U.current(cloud)), "version 41");
  fs.writeFileSync(path.join(cloud, "build.json"), JSON.stringify({ sha: "not a sha" }));
  assert.equal(await U.current(cloud), null);
});

test("going back puts the version before the update back", async () => {
  const prev = store.read("update").previous;
  const r = await U.undo(PC);
  assert.equal(r.sha, prev);
  assert.equal(head(), prev);
  assert.equal(store.read("update").previous, null);
  await assert.rejects(U.undo(PC), /no earlier version/);
  await U.apply(PC); // and forward again
  assert.equal(head(), git(dev, "rev-parse", "HEAD"));
});

test("files changed on the PC are never overwritten", async () => {
  write(PC, "lib/two.js", "export const two = () => 2; // changed on the PC\n");
  assert.deepEqual((await U.check(PC)).changed, ["app/lib/two.js"]); // named in full
  commit(dev, "Touch two.js", { "app/lib/two.js": "export const two = () => 2 * 1;\n" });
  const before = head();
  const t0 = store.read("update")?.testsFailed;
  await assert.rejects(U.apply(PC), (e) => e.status === 409 && /changed on this computer would be overwritten.*app\/lib\/two\.js/.test(e.message));
  assert.deepEqual(store.read("update")?.testsFailed, t0); // said before the tests, not after them
  assert.equal(head(), before);
  assert.match(fs.readFileSync(path.join(PC, "lib/two.js"), "utf8"), /changed on the PC/);
  git(pc, "checkout", "--", "app/lib/two.js");
  await U.apply(PC);
  // an edit in a file the update leaves alone is no obstacle, and stays
  write(PC, "lib/two.js", "export const two = () => 2 * 1; // mine\n");
  commit(dev, "Another file", { "app/other.txt": "x\n" });
  assert.equal((await U.check(PC)).canUpdate, true);
  await U.apply(PC);
  assert.match(fs.readFileSync(path.join(PC, "lib/two.js"), "utf8"), /mine/);
  git(pc, "checkout", "--", "app/lib/two.js");
});

test("an indicator of your own that Git leaves out is never overwritten by one that comes with an update", async () => {
  const own = path.join(PC, "custom", "mine.js");
  write(PC, "../.git/info/exclude", "app/custom/*.js\n");
  write(PC, "custom/mine.js", "// mine\n");
  commit(dev, "One of the same name", { "app/custom/mine.js": "// theirs\n" });
  await assert.rejects(U.apply(PC), /would be overwritten.*app\/custom\/mine\.js/);
  assert.equal(fs.readFileSync(own, "utf8"), "// mine\n");
  fs.rmSync(own);
  await U.apply(PC);
  assert.equal(fs.readFileSync(own, "utf8"), "// theirs\n");
  write(PC, "../.git/info/exclude", "");
});

test("work saved in git on the PC but not on GitHub stops it, in plain words", async () => {
  commit(dev, "From GitHub", { "app/a.txt": "a\n" });
  write(PC, "b.txt", "b\n");
  git(pc, "add", "-A");
  git(pc, "commit", "-q", "-m", "Only on the PC");
  const st = await U.check(PC);
  assert.equal(st.canUpdate, false);
  assert.match(st.reason, /changes saved in git that aren't on GitHub/);
  git(pc, "reset", "-q", "--hard", "HEAD~1");
});

test("a ZIP install (no git) says what to do once at the PC", async () => {
  const zip = path.join(tmp, "zip");
  fs.mkdirSync(zip);
  const st = await U.check(zip);
  assert.equal(st.ok, false);
  assert.equal(st.current, null);
  assert.match(st.reason, /without git \(a ZIP download\)/);
});

test("GitHub not answering is said plainly", async () => {
  const lost = path.join(tmp, "lost");
  git(tmp, "clone", "-q", "--config", "core.autocrlf=false", hub, lost);
  git(lost, "remote", "set-url", "origin", path.join(tmp, "no-such-hub.git"));
  const st = await U.check(lost);
  assert.equal(st.ok, false);
  assert.match(st.reason, /GitHub wants a sign-in/);
});

test("a PC following some other branch than GitHub's own is told to switch, not that it's up to date", async () => {
  const stray = path.join(tmp, "stray");
  git(tmp, "clone", "-q", "--config", "core.autocrlf=false", hub, stray);
  git(stray, "switch", "-q", "-c", "old");
  git(stray, "push", "-q", "-u", "origin", "old");
  const st = await U.check(stray);
  assert.equal(st.ok, false);
  assert.equal(st.canUpdate, false);
  assert.match(st.reason, /follows the branch "old", but Quant Terminal's new versions go to "main".*switch REA_TV to the main branch/);
});

// The PC case: Git installed after Quant Terminal started (it keeps the PATH it started with), or
// set up for Git Bash only. Git is still found where it's installed, or where QT_GIT says.
const findIn = (env) =>
  JSON.parse(
    execFileSync(
      process.execPath,
      ["--input-type=module", "-e", `const U = await import(${JSON.stringify(new URL("../lib/update.js", import.meta.url).href)}); const g = await U.findGit(); const c = await U.current(${JSON.stringify(pc)}); console.log(JSON.stringify({ g, sha: c?.sha || null }));`],
      { env: { QT_OFFLINE: "1", QT_DATA_DIR: process.env.QT_DATA_DIR, ...env }, encoding: "utf8" },
    ),
  );
// where git is, asked of the Unix shell: not on Windows, where a PC needn't have one (Git for
// Windows puts only git itself on the PATH), and these two tests don't run there anyway
const realGit = process.platform === "win32" ? "" : execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
test("Git that isn't on the PATH is still found, so updates work", { skip: process.platform === "win32" || !["/usr/bin/git", "/usr/local/bin/git", "/opt/homebrew/bin/git"].includes(realGit) }, () => {
  const r = findIn({ PATH: "/no-such-folder" });
  assert.equal(r.g, realGit);
  assert.match(r.sha, /^[0-9a-f]{40}$/);
});

test("QT_GIT names git directly", { skip: process.platform === "win32" }, () => {
  const r = findIn({ PATH: "/no-such-folder", QT_GIT: realGit });
  assert.equal(r.g, realGit);
  assert.match(r.sha, /^[0-9a-f]{40}$/);
});

test.after(() => tidy(tmp));

// ---------- without GitHub: a file, or the laptop's from the PC ----------
const bundleOf = (dir, sha, since) => {
  const f = path.join(tmp, `b-${sha.slice(0, 7)}-${since.slice(0, 7)}.bundle`);
  git(dir, "update-ref", "refs/quant/update", sha);
  git(dir, "bundle", "create", f, "refs/quant/update", `^${since}`);
  return fs.readFileSync(f);
};
const fileText = (sha, bundle) => `// an update\nconst SHA = "${sha}";\nconst BRANCH = "refs/quant/update";\nconst BUNDLE = "${bundle.toString("base64")}";\nthrow new Error("never run");\n`;
const fresh = (name) => {
  const dir = path.join(tmp, name);
  git(tmp, "clone", "-q", "--config", "core.autocrlf=false", hub, dir);
  return { dir, app: path.join(dir, "app"), head: () => git(dir, "rev-parse", "HEAD") };
};
// a version made here and not sent to GitHub
const local = (dir, msg, files) => {
  for (const [f, t] of Object.entries(files)) write(dir, f, t);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", msg);
  return git(dir, "rev-parse", "HEAD");
};

test("an update file: read, not run; shown, then installed without GitHub; and Go back works", async () => {
  store.write("update", {});
  const maker = fresh("maker");
  const me = fresh("by-file");
  const before = me.head();
  const sha = local(maker.dir, "Not on GitHub yet", { "app/lib/two.js": "export const two = () => 8 / 4;\n" });
  const text = fileText(sha, bundleOf(maker.dir, sha, before));
  await assert.rejects(U.stageFile("const SHA = 'x'", me.app), /isn't a Quant Terminal update file/);
  await assert.rejects(U.stageFile(fileText("e".repeat(40), bundleOf(maker.dir, sha, before)), me.app), /doesn't hold the version it says/);
  await assert.rejects(U.stageFile(fileText(sha, Buffer.from("junk")), me.app), /couldn't be read/);
  await assert.rejects(U.apply(me.app, { file: true }), (e) => e.status === 400 && /Choose an update file first/.test(e.message));

  const st = await U.stageFile(text, me.app);
  assert.equal(st.canUpdate, true, st.reason);
  assert.deepEqual(st.commits, ["Not on GitHub yet"]);
  assert.equal(me.head(), before, "nothing changed yet");
  git(me.dir, "remote", "set-url", "origin", path.join(tmp, "no-such-hub"));
  const r = await U.apply(me.app, { file: true });
  assert.equal(r.sha, sha);
  assert.equal(me.head(), sha);
  assert.match((await U.fileStatus(me.app)).reason, /already runs that file.s version \(\d+\)/);
  assert.equal((await U.stageFile(text, me.app)).canUpdate, false, "chosen again: said, not installed twice");
  await U.undo(me.app);
  assert.equal(me.head(), before);
  await U.stageFile(text, me.app);
  await U.dropFile(me.app);
  assert.equal((await U.fileStatus(me.app)).ok, false);
});

test("a file's version that fails its tests, or that this copy can't move to, changes nothing", async () => {
  store.write("update", {});
  const maker = fresh("maker2");
  const me = fresh("by-file2");
  const before = me.head();
  const pkg = '{ "type": "module", "scripts": { "test": "node --test test/a.test.js" } }\n';
  const bad = local(maker.dir, "Fails its test", { "app/package.json": pkg, "app/test/a.test.js": 'import { test } from "node:test";\ntest("two is two", () => { throw new Error("no"); });\n' });
  await U.stageFile(fileText(bad, bundleOf(maker.dir, bad, before)), me.app);
  await assert.rejects(U.apply(me.app, { file: true }), /failed its own tests/);
  assert.equal(me.head(), before);
  assert.match((await U.fileStatus(me.app)).testsFailed, /two is two/, "and the page can offer Install anyway");
  // made for a copy newer than this one
  const next = local(maker.dir, "Later", { "app/lib/two.js": "export const two = () => 3 - 1;\n" });
  const older = fresh("by-file3");
  await assert.rejects(U.stageFile(fileText(next, bundleOf(maker.dir, next, bad)), older.app), /made for a newer version than this computer has/);
  // this copy has work of its own
  local(older.dir, "Mine", { "app/mine.txt": "x\n" });
  const st = await U.stageFile(fileText(next, bundleOf(maker.dir, next, before)), older.app);
  assert.equal(st.canUpdate, false);
  assert.match(st.reason, /changes of its own/);
});

test("the laptop takes the PC's version forward only; one that won't load leaves it where it was", async () => {
  store.write("update", {});
  const from = fresh("sender");
  const lap = fresh("laptop");
  const before = lap.head();
  assert.equal(await U.compare(before, from.app), "same");
  const next = local(from.dir, "Next", { "app/lib/two.js": "export const two = () => 4 - 2;\n" });
  assert.equal(await U.compare(before, from.app), "older");
  assert.equal(await U.compare("f".repeat(40), from.app), "unknown");
  assert.equal(await U.onGitHub(from.app), false);
  const v = await U.bundleFor(before, from.app);
  assert.equal(v.sha, next);
  const r = await U.receive(v, lap.app);
  assert.equal(r.sha, next);
  assert.equal(lap.head(), next);
  assert.equal(U.previous(), before, "Go back works there too");
  assert.equal((await U.receive(v, lap.app)).already, true);

  const broken = local(from.dir, "Broken", { "app/lib/two.js": "export const two = () => {\n" });
  await assert.rejects(U.receive(await U.bundleFor(next, from.app), lap.app), /wouldn't start|doesn't start|didn't|mistake|error/i);
  assert.equal(lap.head(), next, "put back");
  assert.notEqual(broken, next);
  // the PC went back: an older version isn't put over a newer one
  await assert.rejects(U.receive({ sha: before, bundle: bundleOf(from.dir, next, before) }, lap.app), (e) => e.status >= 400);
  assert.equal(lap.head(), next);
  // changes made on the laptop are never put over
  local(lap.dir, "Mine", { "app/mine.txt": "x\n" });
  const fixed = local(from.dir, "Fixed", { "app/lib/two.js": "export const two = () => 2;\n" });
  await assert.rejects(U.receive({ sha: fixed, bundle: bundleOf(from.dir, fixed, next) }, lap.app), /changes of its own/);
});

test("scripts/pack-update.js makes a file the Updates page takes, with nothing but the update in it", async () => {
  const shell = fs.readFileSync(new URL("../scripts/update-file.mjs", import.meta.url), "utf8");
  for (const name of ["SHA", "BRANCH", "BUNDLE"]) assert.equal(shell.split(`const ${name} = "";`).length, 2, `one place for ${name}`);
  const r = U.readFile(shell.replace('const SHA = "";', `const SHA = "${"a".repeat(40)}";`).replace('const BUNDLE = "";', 'const BUNDLE = "QUJD";').replace(/\n/g, "\r\n"));
  assert.deepEqual([r.sha, r.bundle.toString()], ["a".repeat(40), "ABC"], "even if Windows changed its line endings");
  assert.throws(() => U.readFile(shell), /isn't a Quant Terminal update file/, "the empty shell");
});
