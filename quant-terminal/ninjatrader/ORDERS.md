# Placing orders from the charts

Buy and sell from Quant Terminal through your own NinjaTrader, on simulation and real accounts. **It's off until you turn it on.** No broker connection of its own, no fee: NinjaTrader places the order, exactly as if you'd pressed the button there.

## Turn it on

1. On the PC, in its own browser (`http://localhost:3777`), open Settings > **Placing orders** > **Set up**.
2. Tick the accounts and give each the most contracts it may hold in one market, resting orders counted.
3. Your Quant Terminal password, then **Turn on**. The ticket is in the icons on the left.

Each device asks for your password once, for 12 hours. A restart of Quant Terminal asks again.

**An order with no answer** (NinjaTrader stopped answering, or either program closed while it was on its way) blocks new orders on its account, also after a restart, until Quant Terminal finds it in NinjaTrader or you look there yourself and press **I've checked**. If the order log itself can't be read, every account waits for that.

## Simulation checklist

Do all of it on `Sim101` before ticking a real account. It takes about 10 minutes, while futures are open. Compare each step with NinjaTrader's Control Center.

| | Do this | You should see |
|---|---|---|
| 1 | Buy 1 at market | Long 1 in both, at the same price |
| 2 | Sell 1 at market | Flat in both |
| 3 | A buy limit well under the price, then Cancel | It appears in NinjaTrader's Orders tab, then goes |
| 4 | A sell stop under the price, then Cancel | The same |
| 5 | Buy 1 with one of your ATM strategies | NinjaTrader places its stop and target by itself |
| 6 | Flatten | Flat, and the stop and target are gone |
| 7 | More contracts than your limit | Refused, nothing in NinjaTrader |
| 8 | Pause new orders, then Buy | The buttons are off. Flatten still works |
| 9 | Disconnect NinjaTrader's data, then try to buy | The buttons go off within about 10 seconds |
| 10 | A resting order in NinjaTrader itself | It shows in the ticket too |
| 11 | From the phone on the private link: 1, then 6 | As on the PC |
| 12 | Your copier on, following `Sim101`, with one simulation account as its copy | You see for yourself what it copies |

If any step does something else, turn orders off and tell Claude which one.

## Real accounts

- **Your trade copier:** if it follows an account you trade here, one order can go to every account it copies to. This app can't see your copier or stop it.
- Prop firm accounts, evaluation ones too, count as real here. Check that your firm's rules allow the way you use this.
- Each real order asks for a second press, unless you untick **Ask before each real-money order** on that device.
- With no ATM strategy picked, no stop is placed, and the ticket says so.

## What it refuses, and what it can't know

- One press sends one order. It's never sent again by itself.
- If NinjaTrader's answer is lost, the ticket says it **may or may not be in**, and stops until you've looked in NinjaTrader and pressed **I've checked**.
- No new orders with no live price for 10 seconds, on a delayed chart, in replay, when the price moved more than 0.1% from what your chart showed, more than 3% away from the market, or over your limit.
- **Flatten** works through all of that. It cancels the orders and closes the position, in every contract month of that market (so also last month's after a roll), or in the one contract the chart shows.
- What it shows as open or working is what NinjaTrader said in the last second or so. If the two ever differ, NinjaTrader is right.
- If the PC, NinjaTrader or the connection is down, the ticket can't reach anything. Keep your broker's own app or phone number at hand.

## Who can use it

Only you, on the PC's private link (or the laptop's, for its own NinjaTrader, once turned on there). Never the public link, the cloud copy or people you let in. The accounts and the key are in `QuantTerminalOrders.txt` in your NinjaTrader 8 folder, never on GitHub or in Quant Terminal's own sync. If OneDrive keeps your Documents folder, it keeps this file too, but it only works on the computer it was made on: orders stay off on any other.

**Turn it off:** Settings > Placing orders > Set up > **Turn orders off**, or delete that file. Either works at once, even if Quant Terminal isn't running.
