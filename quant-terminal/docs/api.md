# Local API: drive Quant Terminal from your own code

Everything the app does goes through a small HTTP API on your own computer, so your scripts can use it too: pull bars and quotes, run backtests with the quant checks, and set alerts that call your webhook. Working examples in Python and Rust are in [`examples/`](../examples).

- **Address:** `http://127.0.0.1:3777` (or the port `npm start` printed). `PORT=4000 npm start` picks one.
- **This computer only**, unless you set up the phone link (Tailscale): the server answers requests addressed to `localhost`, `127.0.0.1` or your own Tailscale names, and once you've added someone, those need a sign-in.
- **Writes need one header.** Every `POST`, `PUT`, `PATCH` and `DELETE` carries `x-qt: 1`. Reads need nothing.
- **JSON in and out.** Errors come back as `{ "error": "..." }` with a 4xx or 5xx status.
- **Times** are Unix seconds (UTC). Symbols are `EXCHANGE:TICKER` like the app's search (`BINANCE:BTCUSDT`, `US:AAPL`, `FX:EURUSD`, `CME:NQ1!`), and plain tickers (`btc`, `aapl`) are resolved for you.
- **Timeframes:** `1m`, `5m`, `15m`, `1h`, `4h`, `1D`, `1W`, `1M`, and custom ones like `7m`, `2h`, `3D`.

The API reads data and runs research. Orders aren't for scripts: they need your password on a device first, and a page that is open and live (`/api/orders`, `lib/orders.js`).

## Signing in (once you've added someone)

| Request | Returns |
|---|---|
| `POST /api/login` `{ name, password }` | Signs in (a cookie). `{ name, owner, recoveryCode }`, the code only when a new one was made. With a password the owner gave: `{ mustChange, ticket, name }` and no cookie yet |
| `POST /api/login/new-password` `{ ticket, password }` | Your own password after one you were given (the ticket lasts 10 minutes, once). Signs in, with a new recovery code |
| `POST /api/login/recover` `{ name, code, password }` | Forgot your password: your recovery code sets a new one and signs you in, with a new code. Wrong codes count towards the same lock as wrong passwords |
| `POST /api/me/recovery` `{ password }` | A new recovery code (the old one stops working) |

Five wrong tries from one address lock that name there for 15 minutes; 25 from the internet together lock it on the public link only. One address gets at most 10 tries a minute, and the public link and home each get at most 30 a minute in all. A sign-in lasts a year, or until 90 days unused.

## Market data

| Request | Returns |
|---|---|
| `GET /api/health` | `{ ok, version, commit, started, providers, feeds, alerts }`: is it running, which version (git commit) and since when, which sources answer, which of your own keys are set |
| `GET /api/update` | Owner only. `{ ok, current, behind, commits, latest, canUpdate, reason, testsFailed, previous, lastNote, auto }`: what this copy runs and what's new on GitHub (it fetches first). `auto` is `{ on, quietNow, next, last, cloud }` for updates by themselves |
| `POST /api/update` | Owner only. Runs the new version's own tests on a separate copy (a git worktree), moves to it (fast-forward only), checks it starts, then restarts on the same port. `{ from, to, sha, tests, commits, restarting }`. `?skipTests=1` only for a version whose tests already failed here |
| `POST /api/update/undo` | Owner only. Back to the version before the last update, then restarts |
| `POST /api/update/auto` | Owner only. `{ on }`: updates by themselves while futures are closed (Mon to Thu 5:00 to 5:45 PM New York, Fri 5 PM to Sun 5:45 PM, and CME holidays) |
| `POST /api/update/addon` `{ machine? }` | Owner only. Puts the new NinjaTrader add-on in now, instead of within a minute or, after one that didn't load, half a day later. `machine`: `laptop` for the laptop's, else the PC's. 409 while futures are open. Each machine's add-on is in `GET /api/machines` as `addon`: `{ state, runs, want, loads, text, button }` |
| `GET /api/resolve?symbol=btc` | `{ id, exchange, ticker }`: what a typed symbol means |
| `GET /api/search?q=apple` | Up to 30 `{ symbol, name, type, exchange }` matches |
| `GET /api/candles?symbol=BTCUSDT&tf=1h&limit=500` | `{ symbol, tf, provider, candles: [{ time, open, high, low, close, volume }], notes, last }`, oldest first. `last` is when the newest price is from (Yahoo only). `limit` is 10 to 20000 (default 1500) |
| `GET /api/quotes?symbols=BTCUSDT,AAPL` | `{ "BINANCE:BTCUSDT": { price, changePct, volume }, ... }`, up to 200 symbols |
| `GET /api/hours` | `{ us: { years, closed, early }, live }`: NYSE's calendar as last read, and markets whose trades say something else than their calendar, `{ "cme:index": { open, since, to } }`. `hours` in `/api/bridge` changes when it does |
| `GET /api/screener?universe=crypto` | Screener rows for `crypto`, `stocks` or `etf` |
| `GET /api/calendar` | This week's economic events |
| `GET /api/earnings?days=5`, `GET /api/dividends?days=5` | US earnings and dividends for the next trading days |
| `GET /api/news?symbol=AAPL` | Headlines |
| `GET /api/indicators` | Every indicator id with its inputs (key, type, default) and output keys |
| `GET /api/financials?symbol=AAPL&frequency=annual` | Income statement, balance sheet, cash flow and ratios |

`provider` and `notes` say where the bars came from (and whether they're delayed), the same text the chart shows.

## Backtests

`POST /api/backtest` runs the strategy tester on the server. The strategy is the same JSON the tester's "Edit as JSON" shows (the README's Strategy format section):

```json
{
  "symbol": "BTCUSDT",
  "tf": "1D",
  "limit": 1500,
  "strategy": {
    "indicators": { "fast": { "id": "ema", "params": { "length": 9 } }, "slow": { "id": "ema", "params": { "length": 21 } } },
    "entryLong": [{ "left": "fast", "op": "crossesAbove", "right": "slow" }],
    "exitLong": [{ "left": "fast", "op": "crossesBelow", "right": "slow" }],
    "feePct": 0.1, "slippagePct": 0.05
  },
  "quantChecks": true,
  "equity": false
}
```

It returns `{ symbol, tf, provider, bars, from, to, stats, trades }`:

- `stats`: `netProfitPct`, `buyHoldPct`, `maxDrawdownPct`, `totalTrades`, `winRatePct`, `profitFactor`, `sharpe`, `sortino`, `avgTradePct`, `exposurePct` and more.
- `trades`: `[{ side, entryTime, exitTime, entryPrice, exitPrice, pnlPct, bars, entryReason, exitReason }]`.
- `equity` (when you send `"equity": true`): `[{ time, value }]` per bar.
- `quantChecks` (when you send `"quantChecks": true`): `{ passed, total, gates: [{ label, value, pass }], walkForward, monteCarlo }`. The same walk-forward, overfitting, deflated Sharpe, cost stress, nearby settings and Monte Carlo checks as the tester's gold box.

`POST /api/scan` checks rules on the latest bar of many symbols at once: `{ symbols: [...], tf, indicators, rules: [{ left, op, right }] }` returns `[{ symbol, pass, passes, close }]`.

Indicator ids are the built-in ones (`ema`, `rsi`, `macd`, `bb`...) and your own (`custom:<file name>`). `GET /api/indicators` lists every one with its inputs and outputs.

## Your own data files

| Request | Does |
|---|---|
| `POST /api/import/bars?name=NAME` | Body: an OHLCV CSV. Saves it and returns `{ symbol: "CSV:NAME", bars, tf, from, to }`. Chart or backtest it as `CSV:NAME` on its own timeframe or longer |
| `POST /api/import/signal?name=NAME` | Body: a `time, position` CSV (1, 0, -1). Returns `{ id, strategy }`: send that `strategy` to `/api/backtest` with the bars it was made on |
| `GET /api/imports` | Your imported bar files |

The README's "Your own data files" section has the column and time formats.

## Your trades of the day

Read from NinjaTrader (its add-on 1.2.0 or later) and erased at the end of the day. Owner only, and only on your private links: the public link, the cloud copy and people you let in get a 403.

| Request | Returns |
|---|---|
| `GET /api/trades` | `{ status, settings, choices, accounts, trades, removed, erasesAt }`. One trade per round trip, a copied one once with `accounts` (how many it was on) and `totalPnl`. Times are Unix **milliseconds**; `pnl` and `totalPnl` are before commission, `net` and `totalNet` after it, and `fees` is that commission (an estimate). `status` is `ok`, `waiting`, `closed` (NinjaTrader isn't answering), `oldAddon` or `off`. `removed`: the ones you took out of the day, in the same shape |
| `PUT /api/trades` | Changes its settings: `on`, `account`, `lead` (15, 30 or 60 minutes before the entry), `tail` (2, 5 or 15 after the exit), `erase` (`midnight` or `futures`), `mini` and `micro` (your commission for one contract in and out, in dollars; `null` for the usual rate). `on: false` erases what's kept |
| `PUT /api/trades/removed` | `{ id, removed: true }` takes a trade out of the day's list and total on this app, `removed: false` puts it back; answers like `GET /api/trades`. NinjaTrader isn't touched |
| `GET /api/trades/replay?id=<id>` | One trade's candles: `minutes` for the day before it, `fine` (every `step` seconds) from the lead-up on, each `[time, open, high, low, close, volume]` |

## Indicators shared with a friend

Owner only; changes only on your private links. How it works: [custom-indicators.md](custom-indicators.md#sharing-with-a-friend).

| Request | Does |
|---|---|
| `GET /api/shared` | `{ friend, out, in, can, me, checkedAt, trouble }`: who you're connected with, what you share, what they do (`state`: `new`, `added` or `changed`). `?check=1` looks on the other side first |
| `GET /api/shared/code?id=ID` | The code of one your friend shares, as text |
| `POST /api/shared/friend` | `{ name, me }`: a new code for your friend (needs a cloud copy) |
| `POST /api/shared/join` | `{ code }`: connects with the friend who made it |
| `POST /api/shared/share` | `{ file, on }`: shares one of yours as it is now, or stops |
| `POST /api/shared/add` | `{ id, hash }`: adds one of theirs, or its new version: exactly the one with that `hash` |
| `POST /api/shared/leave` | Ends the connection on both sides |

## Alerts and webhooks

Alerts run inside the app every 15 seconds, as long as it's running.

| Request | Does |
|---|---|
| `GET /api/alerts` | Lists alerts |
| `POST /api/alerts` | Adds one (body below) and returns it with its `id` |
| `PATCH /api/alerts/<id>` | Changes fields, e.g. `{ "active": false }` |
| `DELETE /api/alerts/<id>` | Deletes it |
| `GET /api/alerts/log` | The last 500 times an alert fired |
| `POST /api/alerts/check` | Checks every alert now instead of waiting |
| `GET /api/events` | A live stream (server-sent events) with an `alert` event each time one fires, a `notice` when live data stops or comes back, and `trades` when your trades of the day changed |

```json
{
  "symbol": "BINANCE:BTCUSDT", "tf": "1h",
  "conditions": [{ "left": "close", "op": "crossesAbove", "right": 100000 }],
  "match": "all",
  "indicators": {},
  "trigger": "oncePerBarClose",
  "webhook": "https://your-server.example/hook",
  "message": "BTC closed above 100k"
}
```

- `op`: `>`, `<`, `>=`, `<=`, `crossesAbove`, `crossesBelow`, `crosses`. Up to 5 conditions; `match` is `all` or `any`.
- `trigger`: `once` (then it switches off), `oncePerBar` or `oncePerBarClose`.
- `watchlist`: send the name of one of your watchlists instead of `symbol` and the alert checks every symbol on it. `once` then means once per symbol, and each event's `symbol` says which one fired.
- `webhook`: when it fires, the app POSTs JSON to this URL. Discord, Slack and Telegram URLs get their own message format; any other URL gets `{ text, alert, event }`, where `event` is `{ alertId, symbol, tf, text, price, barTime, at }`. That's the hook for your own code: point it at a small server of yours and act on the alert there.
