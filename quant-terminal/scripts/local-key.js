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
