#!/usr/bin/env node
// Pack this folder's version (its last commit) into one update file, for when it can't come from
// GitHub: chosen on Settings > Updates > Install from a file, it goes to every machine ticked there.
//
//   node scripts/pack-update.js [folder to put it in] [the oldest commit it should fit]
//
// It holds only the changes since that commit (60 back when you don't say), so a copy older than
// that needs an update from GitHub first. Nothing private is in it: only what's in the repository.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { numberOf } from "../lib/update.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const sha = git("rev-parse", "HEAD");
const since = process.argv[3] ? git("rev-parse", `${process.argv[3]}^{commit}`) : git("rev-list", "-n", "1", "--skip=60", "HEAD");
if (!since) {
  console.log("There aren't that many commits here. Say which one it should start from.");
  process.exit(1);
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "qt-pack-"));
const file = path.join(tmp, "update.bundle");
git("update-ref", "refs/quant/update", sha);
git("bundle", "create", file, "refs/quant/update", `^${since}`);
const bundle = fs.readFileSync(file).toString("base64");
fs.rmSync(tmp, { recursive: true, force: true });

const shell = fs.readFileSync(path.join(root, "scripts", "update-file.mjs"), "utf8").replace(/\r\n/g, "\n");
const put = (text, name, value) => {
  const line = `const ${name} = "";`;
  if (!text.includes(line)) throw new Error(`scripts/update-file.mjs has no place for ${name}`);
  return text.replace(line, () => `const ${name} = "${value}";`);
};
const number = await numberOf(sha);
const out = path.join(path.resolve(process.argv[2] || "."), `quant-update-${number}.mjs`);
fs.writeFileSync(out, put(put(put(put(shell, "SHA", sha), "NUMBER", number), "BRANCH", "refs/quant/update"), "BUNDLE", bundle));
console.log(`${out}\n  version ${number} (${sha.slice(0, 7)}: ${git("log", "-1", "--format=%s")}), ${Math.round(fs.statSync(out).size / 1024)} KB, for copies from ${since.slice(0, 7)} on`);
if (git("status", "--porcelain", "--untracked-files=no")) console.log("  Note: changes not committed yet aren't in it.");
