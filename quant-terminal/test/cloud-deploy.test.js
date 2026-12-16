// The PC's copy of a new version to the cloud copy (scripts/cloud.js deploy) says plainly why it
// didn't go through: most often Tailscale wanting you to confirm it's you, which the PC's own copy
// after an update can't do. Stand-in tailscale/scp/ssh/tar programs; nothing leaves this machine.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qt-cloud-deploy-"));
process.env.QT_DATA_DIR = dir;
const { sshFailure } = await import("../scripts/cloud.js");
const A = await import("../lib/autoupdate.js");

const CHECK = "# Tailscale SSH requires an additional check.\n# To authenticate, visit: https://login.tailscale.com/a/abc123\n";

test("Tailscale's 'confirm it's you' (said, or waited out) is named as such, without its sign-in link", () => {
  for (const r of [
    { status: 255, stderr: CHECK, stdout: "" },
    { status: null, signal: "SIGTERM", error: Object.assign(new Error("spawnSync scp ETIMEDOUT"), { code: "ETIMEDOUT" }), stderr: "", stdout: "" },
  ]) {
    const m = sshFailure(r, "copy to the server");
    assert.match(m, /^Couldn't copy to the server: Tailscale wants you to confirm it's you first, and only you can/);
    assert.doesNotMatch(m, /login\.tailscale|https?:/);
  }
});

test("any other failure says what ssh said and where to look", () => {
  const m = sshFailure({ status: 255, stderr: "ssh: connect to host qt-cloud port 22: Connection refused\n", stdout: "" }, "copy to the server");
  assert.match(m, /^Couldn't copy to the server \(ssh: connect to host qt-cloud port 22: Connection refused\)\. Is the server on, with Tailscale started with --ssh/);
  assert.match(sshFailure({ status: 1 }, "copy to the server"), /^Couldn't copy to the server\. Is the server on/);
});

test("the PC's automatic copy reports Tailscale's check in a line the Updates page and Discord can show", { skip: process.platform === "win32" && "stand-in programs are shell scripts" }, async () => {
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin, { recursive: true });
  const status = JSON.stringify({ Self: { DNSName: "pc.tail1.ts.net." }, Peer: { a: { HostName: "qt-cloud", DNSName: "qt-cloud.tail1.ts.net.", Online: true } } });
  const tools = {
    tailscale: `[ "$1" = status ] && { echo '${status}'; exit 0; }; echo 1.80.0`,
    tar: `[ "$1" = --version ] && exit 0; exit 0`,
    ssh: `[ "$1" = -V ] && exit 0; echo should-not-get-here; exit 1`,
    // what Tailscale's check looks like from here: it says so, and (for the PC's copy) gives up
    scp: `[ "$1" = -V ] && exit 0; printf '%s' "$QT_TEST_SCP_SAYS" >&2; exit 255`,
  };
  for (const [name, body] of Object.entries(tools)) {
    fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`);
    fs.chmodSync(path.join(bin, name), 0o755);
  }
  fs.writeFileSync(path.join(dir, "remote.json"), JSON.stringify({ hosts: ["pc.tail1.ts.net"] }));
  const before = { role: "primary", peer: "https://qt-cloud.tail1.ts.net", token: "t".repeat(32) };
  fs.writeFileSync(path.join(dir, "peer.json"), JSON.stringify(before));
  const PATH = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${PATH}`;
  process.env.QT_TEST_SCP_SAYS = CHECK;
  try {
    // run by hand, it says which step it got to, then why it stopped
    const hand = spawnSync(process.execPath, [path.join(root, "scripts", "cloud.js"), "deploy", "qt-cloud", "--auto"], { encoding: "utf8" });
    assert.equal(hand.status, 1);
    assert.match(hand.stdout, /2\. Copying it to qt-cloud\.tail1\.ts\.net/);
    assert.match(hand.stdout, /Couldn't copy to the server: Tailscale wants you to confirm it's you first/);
    assert.doesNotMatch(hand.stdout, /login\.tailscale|Did step 3/);
    // the PC's own copy keeps just the why
    const r = await A.deployCloud("qt-cloud", root);
    assert.equal(r.ok, false);
    assert.match(r.text, /^Couldn't copy to the server: Tailscale wants you to confirm it's you first, and only you can \(it opens a page for that when you run the deploy yourself\)\.$/);
    // the link to the cloud copy is left exactly as it was
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, "peer.json"), "utf8")), before);
    // something else wrong: what ssh said, and where to look
    process.env.QT_TEST_SCP_SAYS = "ssh: connect to host qt-cloud.tail1.ts.net port 22: Connection refused\n";
    const other = await A.deployCloud("qt-cloud", root);
    assert.match(other.text, /^Couldn't copy to the server \(ssh: connect to host qt-cloud\.tail1\.ts\.net port 22: Connection refused\)\. Is the server on, with Tailscale started with --ssh/);
  } finally {
    process.env.PATH = PATH;
    delete process.env.QT_TEST_SCP_SAYS;
  }
});

test("on the laptop (or the cloud copy) it refuses, and leaves the link as it was", () => {
  for (const role of ["laptop", "standby"]) {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "qt-cloud-deploy-role-"));
    const was = { role, peer: "https://qt-cloud.tail1.ts.net", token: "t".repeat(32) };
    fs.writeFileSync(path.join(d, "peer.json"), JSON.stringify(was));
    const r = spawnSync(process.execPath, [path.join(root, "scripts", "cloud.js"), "deploy"], { encoding: "utf8", env: { ...process.env, QT_DATA_DIR: d } });
    assert.equal(r.status, 1);
    assert.match(r.stdout, new RegExp(`NOT READY: this is your ${role === "laptop" ? "laptop" : "cloud copy"}, and only your PC copies versions`));
    assert.match(r.stdout, /Settings > Updates, and press Update now/);
    assert.doesNotMatch(r.stdout, /Packing|Copying/);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(d, "peer.json"), "utf8")), was);
    fs.rmSync(d, { recursive: true, force: true });
  }
});

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
