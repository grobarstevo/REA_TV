// Keeps NinjaTrader's Quant Terminal add-on up to date by itself, so after an update nobody has to
// run `node scripts/ninjatrader.js setup` and press F5. Only while futures are closed (the same quiet
// window as updates), and only an add-on you've installed once already (setup does the first install).
//
// From 1.4.0 on, the add-on loads newer versions of itself (QtHost in QuantTerminalBridge.cs): the new
// one goes in Documents\NinjaTrader 8\QuantTerminal, and a few seconds later it runs, with no editor and
// no button, now or when NinjaTrader starts next. One that doesn't compile or answer never takes over;
// the last good one is then put back there, and you get one message. Once it runs, NinjaTrader's own
// copy (bin\Custom\AddOns) follows, for the next time NinjaTrader compiles.
//
// To get 1.4.0 itself into a NinjaTrader that runs an older one, that copy is changed first, and
// NinjaTrader compiles a changed NinjaScript file by itself only while its NinjaScript Editor window is
// open (that's what its support says; with the window closed, 1.3.2 wasn't loaded on 31 December). If the
// new version isn't answering three minutes later, the file is saved once more to nudge it. If it still
// isn't, the one before is put back, so NinjaTrader keeps compiling (a file it can't compile would stop
// your own NinjaScript compiling too) and the bridge keeps working, and you get one message saying to
// open that window.
//
// Either way it's tried again half a day later, or with the button on the Updates page.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as store from "./store.js";

export const ADDON = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "ninjatrader", "QuantTerminalBridge.cs");
const NAME = "QuantTerminalBridge.cs";
const WAIT_MS = Number(process.env.QT_NTADDON_WAIT_MS) || 3 * 60000;
const AGAIN_MS = 12 * 3600000; // a version NinjaTrader didn't load is tried again after this
const LOOK_MS = Number(process.env.QT_NTADDON_LOOK_MS) || 60000;
const backupFile = () => path.join(store.DATA_DIR, "ntaddon-previous.cs");

export const versionOf = (code) => /\bVersion\s*=\s*"([^"]+)"/.exec(String(code || ""))?.[1] || null;

// NinjaTrader 8 keeps its custom code in Documents\NinjaTrader 8, which OneDrive sometimes moves.
// (Quant Terminal's own tests, which also run on your PC before an update goes in, never see yours.)
const myHome = () => process.env.QT_NT_HOME || (process.env.NODE_TEST_CONTEXT ? "" : os.homedir());
export function ninjaTraderFolders(home = myHome()) {
  if (!home) return [];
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

const ownCopy = (nt) => path.join(nt, "bin", "Custom", "AddOns", NAME); // the one NinjaTrader compiles
export const liveCopy = (nt) => path.join(nt, "QuantTerminal", NAME); // the one the add-on loads by itself
const loadsItself = (code) => /\bclass QtHost\b/.test(code);
const versionIn = (f) => {
  try {
    return versionOf(read(f));
  } catch {
    return null;
  }
};
const putLive = (f, code) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  put(f, code);
};

// For setup: both copies. Returns where NinjaTrader's own is, and whether it was the same already.
export function install(nt, code) {
  const f = ownCopy(nt);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const same = fs.existsSync(f) && read(f) === code;
  if (!same) put(f, code);
  if (loadsItself(code)) putLive(liveCopy(nt), code);
  return { dir: path.dirname(f), same };
}

// ---------- what the Updates page shows ----------
let how = { bridge: async () => null, folders: null, quiet: () => false, now: () => Date.now() };
let heard = { at: -1e9, h: null };
// What runs on this computer, in a line: { state, text, button } (null where the add-on isn't
// installed). State: same, working (going in now), failed (didn't load), behind, closed (NinjaTrader is).
export async function report() {
  const folders = how.folders || ninjaTraderFolders();
  const files = folders.map(ownCopy).filter((f) => fs.existsSync(f));
  const want = versionIn(how.source || ADDON);
  if (!files.length || !want) return null;
  if (Date.now() - heard.at > 3000) {
    let timer;
    const late = new Promise((ok) => (timer = setTimeout(ok, 2000, undefined)));
    const h = await Promise.race([how.bridge().catch(() => null), late]);
    clearTimeout(timer);
    if (h !== undefined) heard = { at: Date.now(), h };
  }
  return describe({ h: heard.h, want, has: versionIn(files[0]), quiet: how.quiet(), now: how.now(), s: state() });
}
const EDITOR = "In NinjaTrader: New > NinjaScript Editor, and leave that window open.";
// Whether the add-on that runs takes new versions itself: not one that tried it there and couldn't.
const byLoader = (h) => Boolean(h?.host && h.host.canLoad !== false);
export function describe({ h, want, has, quiet, now, s }) {
  if (h?.demo) return null; // the practice bridge
  const runs = h?.version || (h ? "an older version" : null);
  const say = (kind, text, button = "") => ({ state: kind, runs: h?.version || null, want, loads: byLoader(h), text, button });
  const byItself = byLoader(h);
  if (runs === want && h.host?.canLoad === false) return say("failed", `NinjaTrader add-on ${want}, the newest. But it can't load newer ones by itself there. It said: ${h.host.why} Send that to Claude.`);
  if (runs === want) return say("same", `NinjaTrader add-on ${want}, the newest.${h.host?.canLoad ? " New ones load by themselves (tried out there)." : ""}`);
  const on = h ? `${runs} runs` : "NinjaTrader isn't answering there";
  if (s.phase && s.version === want) {
    const secs = Math.max(0, Math.round((now - s.at) / 1000));
    const soFar = `${secs < 120 ? `${secs} seconds` : `${Math.floor(secs / 60)} minutes`} so far`;
    if (!h) return say("closed", `NinjaTrader add-on: ${want} is ready. It loads once NinjaTrader is open there${s.phase === "placed" ? "" : " with its NinjaScript Editor window"}.`);
    return say("working", byItself ? `NinjaTrader add-on: loading ${want}, ${runs} runs meanwhile (${soFar}, usually under a minute).` : `NinjaTrader add-on: ${want} is copied in, ${runs} runs meanwhile (${soFar}, up to 6 minutes). ${EDITOR}`);
  }
  if (s.gaveUp === want)
    return say("failed", `NinjaTrader add-on: ${on}, and ${want} didn't load.${s.error ? ` It said: ${s.error}. Send that to Claude.` : byItself ? "" : ` ${EDITOR} Then press Try again. Only needed this once: after that, new versions load by themselves.`}`, quiet ? "Try again" : "");
  const then = quiet ? "goes in within a minute" : "goes in once futures are closed";
  if (!h) return say("closed", `NinjaTrader add-on ${has || "?"}. ${want} goes in once NinjaTrader is open there and futures are closed.`);
  if (byItself) return say("behind", `NinjaTrader add-on ${runs}. ${want} ${then}, by itself.`, quiet ? "Load it now" : "");
  return say("behind", `NinjaTrader add-on ${runs}. ${want} ${then}, and needs NinjaTrader's editor window open, this once. ${EDITOR}`, quiet ? "Load it now" : "");
}
export const status = () => {
  const s = state();
  return { last: s.last || null, waiting: s.phase ? s.version : null, failed: (!s.phase && s.gaveUp) || null };
};
const EDITOR_WAY = ["copied", "nudged"]; // the steps of getting one in with NinjaTrader's editor
// The button there: looked at now instead of half a day later.
let lookNow = async () => {};
export async function tryAgain({ quiet }) {
  if (!quiet) throw Object.assign(new Error("Futures are open, and NinjaTrader's bridge stops for a moment when its add-on changes. Try again once they're closed."), { status: 409 });
  if (!state().phase) save({ gaveUp: null, error: null });
  await lookNow();
  return { ok: true, addon: { ...status(), ...(await report()) } };
}

// One look: returns what it did ("none", "wait", "placed", "copied", "nudged", "done", "putBack"), for tests.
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
  const installed = folders.filter((nt) => fs.existsSync(ownCopy(nt)));
  const targets = installed.map(ownCopy);
  const lives = installed.map(liveCopy);
  if (!want || !targets.length) return "none"; // not installed here: setup does the first install
  const say = async (text, tell = true) => {
    save({ last: { at: new Date(now()).toISOString(), text } });
    if (tell) await notify(text).catch(() => {});
  };
  const s = state();
  const h = await bridge().catch(() => null);
  heard = { at: Date.now(), h };
  if (h?.demo) return "none"; // the practice bridge, not NinjaTrader
  if (h && h.version === want) {
    // it runs: NinjaTrader's own copy and the one it loads follow (the same version: nothing restarts
    // but, with the editor open, NinjaTrader compiling it)
    if (h.host && quiet()) {
      for (const f of lives) if (versionIn(f) !== want) putLive(f, code);
      for (const f of targets) if (versionIn(f) !== want) put(f, code);
    }
    if (h.host?.canLoad === false && s.cant !== want) {
      save({ cant: want });
      await say(`NinjaTrader's Quant Terminal add-on (${want}) works, but can't load newer versions by itself on this computer. It said: ${h.host.why} Send this to Claude. Until that's fixed, a new one goes in while NinjaTrader's NinjaScript Editor window is open.`);
    }
    if (!s.phase && !s.gaveUp) return "none";
    save({ phase: null, gaveUp: null, error: null });
    const nowOn = byLoader(h) && s.phase !== "placed" ? " From now on, new versions load by themselves, without NinjaTrader's editor." : "";
    await say(`${s.phase ? `NinjaTrader's Quant Terminal add-on updated itself to ${want} and it's running.` : `NinjaTrader runs the new Quant Terminal add-on (${want}).`}${nowOn}`);
    return "done";
  }

  // The add-on that runs loads new versions itself (or, with NinjaTrader closed, its copy can).
  if (h ? byLoader(h) : !EDITOR_WAY.includes(s.phase) && targets.some((f) => loadsItself(read(f)))) {
    const load = h?.host?.load;
    const giveUp = async (error) => {
      let back = null;
      try {
        back = read(backupFile());
      } catch {
        /* none kept */
      }
      for (const f of lives)
        if (back && loadsItself(back) && versionOf(back) !== want) putLive(f, back);
        else fs.rmSync(f, { force: true }); // (then it stays with the one it runs, and NinjaTrader's own)
      save({ phase: null, gaveUp: want, error: error || null, at: now() });
      await say(
        `NinjaTrader's Quant Terminal add-on couldn't load its new version (${want}), so ${h?.version || "the one before"} goes on and the bridge works as it did. ${error ? `It said: ${error}` : "It didn't say why."} Send this to Claude. It's tried again by itself while futures are closed.`,
        s.gaveUp !== want,
      );
      return "putBack";
    };
    if (s.phase === "placed" && s.version === want && load?.version === want && load.ok === false) return giveUp(load.error);
    if (!quiet() || (s.gaveUp === want && !s.phase && now() - s.at < AGAIN_MS)) return "wait";
    if (s.phase !== "placed" || s.version !== want || lives.some((f) => versionIn(f) !== want)) {
      // kept to put back: the one that runs, wherever it is
      const ran = [...lives, ...targets].find((f) => (h ? versionIn(f) === h.version : fs.existsSync(f)));
      if (ran && versionIn(ran) !== want) {
        fs.mkdirSync(store.DATA_DIR, { recursive: true });
        fs.writeFileSync(backupFile(), read(ran));
      }
      for (const f of lives) putLive(f, code);
      save({ version: want, phase: "placed", at: now(), error: null });
      return "placed";
    }
    if (!h || now() - s.at < WAIT_MS) return "wait"; // (NinjaTrader closed: it loads when that starts)
    return giveUp("");
  }

  // An add-on from before 1.4.0: NinjaTrader itself has to compile the new one.
  if (!quiet() || (s.gaveUp === want && !s.phase && now() - s.at < AGAIN_MS)) return "wait";
  const putAll = (text) => {
    for (const f of targets) put(f, text);
    for (const f of lives) if (fs.existsSync(f)) put(f, text); // (left from before: never an older one than NinjaTrader's)
  };
  const stale = targets.filter((f) => read(f) !== code);
  if (stale.length) {
    // The one replaced, to put back if NinjaTrader can't load the new one. A newer update can come
    // while one is still being tried (s.phase): that one has never been seen running, so the one
    // kept from before it stays the one to go back to.
    fs.mkdirSync(store.DATA_DIR, { recursive: true });
    const old = read(stale[0]);
    if (!s.phase || h?.version === versionOf(old) || !fs.existsSync(backupFile())) fs.writeFileSync(backupFile(), old);
    putAll(code);
    save({ version: want, phase: "copied", at: now() });
    return "copied";
  }
  // The new file is in place but NinjaTrader still runs the one before.
  if (!h) return "wait"; // NinjaTrader is closed: looked at again once it's running
  if (s.version !== want || !EDITOR_WAY.includes(s.phase)) {
    // copied by setup, or NinjaTrader started without compiling it: save it again to nudge it
    putAll(code);
    save({ version: want, phase: "nudged", at: now() });
    return "nudged";
  }
  if (now() - s.at < WAIT_MS) return "wait";
  if (s.phase === "copied") {
    putAll(code);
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
  if (back && versionOf(back) !== want) putAll(back);
  save({ phase: null, gaveUp: want, error: null, at: now() });
  await say(
    `NinjaTrader didn't load the new Quant Terminal add-on (${want})${back ? `, so the one before (${versionOf(back) || "older"}) was put back and the bridge works as it did` : ""}. It only loads a changed add-on while its NinjaScript Editor window is open. In NinjaTrader: New > NinjaScript Editor, and leave that window open. Then press Try again in Quant Terminal under Settings > Updates, or leave it: it's tried again by itself while futures are closed.${loadsItself(code) ? " Only needed this once: after that, new versions load without the editor." : ""} If the editor shows red errors, send them to Claude.`,
    s.gaveUp !== want, // (one message per version, not one a day)
  );
  return "putBack";
}

// Every minute (one look at a time), from a minute after start; every 10 seconds while one is going in.
export function keepUpToDate(opts) {
  how = { ...how, ...opts };
  let busy = false;
  let looked = Date.now();
  const look = async () => {
    if (busy) return;
    busy = true;
    looked = Date.now();
    try {
      await syncAddon(opts);
    } catch (e) {
      console.error(`NinjaTrader add-on check: ${e.message}`);
    } finally {
      busy = false;
    }
  };
  lookNow = look;
  const timer = setInterval(() => {
    if (Date.now() - looked >= LOOK_MS || state().phase) look();
  }, Math.min(10000, LOOK_MS));
  timer.unref?.();
  return () => clearInterval(timer);
}
