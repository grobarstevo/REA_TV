// scripts/pc.js: what it makes of the PC's scheduled tasks, the Startup entry it writes, and how it
// tells a copy still running older code.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { classifyTask, startupScript, stale, codeChangedAt, redact, taskDetails, addonVerdict, restartsItself, sleepAfter } from "../scripts/pc.js";
import { freePort, tidy } from "./helpers.js";

const R = "C:\\Users\\me\\REA_TV";
const files = (map) => (f) => (f in map ? map[f] : null);

test("an old task that pulls from GitHub by itself goes", () => {
  const c = classifyTask({ run: `cmd.exe /c "cd /d ${R} && git pull"`, dir: "" }, files({}));
  assert.equal(c.remove, true);
  assert.match(c.why, /pulls from GitHub/);
  const viaScript = classifyTask({ run: `powershell.exe -File ${R}\\update.ps1`, dir: "" }, files({ [`${R}\\update.ps1`]: `Set-Location ${R}\ngit -C ${R} pull --rebase` }));
  assert.equal(viaScript.remove, true);
  const exe = classifyTask({ run: `"C:\\Program Files\\Git\\cmd\\git.exe" -C ${R} pull`, dir: "" }, files({}));
  assert.equal(exe.remove, true);
});

test("when the PC goes to sleep is read from Windows's own answer, in any language", () => {
  const answer = (ac, dc) => `Power Scheme GUID: 381b4222-f694-41f0-9685-ff5bb260df2e  (Balanced)
    Power Setting GUID: 29f6c1db-86da-48c5-9fdb-f2b67b1f44da  (Sleep after)
      Minimum Possible Setting: 0x00000000
      Maximum Possible Setting: 0xffffffff
      Possible Settings increment: 0x00000001
    Current AC Power Setting Index: ${ac}
    Current DC Power Setting Index: ${dc}`;
  assert.equal(sleepAfter(answer("0x00000708", "0x00000384")), 1800);
  assert.equal(sleepAfter(answer("0x00000000", "0x00000384")), 0);
  assert.equal(sleepAfter("Trenutni indeks (AC): 0x0000012c\r\nTrenutni indeks (DC): 0x00000000\r\n"), 300);
  assert.equal(sleepAfter(""), null);
});

test("a task running the deleted watchdog goes; one that starts Quant Terminal stays", () => {
  const gone = classifyTask({ run: `powershell.exe -WindowStyle Hidden -File ${R}\\quant-terminal\\scripts\\watchdog.ps1`, dir: "" }, files({}));
  assert.equal(gone.remove, true);
  assert.match(gone.why, /watchdog\.ps1, which isn't there/);
  const relative = classifyTask({ run: "powershell.exe -File watchdog.ps1", dir: `${R}\\quant-terminal\\scripts` }, files({}));
  assert.equal(relative.remove, true);
  const watchdog = `${R}\\quant-terminal\\scripts\\watchdog.ps1`;
  const there = classifyTask(
    { run: `powershell.exe -File ${watchdog}`, dir: "" },
    files({ [watchdog]: '$portOpen = (Test-NetConnection -ComputerName 127.0.0.1 -Port 3777).TcpTestSucceeded\nStart-Process node -ArgumentList "scripts/launch.js"' }),
  );
  assert.deepEqual([there.remove, there.starts], [false, true]);
  const launch = `${R}\\quant-terminal\\scripts\\launch.js`;
  const starts = classifyTask({ run: `"C:\\Program Files\\nodejs\\node.exe" ${launch} --no-open`, dir: "" }, files({ [launch]: "// launch" }));
  assert.deepEqual([starts.remove, starts.starts], [false, true]);
});

test("other programs' tasks are left alone", () => {
  assert.equal(classifyTask({ run: '"C:\\Program Files\\Google\\Update\\GoogleUpdate.exe" /c', dir: "" }, files({})), null);
  assert.equal(classifyTask({ run: "git -C C:\\work\\other pull", dir: "" }, files({})), null);
});

test("the Startup entry starts this folder's copy in the background", () => {
  const s = startupScript("C:\\Users\\me\\REA_TV\\quant-terminal", "C:\\Program Files\\nodejs\\node.exe");
  assert.match(s, /^@echo off\r\n/);
  assert.match(s, /cd \/d "C:\\Users\\me\\REA_TV\\quant-terminal"\r\n/);
  assert.match(s, /"C:\\Program Files\\nodejs\\node\.exe" scripts\\launch\.js --no-open\r\n/);
});

test("a copy still running older code is told apart", () => {
  const t = Date.parse("2026-12-09T10:00:00Z");
  assert.match(stale({ commit: "aaaaaaa", started: new Date(t).toISOString() }, "bbbbbbb", t - 60000), /aaaaaaa, while this folder has bbbbbbb/);
  // names this folder's version (looked up after the switch) but started before the files changed
  assert.match(stale({ commit: "bbbbbbb", started: new Date(t).toISOString() }, "bbbbbbb", t + 60000), /before the files here last changed/);
  assert.equal(stale({ commit: "bbbbbbb", started: new Date(t).toISOString() }, "bbbbbbb", t - 60000), "");
  assert.equal(stale({ started: new Date(t).toISOString() }, null, 0), "");
});

test("the newest change to the server's code is found", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qt-pc-"));
  try {
    fs.mkdirSync(path.join(dir, "lib", "deep"), { recursive: true });
    for (const f of ["server.js", "package.json", "lib/a.js", "lib/deep/b.js", "lib/notes.txt"]) fs.writeFileSync(path.join(dir, f), "x");
    const old = new Date("2026-01-01T00:00:00Z");
    for (const f of ["server.js", "package.json", "lib/a.js", "lib/notes.txt"]) fs.utimesSync(path.join(dir, f), old, old);
    const newer = new Date("2026-06-01T00:00:00Z");
    fs.utimesSync(path.join(dir, "lib/deep/b.js"), newer, newer);
    assert.equal(codeChangedAt(dir), newer.getTime());
    fs.utimesSync(path.join(dir, "lib/notes.txt"), new Date("2026-09-01"), new Date("2026-09-01")); // not code
    assert.equal(codeChangedAt(dir), newer.getTime());
  } finally {
    tidy(dir);
  }
});

test("a second start of the same folder opens the copy already running instead of running twice", async () => {
  const { spawn } = await import("node:child_process");
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "qt-once-"));
  const port = await freePort();
  const env = { ...process.env, QT_DATA_DIR: data, PORT: String(port), QT_OFFLINE: "1", QT_NO_OPEN: "1", HOST: "127.0.0.1" };
  const server = fileURLToPath(new URL("../server.js", import.meta.url));
  const first = spawn(process.execPath, [server], { env, stdio: ["ignore", "pipe", "ignore"] });
  const gone = (p) => (p.exitCode !== null || p.signalCode !== null ? Promise.resolve(p.exitCode) : new Promise((r) => p.once("exit", r)));
  let second = null;
  try {
    // where it runs, in its own words: another test can take the port just before it does, and then
    // it's on the next one (and asking the port would find the other test's server, not this)
    let said = "";
    first.stdout.on("data", (d) => (said += d));
    let on = null;
    for (let i = 0; i < 240 && !on; i++) { // up to 60 s: a busy PC runs many tests at once
      await new Promise((r) => setTimeout(r, 250));
      on = /is running[\s\S]*?http:\/\/localhost:(\d+)/.exec(said)?.[1];
    }
    assert.ok(on, "the first copy started");
    second = spawn(process.execPath, [server], { env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    second.stdout.on("data", (d) => (out += d));
    const late = setTimeout(() => second.kill(), 60000); // it kept running: said below, rather than waited for
    const code = await gone(second);
    clearTimeout(late);
    assert.equal(code, 0, "the second copy went on running");
    assert.match(out, new RegExp(`already running: http://localhost:${on}`));
    // and starts nothing (not "is running" on some other port: the next port may hold another test's server)
    assert.doesNotMatch(out, /is running\n/, "no second copy");
  } finally {
    for (const p of [second, first]) if (p) (p.kill(), await gone(p));
    tidy(data);
  }
});

test("a task it doesn't know shows what it runs, when, and its script, with secrets blanked", () => {
  const t = { name: "Guardian", run: `powershell.exe -File ${R}\\guardian.ps1 -Token abc123`, dir: "", when: "Logon, Time every PT5M", state: "Ready" };
  const script = `# keeps NinjaTrader up (REA_TV)\n$hook = "https://discord.com/api/webhooks/1/secretpart"\nif (-not (Get-Process NinjaTrader -ea 0)) { Start-Process NinjaTrader }\n`;
  const c = classifyTask(t, files({ [`${R}\\guardian.ps1`]: script }));
  assert.equal(c.remove, false);
  assert.equal(c.unknown, true);
  const out = taskDetails(t, c).join("\n");
  assert.match(out, /When: Logon, Time every PT5M/);
  assert.match(out, /guardian\.ps1 \(2 lines\), where it mentions Quant Terminal/);
  assert.match(out, /# keeps NinjaTrader up \(REA_TV\)/, "the line that ties it to Quant Terminal");
  assert.doesNotMatch(out, /secretpart|abc123/);
  // no mention in the script (only in the command): its first working lines instead
  const t2 = { run: `powershell.exe -File ${R}\\other.ps1`, dir: "" };
  const out2 = taskDetails(t2, classifyTask(t2, files({ [`${R}\\other.ps1`]: `# note\n$hook = "https://discord.com/api/webhooks/1/secretpart"\nStart-Sleep 5\n` }))).join("\n");
  assert.match(out2, /other\.ps1 \(2 lines\):/);
  assert.match(out2, /https:\/\/discord\.com\/…/);
  assert.doesNotMatch(out2, /secretpart/);
});

test("NinjaTrader's own guardian tasks aren't Quant Terminal's, even named ...Watchdog", () => {
  const dir = "C:\\Users\\me\\Documents\\NinjaTrader 8 Backup\\NT-Autologin";
  const guard = { run: `powershell.exe -NoProfile -File "${dir}\\GuardianWatchdog.ps1"`, dir };
  assert.equal(classifyTask(guard, files({ [`${dir}\\GuardianWatchdog.ps1`]: '$guardianTask = "NinjaGuardian"\n$ownLog = "$env:TEMP\\GuardianWatchdog.log"' })), null);
  const ninja = { run: `"${dir}\\HiddenLauncher.exe" "${dir}\\NinjaGuardian.ps1"`, dir: "" };
  assert.equal(classifyTask(ninja, files({ [`${dir}\\NinjaGuardian.ps1`]: "# restarted by GuardianWatchdog\nStart-Process NinjaTrader" })), null);
  // the old Quant Terminal watchdog still counts
  assert.ok(classifyTask({ run: "powershell.exe -File C:\\x\\watchdog.ps1", dir: "" }, files({}))?.remove);
});

test("an older copy restarts itself at the break only on a newer commit, with automatic updates on", () => {
  assert.equal(restartsItself({ commit: "aaaaaaa" }, "bbbbbbb", true), true);
  assert.equal(restartsItself({ commit: "aaaaaaa" }, "bbbbbbb", false), false);
  assert.equal(restartsItself({ commit: "bbbbbbb" }, "bbbbbbb", true), false, "files edited by hand: same commit");
  assert.equal(restartsItself({}, "bbbbbbb", true), false);
});

test("passwords, tokens, keys and links are blanked; ordinary words stay", () => {
  assert.equal(redact("set API_KEY=sk_live_1"), "set API_KEY=***");
  assert.equal(redact('$password = "hunter2"'), '$password = "***"');
  assert.equal(redact("Authorization: Bearer x"), "Authorization: *** x");
  assert.equal(redact("x".repeat(40)), "***");
  assert.equal(redact("foreach ($key in $keys) { $key }"), "foreach ($key in $keys) { $key }");
  assert.equal(redact("node C:\\REA_TV\\quant-terminal\\launch.js"), "node C:\\REA_TV\\quant-terminal\\launch.js");
  assert.equal(redact('$PushoverUserKey = "uQiRzpo4DXghDmr9QzzfQu27cmVRsG"'), '$PushoverUserKey = "***"');
  assert.equal(redact("$AppToken=abc"), "$AppToken=***");
  assert.equal(redact("Send -UserKey uQiRzpo4DXghDmr9QzzfQu27cmVRsG -Msg hi"), "Send -UserKey *** -Msg hi");
  assert.equal(redact("token for later: uQiRzpo4DXghDmr9QzzfQu27"), "token for later: ***", "a long code on its own");
  assert.equal(redact('$MaxOwnLogBytes = 1MB'), '$MaxOwnLogBytes = 1MB');
  assert.equal(redact('$guardianLog = "$env:TEMP\\NinjaGuardian.log"'), '$guardianLog = "$env:TEMP\\NinjaGuardian.log"');
});

test("a newer add-on is a wait, not a fix, unless NinjaTrader couldn't load it by itself", () => {
  assert.equal(addonVerdict({ want: "1.1.0", has: "1.1.0", live: "1.1.0", open: true }).kind, "ok");
  const w = addonVerdict({ want: "1.1.0", has: "1.0.0", live: "1.0.0", open: true });
  assert.equal(w.kind, "wait");
  assert.match(w.more, /by itself/);
  assert.equal(addonVerdict({ want: "1.1.0", has: "1.0.0", live: null, open: false }).kind, "wait");
  const f = addonVerdict({ want: "1.1.0", has: "1.0.0", live: "1.0.0", open: true, gaveUp: "1.1.0" });
  assert.equal(f.kind, "fix");
  assert.match(f.more, /F5/);
  // one that loads new versions itself needs no editor, and says why it didn't
  const own = { want: "1.5.0", has: "1.4.0", live: "1.4.0", open: true, loads: true };
  assert.doesNotMatch(addonVerdict(own).more, /Editor|F5/);
  const e = addonVerdict({ ...own, gaveUp: "1.5.0", error: "it didn't compile: line 3" });
  assert.equal(e.kind, "fix");
  assert.match(e.more, /line 3 Send that to Claude/);
  assert.doesNotMatch(e.more, /Editor|F5/);
});
