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
   `Quant Terminal bridge listening on http://127.0.0.1:8789`
4. Back in the `quant-terminal` folder, run:

   ```
   node scripts/ninjatrader.js check
   ```

   `READY` and an NQ price means it works.
5. Start Quant Terminal as usual and type `NQ1!` (or `ES1!`, `CL1!`, `GC1!`...). The top of the chart says **NinjaTrader**, and the note under it names the contract.

If step 2 shows red errors, copy them and send them to Claude. This add-on was written without a copy of NinjaTrader to test against, so a small fix on the first compile is normal. If the only error is about `MergePolicy`, deleting the two `MergePolicy` lines it names fixes it.

## Every day

Open NinjaTrader and log in to your data connection first, then start Quant Terminal. The button at the top right says **BRIDGE ON** (green) or **BRIDGE OFF** (red); hover over it for details. With the bridge off, CME charts fall back to the free data, about 10 minutes delayed; hover over a chart's name to see where its prices come from. When the bridge comes back, they switch back to live by themselves.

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

## Is it safe?

- The add-on only answers programs on this computer, on `127.0.0.1`. Nothing on your network or the internet can reach it, and it refuses requests from web pages.
- It's **read-only**. It reads prices and the order book. It has no way to place, change or cancel orders, and it never sees your account or logins.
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
| `QuantTerminalBridge.cs` | The NinjaTrader add-on (C#). Answers `/health`, `/bars`, `/quote` and `/depth` on `http://127.0.0.1:8789` |
| `mock-bridge.js` | The demo stand-in, with the same answers and made-up prices |
| `../lib/feeds.js` | Quant Terminal's side: NinjaTrader goes first for CME futures, then your Polygon key, then Yahoo's delayed data |
| `../public/js/orderbook.js` | The Book tab |

Each chart keeps its own bar size in NinjaTrader (1m, 5m, 4h and so on, sessions from NinjaTrader's trading hours). Weekly and monthly charts are built from NinjaTrader's daily bars. The chart refreshes every second, and the Book tab twice a second.
