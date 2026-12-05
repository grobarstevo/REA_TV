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
