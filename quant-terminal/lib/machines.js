// Your machines and their versions (Settings > Updates, on your PC): the PC, the laptop and the
// cloud copy (the public link). The PC takes a new version first, from GitHub or from an update
// file, and runs its tests; then it brings the machines you ticked to the same version itself:
//
// - the cloud copy as before (lib/autoupdate.js cloudFollow, scripts/cloud.js deploy, over
//   Tailscale's SSH);
// - the laptop straight from the PC, over its private link: only the changes it's missing, so it
//   works without GitHub. There it has to load, then the laptop restarts on it, and goes back by
//   itself if it won't start (update.receive, scripts/restart.js).
//
// A machine that's off or can't be reached waits: while one does, the PC looks for it once a minute
// (the cloud copy every 5, as its answers are Google data), and brings it along when it's back.
//
// It doesn't matter which page you start from. The laptop's Updates page asks the PC to do it, as the
// cloud copy's does, and shows the PC's list. With the PC off, the laptop installs it on itself and
// passes the version on once the PC is back (passOn): the PC tests it, installs it and brings the
// cloud copy along.
//
// What the laptop trusts: the key your copies share (peer.json) is on the cloud copy too, a server
// on the internet, so on its own it isn't enough to put a version on the laptop. The PC signs each
// one with a key that never leaves it (data/update-key.json); the laptop asks the PC itself for the
// matching public key once, over the PC's own private link, and from then on takes versions with
// that signature only. (Unlinking the laptop forgets it.) The other way it's the same: what the
// laptop asks of the PC (a file to install, the ticks) carries the laptop's own signature. Neither
// takes the cloud copy's address for the other's, whatever the cloud copy says.
import crypto from "node:crypto";
import path from "node:path";
import * as store from "./store.js";
import * as update from "./update.js";

const WATCH_MS = Number(process.env.QT_MACHINES_MS) || 60000;
const CLOUD_EVERY = 5; // looks at a cloud copy that's off: every 5th
const RETRY_MS = 6 * 3600000; // a laptop that refused a version isn't asked again before this, unless you press Update
const short = (sha) => (sha ? String(sha).slice(0, 7) : "");
const fail = (msg, status = 400) => Object.assign(new Error(msg), { status });

// ---------- the ticks, and what each machine last said ----------
const doc = () => store.read("machines", {}) || {};
const save = (patch) => store.write("machines", { ...doc(), ...patch });
// which version each last said it runs, for while it's off
const noteSeen = (id, sha) => doc().seen?.[id] !== sha && save({ seen: { ...doc().seen, [id]: sha } });
export const wanted = () => ({ laptop: doc().with?.laptop !== false, cloud: doc().with?.cloud !== false });
export function setWanted(w = {}) {
  const now = wanted();
  for (const id of ["laptop", "cloud"]) if (typeof w[id] === "boolean") now[id] = w[id];
  save({ with: now });
  return now;
}

// ---------- the signature ----------
const said = (sha, have, bundle) => Buffer.from(`quant-terminal update\n${sha}\n${have}\n${crypto.createHash("sha256").update(bundle).digest("hex")}`);
// The PC's own key, made the first time it's needed.
function keys() {
  const k = store.read("update-key", null);
  if (k?.private && k?.public) return k;
  const pair = crypto.generateKeyPairSync("ed25519", { publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
  const made = { public: pair.publicKey, private: pair.privateKey };
  store.write("update-key", made);
  return made;
}
export const publicKey = () => keys().public;
export const sign = (sha, have, bundle) => crypto.sign(null, said(sha, have, bundle), keys().private).toString("base64");
export function signedBy(key, { sha, have, bundle, signature }) {
  try {
    return crypto.verify(null, said(sha, have, bundle), key, Buffer.from(String(signature || ""), "base64"));
  } catch {
    return false;
  }
}

// A request the laptop makes of the PC, as text, so what's signed is exactly what's read.
const letter = (payload) => Buffer.from(`quant-terminal from the laptop\n${payload}`);

// The other one's public key (name: "pcKey" or "laptopKey" here), asked of it on its own private
// link once, then kept.
async function theirKey(name, { url, token, cloudUrl, fetch = globalThis.fetch }) {
  const kept = doc()[name];
  if (kept) return kept;
  if (!url || url === cloudUrl) return null;
  try {
    const r = await fetch(`${url}/api/peer/key`, { headers: { "x-qt": "1", "x-qt-peer": token, "x-qt-copy": name === "pcKey" ? "laptop" : "pc" }, signal: AbortSignal.timeout(8000) });
    const key = r.ok ? (await r.json()).key : null;
    if (typeof key !== "string" || crypto.createPublicKey(key).asymmetricKeyType !== "ed25519") return null;
    save({ [name]: key });
    return key;
  } catch {
    return null; // an older version there, or it's off: asked again later
  }
}

// ---------- on the laptop ----------
export const pcKey = (link) => theirKey("pcKey", link);
// Is the PC on, and does it take requests from the laptop? Its ping, or null.
export async function pcAnswers({ url, token, fetch = globalThis.fetch }) {
  if (!url) return null;
  try {
    const r = await fetch(`${url}/api/peer/ping`, { headers: { "x-qt": "1", "x-qt-peer": token, "x-qt-copy": "laptop" }, signal: AbortSignal.timeout(5000) });
    const j = r.ok ? await r.json() : null;
    if (j?.role !== "primary") return null;
    if (j.direct === 1) {
      const said = { auto: j.auto !== false, wanted: j.wanted !== false };
      if (JSON.stringify(doc().pcSaid) !== JSON.stringify(said)) save({ pcSaid: said });
    }
    return j;
  } catch {
    return null;
  }
}
// Your PC's switch for updates by themselves, and the laptop's tick there, as it last said them.
export const pcSaid = () => doc().pcSaid || { auto: true, wanted: true };
// Ask the PC for something the Updates page can do there: { status, body }. Throws if it's off.
export async function askPc(what, { url, token, fetch = globalThis.fetch }, timeout = 30000) {
  const payload = JSON.stringify(what);
  const signature = crypto.sign(null, letter(payload), keys().private).toString("base64");
  const r = await fetch(`${url}/api/peer/from-laptop`, {
    method: "POST",
    headers: { "x-qt": "1", "x-qt-peer": token, "x-qt-copy": "laptop", "Content-Type": "application/json" },
    body: JSON.stringify({ payload, signature }),
    signal: AbortSignal.timeout(timeout),
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
// Installed on the laptop by you while the PC was off: the PC gets it when it's back (passOn).
export const passLater = (sha) => save({ pass: { sha } });
export const passing = () => !!doc().pass;
// A version from the PC: signed by it, then in it goes. Returns what update.receive does.
export async function takeFromPc(body, link, receive = update.receive) {
  const { sha, have, signature } = body || {};
  const bundle = Buffer.from(String(body?.bundle || ""), "base64");
  const key = await pcKey(link);
  if (!key) throw fail("This laptop couldn't ask your PC for its key yet, so it can't tell whether this really comes from it. Try again with the PC on.", 409);
  if (!signedBy(key, { sha, have, bundle, signature })) throw fail("This laptop only takes versions from your PC, and this one isn't signed by it. (Set the PC up anew? Link the laptop again: Settings > Private links, on the PC.)", 403);
  return receive({ sha, bundle });
}

// ---------- on the PC ----------
// What the laptop asks (askPc), once it's plain that it's the laptop asking.
export async function fromLaptop(body, link) {
  const key = await theirKey("laptopKey", link);
  if (!key) throw fail("Your PC couldn't ask this laptop for its key yet. Try again in a minute.", 409);
  let ok = false;
  try {
    ok = typeof body?.payload === "string" && crypto.verify(null, letter(body.payload), key, Buffer.from(String(body.signature || ""), "base64"));
  } catch {
    /* not a signature */
  }
  if (!ok) throw fail("Your PC doesn't know this laptop's signature. (Set the laptop up anew? Link it again: Settings > Private links, on the PC.)", 403);
  return JSON.parse(body.payload);
}
// Before a laptop is linked (anew): the PC asks it for its key again.
export const forgetLaptopKey = () => doc().laptopKey && save({ laptopKey: undefined });

// Everything it uses can be swapped in tests.
export function machineKeeper({
  role = () => null,
  laptopUrl = () => null, // the laptop's private link, once it's linked
  token = () => "",
  current = () => update.current(),
  running = async () => null, // the version this process runs (looked up when it started)
  compare = (sha) => update.compare(sha),
  numberOf = (sha) => update.numberOf(sha),
  bundleFor = (have) => update.bundleFor(have),
  onGitHub = () => update.onGitHub(),
  wentBackFrom = () => update.undone(), // the version you pressed Go back on here
  pcLink = () => ({}), // on the laptop: { url, token, cloudUrl } of the PC
  cloudBuild = async () => undefined, // as in lib/autoupdate.js
  cloudFollow = async () => null,
  cloudGoing = () => false, // whether the cloud copy is being brought along this moment
  cloudLast = () => null, // how that last went: { sha, ok, at, text }
  tailscale = async () => ({ state: "connected", text: "" }),
  sees = async () => null, // what Tailscale here says about the laptop (lib/tailscale.js sees)
  addon = async () => null, // this computer's NinjaTrader add-on (lib/ntaddon.js report)
  notify = async () => {},
  fetch = globalThis.fetch,
  now = () => Date.now(),
  settle = 2500, // between looks at a laptop that's restarting
} = {}) {
  let going = null; // bringing the laptop along (one at a time)
  let step = "";
  let since = 0; // when it started on that

  const ask = (pathname, { body, timeout = 8000 } = {}) =>
    fetch(`${laptopUrl()}${pathname}`, {
      method: body ? "POST" : "GET",
      headers: { "x-qt": "1", "x-qt-peer": token(), "x-qt-copy": "pc", ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeout),
    });
  // Is the laptop on, and what does it run? { on, sha, direct (takes versions from the PC), previous }
  // Not on: what it answered instead (status), or what went wrong on the way (code): see unreached.
  async function laptop() {
    try {
      const r = await ask("/api/peer/ping");
      if (!r.ok) return { on: false, status: r.status };
      const j = await r.json();
      if (j.role !== "laptop") return { on: false, status: 403 };
      if (j.build) noteSeen("laptop", j.build);
      return { on: true, sha: j.build || null, direct: j.direct === 1, previous: j.previous || null, passing: j.passing === true, addon: j.addon || null };
    } catch (e) {
      return { on: false, code: String(e?.cause?.code || e?.name || "") };
    }
  }
  // Why the laptop can't be asked, as { text, fix } (fix: it's on, and something there or here needs
  // you). An answer of any kind means it's on, so "off" is only said when Tailscale says so too, or
  // can't tell.
  async function unreached({ status = 0, code = "" }) {
    if (status === 403) return { fix: true, text: "It's on, but it isn't linked to this PC (any more). Link it again: Settings > Private links, here on the PC." };
    if (status && ![502, 503, 504].includes(status)) return { fix: true, text: `It's on, but answers with an error (${status}). Restart Quant Terminal on the laptop.` };
    const host = new URL(laptopUrl()).hostname;
    const seen = await sees(host).catch(() => null);
    if (seen === "gone") return { fix: true, text: `Your Tailscale has no computer called "${host.split(".")[0]}" now: the laptop was renamed there, or taken out. Link it again: Settings > Private links, here on the PC.` };
    if (seen === "on" && code === "ENOTFOUND") return { fix: true, text: "It's on, but this PC can't look up its address. Here on the PC, click Tailscale's icon by the clock > Preferences, and tick Use Tailscale DNS settings." };
    if (status || seen === "on")
      return { fix: true, text: "It's on and its Tailscale is connected, but Quant Terminal there doesn't answer. Open Quant Terminal on the laptop: it puts its link right by itself within a few minutes. If it doesn't, link the laptop again: Settings > Private links, here on the PC." };
    return { fix: false, text: "It's off or asleep, or its Tailscale is disconnected." };
  }

  // Bring the laptop to this PC's version. force: you pressed Update, or it's just back.
  // Resolves { ok, text } when it tried, null when there was nothing to do.
  function followLaptop(force = false) {
    if (!going) since = now();
    going ??= bring(force).finally(() => {
      going = null;
      step = "";
    });
    return going;
  }
  async function bring(force) {
    if (role() !== "primary" || !laptopUrl() || !wanted().laptop) return null;
    const me = await current();
    const l = await laptop();
    if (!me || !l.on || l.sha === me.sha) return null;
    // just updated and not restarted yet: only a version that's proven to start here goes further
    const ran = await running();
    if (ran?.sha && ran.sha !== me.sha) return null;
    const last = doc().laptop;
    if (!force && last?.sha === me.sha && !last.ok && now() - new Date(last.at) < RETRY_MS) return null;
    const done = async (ok, text = "") => {
      save({ laptop: { sha: me.sha, ok, at: new Date(now()).toISOString(), text } });
      const saidBefore = last?.sha === me.sha && !last.ok && last.text === text;
      if (!ok && !saidBefore) await notify(`Your laptop didn't take ${update.nameOf(me)}: ${text}`).catch(() => {});
      return { ok, text };
    };
    const how = await compare(l.sha);
    // you pressed Go back here: the laptop goes back too, if that's the version it came from
    // (not a laptop that updated itself while this PC was off: that one is ahead)
    const back = how === "newer" && l.previous === me.sha && wentBackFrom() === l.sha;
    if (!back && how !== "older") return null; // the list says what it runs
    let r;
    try {
      if (back) {
        step = "going back to this version";
        r = await ask("/api/peer/update", { body: { action: "undo" }, timeout: 60000 });
      } else if (l.direct) {
        step = "getting it";
        const { sha, bundle } = await bundleFor(l.sha);
        r = await ask("/api/peer/install", { body: { sha, have: l.sha, bundle: bundle.toString("base64"), signature: sign(sha, l.sha, bundle) }, timeout: 4 * 60000 });
      } else {
        // a laptop on a version from before this: it can only be told to update itself from GitHub
        if (!force || !(await onGitHub())) return null;
        step = "getting it from GitHub and testing it (a few minutes)";
        r = await ask("/api/peer/update", { body: { action: "update" }, timeout: 15 * 60000 });
      }
    } catch {
      return done(false, "it stopped answering on the way. It's tried again when it's back.");
    }
    const j = await r.json().catch(() => ({}));
    if (r.status === 409 && /already running/i.test(j.error || "")) return null; // it's updating itself this minute
    if (!r.ok) return done(false, j.error || `it answered ${r.status}.`);
    step = "restarting";
    for (let i = 0; i < 60; i++) {
      await new Promise((ok) => setTimeout(ok, settle));
      const s = await laptop();
      if (s.on && s.sha && s.sha !== l.sha) return done(true);
    }
    return done(false, "it didn't start there, so the laptop went back to the version it had.");
  }

  // The button for the laptop's NinjaTrader add-on (lib/ntaddon.js): done there.
  async function laptopAddon() {
    if (!laptopUrl()) throw Object.assign(new Error("No laptop is linked."), { status: 409 });
    let r;
    try {
      r = await ask("/api/peer/update", { body: { action: "addon" }, timeout: 20000 });
    } catch {
      throw Object.assign(new Error("Your laptop isn't answering. Nothing was changed."), { status: 503 });
    }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || `Your laptop said ${r.status}.`), { status: r.status });
    return j;
  }

  // The list on the Updates page. Each: { id, name, short, number, state, text, want }. State:
  //   same      runs this PC's version          waiting   off or out of reach: it gets it when it's back
  //   behind    on, and can be brought along    working   being brought along now
  //   failed    didn't take it (text says why)  byhand    can't take it from here yet (text says what to do)
  //   newer     the laptop is ahead     other     it runs something this PC can't move
  // addon: its NinjaTrader add-on (lib/ntaddon.js report), null when it has none or isn't on.
  // fix: the laptop is on, and text says what to do there or here before the PC can reach it.
  async function list() {
    const me = await current();
    const ts = role() ? await tailscale() : null;
    const out = [{ id: "pc", name: "PC", short: me?.short || "", number: me?.number || null, state: "same", text: "", want: true, addon: await addon() }];
    const ran = (await running())?.sha || null; // (after an update, the page waits until it's the new one)
    if (role() !== "primary") return { list: out, tailscale: ts, running: ran };
    const want = wanted();
    const [l, c] = await Promise.all([laptopUrl() ? laptop() : null, cloudBuild()]);
    if (c) noteSeen("cloud", c);
    const seen = doc().seen || {};
    const cut = ts && ts.state !== "connected";
    const row = async (id, name, on, sha, { busy, last, byhand = "", off = null }) => {
      const how = sha ? await compare(sha) : "older";
      const r = { id, name, short: short(sha), number: sha ? await numberOf(sha) : null, want: want[id], on };
      if (busy) return { ...r, state: "working", text: busy };
      if (how === "same") return { ...r, state: "same", text: on ? "" : off?.fix ? off.text : "Off now.", ...(off?.fix ? { fix: true } : {}) };
      if (!on) return { ...r, state: "waiting", text: cut ? "Out of reach while Tailscale is disconnected here." : off?.text || "It's off.", ...(off?.fix ? { fix: true } : {}) };
      if (id === "laptop" && how === "newer" && !(l.previous === me?.sha && wentBackFrom() === l.sha))
        return { ...r, state: "newer", text: l.passing ? "Updated while the PC was off. The PC gets it from the laptop within a few minutes." : "Runs a newer version than the PC. The PC takes it with the next update from GitHub." };
      if (id === "laptop" && how === "unknown") return { ...r, state: "other", text: "Runs a version the PC doesn't have. Update the PC first; if that doesn't help, tell Claude." };
      if (byhand) return { ...r, state: "byhand", text: byhand };
      if (id === "cloud" && cut) return { ...r, state: "waiting", text: "Out of reach while Tailscale is disconnected here." };
      if (last && !last.ok && last.sha === me?.sha)
        return { ...r, state: "failed", text: /confirm it's you/.test(last.text) ? `${last.text} On this PC, run: node "${path.join(update.ROOT, "scripts", "cloud.js")}" deploy` : last.text };
      return { ...r, state: "behind", text: "" };
    };
    const secs = Math.round((now() - since) / 1000);
    const busyNow = going && step ? `${step}${secs >= 10 ? ` (${secs < 120 ? `${secs} seconds` : `${Math.floor(secs / 60)} minutes`} so far)` : ""}` : "";
    if (l) {
      const byhand = l.on && !l.direct && !(await onGitHub()) ? "It needs this version once by hand: run the update file there. (Or it takes it from GitHub by itself once it's there.) After that, this PC brings it along." : "";
      const off = l.on || cut ? null : await unreached(l);
      out.push({ ...(await row("laptop", "Laptop", l.on, l.sha || seen.laptop, { busy: busyNow, last: doc().laptop, byhand, off })), addon: l.addon || null });
    }
    out.push(await row("cloud", "Cloud copy (public link)", c !== undefined, c || seen.cloud, { busy: cloudGoing() ? "getting it (a minute or two)" : "", last: cloudLast() }));
    return { list: out, tailscale: ts, running: ran };
  }

  // On the laptop: the version you installed here while the PC was off, to the PC now that it's back.
  async function passOn() {
    const pass = doc().pass;
    if (!pass) return null;
    const me = await current();
    const ran = await running();
    if (!me || (ran?.sha && ran.sha !== me.sha)) return null; // not started on it yet
    const done = (text = "") => {
      save({ pass: undefined });
      return { ok: !text, text };
    };
    if (me.sha !== pass.sha) return done(); // it didn't start here, you went back, or the PC moved it on
    const link = { fetch, ...pcLink() };
    const pc = await pcAnswers(link);
    if (!pc || pc.direct !== 1 || !pc.build) return null; // off, or on a version from before this
    if ((await compare(pc.build)) !== "older") return done();
    let r;
    try {
      r = await askPc({ what: "file", text: update.fileText(await bundleFor(pc.build)) }, link, 2 * 60000);
      if (r.status === 200 && r.body.canUpdate) r = await askPc({ what: "install" }, link, 15 * 60000);
      else if (r.status === 200) r = { status: 409, body: { error: r.body.reason } };
    } catch {
      return null; // it went off again: next time
    }
    if (r.status === 200) return done();
    if (/already running/i.test(r.body.error || "")) return null;
    const text = r.body.error || `it answered ${r.status}.`;
    await notify(`Your PC didn't take ${update.nameOf(me)} from your laptop: ${text}`).catch(() => {});
    return done(text);
  }

  // Bring every ticked machine along now ("Update now" with nothing newer to install here).
  // Returns the ones it started on; the list shows how each is doing.
  async function bringAll() {
    const { list: rows } = await list();
    const go = rows.filter((r) => r.id !== "pc" && r.want && ["behind", "failed", "working"].includes(r.state)).map((r) => r.id);
    if (go.includes("laptop")) followLaptop(true).catch(() => {});
    if (go.includes("cloud")) cloudFollow(true).catch(() => {});
    return { go, waiting: rows.filter((r) => r.id !== "pc" && r.want && r.state === "waiting").map((r) => r.id) };
  }

  // One look at the machines that were off, or out of reach, when this PC's version changed.
  let was = { laptop: null, cloud: null, cut: false, n: 0 };
  async function look() {
    if (role() === "laptop") return void (await passOn());
    if (role() !== "primary") return;
    const me = await current();
    if (!me) return;
    const want = wanted();
    const seen = doc().seen || {};
    const lap = want.laptop && laptopUrl() && seen.laptop !== me.sha;
    const cloud = want.cloud && seen.cloud !== me.sha;
    if (!lap && !cloud) {
      was = { laptop: null, cloud: null, cut: false, n: 0 };
      return;
    }
    const cut = (await tailscale()).state !== "connected";
    const again = was.cut && !cut; // Tailscale is back on here
    if (lap) {
      const { on } = await laptop();
      if (on && (was.laptop === false || again)) await followLaptop(true);
      was.laptop = on;
    }
    if (cloud && !cut && (again || was.cloud === null || (was.cloud === false && was.n % CLOUD_EVERY === 0))) {
      const theirs = await cloudBuild();
      if (theirs) noteSeen("cloud", theirs);
      if (theirs !== undefined && theirs !== me.sha && (was.cloud === false || again)) await cloudFollow(true);
      was.cloud = theirs !== undefined;
    }
    was.cut = cut;
    was.n++;
  }

  let timer = null;
  return {
    list,
    laptop,
    followLaptop,
    laptopAddon,
    bringAll,
    look,
    passOn,
    start() {
      const loop = () => {
        timer = setTimeout(() => look().catch(() => {}).finally(loop), WATCH_MS);
        timer.unref?.();
      };
      loop();
    },
    stop: () => clearTimeout(timer),
  };
}
