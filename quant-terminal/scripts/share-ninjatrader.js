#!/usr/bin/env node
// Share this computer's NinjaTrader with your other Quant Terminals (the PC, the cloud copy), so
// they stay live while you're logged in to NinjaTrader here instead of there. Run it on the
// computer with the NinjaTrader to share (the laptop):
//
//   node scripts/share-ninjatrader.js          set it up, and show the code to add on the PC
//   node scripts/share-ninjatrader.js code     show the code again
//   node scripts/share-ninjatrader.js status   is it sharing, and is NinjaTrader answering?
//   node scripts/share-ninjatrader.js off      stop sharing (the code stops working)
//
// Then on the PC's Quant Terminal (open it in any browser): Settings > Live data > NinjaTrader on
// your other computers > paste the code. The PC uses its own NinjaTrader first and this one when
// that has no live prices; the cloud copy uses this one while the PC is off.
//
// Needs Tailscale signed in here with the same account as the PC, NinjaTrader 8 with the Quant
// Terminal add-on (node scripts/ninjatrader.js setup, then F5 in its NinjaScript Editor), and
// Quant Terminal running here (node scripts/launch.js): the relay runs inside it.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SHARE_FILE, RELAY_PORT, HTTPS_PORT, shareConfig, newShareToken, shareCode } from "../lib/ntshare.js";
import { localHeaders } from "./local-key.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const same = (a, b) => !!a && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const run = (cmd, args) => spawnSync(cmd, args, { encoding: "utf8" });
const say = (...lines) => console.log(lines.join("\n"));

function tailscaleCmd() {
  for (const c of ["tailscale", "C:\\Program Files\\Tailscale\\tailscale.exe", "/Applications/Tailscale.app/Contents/MacOS/Tailscale"]) {
    if ((c.includes("\\") || c.includes("/")) && !fs.existsSync(c)) continue;
    const r = run(c, ["version"]);
    if (!r.error && r.status === 0) return c;
  }
  return null;
}
function tailnetName(ts) {
  const r = run(ts, ["status", "--json"]);
  if (r.status !== 0) return { error: (r.stderr || r.stdout || "Tailscale isn't running").trim() };
  const j = JSON.parse(r.stdout);
  if (j.BackendState !== "Running") return { error: `Tailscale is ${j.BackendState || "not running"}. Open the Tailscale app and sign in.` };
  const name = String(j.Self?.DNSName || "").replace(/\.$/, "").toLowerCase();
  if (!name.endsWith(".ts.net")) return { error: "Turn on MagicDNS in the Tailscale admin page (DNS tab), then run this again." };
  return { name, host: String(j.Self?.HostName || name.split(".")[0]) };
}
async function appPort() {
  const first = Number(process.env.PORT) || 3777;
  for (let p = first; p < first + 21; p++) {
    try {
      const j = await (await fetch(`http://127.0.0.1:${p}/api/health`, { headers: localHeaders(), signal: AbortSignal.timeout(5000) })).json();
      if (j.app === "quant-terminal" && same(j.root, root)) return p;
    } catch {
      /* not this port */
    }
  }
  return null;
}
// Ask the Quant Terminal running here to start (or stop) the relay.
async function tellApp(method) {
  const port = await appPort();
  if (!port) return false;
  const r = await fetch(`http://127.0.0.1:${port}/api/share-ninjatrader`, { method, headers: { "x-qt": "1", ...localHeaders() } }).catch(() => null);
  return !!r?.ok;
}
// Is the relay answering, and what does NinjaTrader say through it?
async function relayCheck(token) {
  try {
    const r = await fetch(`http://127.0.0.1:${RELAY_PORT}/health`, { headers: { "x-qt-bridge": token }, signal: AbortSignal.timeout(3000) });
    const j = await r.json().catch(() => ({}));
    return { relay: true, ninjatrader: r.ok, said: j.error || "" };
  } catch {
    return { relay: false };
  }
}

function codeLines(ts) {
  const c = shareConfig();
  const n = tailnetName(ts);
  if (!c || n.error) return null;
  return [
    "The code for your other Quant Terminals (copy the whole line):",
    "",
    `  ${shareCode({ name: n.host, url: `https://${n.name}:${HTTPS_PORT}`, token: c.token })}`,
    "",
    "Paste it on the PC's Quant Terminal (open it in any browser): Settings > Live data >",
    "NinjaTrader on your other computers > Add. Keep it to yourself: it reads your live prices.",
  ];
}

async function setup() {
  const ts = tailscaleCmd();
  if (!ts) return say("NOT READY: Tailscale isn't installed here. Get it from https://tailscale.com/download, sign in with the same account as the PC, then run this again.");
  const n = tailnetName(ts);
  if (n.error) return say(`NOT READY: ${n.error}`);
  if (!(await appPort()))
    return say("NOT READY: Quant Terminal isn't running here. Start it (node scripts/launch.js), then run this again. The sharing runs inside it.");

  if (!shareConfig()) {
    fs.mkdirSync(path.dirname(SHARE_FILE), { recursive: true });
    fs.writeFileSync(SHARE_FILE, JSON.stringify({ token: newShareToken(), port: RELAY_PORT, note: "Shares this computer's NinjaTrader with your other Quant Terminals (scripts/share-ninjatrader.js). Delete it, or run that script with off, to stop." }, null, 2));
  }
  if (!(await tellApp("POST"))) return say("NOT READY: Quant Terminal here didn't start the sharing. Update it (Settings > Updates), then run this again.");

  // HTTPS on this computer's Tailscale name, port 8443, for your devices only. --bg keeps it after restarts.
  const r = run(ts, ["serve", "--bg", `--https=${HTTPS_PORT}`, `http://127.0.0.1:${RELAY_PORT}`]);
  if (r.status !== 0)
    return say(`Tailscale needs one more step:\n${`${r.stdout || ""}${r.stderr || ""}`.trim()}\n\nDo what it says (it may ask you to allow HTTPS for your devices), then run this again.`);

  const chk = await relayCheck(shareConfig().token);
  say(
    "READY: this computer's NinjaTrader is shared with your other Quant Terminals.",
    chk.ninjatrader ? "NinjaTrader is answering here." : `NinjaTrader isn't answering here yet${chk.said ? ` (${chk.said})` : ""}: open it, with the Quant Terminal add-on on. Sharing starts by itself when it's open.`,
    "",
    ...codeLines(ts),
    "",
    "Quant Terminal has to be running here for the sharing to work (it starts it each time).",
  );
}

async function status() {
  const c = shareConfig();
  if (!c) return say("Not sharing. Run: node scripts/share-ninjatrader.js");
  const chk = await relayCheck(c.token);
  const ts = tailscaleCmd();
  say(
    chk.relay ? "Sharing: yes, Quant Terminal here is passing requests on." : "Sharing is set up, but Quant Terminal isn't running here, so nothing is passed on. Start it: node scripts/launch.js",
    chk.relay ? (chk.ninjatrader ? "NinjaTrader: answering." : `NinjaTrader: not answering${chk.said ? ` (${chk.said})` : ""}.`) : "",
    ts ? run(ts, ["serve", "status"]).stdout.trim() || "Tailscale isn't serving anything." : "Tailscale isn't installed here.",
  );
}

async function off() {
  const ts = tailscaleCmd();
  if (ts) run(ts, ["serve", `--https=${HTTPS_PORT}`, "off"]);
  fs.rmSync(SHARE_FILE, { force: true });
  await tellApp("DELETE");
  say("Stopped sharing this computer's NinjaTrader. Its code doesn't work any more; remove it on the PC in Settings > Live data.");
}

const cmd = process.argv[2] || "setup";
if (cmd === "setup") await setup();
else if (cmd === "code") {
  const ts = tailscaleCmd();
  const lines = ts && codeLines(ts);
  say(...(lines || ["Not sharing yet. Run: node scripts/share-ninjatrader.js"]));
} else if (cmd === "status") await status();
else if (cmd === "off") await off();
else {
  say("Use one of: setup, code, status, off   (for example: node scripts/share-ninjatrader.js)");
  process.exitCode = 1;
}
