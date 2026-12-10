// The key Quant Terminal writes to its data folder each time it starts (lib/people.js). Its own
// scripts on this PC send it, so they still work once people sign in.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

export function localHeaders() {
  try {
    const dir = process.env.QT_DATA_DIR || path.join(root, "data");
    const { key } = JSON.parse(fs.readFileSync(path.join(dir, "local-key.json"), "utf8"));
    return key ? { "x-qt-local": key } : {};
  } catch {
    return {};
  }
}

// Every Quant Terminal answering on this PC's ports (PORT or 3777, and the 20 after), asked all at
// once: on Windows a port nobody is on takes about 2 seconds to say so, so asking one after another
// took some 40 seconds whenever the app wasn't running. In port order: [{ port, health }].
export async function answering({ timeout = 5000, first = Number(process.env.PORT) || 3777 } = {}) {
  const ports = Array.from({ length: 21 }, (_, i) => first + i);
  const got = await Promise.all(
    ports.map(async (port) => {
      try {
        const health = await (await fetch(`http://127.0.0.1:${port}/api/health`, { headers: localHeaders(), signal: AbortSignal.timeout(timeout) })).json();
        return health?.app === "quant-terminal" ? { port, health } : null;
      } catch {
        return null; // nothing here
      }
    }),
  );
  return got.filter(Boolean);
}
const same = (a, b) => !!a && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
// The port of the copy running from this folder (another install on the same ports is left alone), or null.
export async function myPort(opts) {
  return (await answering(opts)).find((x) => same(x.health.root, root))?.port ?? null;
}
