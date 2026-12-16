# REA TV — State

- **Branch**: `ccr-4383961c-jlemgm` (GitHub's default; the PC is on it). `main` is a stale Dec 6 copy with unrelated history: don't use it.
- **System**: Quant Terminal charting platform with live NinjaTrader 8 CME futures feed & Level 2 order book. Score 10/10 (Dec 9, AUDIT.md).
- **Links**: public = the cloud copy (https://qt-cloud.taile083aa.ts.net, delayed for guests always). Private = the PC's Tailscale link, and the laptop's once linked. Sign-ins and workspace sync PC ↔ cloud ↔ laptop.
- **Completed (Dec 10–16, Claude)**:
  - Windows test fixes; updates the same on every link; Google free data saver (gzip, ETag/304, `lib/datameter.js` 800/920/970 MB).
  - Replay button on/off; startup update note; PRI/PUB on the bridge button (`peer.copyName`).
  - Laptop as a second private link: role `laptop` (`scripts/laptop.js link|status|off`, `QTLINK-` code from PC Settings > Private links). Devices: PC link → laptop link → public. `test/laptop-link.test.js`.
  - PC and laptop read each other's NinjaTrader through `/api/peer/nt` (`peer.peerNinjaTraders`); the cloud reads both.
  - Dec 16: charts self-heal (`public/js/chart.js`): several new candles in one refresh redraw the whole chart (this used to leave indicators undrawn and stall every chart's refresh queue), gaps are backfilled, a failed keepView reload keeps the candles and retries, bridge off keeps NinjaTrader's tail until the delayed data passes it (`liveTail`/`heldUntil`), 30 s `selfCheck`, catch-up on tab focus or network back, ⟳ reload in the legend. `app.queueRefresh` survives errors. `test/chart-live.test.js`.
  - Dec 16: QTNT- share codes removed (Settings button, `/api/ninjatrader/others`, `/api/share-ninjatrader`, `lib/ntshare.js` relay, feeds `others`, peer `ntOthers`). `share-ninjatrader.js off` and `laptop.js link`/`pc.js fix` only tidy old sharing. Sync folder (OneDrive) kept on purpose: backup when the cloud copy is down.
  - Dec 16: the cloud copy didn't take ce94ce1. Cause: Tailscale SSH's "check" (confirm it's you), which the PC's automatic `cloud.js deploy --auto` can't answer, so scp times out. Not the NinjaTrader bridge. `scripts/cloud.js` now says so (`sshFailure`), the Updates page shows only the why, plus the command. `cloud.js deploy` refuses on the laptop/cloud (it would re-pair the cloud with that machine). `test/cloud-deploy.test.js`.
  - Dec 16: the user set the Tailscale SSH rule to accept (Check mode off) and pressed Update now from the laptop (PRI, PC's link); the PC and cloud should be on cd35902.
- **Next Step**: confirm Settings > Updates shows cd35902 for everything with no cloud-copy line (if not: `node scripts/cloud.js deploy` at the PC). Then the user sends `pc.js`, `cloud.js status`, `ninjatrader.js check` and `laptop.js status` outputs (never the link code). Laptop setup: ninjatrader/README.md "NinjaTrader on the laptop too", steps 1–4.
- **Optional**: pc.js check for the Windows sleep setting and last sleep/boot, to explain PC-link outages.
