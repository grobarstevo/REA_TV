# Live data from my NinjaTrader account's API: notes for building it

Read from NinjaTrader's API docs on 2 Dec 2026, which now hold the Tradovate API docs. https://api.tradovate.com/ is only a title page. Check exact spellings against the live pages while building, since these notes came from a summary of them.

My account details (username, password, API client ID and secret) are **not** written here or anywhere in GitHub. I type them into the app's login prompt on my own machines.

## The plan

- **PC on:** live data through the bridge, which uses NinjaTrader's own connection, so nothing extra connects to my account.
- **PC off:** the cloud copy signs in through the API and streams live prices, the order book and chart bars. The phone gets live data with no PC.
- **Why only then:** see "Connection limits" below. A third login can disconnect NinjaTrader or LockoutSync.

## First test (two minutes)

1. Sign in through the API and look at `hasMarketData` in the reply.
2. Open the market-data socket and ask for NQ's live price.
   - If prices come back: build it.
   - If the reply says no market data for API apps: ask NinjaTrader to switch it on.

## Connection limits (important)

- **One simultaneous market-data connection per customer by default**, more with a subscription. The oldest is disconnected when the limit is reached. ([market data](https://docs.ninjatrader.com/market-data.md))
- **Two token sessions per user at a time**: a third closes the oldest. ([authentication](https://docs.ninjatrader.com/api/authentication))
- Ask NinjaTrader how many my account allows, alongside NinjaTrader desktop and LockoutSync.

## Hosts

| What | Live | Demo |
|---|---|---|
| REST | `https://live.tradovateapi.com/v1` | `https://demo.tradovateapi.com/v1` |
| Market-data WebSocket | `wss://md.tradovateapi.com/v1/websocket` | `wss://md-demo.tradovateapi.com/v1/websocket` |

The docs say not to hard-code hosts: the sign-in reply says which to use (Dynamic API Hosts page, not read yet).

## Signing in

- `POST /v1/auth/accesstokenrequest` with a JSON body: `name`, `password`, `appId`, `appVersion`, `cid`, `sec`, `deviceId`.
  - `cid` and `sec` come with the API key.
  - `deviceId` is my own fixed ID, up to 64 characters.
- The reply includes `accessToken` (REST), `mdAccessToken` (market data), `expirationTime`, `userId`, `hasMarketData` and `hasLive`.
- Tokens last **80 minutes**. Renew about 15 minutes before they expire (`renewAccessToken`; check its exact path). Signing in again starts a new session, which counts toward the limit above.
- **Failed sign-ins are punished**:
  - The reply carries `p-ticket` and `p-time`: wait `p-time` seconds, then resend with the `p-ticket`.
  - If `p-captcha` is true, no app can retry for about an hour.
  - So the app must never retry a wrong password in a loop.

## WebSocket protocol

- On open the server sends `o`.
- **Heartbeat:** the server sends `h` about every 2.5 s. The client must send `[]` every 2.5 s, or it's disconnected.
- **Request:** `endpoint\nid\nquery\nbody`, with the newlines kept even when parts are empty.
  - Authorize: `authorize\n1\n\n<mdAccessToken>`, which answers `a[{"s":200,"i":1}]`.
- **Server frames:** `a[...]` arrays.
  - Responses: `{"i":<id>,"s":<status>,"d":...}`
  - Events: `{"e":"md"|"chart"|"props"|"shutdown","d":...}`
  - Close: `c[code,"reason"]`
  - `shutdown` reasons include `ConnectionQuotaReached`.

## Market data

- **Quotes:** `md/subscribeQuote` / `md/unsubscribeQuote` with `{"symbol":"NQZ6"}`.
  - Event: `{"e":"md","d":{"quotes":[{"timestamp","contractId","entries":{...}}]}}`
  - Entries: `Bid`, `Offer` and `Trade` (each `price`, `size`), `TotalTradeVolume`, `HighPrice`, `LowPrice`, `OpeningPrice`, `SettlementPrice`, `OpenInterest`.
- **Order book:** `md/subscribeDOM` / `md/unsubscribeDOM`.
  - Event: `{"e":"md","d":{"doms":[{"contractId","timestamp","bids":[{"price","size"}],"offers":[...]}]}}`
- **Chart bars:** `md/getChart` with:
  - `symbol`
  - `chartDescription`: `underlyingType` (`MinuteBar`, `DailyBar`, `Tick`...), `elementSize`, `elementSizeUnit` (`UnderlyingUnits`), `withHistogram`
  - `timeRange`: `asMuchAsElements`, `closestTimestamp`, `asFarAsTimestamp`
  - The reply holds `historicalId` and `realtimeId`.
  - Event: `{"e":"chart","d":{"charts":[{"id","td","bars":[{"timestamp","open","high","low","close","upVolume","downVolume","bidVolume","offerVolume"}]}]}}`. Volume = `upVolume + downVolume`.
  - Cancel with `md/cancelChart {"subscriptionId": ...}`. Check which id it wants.
- One subscription per type per contract. Keep track of them to unsubscribe.

## Contracts

- Names like `ESM7`, `CLZ6`, `6EZ6`, `YMZ6`: root, month code, last digit of the year.
- No front-month lookup on the pages read. `contract/rollcontract` (`{"name":"NQZ6","forward":true,"ifExpired":true}`) looks like the way to find the next contract. Quant Terminal also knows the front month for the index futures (`frontContract` in `lib/feeds.js`).

## Pages

- https://docs.ninjatrader.com/api/authentication
- https://docs.ninjatrader.com/api/websockets
- https://docs.ninjatrader.com/market-data/authentication
- https://docs.ninjatrader.com/market-data.md
- Not read yet: `/market-data/getting-started`, `/market-data/websockets`, `/api/dynamic-api-hosts`, `/api/conventions`, `/api/oauth`
