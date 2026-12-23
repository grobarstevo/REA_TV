// Sync: your workspace (chart views, watchlists, drawings, settings, paper account, strategies and
// alerts) in a cloud folder you already have (OneDrive, Dropbox or Google Drive), so opening Quant
// Terminal on another computer picks up where you left off.
//
// - The workspace includes the "send every alert to my phone" link (data/notify.json).
// - Save (the button) writes the workspace to <folder>/quant-terminal-workspace.json now. Changes are
//   also written there by themselves a few seconds after you make them.
// - On opening, a copy in the folder that's newer than this computer's own replaces it.
// - The folder is set in Settings, or found by itself on the first Save (OneDrive, then Dropbox,
//   then Google Drive). data/sync.json keeps it. Your data feed keys (data/feeds.json) are never
//   copied: they stay on the computer they were set up on.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DATA_DIR } from "./store.js";
import * as store from "./store.js";
import { withLatestRuns } from "./alert-merge.js";
import * as deleted from "./deleted.js";
import * as people from "./people.js";

const CONFIG = path.join(DATA_DIR, "sync.json");
export const FILE = "quant-terminal-workspace.json";

function config() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG, "utf8")) || {};
  } catch {
    return {};
  }
}
const setConfig = (c) => fs.writeFileSync(CONFIG, `${JSON.stringify(c, null, 2)}\n`);
const isDir = (d) => {
  try {
    return fs.statSync(d).isDirectory();
  } catch {
    return false;
  }
};

// A cloud folder on this computer, if there is one: where Save puts the workspace by default.
export function suggestFolder(env = process.env, home = os.homedir()) {
  const bases = [env.OneDrive, env.OneDriveConsumer, path.join(home, "OneDrive"), path.join(home, "Dropbox"), path.join(home, "Google Drive"), path.join(home, "My Drive")];
  const base = bases.find((d) => d && isDir(d));
  return base ? path.join(base, "Quant Terminal") : null;
}

function readRemote(folder) {
  if (!folder) return null;
  try {
    const doc = JSON.parse(fs.readFileSync(path.join(folder, FILE), "utf8"));
    return doc && doc.app === "quant-terminal" && doc.state ? doc : null;
  } catch {
    return null;
  }
}

export function status() {
  const c = config();
  const remote = readRemote(c.folder);
  return {
    folder: c.folder || "",
    suggested: suggestFolder(),
    computer: os.hostname(),
    lastSaved: c.lastSaved || null,
    remote: remote ? { savedAt: remote.savedAt, computer: remote.computer } : null,
  };
}

// Set (or clear, with "") the sync folder. It must be a full path; it's made if it doesn't exist.
export function setFolder(folder) {
  const f = String(folder ?? "").trim();
  if (!f) {
    setConfig({ ...config(), folder: "" });
    return status();
  }
  if (!path.isAbsolute(f)) throw Object.assign(new Error("Use the folder's full path, like C:\\Users\\you\\OneDrive\\Quant Terminal"), { status: 400 });
  try {
    fs.mkdirSync(f, { recursive: true });
    fs.accessSync(f, fs.constants.W_OK);
  } catch (e) {
    throw Object.assign(new Error(`Quant Terminal can't write to that folder (${e.code || e.message})`), { status: 400 });
  }
  setConfig({ ...config(), folder: f });
  return status();
}

// Write the workspace to the sync folder. With no folder set, the first Save picks the cloud folder
// on this computer; the automatic writes don't.
export function save({ auto = false } = {}) {
  let c = config();
  if (!c.folder && !auto) {
    const found = suggestFolder();
    if (found) {
      fs.mkdirSync(found, { recursive: true });
      c = { ...c, folder: found };
      setConfig(c);
    }
  }
  if (!c.folder) return { folder: "", savedAt: null };
  const state = store.read("state", {});
  const doc = {
    app: "quant-terminal",
    version: 1,
    savedAt: state.savedAt || Date.now(),
    computer: os.hostname(),
    state,
    alerts: store.read("alerts", []),
    notify: store.read("notify", {}),
  };
  fs.mkdirSync(c.folder, { recursive: true });
  store.writeFile(path.join(c.folder, FILE), JSON.stringify(doc), path.join(c.folder, `${FILE}.tmp`));
  setConfig({ ...c, lastSaved: Date.now() });
  return { folder: c.folder, savedAt: doc.savedAt };
}

// Changes reach the folder a few seconds after they're made.
let timer = null;
export function saveSoon(ms = 3000) {
  if (!config().folder) return;
  clearTimeout(timer);
  timer = setTimeout(() => {
    try {
      save({ auto: true });
    } catch (e) {
      console.error(`Couldn't write to the sync folder: ${e.message}`);
    }
  }, ms);
  timer.unref?.();
}

// On opening: when the folder holds a newer workspace (saved on another computer, or before this
// one's data was cleared), it becomes this computer's. Returns where it came from, or null.
export function pickUp() {
  const c = config();
  const remote = readRemote(c.folder);
  if (!remote) return null;
  const local = store.read("state", {});
  if (!(Number(remote.savedAt) > Number(local.savedAt || 0))) return null;
  deleted.note(local, remote.state, people.OWNER);
  store.write("state", remote.state);
  if (Array.isArray(remote.alerts)) store.write("alerts", withLatestRuns(remote.alerts, store.read("alerts", [])));
  if (remote.notify && typeof remote.notify === "object") store.write("notify", remote.notify);
  return { computer: remote.computer || "another computer", savedAt: remote.savedAt };
}
