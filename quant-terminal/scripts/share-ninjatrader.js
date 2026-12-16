#!/usr/bin/env node
// Sharing NinjaTrader with a QTNT- code is gone: your linked computers (scripts/laptop.js link)
// read each other's NinjaTrader through their own private links, and the cloud copy reads both.
// This only turns off what the old sharing set up on this computer, if it's still there: port 8443
// on its Tailscale name, and data/share-ninjatrader.json. scripts/laptop.js link does the same.
//
//   node scripts/share-ninjatrader.js off
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DATA_DIR } from "../lib/store.js";

export const OLD_SHARE_FILE = path.join(DATA_DIR, "share-ninjatrader.json");
const OLD_HTTPS_PORT = 8443;

function tailscaleCmd() {
  for (const c of ["tailscale", "C:\\Program Files\\Tailscale\\tailscale.exe", "/Applications/Tailscale.app/Contents/MacOS/Tailscale"]) {
    if ((c.includes("\\") || c.includes("/")) && !fs.existsSync(c)) continue;
    const r = spawnSync(c, ["version"], { encoding: "utf8" });
    if (!r.error && r.status === 0) return c;
  }
  return null;
}

// Whether the old sharing was set up here.
export const oldSharingHere = () => fs.existsSync(OLD_SHARE_FILE);

// Turn it off. Returns what it did, in words; nothing when there was nothing to do.
export function tidyOldSharing({ tailscale = true } = {}) {
  if (!oldSharingHere()) return "";
  const ts = tailscale ? tailscaleCmd() : null;
  if (ts) spawnSync(ts, ["serve", `--https=${OLD_HTTPS_PORT}`, "off"], { encoding: "utf8" });
  fs.rmSync(OLD_SHARE_FILE, { force: true });
  return `Turned off the old NinjaTrader sharing here (the QTNT- code${ts ? ` and Tailscale's port ${OLD_HTTPS_PORT}` : ""}): linked computers don't need it.`;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const done = tidyOldSharing();
  console.log(
    done ||
      "Nothing to turn off: the old NinjaTrader sharing isn't set up here.",
    "\nSharing with QTNT- codes is gone. Link the laptop instead (on your PC: Settings > Private links): the PC and the laptop then read each other's NinjaTrader, and the cloud copy reads both.",
  );
}
