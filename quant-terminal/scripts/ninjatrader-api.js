// Does my NinjaTrader account's API give live CME data, with no bridge and no NinjaTrader running?
//
//   node scripts/ninjatrader-api.js test          NQ's front month
//   node scripts/ninjatrader-api.js test ES       another index future's front month (ES, YM, RTY, MNQ, MES)
//   node scripts/ninjatrader-api.js test GCG7     an exact contract (gold, February 2027)
//
// Run it yourself in a terminal window: it asks for your NinjaTrader username, password and API
// key there. They go only to NinjaTrader's API, over HTTPS, and are never saved, printed or sent
// anywhere else. Never paste them into a chat.
//
// It signs in once, then checks the three things Quant Terminal would need:
//   1. a live price (md/subscribeQuote)
//   2. the order book, Level 2 (md/subscribeDOM)
//   3. chart bars (md/getChart, the last 10 one-minute bars)
// and says in plain words what worked. It never retries a failed sign-in in a loop: NinjaTrader
// locks API sign-ins for about an hour after too many tries.
//
// Notes on the API: docs/ninjatrader-api-notes.md (in the project folder above this one).
import crypto from "node:crypto";
import os from "node:os";
import readline from "node:readline";
import { frontContract } from "../lib/feeds.js";

const REST = process.env.QT_TV_REST || "https://live.tradovateapi.com/v1";
const MD = process.env.QT_TV_MD || "wss://md.tradovateapi.com/v1/websocket";
const WAIT_MS = Number(process.env.QT_TV_WAIT_MS) || 15000;
const INDEX_ROOTS = ["NQ", "ES", "YM", "RTY", "MNQ", "MES", "MYM", "M2K"];

const say = (s = "") => console.log(s);
const stop = (msg) => {
  say(`\n${msg}`);
  process.exit(1);
};

// Typed answers. The password is not shown while typing. When the answers are piped in (the
// tests do), they're read one per line.
let piped = null;
async function ask(question, { hidden = false } = {}) {
  if (!process.stdin.isTTY) {
    if (!piped) {
      const lines = [];
      for await (const line of readline.createInterface({ input: process.stdin })) lines.push(line);
      piped = lines;
    }
    process.stdout.write(`${question}\n`);
    return piped.shift() ?? "";
  }
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      // write the question, but not the characters typed after it
      rl._writeToOutput = (s) => {
        if (s.includes(question)) rl.output.write(question);
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolve(answer);
    });
  });
}

function contractFor(arg) {
  const a = String(arg || "NQ").toUpperCase();
  if (/^[A-Z0-9]{1,4}[FGHJKMNQUVXZ]\d$/.test(a) && !INDEX_ROOTS.includes(a)) return a;
  if (INDEX_ROOTS.includes(a)) return frontContract(a);
  stop(`"${arg}" isn't a symbol this test knows. Use NQ, ES, YM or RTY, or an exact contract like GCG7.`);
}

// One fixed name for this computer, so NinjaTrader sees the same device each time.
const deviceId = () =>
  `quant-terminal-${crypto.createHash("sha256").update(`${os.hostname()}|${os.userInfo().username}`).digest("hex").slice(0, 24)}`;

async function signIn(creds) {
  const body = { ...creds, appVersion: "1.0", deviceId: deviceId() };
  const post = async (extra = {}) => {
    const res = await fetch(`${REST}/auth/accesstokenrequest`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ ...body, ...extra }),
      signal: AbortSignal.timeout(20000),
    });
    let j = {};
    try {
      j = await res.json();
    } catch {
      /* not JSON */
    }
    return { status: res.status, j };
  };
  let r;
  try {
    r = await post();
    // NinjaTrader can ask a new sign-in to wait a few seconds first. That's a single wait it asks
    // for by name, not a retry of a wrong password.
    if (r.j["p-ticket"] && !r.j["p-captcha"] && !r.j.accessToken) {
      const wait = Math.min(Number(r.j["p-time"]) || 5, 120);
      say(`NinjaTrader asks to wait ${wait} seconds before signing in. Waiting...`);
      await new Promise((ok) => setTimeout(ok, wait * 1000));
      r = await post({ "p-ticket": r.j["p-ticket"] });
    }
  } catch (e) {
    stop(`Couldn't reach NinjaTrader's API (${e.name === "TimeoutError" ? "no answer in 20 seconds" : e.message}). Check the internet connection, then try again.`);
  }
  const j = r.j;
  if (j["p-captcha"])
    stop("NinjaTrader has paused API sign-ins for this account after too many tries (it wants a captcha). Wait about an hour, then try once more. Don't run this again before then.");
  if (!j.accessToken) {
    const why = j.errorText || (r.status === 401 ? "the username, password or API key wasn't accepted" : `NinjaTrader answered ${r.status}`);
    stop(`Sign-in didn't work: ${why}.\nCheck each one carefully before trying again: a few wrong tries lock API sign-ins for about an hour.`);
  }
  return j;
}

// NinjaTrader's market-data socket: frames are "o" (open), "h" (heartbeat), "a[...]" (messages)
// and "c[...]" (closing). Requests are "endpoint\nid\n\nbody". It wants "[]" every 2.5 seconds.
function marketData(token) {
  if (typeof WebSocket !== "function") stop(`This Node.js (${process.version}) has no WebSocket. Install the current Node.js LTS from nodejs.org, then run this again.`);
  const ws = new WebSocket(MD);
  let nextId = 1;
  const waiting = new Map();
  const listeners = new Set();
  let closedWhy = null;
  const beat = setInterval(() => ws.readyState === 1 && ws.send("[]"), 2500);
  const opened = new Promise((resolve, reject) => {
    ws.onerror = () => reject(new Error("the market-data connection failed"));
    ws.onclose = (e) => {
      clearInterval(beat);
      closedWhy ||= e.reason || `closed (${e.code})`;
      reject(new Error(closedWhy));
      for (const [, w] of waiting) w.reject(new Error(closedWhy));
    };
    ws.onmessage = (ev) => {
      const s = String(ev.data);
      if (s === "o") return resolve();
      if (s[0] === "c") {
        try {
          closedWhy = JSON.parse(s.slice(1))[1];
        } catch {
          closedWhy = s;
        }
        return;
      }
      if (s[0] !== "a") return;
      let items = [];
      try {
        items = JSON.parse(s.slice(1));
      } catch {
        return;
      }
      for (const m of items) {
        if (m.i != null && waiting.has(m.i)) {
          waiting.get(m.i).resolve(m);
          waiting.delete(m.i);
        } else if (m.e === "shutdown") closedWhy = m.d?.reasonCode || m.d?.reason || "shutdown";
        else if (m.e) for (const f of listeners) f(m);
      }
    };
  });
  const request = (endpoint, body = "") => {
    if (closedWhy) return Promise.reject(new Error(closedWhy)); // NinjaTrader has shut this connection
    const id = ++nextId;
    const reply = new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      setTimeout(() => waiting.has(id) && (waiting.delete(id), resolve({ s: 0, timeout: true })), WAIT_MS);
    });
    ws.send(`${endpoint}\n${id}\n\n${typeof body === "string" ? body : JSON.stringify(body)}`);
    return reply;
  };
  // the first event that `match` accepts, or null after WAIT_MS
  const until = (match) =>
    new Promise((resolve) => {
      const f = (m) => {
        const v = match(m);
        if (v) {
          listeners.delete(f);
          clearTimeout(t);
          resolve(v);
        }
      };
      const t = setTimeout(() => (listeners.delete(f), resolve(null)), WAIT_MS);
      listeners.add(f);
    });
  return {
    async open() {
      await opened;
      const id = 1;
      const reply = new Promise((resolve) => waiting.set(id, { resolve, reject: resolve }));
      ws.send(`authorize\n${id}\n\n${token}`);
      return Promise.race([reply, new Promise((r) => setTimeout(() => r({ s: 0, timeout: true }), WAIT_MS))]);
    },
    request,
    until,
    why: () => closedWhy,
    close() {
      clearInterval(beat);
      try {
        ws.close();
      } catch {
        /* already closed */
      }
    },
  };
}

const num = (x) => (Number.isFinite(x) ? x.toLocaleString("en-US", { maximumFractionDigits: 6 }) : "—");

async function test(arg) {
  const symbol = contractFor(arg);
  say("Live data through my NinjaTrader account's API: a test, no bridge.");
  say("");
  say("Before you start:");
  say("- Do this when you're not trading. NinjaTrader allows only so many sign-ins and one");
  say("  market-data connection at a time, so this test might briefly sign out NinjaTrader on");
  say("  this PC, or LockoutSync. Note whether either one drops while it runs.");
  say("- Your username, password and API key are typed here only. They're sent to NinjaTrader's");
  say("  API and nowhere else, and never saved.");
  say("");
  const name = (await ask("NinjaTrader username: ")).trim();
  const password = await ask("Password (not shown as you type): ", { hidden: true });
  const cid = (await ask("API key client ID (cid, a number): ")).trim();
  const sec = (await ask("API key secret: ", { hidden: true })).trim();
  const appId = (await ask('App name for the API key (press Enter for "Quant Terminal"): ')).trim() || "Quant Terminal";
  if (!name || !password || !cid || !sec) stop("All four (username, password, client ID and secret) are needed. Nothing was sent.");
  if (!/^\d+$/.test(cid)) stop("The client ID is a number (like 1234). Nothing was sent.");

  say("\nSigning in...");
  const auth = await signIn({ name, password, appId, cid: Number(cid), sec });
  say(`Signed in. Live account: ${auth.hasLive ? "yes" : "no"}. Market data on this login: ${auth.hasMarketData ? "yes" : "NO"}.`);
  if (!auth.mdAccessToken) stop("NinjaTrader signed in but sent no market-data key, so the API gives this account no live data. Ask NinjaTrader support to turn on market data for API apps.");

  say(`\nConnecting to live market data for ${symbol}...`);
  const md = marketData(auth.mdAccessToken);
  const results = { price: false, book: false, bars: false };
  try {
    const a = await md.open();
    if (a.s !== 200) stop(`The market-data connection refused this login (${a.timeout ? "no answer" : `status ${a.s}`}${md.why() ? `: ${md.why()}` : ""}).`);

    // 1. live price
    const quote = md.until((m) => m.e === "md" && m.d?.quotes?.[0]?.entries && m.d.quotes[0]);
    const q = await md.request("md/subscribeQuote", { symbol });
    if (q.s !== 200) say(`1. Price: refused (${q.d?.errorText || q.d || `status ${q.s}`}).`);
    else {
      const got = await quote;
      if (got) {
        const e = got.entries;
        results.price = true;
        say(`1. Price: LIVE. Last ${num(e.Trade?.price)}, bid ${num(e.Bid?.price)}, ask ${num(e.Offer?.price)}, high ${num(e.HighPrice?.price)}, low ${num(e.LowPrice?.price)} (${got.timestamp || "no time"}).`);
      } else say("1. Price: subscribed, but no price arrived in 15 seconds (is the market closed right now?).");
    }

    // 2. order book (Level 2)
    const dom = md.until((m) => m.e === "md" && m.d?.doms?.[0]);
    const d = await md.request("md/subscribeDOM", { symbol });
    if (d.s !== 200) say(`2. Order book: refused (${d.d?.errorText || d.d || `status ${d.s}`}). Level 2 may need its own API data permission.`);
    else {
      const got = await dom;
      if (got) {
        results.book = true;
        say(`2. Order book (Level 2): LIVE. ${got.bids?.length || 0} bid levels, ${got.offers?.length || 0} ask levels. Best bid ${num(got.bids?.[0]?.price)}, best ask ${num(got.offers?.[0]?.price)}.`);
      } else say("2. Order book: subscribed, but nothing arrived in 15 seconds.");
    }

    // 3. chart bars
    const bars = [];
    let chartIds = [];
    const done = md.until((m) => {
      if (m.e !== "chart") return null;
      for (const c of m.d?.charts || []) {
        if (chartIds.length && !chartIds.includes(c.id)) continue;
        if (c.bars) bars.push(...c.bars);
        if (c.eoh) return true;
      }
      return bars.length >= 10 ? true : null;
    });
    const c = await md.request("md/getChart", {
      symbol,
      chartDescription: { underlyingType: "MinuteBar", elementSize: 1, elementSizeUnit: "UnderlyingUnits", withHistogram: false },
      timeRange: { asMuchAsElements: 10 },
    });
    if (c.s !== 200) say(`3. Chart bars: refused (${c.d?.errorText || c.d || `status ${c.s}`}).`);
    else {
      chartIds = [c.d?.historicalId, c.d?.realtimeId].filter((x) => x != null);
      await done;
      if (bars.length) {
        results.bars = true;
        const last = bars.at(-1);
        say(`3. Chart bars: YES. ${bars.length} one-minute bars; the latest ${last.timestamp}: open ${num(last.open)}, high ${num(last.high)}, low ${num(last.low)}, close ${num(last.close)}.`);
      } else say("3. Chart bars: asked, but no bars came back in 15 seconds.");
      if (c.d?.realtimeId != null) md.request("md/cancelChart", { subscriptionId: c.d.realtimeId });
    }
    md.request("md/unsubscribeQuote", { symbol });
    md.request("md/unsubscribeDOM", { symbol });
    await new Promise((ok) => setTimeout(ok, 300));
  } catch (e) {
    say(`\nThe market-data connection stopped: ${md.why() || e.message}.`);
  } finally {
    md.close();
  }
  if (/quota/i.test(md.why() || ""))
    say("\nNinjaTrader closed it because another app already holds this account's market-data connection (NinjaTrader on this PC, or LockoutSync). More connections can be added to the account; ask NinjaTrader.");

  say("");
  if (results.price && results.bars)
    say(`RESULT: LIVE DATA WORKS through the API${results.book ? ", order book included" : " (not the order book)"}. Quant Terminal can be built to use it, with no bridge.`);
  else if (results.price || results.bars) say("RESULT: PARTLY. Paste the lines above (they hold no passwords or keys) to Claude.");
  else say("RESULT: NO LIVE DATA through the API yet. Paste the lines above (they hold no passwords or keys) to Claude.");
  say("Also say whether NinjaTrader or LockoutSync disconnected while this ran.");
  process.exit(results.price || results.bars ? 0 : 1);
}

const [cmd, arg] = process.argv.slice(2);
if (cmd === "test") test(arg);
else {
  say("node scripts/ninjatrader-api.js test [NQ | ES | YM | RTY | contract like GCG7]");
  process.exit(cmd ? 1 : 0);
}
