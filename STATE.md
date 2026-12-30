# REA TV: State

- **Branch**: `ccr-4383961c-jlemgm` (GitHub's default; the PC installs it by itself at the 5 PM New York break). `main` is a stale Dec 6 copy: don't use it.
- **System**: Quant Terminal, live CME futures from NinjaTrader 8. Score 9.5/10 for charting; the order ticket is unscored until the Sim101 checklist (AUDIT.md).
- **Links**: public = the cloud copy (delayed for guests always). Private = the PC's Tailscale link, and the laptop's once linked. Sign-ins and workspace sync PC, cloud, laptop. The GitHub repository is public: no account names, keys or private details in it.
- **Completed (Dec 10 to 23, Claude)**: links, updates, laptop, self-healing charts, full audit (AUDIT.md).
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
- **Trim and Remove (Dec 30, Claude), released with PR #5 on the user's yes.** Replays: Trim, two handles, save the part or the whole clip (`public/js/replay.js`). Today's trades: Remove, Undo, Removed today (`lib/trades.js`; PC and laptop share it with the fills, never the cloud copy). Replays also show their chart on a phone now (an empty box before). 666 tests; one that could wait forever when another test took its port is fixed (`test/pc.test.js`). **Next:** the user presses Update now, then tries both on real trades and on the phone.
- **Also waiting on the user**: does the phone go to PRI (tap PUB for the reason); `pc.js`, `cloud.js status`, `laptop.js status` outputs (never the link code).
