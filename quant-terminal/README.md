# Quant Terminal

A free trading terminal that runs on your own computer: charts, 89 indicators, 13 drawing tools, alerts, a screener, a heatmap, seasonals, earnings and dividend calendars, news, company financials, a strategy tester with quant checks and bar replay. It places orders only if you turn that on, through your own NinjaTrader. No account, no subscription, no ads, no limit on indicators per chart.

It's one small Node.js app with no dependencies. Your watchlists, drawings and alerts are plain files in the `data` folder, on your machine.

## Install

This is my own copy of Quant Terminal, with the NinjaTrader connection and futures fixes, and no marketing. Install it from my repository: the README at the top of the repository has the steps.

**By hand.**

1. Install Node.js 18 or newer from [nodejs.org](https://nodejs.org) (the LTS version is fine).
2. Get this `quant-terminal` folder from my repository (git clone, or GitHub's Download ZIP).
3. In that folder, run:

```bash
npm run doctor
```

```bash
npm start
```

There's no `npm install` step. Next time, double-click `start.command` (Mac), `start.bat` (Windows) or run `./start.sh` (Linux). Always open it this way, at the localhost address it opens: double-clicking `public/index.html` shows the page with no chart and buttons that do nothing.

## What's in it

| You get | Notes |
|---|---|
| 15 chart types | Candles, hollow candles, bars, Heikin Ashi, line, line with markers, step, area, baseline, columns, Renko, line break, range bars, Kagi, point & figure |
| Spreads and ratios | Type `BTCUSDT/ETHUSDT`, `AAPL - MSFT` or `SPY*2` to chart one symbol against another |
| Any timeframe | One timeframe button lists every one in order: seconds (1 to 60), minutes (1 to 60, and 90), hours, day, week, month and year, with a box for others like 7m, 3D, 2W, or words ("15 min", "week"). On a phone, swipe up or down on it to step from 1m to 1M. Second charts on Binance crypto, and on futures with NinjaTrader |
| Up to 8 charts at once | 31 layouts from 1 to 8 charts, with TradingView's Sync in layout: symbol, interval, crosshair, time and date range |
| 89 built-in indicators, no cap per chart | Moving averages, RSI, MACD, Bollinger, Ichimoku, Supertrend, VWAP and anchored VWAP, session, visible-range and fixed range (anchored) volume profiles, ADX, pivots, volume tools, candlestick patterns and more. Formulas follow the Pine Script reference |
| Indicators on indicators, any timeframe | Build one indicator on another's output (an SMA of RSI), or show a higher timeframe's value (daily RSI on a 1h chart) without look-ahead |
| Volume profile | Visible-range, session and fixed range (anchored) profiles with point of control and value area |
| Your own indicators | Write one in the Indicator editor (the `<>` icon on the right edge), or ask your AI agent to add a file to `custom/` |
| Indicators shared with a friend | Each of you on your own Quant Terminal. Press **Share** on one of yours and it shows up on your friend's side, to look at and add, or not. Everything else stays yours: [how it works](docs/custom-indicators.md#sharing-with-a-friend) |
| 13 drawing tools | Trend line, ray, extended line, horizontal line and ray, vertical line, parallel channel, rectangle, fib retracement, measure, long and short position, text. Drag a drawing to move it or drag its points to resize it; hold Shift for 45° steps and Ctrl (Cmd on Mac) to snap to a candle's open, high, low or close |
| Alerts | Up to 5 price or indicator conditions (all or any), or price crossing a drawn trend line, ray or horizontal line. One alert can watch a single symbol or every symbol on a watchlist. They behave like TradingView's: no expiry, Only once, Once per bar, Once per bar close and Once per minute, price alerts that catch spikes between checks, and {{ticker}}/{{close}} message placeholders. Checked every 15 seconds on your machine, every 3 seconds for CME futures on your NinjaTrader feed. On a phone or tablet, press and hold a price on the chart to set one. Desktop pop-up, sound, and an optional Discord, Slack or Telegram webhook |
| Strategy tester | Rule builder or JSON, fees and slippage, stop loss, take profit, trailing stop, long and short, equity curve, trade list, CSV export |
| Uncrowded charts | The newest BUY and SELL tags in full, older ones as small arrows (zoom in, point at one or tap it to read it), prices against the scale, and no label on another. Indicators fold away behind their count, with short names |
| Phone screens | Tabs at the bottom (Watchlist, Chart, Alerts, Book, Menu) and one full-screen chart, full width when turned sideways: see PHONE.md |
| News on the charts | A line at each big US release (CPI, FOMC, NFP...), named, with a countdown at the top of the chart 5 minutes before. Settings > News on the charts: medium impact too, 5, 10 or 15 minutes, the warning on your phone as well, or off |
| Today's trades | With NinjaTrader's add-on: **Today's trades** in the left icons lists each trade with its entry and exit (price, time and size), its dollars after commission and its points, with the day's total of both; a copied trade once. The commission is an estimate (NinjaTrader's usual rate for each market) unless you type in your own, under Settings there. Each has a **replay**: your own chart, played from 30 minutes before the entry to 5 minutes after the exit. It stops for a moment where you got in (blue) and where you got out (green or red), both tagged with the price and the time; press Entry or Exit to go straight there. Save it as a picture or a video: the whole clip, or with **Trim** just a part of it. **Remove** takes a trade out of the day's total (an experiment, one that wasn't copied), and **Removed today** puts it back; NinjaTrader isn't touched. **Off the charts unless you tick Show my trades on the charts**, there or in the order ticket: then your trades, open position and working orders are drawn on your charts too. All of it is erased at the end of the day, and only you see it, on your private links |
| ICT tools | Two in the Indicators list: **ICT Killzones, Midnight Open + Opening Gaps** (Asia, London, NY AM and PM, NDOG and NWOG; every part can be switched off) and **SMT Divergence** (NQ against ES by itself, or the market you pick; it can send alerts too) |
| Order ticket | Off until you turn it on at the PC. Market, limit and stop orders, your NinjaTrader ATM strategies, positions and working orders on the chart, cancel and flatten, on the simulation and real accounts you pick. [`ninjatrader/ORDERS.md`](ninjatrader/ORDERS.md) has the simulation checklist |
| Live data alarm | A message on your phone if live futures data stops for 2 minutes while futures are open, and one when it's back. Settings > Live data alarm: any time, 8 AM to 5 PM New York, or off |
| Wrong candles from NinjaTrader | Every answer from the bridge is looked at first: a candle from later than now, a stretch missing or stopped, a price far off. A wrong stretch is rebuilt from NinjaTrader's second-by-second prices, on every chart and for your alerts. The last three days of each market you use are also checked in the background, minute by minute, so a single wrong or missing candle that looks normal is found too. When it can't be rebuilt, the impossible candles are left out, the chart says **candles wrong · alerts wait** (or **candles missing** when the second-by-second prices don't go back far enough), and alerts on that market wait. A feed with a hole, or one that stands still while the market trades, is loaded again from your data provider, also after NinjaTrader's connection was down. Where the second-by-second prices lack trades, NinjaTrader's own candle stays. They're also held against a second company's: Yahoo has the same contract's minutes of the past week, late but right. Two that agree have it, and minutes NinjaTrader lacks come from there. It happens when NinjaTrader comes back after ten minutes or more, and every hour. What was put right stays right for good. A message on your phone if it lasts 2 minutes |
| Market hours | Holidays and early closes for CME futures (each group its own), US stocks, forex and metals, for any year; NYSE's own calendar is read once a day. The trades have the last word: a market that trades while the calendar has it shut counts as open within a few minutes, and one that stops when it shouldn't says **No trades since** the time it stopped, after about 25 minutes, and only when NinjaTrader and Yahoo ended at the same moment while other CME markets trade on (75 minutes when all of CME stands still). Alerts wait while a market is shut, and an early close's last candle ends when trading did |
| Delayed futures candles, checked | Yahoo's continuous chart (NQ1!) is held against its candles of the contract itself (NQH27). Its change to the next contract in the middle of a session no longer draws a tall false candle, and candles that lack some trades are filled in |
| How old the prices are | Without NinjaTrader, futures come from Yahoo: the chart says **delayed 11 min**, or whatever it is. When Yahoo stands still while the market trades on, it says **prices 38 min old · alerts wait**: alerts don't run on prices more than 20 minutes old, and go on by themselves when newer ones come |
| Full screen | The four corners in the top bar (or Shift+F): the charts alone, without the browser, the bars and the side panel. Esc, Shift+F or the small button at the top right leaves it, and everything is back as it was. The phone's bar has the same button |
| Bar replay | The replay button turns it on and off: press it, pick a start bar, then step or play forward at 0.5x to 10x, on one chart or every chart in the layout. Press it again (or Esc while picking) and replay ends on every chart. |
| Screener | Crypto (Binance USDT pairs), US stocks, US ETFs and India's 100 largest NSE stocks, with a technical filter such as RSI below 30 |
| Heatmap | The 200 largest US companies by sector, or the 100 most traded crypto pairs |
| Calendars | Economic events by impact, plus US earnings and dividends for the next five trading days |
| News and financials | Headlines for crypto and US stocks; income statement, balance sheet, cash flow, ratios and key stats for US companies; market cap, supply, volume and all-time high for coins |
| Seasonals | Each year's path from 1 January, the average year, and a monthly returns table |
| Updates | When you open the app, it checks GitHub once. If a newer Quant Terminal is there, a note says so with an **Update…** button (Settings > Updates); when you're up to date, nothing shows. Settings > Updates lists your machines (PC, laptop, cloud copy) with their versions: tick the ones you want, press **Update now** once, and the PC brings them along, whichever device you pressed it on. **Install from a file** does the same without GitHub. If Tailscale isn't connected on this computer, a note says so with **Reconnect**. Only you see any of it, not people you let in |
| Also | Compare symbols, log scale, chart image download, CSV export of bars and indicator values in your own format (columns, separator, date pattern, decimals), light and dark themes. Every panel (watchlist, alerts, drawing tools, tester, screener...) opens from the icons down the right edge and folds away for full-screen charts. Mouse wheel zooms, Ctrl+drag moves a chart any way |

## Where the data comes from

All free and public, with automatic fallbacks:

| Market | Sources | Limits |
|---|---|---|
| Crypto | Binance, then Binance's market-data mirror, Binance.US, Coinbase, Kraken | Live. If Binance is blocked where you are, Coinbase and Kraken take over |
| US stocks, ETFs, NDX | Yahoo when reachable, Nasdaq's public API | About 10 years of daily history. Intraday history is today's session only unless Yahoo is reachable |
| Forex | Yahoo, then Kraken (your own OANDA token goes first, below) | Kraken gives the last 720 bars per timeframe |
| CME futures: NQ, MNQ, ES, MES | Yahoo's continuous front month (type `NQ`, `MNQ`, `MES` or `ES1!`) | About 10 minutes delayed, and the chart says so. Live with your own Polygon futures key (below) |
| Crypto perpetual futures | Binance USD-M futures, then Bybit (type `BTCUSDT.P` or `BTC.P`). `BYBIT:BTCUSDT.P` or `BLOFIN:BTCUSDT.P` picks that exchange's own perpetual | Live |
| Indices, other futures, non-US stocks | Yahoo (type `YAHOO:^FTSE`, `YAHOO:GC=F`, `YAHOO:VOD.L`) | Only when Yahoo isn't rate limiting your connection |
| Deriv synthetic indices (Volatility 75, Boom, Crash, Jump, Step) and Deriv's forex | Deriv's public feed (type `R_75`, `BOOM1000` or `DERIV:frxEURUSD`; search "vol 75") | No account needed. Needs Node 22 or newer. Deriv keeps about a year of daily bars |
| Economic calendar | Forex Factory's weekly feed | This week only |

`npm run doctor` tells you which sources work from your connection.

Charts keep themselves complete. Candles missed while a phone or laptop slept, a tab was in the background, a few refreshes failed, or the bridge switched over are fetched as soon as the chart notices, so none is missing. When the bridge goes off, NinjaTrader's last candles stay on the end until the delayed data catches up. A reload that fails keeps the chart and tries again. Every half a minute each chart also checks that its indicators are all drawn and redraws any that aren't. The ⟳ next to a chart's symbol reloads it by hand.

## Your own data feed (optional)

The public sources need no account. If you have a market data key, add it and charts use it first. When your key can't load a chart, the public sources carry it and the chart says why. Every chart's legend names the source it's on.

| Provider | Covers | What it costs |
|---|---|---|
| Alpaca | US stocks and ETFs, any timeframe | A free account at alpaca.markets gives live prices on the IEX feed. Alpaca's paid plan adds the full market feed (`"feed": "sip"`) |
| Polygon (now called Massive) | US stocks, any timeframe | The free plan is end-of-day only, 5 requests a minute. Paid plans are 15-minute delayed or live |
| Polygon futures | NQ, MNQ, ES and MES, 1m to 1D | A Polygon futures plan; the Advanced plan is live. Charts the front contract (NQZ6 and so on), which moves to the next one 8 days before expiry |
| OANDA | Forex and metals (EURUSD, XAUUSD), and anything your account lists as `OANDA:XAU_USD` or `OANDA:NAS100_USD`, 1m to 1D | A token from a free demo account or a real one. These are OANDA's own prices, not exchange data, so `NAS100_USD` is OANDA's index CFD price and not CME futures. What you can chart depends on your account and country |

Put your keys in `data/feeds.json` (make the file with any text editor, and leave out the provider you don't use):

```json
{
  "alpaca": { "keyId": "PK...", "secretKey": "...", "feed": "iex" },
  "polygon": { "apiKey": "..." },
  "oanda": { "token": "...", "account": "practice" }
}
```

For OANDA, use `"account": "practice"` with a demo account's token and `"live"` with a real account's. Each token only works on its own server.

For Alpaca, sign up at alpaca.markets and generate an API key pair in your dashboard (a paper trading account's keys read market data too). Quant Terminal only reads prices with it.

The file stays on your computer. The data folder isn't in git, updates leave it alone, and each key goes only to its own provider, in a request header. A change to the file applies on the next chart load. `npm run doctor` checks each key you added.

## Your own data files

The strategy tester's **Your own data** row imports two kinds of CSV, kept in `data/imports/` on your computer.

- **Bars.** Columns `time, open, high, low, close, volume`, one symbol per file. An Alpaca export (`symbol, timestamp, open, ...`), a TradingView export and MetaTrader's separate date and time columns all read as they are. Times can be ISO (`2026-10-14T14:30:00Z`), `2026-10-14 14:30:00` (read as UTC) or Unix seconds. The file charts as `CSV:NAME` on its own timeframe and any longer one, built from its bars (1-minute bars give 5m, 1h, 1D and the rest), and backtests like any other symbol. Charts and tests use the most recent 20,000 bars at the timeframe you pick.
- **Signal.** Columns `time, position`, where position is `1` (long), `0` (flat) or `-1` (short), or the words long, short and flat. Each row is the position to hold from that bar's close; it fills at the next bar's open, like every signal in the tester. The file becomes an indicator (`custom/signal-<name>.js`) and loads into the tester as rules, so **Run on chart** and **Run quant checks** test your strategy exactly as your own code decided it. Open the bars the signal was made on first.

With no settings to vary, a signal gets the deflated Sharpe, cost stress and Monte Carlo checks; walk-forward, overfitting and nearby settings need a setting like an indicator's length. `POST /api/import/bars?name=NAME` and `POST /api/import/signal?name=NAME` take the CSV as the request body, for scripts (see [`docs/api.md`](docs/api.md)).

## Your own indicators

Each custom indicator is a JavaScript file in `custom/`, in one standard format: [`docs/custom-indicators.md`](docs/custom-indicators.md) sets out the inputs, outputs, plotting and how to add one, and [`docs/indicator-template.js`](docs/indicator-template.js) is a file to start from. Every indicator is checked against the format before it loads, and a file that doesn't fit is refused with each problem named. This one is included as an example:

```js
export default {
  name: 'EMA ribbon squeeze',
  overlay: true,
  inputs: [{ key: 'fast', label: 'Fast EMA', type: 'int', default: 8 }, { key: 'slow', label: 'Slow EMA', type: 'int', default: 34 }],
  outputs: [{ key: 'fast', label: 'Fast', kind: 'line', color: '#26a69a' }, { key: 'slow', label: 'Slow', kind: 'line', color: '#ef5350' }],
  calc(bars, p, ta) {
    const close = ta.source(bars, 'close');
    return { fast: ta.ema(close, p.fast), slow: ta.ema(close, p.slow) };
  },
};
```

`ta` has `sma, ema, rma, wma, hma, rsi, atr, stdev, highest, lowest, crossover, crossunder, source` and `compute(id, bars, params)` for any built-in indicator. Return `markers` to put arrows or labels on the chart. To turn a Pine `alertcondition` into an alert, return the signal as an output (1 or 0) and alert on it: [`docs/alert-example.js`](docs/alert-example.js) is a working one.

## Strategy format

The tester, alerts and screener share one rule format, so an AI agent can write strategies for you:

```json
{
  "indicators": { "fast": { "id": "ema", "params": { "length": 9 } }, "slow": { "id": "ema", "params": { "length": 21 } } },
  "entryLong": [{ "left": "fast", "op": "crossesAbove", "right": "slow" }],
  "exitLong": [{ "left": "fast", "op": "crossesBelow", "right": "slow" }],
  "stopLossPct": 5, "feePct": 0.1, "slippagePct": 0.05
}
```

Entry conditions must all be true. Exits need all of theirs too, unless you set `"exitMatch": "any"` to exit on whichever one fires first. `"maxBarsInTrade": 10` closes a trade after 10 bars if nothing else has.

`"spreadPct"` is the bid to ask spread: buys fill at the ask, sells at the bid, and stops trigger on that side (the tester's Live spread button reads it from Binance, Coinbase or Kraken). `"intrabar"` sets how stops and targets fill inside a bar: `"worst"` (stop first when a bar touches both, the default), `"ohlc"` (TradingView's path: open, the nearer of high and low, the other, close) or `"magnifier"` (the real lower-timeframe bars inside each bar, like TradingView's bar magnifier).

Operators: `>`, `<`, `>=`, `<=`, `crossesAbove`, `crossesBelow`, `crosses`. Operands: a number, a price field (`close`, `high`, `hl2`...), an indicator key, or `key.output` such as `macd.signal`. Signals use a bar's close and fill at the next bar's open.

A backtest shows how rules did on past prices. It doesn't tell you whether the result was luck.

## Drive it from your own code

Everything in the app runs through a local HTTP API on your computer, so your own scripts can use it: bars and quotes, backtests with the quant checks (`POST /api/backtest`), alerts with webhooks, and a live stream of alerts as they fire. [`docs/api.md`](docs/api.md) lists every request. `examples/` has working Python and Rust programs, with nothing extra to install:

```bash
python3 examples/python/quant_terminal.py
cd examples/rust && cargo run --release
```

Add `--listen` to either one to print alerts as they fire.


## Commands

| Command | What it does |
|---|---|
| `npm start` | Start and open your browser (http://localhost:3777, or the next free port) |
| `npm run serve` | Start without opening a browser |
| `npm run doctor` | Check Node and which data sources you can reach |
| `node scripts/pc.js` | Check this PC is set up to run smoothly: Git and the branch it follows, the running copy is this folder's current version (not an old one, not two), automatic updates, starting with Windows, old scheduled tasks in the way, NinjaTrader's add-on. `node scripts/pc.js fix` puts right what it can and says what it did |
| `node scripts/pack-update.js` | Pack this folder's version into one `quant-update-….mjs` file, for Settings > Updates > **Install from a file** (for a version that isn't on GitHub) |
| `npm test` | Offline tests (indicators, backtester, server) |
| `npm run smoke` | Start the server and check it serves live data |
| `npm run compare -- BTCUSDT 1D 2026-10-10` | Print indicator values for one bar, to check against another charting tool |

**Tabs** sit in their own row at the very top, like a browser's (in the title bar itself when Quant Terminal is installed as an app; the first time, click the small arrow by the window buttons, "Hide title bar"). Each tab is a set of charts. **+** opens a new chart in a tab of its own; × closes one (Undo brings it back, and so does **Deleted lately** at the bottom of Views, for 60 days; the drawing tools have the same for drawings); right-click a tab (hold it, on a phone) to pin, rename, duplicate or close it; pinned tabs stay on the left and can't be closed by mistake; drag tabs to reorder them; Tab steps through them. Tabs made with + are named by what's on them.

**Friends** get in through the public link (`node scripts/remote.js public` on the PC, or `node scripts/cloud.js public` so it opens even with the PC off; see PHONE.md and CLOUD.md): they open it in any browser and sign in with the profile you made them, with delayed futures only. Everything through the link signs in, and nothing over it can change what runs on the PC.

Only one copy runs per folder: starting it again (start.bat while it's already running, say) opens the one running, so alerts are never sent twice. `PORT=4000 npm start` picks a port. Quant Terminal also answers on your home network (`http://<this PC's address>:3777`), so a phone on the same Wi-Fi can open it without Tailscale. A device on the Wi-Fi always signs in once with your name and password (set them first at the PC: Settings > People and sign-in), even before you add anyone; this PC itself and Tailscale don't ask until you add someone. `HOST=127.0.0.1 npm start` keeps it to this PC only.

## Limits

- It runs on your computer. Close the laptop and alerts stop.
- No broker connection of its own. Orders go through your own NinjaTrader, and are off until you turn them on.
- Free data: crypto is strong, US stocks are daily-first, and non-US markets depend on Yahoo.
- No social feed, no mobile app, no cloud sync.

## Licence and credits

MIT for this project's code. The chart engine is TradingView's open-source [Lightweight Charts](https://github.com/tradingview/lightweight-charts) (Apache 2.0), and the chart keeps TradingView's attribution logo as its licence asks. Quant Terminal isn't affiliated with or endorsed by TradingView, Inc. See `NOTICE`.

Nothing here is financial advice.
