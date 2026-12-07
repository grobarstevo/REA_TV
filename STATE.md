# REA TV — State

- **Branch**: `ccr-4383961c-jlemgm`
- **System**: Quant Terminal charting platform with live NinjaTrader 8 CME futures feed & Level 2 order book.
- **Completed Changes**:
  - **Local Wi-Fi (No Tailscale Needed)**: Updated `server.js` default `HOST` to `0.0.0.0` so the phone connects directly over local Wi-Fi at `http://192.168.86.186:3777` without needing Tailscale. Bumped service worker to `qt-offline-v5`.
  - **Drawdown Calculations & MAE**: Fixed initial capital baseline in `backtest.js`; added Max Realized Drawdown (closed-trade) and Max Unrealized Drawdown (MTM + intrabar adverse excursion); displayed both in Strategy Tester and Paper Trading with futures point drawdown and magnifier hint.
  - **Market Hours & Alert Silencing**: Updated `sessions.js` with `isMarketOpen` (CME Globex, Forex, 24/7 Crypto, Dec 6 2026 NYSE 23/5 update, and full CME holiday halt calendar); silenced alerts during closed market hours in `alerts.js`.
  - **Dark Mode Styling**: Background updated to near-black navy (`#070a12` with coordinated panels and borders).
  - **Tab Navigation & Shortcuts**: Added `#topTabBar` next to brand for multi-tab view switching, close, and add; added `Tab` (next) and `Shift+Tab` (previous) keyboard shortcuts cycling across any number of tabs.
  - **NinjaTrader Direct Cloud API**: Added automated credentials configuration and token renewal in `lib/feeds.js` for live Level 2 streaming on cloud VM when desktop NinjaTrader is closed.
- **Tests**: All 63 unit tests pass cleanly across backtest, sessions, feeds, alerts, look, and layouts.
- **Cloud Instance**: qt-cloud deployed with latest build (commit `8e910f3`), serving both HTTP (port 80) and HTTPS (port 443) over Tailscale.
- **Dual-Engine Handoff**: Ready for Claude or Gemini CLI.
