# REA TV: State

- **Branch**: `ccr-4383961c-jlemgm` (GitHub's default; the PC installs it by itself at the 5 PM New York break). `main` is a stale Dec 6 copy: don't use it.
- **System**: Quant Terminal, live CME futures from NinjaTrader 8. Score 9.5/10 for charting; the order ticket is unscored until the Sim101 checklist (AUDIT.md).
- **Links**: public = the cloud copy (delayed for guests always). Private = the PC's Tailscale link, and the laptop's once linked. Sign-ins and workspace sync PC, cloud, laptop. The GitHub repository is public: no account names, keys or private details in it.
- **Completed (Dec 23, Claude), released as 491ef51:**
  - `lib/watch.js` live data alarm and news on the phone; `public/lib/news.js` + `public/js/extras.js` news lines, trades and alert lines on charts, press and hold for an alert.
  - `lib/trades.js`, `public/lib/trades.js`, `public/js/trades.js`, `public/js/replay.js`: Today's trades and their replays (owner only, private links only, erased daily).
  - `custom/ict-killzones.js`, `custom/smt-divergence.js` (`pairSymbol` / `ta.pairBars()`).
  - Add-on 1.2.0 (`/fills`, read-only). Add-ons install themselves at the futures break; by hand: `node scripts/ninjatrader.js setup`, then F5 in NinjaScript Editor.
- **Next Step**: the PC takes this version at a futures break. The user checks that Today's trades fills in after a trade, then turns orders on at the PC and does the Sim101 checklist (`ninjatrader/ORDERS.md`) before any real account. Add-ons 1.2.0 to 1.3.1 have never run in real NinjaTrader.
- **Order ticket (Dec 23, Claude; released Dec 23 as 5be8399)**: `lib/orders.js`, `public/js/orders.js`, add-on 1.3.0 (`QtOrders`, contains `/fills` too). Off until turned on at the PC, account by account; the switch file only works on the computer it was made on. Claude never places orders itself.
- **Looks (Dec 23, Claude)**: PR #3, branch `claude/phone-screens-clean-charts-dr3c1k`: label layer, short indicator names, phone screens (AUDIT.md, PHONE.md). Released on the user's yes, Dec 23. Next: the user tries it on the phone. Not tried on a real phone.
- **Audit findings (Dec 23, Claude)**: all seven released with PR #4 (1c347b4). The new public address is steps only (CLOUD.md 7), the user's to do.
- **Audit of the last day's changes (Dec 23 evening, Claude)**: four faults fixed (AUDIT.md, top): the ticket when NinjaTrader closes, Flatten across contract months (add-on 1.3.1), orders turned on while a page is open, a glide on a closed chart. CI now compiles the add-on (`ninjatrader/compile-check`). 658 tests pass.
- **Trades off by default, clear entry and exit (Dec 23 night, Claude)**: `showsTrades` and `drawReplayed` in `public/js/extras.js`, `legsOf` and `replayTf` in `public/lib/trades.js`, `public/js/replay.js`, `public/js/trades.js`. Fixes the blank replay on phones.
- **Updates for every machine (Dec 24, Claude)**: `lib/machines.js` (the PC signs and sends versions to the laptop, ticks, waiting machines), `lib/tailscale.js`, file install in `lib/update.js`, `public/update.html`, `scripts/pack-update.js` + `scripts/update-file.mjs`. Started from any device: the laptop asks the PC (`laptopViaPc`), or passes the version on when the PC is back (`passOn`). 691 tests pass. The PC and laptop need this version once by file; after that Settings > Updates does all three. Before sending a file, run the suite on a clone with `core.autocrlf=true` (the PC is Windows).
- **Hold**: on Dec 23 the user asked for no GitHub updates until Jan 1, 2027, then all of them. Everything since f8e7e59 is local until then; keep the commit ids (the PC runs them already).
- **Also waiting on the user**: does the phone go to PRI (tap PUB for the reason); `pc.js`, `cloud.js status`, `laptop.js status` outputs (never the link code).
