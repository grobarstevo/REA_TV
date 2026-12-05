// Sync: Save writes the workspace to a cloud folder, and opening on another computer picks up a
// newer copy from there, never an older one.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.QT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qt-sync-data-"));
const cloud = fs.mkdtempSync(path.join(os.tmpdir(), "qt-sync-cloud-"));
const store = await import("../lib/store.js");
const sync = await import("../lib/sync.js");

test("a cloud folder on the computer is suggested: OneDrive first", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "qt-home-"));
  fs.mkdirSync(path.join(home, "Dropbox"));
  assert.equal(sync.suggestFolder({}, home), path.join(home, "Dropbox", "Quant Terminal"));
  fs.mkdirSync(path.join(home, "OneDrive"));
  assert.equal(sync.suggestFolder({}, home), path.join(home, "OneDrive", "Quant Terminal"));
  assert.equal(sync.suggestFolder({}, fs.mkdtempSync(path.join(os.tmpdir(), "qt-empty-"))), null);
});

test("the sync folder must be a full path", () => {
  assert.throws(() => sync.setFolder("OneDrive/Quant Terminal"), /full path/);
  const s = sync.setFolder(path.join(cloud, "Quant Terminal"));
  assert.equal(s.folder, path.join(cloud, "Quant Terminal"));
});

test("Save writes views, watchlists and alerts to the folder, but not data feed keys", () => {
  store.write("state", { savedAt: 1000, views: { Main: { layout: "1", panes: [{ symbol: "CME:NQ1!", tf: "5m" }] } }, watchlists: { Main: ["CME:NQ1!"] } });
  store.write("alerts", [{ id: "a1", symbol: "CME:NQ1!" }]);
  store.write("feeds", { polygon: { apiKey: "SECRET" } });
  const r = sync.save();
  const doc = JSON.parse(fs.readFileSync(path.join(r.folder, sync.FILE), "utf8"));
  assert.equal(doc.savedAt, 1000);
  assert.equal(doc.computer, os.hostname());
  assert.deepEqual(doc.state.watchlists.Main, ["CME:NQ1!"]);
  assert.equal(doc.alerts[0].id, "a1");
  assert.ok(!JSON.stringify(doc).includes("SECRET"));
});

test("opening picks up a newer workspace from another computer, alerts included", () => {
  const folder = sync.status().folder;
  const other = { app: "quant-terminal", version: 1, savedAt: 5000, computer: "DESKTOP-TRADING", state: { savedAt: 5000, views: { Gold: { layout: "2v", panes: [] } }, activeView: "Gold" }, alerts: [{ id: "a2" }] };
  fs.writeFileSync(path.join(folder, sync.FILE), JSON.stringify(other));
  const got = sync.pickUp();
  assert.deepEqual(got, { computer: "DESKTOP-TRADING", savedAt: 5000 });
  assert.equal(store.read("state", {}).activeView, "Gold");
  assert.equal(store.read("alerts", [])[0].id, "a2");
  assert.equal(sync.pickUp(), null, "already up to date");
});

test("an older copy in the folder never replaces newer work on this computer", () => {
  store.write("state", { savedAt: 9000, activeView: "Mine" });
  assert.equal(sync.pickUp(), null);
  assert.equal(store.read("state", {}).activeView, "Mine");
});

test("with no folder set, the automatic save does nothing and Save says it stayed on this computer", () => {
  sync.setFolder("");
  assert.deepEqual(sync.save({ auto: true }), { folder: "", savedAt: null });
});
