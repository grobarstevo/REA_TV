// Tailscale on this computer: whether it's connected, in words, and connecting it again.
//
// Tailscale's icon can sit by the clock while its connection is off ("Tailscale is stopped"), and on
// Windows it works for one Windows account at a time: to a Quant Terminal running as another
// account it refuses to answer. Neither is "Tailscale isn't running", so each is said as it is.
// While it's off, your phone can't open this computer's private link, and versions can't reach your
// other machines.
import { execFile, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";

const places = () => [...(process.env.QT_TAILSCALE ? [process.env.QT_TAILSCALE] : []), "tailscale", "C:\\Program Files\\Tailscale\\tailscale.exe", "/Applications/Tailscale.app/Contents/MacOS/Tailscale"];
const maybe = (c) => !(c.includes("\\") || c.includes("/")) || fs.existsSync(c);

// Its command line: on the PATH, or where the Windows and Mac apps put it. Null when it isn't
// installed. (For the scripts, which wait on each step.)
export function tailscaleCmd() {
  for (const c of places()) {
    if (!maybe(c)) continue;
    const r = spawnSync(c, ["version"], { encoding: "utf8", windowsHide: true, timeout: 20000 });
    if (!r.error && r.status === 0) return c;
  }
  return null;
}

// What `tailscale status --json` said, as { state, text, data }:
//   connected   text is ""
//   off         switched off in its own menu ("Disconnect"), or by another program
//   signin      signed out: only you can sign it in
//   account     in use by another Windows account than the one Quant Terminal runs as
//   starting    on its way
//   unknown     anything else, in its own words
export function readStatus({ status = 0, stdout = "", stderr = "" } = {}) {
  let j = null;
  try {
    j = JSON.parse(stdout);
  } catch {
    /* it said something else */
  }
  const said = `${stderr}\n${j ? "" : stdout}`.trim();
  const who = /in use by (?:[^\\\s,]+\\)?([^\s,]+)/i.exec(said)?.[1];
  const b = j?.BackendState || "";
  if (who || b === "InUseOtherUser") {
    const me = os.userInfo().username;
    return { state: "account", data: j, text: `Tailscale on this computer is in use by ${who ? `the Windows account "${who}"` : "another Windows account"}, and Quant Terminal runs as "${me}", so it won't answer it. Close Quant Terminal and start it from ${who ? `"${who}"` : "the account Tailscale runs in"} (a normal window, not one opened as administrator).` };
  }
  if (b === "Running" || (j?.Self && !b)) return { state: "connected", data: j, text: "" };
  if (b === "Stopped" || /tailscale is stopped/i.test(said)) return { state: "off", data: j, text: "Tailscale is disconnected on this computer. Its icon can still be there by the clock: click it and choose Connect." };
  if (/^Needs/.test(b) || /logged out|needs? login/i.test(said)) return { state: "signin", data: j, text: "Tailscale is signed out on this computer. Click its icon by the clock and sign in." };
  if (b === "Starting" || b === "NoState") return { state: "starting", data: j, text: "Tailscale is still starting on this computer. Give it a minute." };
  const last = said.replace(/https?:\/\/\S+/g, "").split("\n").map((l) => l.trim()).filter(Boolean).at(-1) || ""; // (never a sign-in link)
  return { state: "unknown", data: j, text: `Tailscale doesn't answer Quant Terminal on this computer${last ? ` (it says: ${last.slice(0, 200)})` : status ? ` (error ${status})` : ""}. Is it open and signed in?` };
}
export const MISSING = { state: "missing", data: null, text: "Tailscale isn't installed on this computer (https://tailscale.com/download)." };

// The same for the scripts, waiting for the answer.
export function statusSync(cmd) {
  const r = spawnSync(cmd, ["status", "--json"], { encoding: "utf8", windowsHide: true, timeout: 30000, maxBuffer: 16e6 });
  return r.error?.code === "ENOENT" ? MISSING : readStatus(r);
}

// For the running app, which mustn't wait on it: at most one look at a time, kept 20 seconds.
const exec = (cmd, args, timeout) =>
  new Promise((resolve) =>
    execFile(cmd, args, { encoding: "utf8", windowsHide: true, timeout, maxBuffer: 16e6 }, (error, stdout, stderr) => resolve({ error, status: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr })),
  );
let found = null;
async function command() {
  if (found) return found;
  for (const c of places()) {
    if (!maybe(c)) continue;
    if (!(await exec(c, ["version"], 20000)).error) return (found = c);
  }
  return null;
}
const KEEP_MS = 20000;
let last = { at: 0, value: null, peers: null, self: "" };
let looking = null;
export function state({ fresh = false } = {}) {
  if (!fresh && last.value && Date.now() - last.at < KEEP_MS) return Promise.resolve(last.value);
  looking ??= (async () => {
    const cmd = await command();
    const { state, text, data } = cmd ? readStatus(await exec(cmd, ["status", "--json"], 15000)) : MISSING;
    last = { at: Date.now(), value: { state, text }, peers: data?.Peer || null, self: String(data?.Self?.DNSName || "").replace(/\.$/, "").toLowerCase() };
    return last.value;
  })().finally(() => (looking = null));
  return looking;
}

// What Tailscale here says about another of your computers (laptop.tail1234.ts.net): "on" when its
// Tailscale is connected, "off" when it isn't, "gone" when there's none by that name (renamed, or
// taken out), null when Tailscale here can't tell.
export function peerState(peers, host) {
  if (!host || !Object.keys(peers || {}).length) return null; // (just connected: its list isn't there yet)
  const it = Object.values(peers).find((p) => String(p?.DNSName || "").replace(/\.$/, "").toLowerCase() === host.toLowerCase());
  return !it ? "gone" : typeof it.Online === "boolean" ? (it.Online ? "on" : "off") : null;
}
export async function sees(host) {
  const { state: now } = await state();
  return now === "connected" ? peerState(last.peers, host) : null;
}

// ---------- this computer's private link ----------
// Tailscale passes this computer's own address (https://laptop.tail1234.ts.net) on to Quant Terminal
// here; scripts/remote.js setup asks it to. If it forgets that, or still passes it to a port Quant
// Terminal was on before, your other machines get no answer although all of it is running.
// Quant Terminal's own ports: 3777 and the next 20, or those around the one it was given (server.js)
const ours = (p, port) => (p >= 3777 && p <= 3797) || Math.abs(p - port) <= 20;

// What `tailscale serve status --json` says about it: "ok", "missing", "moved" (it goes to another of
// Quant Terminal's ports: { state, port }), or "other" (something else you put there, or an answer
// this doesn't know: left alone).
export function linkState(text, { host, port }) {
  let j;
  try {
    j = JSON.parse(String(text).trim() || "{}") || {};
  } catch {
    return { state: "other" };
  }
  const at = j.Web?.[`${host}:443`]?.Handlers?.["/"];
  if (!at) return { state: j.TCP?.["443"]?.TCPForward ? "other" : "missing" };
  const to = Number(/^(?:https?:\/\/)?(?:127\.0\.0\.1|localhost):(\d+)\/?$/i.exec(at.Proxy || "")?.[1]);
  if (to === port) return { state: "ok" };
  return to && ours(to, port) ? { state: "moved", port: to } : { state: "other" };
}

// Looks at it every couple of minutes, and puts it right. Only a private link you set up (on), never
// the public one, and never while another Quant Terminal answers at the port it goes to.
export function linkKeeper({
  port,
  on = () => false,
  hosts = () => [],
  setHosts = () => {},
  look = async () => ({ ...(await state({ fresh: true })), self: last.self }),
  ask = async (args, timeout) => exec(await command(), args, timeout),
  answers = async (p) => fetch(`http://127.0.0.1:${p}/api/health`, { signal: AbortSignal.timeout(3000) }).then(() => true, () => false),
  say = (t) => console.log(`  ${t}`),
  every = 2 * 60000,
  now = () => Date.now(),
} = {}) {
  let wait = 0; // not again before this, after Tailscale refused
  // Resolves what it did, in words, or null when there was nothing to do.
  async function check() {
    if (!on() || now() < wait) return null;
    const ts = await look();
    if (ts.state !== "connected" || !ts.self?.endsWith(".ts.net")) return null;
    const r = await ask(["serve", "status", "--json"], 15000);
    if (r.status) return null;
    const is = linkState(r.stdout, { host: ts.self, port });
    if (is.state === "other" || (is.state === "moved" && (await answers(is.port)))) return null;
    const renamed = hosts()[0] !== ts.self;
    if (is.state === "ok" && !renamed) return null;
    if (renamed) setHosts([ts.self]); // the app only answers to names it knows
    if (is.state !== "ok" && (await ask(["serve", "--bg", String(port)], 25000)).status) {
      wait = now() + 3600000;
      say("This computer's private link isn't working, and Tailscale didn't take it again. Run: node scripts/remote.js setup");
      return null;
    }
    const did = `This computer's private link was put right by itself: ${is.state === "missing" ? "Tailscale had forgotten it" : is.state === "moved" ? `it went to port ${is.port}, and Quant Terminal is on ${port}` : "this computer has another name in Tailscale now"}.`;
    say(did);
    return did;
  }
  return {
    check,
    start(soon = 5000) {
      const loop = () => check().catch(() => {}).finally(() => setTimeout(loop, every).unref?.());
      setTimeout(loop, soon).unref?.();
    },
  };
}

// "Reconnect" on the Updates page: Tailscale's own Connect. Plain `up` with nothing else, which
// keeps its settings as they are. Signed out, it would wait for a sign-in only you can do, so it's
// given 25 seconds.
export async function reconnect({ tries = 10, gap = 1500 } = {}) {
  const now = await state({ fresh: true });
  if (now.state === "connected" || now.state === "missing" || now.state === "signin" || now.state === "account") return now;
  await exec(await command(), ["up"], 25000);
  let s = now;
  for (let i = 0; i < tries; i++) {
    s = await state({ fresh: true });
    if (s.state === "connected" || s.state === "signin") break;
    await new Promise((r) => setTimeout(r, gap));
  }
  return s;
}
