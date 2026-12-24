# REA TV

My trading setup: **Quant Terminal**, a free charting app that runs on my own computer, plus live CME futures from NinjaTrader and my old TradingView indicators.

## What's in here

| Folder | What it is |
|---|---|
| `quant-terminal/` | The app. The official 1.0.0 release (first commit, unchanged), plus my additions in later commits |
| `quant-terminal/ninjatrader/` | The bridge: a NinjaTrader 8 add-on that sends live CME prices and the order book to the app. [Setup steps](quant-terminal/ninjatrader/README.md) |
| `quant-terminal/scripts/ninjatrader-api.js` | For later: tests live data through NinjaTrader's API, with no bridge (needs a Tradovate account with API access) |
| `pine/` | My TradingView indicators: which are rewritten for the app, with my settings, and which are next. [Status](pine/README.md) |
| `PHONE.md` | Using it from my phone and laptop through Tailscale, and the plan for the phone screens |
| `CLOUD.md` | The always-on copy on Google Cloud's free server, for when my PC is off (delayed data) |

## Added on top of the official app

- **Live CME futures from NinjaTrader**: NQ, MNQ, ES, MES, YM, MYM, RTY, M2K, CL, MCL, NG, GC, MGC, SI, HG, ZN, ZB, 6E and 6B, at any bar size, refreshing every second. If NinjaTrader is closed, charts fall back to the free data, about 10 minutes delayed, and say so.
- **Book tab**: the order book (Level 2) for the chart's future, best prices in the middle, size bars on each side.
- **TradingView symbol names** like `CME_MINI:NQ1!`, `NYMEX:CL1!` and `COMEX:GC1!`.
- **The tester's live spread** reads NinjaTrader's bid and ask for futures.
- **Practice mode**: `node scripts/ninjatrader.js demo` serves made-up prices so everything can be tried without NinjaTrader. Charts say **PRACTICE DATA** while it's on.
- **No marketing**: the maker's banner, links, PTQ tab and "bonus" labels are gone.
- **BRIDGE ON / BRIDGE OFF** button at the top right, green or red, with details on hover.
- **Alerts like TradingView's**: no expiry, the same triggers plus Once per minute, spikes between checks still fire, and `{{ticker}}`-style messages.
- **News on the charts**: a line at each big US release (CPI, FOMC, NFP...) and a countdown for the last 5 minutes.
- **My trades on the charts and a replay of each**: today's fills read from NinjaTrader (view only), a copied trade once, and a replay from the lead-up to a little after the exit, to save as a video or picture. Erased at the end of the day, and only on my private links.
- **ICT tools** in the Indicators list: killzones, New York midnight open, opening gaps (NDOG, NWOG) and SMT divergence (NQ against ES).
- **Live data alarm**: my phone gets a message if live futures data stops while futures are open.
- **Press and hold a price** on the phone to set an alert there.
- **Automatic rolls**: `NQ1!` follows NinjaTrader's front month and reloads on roll day. Named contracts like `GCG2027` work too.
- **My TradingView watchlist** is built in (21 symbols, in its order), and so are my TradingView favourites as views: NQ (3m, 5m and 15m charts: two on top, one below, each with all the indicators), GC (the same on gold) and Mobile (NQ 5m, where a phone opens). Drag a chart by the handle at its top onto another to swap them, or drag the line between two charts to resize them.
- **My 8 UT Bot alerts from TradingView** (Buy and Sell on NQ and gold, 3 and 5 minutes) come in on their own: once per minute, no expiry, to my Discord only.
- **Views and Save**: the star at the top of the left edge lists my saved sets of charts ("NQ scalping", "Gold"...); pick one to open it, or copy one. Every view is also a tab at the very top; the Tab key steps through them. Changes save by themselves; **Save** there also syncs views, watchlists, drawings, settings and alerts to my OneDrive (or Dropbox or Google Drive) folder, and Quant Terminal on another computer picks up where I left off.
- **Updates by themselves**: only while futures are closed (the 5 PM New York break, and weekends), after the new version passes its own tests on a separate copy; a Discord message after each one, and the laptop and the cloud copy follow. Settings > Updates lists my machines, with a tick for each, **Update now** (from the PC, the laptop or the phone, it's the same), **Install from a file** when it isn't on GitHub, and a **Reconnect** when Tailscale is off, and goes back by itself if a new version won't start. If Quant Terminal stops on an error, it starts itself again. See [PHONE.md](PHONE.md#updating-from-the-phone).
- **Phone and laptop through Tailscale**: `node scripts/remote.js setup` shares it with my own devices only, and Chrome installs it as an app. See [PHONE.md](PHONE.md).
- **Letting someone else in**: Settings > People and sign-in. Each person chooses their own password at their first sign-in and gets a recovery code, so a forgotten password is fixed on the sign-in page without me. They start with a plain chart to set up their own way, on delayed futures data only (no order book). My setup stays mine. Nobody signs in until I add someone. See [PHONE.md](PHONE.md#letting-someone-else-in).
- **Alerts beep three times** (soft) when they pop up, and every chart has a **live clock** in its bottom-left corner in my time zone.
- **NinjaTrader on the laptop too**: when I'm logged in to NinjaTrader on the laptop instead, it feeds the PC, the phone and the cloud copy over Tailscale. See [the bridge guide](quant-terminal/ninjatrader/README.md#ninjatrader-on-the-laptop-too).
- **Price axis in round steps**: whole numbers, 50s on NQ (27,550, 27,600), wider or closer as you zoom; the coloured price labels stay exact.
- **Alerts to my phone, always**: Settings > Alerts to my phone sends every alert to my Discord (or Telegram), on top of any alert's own link.
- **Always-on cloud copy** (Google Cloud free tier) with the public link: live from the PC's NinjaTrader (or the laptop's) whenever one is logged in, delayed when neither is, and its alerts take over while the PC is off, so every alert reaches my phone once. See [CLOUD.md](CLOUD.md).
- **My TradingView indicators, rewritten with my settings**: PO3, UT Bot 2/1 and 2/300, ORB (always the NY open's first 15 minutes), Pivots Traditional Auto, the Clock + Bar Countdown panel, MSB-OB, Support and Resistance with Breaks, SATS (BUY/SELL scores and the ENTRY/SL/TP1-TP3 lines) and Smart Money Concepts (BOS/CHoCH, Strong/Weak High/Low, EQH/EQL, order blocks, fair value gaps). My NQ, GC and Mobile tabs open with them, chart by chart as on my TradingView, and their alerts (UT BOT Buy/Sell, MSB, SATS Buy/Sell/TP/SL, BOS/CHoCH, FVG...) can be set like TradingView's. See [pine/README.md](pine/README.md).
- **Charts get the whole screen**: everything opens from the icons down the left edge (views, watchlist, alerts, drawing tools, order book, calendar, news, and the tester, screener, heatmap, seasonals, financials and indicator editor, which used to sit under the charts). Click the lit icon again to fold it away. No volume bars until I add them.
- **One timeframe button**: click it for every timeframe; on the phone, swipe up or down on it. **Click and drag** moves a chart any way (time and price), the mouse wheel zooms, both work over the indicator list too. **Double-click an indicator** (its name or its line) for its settings.
- **Up to 8 charts**: the layout button lists 31 layouts from 1 to 8 charts (a saved view opens with all its charts and their indicators at once; a chart I add starts blank; 8 live charts stay smooth), with TradingView's Sync in layout switches (Symbol and Crosshair on; Interval, Time and Date range off).
- **Clean charts**: notes about the data (delayed, which contract) show when hovering a chart's name, not on the chart.
- **Futures done right**: the trading day starts at 6pm New York for VWAP, pivots and previous-day levels. The tester uses futures-sized costs and reports points and dollars per contract. Alerts on CME futures are checked every 3 seconds. The chart can show New York or Chicago time.

See [AUDIT.md](AUDIT.md) for the full audit, scores and the install day checklist.

## Installing on my Windows PC

Install Claude Code from https://claude.com/claude-code, open it in a terminal in the folder where you want this (for example Documents), and paste this:

> Install my trading setup from my private GitHub repository grobarstevo/REA_TV (its default branch). Talk to me in plain words, one short step at a time, and run the commands yourself.
> Never ask me for passwords or API keys in this chat. Nothing in these steps needs them from you.
> 1. Check Node.js is 22 or newer (`node -v`). If not, ask me, then install it with `winget install --id OpenJS.NodeJS.LTS -e`.
> 2. Get the repository into a folder called REA_TV here (git clone if Git is installed, so Settings > Updates can update it later; otherwise GitHub's Download ZIP). Use the `quant-terminal` folder from my repository, not a fresh download from lewiswjackson.com, because mine has my additions.
> 3. In `REA_TV/quant-terminal`, run `node scripts/check.js` and fix anything that fails.
> 4. My watchlist and charts are already built in, so skip setup.js.
> 5. Run `node scripts/launch.js` and give me the address. Charts start on delayed data.
> 6. Live data through the NinjaTrader bridge: tell me to open NinjaTrader 8 and log in to my data connection, then run `node scripts/ninjatrader.js setup`. Tell me to open New > NinjaScript Editor in NinjaTrader and press F5 to compile. If I paste you red errors, fix them in the add-on: the same fix in `quant-terminal/ninjatrader/QuantTerminalBridge.cs` and in the copy setup made in NinjaTrader's AddOns folder, and I'll compile again. Then run `node scripts/ninjatrader.js check`: READY with an NQ price means it works, and the button at the top right of the charts turns green (BRIDGE ON). Tell me what you changed, if anything, so I can put it in my GitHub project.
> 7. Tell me to press Save once (the star at the top of the left edge, then Save), so my setup syncs to my OneDrive folder, and tell me which folder it used.
> 8. Set up Tailscale with me (PHONE.md). It's already installed on my PC and phone: run `node scripts/remote.js setup` and give me the phone address.
> 9. Only when I ask: the always-on Google Cloud copy (CLOUD.md), on my paid Google Cloud account, and my Discord link in Settings > Alerts to my phone.

## Checks

From `quant-terminal/`, `npm test` runs the app's own tests plus mine: 415 tests, all passing on 4 Dec 2026. The bridge add-on (`QuantTerminalBridge.cs`) can only be compiled inside NinjaTrader, so its first real run is step 6 above; the app's side of it is checked against a stand-in with made-up prices. The no-bridge test for later (`scripts/ninjatrader-api.js`) is checked against a pretend NinjaTrader API.
