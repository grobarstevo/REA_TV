# REA TV — State

- **Branch**: `ccr-4383961c-jlemgm` (GitHub's default; the PC is on it since Dec 9). `main` is a stale Dec 6 copy with unrelated history: don't use it.
- **System**: Quant Terminal charting platform with live NinjaTrader 8 CME futures feed & Level 2 order book.
- **Completed (Dec 9, Claude)**:
  - Bridge steady; add-on 1.1.0 (not compiled here, updates itself in the quiet window). Git found anywhere on Windows; wrong-branch warning. Pages reload on a new build.
  - Runs smoothly: `scripts/pc.js fix` (old copy restarted, one copy per folder, start with Windows instead of the watchdog, old `git pull` tasks removed); pulled files restarted onto at the break.
  - **Tabs (latest)**: own row at the very top (`.tabstrip` in `public/index.html`), in the title bar when installed as an app (manifest `display_override: window-controls-overlay`). + new chart tab (named by its chart), × with Undo, right-click/long-press menu (pin, rename, duplicate, close, close others), pinned stay left and can't close, drag to reorder, Tab key kept. Pinned/auto flags live on each view (`app.js` captureView keeps them).
  - **Friends without Tailscale on their side**: user chose Tailscale Funnel. `node scripts/remote.js public|private|status`; `data/remote.json` `public: true`; Settings > People shows the link with Copy.
  - **Public-link safety** (`server.js`): any proxied request (X-Forwarded-For, Funnel, CF) always signs in; `fromInternet` blocks PC-level writes (custom code, sync folder, other NinjaTraders, NT sharing, shutdown); wrong tries per name+address (5 → 15 min there, 25 from everywhere), 10 tries/min per address (`lib/people.js`); Secure cookie over Funnel.
  - 458 tests pass (new `test/public-link.test.js`). Browser-checked tabs desktop and phone; title-bar mode can't be emulated headless (CSS confirmed parsed).
- **Next Step (on the PC)**: `git pull`, `node quant-terminal/scripts/pc.js fix`, then `node quant-terminal/scripts/remote.js public` (allow Funnel at the link Tailscale prints the first time). In the installed app, click the small arrow by the window buttons ("Hide title bar") once so the tabs move into the title bar (close and reopen the app first if it isn't there yet). Then add friends in Settings > People and send them the link.
