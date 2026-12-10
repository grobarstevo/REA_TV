// Shared by the tests. Windows does things a test can't help: antivirus opens new files to scan
// them, a server just stopped lets go of its files a moment later, and some port ranges are kept
// for Hyper-V, WSL or Docker. These keep such things from failing a test.
import fs from "node:fs";
import net from "node:net";

// Remove a test's temporary folder. A file held for a moment is tried again for a few seconds, and
// then left for Windows to clear: a temporary folder left behind isn't a failed test.
export function tidy(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  } catch {
    /* left in the temp folder */
  }
}

// A port nobody is on, from the system (never one of the ranges Windows keeps for itself).
export const freePort = () =>
  new Promise((resolve, reject) => {
    const s = net.createServer().once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

// Is this port free here, both on 127.0.0.1 (where the tests ask) and on every address (where
// Quant Terminal listens)? On Windows a program on one doesn't stop another listening on the other,
// so either alone says too little. (A port in a range Windows keeps for itself isn't free either.)
const freeOn = (port, host) =>
  new Promise((resolve) => {
    const s = net.createServer().once("error", () => resolve(false));
    s.listen(port, host, () => s.close(() => resolve(true)));
  });
export const isFree = async (port) => (await freeOn(port, "127.0.0.1")) && (await freeOn(port, "0.0.0.0"));

// Two free ports side by side, as Windows gives them out, but from 20000 to 29999, which the system
// never hands out by itself (its own run from 49152). Windows gives ports out in order, so a port
// next to one it just gave a test may well be the very next one it gives another test running
// alongside: taking that one would put two tests' servers on the same port.
export async function portPair() {
  for (let i = 0; i < 200; i++) {
    const p = 20000 + Math.floor(Math.random() * 9998);
    if ((await isFree(p)) && (await isFree(p + 1))) return [p, p + 1];
  }
  throw new Error("no two free ports side by side from 20000 to 29999");
}

// A port that answers nobody: held by this test, so no other test can take it, and every connection
// is dropped at once (a closed port can take Windows 2 seconds to refuse). close() when done.
export function deadPort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer((c) => c.destroy()).once("error", reject);
    s.listen(0, "127.0.0.1", () => resolve({ port: s.address().port, close: () => s.close() }));
  });
}
