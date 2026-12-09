// Open Quant Terminal from your phone or laptop, anywhere, through Tailscale (a free app that links
// your own devices privately). This computer keeps running Quant Terminal and NinjaTrader; your
// other devices see the same screen, live data included.
//
//   node scripts/remote.js setup     your own devices only (they run Tailscale too)
//   node scripts/remote.js public    the public link: friends open the same address in any browser,
//                                    with nothing to install (Tailscale Funnel), and sign in with the
//                                    profile you made them. Only this PC runs Tailscale.
//   node scripts/remote.js private   public link off; your own devices keep working
//   node scripts/remote.js status    what's shared, and how
//   node scripts/remote.js off       stop sharing it at all
//
// Needs Tailscale installed and signed in on this computer (https://tailscale.com/download), and
// Quant Terminal running (node scripts/launch.js).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { remoteHosts, remotePublic, setRemoteHosts } from "../lib/remote.js";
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

async function setup({ open = false } = {}) {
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
  // Off first, so a public link never stays on by mistake (and "setup" after "public" closes it).
  if (!open) run(ts, ["funnel", "--https=443", "off"]);
  // The app's names first: everything through the public link signs in (server.js), and the app
  // only answers names it knows.
  setRemoteHosts([name], { public: open });
  // HTTPS on your Tailscale name, passed to the app on this computer; with Funnel, for anyone on
  // the internet too. --bg keeps it after restarts.
  const r = run(ts, [open ? "funnel" : "serve", "--bg", String(port)]);
  const said = `${r.stdout || ""}${r.stderr || ""}`.trim();
  if (r.status !== 0) {
    if (open) setRemoteHosts([name]); // not public after all
    console.log(
      `Tailscale needs one more step:\n${said}\n\nDo what it says (${open ? "the first time, it asks you to allow Funnel for this PC: open its link and say yes" : "it may ask you to allow HTTPS for your devices"}), then run this again.`,
    );
    process.exitCode = 1;
    return;
  }
  if (open)
    return console.log(
      [
        "READY. Your public link is on:",
        `  https://${name}`,
        "Send it to the people you added (Settings > People and sign-in), with their name and password.",
        "They open it in any browser, phone or computer, with nothing to install, and sign in.",
        "Anyone can open the sign-in page; only people you add get in, with delayed futures (your NinjaTrader data stays yours).",
        "Your own devices sign in once too. To close it again: node scripts/remote.js private",
      ].join("\n"),
    );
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
  const links = hosts.map((h) => `https://${h}`).join(", ");
  console.log(!hosts.length ? "Remote access is off." : remotePublic() ? `Public link on: anyone can open ${links} and sign in.` : `Quant Terminal answers your own Tailscale devices at: ${links} (public link off).`);
  const ts = tailscaleCmd();
  if (ts) console.log(run(ts, ["funnel", "status"]).stdout.trim() || run(ts, ["serve", "status"]).stdout.trim() || "Tailscale isn't serving anything.");
  else console.log("Tailscale isn't installed on this computer.");
}

function off() {
  const ts = tailscaleCmd();
  if (ts) {
    run(ts, ["funnel", "--https=443", "off"]);
    run(ts, ["serve", "--https=443", "off"]);
  }
  setRemoteHosts([]);
  console.log("Remote access is off. Quant Terminal only answers this computer again.");
}

const cmd = process.argv[2];
if (cmd === "setup" || cmd === "private") await setup();
else if (cmd === "public") await setup({ open: true });
else if (cmd === "status") status();
else if (cmd === "off") off();
else {
  console.log("Use one of: setup, public, private, status, off   (for example: node scripts/remote.js public)");
  process.exitCode = cmd ? 1 : 0;
}
