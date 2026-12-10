// Saved files are read whole: one caught half-written (or locked for a moment, as Windows does just
// after a save) is asked again for a moment instead of reading as "nothing saved", which the next
// save would then write over everything with. A file broken for a while, or missing, gives the
// default at once.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const DATA = (process.env.QT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qt-store-")));
after(() => fs.rmSync(DATA, { recursive: true, force: true }));
const store = await import("../lib/store.js");
const file = (name) => path.join(DATA, `${name}.json`);

test("a file caught half-written is read once it's whole", async () => {
  fs.writeFileSync(file("people"), '{ "owner": { "name": "Ste');
  // another program finishes the save a moment later, while this one is reading
  const other = spawn(process.execPath, ["-e", `process.stdout.write("ready"); setTimeout(() => require("fs").writeFileSync(${JSON.stringify(file("people"))}, JSON.stringify({ owner: { name: "Stevo" } })), 30)`]);
  await new Promise((resolve) => other.stdout.once("data", resolve));
  assert.deepEqual(store.read("people", {}), { owner: { name: "Stevo" } });
  await new Promise((resolve) => other.on("exit", resolve));
});

test("a file broken for a while, or missing, gives the default at once", () => {
  fs.writeFileSync(file("old"), "{ not json");
  const old = new Date(Date.now() - 60000);
  fs.utimesSync(file("old"), old, old);
  const t = Date.now();
  assert.deepEqual(store.read("old", { fallback: true }), { fallback: true });
  assert.deepEqual(store.read("missing", []), []);
  assert.ok(Date.now() - t < 100, "no waiting");
});

test("a save reads back as written", () => {
  store.write("alerts", [{ id: "a1", active: true }]);
  assert.deepEqual(store.read("alerts", []), [{ id: "a1", active: true }]);
  assert.equal(fs.readdirSync(DATA).filter((f) => f.endsWith(".tmp")).length, 0, "no temp files left behind");
});
