// Sharing this computer's NinjaTrader with your other Quant Terminals (the PC, the cloud copy), for
// when you're logged in to NinjaTrader here and not there. One NinjaTrader login streams to one
// computer at a time, so whichever has it shares it with the rest.
//
// The add-on (ninjatrader/QuantTerminalBridge.cs) only answers this computer. This relay passes
// its read-only requests on: it listens on this computer only, and `tailscale serve` hands it the
// requests that reach this computer's Tailscale name on port 8443, which only your own devices
// can. Each request must carry this computer's token as well (x-qt-bridge), and it can only read
// /health, /bars, /quote and /depth, as the add-on itself allows.
//
// data/share-ninjatrader.json  { token, port }   (scripts/share-ninjatrader.js writes it)
// Quant Terminal starts the relay with itself when that file is there.
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { DATA_DIR } from "./store.js";

export const SHARE_FILE = path.join(DATA_DIR, "share-ninjatrader.json");
export const RELAY_PORT = 8790; // on this computer
export const HTTPS_PORT = 8443; // on this computer's Tailscale name
const BRIDGE = process.env.QT_NT_BRIDGE || "http://127.0.0.1:8789";
const PATHS = new Set(["/health", "/bars", "/quote", "/depth"]);

export function shareConfig() {
  try {
    const j = JSON.parse(fs.readFileSync(SHARE_FILE, "utf8"));
    if (typeof j.token === "string" && /^[A-Za-z0-9_-]{32,128}$/.test(j.token)) return { token: j.token, port: Number(j.port) || RELAY_PORT };
  } catch {
    /* not shared */
  }
  return null;
}
export const newShareToken = () => crypto.randomBytes(32).toString("base64url");

// The code to paste into the other Quant Terminal (Settings > Live data): this computer's name,
// its address on your Tailscale network and the token, in one line.
export const shareCode = ({ name, url, token }) => `QTNT-${Buffer.from(JSON.stringify({ n: name, u: url, t: token })).toString("base64url")}`;

function tokenOk(given, token) {
  const a = Buffer.from(String(given || ""));
  const b = Buffer.from(token);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function relayServer({ token, bridge = BRIDGE }) {
  return http.createServer(async (req, res) => {
    const reply = (status, body) => {
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(typeof body === "string" ? body : JSON.stringify(body));
    };
    try {
      // what web pages send (an Origin) never gets through, like the add-on itself
      if (req.headers.origin) return reply(403, { error: "Web pages can't read this service" });
      if (req.method !== "GET") return reply(405, { error: "Only GET requests" });
      if (!tokenOk(req.headers["x-qt-bridge"], token)) return reply(403, { error: "Not from your own Quant Terminal" });
      const url = new URL(req.url, "http://relay");
      if (!PATHS.has(url.pathname)) return reply(404, { error: "Unknown path" });
      let r;
      try {
        r = await fetch(`${bridge}${url.pathname}${url.search}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(40000) });
      } catch {
        return reply(502, { error: "NinjaTrader isn't open on this computer, or its Quant Terminal add-on is off" });
      }
      reply(r.status, await r.text());
    } catch (e) {
      if (!res.headersSent) reply(500, { error: e.message });
    }
  });
}

// Started with Quant Terminal when this computer shares its NinjaTrader. Quietly does nothing when
// it doesn't, or when the port is taken (another copy already relays).
export function startRelay() {
  const c = shareConfig();
  if (!c) return null;
  const server = relayServer({ token: c.token });
  server.on("error", (e) => console.error(`  Couldn't share this computer's NinjaTrader on port ${c.port}: ${e.message}`));
  server.listen(c.port, "127.0.0.1", () => console.log(`  Sharing this computer's NinjaTrader with your other Quant Terminals (port ${HTTPS_PORT} on Tailscale)`));
  return server;
}
