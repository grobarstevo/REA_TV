// Everything you save (layouts, watchlists, drawings, alerts, paper account) lives in ./data as
// plain JSON files you own. Writes go to a temp file first so a crash can't corrupt them.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DATA_DIR = process.env.QT_DATA_DIR || path.join(root, "data");
fs.mkdirSync(DATA_DIR, { recursive: true });

// A JSON file's contents; throws if it isn't there or can't be read. Windows can refuse a file for
// a moment just after it's written (antivirus, the search indexer), and a save that had to write in
// place (below) can be caught half-written. Either used to read as "nothing saved", and the next
// save would then write over everything that was in it, so it's asked again for a moment first.
const BUSY = new Set(["EBUSY", "EPERM", "EACCES"]);
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const justChanged = (file) => {
  try {
    return Date.now() - fs.statSync(file).mtimeMs < 2000;
  } catch {
    return false;
  }
};
export function readJson(file) {
  for (let i = 0; ; i++) {
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (e) {
      const passing = BUSY.has(e.code) || (e instanceof SyntaxError && justChanged(file));
      if (!passing || i >= 8) throw e;
      pause(25);
    }
  }
}

// For settings kept in memory until their file changes: whether it may have. On Windows a file's
// time moves in steps of about 15 ms, so two saves close together can leave the same time; a file
// changed in the last 2 seconds is read again whatever its time says.
export const mayHaveChanged = (st, memo) => st.mtimeMs !== memo.mtime || st.size !== memo.size || Date.now() - st.mtimeMs < 2000;

export function read(name, fallback) {
  try {
    return readJson(path.join(DATA_DIR, `${name}.json`));
  } catch {
    return fallback;
  }
}

// sure: on the disk itself before this returns, not only handed to the system, so a power cut a
// moment later can't lose it (the order log, lib/orders.js)
export function write(name, value, { sure = false } = {}) {
  const file = path.join(DATA_DIR, `${name}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true }); // a person's own folder, data/people/<id>/
  writeFile(file, JSON.stringify(value, null, 2), undefined, { sure });
}

// Whole or not at all: written beside the file first, then put in its place. Used for the sync
// folder too, where OneDrive often has the file open for a moment.
export function writeFile(file, text, tmp = `${file}.${process.pid}.tmp`, { sure = false } = {}) {
  fs.writeFileSync(tmp, text);
  if (sure) flush(tmp);
  try {
    fs.renameSync(tmp, file);
  } catch (e) {
    // Windows refuses to rename over a file that antivirus or the indexer has open.
    // Fall back to writing in place rather than losing the save.
    if (!["EPERM", "EBUSY", "EACCES"].includes(e.code)) throw e;
    fs.writeFileSync(file, text);
    if (sure) flush(file);
    fs.rmSync(tmp, { force: true });
  }
}
function flush(file) {
  const fd = fs.openSync(file, "r+");
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
