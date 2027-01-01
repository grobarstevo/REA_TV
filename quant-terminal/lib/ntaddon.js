// Keeps NinjaTrader's copy of the Quant Terminal add-on up to date by itself, so after an update
// nobody has to run `node scripts/ninjatrader.js setup` and press F5.
//
// Only while futures are closed (the same quiet window as updates), and only an add-on you've
// installed once already (setup does the first install). When this version's add-on differs from
// the one in NinjaTrader's folder, it's copied over (the one replaced is kept in the data folder).
// NinjaTrader compiles a changed NinjaScript file by itself while its NinjaScript Editor window is open
// (that's what its support says; with the window closed, 1.3.2 wasn't loaded on 31 December). If the new
// version isn't answering three minutes later, the file is saved once more to nudge it. If it still isn't,
// the one before is put back, so NinjaTrader keeps compiling (a file it can't compile would stop
// your own NinjaScript compiling too) and the bridge keeps working, and you get one message saying to
// open that window. It's tried again half a day later, or with Try again on the Updates page.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as store from "./store.js";

export const ADDON = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "ninjatrader", "QuantTerminalBridge.cs");
const NAME = "QuantTerminalBridge.cs";
const WAIT_MS = Number(process.env.QT_NTADDON_WAIT_MS) || 3 * 60000;
const AGAIN_MS = 12 * 3600000; // a version NinjaTrader didn't load is tried again after this
const backupFile = () => path.join(store.DATA_DIR, "ntaddon-previous.cs");

export const versionOf = (code) => /\bVersion\s*=\s*"([^"]+)"/.exec(String(code || ""))?.[1] || null;

// NinjaTrader 8 keeps its custom code in Documents\NinjaTrader 8, which OneDrive sometimes moves.
export function ninjaTraderFolders(home = os.homedir()) {
  const docs = [path.join(home, "Documents")];
  try {
    for (const d of fs.readdirSync(home)) if (/^OneDrive/i.test(d)) docs.push(path.join(home, d, "Documents"));
  } catch {
    /* no home listing */
  }
  return docs.map((d) => path.join(d, "NinjaTrader 8")).filter((d) => fs.existsSync(path.join(d, "bin", "Custom")));
}

const state = () => store.read("ntaddon", {}) || {};
const save = (patch) => store.write("ntaddon", { ...state(), ...patch });
const read = (f) => fs.readFileSync(f, "utf8");
// Written in place (not swapped in), which is what NinjaTrader watches for.
const put = (f, code) => fs.writeFileSync(f, code);

// What the Updates page shows.
export const status = () => {
  const s = state();
  return { last: s.last || null, waiting: s.phase ? s.version : null, failed: (!s.phase && s.gaveUp) || null };
};
// Try again, on the Updates page: looked at now instead of half a day later.
let lookNow = async () => {};
export async function tryAgain({ quiet }) {
  if (!quiet) throw Object.assign(new Error("Futures are open, and NinjaTrader's bridge stops for a moment when its add-on changes. Try again once they're closed."), { status: 409 });
  if (!state().phase) save({ gaveUp: null });
  await lookNow();
  return { ok: true, addon: status() };
}

// One look: returns what it did ("none", "wait", "copied", "nudged", "done", "putBack"), for tests.
export async function syncAddon({
  source = ADDON,
  folders = ninjaTraderFolders(),
  bridge = async () => null, // this computer's add-on: its /health answer, or null when it isn't answering
  quiet = () => false, // futures closed now
  now = () => Date.now(),
  notify = async () => {},
} = {}) {
  let code;
  try {
    code = read(source);
  } catch {
    return "none";
  }
  const want = versionOf(code);
  const targets = folders.map((nt) => path.join(nt, "bin", "Custom", "AddOns", NAME)).filter((f) => fs.existsSync(f));
  if (!want || !targets.length) return "none"; // not installed here: setup does the first install
  const say = async (text, tell = true) => {
    save({ last: { at: new Date(now()).toISOString(), text } });
    if (tell) await notify(text).catch(() => {});
  };
  const s = state();
  const h = await bridge().catch(() => null);
  if (h?.demo) return "none"; // the practice bridge, not NinjaTrader
  if (h && h.version === want) {
    if (!s.phase && !s.gaveUp) return "none";
    save({ phase: null, gaveUp: null });
    await say(s.phase ? `NinjaTrader's Quant Terminal add-on updated itself to ${want} and it's running.` : `NinjaTrader runs the new Quant Terminal add-on (${want}).`);
    return "done";
  }
  if (!quiet() || (s.gaveUp === want && !s.phase && now() - s.at < AGAIN_MS)) return "wait";

  const stale = targets.filter((f) => read(f) !== code);
  if (stale.length) {
    // The one replaced, to put back if NinjaTrader can't load the new one. A newer update can come
    // while one is still being tried (s.phase): that one has never been seen running, so the one
    // kept from before it stays the one to go back to.
    fs.mkdirSync(store.DATA_DIR, { recursive: true });
    const old = read(stale[0]);
    if (!s.phase || h?.version === versionOf(old) || !fs.existsSync(backupFile())) fs.writeFileSync(backupFile(), old);
    for (const f of stale) put(f, code);
    save({ version: want, phase: "copied", at: now() });
    return "copied";
  }
  // The new file is in place but NinjaTrader still runs the one before.
  if (!h) return "wait"; // NinjaTrader is closed: looked at again once it's running
  if (s.version !== want || !s.phase) {
    // copied by setup, or NinjaTrader started without compiling it: save it again to nudge it
    for (const f of targets) put(f, code);
    save({ version: want, phase: "nudged", at: now() });
    return "nudged";
  }
  if (now() - s.at < WAIT_MS) return "wait";
  if (s.phase === "copied") {
    for (const f of targets) put(f, code);
    save({ phase: "nudged", at: now() });
    return "nudged";
  }
  // Nudged and still not running: put the one before back.
  let back = null;
  try {
    back = read(backupFile());
  } catch {
    /* none kept */
  }
  if (back && versionOf(back) !== want) for (const f of targets) put(f, back);
  save({ phase: null, gaveUp: want, at: now() });
  await say(
    `NinjaTrader didn't load the new Quant Terminal add-on (${want})${back ? `, so the one before (${versionOf(back) || "older"}) was put back and the bridge works as it did` : ""}. It only loads a changed add-on while its NinjaScript Editor window is open. In NinjaTrader: New > NinjaScript Editor, and leave that window open. Then press Try again in Quant Terminal under Settings > Updates, or leave it: it's tried again by itself while futures are closed. If the editor shows red errors, send them to Claude.`,
    s.gaveUp !== want, // (one message per version, not one a day)
  );
  return "putBack";
}

// Every minute (one look at a time), from a minute after start.
export function keepUpToDate(opts) {
  let busy = false;
  const look = async () => {
    if (busy) return;
    busy = true;
    try {
      await syncAddon(opts);
    } catch (e) {
      console.error(`NinjaTrader add-on check: ${e.message}`);
    } finally {
      busy = false;
    }
  };
  lookNow = look;
  const first = setTimeout(look, 60000);
  first.unref?.();
  const timer = setInterval(look, 60000);
  timer.unref?.();
  return () => (clearTimeout(first), clearInterval(timer));
}
