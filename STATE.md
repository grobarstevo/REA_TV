# REA TV: State

- **Branch**: `ccr-4383961c-jlemgm` (GitHub's default; the PC installs it by itself at the 5 PM New York break). `main` is a stale Dec 6 copy: don't use it.
- **System**: Quant Terminal, live CME futures from NinjaTrader 8. Score 9.5/10 for charting (AUDIT.md).
- **Links**: public = the cloud copy (delayed for guests always). Private = the PC's Tailscale link, and the laptop's once linked. Sign-ins and workspace sync PC, cloud, laptop. The GitHub repository is public: no account names, keys or private details in it.
- **Completed (Dec 10 to 23, Claude)**: links, updates, laptop, self-healing charts, full audit (AUDIT.md).
- **Completed (Dec 23, Claude), on `claude/project-thread-422h1n`, pull request open, not merged:**
  - `lib/watch.js` live data alarm and news on the phone; `public/lib/news.js` + `public/js/extras.js` news lines, trades and alert lines on charts, press and hold for an alert.
  - `lib/trades.js`, `public/lib/trades.js`, `public/js/trades.js`, `public/js/replay.js`: Today's trades and their replays (owner only, private links only, erased daily).
  - `custom/ict-killzones.js`, `custom/smt-divergence.js` (`pairSymbol` / `ta.pairBars()`).
  - Add-on 1.2.0 (`/fills`, read-only). It installs itself at the futures break; by hand: `node scripts/ninjatrader.js setup`, then F5 in NinjaScript Editor. 587 tests.
- **Next Step**: the user says yes to merging; then Settings > Updates > Update now on the PC. They check that Today's trades fills in after a trade (add-on 1.2.0 has never run in real NinjaTrader).
- **After that**: order ticket for simulation and live accounts, on its own branch, shown to the user before it reaches the branch the PC installs. Claude never places orders itself.
- **Also waiting on the user**: does the phone go to PRI (tap PUB for the reason); `pc.js`, `cloud.js status`, `laptop.js status` outputs (never the link code).
