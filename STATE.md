# REA TV — State

- **Branch**: `ccr-4383961c-jlemgm` (GitHub's default; the PC is on it). `main` is a stale Dec 6 copy with unrelated history: don't use it.
- **System**: Quant Terminal charting platform with live NinjaTrader 8 CME futures feed & Level 2 order book. Score 10/10 (Dec 9, AUDIT.md).
- **Links**: public = the cloud copy (https://qt-cloud.taile083aa.ts.net, delayed for guests always). Private = the PC's Tailscale link, and the laptop's once linked. Sign-ins and workspace sync PC ↔ cloud ↔ laptop.
- **Completed (Dec 10–11, Claude)**:
  - Windows test fixes (89a5446, 3e505bb); updates the same on every link (cloud forwards `/api/update` to the PC).
  - Live data on every link: cloud reads the PC's NinjaTrader, then the laptop's relay, else Yahoo delayed.
  - Google free data: gzip, ETag/304, `lib/datameter.js` saver levels 800/920/970 MB, workspace pull every 5 min with 304, PC ping every 60 s.
  - Replay button on/off; startup update note (only when out of date).
  - PRI/PUB on the bridge button (`/api/bridge` `copy`; `peer.copyName`); the old green status dot is gone.
  - Laptop as a second private link: role `laptop` in `data/peer.json` (`scripts/laptop.js link|status|off`; command with `QTLINK-` code from PC Settings > Private links, `/api/link-laptop`, never over the public link). Laptop's first sync takes the PC's workspace and sign-ins (`peer.join`), then syncs via the cloud copy (cloud forwards to the PC); laptop never runs alerts. Devices: PC link → laptop link → public (`offline.js`, `app.js preferPrivate`, probe `/api/here` with CORS, sw cache v6). `test/laptop-link.test.js` (3 servers + stand-in NinjaTraders).
  - PC and laptop read each other's NinjaTrader through `/api/peer/nt` (`peer.peerNinjaTraders`, `feeds.usePeerNinjaTraders`; cloud reads both); a page on the laptop's link stays there (only the public page moves to a private one). QTNT- sharing is now only for an unlinked computer.
- **Next Step**: the user updates the PC (Settings > Updates > Update now); the cloud copy follows. On the laptop: ninjatrader/README.md "NinjaTrader on the laptop too", steps 1–4 (step 4: PC Settings > Private links > Copy, paste into PowerShell on the laptop). Ask for the output of `node scripts\laptop.js status` (never the link code).
- **Optional**: pc.js check for the Windows sleep setting and last sleep/boot, to explain PC-link outages.
