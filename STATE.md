# REA TV — State

- **Branch**: `ccr-4383961c-jlemgm` (GitHub's default; the PC is on it). `main` is a stale Dec 6 copy with unrelated history: don't use it.
- **System**: Quant Terminal charting platform with live NinjaTrader 8 CME futures feed & Level 2 order book.
- **PC (Dec 9)**: running the current code, starts with Windows (Startup folder), public link live (`remote.js public`). Add-on 1.1.0 waits for the 5 PM NY break to put itself in (not compiled here: no C# compiler, needs NinjaTrader's files).
- **Completed (Dec 9, Claude, latest)**:
  - Pin bug: only one tab could stay pinned. `pinTab` in `public/js/app.js` set the flag on the open tab's old record, which `captureView` then replaced; now it reads the record after. Several pinned tabs browser-checked, kept after reload.
  - ⇄ view-swap button removed (index.html, app.css, app.js `otherView/swapView/lastView`); Tab / Shift+Tab still step through tabs.
  - `scripts/pc.js`: unknown scheduled tasks now print what they run, when, and their script lines (links/passwords/tokens blanked) so GuardianWatchdog and NinjaGuardian can be judged; a newer add-on is a WAIT line (not FIX) unless NinjaTrader failed to load it by itself.
  - Audit fixes: `clientAddress` ignores CF-Connecting-IP / X-Real-IP behind Tailscale (they were visitor-made, so a stranger could dodge the per-address limit); 25 wrong tries from the internet lock a name on the public link only, never at home, and the link and home have separate 30/min gates (`lib/people.js`, `server.js` passes `net:` addresses); friends' alert links rechecked when sent (`lib/alerts.js`); no phone long-press callout on tabs.
  - Live link checked from outside (page loads only): sign-in page only, private routes 401, peer 403, traversal 403, CSP/X-Frame-Options/nosniff set.
  - pc.js after the PC's run: GuardianWatchdog/NinjaGuardian are the user's NinjaTrader auto-login guardians (NT-Autologin, Pushover): keep them; pc.js no longer lists them ("watchdog" now means only the old `watchdog.ps1`), shows the lines that mention Quant Terminal, blanks `*Key`/`*Token` values and long codes, and an older running copy is WAIT when it restarts itself at the break.
  - 464 tests pass.
- **Earlier**: tabs strip at the very top / title bar (WCO), public link via Tailscale Funnel, public-link safety, pc.js, one copy per folder.
- **Score**: 10/10 (9 Dec), on the user's checks at the PC: bridge through a trading session, alerts, indicators vs TradingView all clean. Recorded in AUDIT.md.
- **Next Step (on the PC)**: nothing needed: at 5 PM NY it pulls, restarts and puts add-on 1.1.0 in by itself; afterwards `node quant-terminal/scripts/pc.js` should end "All good" (if not, paste it). In the installed app: close and reopen it, then click the small arrow by the window buttons ("Hide title bar") once.
