# REA TV — State

- **Branch**: `ccr-4383961c-jlemgm`
- **System**: Quant Terminal charting platform with live NinjaTrader 8 CME futures feed & Level 2 order book.
- **Completed Changes**:
  - **Drawdown Calculations**: Fixed initial capital baseline in `backtest.js`; added Max Realized Drawdown (closed-trade) and Max Unrealized Drawdown (MTM); displayed both in Strategy Tester and Paper Trading with futures point drawdown.
  - **Market Hours & Alert Silencing**: Updated `sessions.js` with `isMarketOpen` (CME, Forex, Crypto 24/7, and Dec 6 2026 NYSE 23/5 update); silenced alerts during closed market hours in `alerts.js`.
  - **Dark Mode Styling**: Background updated to near-black navy (`#070a12` with coordinated panels and borders).
  - **Tab Navigation & Shortcuts**: Added `#topTabBar` next to brand for multi-tab view switching, close, and add; added `Tab` (next) and `Shift+Tab` (previous) keyboard shortcuts cycling across any number of tabs.
  - **NinjaTrader Cloud API**: Documented direct API Level 2 streaming on cloud VM when desktop NinjaTrader is closed (single-connection compliance in `CLOUD.md`).
- **Tests**: All 51 unit tests pass cleanly (`test/backtest.test.js`, `test/sessions.test.js`, `test/alerts-tv.test.js`, etc.).
- **Dual-Engine Handoff**: Ready for Claude or Gemini CLI.
