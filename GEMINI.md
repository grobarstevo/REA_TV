# REA TV & Quant Terminal

Custom TradingView-style free charting platform powered by live CME futures feeds from NinjaTrader 8.

## Structure
- `quant-terminal/`: Core Node.js / web charting interface.
- `quant-terminal/ninjatrader/`: NinjaTrader 8 bridge add-on broadcasting live Level 1 and Level 2 (order book) market data.
- `pine/`: TradingView Pine indicators ported to native charts.
- Remote & Cloud: Documented in `PHONE.md` (Tailscale remote access) and `CLOUD.md` (Google Cloud fallback).

## Guidelines
- Lightweight performance: Never introduce resource hogs that degrade chart responsiveness during market hours.
- Supported Futures: NQ, MNQ, ES, MES, YM, MYM, RTY, M2K, CL, MCL, NG, GC, MGC, SI, HG, ZN, ZB, 6E, 6B.
- Practice mode available: `node scripts/ninjatrader.js demo`.

## Dual-Engine Session Handoff Rule
- Before ending any session, switching engines (Claude ↔ Gemini), or when the user says "handoff" / "wrap up", automatically update `STATE.md` with:
  1. **Completed:** Concrete changes made in this session (files edited, commands run).
  2. **Current Status:** Active branch, running services, or pending blockers.
  3. **Next Step:** The exact next action for the incoming engine or device.
- Keep `STATE.md` concise (under 25 lines) so `SessionStart` hooks inject it cleanly without wasting context tokens.