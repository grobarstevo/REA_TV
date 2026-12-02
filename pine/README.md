# Your Pine Script indicators

Put your TradingView indicators here, one file each. Claude rewrites each one as a Quant Terminal indicator in `quant-terminal/custom/`, checks it, and saves both.

## How to get the code out of TradingView

1. Open a chart with the indicator on it.
2. Hover over the indicator's name at the top left of the chart and click the `{ }` (source code) button.
3. In the Pine Editor, select all (Ctrl+A), copy (Ctrl+C), and either:
   - paste it into the chat with Claude, or
   - save it here as a text file named after the indicator, like `my-squeeze.pine`.

Only scripts you wrote, or open-source ones, show their code. Locked "invite-only" or "protected" scripts can't be copied, so ask their author, or describe what the script does and Claude can rebuild it from scratch.

Also note your settings for each one (lengths, colours, the timeframe you use it on), so the rewrite starts with the same numbers.

## What carries over

Quant Terminal's built-in formulas follow Pine's `ta.*` functions, so most indicators come across with the same values. Each rewrite is checked against TradingView numbers on a few bars before it's called done.

| In Pine | In Quant Terminal |
|---|---|
| `plot()` lines and histograms | Outputs (`line` or `histogram`), colours included |
| `ta.sma`, `ta.ema`, `ta.rsi`, `ta.atr`, `ta.macd`, `ta.supertrend`... | The same building blocks (`ta.sma`, `ta.ema`...) |
| `hline()` | `levels` |
| `plotshape()`, `plotchar()`, `label.new()` on a bar | `markers` (arrows, circles, squares, text) |
| `barcolor()` | `barColors` |
| `alertcondition()` | A 0/1 output, which you can alert on, or send to Discord |
| `input.int`, `input.float`, `input.source`, `input.string` (options) | `inputs`: you can still change them in the settings box |
| `strategy()` scripts | The Strategy tester's rules, or a signal file |

## What needs extra work

Claude can add these to the app when one of your indicators needs them:

- `fill()` between two lines, and `bgcolor()` background shading
- `table.new()` dashboards, `box.new()` and `line.new()` drawings
- `request.security()` for another symbol or timeframe inside the script. For one value from a higher timeframe, the app's built-in "any timeframe" setting can often do it instead.
- Indicators that rely on tick data or `request.footprint()`

## Status

My scripts and settings screenshots are in my Google Drive folder **Indicators > Indicator pine scripts and settings** (22 scripts, one settings folder per indicator I use). The indicators on my NQ chart:

| Indicator on my chart | Script | Status |
|---|---|---|
| PO3 (HTF Power of Three) | (no script: TradingView's) | **Done**, built in, with my settings: 1 day (5pm to 4pm Chicago on futures), Medium, light green/pink body, OHLC prices, open line, L/H lines |
| UT Bot 2 1 (my UT BOT Buy/Sell alerts) | UT BOT.txt, UT Bot Alerts.txt | **Done**: `quant-terminal/custom/ut-bot.js`, both scripts in one, matches the Pine script bar for bar. My style: Sell labels only, no stop line, no candle colours |
| UT Bot 2 300 | same | **Done**: the same indicator with ATR period 300, Buy labels only |
| ORB 15 0830-0844 | ORB.txt | **Done**, built in: always the NY open's first 15 minutes (the script has no targets; the TP1-TP3 on my chart come from another indicator) |
| Pivots Traditional Auto | (TradingView's) | **Done**, built in: Traditional, Auto, S5 to R5, all orange like mine |
| Clock + Bar Countdown + % Change | Clock + Bar Countdown.txt (the file had the script twice) | **Done**, built in: one panel, Chicago clock with daylight saving by itself, bar countdown, day % change |
| MSB-OB 9 0.33 tiny | MSB.txt | **Done**: `quant-terminal/custom/msb-ob.js`, step by step from the script (quirks included): zigzag, MSB lines and labels, OB/BB/MB boxes; my settings are the defaults; "MSB" alert signals |
| Support and Resistance Levels with Breaks 8 5 30 | Support and Resistance.txt | **Done**: `quant-terminal/custom/sr-breaks.js`, levels drawn from their pivot bar, B / Bull Wick / Bear Wick, "Support Broken" and "Resistance Broken" alert signals; 8 / 5 / 30 by default |
| SATS (Self Aware Trend System) Auto 13 2 close… | Self Aware Trend System.txt (113 KB) | **Done**: `quant-terminal/custom/sats.js`, step by step from the script (v1.17.3): the adaptive SuperTrend and its quality index, ▲ BUY / ▼ SELL labels with the score, and the latest trade's ENTRY, SL and TP1-TP3 lines with "TP1 HIT" and the result ("TP3 \| +2.00R"). My settings are the defaults: Auto preset (Scalping on 5 minutes), Auto-Calibration on, SuperTrend line hidden, no dashboard, trader card or watermark. All its alerts: Buy/Sell (also by A+/A/B grade), TP1-TP3, SL, timeout, flip exit, character flip |
| Smart Money Concepts (LuxAlgo) | Smart Money.txt (51 KB) | **Done**: `quant-terminal/custom/smc.js`, step by step from the script: internal (dashed, tiny) and swing (solid, small) BOS and CHoCH lines and labels, Strong/Weak High and Low, EQH/EQL, order blocks and fair value gaps. My settings are the defaults: Historical, Colored, Fair Value Gaps on and, like my Style tab, no boxes (order blocks and gaps still work out, for their alerts; "Draw boxes" shows them). All 16 of its alerts: internal and swing BOS/CHoCH, order block breakouts, Equal Highs/Lows, Bullish/Bearish FVG |

My NQ chart opens with all of them on it (NQ1! 5m: PO3, UT Bot 2/1 and 2/300, MSB-OB, Support and Resistance with Breaks, SATS, Smart Money Concepts, ORB, Pivots, clock panel).

SATS learns from its own trades (Auto-Calibration) and grades signals against the last 100, so, as its author warns, how much history is loaded can change what it shows. Quant loads 3,000 bars; TradingView may load more. Signals near the start of the chart are the likeliest to differ.

Rewritten scripts can draw what Pine's `box.new`, `line.new` and `label.new` draw (the `shapes` an indicator returns), and use Pine's `ta.pivothigh`, `ta.pivotlow`, `fixnan`, `ta.barssince` and `ta.valuewhen`.

Other scripts in the folder, to rewrite when I want them: ADX & DI, Chandelier Exit, Dynamic S & R levels, Liquidity Zones, Key Levels Spaceman, Linear Regression Candles, MACD, Custom Watermark, Ripster EMA Clouds, Rolling POC, Simple Moving Averages, STC, Stochastic, Supertrend. (MACD, Stochastic, Supertrend, ADX/DI and moving averages are also built in already.)
