# Quant Terminal audit, 2 December 2026

An audit of Quant Terminal for one job: **day trading CME futures, with live data from NinjaTrader 8**.

## How it was checked

- The app's tests plus mine: **327 tests, all passing**. (PTQ's 12 tests were removed along with PTQ.)
- The app's own readiness check (`node scripts/check.js`): **READY**, with every public data source answering.
- Every tab opened on an NQ chart in a real browser, with live charts from the demo bridge: **no errors**.
- Each change below tried in the browser as well as by tests, including the bridge going off and coming back, and a contract roll in the middle of a session.
- Not checked yet: the NinjaTrader add-on inside real NinjaTrader, which only runs on Windows. That's step 2 tomorrow.

## Scores

| Area | Before today | Now | What would make it a 10 |
|---|---|---|---|
| Charts and indicators | 7 | **9** | A side-by-side check with TradingView |
| Live CME data (NinjaTrader) | 0 | **8** | Compiled and checked against NinjaTrader tomorrow |
| Futures rolls | 4 | **9** | Checked against NinjaTrader's roll dates tomorrow |
| Order book (Book tab) | 0 | **7** | Click a price to place a paper order |
| Paper trading futures | 3 | **8** | Margin and a daily loss limit |
| Strategy tester on futures | 4 | **8** | A fixed number of contracts per trade |
| Alerts | 6 | **9** | Checked live tomorrow with your indicators |
| No marketing | 2 | **10** | Done |
| Your Pine indicators | 0 | **9** | A side-by-side check with TradingView on your PC |

**Overall: about 9 out of 10 today.** It gets to 10 once the add-on compiles on your PC and your indicators match TradingView side by side.

## Done today

1. **Live CME data from NinjaTrader**, the **Book** tab (Level 2), 15 more CME markets and TradingView symbol names.
2. **The trading day on futures starts at 6pm New York**, so VWAP, pivots and previous-day high/low match TradingView and NinjaTrader. Before, they reset at 7pm or 8pm.
3. **Paper trading in contracts** at their real value per point (NQ $20, MNQ $2, ES $50, CL $1,000...), with stops and targets in points and fees per contract.
4. **Strategy tester sized for futures**: one tick of slippage and your fee per contract instead of crypto-sized costs (which came to about $1,260 a round trip on NQ). Results in points and dollars per contract.
5. **Alerts like TradingView's**:
   - They never expire.
   - Triggers: Only once, Once per bar, Once per bar close, and the new **Once per minute**.
   - Price alerts catch a spike through your level between checks, using the bar's highs and lows.
   - A new alert only reacts to prices after you make it.
   - Crossings count from the previous bar's close, as in Pine.
   - Indicators run on 1,500 bars, so values match your chart.
   - Messages take `{{ticker}}`, `{{close}}` and other placeholders.
   - CME futures alerts are checked every 3 seconds.
6. **Rolls**:
   - `NQ1!` follows NinjaTrader's front month, checked every 10 minutes.
   - On roll day an open chart reloads onto the new contract and tells you.
   - History joins older contracts like TradingView's `NQ1!` (real prices, not adjusted), with NinjaTrader's adjusted style as a setting.
   - Named contracts like `GCG2027` and `NQH2027` work everywhere.
7. **Zero marketing**:
   - Removed the academy banner, the Help link to the maker's site, the PTQ tab and "Check with PTQ" (and its connector), and the "Bonus" labels.
   - What stays: the license notices, which the licenses require, and the small TradingView logo on the chart, which the chart library's license asks for.
8. **BRIDGE ON / BRIDGE OFF button**, green or red, checked every 5 seconds, with details on hover. When it changes, futures charts switch between live and delayed by themselves.
9. **Your watchlist** (21 symbols, your order) is built in, and so are your TradingView favourites as tabs: **NQ** (3m top left, 5m top right, 15m across the bottom), **GC** (the same on gold) and **Mobile** (NQ 5m), each chart with its indicators in your order ([pine/README.md](pine/README.md)). The app opens on NQ.
10. **A fold arrow under each chart's indicator list** hides the indicators' names and values and shows them again (the lines stay on the chart), like TradingView. Each chart remembers it.
11. **Views as tabs, and Save with sync**:
    - **Rearrange charts by dragging**: with 2 or more charts, hover a chart to see a handle (six dots) at its top; drag it onto another chart and the two swap places. The layout stays the same, and the new order is saved with the tab. New layout: **3 charts: 2 top, 1 below** (yours), next to the 1 big + 2 right one.
    - **Each device keeps its own tab**: your phone can sit on Mobile while the PC stays on NQ. Switching tabs no longer makes your other devices reload.
    - Tabs above the charts each hold a set of charts (symbols, timeframes, indicators, layout). Click **+** to add one; double-click a tab to rename it.
    - **Save** puts your views, watchlists, drawings, settings and alerts in your OneDrive, Dropbox or Google Drive folder. Changes follow by themselves a few seconds later.
    - Quant Terminal on another computer with the same folder picks up where you left off when it opens.
    - Your data feed keys never leave the computer they're on.
12. **Phone and laptop through Tailscale**: the app answers your own devices at your private Tailscale address (and nothing else), installs from Chrome as an app with its own icon, and shows a plain "Can't reach your PC" page when the PC is off. The phone screens come next ([PHONE.md](PHONE.md)).
13. **Clean charts**: the notes about the data (delayed, which contract, practice data) show when you hover a chart's name, not on the chart. The BRIDGE button says live or delayed.
14. **Bar close countdown** under the last price on the price scale, like TradingView (minute and hour charts; hidden when the market's closed). It counts to the real close: the 2pm New York 4-hour candle on futures ends at 5pm, not 6pm. On light candles its text turns dark so it stays readable. Settings can hide it.
15. **Alerts to your phone, always**: one Discord (or Telegram) link in Settings gets every alert, as messages from "Quant Terminal".
16. **Always-on cloud copy, ready to set up** ([CLOUD.md](CLOUD.md)): the PC and the Google Cloud copy keep each other up to date, its alerts take over only while the PC is off, and the phone switches to it by itself when the PC can't be reached (with a "Delayed · cloud copy" tag on the charts) and back when the PC is on again. Tested in a phone-sized browser: off, over, and back. Tested with two real copies: changes cross both ways, alerts hand over and back, and nothing gets in without their shared key.
17. **Chart times follow your PC's time zone.** New York, Chicago and London are also offered in Settings, but there's nothing to set.
18. **Your TradingView indicators, with your settings as the defaults** ([pine/README.md](pine/README.md)): PO3, UT Bot 2/1 and 2/300, ORB, Pivots, Clock + Bar Countdown, MSB-OB, Support and Resistance with Breaks, SATS and Smart Money Concepts. Each one follows its Pine script bar by bar, and its alerts are there to set (UT BOT Buy/Sell, MSB, Support/Resistance Broken, SATS Buy/Sell by grade, TP1-TP3, SL, Smart Money BOS/CHoCH, order block breakouts, equal highs/lows, FVGs...). Your NQ, GC and Mobile tabs open with them, chart by chart as in your TradingView screenshots. Indicator settings now have headings, like TradingView's.
19. **Every other script in your Drive folder, rewritten too** (14 more, in the Indicators list under Custom): ADX & DI, Chandelier Exit, Supertrend, Simple Moving Averages, Linear Regression Candles, CM MACD, STC, Stochastic OTT, Ripster EMA Clouds, Rolling POC, Key Levels Spaceman, Dynamic S/R MTF, Edo Liquidity Zones and the Custom Watermark, each with your settings as the defaults. What couldn't come across is listed in [pine/README.md](pine/README.md) (the watermark's company and earnings rows, mainly).
20. **4-hour candles start where TradingView's do**, for every market:
    - **CME futures** (NQ, ES, YM, GC, SI, CL, ZB): 6pm, 10pm, 2am, 6am, 10am and 2pm New York (5pm, 9pm, 1am, 5am, 9am, 1pm Chicago). The 2pm one is 3 hours, to the 5pm close. 2-hour and 3-hour candles also count from 6pm.
    - **Forex and spot gold** (EURUSD, USDJPY, USDCAD, XAUUSD): 5pm, 9pm, 1am, 5am, 9am, 1pm New York.
    - **US stocks**: 9:30 and 1:30 (hourly at 9:30, 10:30...).
    - **FTSE and other exchanges**: their own open (8am London).
    - **Crypto**: midnight UTC (0, 4, 8, 12, 16, 20).
    - Before, every 4-hour candle started on UTC's clock, so futures candles began at 7pm New York in winter. NinjaTrader's own 4-hour bars are fixed too: its last bar of the day (2pm to 5pm) came through starting at 1pm. Checked against real Yahoo data for NQ, GC, EURUSD, AAPL, FTSE and BTC.
21. **Candle colours in one click**: the two-candle button next to the chart type opens presets and your own colours, and every chart changes at once (saved and synced). The default is your TradingView look: light cyan up (#80deea), light coral down (#f77c80), wicks a shade apart. The presets are Mine, Soft green/red, Sky/peach, Mint/lavender, Calm grey and Classic. Wicks and borders can be switched on or off there too. Settings has the same colours.
22. **Clock + Bar Countdown is off your charts**, as in TradingView. It's still in Indicators. Every ORB, GC's included, is the NY open's first 15 minutes (8:30 to 8:44 Chicago).
23. **Every timeframe from NinjaTrader's list, on any chart**:
    - **Quick buttons**: 1m, 3m, 5m, 15m, 30m, 1h, 4h, 1D, 1W and 1M.
    - **The arrow next to them** opens the full list, in order: Second (1, 2, 3, 4, 5, 10, 15, 30, 60), Minute (1, 2, 3, 4, 5, 10, 15, 30, 60), Day, Week, Month and Year. The one the chart is on is highlighted.
    - **The box after it** takes any timeframe, in words too: "15 min", "30 sec", "2 hours", "week", "year", or just "5" for 5 minutes.
    - **Year charts are new.** Each candle runs January to December.
    - **Second charts on futures** come from NinjaTrader, so they need BRIDGE ON. Without it the chart says so instead of showing nothing.
    - **Fixed on the delayed data**: weekly charts showed monthly candles; November was missing from monthly charts; daily candles in summer time (March to early November) were dated a day early; and after 6pm New York, the day that had just finished was missing.
24. **Older bars show the right hour on the time axis.** Each intraday bar now shows the clock time it had on its own date. Before, every bar used today's offset, so bars from before the 1 November clock change showed an hour off: in Chicago time, October's 5pm session opens showed as 4pm. Next March's change would have done the same to everything before it.
25. **The watchlist holds only what your NinjaTrader data streams live**: NQ, ES, GC, CL, SI and YM futures, in your TradingView order. Stocks, crypto, forex, spot gold (XAUUSD) and ZB (30-year Treasury bond futures) are off it. Anything else can still be charted by typing its name, on delayed data.

## Still to do, most important first

Quant is for charting only: no order placing is planned (3 Dec 2026).

1. **Compile the NinjaTrader add-on and check it** (tomorrow, checklist below). It was written without NinjaTrader to test against, so expect a small fix or two.
2. **The phone screens**, like TradingView's app (plan in [PHONE.md](PHONE.md)).

## Next idea: live data straight from my NinjaTrader account (no PC needed)

My NinjaTrader brokerage account already has approved API access and CME data. Quant Terminal could sign in through NinjaTrader's official API (the same way LockoutSync does, with my API key, never my password in chat) and stream live prices, the order book and chart bars from NinjaTrader's servers. It would work on the PC and on the cloud copy, so the phone gets live data with the PC off. The bridge stays as a backup.

First, a two-minute test with my account: ask the API for NQ's live price. If it answers, build it. If it says market data isn't allowed for API apps, ask NinjaTrader to switch that on.

**Careful:** NinjaTrader allows one market-data connection and two logins at a time by default, and a new one disconnects the oldest. So the cloud copy only uses my account while the PC is off; with the PC on, the bridge carries the data. Notes for building it: [docs/ninjatrader-api-notes.md](docs/ninjatrader-api-notes.md).

## Tomorrow's checklist

1. Install with the message in [README.md](README.md).
2. Compile the add-on in NinjaTrader. Paste any red errors to Claude.
3. `node scripts/ninjatrader.js check` says **READY**, and the top-right button turns green: **BRIDGE ON**.
4. Open `NQ1!` on 1 minute. The last price matches NinjaTrader's chart, and the note under the chart names the same contract as NinjaTrader.
5. Click ES, GC, CL, SI and YM in the watchlist. Each should be live from NinjaTrader too. If one says delayed, your data package doesn't cover its exchange (GC and SI are COMEX, CL is NYMEX, YM is CBOT); tell Claude and it comes off the list.
6. Add VWAP on NQ 5 minutes. It matches NinjaTrader's VWAP.
7. Open NQ on the daily chart. It goes back years.
8. Open the **Book** tab. It matches NinjaTrader's SuperDOM.
9. Close NinjaTrader for a moment. The button turns red (**BRIDGE OFF**) and NQ switches to delayed. Reopen it, and both come back.
10. Press **Save** above the charts. It finds your OneDrive folder by itself and says which one it used.
11. Set up Tailscale ([PHONE.md](PHONE.md)) and open Quant Terminal on your phone.
12. Set up the always-on Google Cloud copy ([CLOUD.md](CLOUD.md)) and add your Discord link in Settings > Alerts to my phone.
13. Test live data through my NinjaTrader account's API (see "Next idea" above).
14. Put Quant and TradingView side by side on NQ 5 minutes: the SATS BUY/SELL labels and scores, UT Bot signals, MSB boxes, Smart Money BOS/CHoCH labels and ORB lines should match. Note any that don't.
15. Open NQ on 4 hours in both. The candles open at 6pm, 10pm, 2am, 6am, 10am and 2pm New York, with the same highs and lows.
16. With BRIDGE ON, try NQ on 10 seconds, 3 minutes, 1 day, 1 week, 1 month and 1 year from the timeframe arrow. Each should match NinjaTrader's chart.

## Safe by design

- Quant Terminal only answers this computer (127.0.0.1).
- The NinjaTrader add-on is read-only. It can't place orders, and it never sees your account or logins.
- Everything you save stays in the `data` folder on your PC.
