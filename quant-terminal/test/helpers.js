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
