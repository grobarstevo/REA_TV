// Open Quant Terminal from your phone or laptop, anywhere, through Tailscale (a free app that links
// your own devices privately). This computer keeps running Quant Terminal and NinjaTrader; your
// other devices see the same screen, live data included. Nothing is open to the internet.
//
//   node scripts/remote.js setup    connect Quant Terminal to Tailscale and print the phone address
//   node scripts/remote.js status   what's connected
//   node scripts/remote.js off      stop sharing it with your other devices
//
// Needs Tailscale installed and signed in on this computer (https://tailscale.com/download), and
// Quant Terminal running (node scripts/launch.js). On the phone: install Tailscale, sign in with the
// same account, then open the address this prints.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { remoteHosts, setRemoteHosts } from "../lib/remote.js";
import { localHeaders } from "./local-key.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const same = (a, b) => !!a && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

// The Tailscale command line: on the PATH, or where the Windows and Mac apps put it.
function tailscaleCmd() {
  const candidates = ["tailscale", "C:\\Program Files\\Tailscale\\tailscale.exe", "/Applications/Tailscale.app/Contents/MacOS/Tailscale"];
  for (const c of candidates) {
    if (c.includes(path.sep) || c.includes("\\") ? fs.existsSync(c) : true) {
      const r = spawnSync(c, ["version"], { encoding: "utf8" });
      if (!r.error && r.status === 0) return c;
    }
  }
  return null;
}
const run = (cmd, args) => spawnSync(cmd, args, { encoding: "utf8" });

async function appPort() {
  const first = Number(process.env.PORT) || 3777;
  for (let p = first; p < first + 21; p++) {
    try {
      const j = await (await fetch(`http://127.0.0.1:${p}/api/health`, { headers: localHeaders(), signal: AbortSignal.timeout(3000) })).json();
      if (j.app === "quant-terminal" && same(j.root, root)) return p;
    } catch {
      /* not this port */
    }
  }
  return null;
}

function tailnetName(ts) {
  const r = run(ts, ["status", "--json"]);
  if (r.status !== 0) return { error: (r.stderr || r.stdout || "").trim() };
  const j = JSON.parse(r.stdout);
  if (j.BackendState !== "Running") return { error: `Tailscale is ${j.BackendState || "not running"}. Open the Tailscale app and sign in.` };
  const name = String(j.Self?.DNSName || "").replace(/\.$/, "").toLowerCase();
  if (!name.endsWith(".ts.net")) return { error: "Turn on MagicDNS in the Tailscale admin page (DNS tab), then run this again." };
  return { name };
}

async function setup() {
  const ts = tailscaleCmd();
  if (!ts) {
    console.log("NOT READY: Tailscale isn't installed. Get it from https://tailscale.com/download, sign in, then run this again.");
    process.exitCode = 1;
    return;
  }
  const { name, error } = tailnetName(ts);
  if (error) {
    console.log(`NOT READY: ${error}`);
    process.exitCode = 1;
    return;
  }
  const port = await appPort();
  if (!port) {
    console.log("NOT READY: Quant Terminal isn't running. Start it (node scripts/launch.js), then run this again.");
    process.exitCode = 1;
    return;
  }
  setRemoteHosts([name]);
  // HTTPS on your Tailscale name, passed to the app on this computer. --bg keeps it after restarts.
  const r = run(ts, ["serve", "--bg", String(port)]);
  const said = `${r.stdout || ""}${r.stderr || ""}`.trim();
  if (r.status !== 0) {
    console.log(`Tailscale needs one more step:\n${said}\n\nDo what it says (it may ask you to allow HTTPS for your devices), then run this again.`);
    process.exitCode = 1;
    return;
  }
  console.log(
    [
      "READY.",
      `On your phone or laptop: install Tailscale, sign in with the same account, then open:`,
      `  https://${name}`,
      "In Chrome on your phone: menu (three dots) > Add to Home screen > Install, for an app icon.",
      "This computer has to be on, with Quant Terminal running (and NinjaTrader for live futures).",
    ].join("\n"),
  );
}

function status() {
  const hosts = remoteHosts();
  console.log(hosts.length ? `Quant Terminal answers your devices at: ${hosts.map((h) => `https://${h}`).join(", ")}` : "Remote access is off.");
  const ts = tailscaleCmd();
  if (ts) console.log(run(ts, ["serve", "status"]).stdout.trim() || "Tailscale isn't serving anything.");
  else console.log("Tailscale isn't installed on this computer.");
}

function off() {
  const ts = tailscaleCmd();
  if (ts) run(ts, ["serve", "--https=443", "off"]);
  setRemoteHosts([]);
  console.log("Remote access is off. Quant Terminal only answers this computer again.");
}

const cmd = process.argv[2];
if (cmd === "setup") await setup();
else if (cmd === "status") status();
else if (cmd === "off") off();
else {
  console.log("Use one of: setup, status, off   (for example: node scripts/remote.js setup)");
  process.exitCode = cmd ? 1 : 0;
}
