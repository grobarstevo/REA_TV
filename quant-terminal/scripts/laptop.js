// Your laptop as a second private link (lib/peer.js): its own Quant Terminal, kept in step with your
// PC through the always-on cloud copy, which your devices open while the PC is off and the laptop
// is on. The PC and the laptop each read the other's NinjaTrader (lib/peer.js peerNinjaTraders), so
// both are live while you're logged in on either; and the same views, watchlists, alerts and sign-ins.
//
//   node scripts/laptop.js link QTLINK-…   link this laptop. The command, with its code, is on the
//                                          PC: Settings > Private links > Your laptop as a private link.
//   node scripts/laptop.js status          linked or not, and whether the cloud copy answers
//   node scripts/laptop.js off             unlink it: a Quant Terminal of its own again
//
// Run it on the laptop, with Quant Terminal running there and Tailscale signed in with the same
// account as the PC. The code holds the key between your copies: never paste it into a chat.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PEER_FILE } from "../lib/peer.js";
import { DATA_DIR } from "../lib/store.js";
import { remoteHosts } from "../lib/remote.js";
import { myPort } from "./local-key.js";
import { tidyOldSharing, oldSharingHere } from "./share-ninjatrader.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const LINKS_FILE = path.join(DATA_DIR, "peer-links.json");
const MACHINES_FILE = path.join(DATA_DIR, "machines.json");
const TS_URL = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net$/;
const LOCAL_URL = /^http:\/\/127\.0\.0\.1:\d{2,5}$/; // tests only (QT_PEER_ALLOW_LOCAL=1)
const okUrl = (u) => TS_URL.test(u) || (process.env.QT_PEER_ALLOW_LOCAL === "1" && LOCAL_URL.test(u));
const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};
// The PC this laptop took versions from (lib/machines.js): asked anew by the PC it's linked with now.
function forgetPcKey() {
  const m = readJson(MACHINES_FILE);
  if (!m?.pcKey) return;
  delete m.pcKey;
  fs.writeFileSync(MACHINES_FILE, JSON.stringify(m, null, 2));
}
const notReady = (text) => {
  console.log(`NOT READY: ${text}`);
  process.exitCode = 1;
};

// QTLINK-<base64url of { p: the cloud copy's address, t: the key }>
export function decode(code) {
  const m = /^QTLINK-([A-Za-z0-9_-]+)$/.exec(String(code || "").trim());
  if (!m) return null;
  try {
    const j = JSON.parse(Buffer.from(m[1], "base64url").toString("utf8"));
    const peer = String(j.p || "").toLowerCase().replace(/\/+$/, "");
    if (okUrl(peer) && typeof j.t === "string" && j.t.length >= 32 && /^[\x21-\x7e]+$/.test(j.t)) return { peer, token: j.t };
  } catch {
    /* not one of ours */
  }
  return null;
}

// This laptop's own private address, once Tailscale passes it to Quant Terminal (remote.js setup)
const selfUrl = () => (process.env.QT_PEER_ALLOW_LOCAL === "1" && process.env.QT_PEER_SELF) || (remoteHosts()[0] ? `https://${remoteHosts()[0]}` : null);

async function ping({ peer, token }, self) {
  try {
    const res = await fetch(`${peer}/api/peer/ping`, {
      headers: { "x-qt": "1", "x-qt-peer": token, "x-qt-copy": "laptop", ...(self ? { "x-qt-self": self } : {}) },
      signal: AbortSignal.timeout(10000),
    });
    if (res.status === 403) return { error: "the cloud copy didn't take that code. Copy the command again from your PC (Settings > Private links) and run it again." };
    if (!res.ok) return { error: `the cloud copy answered ${res.status}.` };
    const j = await res.json();
    if (j.role !== "standby") return { error: "that address isn't your cloud copy. Copy the command again from your PC (Settings > Private links)." };
    return { ok: true };
  } catch {
    return { error: "can't reach your cloud copy from this laptop. Check that Tailscale is on here, signed in with the same account as your PC, then run this again." };
  }
}

async function link(code) {
  const link = decode(code);
  if (!link) return notReady("that isn't a link code. On your PC: Settings > Private links > Your laptop as a private link, then Copy, and paste the whole command here.");
  const now = readJson(PEER_FILE);
  if (now?.role === "primary" || now?.role === "standby")
    return notReady(`this is your ${now.role === "primary" ? "PC" : "cloud copy"}, not the laptop. Run this on the laptop.`);
  if (!(await myPort({ timeout: 3000 }))) return notReady("Quant Terminal isn't running here. Start it (node scripts/launch.js), then run this again.");
  const first = await ping(link);
  if (first.error) return notReady(first.error);
  // its own private address on your tailnet (the same as remote.js setup); the tests give one instead
  if (!(process.env.QT_PEER_ALLOW_LOCAL === "1" && process.env.QT_PEER_SELF)) {
    const r = spawnSync(process.execPath, [path.join(root, "scripts", "remote.js"), "setup"], { encoding: "utf8", env: process.env });
    const said = `${r.stdout || ""}${r.stderr || ""}`.trim();
    if (r.status !== 0 || !/^READY/m.test(said)) {
      console.log(said);
      process.exitCode = 1;
      return;
    }
  }
  const self = selfUrl();
  fs.mkdirSync(path.dirname(PEER_FILE), { recursive: true });
  fs.writeFileSync(PEER_FILE, `${JSON.stringify({ role: "laptop", peer: link.peer, token: link.token }, null, 2)}\n`, { mode: 0o600 });
  forgetPcKey();
  await ping(link, self); // the cloud copy learns where the laptop is now, and tells the PC
  // the running app takes your PC's workspace and sign-ins within a few seconds (lib/peer.js join)
  // the old QTNT- sharing, if it was set up here, isn't needed any more (the PC reads this one directly)
  const tidied = tidyOldSharing({ tailscale: !(process.env.QT_PEER_ALLOW_LOCAL === "1" && process.env.QT_PEER_SELF) });
  let joined = false;
  for (let i = 0; i < 40 && !joined; i++) {
    joined = readJson(LINKS_FILE)?.joined === link.peer;
    if (!joined) await new Promise((res) => setTimeout(res, 500));
  }
  console.log(
    [
      "READY. This laptop is a private link too:",
      `  ${self}`,
      joined
        ? "It now has your PC's views, watchlists, alerts and sign-ins (sign in with the same name and password as on the PC)."
        : "It takes your PC's views, watchlists, alerts and sign-ins within a few minutes.",
      "Your devices open your PC's link while it's on, this laptop's while the PC is off and the laptop is on, and the public link otherwise.",
      "Live futures here and on the PC come from whichever of the two has NinjaTrader logged in. Alerts keep coming from the PC or the cloud copy, not from here.",
      ...(tidied ? [tidied] : []),
      "To undo: node scripts/laptop.js off",
    ].join("\n"),
  );
}

async function status() {
  const c = readJson(PEER_FILE);
  if (c?.role !== "laptop") return console.log(c?.role ? `This is your ${c.role === "primary" ? "PC" : "cloud copy"}, not a linked laptop.` : "Not linked. On your PC: Settings > Private links > Your laptop as a private link.");
  const self = selfUrl();
  console.log(`Linked to your cloud copy at ${c.peer}.`);
  console.log(self ? `This laptop's private link: ${self}` : "No private link here yet: run node scripts/remote.js setup");
  const p = await ping(c, self);
  console.log(p.ok ? "The cloud copy answers." : `The cloud copy isn't answering: ${p.error}`);
  const l = readJson(LINKS_FILE) || {};
  console.log(l.joined === c.peer ? "Your PC's workspace and sign-ins are here, and keep in step." : "Waiting to take your PC's workspace (Quant Terminal running here does it).");
  if (oldSharingHere()) console.log("The old QTNT- sharing is still set up here; it isn't needed. Turn it off: node scripts/share-ninjatrader.js off");
}

function off() {
  const c = readJson(PEER_FILE);
  if (c?.role !== "laptop") return console.log(c?.role ? `This is your ${c.role === "primary" ? "PC" : "cloud copy"}: nothing to undo here.` : "Not linked: nothing to undo.");
  fs.unlinkSync(PEER_FILE);
  forgetPcKey();
  const l = readJson(LINKS_FILE);
  if (l) {
    delete l.joined;
    delete l.pc;
    fs.writeFileSync(LINKS_FILE, JSON.stringify(l, null, 2));
  }
  console.log("Unlinked. This laptop is a Quant Terminal of its own again, and your devices no longer switch to it.");
  console.log("Its Tailscale address still opens it from your own devices. To stop that too: node scripts/remote.js off");
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const cmd = process.argv[2];
  if (cmd === "link") await link(process.argv[3]);
  else if (cmd === "status") await status();
  else if (cmd === "off") off();
  else {
    console.log("Use one of: link QTLINK-…, status, off   (the link command, with its code, is on your PC: Settings > Private links)");
    process.exitCode = cmd ? 1 : 0;
  }
}
