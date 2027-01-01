// An error nothing caught (lib/crash.js): logged, and it starts itself again; three in ten
// minutes and it stops trying. A failed promise with nobody waiting is only logged.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tidy } from "./helpers.js";

const DATA = (process.env.QT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qt-crash-")));
const crash = await import("../lib/crash.js");
const store = await import("../lib/store.js");
const LIB = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "lib", "crash.js")).href;

test("it starts itself again, and says so once when it's back", () => {
  store.write("crashes", {});
  const t = Date.parse("2026-12-07T15:00:00Z");
  assert.equal(crash.decide(new Error("boom\nat line 3"), t), "restart");
  const note = crash.takeNote();
  assert.match(note, /stopped on an error \(boom\) at 2026-12-07T15:00:00.000Z and started itself again/);
  assert.equal(crash.takeNote(), null, "said once");
});

test("three times in ten minutes and it stops trying; later on it's fresh again", () => {
  store.write("crashes", {});
  const t = Date.parse("2026-12-07T15:00:00Z");
  assert.equal(crash.decide(new Error("a"), t), "restart");
  assert.equal(crash.decide(new Error("b"), t + 60000), "restart");
  assert.equal(crash.decide(new Error("c"), t + 120000), "give up");
  assert.equal(crash.takeNote(), null, "nothing claims it started again");
  assert.equal(crash.decide(new Error("d"), t + 30 * 60000), "restart", "old ones no longer count");
});

// The handlers themselves, in a process of their own.
function runChild(code) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qt-crash-child-"));
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { env: { ...process.env, QT_DATA_DIR: dir, INVOCATION_ID: "" }, encoding: "utf8", timeout: 20000 });
  return { ...r, dir };
}

test("an error nothing caught: logged, restarted, and this copy stops", () => {
  const r = runChild(`
    const c = await import(${JSON.stringify(LIB)});
    c.guard({ port: 3777, root: ".", restart: (port) => console.log("RESTART " + port) });
    setTimeout(() => { throw new Error("nobody caught me"); }, 10);
  `);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Stopped on an error: Error: nobody caught me/);
  assert.match(r.stdout, /RESTART 3777/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(r.dir, "crashes.json"), "utf8")).at.length, 1);
});

test("a failed promise with nobody waiting is logged, and it carries on", () => {
  const r = runChild(`
    const c = await import(${JSON.stringify(LIB)});
    c.guard({ port: 3777, root: ".", restart: () => console.log("RESTART") });
    Promise.reject(new Error("nobody waited"));
    setTimeout(() => console.log("STILL HERE"), 50);
  `);
  assert.equal(r.status, 0);
  assert.match(r.stderr, /A promise failed with nothing waiting for it \(carrying on\): Error: nobody waited/);
  assert.match(r.stdout, /STILL HERE/);
  assert.doesNotMatch(r.stdout, /RESTART/);
});

test("on the PC it runs scripts/restart.js; under systemd (the cloud copy) it only stops, as systemd starts it again", async () => {
  // a stand-in restart.js that leaves a mark
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "qt-crash-root-"));
  fs.mkdirSync(path.join(root, "scripts"));
  fs.writeFileSync(path.join(root, "scripts", "restart.js"), 'require("fs").writeFileSync(require("path").join(process.env.QT_DATA_DIR, "restarted"), process.argv.slice(2).join(" "));\n');
  fs.writeFileSync(path.join(root, "package.json"), "{}\n");
  const crashAt = (invocation) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qt-crash-child-"));
    const r = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", `const c = await import(${JSON.stringify(LIB)}); c.guard({ port: 3777, root: ${JSON.stringify(root)} }); setTimeout(() => { throw new Error("x"); }, 10);`],
      { env: { ...process.env, QT_DATA_DIR: dir, INVOCATION_ID: invocation }, encoding: "utf8", timeout: 20000 },
    );
    return { r, mark: path.join(dir, "restarted") };
  };
  const pc = crashAt("");
  assert.equal(pc.r.status, 1);
  // (there for an instant before what's in it is written)
  const said = () => (fs.existsSync(pc.mark) ? fs.readFileSync(pc.mark, "utf8") : "");
  for (let i = 0; i < 50 && !said(); i++) await new Promise((res) => setTimeout(res, 100));
  assert.match(said(), /^3777 \d+ again$/, "restart.js <port> <this process> again");
  const cloud = crashAt("abc123");
  assert.equal(cloud.r.status, 1);
  await new Promise((res) => setTimeout(res, 800));
  assert.equal(fs.existsSync(cloud.mark), false);
});

test.after(() => tidy(DATA));
