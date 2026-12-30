// One indicator tried out on its own (lib/shared.js tryOut): loaded and run on the format check's
// made-up bars, in a worker that can be stopped.
import { parentPort, workerData } from "node:worker_threads";
import { registerIndicator } from "../public/lib/indicators.js";

try {
  const mod = await import(workerData.url);
  const def = registerIndicator({ ...mod.default, id: "custom:check" });
  parentPort.postMessage({ name: def.name });
} catch (e) {
  parentPort.postMessage({ error: String(e?.message || e) });
}
