// Updates by themselves (Settings > Updates > Install updates by themselves; on unless you turn it off).
//
// - When: only while futures are closed, so a restart never lands while you're trading: the CME
//   daily break (Monday to Thursday, 5:00 to 5:45 PM New York time), the weekend (Friday 5:00 PM to
//   Sunday 5:45 PM) and CME's holidays. "Update now" on the Updates page still works any time.
// - What: the newest version on GitHub, the same way as Update now (lib/update.js): its own tests
//   on a separate copy first, then the start-up check, then a restart that goes back by itself if
//   the new version won't answer. A version that failed is left alone until a newer one is on GitHub.
// - Telling you: a message to your Discord (Settings > Alerts to my phone) after each one, sent by
//   the new version once it's running, or saying it went back and why.
// - The cloud copy follows: a little after the PC starts (so right after any update or Go back,
//   whichever device it was pressed on), and in those same hours, the PC copies its version to the
//   cloud copy (scripts/cloud.js deploy) whenever the two differ, so your public link runs the same
//   version as the PC, and a cloud copy that was off catches up too. Turning this off stops the
//   updates and the catching up in those hours; a version you install yourself is still brought along.
//
// - So does your laptop, straight from the PC (lib/machines.js), in the same hours and after each
//   update. Untick either on the Updates page and the PC leaves it alone. The laptop only updates
//   itself while the PC is off (and not when it's unticked, or the PC's switch is off).
//
// Only on a git copy that isn't the cloud copy (that one has no git; the PC brings it its updates).
import { spawn } from "node:child_process";
import path from "node:path";
import * as store from "./store.js";
import * as update from "./update.js";
import { isMarketOpen, nextOpen } from "../public/lib/sessions.js";

const EVERY_MS = Number(process.env.QT_AUTOUPDATE_MS) || 10 * 60000;
const CLOUD_RETRY_MS = 6 * 3600000; // a cloud copy that didn't take a version is tried again after this
const NY = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23" });

// New York weekday and time for a moment: { day: 0 (Sun) to 6, mins: minutes since midnight }
export function nyTime(d = new Date()) {
  const parts = Object.fromEntries(NY.formatToParts(d).map((p) => [p.type, p.value]));
  return { day: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday), mins: Number(parts.hour) * 60 + Number(parts.minute) };
}

// One of each kind of CME hours (crypto hardly ever closes, so it doesn't count).
const MARKETS = ["CME:NQ1!", "CME:GC1!", "CME:6E1!", "CME:ZN1!"];
const SPARE_MS = 15 * 60000;

// Futures closed, all of them, with a quarter of an hour to spare before they open again at 6 PM: the
// daily break, the weekend, and a holiday or the hours after an early close. By CME's calendar, and
// not while the trades say a market is open after all.
export function quietNow(d = new Date()) {
  const t = d.getTime();
  return MARKETS.every((m) => !isMarketOpen(m, t) && !isMarketOpen(m, t, { calendar: true }) && nextOpen(m, t) - t > SPARE_MS);
}

// The next time quietNow() turns true (to the minute), for "installs at …" on the Updates page.
export function nextQuiet(d = new Date()) {
  if (quietNow(d)) return d;
  const t = new Date(Math.ceil(d.getTime() / 60000) * 60000);
  for (let i = 0; i < 8 * 24 * 60; i++, t.setTime(t.getTime() + 60000)) if (quietNow(t)) return new Date(t);
  return null;
}

export const settings = () => ({ on: true, ...(store.read("autoupdate", {}) || {}) });
export function setOn(on) {
  store.write("autoupdate", { ...settings(), on: !!on });
  return status();
}

// What the Updates page shows about it.
export function status(d = new Date()) {
  const s = settings();
  return { on: s.on, quietNow: quietNow(d), next: nextQuiet(d)?.toISOString() || null, last: s.last || null, cloud: s.cloud || null };
}
const remember = (patch) => store.write("autoupdate", { ...settings(), ...patch });

// The machine name of the cloud copy, from its address (https://qt-cloud.tail1234.ts.net → qt-cloud).
export const cloudName = (url) => /^https:\/\/([a-z0-9-]+)\./.exec(String(url || ""))?.[1] || null;

// Copy this PC's version to the cloud copy. Resolves { ok, text }.
export function deployCloud(name, root = update.ROOT) {
  return new Promise((resolve) => {
    let out = "";
    const child = spawn(process.execPath, [path.join(root, "scripts", "cloud.js"), "deploy", name, "--auto"], { cwd: root, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const kill = setTimeout(() => child.kill(), 6 * 60000);
    child.stdout.on("data", (b) => (out += b));
    child.stderr.on("data", (b) => (out += b));
    child.on("error", (e) => (out += e.message));
    child.on("close", (code) => {
      clearTimeout(kill);
      // (not Node's own warnings, which can come in between)
      const lines = out.trim().split("\n").filter((l) => l && !/^\(node:\d+\)|^\(Use `node --/.test(l));
      const said = lines.filter((l) => !/^\d+\. /.test(l)); // what went wrong, not the steps before it
      resolve({ ok: code === 0, text: code === 0 ? "" : (said.length ? said : lines).slice(-2).join(" ") || "It didn't finish in 6 minutes (Tailscale may want you to confirm it's you)." });
    });
  });
}

// The updater. Everything it uses can be swapped in tests.
export function autoUpdater({
  root = update.ROOT,
  now = () => new Date(),
  check = () => update.check(root),
  apply = () => update.apply(root),
  current = () => update.current(root),
  restart = () => {},
  runningBuild = async () => null, // the version this process runs (looked up when it started)
  restartOnly = () => {}, // a restart with no version to go back to
  startupCheck = () => update.startupCheck(root),
  notify = async () => {},
  peerRole = () => null,
  peerUrl = () => null,
  cloudBuild = async () => undefined, // the cloud copy's version (sha), null when it has none, undefined when it's off
  deploy = deployCloud,
  cloudWanted = () => true, // the cloud copy's tick on the Updates page
  laptopFollow = async () => null, // lib/machines.js followLaptop
  leaveToPc = async () => false, // on the laptop: the PC is on and brings it its versions
} = {}) {
  const say = (text, kind = "info") => {
    remember({ last: { at: now().toISOString(), text, kind } });
    return notify(text).catch(() => {});
  };

  // Once running after an automatic update: say how it went. A version that wouldn't start was put
  // back by scripts/restart.js, so this is the version before.
  async function afterRestart() {
    const pending = settings().pending;
    if (!pending) return null;
    remember({ pending: null });
    const me = await current();
    if (pending.files) {
      const text = `Quant Terminal restarted itself to run the version already on this PC (${me ? update.nameOf(me) : await update.named(pending.sha)}); it had been running an older one.`;
      await say(text, "good");
      return text;
    }
    const text =
      me?.sha === pending.sha
        ? `Quant Terminal updated itself to ${update.nameOf(me)}${pending.tests ? ` (all ${pending.tests} tests passed)` : ""} and it's running.${pending.commits?.length ? ` New: ${pending.commits.slice(0, 5).join("; ")}${pending.commits.length > 5 ? "; …" : ""}` : ""}`
        : `Quant Terminal tried to update itself to ${await update.named(pending.sha)}, but that didn't start, so it went back to ${update.nameOf(me)}, which is running. Nothing was lost; it waits for a fixed version.`;
    await say(text, me?.sha === pending.sha ? "good" : "bad");
    return text;
  }

  // force: asked for on the Updates page, so a recent failed try doesn't hold it back
  // (one at a time: a second copy over the first would break both)
  let cloudNow = null;
  let copying = false;
  const cloudFollow = (force = false) => (cloudNow ??= bringCloud(force).finally(() => (cloudNow = null)));
  async function bringCloud(force) {
    if (peerRole() !== "primary" || !cloudWanted()) return null;
    const me = await current();
    const name = cloudName(peerUrl());
    if (!me || !name) return null;
    const ran = await runningBuild(); // only a version that's proven to start here goes any further
    if (ran?.sha && ran.sha !== me.sha) return null;
    const theirs = await cloudBuild();
    if (theirs === undefined || theirs === me.sha) return null; // off, or already the same
    const tried = settings().cloud;
    if (!force && tried?.sha === me.sha && !tried.ok && now() - new Date(tried.at) < CLOUD_RETRY_MS) return null;
    copying = true;
    const r = await deploy(name, root).finally(() => (copying = false));
    remember({ cloud: { sha: me.sha, ok: r.ok, at: now().toISOString(), text: r.text } });
    if (!r.ok) await notify(`Your cloud copy didn't take ${update.nameOf(me)}: ${r.text} At the PC, run: node scripts/cloud.js deploy`).catch(() => {});
    return r;
  }

  let running = false;
  async function tick() {
    if (running) return null;
    running = true;
    try {
      if (peerRole() === "standby" || !quietNow(now()) || !settings().on) return null;
      if (!(await leaveToPc())) {
        const st = await check();
        const skip = settings().skip;
        if (st.ok && st.canUpdate && st.latest?.sha && st.latest.sha !== skip) {
          let r;
          try {
            r = await apply();
          } catch (e) {
            if (e.status === 409) return null; // Update now is running this minute
            remember({ skip: st.latest.sha });
            await say(`Quant Terminal didn't update itself to ${update.nameOf(st.latest)}: ${e.message} It tries again when a newer version is on GitHub.`, "bad");
            return "failed";
          }
          remember({ pending: { sha: r.sha, tests: r.tests, commits: r.commits, at: now().toISOString() }, skip: null });
          restart();
          return "updated";
        }
      }
      // The files here changed under the running copy (a git pull or a branch switch by hand, or
      // Claude Code's pull at the start of a session): it still runs the code from before, and the
      // check above calls that up to date. Restart it onto the files here, once per version.
      const [ran, disk] = [await runningBuild(), await current()];
      if (ran?.sha && disk?.sha && ran.sha !== disk.sha && settings().filesTried !== disk.sha) {
        remember({ filesTried: disk.sha });
        try {
          await startupCheck();
        } catch (e) {
          await say(`Quant Terminal's files on this PC changed to ${update.nameOf(disk)}, but it kept running the version before: ${e.message}`, "bad");
          return "failed";
        }
        remember({ pending: { sha: disk.sha, files: true, at: now().toISOString() } });
        restartOnly();
        return "restarted";
      }
      await cloudFollow();
      await laptopFollow();
      return null;
    } finally {
      running = false;
    }
  }

  let timer = null;
  let soon = null;
  return {
    tick,
    afterRestart,
    cloudFollow,
    cloudGoing: () => copying,
    start() {
      afterRestart().catch(() => {});
      // the cloud copy and the laptop to this version, once this one is settled in
      soon = setTimeout(() => {
        cloudFollow().catch(() => {});
        laptopFollow().catch(() => {});
      }, Number(process.env.QT_CLOUD_SOON_MS) || 20000);
      soon.unref?.();
      const loop = () => {
        timer = setTimeout(() => tick().catch(() => {}).finally(loop), EVERY_MS);
        timer.unref?.();
      };
      timer = setTimeout(() => tick().catch(() => {}).finally(loop), 60000); // a minute after start
      timer.unref?.();
    },
    stop() {
      clearTimeout(timer);
      clearTimeout(soon);
    },
  };
}
