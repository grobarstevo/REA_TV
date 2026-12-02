# Quant Terminal audit, 2 December 2026

An audit of Quant Terminal for one job: **day trading CME futures, with live data from NinjaTrader 8**.

## How it was checked

- The app's own tests and mine: **252 tests, all passing**.
- The app's own readiness check (`node scripts/check.js`): **READY**, with every public data source answering.
- Every tab opened on an NQ chart in a real browser, with live charts from the demo bridge: **no errors**.
- Each fix below tried in the browser as well as by tests.
- Not checked yet: the NinjaTrader add-on inside real NinjaTrader, which only runs on Windows. That's step 1 tomorrow.

## Scores

| Area | Before today | Now | What would make it a 10 |
|---|---|---|---|
| Charts and indicators | 7 | **9** | Your own Pine indicators added |
| Live CME data (NinjaTrader) | 0 | **8** | Compiled and checked against NinjaTrader tomorrow |
| Order book (Book tab) | 0 | **7** | Click a price to place a paper order |
| Paper trading futures | 3 | **8** | Margin and a daily loss limit |
| Strategy tester on futures | 4 | **8** | Contract rolls and a fixed number of contracts per trade |
| Alerts | 7 | **9** | Already sends to Discord, Slack or Telegram if you add a link |
| Your Pine indicators | 0 | **0** | Waiting for the code |

**Overall: about 8 out of 10 today.** It gets to 9 or 10 once the add-on compiles on your PC and your 6 to 8 indicators are in.

## Fixed today

1. **VWAP, pivots and previous-day high/low started the day at the wrong time on futures.** They reset at midnight UTC, which is 7pm New York in winter and 8pm in summer. CME's trading day starts at 6pm New York, which is where TradingView and NinjaTrader reset. Now every CME chart, alert, backtest and screener run starts the day at 6pm New York, all year round.
2. **Paper trading valued futures like stocks.** You bought a dollar amount, and a point was worth $1. Now you trade whole contracts at their real value per point (NQ $20, MNQ $2, ES $50, CL $1,000 and the rest). Stop loss and take profit are in points and land on the tick grid. Fees are per contract.
3. **The strategy tester charged crypto-sized costs on futures.** Its defaults came to about 30 NQ points a side, roughly $1,260 a round trip. Futures now default to one tick of slippage plus your fee per contract, and a **Futures costs** button sets them too. Results add net points, dollars per contract before and after fees, and points for every trade.
4. **Alerts on futures were checked only every 15 seconds.** CME futures on NinjaTrader are now checked every 3 seconds. Other markets stay at 15 seconds so the free data sources don't block you.
5. **The chart could only show your local time or UTC.** It still follows your PC's time zone by default; Settings also offer New York, Chicago (CME) and London time if you ever want them.
6. **Added earlier today:** live CME data through NinjaTrader, the Book tab (Level 2), 15 more CME markets, TradingView symbol names, and practice mode.

## Still to do, most important first

1. **Compile the NinjaTrader add-on and check it** (tomorrow, checklist below). It was written without NinjaTrader to test against, so expect a small fix or two.
2. **Rewrite your 6 to 8 Pine indicators.** Paste the code in the chat (see [pine/README.md](pine/README.md)).
3. **Check that NinjaTrader gives years of daily history for NQ.** NinjaTrader normally joins old contracts together for long charts. If daily NQ only goes back a few months, I'll make long charts and seasonals use the free daily history instead.
4. **Click-to-trade in the Book tab**: click a price to place a paper limit order there.
5. **Paper account margin and a daily loss limit**, so practice feels like a funded account.
6. **Older intraday bars can show one hour off on the time axis.** The axis uses today's offset from UTC for every bar, so bars from before the last daylight-saving change (1 November) show an hour off. Today's and recent bars are right.
7. **The "Part-Time Quant Academy" banner** is the app maker's ad. The × hides it for a week. I can remove it for good if you want.

## Tomorrow's checklist

1. Install with the message in [README.md](README.md).
2. Compile the add-on in NinjaTrader. Paste any red errors to Claude.
3. `node scripts/ninjatrader.js check` says **READY**.
4. Open `NQ1!` on 1 minute. The last price matches NinjaTrader's chart.
5. Add VWAP on NQ 5 minutes. It matches NinjaTrader's VWAP.
6. Open NQ on the daily chart. It goes back years (item 3 above).
7. Open the **Book** tab. It matches NinjaTrader's SuperDOM.
8. Paper trade 1 MNQ contract and close it. The dollar result should be the points times $2, minus fees.
9. Paste your first Pine indicator.

The chart's times follow your PC's time zone automatically, so there's nothing to set.

## Safe by design

- Quant Terminal only answers this computer (127.0.0.1).
- The NinjaTrader add-on is read-only. It can't place orders, and it never sees your account or logins.
- Everything you save stays in the `data` folder on your PC.
