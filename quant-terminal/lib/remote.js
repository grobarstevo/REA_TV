// Remote access through Tailscale: open Quant Terminal from your phone or laptop, wherever you are,
// on your own private Tailscale network. The app keeps listening on this computer only (127.0.0.1);
// `tailscale serve` passes your devices' requests to it over HTTPS. Nothing is open to the internet.
//
// data/remote.json lists the Tailscale names the app answers to, for example
//   { "hosts": ["trading-pc.tail1234.ts.net"] }
// `node scripts/remote.js setup` writes it. Only Tailscale names (ending in .ts.net) are accepted.
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./store.js";

export const REMOTE_FILE = path.join(DATA_DIR, "remote.json");
const TS_NAME = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net$/;

let memo = { mtime: -1, hosts: [] };
export function remoteHosts() {
  let st;
  try {
    st = fs.statSync(REMOTE_FILE);
  } catch {
    return [];
  }
  if (st.mtimeMs !== memo.mtime) {
    let hosts = [];
    try {
      const j = JSON.parse(fs.readFileSync(REMOTE_FILE, "utf8")) || {};
      hosts = (Array.isArray(j.hosts) ? j.hosts : [])
        .map((h) => String(h).trim().toLowerCase().replace(/\.$/, ""))
        .filter((h) => TS_NAME.test(h));
    } catch (e) {
      console.error(`data/remote.json isn't valid JSON, so remote access is off: ${e.message}`);
    }
    memo = { mtime: st.mtimeMs, hosts };
  }
  return memo.hosts;
}

export function setRemoteHosts(hosts) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(REMOTE_FILE, `${JSON.stringify({ hosts }, null, 2)}\n`);
  return remoteHosts();
}
