// The cloud copy's count of what it sent out this month (lib/datameter.js), so it stays within
// Google Cloud's free 1 GB: read from the network card's own count, month by month in Pacific time,
// across restarts of the server, and slowing live charts near the allowance.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { tidy } from "./helpers.js";

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "qt-datameter-"));
process.env.QT_DATA_DIR = DIR;
process.env.QT_NETDEV_FILE = path.join(DIR, "netdev");
process.env.QT_UPTIME_FILE = path.join(DIR, "uptime");
process.env.QT_DATA_BUDGET_MB = "800";
const meter = await import("../lib/datameter.js");
after(() => tidy(DIR));

// /proc/net/dev as Linux writes it: the 9th number after the name is bytes sent
const netdev = (cards) =>
  "Inter-|   Receive                                                |  Transmit\n" +
  " face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed\n" +
  Object.entries(cards)
    .map(([name, sent]) => `${name.padStart(6)}: 9999999 100 0 0 0 0 0 0 ${sent} 50 0 0 0 0 0 0`)
    .join("\n") +
  "\n";
const card = (sent, extra = {}) => fs.writeFileSync(process.env.QT_NETDEV_FILE, netdev({ lo: 5e9, ens4: sent, tailscale0: 7e8, ...extra }));
const upFor = (ms) => fs.writeFileSync(process.env.QT_UPTIME_FILE, `${ms / 1000} 1000.0\n`);
const MB = 1e6;
const DEC = Date.parse("2026-12-15T18:00:00Z");

test("only the network card counts, not the computer talking to itself or Tailscale's tunnel", () => {
  assert.deepEqual(meter.cardsSent(netdev({ lo: 5e9, ens4: 1234, tailscale0: 99, docker0: 7 })), { ens4: 1234 });
});

test("the month is Pacific time, as Google bills it", () => {
  assert.equal(meter.monthOf(Date.parse("2026-12-01T07:30:00Z")), "2026-11", "still Nov 30 in California");
  assert.equal(meter.monthOf(Date.parse("2026-12-01T08:30:00Z")), "2026-12");
});

test("counted from the server's start, then by what's new; a restart and a new month too", () => {
  upFor(3 * 86400e3); // started Dec 12, this month
  card(100 * MB);
  assert.equal(meter.look(DEC).used, 100 * MB);
  card(150 * MB);
  assert.equal(meter.look(DEC + 60000).used, 150 * MB);
  card(20 * MB); // the server restarted: its count starts again from 0
  assert.equal(meter.look(DEC + 120000).used, 170 * MB);
  card(30 * MB);
  const jan = meter.look(Date.parse("2027-01-01T09:00:00Z"));
  assert.equal(jan.month, "2027-01");
  assert.equal(jan.used, 10 * MB, "a new month starts again");
  assert.equal(jan.saver, 0);
});

test("near the free allowance, live charts slow down until the 1st", () => {
  fs.rmSync(path.join(DIR, "data-sent.json"), { force: true });
  upFor(86400e3);
  card(790 * MB);
  assert.equal(meter.look(DEC).saver, 0);
  card(805 * MB);
  const s = meter.look(DEC + 60000);
  assert.equal(s.saver, 1, "every 5 seconds");
  assert.equal(meter.status().saver, 1);
  assert.equal(s.budget, 800 * MB);
  card(925 * MB);
  assert.equal(meter.look(DEC + 120000).saver, 2, "every 30 seconds");
  card(975 * MB);
  assert.equal(meter.look(DEC + 180000).saver, 3, "every 5 minutes: the last 30 MB are for opening it");
});

test("a server that started before this month: only this month's share of its count", () => {
  fs.rmSync(path.join(DIR, "data-sent.json"), { force: true });
  const at = Date.parse("2026-12-11T08:00:00Z"); // 10 days into December
  upFor(20 * 86400e3); // started Nov 21
  card(200 * MB);
  assert.equal(meter.look(at).used, 100 * MB);
});

test("no count to read (Windows, the PC): nothing", () => {
  fs.rmSync(process.env.QT_NETDEV_FILE);
  assert.equal(meter.look(DEC), null);
});
