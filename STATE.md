# REA TV — State

- **Branch**: `ccr-4383961c-jlemgm` (GitHub's default; the PC is on it). `main` is a stale Dec 6 copy with unrelated history: don't use it.
- **System**: Quant Terminal charting platform with live NinjaTrader 8 CME futures feed & Level 2 order book. Score 9.5/10 for charting (Dec 23 audit, AUDIT.md).
- **Links**: public = the cloud copy (https://qt-cloud.taile083aa.ts.net, delayed for guests always). Private = the PC's Tailscale link, and the laptop's once linked. Sign-ins and workspace sync PC ↔ cloud ↔ laptop.
- **Completed (Dec 10–16, Claude)**: updates on every link, data saver, PRI/PUB, laptop as a second private link (`scripts/laptop.js`), PC and laptop read each other's NinjaTrader, charts self-heal, QTNT- codes removed, `cloud.js` explains a Tailscale SSH "check". The user set the SSH rule to accept.
- **Completed (Dec 23, Claude): full audit**, 552 tests. Details in AUDIT.md "Full audit, 23 Dec 2026". Main pieces:
  - Alerts: `lib/alert-merge.js` (fired state travels between PC and cloud), saved before sending, 200 a person, errors on the card.
  - Links: `public/js/links.js` + `preferPrivate({asked})` wait for Chrome's local network question; tapping PUB says why; the button sits in the tab row under 900 px; `sw.js` v7 ignores 502 answers.
  - Page: failed saves retry and flush on close, `x-qt-stamp` header (no self-reload), chart first load retries, `comparePoints` keeps compare on the chart's own candles, watchlist prices only while open.
  - Also: import file-name code hole closed, log and sessions bounded, calendar keeps its last list, `pc.js` sleep check.
- **Next Step**: the user presses Settings > Updates > Update now, checks one version shows everywhere, and says whether the phone now goes to PRI (tap PUB for the reason). Then `pc.js`, `cloud.js status`, `ninjatrader.js check` and `laptop.js status` outputs (never the link code).
- **NinjaTrader add-on**: unchanged (1.1.0), nothing to recompile. Laptop setup: ninjatrader/README.md "NinjaTrader on the laptop too".
- **Ideas offered, not started**: see the end of the Dec 23 chat (weekly health note to Discord, phone price-alert by long press, removing unused tester/order book panels).
