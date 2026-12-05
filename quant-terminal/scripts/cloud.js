// The always-on cloud copy (CLOUD.md): put Quant Terminal on your Google Cloud server and link it
// with this PC. Run it on the PC, after the server is on your Tailscale network.
//
//   node scripts/cloud.js deploy [name]   copy the app to the server (default name: qt-cloud), link
//                                          the two, start it. The PC does this by itself after each
//                                          update (lib/autoupdate.js), with --auto: no questions, and
//                                          a time limit on each step.
//   node scripts/cloud.js status          is the cloud copy answering, and are its alerts waiting?
//
// It uses Tailscale's SSH (the server joins with `tailscale up --ssh`) and Windows' own ssh and scp.
// Your data feed keys (data/feeds.json) aren't copied; the cloud copy uses the free delayed data.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PEER_FILE, newToken } from "../lib/peer.js";
import { remoteHosts } from "../lib/remote.js";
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

  // the pack and the link's secret, gone afterwards whatever happens
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "qt-cloud-"));
  try {
    const pack = path.join(tmp, "qt.tgz");
    say(`1. Packing Quant Terminal (without your data folder)…`);
    let r = run("tar", ["-czf", pack, "--exclude=./data", "--exclude=./node_modules", "--exclude=./.git", "--exclude=./build.json", "-C", root, "."]);
    if (r.status !== 0) return no(`Couldn't pack the app: ${r.stderr || r.stdout}`);
    fs.writeFileSync(path.join(tmp, "qt-peer.json"), JSON.stringify({ role: "standby", peer: `https://${n.me}`, token }));
    fs.writeFileSync(path.join(tmp, "qt-remote.json"), JSON.stringify({ hosts: [n.cloud] }));
    // which version this is (the cloud copy has no git), so the PC can tell when it needs this again
    fs.writeFileSync(path.join(tmp, "qt-build.json"), JSON.stringify((await current(root)) || {}));

    const target = `root@${n.cloud}`;
    const sshOpts = ["-o", "StrictHostKeyChecking=accept-new", ...(AUTO ? ["-o", "BatchMode=yes", "-o", "ConnectTimeout=20"] : [])];
    say(`2. Copying it to ${n.cloud}… (Tailscale may open a browser page to confirm it's you)`);
    r = run("scp", [...sshOpts, pack, path.join(tmp, "qt-peer.json"), path.join(tmp, "qt-remote.json"), path.join(tmp, "qt-build.json"), `${target}:/tmp/`], AUTO ? {} : { stdio: "inherit" });
    if (r.status !== 0) return no("Couldn't copy to the server. Did step 3 in CLOUD.md use `--ssh`?");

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
      "tailscale serve --bg 3777 >/dev/null",
      "echo started",
    ].join("\n");
    r = run("ssh", [...sshOpts, target, "bash -s"], { input: script, encoding: "utf8" });
    if (r.status !== 0) return no(`The server said: ${(r.stdout + r.stderr).trim()}`);

    // This PC's side of the link.
    fs.writeFileSync(PEER_FILE, `${JSON.stringify({ role: "primary", peer: `https://${n.cloud}`, token }, null, 2)}\n`);

    say("4. Waiting for it to answer…");
    for (let i = 0; i < 30; i++) {
      try {
        const h = await (await fetch(`https://${n.cloud}/api/health`, { signal: AbortSignal.timeout(4000) })).json();
        if (h.ok)
          return say(
            "READY.",
            `Your always-on copy: https://${n.cloud} (futures about 10 minutes delayed)`,
            "It picks up your charts, watchlists and alerts from this PC within a minute, and its alerts",
            "take over whenever this PC is off. Restart Quant Terminal on this PC once so it links up too.",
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
    say(`The cloud copy is answering (Quant Terminal ${h.version}). Its alerts are ${h.peer?.alertsRunning ? "running (it can't reach this PC)" : "waiting (this PC has them)"}.`);
  } catch {
    say("The cloud copy isn't answering. Is the server running, with Tailscale on?");
  }
}

const [cmd, arg] = process.argv.slice(2);
if (cmd === "deploy") await deploy(String(arg || "qt-cloud").toLowerCase());
else if (cmd === "status") await status();
else say("Use one of: deploy, status   (for example: node scripts/cloud.js deploy)");
