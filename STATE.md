# REA TV — State

- **Branch**: `ccr-4383961c-jlemgm` (GitHub's default; the PC is on it). `main` is a stale Dec 6 copy with unrelated history: don't use it.
- **System**: Quant Terminal charting platform with live NinjaTrader 8 CME futures feed & Level 2 order book. Score 10/10 (Dec 9, AUDIT.md).
- **Public link**: on the cloud copy (`cloud.js public`): https://qt-cloud.taile083aa.ts.net. The PC's link is private. Sign-ins sync PC ↔ cloud copy.
- **Completed (Dec 10–11, Claude)**:
  - Windows test fixes for the PC's update gate (user confirmed the PC updated). CI: Windows (Node 26), Windows busy/no `sh`, Linux.
  - Updates the same on every device and link: the cloud copy forwards `/api/update` to the PC (`server.js updateViaPc`); it follows the PC ~20 s after the PC starts.
  - Live data on every link: the cloud copy reads the PC's NinjaTrader (`/api/peer/nt/*`, `feeds.usePcNinjaTrader`), then the laptop's, else Yahoo delayed. `test/live-anywhere.test.js`.
  - Google Cloud free data (1 GB/month out): gzip, ETag/304 app files sent whole from memory (`server.js serveStatic`), `lib/datameter.js` meter on the cloud copy (800 MB → live refresh every 5 s on that link, 920 MB → 30 s). `cloud.js status` prints the month's MB. A streamed-gzip version (edc21b6) hung the Windows tests; fixed in 89a5446.
  - Less cloud data (user: "not trying to hit any monthly limits at all"): the PC fetched the whole workspace from the cloud copy every minute (uncompressed before edc21b6). Now ETag/304 (`/api/peer/workspace`), every 5 min (`QT_PEER_PULL_MS`), pushes gzipped (`readBody gzip`), PC ping every 60 s (`QT_PEER_TTL_MS`). Saver level 3 from 970 MB (everything every 5 min); friends' pages and the page's own checks/watchlist/order book slow too (`app.js every()/repeat()`).
  - One icon: the PC's link opens the public one when the PC is off (sw.js/offline.js, as before); the public one moves back to the PC's link when this device can reach it (`app.js preferPc`, owner only, every 2 min; restored, it was removed in ca85d52).
  - Replay button is on/off: a second press (or Esc while picking) ends replay on every chart (`app.js replayOn/stopAllReplay`).
  - On opening, the app checks GitHub once (owner only; `/api/update?startup=1`, a 10-minute-old answer will do) and shows a note with **Update…** only when out of date (`app.js checkForUpdate`, sticky toast with ×).
- **Next Step**: the user updates the PC (Settings > Updates > Update now, or automatic 5:00–5:45 PM NY); the cloud copy follows. Then laptop NinjaTrader: the user runs the 7 laptop steps (ninjatrader/README.md "NinjaTrader on the laptop too") and pastes steps 5 and 7.
- **Optional**: pc.js check for the Windows sleep setting and last sleep/boot, to explain PC-link outages.
