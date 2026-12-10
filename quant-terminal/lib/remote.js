// Remote access through Tailscale: open Quant Terminal from your phone or laptop, wherever you are,
// on your own private Tailscale network (`tailscale serve` passes your devices' requests to it over
// HTTPS). With the public link on (Tailscale Funnel), the same address opens for anyone on the
// internet, so friends need nothing installed: they get the sign-in page, and only people you add
// get in (server.js makes every request through it sign in).
//
// data/remote.json lists the Tailscale names the app answers to, and whether the public link is on:
//   { "hosts": ["trading-pc.tail1234.ts.net"], "public": true }
// `node scripts/remote.js setup` / `public` write it. Only Tailscale names (ending in .ts.net) count.
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR, mayHaveChanged } from "./store.js";

export const REMOTE_FILE = path.join(DATA_DIR, "remote.json");
const TS_NAME = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net$/;

let memo = { mtime: -1, hosts: [], public: false };
function read() {
  let st;
  try {
    st = fs.statSync(REMOTE_FILE);
  } catch {
    return { hosts: [], public: false };
  }
  if (mayHaveChanged(st, memo)) {
    let hosts = [];
    let pub = false;
    try {
      const j = JSON.parse(fs.readFileSync(REMOTE_FILE, "utf8")) || {};
      hosts = (Array.isArray(j.hosts) ? j.hosts : [])
        .map((h) => String(h).trim().toLowerCase().replace(/\.$/, ""))
        .filter((h) => TS_NAME.test(h));
      pub = j.public === true;
    } catch (e) {
      console.error(`data/remote.json isn't valid JSON, so remote access is off: ${e.message}`);
    }
    memo = { mtime: st.mtimeMs, size: st.size, hosts, public: pub && hosts.length > 0 };
  }
  return memo;
}
export const remoteHosts = () => read().hosts;
// Whether the public link (Tailscale Funnel) is on: the address above opens for anyone.
export const remotePublic = () => read().public;

export function setRemoteHosts(hosts, { public: pub = false } = {}) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(REMOTE_FILE, `${JSON.stringify({ hosts, ...(pub ? { public: true } : {}) }, null, 2)}\n`);
  return remoteHosts();
}
