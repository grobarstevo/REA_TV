# Custom indicator format

**Only add indicators you trust.** An indicator is a JavaScript program, not a formula. The app runs it on your computer (in the server when it starts or saves the file, and in the browser), with the same access to your files and network as the app. The checks below confirm the format and the outputs; they don't make unknown code safe. Add code you wrote, your own agent wrote, or you've read.

A custom indicator is one JavaScript file in the `custom/` folder. Every file follows the same shape, so anyone (or any AI agent) can read, write and share one. Start from `docs/indicator-template.js`.

## The file

```js
export default {
  name: 'RSI with bands',          // shown in the indicator list and the legend
  overlay: false,                  // true: on the price chart. false: its own pane under it
  inputs: [ /* settings people can change */ ],
  outputs: [ /* what gets plotted */ ],
  levels: [30, 70],                // optional: dashed horizontal lines in the indicator's pane
  calc(bars, p, ta) { /* return one array per output */ },
};
```

| Field | Required | What it is |
|---|---|---|
| `name` | Yes | Text, up to 80 characters |
| `calc` | Yes | A function `calc(bars, p, ta)` that returns an object |
| `overlay` | No | `true` (default) draws on the price chart, `false` gives it its own pane |
| `inputs` | No | A list of settings, below. Leave it out for none |
| `outputs` | No | A list of plots, below. Leave it out for one orange line called `value` |
| `levels` | No | A list of numbers, drawn as dashed lines in the indicator's own pane |

## Inputs

Each input is a setting in the indicator's settings box. Its value reaches `calc` as `p.<key>`.

| Field | Required | What it is |
|---|---|---|
| `key` | Yes | A name made of letters, digits and `_`, starting with a letter. Unique in the file |
| `type` | Yes | `int`, `float`, `select`, `source` or `time` |
| `default` | Yes | The starting value (see below) |
| `label` | No | What the settings box shows. Defaults to the key |
| `min`, `max` | No | Numbers, for `int` and `float` |
| `options` | For `select` | The list of choices, as text |
| `group` | No | A heading to show it under in the settings box ([Grouping settings](#grouping-settings)) |

| Type | Default must be |
|---|---|
| `int` | A whole number |
| `float` | A number |
| `select` | One of its `options` |
| `source` | A price field: `close`, `open`, `high`, `low`, `hl2`, `hlc3`, `ohlc4`, `hlcc4` or `volume`. Its key must be `source` (one per indicator), and people can then build it on another indicator's output too |
| `time` | A bar time in seconds, or `0` for "pick a bar on the chart" |

## Outputs

Each output is one plot. `calc` must return an array for it under the same key.

| Field | Required | What it is |
|---|---|---|
| `key` | Yes | Same rules as an input key. Unique in the file |
| `kind` | No | `line` (default) or `histogram` |
| `label` | No | The name in the legend and colour settings. Defaults to the key |
| `color` | No | A colour. Use hex, like `#2962ff`, so the colour picker in the settings box can show it |
| `lineWidth` | No | 1 to 4, for lines |
| `dots` | No | `true` draws the line as dots only (Pine's `plot.style_circles`), with `dotRadius` (default 1.5) |
| `hidden` | No | `true` works it out for alerts and the tester without drawing it |
| `axisLabel` | No | `false` hides its value on the price scale (Pine's `hline`, or a fixed level drawn as a line) |

## calc(bars, p, ta)

- `bars` is the chart's bars, oldest first: `{ time, open, high, low, close, volume }`, with `time` in seconds (UTC).
- `p` holds your inputs, `p.length` and so on.
- `ta` holds the building blocks: `sma, ema, rma, wma, vwma, hma, dema, tema, alma, linreg, stdev, dev, highest, lowest, change, sum, rsi, atr, tr, crossover, crossunder, macd, supertrend, psar, dmi, source`, and `compute(id, bars, params)` for any of the 89 built-in indicators. They follow the Pine Script `ta.*` formulas.

Return an object with one plain array per output, each exactly as long as `bars`. Use `NaN` (or `null`) where there's no value yet, like the first 13 bars of a 14-bar average. Optional extras:

| Key | What it does |
|---|---|
| `markers` | Arrows or labels on the price chart: `[{ time, position, shape, color, text }]`. `position` is `aboveBar`, `belowBar` or `inBar`, or `atPriceTop`, `atPriceBottom` or `atPriceMiddle` with a `price` (Pine's `location.absolute`); `shape` is `arrowUp`, `arrowDown`, `circle` or `square` |
| `lineColors` | Colours a line bar by bar, like a Pine `plot()` whose colour changes: `{ <output key>: [one colour per bar, or null for its own] }`. The stretch into a bar takes that bar's colour, as on TradingView |
| `fills` | Shading between two lines, like Pine's `fill()`: `[{ a, b, color }]`, where `a` and `b` are output keys (hidden outputs work) or one value per bar, and `colors` (one per bar) can replace `color`. `colorsA` and `colorsB` (one per bar each) fade it from line a's colour to line b's, like Pine's gradient `fill()`. No value on either side, no fill there |
| `candles` | Candles of the indicator's own, like Pine's `plotcandle()`: `{ open, high, low, close, colors }`, one value (and colour) per bar |
| `panel` | A small table in a corner of the chart, like Pine's `table.new()`: `{ position: "top_right", rows: [[{ text, color, background, span, align, size }]] }`. Positions are `top`, `middle` or `bottom`, then `_left`, `_center` or `_right`. `plain: true` drops the table's background and borders (for a watermark), and `offsetY` leaves that % of the chart's height empty above it. A top-left table sits just under the chart's legend |
| `colors` | For a histogram: one hex colour per bar, to colour each column |
| `barColors` | Colours the chart's candles, like Pine's `barcolor()`: one hex colour per bar, or `null` to keep a bar's normal colour. The built-in RSI Candle Colours indicator is an example |

Only look at bars up to the one you're computing (`i` and before). Looking ahead makes an indicator look better on the chart than it could ever be live.

## Alerts from your indicator (Pine's `alertcondition`)

Alerts watch an indicator's outputs, so an alert signal is just another output: an array that is `1` on a bar where the signal is true and `0` where it isn't. Each Pine `alertcondition(cond, "Buy", ...)` becomes one output like that. [`docs/alert-example.js`](alert-example.js) is a complete one to copy:

```js
outputs: [{ key: 'buy', label: 'Buy signal', kind: 'histogram' }, { key: 'sell', label: 'Sell signal', kind: 'histogram' }],
calc(bars, p, ta) {
  const close = ta.source(bars, 'close');
  const up = ta.crossover(ta.ema(close, p.fast), ta.ema(close, p.slow));
  return { buy: up.map((x) => (x ? 1 : 0)), sell: /* the same for the sell condition */ };
},
```

Then set the alert:

- **In the app:** Create alert, pick your indicator on the left, choose the output (`buy`), set it to "greater than" Value `0`, and pick "Once per bar close" so it only fires on a finished bar. Set Check to a watchlist to run it on every symbol there.
- **From code:** `POST /api/alerts` (see [`api.md`](api.md)) with your indicator under `indicators` and its output as `key.output`:

```json
{
  "symbol": "BINANCE:BTCUSDT", "tf": "1h",
  "indicators": { "sig": { "id": "custom:alert-example", "params": { "fast": 9, "slow": 21 } } },
  "conditions": [{ "left": "sig.buy", "op": ">", "right": 0 }],
  "trigger": "oncePerBarClose",
  "message": "Buy signal"
}
```

The id is `custom:` plus the file name without `.js`. Plotted values work too: `{ "left": "sig.fast", "op": "crossesAbove", "right": "sig.slow" }`.

## Registering it

Save the file as `custom/<name>.js`. Two ways:

1. **In the app.** Open the Indicator editor tab, paste the code, press Save. It's checked before it's saved.
2. **As a file.** Put it in `custom/` (or ask your AI agent to). The app checks every file when it starts, and the editor tab lists any that failed with the reason.

Every file is checked against this format and run once on test bars. A file that breaks a rule isn't loaded, and the message names each problem, for example:

```
This indicator doesn't follow the format (docs/custom-indicators.md):
- output "upper": calc() returned 99 values, but there are 300 bars. Return one value per bar (NaN where there isn't one)
- input "length": an int input needs a whole-number default
```

Once it's loaded, an indicator works everywhere a built-in one does: on charts, inside other indicators, in the strategy tester, alerts and the screener.

Your own files in `custom/` stay on your computer: Git leaves them out, so an upload to GitHub never takes one along.

## Sharing with a friend

Two people, each with their own Quant Terminal and their own sign-in, can share indicators. Only indicators: layouts, favorites, watchlists, drawings, alerts, trades and sign-ins never go across.

**Connect once** (one of you needs the cloud copy, [CLOUD.md](../../CLOUD.md), with its public link on; the other needs nothing but Quant Terminal):

1. The one with the cloud copy opens the Indicator editor on the PC's own link, types both names under **Share with a friend**, and presses **Make a code**.
2. Send that code to your friend yourself, by text for example. It works once, within 7 days.
3. Your friend opens their Indicator editor, pastes it under **Share with a friend** (with a cloud copy of their own: under **I was given a code** there), and presses **Connect**.

**Then**, in the Indicator editor on either side:

- **Share with (name)** sends that indicator as it is now. Change it later and your friend keeps the old one until you press **Share the new version**. **Stop sharing** takes it off their list; one they've added stays with them.
- **From (name)** lists what your friend shares. **Look and add** shows the code first; it runs only once you press **Add it**, and a changed one only once you press **Update it**. It's then under From (name) in Indicators too, with colours and inputs of your own.
- **Disconnect** ends it on both sides and empties the box on the cloud copy. What each of you added stays.

An indicator is still a program on the computer you trade on, so only connect with someone you trust. Quant Terminal refuses to share or add one whose code asks for the internet, files, the page or the app, and tries each one on its own first, stopped after 15 seconds. That catches mistakes and the obvious, not everything.

They go through the cloud copy, so it works with either PC off. Each side looks every 3 hours and when the Indicator editor opens. That was 2 KB a look with ten indicators shared; with the connection itself, allow about 10 MB a month of the cloud copy's free 1 GB for both of you. Nothing goes to GitHub.

People you let in on your own link see only the indicators that come with Quant Terminal, never yours or your friend's.

## Boxes, lines and labels (Pine's box.new, line.new, label.new)

Return `shapes` to draw them on the price chart:

```js
shapes: {
  boxes:  [{ from, to, top, bottom, fill, border, borderWidth, text, textColor, textSize, extend }], // from/to: bar times
  lines:  [{ from, p1, to, p2, color, width, style, extend }],                     // style: solid, dashed, dotted
  labels: [{ time, price, text, color, background, position, size }],              // position: above, below, center, right
}
```

Times later than the latest bar are drawn that many bars into the future (Pine's `bar_index + 10`), and the chart leaves room for them on the right. Sizes are `tiny`, `small`, `normal`, `large` and `huge`. A label with a `background` is drawn like Pine's: a box with a small pointer at its point, under it (`below`, like `label.style_label_up`), over it (`above`, `style_label_down`) or to its right (`right`, `style_label_left`). Without a background only the text is drawn, in the same place. Label text can run over several lines (`"Active\n$21,000"`). A box with `extend: "right"` runs to the chart's right edge, like Pine's `extend.right`; a line takes `extend: "right"`, `"left"` or `"both"` and runs on along its own slope.

An output with `hidden: true` is worked out and offered to alerts and the strategy tester, but not drawn: use it for alert signals on an overlay. Return `lineAlpha: { <output key>: [0..1 per bar] }` to fade a line bar by bar, like Pine's `color.new(c, transp)` on a plot.

## More Pine building blocks

| In Pine | In `ta` |
|---|---|
| `ta.pivothigh`, `ta.pivotlow`, `fixnan`, `ta.barssince`, `ta.valuewhen` | The same names |
| `ta.highestbars`, `ta.lowestbars` | `highestbars(src, n)`, `lowestbars(src, n)`: 0 or a negative offset; on a tie the latest bar wins |
| `ta.cum` | `cum(src)` |
| `request.security(..., "D")` for the previous day's, week's or month's high and low | `periodKey(time, "day" \| "week" \| "month" \| "year" \| "4h")`: bars with the same key are in the same period, on the chart's trading session (a CME day starts at 5pm Chicago, and its 4-hour blocks with it) |
| `request.security(..., "D")` reaching further back than the chart (a monthly or yearly open on a 5-minute chart) | Put `dailyBars: true` in the indicator, then `dailyBars()` gives the symbol's daily bars, oldest first, today's included. The chart loads them in the background and runs the indicator again when they arrive, so it's `null` at first, on a daily or longer chart, and in alerts the server runs: work from the chart's bars then |
| `request.security("CME_MINI:ES1!", timeframe.period, ...)`: another market beside the chart's | Give the indicator `pairSymbol(symbol, p)`, which returns that market's symbol (or `null`), then `pairBars()` gives `{ symbol, bars }` at the chart's timeframe. It's `null` until the chart has loaded it, in the strategy tester and the screener. Alerts load it too. `custom/smt-divergence.js` is an example |
| `hour(time, "America/New_York")`, `dayofweek` | `newYork(time)`: `{ day, mins, weekday }` on New York's clock, daylight saving handled. `day` goes up by one each date, `mins` is minutes since midnight, `weekday` 0 is Sunday |
| `timeframe.in_seconds()`, `syminfo.mintick`, `barstate.isconfirmed`, `syminfo.ticker` | `chartInfo(bars)` returns `{ tfSeconds, tick, lastClosed, symbol }`: the bar length, the price step (a CME contract's own tick, otherwise read from the prices), whether the latest bar has finished, and the chart's symbol (`CME:NQ1!`) |

## Grouping settings

Give inputs a `group` (text) to show them under headings in the settings box, like Pine's `group =`. A `select` with the options `Yes` and `No` is an on/off switch: like TradingView, the legend leaves those out.
