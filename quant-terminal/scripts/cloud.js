// The always-on cloud copy (CLOUD.md): put Quant Terminal on your Google Cloud server and link it
// with this PC. Run it on the PC, after the server is on your Tailscale network.
//
//   node scripts/cloud.js deploy [name]   copy the app to the server (default name: qt-cloud), link
//                                          the two, start it. The PC does this by itself after each
//                                          update (lib/autoupdate.js), with --auto: no questions, and
//                                          a time limit on each step.
//   node scripts/cloud.js status          is the cloud copy answering, and are its alerts waiting?
//   node scripts/cloud.js public          move your public link to the cloud copy, so it opens
//                                          whether this PC is on or not (its new address is printed)
//   node scripts/cloud.js private         the cloud copy for your own devices only again
//
// It uses Tailscale's SSH (the server joins with `tailscale up --ssh`) and Windows' own ssh and scp.
// Your data feed keys (data/feeds.json) aren't copied; the cloud copy uses the free delayed data.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PEER_FILE, newToken } from "../lib/peer.js";
import { remoteHosts, setRemoteHosts } from "../lib/remote.js";
import { DATA_DIR } from "../lib/store.js";
import * as people from "../lib/people.js";
import { current } from "../lib/update.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const AUTO = process.argv.includes("--auto"); // run by the PC itself: nobody to answer a question
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: "utf8", windowsHide: true, ...(AUTO ? { timeout: 150000 } : {}), ...opts });
const say = (...lines) => console.log(lines.join("\n"));
// a step that didn't work: said, and the exit code says so too (the PC's own deploy reads it)
const no = (...lines) => {
  process.exitCode = 1;
  say(...lines);
};

// Why a copy to the server (scp) or a step there (ssh) failed, in words. Tailscale's SSH asks you
// to confirm it's you in a browser now and then (its "check" mode, often every 12 hours); the PC's
// own copy after an update (--auto) has nobody to do that, so it waits until its time runs out.
export function sshFailure(r, what) {
  const said = `${r?.stderr || ""}\n${r?.stdout || ""}`;
  if (/additional check|to authenticate, visit|login\.tailscale\.com/i.test(said) || r?.error?.code === "ETIMEDOUT" || r?.signal)
    return `Couldn't ${what}: Tailscale wants you to confirm it's you first, and only you can (it opens a page for that when you run the deploy yourself).`;
  const last = said.trim().split("\n").filter(Boolean).at(-1);
  return `Couldn't ${what}${last ? ` (${last.slice(0, 200)})` : ""}. Is the server on, with Tailscale started with --ssh (CLOUD.md step 3)?`;
}

function tailscaleCmd() {
  for (const c of ["tailscale", "C:\\Program Files\\Tailscale\\tailscale.exe", "/Applications/Tailscale.app/Contents/MacOS/Tailscale"]) {
    if ((c.includes("\\") || c.includes("/")) && !fs.existsSync(c)) continue;
    const r = run(c, ["version"]);
    if (!r.error && r.status === 0) return c;
  }
  return null;
}

// This PC's and the server's Tailscale names.
function names(ts, server) {
  const r = run(ts, ["status", "--json"]);
  if (r.status !== 0) return { error: "Tailscale isn't running on this PC. Open it and sign in." };
  const j = JSON.parse(r.stdout);
  const clean = (n) => String(n || "").replace(/\.$/, "").toLowerCase();
  const me = clean(j.Self?.DNSName);
  const peer = Object.values(j.Peer || {}).find((p) => String(p.HostName).toLowerCase() === server || clean(p.DNSName).startsWith(`${server}.`));
  if (!me.endsWith(".ts.net")) return { error: "Turn on MagicDNS in the Tailscale admin page (DNS tab)." };
  if (!peer) return { error: `No device called ${server} on your Tailscale network yet. Finish CLOUD.md step 3 on the server first.` };
  if (!peer.Online) return { error: `${server} is on your Tailscale network but offline. Is the server running in Google Cloud?` };
  return { me, cloud: clean(peer.DNSName) };
}

async function deploy(server) {
  // Only the PC brings the cloud copy its versions: deploying pairs the cloud copy with the computer
  // it runs on, so on the laptop (or the cloud copy itself) it would take the PC's place.
  let here = null;
  try {
    here = JSON.parse(fs.readFileSync(PEER_FILE, "utf8"))?.role;
  } catch {
    /* not linked: a first deploy */
  }
  if (here === "laptop" || here === "standby")
    return no(
      `NOT READY: this is your ${here === "laptop" ? "laptop" : "cloud copy"}, and only your PC copies versions to the cloud copy (from here it would pair the cloud copy with this computer instead of your PC).`,
      "From here: open your public link, Settings > Updates, and press Update now: your PC (it has to be on) brings the cloud copy along.",
    );
  const ts = tailscaleCmd();
  if (!ts) return no("NOT READY: Tailscale isn't installed on this PC (https://tailscale.com/download).");
  const n = names(ts, server);
  if (n.error) return no(`NOT READY: ${n.error}`);
  if (!remoteHosts().includes(n.me))
    return no("NOT READY: run `node scripts/remote.js setup` on this PC first, so the cloud copy can reach it.");
  for (const tool of ["ssh", "scp", "tar"])
    if (run(tool, tool === "tar" ? ["--version"] : ["-V"]).error) return no(`NOT READY: ${tool} isn't available on this PC.`);

  // One secret for the pair: kept when it's already set up, so a redeploy doesn't break the link.
  let token;
  try {
    token = JSON.parse(fs.readFileSync(PEER_FILE, "utf8")).token;
  } catch {
    /* first time */
  }
  if (typeof token !== "string" || token.length < 32) token = newToken();
  // the public link stays where it is (`cloud.js public` put it on the cloud copy, or not)
  const open = linked()?.cloudPublic === true;

  // the pack and the link's secret, gone afterwards whatever happens
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "qt-cloud-"));
  try {
    const pack = path.join(tmp, "qt.tgz");
    say(`1. Packing Quant Terminal (without your data folder)…`);
    let r = run("tar", ["-czf", pack, "--exclude=./data", "--exclude=./node_modules", "--exclude=./.git", "--exclude=./build.json", "-C", root, "."]);
    if (r.status !== 0) return no(`Couldn't pack the app: ${r.stderr || r.stdout}`);
    fs.writeFileSync(path.join(tmp, "qt-peer.json"), JSON.stringify({ role: "standby", peer: `https://${n.me}`, token }));
    fs.writeFileSync(path.join(tmp, "qt-remote.json"), JSON.stringify({ hosts: [n.cloud], ...(open ? { public: true } : {}) }));
    // which version this is (the cloud copy has no git), so the PC can tell when it needs this again
    fs.writeFileSync(path.join(tmp, "qt-build.json"), JSON.stringify((await current(root)) || {}));

    const target = `root@${n.cloud}`;
    const sshOpts = ["-o", "StrictHostKeyChecking=accept-new", ...(AUTO ? ["-o", "BatchMode=yes", "-o", "ConnectTimeout=20"] : [])];
    say(`2. Copying it to ${n.cloud}… (Tailscale may open a browser page to confirm it's you)`);
    r = run("scp", [...sshOpts, pack, path.join(tmp, "qt-peer.json"), path.join(tmp, "qt-remote.json"), path.join(tmp, "qt-build.json"), `${target}:/tmp/`], AUTO ? {} : { stdio: "inherit" });
    if (r.status !== 0) return no(sshFailure(r, "copy to the server"));

    say("3. Starting it on the server…");
    const script = [
      "set -e",
      "test -f /etc/systemd/system/quant-terminal.service || { echo 'The startup script has not run yet (CLOUD.md step 2)'; exit 1; }",
      "rm -rf /opt/quant-terminal.new && mkdir -p /opt/quant-terminal.new",
      "tar -xzf /tmp/qt.tgz -C /opt/quant-terminal.new",
      "install -m 644 /tmp/qt-build.json /opt/quant-terminal.new/build.json",
      "rm -rf /opt/quant-terminal.old && { [ -d /opt/quant-terminal ] && mv /opt/quant-terminal /opt/quant-terminal.old || true; }",
      "mv /opt/quant-terminal.new /opt/quant-terminal",
      "install -o qt -g qt -m 600 /tmp/qt-peer.json /var/lib/quant-terminal/data/peer.json",
      "install -o qt -g qt -m 644 /tmp/qt-remote.json /var/lib/quant-terminal/data/remote.json",
      "rm -f /tmp/qt.tgz /tmp/qt-peer.json /tmp/qt-remote.json /tmp/qt-build.json",
      "chown -R qt:qt /opt/quant-terminal",
      "systemctl restart quant-terminal",
      // the new version must answer within 40 seconds, or the one before goes back (as on the PC)
      `answers() { /usr/bin/node -e 'fetch("http://127.0.0.1:3777/api/health").then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))'; }`,
      "ok=0; for i in $(seq 1 40); do sleep 1; if answers; then ok=1; break; fi; done",
      "if [ $ok != 1 ] && [ -d /opt/quant-terminal.old ]; then rm -rf /opt/quant-terminal.bad; mv /opt/quant-terminal /opt/quant-terminal.bad; mv /opt/quant-terminal.old /opt/quant-terminal; systemctl restart quant-terminal; echo 'The new version did not start on the server, so it went back to the one before.'; exit 1; fi",
      open ? "tailscale funnel --bg 3777 >/dev/null" : "tailscale serve --bg 3777 >/dev/null",
      "echo started",
    ].join("\n");
    r = run("ssh", [...sshOpts, target, "bash -s"], { input: script, encoding: "utf8" });
    if (r.status !== 0 && (r.signal || r.error || /additional check|to authenticate, visit/i.test(r.stderr || ""))) return no(sshFailure(r, "start it on the server"));
    if (r.status !== 0) return no(`The server said: ${(r.stdout + r.stderr).trim()}`);

    // This PC's side of the link.
    const wasLinked = linked()?.peer === `https://${n.cloud}`;
    fs.writeFileSync(PEER_FILE, `${JSON.stringify({ role: "primary", peer: `https://${n.cloud}`, token, ...(open ? { cloudPublic: true } : {}) }, null, 2)}\n`);

    say("4. Waiting for it to answer…");
    for (let i = 0; i < 30; i++) {
      try {
        const h = await (await fetch(`https://${n.cloud}/api/health`, { signal: AbortSignal.timeout(4000) })).json();
        if (h.ok)
          return say(
            "READY.",
            `Your always-on copy: https://${n.cloud} (futures about 10 minutes delayed)`,
            ...(wasLinked
              ? ["It runs this PC's version now. Nothing else to do."]
              : [
                  "It picks up your charts, watchlists and alerts from this PC within a minute, and its alerts",
                  "take over whenever this PC is off. Restart Quant Terminal on this PC once so it links up too.",
                ]),
          );
      } catch {
        /* starting */
      }
      await new Promise((res) => setTimeout(res, 2000));
    }
    no(`It was copied and started, but https://${n.cloud} isn't answering yet. Try: node scripts/cloud.js status`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// This PC's side of the link, as written (with cloudPublic), or null.
function linked() {
  try {
    const j = JSON.parse(fs.readFileSync(PEER_FILE, "utf8"));
    return j && j.role === "primary" && typeof j.peer === "string" && typeof j.token === "string" ? j : null;
  } catch {
    return null;
  }
}

// Asks the cloud copy, with the pair's key.
async function askCloud(link, pathname) {
  const r = await fetch(`${link.peer}${pathname}`, { headers: { "x-qt": "1", "x-qt-peer": link.token }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`it answered ${r.status}`);
  return r.json();
}

// The public link on the cloud copy (or back on your own devices only). The cloud copy never
// turns off, so the link always opens: live while your NinjaTrader is shared with it, delayed
// otherwise, and "Market closed" over the break and the weekend. Everyone signs in with the
// same name and password as on the PC (the two copies keep the list in step).
async function setPublic(server, open) {
  const ts = tailscaleCmd();
  if (!ts) return no("NOT READY: Tailscale isn't installed on this PC (https://tailscale.com/download).");
  const n = names(ts, server);
  if (n.error) return no(`NOT READY: ${n.error}`);
  const link = linked();
  if (!link || link.peer !== `https://${n.cloud}`) return no("NOT READY: this PC isn't linked with the cloud copy yet. Run: node scripts/cloud.js deploy");
  if (open) {
    if (!people.ownerReady()) return no("NOT READY: set your own name and password first (Settings > People and sign-in), so only you and the people you add get in.");
    let ping;
    try {
      ping = await askCloud(link, "/api/peer/ping");
    } catch (e) {
      return no(`NOT READY: the cloud copy isn't answering (${e.message}). Is the server running? Try: node scripts/cloud.js status`);
    }
    if (ping.signIn !== true)
      return no(
        "NOT READY: the cloud copy doesn't have your sign-in yet, so it can't be opened to the internet.",
        "Bring it this version (node scripts/cloud.js deploy), restart Quant Terminal on this PC,",
        "wait a minute for the two to swap their lists, then run this again.",
      );
  }
  const sshOpts = ["-o", "StrictHostKeyChecking=accept-new"];
  const target = `root@${n.cloud}`;
  const DATA = "/var/lib/quant-terminal/data";
  // The people you let in keep their charts, watchlists and alerts: their folders go to whichever
  // copy has the public link (newer files there are kept).
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "qt-public-"));
  let broughtBack = false;
  try {
    const pack = path.join(tmp, "people.tgz");
    const local = path.join(DATA_DIR, "people");
    if (open && fs.existsSync(local)) {
      say("1. Copying the charts and alerts of the people you let in to the cloud copy…");
      let r = run("tar", ["-czf", pack, "-C", DATA_DIR, "people"]);
      if (r.status !== 0) return no(`Couldn't pack them: ${r.stderr || r.stdout}`);
      r = run("scp", [...sshOpts, pack, `${target}:/tmp/qt-people.tgz`], { stdio: "inherit" });
      if (r.status !== 0) return no("Couldn't copy to the server. Did step 3 in CLOUD.md use `--ssh`?");
    } else if (!open) {
      say("1. Bringing the charts and alerts of the people you let in back to this PC…");
      const r = run("ssh", [...sshOpts, target, `test -d ${DATA}/people && tar -czf - -C ${DATA} people || true`], { encoding: "buffer", maxBuffer: 512e6 });
      if (r.status !== 0) return no(`The server said: ${String(r.stderr || "").trim()}`);
      if (r.stdout?.length) {
        broughtBack = true;
        fs.writeFileSync(pack, r.stdout);
        fs.mkdirSync(DATA_DIR, { recursive: true });
        const x = run("tar", ["-xzf", pack, "--keep-newer-files", "-C", DATA_DIR]);
        if (x.status !== 0) return no(`Couldn't unpack them here: ${x.stderr || x.stdout}`);
      }
    }
    say(open ? "2. Opening the cloud copy to the internet (Tailscale Funnel)…" : "2. Closing the cloud copy to the internet…");
    const script = [
      "set -e",
      open
        ? // their alerts are read when it starts, so it starts again once their folders are there
          `if [ -f /tmp/qt-people.tgz ]; then tar -xzf /tmp/qt-people.tgz --skip-old-files -C ${DATA}; rm -f /tmp/qt-people.tgz; chown -R qt:qt ${DATA}/people; systemctl restart quant-terminal; fi`
        : ":",
      `printf '%s' '${JSON.stringify({ hosts: [n.cloud], ...(open ? { public: true } : {}) })}' > ${DATA}/remote.json`,
      `chown qt:qt ${DATA}/remote.json`,
      open ? "tailscale funnel --bg 3777" : "tailscale funnel --https=443 off >/dev/null 2>&1 || true; tailscale serve --bg 3777 >/dev/null",
      "echo done",
    ].join("\n");
    // shown as it comes: the first time, Tailscale prints a link to allow Funnel and waits for it
    const r = run("ssh", [...sshOpts, target, "bash -s"], { input: script, stdio: ["pipe", "inherit", "inherit"], timeout: 300000 });
    if (r.status !== 0) {
      const said = r.error ? "It didn't finish within 5 minutes." : "(what it said is above)";
      if (open) run("ssh", [...sshOpts, target, `printf '%s' '${JSON.stringify({ hosts: [n.cloud] })}' > ${DATA}/remote.json`], { encoding: "utf8" });
      return no(
        `Tailscale on the cloud copy needs one more step:\n${said}`,
        "",
        open ? "The first time, Funnel has to be allowed for that server: open the link it shows and say yes, then run this again." : "",
      );
    }
    fs.writeFileSync(PEER_FILE, `${JSON.stringify({ ...link, ...(open ? { cloudPublic: true } : { cloudPublic: undefined }) }, null, 2)}\n`);
    if (open) {
      // One public link: this PC goes back to your own devices only (Tailscale), live as before.
      say("3. This PC: your own devices only again…");
      setRemoteHosts(remoteHosts(), { public: false });
      run(ts, ["funnel", "--https=443", "off"]);
      const r2 = run(process.execPath, [path.join(root, "scripts", "remote.js"), "private"], { stdio: "inherit" });
      if (r2.status !== 0) say("   (run `node scripts/remote.js private` once Quant Terminal is running here)");
      return say(
        "",
        "READY. Your public link is now:",
        `  https://${n.cloud}`,
        "It opens whether this PC is on or not: live while NinjaTrader is logged in on this PC or your",
        "linked laptop, delayed otherwise, and it says when the market is closed.",
        "Everyone signs in with the same name and password as before. Send your friends this new address:",
        `the old one (https://${n.me}) now opens only on your own devices, through Tailscale.`,
      );
    }
    return say(
      "READY. The cloud copy is for your own devices only again.",
      ...(broughtBack ? ["Restart Quant Terminal on this PC once, so the alerts of the people you let in run here again."] : []),
      "To give friends a link again: node scripts/cloud.js public (always on), or node scripts/remote.js public (only while this PC is on).",
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

async function status() {
  let cfg = null;
  try {
    cfg = JSON.parse(fs.readFileSync(PEER_FILE, "utf8"));
  } catch {
    /* not linked */
  }
  if (!cfg?.peer) return say("No cloud copy linked yet. See CLOUD.md.");
  say(`This PC is the ${cfg.role}, linked with ${cfg.peer}`);
  try {
    const h = await (await fetch(`${cfg.peer}/api/health`, { signal: AbortSignal.timeout(5000) })).json();
    // the details come with the pair's key (without it the cloud copy only says it's running)
    const p = cfg.token ? await askCloud(cfg, "/api/peer/ping").catch(() => null) : null;
    const running = p?.alertsRunning ?? h.peer?.alertsRunning;
    say(`The cloud copy is answering (Quant Terminal ${h.version}). Its alerts are ${running ? "running (it can't reach this PC)" : "waiting (this PC has them)"}.`);
    const d = p?.dataSent;
    if (d?.month)
      say(
        `Data it sent out this month (${d.month}, Pacific time): ${Math.round(d.used / 1e6)} MB. Google's free allowance is 1,000 MB a month; from ${Math.round(d.budget / 1e6)} MB its pages slow down until the 1st: live prices every 5 seconds, from ${Math.round(d.budget / 1e6) + 120} MB every 30, from ${Math.round(d.budget / 1e6) + 170} MB every 5 minutes${d.saver ? ` (slowed this month, step ${d.saver} of 3)` : ""}.`,
      );
  } catch {
    say("The cloud copy isn't answering. Is the server running, with Tailscale on?");
  }
}

// run as a command (not when a test imports sshFailure)
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === "deploy") await deploy(String(arg || "qt-cloud").toLowerCase());
  else if (cmd === "status") await status();
  else if (cmd === "public" || cmd === "private") await setPublic(String(arg || "qt-cloud").toLowerCase(), cmd === "public");
  else say("Use one of: deploy, status, public, private   (for example: node scripts/cloud.js deploy)");
}
