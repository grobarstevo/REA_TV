#!/usr/bin/env node
// Start Quant Terminal in the background and open your browser. It keeps running after this
// terminal closes. If it's already running, this just opens the browser.
//   node scripts/launch.js            node scripts/launch.js --no-open
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { myPort } from "./local-key.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const first = Number(process.env.PORT) || 3777;

// Only this folder's copy counts; another install on the same port range is left alone.
const running = () => myPort({ timeout: 10000, first });

function openBrowser(url) {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try { const c = spawn(cmd, args, { detached: true, stdio: 'ignore' }); c.on('error', () => {}); c.unref(); } catch { /* headless */ }
}

// A long-running server's log starts afresh once it's past 5 MB; the one before is kept beside it.
function openLog(file) {
  try {
    if (fs.statSync(file).size > 5e6) fs.renameSync(file, `${file}.old`);
  } catch {
    /* no log yet, or Windows has it open: carry on in it */
  }
  return fs.openSync(file, "a");
}

let port = await running();
if (!port) {
  const data = process.env.QT_DATA_DIR || path.join(root, 'data');
  fs.mkdirSync(data, { recursive: true });
  const log = path.join(data, 'server.log');
  const fd = openLog(log);
  const child = spawn(process.execPath, [path.join(root, 'server.js')], { cwd: root, detached: true, stdio: ['ignore', fd, fd], windowsHide: true, env: process.env });
  child.unref();
  for (let i = 0; i < 40 && !port; i++) { await new Promise((r) => setTimeout(r, 400)); port = await running(); }
  if (!port) {
    console.error(`Quant Terminal didn't start. Last lines of ${log}:\n${fs.readFileSync(log, 'utf8').split('\n').slice(-20).join('\n')}`);
    process.exit(1);
  }
}
const url = `http://localhost:${port}`;
if (!process.argv.includes('--no-open') && process.env.QT_NO_OPEN !== '1') openBrowser(url);
console.log(`Quant Terminal is running at ${url}\nStop it any time with: node scripts/stop.js`);
process.exit(0);
