// Connects Quant Terminal to NinjaTrader 8 on this computer, for live CME futures and the order book.
//
//   node scripts/ninjatrader.js setup   copy the add-on into NinjaTrader and turn the connection on
//   node scripts/ninjatrader.js check   is NinjaTrader answering? shows an NQ quote
//   node scripts/ninjatrader.js demo    run the demo bridge (made-up prices) to try it without NinjaTrader
//   node scripts/ninjatrader.js off     turn the connection off (charts go back to the free delayed data)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DATA_DIR } from "../lib/store.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const ADDON = path.join(ROOT, "ninjatrader", "QuantTerminalBridge.cs");
const FEEDS = path.join(DATA_DIR, "feeds.json");
const DEFAULT_URL = "http://127.0.0.1:8789";

function readFeeds() {
  try {
    return JSON.parse(fs.readFileSync(FEEDS, "utf8")) || {};
  } catch (e) {
    if (e.code === "ENOENT") return {};
    console.error(`data/feeds.json isn't valid JSON (${e.message}). Fix or delete it, then run this again.`);
    process.exit(1);
  }
}
function writeFeeds(obj) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FEEDS, `${JSON.stringify(obj, null, 2)}\n`);
}
const bridgeUrl = () => {
  const n = readFeeds().ninjatrader;
  return (n && typeof n === "object" && n.url) || DEFAULT_URL;
};

// NinjaTrader 8 keeps its custom code in Documents\NinjaTrader 8, which OneDrive sometimes moves.
function ninjaTraderFolders() {
  const home = os.homedir();
  const docs = [path.join(home, "Documents")];
  try {
    for (const d of fs.readdirSync(home)) if (/^OneDrive/i.test(d)) docs.push(path.join(home, d, "Documents"));
  } catch {
    /* no home listing */
  }
  return docs.map((d) => path.join(d, "NinjaTrader 8")).filter((d) => fs.existsSync(path.join(d, "bin", "Custom")));
}

function setup() {
  const feeds = readFeeds();
  const was = feeds.ninjatrader && typeof feeds.ninjatrader === "object" ? feeds.ninjatrader : {};
  feeds.ninjatrader = { ...was, url: was.url || DEFAULT_URL };
  delete feeds.ninjatrader.enabled;
  writeFeeds(feeds);
  console.log(`1. Quant Terminal will ask NinjaTrader first for CME futures (saved in data/feeds.json).`);

  const folders = ninjaTraderFolders();
  if (!folders.length) {
    console.log(
      process.platform === "win32"
        ? "2. NinjaTrader 8's folder wasn't found in Documents. Open NinjaTrader once, then run this again,\n   or copy ninjatrader/QuantTerminalBridge.cs to Documents\\NinjaTrader 8\\bin\\Custom\\AddOns yourself."
        : "2. NinjaTrader 8 runs on Windows, so the add-on wasn't copied. On your Windows PC, run this again\n   in the quant-terminal folder there.",
    );
    return;
  }
  const code = fs.readFileSync(ADDON, "utf8");
  for (const nt of folders) {
    const dir = path.join(nt, "bin", "Custom", "AddOns");
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, "QuantTerminalBridge.cs");
    const same = fs.existsSync(target) && fs.readFileSync(target, "utf8") === code;
    if (!same) fs.writeFileSync(target, code);
    console.log(`2. The add-on is ${same ? "already" : "now"} in ${dir}`);
  }
  console.log(
    "3. In NinjaTrader: New > NinjaScript Editor, press F5 to compile. Then New > NinjaScript Output should say\n" +
      "   \"Quant Terminal bridge 1.1.0 listening on http://127.0.0.1:8789\".\n" +
      "4. Then run: node scripts/ninjatrader.js check",
  );
}

async function check() {
  const url = bridgeUrl();
  const on = readFeeds().ninjatrader;
  if (!on || on.enabled === false) console.log("Note: the connection is off in data/feeds.json. Run: node scripts/ninjatrader.js setup");
  try {
    const h = await (await fetch(`${url}/health`, { signal: AbortSignal.timeout(5000) })).json();
    console.log(`NinjaTrader add-on answering at ${url}${h.demo ? " (the DEMO bridge: made-up prices)" : ""}, time zone ${h.timeZone || "?"}.`);
  } catch {
    console.log(`NOT READY: nothing answers at ${url}. Is NinjaTrader open, and did the add-on compile (step 3 of setup)?`);
    process.exitCode = 1;
    return;
  }
  try {
    const r = await fetch(`${url}/quote?root=NQ`, { signal: AbortSignal.timeout(10000) });
    const q = await r.json();
    if (!r.ok) throw new Error(q.error || `error ${r.status}`);
    if (q.last == null && q.bid == null)
      console.log(`Found ${q.instrument}, but no prices yet. Is NinjaTrader connected to your data feed? Try again in a few seconds.`);
    else console.log(`READY: ${q.instrument} last ${q.last ?? "?"}, bid ${q.bid ?? "?"}, ask ${q.ask ?? "?"}.`);
  } catch (e) {
    console.log(`The add-on answers, but NQ didn't load: ${e.message}`);
    process.exitCode = 1;
  }
}

function off() {
  const feeds = readFeeds();
  if (feeds.ninjatrader) {
    feeds.ninjatrader = { ...(typeof feeds.ninjatrader === "object" ? feeds.ninjatrader : {}), enabled: false };
    writeFeeds(feeds);
  }
  console.log("NinjaTrader connection off. CME charts use the free delayed data. 'setup' turns it back on.");
}

const cmd = process.argv[2];
if (cmd === "setup") setup();
else if (cmd === "check") await check();
else if (cmd === "off") off();
else if (cmd === "demo") await import("../ninjatrader/mock-bridge.js");
else {
  console.log("Use one of: setup, check, demo, off   (for example: node scripts/ninjatrader.js setup)");
  process.exitCode = cmd ? 1 : 0;
}
