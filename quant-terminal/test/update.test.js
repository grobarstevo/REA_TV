// Updating from GitHub (Settings > Updates), against throwaway git copies: a "GitHub" (a bare
// repository), the place new versions are made, and "the PC", which follows it. The app sits in a
// folder inside the repository, as quant-terminal/ does in REA_TV.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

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

// GitHub, the copy where new versions are made, and the PC
const hub = path.join(tmp, "hub.git");
const dev = path.join(tmp, "dev");
const pc = path.join(tmp, "pc");
git(tmp, "init", "-q", "--bare", hub);
git(tmp, "clone", "-q", hub, dev);
commit(dev, "First version", {
  "app/package.json": '{ "type": "module" }\n',
  "app/server.js": 'import { two } from "./lib/two.js";\nexport const v = two();\n',
  "app/lib/two.js": "export const two = () => 2;\n",
  "app/public/js/page.js": "console.log('page');\n",
});
git(tmp, "clone", "-q", hub, pc);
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

test("a version whose server won't start is refused, and the PC stays where it was", async () => {
  commit(dev, "Broken server", { "app/lib/two.js": "export const two = () => {;\n" });
  const before = head();
  await assert.rejects(U.apply(PC), /start-up check, so nothing changed/);
  assert.equal(head(), before);
  assert.equal(fs.readFileSync(path.join(PC, "lib/two.js"), "utf8"), "export const two = () => 1 + 1;\n");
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
  commit(dev, "Touch two.js", { "app/lib/two.js": "export const two = () => 2 * 1;\n" });
  const before = head();
  await assert.rejects(U.apply(PC), /changed on this PC would be overwritten/);
  assert.equal(head(), before);
  assert.match(fs.readFileSync(path.join(PC, "lib/two.js"), "utf8"), /changed on the PC/);
  git(pc, "checkout", "--", "app/lib/two.js");
  await U.apply(PC);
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
  git(tmp, "clone", "-q", hub, lost);
  git(lost, "remote", "set-url", "origin", path.join(tmp, "no-such-hub.git"));
  const st = await U.check(lost);
  assert.equal(st.ok, false);
  assert.match(st.reason, /GitHub wants a sign-in/);
});

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
