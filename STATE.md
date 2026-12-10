# REA TV — State

- **Branch**: `ccr-4383961c-jlemgm` (GitHub's default; the PC is on it). `main` is a stale Dec 6 copy with unrelated history: don't use it.
- **System**: Quant Terminal charting platform with live NinjaTrader 8 CME futures feed & Level 2 order book.
- **Public link**: on the cloud copy since Dec 10 (`cloud.js public`): https://qt-cloud.taile083aa.ts.net. The PC's link is private. Sign-ins sync PC ↔ cloud copy (`lib/people.js forPeer/adoptFromPeer`).
- **Score**: 10/10 (Dec 9), recorded in AUDIT.md.
- **Completed (Dec 10, Claude)**:
  - Windows test fixes for the PC's update gate: ports (`test/helpers.js portPair/deadPort/freePort`, `start(0)`), `tidy()` clean-ups, no `sh` lookup on Windows (the real cause: "spawnSync sh ENOENT"). The gate (`lib/update.js failures()`) names failed files, retries a failed file once, keeps `data/update-tests.txt`. CI (`.github/workflows/tests.yml`): Windows, Windows with 16 files at once and no `sh`, Linux. The PC updated through its gate (user confirmed).
  - Updates the same on every device and link (user asked: "it should either just be updated or not, doesnt matter the device"):
    - On the cloud copy, `/api/update` (status, update, undo, auto) is forwarded to the PC (`server.js updateViaPc` → `/api/peer/update`, peer token); PC off → "updates wait until it's back on"; an old PC → 404 message.
    - The cloud copy follows ~20 s after the PC starts (`lib/autoupdate.js start`, `QT_CLOUD_SOON_MS`), not only in quiet hours; Update now with the PC current but the cloud copy behind runs `cloudFollow(true)` (`cloudOnly`).
    - `public/update.html` / `js/update.js`: "Running now", neutral wording, says when the PC and the link differ. Browser-checked 4 states.
    - `test/updates-anywhere.test.js` (new), 2 tests in `autoupdate.test.js`. PHONE.md, CLOUD.md.
  - `test/ninjatrader-api.test.js` expected NQZ6; NQ rolled to H7 on Dec 10, so it failed (it would have blocked the PC's gate): now uses `frontContract("NQ")`. 496 tests pass.
- **Next Step**: the user presses Update now (PC link, or the public link once the cloud copy runs this version); ~20 s after the PC restarts the cloud copy follows, then the public link's Updates page shows one version. Then laptop NinjaTrader sharing: the user runs the 7 laptop steps and pastes steps 5 and 7 (ninjatrader/README.md "NinjaTrader on the laptop too").
- **Optional**: pc.js check for the Windows sleep setting and last sleep/boot, to explain PC-link outages.
