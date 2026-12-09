# REA TV — State

- **Branch**: `ccr-4383961c-jlemgm`
- **System**: Quant Terminal charting platform with live NinjaTrader 8 CME futures feed & Level 2 order book.
- **Completed (latest session, Claude)**:
  - **Bridge flip-flop fixed**: a busy NinjaTrader (loading history) no longer shows BRIDGE OFF. `lib/feeds.js` remembers when NinjaTrader last answered; slow or 503/504 answers within 30s count as "on, busy"; connection refused is off at once. Health timeout is now 4s, and pages share one check.
  - **No more live/delayed swapping**: a chart's live refresh (`live=1`, from `public/js/chart.js`) asks NinjaTrader only while it's up (`lib/providers.js`), so it never drops to Yahoo and back. Full chart loads still fall back.
  - **Button debounce**: `public/js/app.js` checkBridge needs 2 OFF readings in a row (5s apart) before turning off; ON is immediate.
  - **Add-on 1.1.0** (`ninjatrader/QuantTerminalBridge.cs`): its own thread per request (cap 64, then 503 except /health), plus a fast path in `QtBarsFeed.Ensure` so live polls don't wait behind a long history load. NOT compiled here (no NinjaTrader): the user must recompile.
  - **Removed broken "NinjaTrader Direct Cloud API" probe**: commit 9254d68 called `hasNtApi()`/`ntApiToken()`, which never existed, so the Settings feed test threw. Nothing else of that feature was in the code.
  - New test `test/bridge-steady.test.js`; `npm test` passes (425 tests). Browser check passed.
  - **"Git isn't installed" on the Updates page, with Git installed**: the app only ran plain `git` from the PATH it started with. `lib/update.js` `findGit()` now also checks the PATH Windows has now (registry), Git for Windows, GitHub Desktop and Scoop folders, and `QT_GIT`; `scripts/restart.js` uses `QT_GIT`. 427 tests pass.
- **Earlier (PC side)**: HOST 0.0.0.0 for Wi-Fi phone access, drawdown/MAE, market-hours alert silencing, navy theme, top tab bar.
  - **Audit fixes (Dec 9)**: Wi-Fi devices (non-loopback) always sign in, even with no people added (`server.js` `onThisPC`); sign-in with no owner set says to set one at the PC. Own alerts read NinjaTrader only while it's up (`live`), and skip the first check after a change of source (no false crossings from delayed prices). Bridge tooltip says when NinjaTrader is busy. Git lookup ignores relative PATH entries. New `test/wifi.test.js`; 432 tests pass.
- **Next Step (on the PC)**: Update now can't fetch this fix (it needs Git to work first), so once: in REA_TV run `git pull`, then close Quant Terminal's window and double-click `quant-terminal/start.bat`. After that Settings > Updates works. Then Ctrl+F5 in the browser. The phone on Wi-Fi (http://192.168.86.186:3777) now signs in once with the owner name and password. Then `node scripts/ninjatrader.js setup` and press F5 in NinjaTrader's NinjaScript Editor; Output should say "Quant Terminal bridge 1.1.0 listening". If the compile shows red errors, send them to Claude.
