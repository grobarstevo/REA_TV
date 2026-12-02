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

The 8 indicators on my NQ1! chart in TradingView (from my [screenshot](../docs/phone-reference/tv-chart-indicators-open.jpg)):

| # | Indicator (settings as TradingView shows them) | What it draws | Status |
|---|---|---|---|
| 1 | P… 1D 0 Small 1 1 Pri… (name cut off) | | Need the full name and code |
| 2 | UT Bot 2 1 (my UT BOT Buy/Sell alerts) | Buy/Sell signals | Need the code |
| 3 | UT Bot 2 300 | Buy/Sell signals | Same script as 2, different settings |
| 4 | MSB-OB 9 0.33 tiny | Order block boxes (Bu-OB, Be-OB, Bu-MB, Be-MB) | Need the code. Needs boxes added to the app |
| 5 | Support and Resistance Levels with Breaks 8 5 30 | Support and resistance lines and break labels | Need the code |
| 6 | ORB 15 0830-0844 | Opening range high/low (8:30-8:44 Chicago) with TP1-TP3 targets | Need the code. Needs level labels on the price scale |
| 7 | S… Auto 13 2 close 20 0.5 100 0.4 1.5 0.5 0.5 Off 5 (name cut off) | BUY/SELL labels with numbers (33, 66, 47) | Need the full name and code |
| 8 | Pivots Traditional Auto | Pivot levels | **Already built in** (Pivot Points Standard). Nothing to do |

TradingView's own indicators I use (no code needed): Volume, Double EMA, EMA, Pivot Points Standard, Session Volume Profile HD and VWAP are all **built in**. Two more are **built now**:

- **HTF Power of Three (PO3)**: the day's candle drawn right of the latest bar, with its open as a dotted line and its high, open and low beside it. On futures the day is 5pm to 4pm Chicago (6pm to 5pm New York), with Sunday 5pm opening Monday's candle and the week ending Friday 4pm. Settings: timeframe (1D, 4H, 1W), how many candles, open line, label size, price labels.
- **ORB, NY open**: always the NY stock exchange's first 15 minutes, 9:30 to 9:45 New York (8:30 to 8:45 Chicago), whatever the chart's time zone. ORB High and ORB Low are labelled on the price scale and carry on until the next day's range. **TP1 to TP3 come from my ORB script** once it's in.

Still to do from my folder: **clock + bar** merged into one indicator, the ORB's targets, and the rest of my scripts.

To rebuild them exactly, the app needs two drawing features it doesn't have yet: **boxes** (for order blocks) and **labelled levels on the price scale** (ORB High, TP1). I'll add both when the first indicator that uses them comes in.
