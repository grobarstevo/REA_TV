# REA TV — State

- **Branch**: `ccr-4383961c-jlemgm` (GitHub's default; the PC is on it since Dec 9). `main` is a stale Dec 6 copy with unrelated history: don't use it.
- **System**: Quant Terminal charting platform with live NinjaTrader 8 CME futures feed & Level 2 order book.
- **Completed (Dec 9, Claude)**:
  - Bridge steady (no OFF flip-flop while NinjaTrader is busy; live polls never drop to Yahoo); add-on 1.1.0 (thread per request), not compiled here.
  - Git found anywhere on Windows (`lib/update.js` `findGit`, `QT_GIT`); updates say when the PC follows the wrong branch.
  - Wi-Fi devices always sign in; own alerts never judged on delayed prices.
  - Hands-free after updates: pages reload on a new build; `lib/ntaddon.js` keeps NinjaTrader's add-on current in the quiet window.
  - **Runs smoothly (latest, 0072759)**: `scripts/pc.js` (`node scripts/pc.js fix`) checks and fixes the PC: Git/branch, the running copy is this folder's current code (not old, not two), auto-updates on, starts with Windows (Startup-folder `Quant Terminal.cmd`, replaces the deleted watchdog), removes old scheduled tasks that `git pull` by themselves or run missing files, add-on version.
  - One copy per folder: `server.js` opens the running one instead of starting a second (no doubled alerts). Version looked up at start.
  - Files pulled by hand (or by the session hook) under a running copy: the updater restarts onto them in the quiet window, after the start-up check (`lib/autoupdate.js`, restart mode `files`).
  - stop/password/share scripts wait 5s for health (was 0.7s: stop.js said "not running" while it was). Changed-file names no longer lose their first letter.
  - 450 tests pass.
- **Watchdog**: not needed. Crashes restart by themselves (lib/crash.js), updates restart by themselves; starting after a reboot is the Startup entry pc.js adds.
- **Next Step (on the PC)**: `git pull`, then `node quant-terminal/scripts/pc.js fix`, then `node quant-terminal/scripts/pc.js` should say "All good". Paste its output back if not.
