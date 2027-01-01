#!/usr/bin/env node
// Is this PC set up for Quant Terminal to run smoothly? With "fix", it also puts right what it safely
// can, and says what it did.
//
//   node scripts/pc.js        check only
//   node scripts/pc.js fix    check, then fix
//
// It looks at: Git and the GitHub branch this folder follows; whether the Quant Terminal answering
// is this folder's, on the version in the folder (not an old one still running); scheduled tasks
// left over from before (an old "git pull" task, the old watchdog) that get in the way now;
// starting by itself when you sign in to Windows; whether the PC goes to sleep; automatic updates;
// NinjaTrader's add-on.
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { localHeaders, answering as allAnswering } from "./local-key.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIX = process.argv[2] === "fix";
const WIN = process.platform === "win32";
const FIRST = Number(process.env.PORT) || 3777;
const same = (a, b) => !!a && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const lines = [];
let problems = 0;
const ok = (t) => lines.push(`OK    ${t}`);
const bad = (t) => (problems++, lines.push(`FIX   ${t}`));
const did = (t) => lines.push(`DONE  ${t}`);
const note = (t) => lines.push(`      ${t}`);
const wait = (t) => lines.push(`WAIT  ${t}`); // fine: it sorts itself out, nothing to do

const run = (cmd, args, timeout = 60000) =>
  new Promise((resolve, reject) =>
    execFile(cmd, args, { cwd: ROOT, timeout, windowsHide: true, maxBuffer: 8e6 }, (e, out, err) => (e ? reject(Object.assign(e, { out: `${err}${out}` })) : resolve(String(out).trim()))),
  );
// sent encoded, so no quote in it is lost on the way to PowerShell
const ps = (command) => run("powershell", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(command, "utf16le").toString("base64")], 120000);
const psq = (s) => `'${String(s).replace(/'/g, "''")}'`;

// ---------- scheduled tasks left over from before ----------
const OURS = /REA_TV|quant-terminal|(?<![\w-])watchdog\.ps1/i;
// A task is judged by what it runs, and by the script file it runs, if any.
export function classifyTask(task, readText = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null)) {
  const text = `${task.run || ""} ${task.dir || ""}`;
  const full = [...text.matchAll(/([A-Za-z]:\\[^"';|&<>\r\n]*?\.(?:ps1|bat|cmd|vbs|js))(?=["'\s;]|$)/gi)].map((m) => m[1]);
  // a script named without its folder runs from the task's "Start in" folder
  const bare = task.dir ? [...String(task.run || "").matchAll(/(?:^|[\s"'])((?:\.\\)?[\w.-]+\.(?:ps1|bat|cmd|vbs))(?=["'\s;]|$)/gi)].map((m) => path.win32.join(task.dir.trim(), m[1])) : [];
  const files = [...new Set([...full, ...bare])];
  const bodies = files.map((f) => readText(f));
  const all = `${text}\n${bodies.filter(Boolean).join("\n")}`;
  // ours: it names this app's folder, or the old watchdog.ps1 (not any task with "watchdog" in its
  // name, such as NinjaTrader's own GuardianWatchdog)
  if (!OURS.test(all)) return null;
  const gone = files.filter((_, i) => bodies[i] === null);
  if (/\bgit(\.exe)?["']?\s[^\r\n]*\b(pull|fetch|reset|checkout|switch|merge)\b/i.test(all))
    return { remove: true, why: "it pulls from GitHub by itself at any hour, skipping the tests and the futures-closed hours. Quant Terminal's own automatic updates do this now" };
  if (gone.length) return { remove: true, why: `it runs ${gone.map((f) => path.win32.basename(f)).join(", ")}, which isn't there any more` };
  if (/launch\.js|server\.js|start\.bat|npm(\.cmd)?\s+start|Test-NetConnection/i.test(all)) return { remove: false, starts: true, why: "it starts Quant Terminal" };
  return { remove: false, unknown: true, why: "it mentions Quant Terminal but doesn't pull from GitHub or start it; left as it is", files, bodies };
}

// Web links, passwords, tokens and keys blanked out, so these lines are safe to paste to Claude.
export const redact = (t) =>
  String(t)
    .replace(/https?:\/\/([^/\s'"]+)[^\s'"]*/gi, (_, host) => `https://${host}/…`)
    .replace(/\b(\w*(?:pass(?:word)?|pwd|token|secret|key|authorization|webhook\w*))(\s*[:=]\s*)(['"]?)[^\s'";]+/gi, "$1$2$3***")
    .replace(/(\s-{1,2}\w*(?:pass(?:word)?|pwd|token|secret|key|webhook\w*))\s+(['"]?)[^\s'";]+/gi, "$1 $2***")
    .replace(/[A-Za-z0-9+/_-]{32,}={0,2}/g, "***")
    .replace(/\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{20,}\b/g, "***");

// What an unknown task does, in a few lines: what it runs, when, and the working lines of its script.
export function taskDetails(task, c) {
  const out = [`It runs: ${redact(task.run || "?")}`];
  if (task.dir) out.push(`Start in: ${task.dir}`);
  if (task.when) out.push(`When: ${task.when}`);
  if (task.state) out.push(`State: ${task.state}`);
  (c.files || []).forEach((f, i) => {
    const body = c.bodies?.[i];
    if (body == null) return out.push(`${path.win32.basename(f)}: not found`);
    const all = body.split(/\r?\n/).map((l) => l.trim());
    const lines = all.filter((l) => l && !/^(#|::|rem\b|'|\/\/|@echo)/i.test(l));
    // the lines that mention Quant Terminal (why it's listed), or else how it starts
    const hits = all.filter((l) => OURS.test(l));
    const show = hits.length ? hits : lines;
    out.push(`${path.win32.basename(f)} (${lines.length} line${lines.length === 1 ? "" : "s"})${hits.length ? `, where it mentions Quant Terminal` : ""}:`);
    for (const l of show.slice(0, 12)) out.push(`  ${redact(l).slice(0, 150)}`);
    if (show.length > 12) out.push(`  … ${show.length - 12} more`);
  });
  return out;
}

async function scheduledTasks() {
  if (!WIN) return;
  let list;
  try {
    const out = await ps(
      "Get-ScheduledTask | Where-Object { $_.TaskPath -notlike '\\Microsoft\\*' } | ForEach-Object { [pscustomobject]@{ name = $_.TaskName; folder = $_.TaskPath; state = [string]$_.State; " +
        "run = (($_.Actions | ForEach-Object { ($_.Execute + ' ' + $_.Arguments).Trim() }) -join ' ; '); dir = (($_.Actions | ForEach-Object { $_.WorkingDirectory }) -join ' '); " +
        "when = (($_.Triggers | ForEach-Object { ($_.CimClass.CimClassName -replace '^MSFT_Task','' -replace 'Trigger$','') + $(if ($_.Repetition.Interval) { ' every ' + $_.Repetition.Interval } else { '' }) }) -join ', ') } } | ConvertTo-Json -Compress",
    );
    list = out ? [].concat(JSON.parse(out)) : [];
  } catch (e) {
    note(`Scheduled tasks couldn't be read (${String(e.out || e.message).split("\n")[0]}).`);
    return { starts: false };
  }
  let starts = false;
  let any = false;
  for (const t of list) {
    const c = classifyTask(t);
    if (!c) continue;
    any = true;
    if (!c.remove) {
      ok(`Scheduled task "${t.name}": ${c.why}.`);
      if (c.unknown) {
        for (const l of taskDetails(t, c)) note(l);
        note("If you don't know what it's for, send these lines to Claude to judge.");
      }
      starts ||= !!c.starts && t.state !== "Disabled";
      continue;
    }
    bad(`Scheduled task "${t.name}" should go: ${c.why}.`);
    note(`It runs: ${redact(t.run)}`);
    if (FIX) {
      try {
        await ps(`Unregister-ScheduledTask -TaskName ${psq(t.name)} -TaskPath ${psq(t.folder)} -Confirm:$false`);
        did(`Removed the scheduled task "${t.name}".`);
      } catch (e) {
        note(`Couldn't remove it (${String(e.out || e.message).split("\n")[0]}). Open Task Scheduler, find "${t.name}" and delete it.`);
      }
    }
  }
  if (!any) ok("No scheduled tasks left over from before.");
  return { starts };
}

// ---------- starting with Windows ----------
const startupFile = () => path.join(process.env.APPDATA || "", "Microsoft", "Windows", "Start Menu", "Programs", "Startup", "Quant Terminal.cmd");
export const startupScript = (root = ROOT, node = process.execPath) =>
  ["@echo off", "rem Starts Quant Terminal when you sign in to Windows (made by: node scripts\\pc.js fix).", `cd /d "${root}"`, `"${node}" scripts\\launch.js --no-open`, ""].join("\r\n");

function startWithWindows(taskStarts) {
  if (!WIN) return;
  const f = startupFile();
  if (fs.existsSync(f)) {
    const text = fs.readFileSync(f, "utf8");
    if (text.toLowerCase().includes(path.resolve(ROOT).toLowerCase())) return ok("Starts by itself when you sign in to Windows (Startup folder).");
    bad("The Startup folder's Quant Terminal entry starts a copy in another folder.");
  } else if (taskStarts) return ok("Starts by itself through the scheduled task above.");
  else bad("Nothing starts Quant Terminal when the PC restarts. (That was the old watchdog's job; it crashes and updates it already handles itself.)");
  if (FIX) {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, startupScript());
    did(`Quant Terminal now starts when you sign in to Windows: ${f}`);
  }
}

// ---------- sleep ----------
// powercfg's answer ends with two numbers in hex, seconds without use before sleeping: plugged in,
// then on battery (0: never). The words around them are in Windows's own language.
export function sleepAfter(text) {
  const all = String(text).match(/0x[0-9a-f]{8}\b/gi) || [];
  return all.length < 2 ? null : Number(all.at(-2));
}
async function sleeping() {
  if (!WIN) return;
  const s = sleepAfter(await run("powercfg", ["/query", "SCHEME_CURRENT", "SUB_SLEEP", "STANDBYIDLE"]).catch(() => ""));
  if (s === 0) ok("Doesn't go to sleep by itself while plugged in.");
  else if (s) {
    lines.push(`NOTE  This PC goes to sleep after ${Math.round(s / 60)} minutes without use. While it sleeps, its private link and its NinjaTrader are off: your devices open the laptop's or the public link, and the cloud copy sends your alerts.`);
    note("To keep it awake while plugged in, run: powercfg /change standby-timeout-ac 0");
  }
  // when it was last off, to match against a time the private link was gone
  const [boot, slept] = (
    await ps(
      "$b = (Get-CimInstance Win32_OperatingSystem).LastBootUpTime; $e = Get-WinEvent -FilterHashtable @{ LogName='System'; ProviderName='Microsoft-Windows-Kernel-Power'; Id=42 } -MaxEvents 1 -ErrorAction SilentlyContinue; " +
        "$b.ToString('ddd d MMM, h:mm tt'); if ($e) { $e.TimeCreated.ToString('ddd d MMM, h:mm tt') }",
    ).catch(() => "")
  ).split(/\r?\n/);
  if (boot) note(`Windows last started ${boot}${slept ? `, and last went to sleep ${slept}` : ""}.`);
}

// ---------- which Quant Terminal answers ----------
// The newest change to the code the server runs. A copy started before it runs older code, even
// when it names this folder's version (an older copy looks its version up only when first asked).
export function codeChangedAt(root = ROOT) {
  let newest = 0;
  const look = (f) => {
    try {
      const s = fs.statSync(f);
      if (s.isDirectory()) for (const d of fs.readdirSync(f)) look(path.join(f, d));
      else if (/\.(js|json)$/.test(f)) newest = Math.max(newest, s.mtimeMs);
    } catch {
      /* gone */
    }
  };
  for (const f of ["server.js", "lib", "package.json"]) look(path.join(root, f));
  return newest;
}

// A copy on an older commit restarts onto the files here by itself at the futures break, while
// automatic updates are on (lib/autoupdate.js). Files edited by hand, same commit: it doesn't.
export const restartsItself = (h, head, autoOn) => !!(autoOn && head && h.commit && h.commit !== head);

// Is the copy answering older than the files here? (h: its /api/health answer)
export function stale(h, head, changedAt) {
  if (head && h.commit && h.commit !== head) return `${h.commit}, while this folder has ${head}`;
  const started = Date.parse(h.started || "");
  if (started && changedAt && started < changedAt - 2000) return `started ${new Date(started).toLocaleString()}, before the files here last changed (${new Date(changedAt).toLocaleString()})`;
  return "";
}

async function answering() {
  const found = { mine: [], others: [] };
  for (const { port: p, health: h } of await allAnswering({ timeout: 10000, first: FIRST })) {
    if (same(h.root, ROOT)) found.mine.push({ ...h, port: p });
    else found.others.push({ port: p, root: h.root || null });
  }
  return found;
}

const answers = (port) =>
  fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1500) }).then(
    () => true,
    () => false,
  );

// Windows: the program listening on that port (it just said it's this folder's), if it's node
// running server.js.
async function stopByPort(port) {
  if (!WIN) return false;
  try {
    const out = await ps(
      `Get-NetTCPConnection -LocalPort ${Number(port)} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Get-CimInstance Win32_Process -Filter ('ProcessId=' + $_.OwningProcess) } | ForEach-Object { [pscustomobject]@{ id = $_.ProcessId; name = $_.Name; cmd = $_.CommandLine } } | ConvertTo-Json -Compress`,
    );
    for (const p of out ? [].concat(JSON.parse(out)) : []) {
      if (!/^node/i.test(p.name || "") || !/server\.js/i.test(p.cmd || "")) continue;
      await ps(`Stop-Process -Id ${Number(p.id)} -Force`);
      return true;
    }
  } catch {
    /* couldn't look */
  }
  return false;
}

async function stopMine(port) {
  await fetch(`http://127.0.0.1:${port}/api/shutdown`, { method: "POST", headers: { "x-qt": "1", ...localHeaders() }, signal: AbortSignal.timeout(8000) }).catch(() => {});
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    if (!(await answers(port))) return true;
  }
  if (await stopByPort(port)) for (let i = 0; i < 20; i++) if ((await sleep(250), !(await answers(port)))) return true;
  return false;
}

function launch() {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [path.join(ROOT, "scripts", "launch.js"), "--no-open"], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let out = "";
    c.stdout.on("data", (d) => (out += d));
    c.stderr.on("data", (d) => (out += d));
    c.on("exit", (code) => resolve({ ok: code === 0, out: out.trim() }));
  });
}

async function running(head) {
  let found = await answering();
  const changedAt = codeChangedAt();
  const mine = found.mine.map((h) => ({ ...h, old: stale(h, head, changedAt) }));
  const old = mine.filter((h) => h.old);
  const autoOn = (await import("../lib/autoupdate.js")).settings().on;
  for (const h of old) {
    const text = `Quant Terminal on port ${h.port} is still running older code (${h.old}).`;
    if (!restartsItself(h, head, autoOn)) {
      bad(`${text} It needs a restart.`);
      continue;
    }
    wait(text);
    if (!FIX) note("Nothing to do: it restarts onto the new version by itself at the next futures break (5 PM New York, or the weekend). To do it now instead: node scripts/pc.js fix (the charts blank for a few seconds).");
  }
  if (mine.length > 1) bad(`This folder's Quant Terminal is running ${mine.length} times (ports ${mine.map((h) => h.port).join(", ")}). One is enough.`);
  else if (mine.length && !old.length) ok(`Quant Terminal is running from this folder on port ${mine[0].port}, on this folder's version (${mine[0].commit || head || "?"}).`);
  if (!mine.length) bad("Quant Terminal isn't running from this folder.");
  for (const o of found.others)
    bad(`Another Quant Terminal${o.root ? ` (${o.root})` : ", from a different folder,"} answers on port ${o.port}.${o.port === FIRST ? " The phone and your bookmarks reach that one, not this folder's." : ""} Stop it unless you meant to run two.`);
  if (!FIX || (mine.length === 1 && !old.length)) return;
  // Stop every copy from this folder and start one fresh, so it gets the usual port (the one the
  // phone and your bookmarks use).
  for (const h of mine) {
    if (!(await stopMine(h.port))) return note(`The copy on port ${h.port} wouldn't stop. Close its window (or restart the PC), then run this again.`);
    did(`Stopped the copy on port ${h.port}${h.old ? " (older code)" : ""}.`);
  }
  const r = await launch();
  found = await answering();
  if (r.ok && found.mine.length) did(`Started this folder's Quant Terminal on port ${found.mine[0].port} (version ${found.mine[0].commit || "?"}).`);
  else note(`It didn't start: ${r.out.split("\n").slice(-5).join(" ")}`);
}

// ---------- Git, branch, updates ----------
async function gitAndUpdates() {
  const update = await import("../lib/update.js");
  const git = await update.findGit();
  if (!git) {
    bad("Git isn't found on this PC, so Quant Terminal can't update itself. Ask Claude Code: \"install Git for Windows\".");
    return null;
  }
  ok(`Git found (${git === "git" ? "on the PATH" : git}).`);
  const st = await update.check(ROOT);
  const head = st.current?.short || null;
  if (!st.ok) bad(`Updates: ${st.reason}`);
  else if (st.reason) bad(`Updates: ${st.reason}`);
  else ok(`Follows ${st.from}${st.behind ? `; ${st.behind} newer version${st.behind > 1 ? "s" : ""} waiting (installs by itself at the futures break, or Settings > Updates > Update now)` : ", up to date"}.`);
  if (st.changed?.length) note(`Files changed on this PC (updates never overwrite them): ${st.changed.slice(0, 8).join(", ")}`);
  const auto = await import("../lib/autoupdate.js");
  if (auto.settings().on) ok("Automatic updates are on (only while futures are closed).");
  else {
    bad("Automatic updates are off.");
    if (FIX) {
      auto.setOn(true);
      did("Turned automatic updates on.");
    }
  }
  return head;
}

// ---------- NinjaTrader's add-on ----------
// A newer add-on than NinjaTrader runs is only a problem when it couldn't put it in by itself.
// loads: the one that runs takes new versions itself (from 1.4.0 on), without NinjaTrader's editor.
export function addonVerdict({ want, has, live, open, gaveUp, loads = false, error = "" }) {
  if (live === want) return { kind: "ok", text: `NinjaTrader runs the current add-on (${want}).` };
  const where = !open ? "NinjaTrader isn't open (or its add-on is off)" : `NinjaTrader runs ${live || "an add-on"}`;
  const text = `NinjaTrader's add-on: this version is ${want}; the file in NinjaTrader is ${has || "?"}; ${where}.`;
  const now = `node scripts/ninjatrader.js setup${loads ? "" : ", then F5 in NinjaTrader's NinjaScript Editor"}`;
  if (gaveUp === want && (loads || error))
    return { kind: "fix", text, more: `It couldn't load the new one, so the one before goes on and the bridge works as it did.${error ? ` It said: ${error}` : ""} Send that to Claude. It's tried again by itself while futures are closed; to try now: ${now}.` };
  if (gaveUp === want)
    return { kind: "fix", text, more: `NinjaTrader didn't load it when it tried by itself: it only does while its NinjaScript Editor window is open. In NinjaTrader: New > NinjaScript Editor, leave it open, then press Try again in Quant Terminal under Settings > Updates (it also tries again by itself while futures are closed). Or by hand: ${now}. If red errors show, send them to Claude.` };
  return {
    kind: "wait",
    text,
    more: `Nothing to do: it goes in by itself at the next futures break (5 to 5:45 PM New York, a CME holiday or the weekend) with NinjaTrader${loads ? "" : ", its NinjaScript Editor window (only needed this once)"} and Quant Terminal open, and the bridge keeps working meanwhile. To do it now instead: ${now}.`,
  };
}

async function addon() {
  const nt = await import("../lib/ntaddon.js");
  const feeds = await import("../lib/feeds.js");
  const want = nt.versionOf(fs.readFileSync(nt.ADDON, "utf8"));
  const files = nt.ninjaTraderFolders().map((d) => path.join(d, "bin", "Custom", "AddOns", "QuantTerminalBridge.cs")).filter((f) => fs.existsSync(f));
  if (!files.length) return WIN ? note("NinjaTrader's add-on isn't installed on this PC (node scripts/ninjatrader.js setup installs it).") : null;
  const has = nt.versionOf(fs.readFileSync(files[0], "utf8"));
  const h = await feeds.localNinjaTrader();
  const live = h && !h.demo ? h.version : null;
  const store = await import("../lib/store.js");
  const s = store.read("ntaddon", {}) || {};
  const v = addonVerdict({ want, has, live, open: !!h, gaveUp: s.gaveUp, loads: Boolean(h?.host), error: s.error });
  ({ ok, wait, fix: bad })[v.kind](v.text);
  if (v.more) note(v.more);
}

// The old QTNT- sharing (gone: linked computers read each other's NinjaTrader directly).
async function oldSharing() {
  const old = await import("./share-ninjatrader.js");
  if (!old.oldSharingHere()) return;
  bad("The old NinjaTrader sharing (QTNT- code) is still set up here; nothing uses it any more.");
  if (FIX) did(old.tidyOldSharing());
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(`\nQuant Terminal on this PC${FIX ? ": check and fix" : ": check"}\n${"-".repeat(44)}`);
  const head = await gitAndUpdates().catch((e) => (bad(`Git: ${e.message}`), null));
  const tasks = await scheduledTasks();
  startWithWindows(tasks?.starts);
  await sleeping().catch(() => {});
  await running(head);
  await addon().catch((e) => note(`NinjaTrader's add-on couldn't be checked: ${e.message}`));
  await oldSharing().catch(() => {});
  console.log(lines.join("\n"));
  console.log(problems ? `\n${problems} thing${problems > 1 ? "s" : ""} to fix.${FIX ? " DONE lines show what was fixed; run it again to check." : " Run: node scripts/pc.js fix"}\n` : `\nAll good.${lines.some((l) => l.startsWith("WAIT")) ? " WAIT lines sort themselves out." : ""}\n`);
  process.exit(problems && !FIX ? 1 : 0);
}
