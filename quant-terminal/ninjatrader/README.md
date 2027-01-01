# Live CME data from NinjaTrader

This connects Quant Terminal to NinjaTrader 8 on the same Windows PC. Your CME futures charts (NQ, ES, CL, GC and the rest) then come live from your NinjaTrader data connection, and the **Book** tab shows the order book (Level 2).

## What you need

- **NinjaTrader 8** on a Windows PC: the desktop version that runs add-ons. The newer web and desktop apps without NinjaScript can't run it.
- A NinjaTrader **data connection** that includes CME data, logged in.
- **Quant Terminal** on the same PC.

## Set it up (about 5 minutes)

1. In the `quant-terminal` folder, run:

   ```
   node scripts/ninjatrader.js setup
   ```

   It copies the add-on into NinjaTrader's folder (`Documents\NinjaTrader 8\bin\Custom\AddOns`) and turns the connection on in Quant Terminal.

2. In NinjaTrader, open **New > NinjaScript Editor** and press **F5** to compile. Wait for the sound or the "compiled" message.
3. Open **New > NinjaScript Output**. It should say:
   `Quant Terminal bridge 1.4.2 listening on http://127.0.0.1:8789`
4. Back in the `quant-terminal` folder, run:

   ```
   node scripts/ninjatrader.js check
   ```

   `READY` and an NQ price means it works.
5. Start Quant Terminal as usual and type `NQ1!` (or `ES1!`, `CL1!`, `GC1!`...). The top of the chart says **NinjaTrader**, and the note under it names the contract.

If step 2 shows red errors, copy them and send them to Claude. This add-on was written without a copy of NinjaTrader to test against, so a small fix on the first compile is normal. If the only error is about `MergePolicy`, deleting the two `MergePolicy` lines it names fixes it.

## Every day

Open NinjaTrader and log in to your data connection first, then start Quant Terminal. The button at the top right says **BRIDGE ON** (green) or **BRIDGE OFF** (red); hover over it for details. With the bridge off, CME charts fall back to the free data, about 10 minutes delayed; hover over a chart's name to see where its prices come from. When the bridge comes back, they switch back to live by themselves.

If NinjaTrader is open but loses its data connection, the button turns to **BRIDGE OFF** after about 10 minutes without a price and says since when. The charts from 1 minute up carry on with the free prices, 10 minutes or more behind, and are live again by themselves once the connection is back. Charts in seconds, ticks and ranges stand still until then.

While NinjaTrader loads a long history (the first chart of the day, or right after it starts) it can answer slowly for a few seconds. The button stays **BRIDGE ON** through that, and live charts keep their live prices and just wait for the next update; they don't drop to the delayed data and back. The button only turns **BRIDGE OFF** when NinjaTrader or the add-on is closed, or hasn't answered for half a minute.

## Updating the add-on

Nothing to do. **From 1.4.0 on, the add-on loads newer versions of itself**, on the PC and the laptop alike: when an update brings one, Quant Terminal puts it in `Documents\NinjaTrader 8\QuantTerminal` while futures are closed (the same hours updates install), and it runs a few seconds later. No editor, no button, and NinjaTrader stays open. With NinjaTrader closed, it loads when that opens next. Discord says so, and Settings > Updates shows each computer's version, and whether loading new ones works there (the add-on tries it out as it starts).

If the new one doesn't compile or doesn't answer, the one before goes on, the bridge works as it did, and you get one message with the reason: send it to Claude. It's tried again by itself half a day later, or with the button under Settings > Updates. To put this version in at any time, futures open or not: `node scripts/ninjatrader.js setup` in the `quant-terminal` folder. The one it replaced is kept in `data/ntaddon-previous.cs`.

**Going from an older one to 1.4.0 takes NinjaTrader's editor once**, on each computer: NinjaTrader picks up a changed file by itself only **while its NinjaScript Editor window is open** (New > NinjaScript Editor). Open it, leave it open, and press **Load it now** under Settings > Updates; or leave all of it open and it goes in by itself while futures are closed. By hand works too: `node scripts/ninjatrader.js setup`, then **F5** in that editor. If NinjaTrader doesn't load it within a few minutes, the one before is put back. Send any red errors to Claude.

To check which version runs: NinjaScript Output says it when the add-on starts, and `http://127.0.0.1:8789/health` in a browser on the PC shows it. Version 1.1.0 answers each request on its own thread, so a chart loading history can no longer hold up the quick ones. Version 1.2.0 adds `/fills`, today's fills on your accounts, for the trades on your charts and their replays; the charts work as before on 1.1.0, only without the trades. Version 1.3.0 can place orders, once you turn that on ([ORDERS.md](ORDERS.md)). Version 1.3.1: Flatten on a market covers every contract month of it. Version 1.3.2 loads a candle feed again when it stopped or has a hole. Version 1.4.0 loads newer versions of itself; 1.4.1 brings the one before back sooner when a new one starts but doesn't answer. Version 1.4.2 lets a history that takes longer than half a minute finish loading, instead of starting it over each time.

## Markets

| Type | Symbols |
|---|---|
| Stock index | `NQ1!` `MNQ1!` `ES1!` `MES1!` `YM1!` `MYM1!` `RTY1!` `M2K1!` |
| Energy and metals | `CL1!` `MCL1!` `NG1!` `GC1!` `MGC1!` `SI1!` `HG1!` |
| Rates and currencies | `ZN1!` `ZB1!` `6E1!` `6B1!` |

TradingView's names work too, for example `CME_MINI:NQ1!`, `NYMEX:CL1!`, `COMEX:GC1!` and `CBOT:ZN1!`. `1!` means the front month: whichever contract NinjaTrader treats as current, from its rollover dates.

## Rolls

`NQ1!` always shows the front month, using NinjaTrader's own roll dates (about 8 days before expiry for NQ and ES, where the volume moves). The add-on checks for a new front month every 10 minutes. On roll day an open chart reloads onto the new contract and tells you.

History before the roll joins the older contracts the way TradingView's `NQ1!` does: real prices, with a small jump at each roll. To use NinjaTrader's back-adjusted history instead, add `"merge": "adjusted"` (or `"none"` for this contract only):

```json
{ "ninjatrader": { "url": "http://127.0.0.1:8789", "merge": "adjusted" } }
```

To chart one contract, type its TradingView name: `NQH2027`, `ESM2027`, `GCG2027`, `CLF2027`.

To stay on one contract for `NQ1!`, for example during roll week, add it to `data/feeds.json`:

```json
{ "ninjatrader": { "url": "http://127.0.0.1:8789", "contracts": { "NQ": "NQ 03-27" } } }
```

## NinjaTrader on the laptop too

Link the laptop and it works just like the PC: a private link of its own, with the same views, watchlists, alerts and sign-ins, and the PC and the laptop each read the other's NinjaTrader. So every link (the PC's, the laptop's, the public one) is live while NinjaTrader is logged in on either computer, and about 10 minutes delayed when it's logged in on neither. One NinjaTrader login streams to one computer at a time, so the charts follow whichever computer you're logged in on, within about 10 seconds; a computer's own NinjaTrader comes first whenever it has live prices.

**Once, on the laptop** (Windows, with NinjaTrader 8 and Tailscale signed in with the same account as the PC):

1. Install Node.js (the LTS version from nodejs.org) and Git, then get Quant Terminal the same way as on the PC (a git copy of your GitHub repository, so it can update itself).
2. In a terminal in the laptop's `quant-terminal` folder: `node scripts/ninjatrader.js setup`, then in NinjaTrader **New > NinjaScript Editor** and press **F5**, as on the PC.
3. Start Quant Terminal there: `node scripts/launch.js`.
4. On the PC's Quant Terminal: Settings > **Private links** > **Your laptop as a private link** > **Copy**, then paste that command into PowerShell on the laptop. It ends with `READY` and the laptop's own link. Don't paste it anywhere else: it holds the key between your copies. Tailscale may ask once to allow HTTPS for your devices; do what it says and run it again.

Linked, the laptop takes the PC's views, watchlists, alerts and sign-ins (same name and password), and changes on either one reach the other within a few minutes, through the cloud copy. Your devices open the PC's link while it's on, else the laptop's while it's on, else the public link, and a page on the laptop's link stays there while the laptop is on. The bridge button starts with **PRI** on a private link and **PUB** on the public one, and hovering it says where live prices come from. The laptop never sends alerts (the PC does, or the cloud copy while the PC is off), so nothing comes twice.

- `node scripts/laptop.js status`: linked, and does the cloud copy answer?
- `node scripts/laptop.js off`: unlink it; it's a Quant Terminal of its own again.

**Every day:** the laptop on, with Quant Terminal running, and NinjaTrader logged in on whichever computer you're trading on. If both computers have NinjaTrader open, log out on the one you aren't using: NinjaTrader may sign the other out, and the charts follow the one with fresh prices anyway.

**Shared it with a `QTNT-` code before?** That way is gone: linking replaces it. Linking the laptop turns the old sharing off by itself (and `node scripts/pc.js fix` on the PC, if the PC shared too); `node scripts/share-ninjatrader.js off` does it by hand. A list of codes left in `data/feeds.json` is ignored.

**Safe:** your copies only answer each other over your own Tailscale, each request must carry the key they share, only read-only requests go through (prices, bars, order book, and between the PC and the laptop only, your fills), and web pages are refused. People you let in still get delayed data only.

## Is it safe?

- The add-on only answers programs on this computer, on `127.0.0.1`. Nothing on your network or the internet can reach it, and it refuses requests from web pages.
- It's **read-only until you turn orders on** ([ORDERS.md](ORDERS.md)). It reads prices, the order book, and since 1.2.0 today's fills on your accounts (account name, side, size, price, time) for the trades on your charts. Orders need a key that only exists once you've turned them on, and only for the accounts you ticked. It never sees your logins, balances or passwords.
- Your fills stay on your PC and laptop: never on the cloud copy, the public link or your sync folder, and never shown to people you let in. Turn them off in Today's trades > **Read my trades from NinjaTrader**.
- Your market data is licensed to you. Keep it on your own screen: don't share or rebroadcast it.

## Try it without NinjaTrader

```
node scripts/ninjatrader.js demo
```

This starts a stand-in with **made-up prices** on the same address. Charts and the Book tab say **PRACTICE DATA** while it's on. Stop it (Ctrl+C) before starting the real add-on, since they use the same port.

## Turn it off

```
node scripts/ninjatrader.js off
```

## For the curious

| File | What it is |
|---|---|
| `QuantTerminalBridge.cs` | The NinjaTrader add-on (C#). Answers `/health`, `/bars`, `/quote`, `/depth` and `/fills`, and orders once turned on, on `http://127.0.0.1:8789` |
| `mock-bridge.js` | The demo stand-in, with the same answers and made-up prices |
| `../lib/feeds.js` | Quant Terminal's side: NinjaTrader goes first for CME futures, then your Polygon key, then Yahoo's delayed data |
| `../public/js/orderbook.js` | The Book tab |
| `../lib/trades.js`, `../public/lib/trades.js` | Fills into trades, their replays, and erasing them at the end of the day |
| `../lib/peer.js` (`peerNinjaTraders`), `/api/peer/nt` in `../server.js` | Your copies (PC, laptop, cloud copy) reading each other's NinjaTrader |

Each chart keeps its own bar size in NinjaTrader (1m, 5m, 4h and so on, sessions from NinjaTrader's trading hours). Weekly and monthly charts are built from NinjaTrader's daily bars. The chart refreshes every second, and the Book tab twice a second.
