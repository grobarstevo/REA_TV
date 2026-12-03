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

My TradingView favourites are built in as three tabs, each chart with its indicators in the order on my TradingView charts:

| Tab | Charts | Indicators, in order |
|---|---|---|
| **NQ** (opens first) | NQ1! 3m top left | UT Bot 2/1, UT Bot 2/300, ORB, Smart Money Concepts, Session Volume Profile (for SVP HD), MSB-OB |
| | NQ1! 5m top right | UT Bot 2/1, UT Bot 2/300, SATS, MSB-OB, Smart Money Concepts, ORB, Pivots |
| | NQ1! 15m across the bottom | PO3, UT Bot 2/1, UT Bot 2/300, ORB, MSB-OB, Pivots, Smart Money Concepts, SATS, clock panel |
| **GC** | GC1! 3m, 5m and 15m | The same as NQ, chart for chart |
| **Mobile** (a phone opens on it) | NQ1! 5m | PO3, UT Bot 2/1, UT Bot 2/300, MSB-OB, Support and Resistance with Breaks, ORB, SATS, Pivots, clock panel |

The clock panel isn't in my TradingView screenshots; it's on the 15-minute chart and the Mobile chart, and can come off in a click. My GC 5-minute chart in TradingView had its ORB set to 9:30-9:44 Chicago; here every ORB is the NY open's first 15 minutes (8:30-8:44 Chicago), as I asked.

SATS learns from its own trades (Auto-Calibration) and grades signals against the last 100, so, as its author warns, how much history is loaded can change what it shows. Quant loads 3,000 bars; TradingView may load more. Signals near the start of the chart are the likeliest to differ.

Rewritten scripts can draw what Pine's `box.new`, `line.new` and `label.new` draw (the `shapes` an indicator returns), and use Pine's `ta.pivothigh`, `ta.pivotlow`, `fixnan`, `ta.barssince` and `ta.valuewhen`.

## The other scripts in the folder

All rewritten too, each with my settings as the defaults. They're in the Indicators list under Custom, ready to add to any chart (they aren't on my NQ chart).

| Script | In Quant Terminal | Notes |
|---|---|---|
| ADX & DI | **Done**: `custom/adx-di.js`, "ADX and DI" | The script's own smoothing (it starts from zero, not from an average), so it matches TradingView from the first bar. 14, threshold 20 |
| Chandelier Exit | **Done**: `custom/chandelier-exit.js` | 22 / 3 on closes, Buy/Sell labels, the stop line, state highlight, alerts on closed bars |
| Supertrend | **Done**: `custom/supertrend-kivanc.js`, "Supertrend - KivancOzbilgic" | 10 / hl2 / 3, up and down lines with fills, Buy/Sell and direction-change alerts |
| Simple Moving Averages | **Done**: `custom/smas.js` | All ten (20 to 600), blue or orange (green or red for the long five) by the close above or below |
| Linear Regression Candles | **Done**: `custom/linreg-candles.js`, "LinReg Candles" | Candles from the 11-bar regression of each price, and the white signal line |
| MACD | **Done**: `custom/cm-macd.js`, "CM_Ult_MacD_MTF" | The 4-colour histogram, lime/red MACD line, yellow signal, dots at crosses. Its own timeframe box isn't needed: the app's "Timeframe" setting on any indicator does the same |
| STC | **Done**: `custom/stc.js`, "[SHK] Schaff Trend Cycle (STC)" | 12 / 26 / 50 / 0.5, the 25 and 75 lines, turn alerts |
| Stochastic | **Done**: `custom/sott.js`, "Stochastic Optimized Trend Tracker" | %K 500 smoothed 200, OTT 2 / 0.5, cross alerts. Its Buy/Sell labels (off in my settings) are left out; the alerts cover them |
| Ripster EMA Clouds | **Done**: `custom/ripster-ema-clouds.js` | Clouds 1 to 3 of hl2 EMAs, coloured by which EMA is on top |
| Rolling POC | **Done**: `custom/rolling-poc.js`, "AlgoAlpha - Rolling POC" | The smoothed 40-bar point of control with its glow and shading, and the latest profile drawn right of the last bar |
| Key Levels Spaceman | **Done**: `custom/key-levels.js`, "Key Levels SpacemanBTC IDWM" | Daily, Monday, weekly, monthly, quarterly and yearly opens and previous highs, lows and middles, merged names at one price. CME days and weeks start at 6pm New York. The monthly, quarterly and yearly levels come from the symbol's daily bars, so they work on a 5-minute chart; a level the data doesn't reach back to is left out rather than drawn wrong. The colour pickers and session times aren't settings (the script's colours and times are used) |
| Dynamic S & R levels | **Done**: `custom/dynamic-sr.js`, "Dynamic S/R Levels - MTF" | 15m, 30m, 1H and 4H pivots kept by touches, ATR-sized reactions and spacing, redrawn every bar like the script (the newest 500 lines and labels). A timeframe below the chart's isn't shown, so use it on charts under 15 minutes for all four |
| Liquidity Zones | **Done**: `custom/liquidity-zones.js`, "Edo Liquidity Zones" | Volume-filtered pivot zones one ATR(200) deep, Active / Tested / Taken, and the panel with counts and the nearest zones. Zones start once the chart has 500 bars (the volume filter needs them). Hidden nearest-resistance and support outputs for alerts |
| Custom Watermark | **Done**: `custom/watermark.js`, "Micha.Stocks Custom Watermark" | Symbol and timeframe, above or below the daily 150 MA, and (off, like mine) the daily ATR %. The company name, market cap, sector and earnings rows are left out: there's no source for them here, and TradingView has none on futures either |

To make room for these, the app's drawings gained lines that extend to the chart's edge, labels over several lines, thicker box borders, and a way for an indicator to read the symbol's daily bars (`ta.dailyBars()`). A table in the top-left corner (like the watermark) now sits just under the chart's legend instead of over it.
