# Quant Terminal audit, 2 December 2026

An audit of Quant Terminal for one job: **day trading CME futures, with live data from NinjaTrader 8**.

## How it was checked

- The app's tests plus mine: **415 tests, all passing** (4 Dec 2026). (PTQ's 12 tests were removed along with PTQ.)
- The app's own readiness check (`node scripts/check.js`): **READY**, with every public data source answering.
- Every tab opened on an NQ chart in a real browser, with live charts from the demo bridge: **no errors**.
- Each change below tried in the browser as well as by tests, including the bridge going off and coming back, and a contract roll in the middle of a session.
- Not checked yet: the NinjaTrader add-on inside real NinjaTrader, which only runs on Windows. That's step 2 of the install day checklist.

## Scores

**Overall: 10 out of 10 (9 Dec 2026), on Stevo's checks at the PC.** Live data through the NinjaTrader bridge for a trading
session, the alerts, and his indicators side by side with TradingView: all clean. 464 tests pass. Quant is for charting only
since 3 Dec 2026, so the order book, paper trading and strategy tester rows below no longer count toward the score. Add-on
1.1.0 put in by hand and compiled in NinjaTrader the same afternoon (its first compile anywhere): the check answered and
`scripts/pc.js` ended "All good".

The table below is from 4 Dec 2026, kept as it was:

| Area | Before today | Now | What would make it a 10 |
|---|---|---|---|
| Charts and indicators | 7 | **9** | A side-by-side check with TradingView |
| Live CME data (NinjaTrader) | 0 | **8** | Compiled and checked against NinjaTrader on install day |
| Futures rolls | 4 | **9** | Checked against NinjaTrader's roll dates on install day |
| Order book (Book tab) | 0 | **7** | Click a price to place a paper order |
| Paper trading futures | 3 | **8** | Margin and a daily loss limit |
| Strategy tester on futures | 4 | **8** | A fixed number of contracts per trade |
| Alerts | 6 | **9** | Checked live on install day with your indicators |
| No marketing | 2 | **10** | Done |
| Your Pine indicators | 0 | **9** | A side-by-side check with TradingView on your PC |
| Sign-in and passwords (4 Dec) | 7 | **9** | Locks per device rather than per name (needs Tailscale to say which device asks) |
| Updates (4 Dec) | 6 | **9** | One real automatic update on the PC, with the tests passing on Windows, and the cloud copy following |
| Laptop NinjaTrader (4 Dec) | 0 | **8** | Checked with the real laptop and NinjaTrader |
| Safety and staying up (4 Dec) | 7 | **9** | GitHub two-step sign-in confirmed on, and a week of real use |

**Overall: 9 out of 10 (4 Dec 2026).** Everything that can be checked away from your PC is done and tested. What's left for a 10 can only be checked on your own machines: the add-on compiling in NinjaTrader, the first real automatic update (tests passing on Windows), the laptop link with real NinjaTrader, the cloud copy taking an update without Tailscale asking you to confirm, and your indicators side by side with TradingView. Details in **Full audit, 4 Dec 2026** below.

## The phone stayed on the public link with Tailscale on, 1 Jan 2027 (version 144)

The user's phone, on Tailscale with the PC on, stayed on PUB and said "this browser hasn't let this page look for it".

**The cause on that phone was a setting, not the faults below**: Chrome was left out in the Tailscale app (App split tunneling), so the app said Connected while Chrome went around it and didn't know the PC's name (DNS_PROBE_FINISHED_NXDOMAIN). Found and fixed by the user the same day. The page had named the wrong reason, and the first reading of it here did too. Since version 145 it names that setting, and no longer offers a link that can't open.

The message led to three faults in the app all the same, repeated in a real Chrome at phone size that enforces its local network rules:

- **A "no" that Chrome keeps ended it for good.** With one recorded, the page never looked for the PC again, though on a phone that's on Tailscale there's nothing to allow: looking took 5 ms there and worked.
- **The one look by itself was used up with the PC off.** The page then didn't switch when the PC came on, only after a tap.
- **The reason it gave was a guess.** It named Chrome's setting whatever the cause, also with Tailscale off.

Now the cloud copy says whether the device came in over Tailscale (`overTailscale` in `server.js`), and the page goes by that (`wayThere` in `public/js/links.js`): it looks for the PC whatever Chrome has on record, and where Chrome does stand in the way (Tailscale turned on with the page open) it opens the link directly, after the cloud copy has checked that the PC answers at that moment. Not again within 10 minutes, nor for a day if you were back within a minute of it. It also looks as soon as you come back to the page, and doesn't bring up Chrome's question where no answer could help.

Found on the way: with several charts, the ones that follow the mouse's crosshair kept the labels of the last candle it was on after it left (`clearSyncedCrosshair` in `public/js/app.js`).

**Checked**: nine situations in that Chrome, old and new; the new scene `phone-goes-private` (it fails on 143); tests for each rule. On the real phone the PC's link opens since the setting was changed; whether the public link now switches to it by itself there isn't confirmed yet.

## MNQ changed between two sets of candles: the cause, 1 Jan 2027 (version 140)

Read on the PC on 137 and 138: the same MNQ request came back with candles missing at 11 PM Chicago on three nights, a minute later without, then with them missing again. NQ, ES, GC and MGC were steady. **139 was built on a wrong reading of this** (that the whole chart came from Yahoo). A second look on the PC showed the worse answers said "NinjaTrader" and took 10 seconds, which is how long the candle guard waits for its second candles.

- **The guard made the holes.** MNQ had a stretch to put right. With NinjaTrader's second candles there in time, that went well. When they took longer than 10 seconds, it used Yahoo's minutes alone, and took out every candle of NinjaTrader's in that stretch that Yahoo lacks. Yahoo lacks 10:59 to 11:08 PM Chicago on most nights.
- **Repeated here first**, with Yahoo's real MNQ minutes of that week: 138 and 139 both lose the 11 PM candle on 28, 29 and 30 December when the second candles are late, and have it when they aren't.
- **NinjaTrader's candle stays where only Yahoo lacks it**, when its prices lie with the ones beside it (`fitting` in `lib/candleguard.js`). A minute Yahoo doesn't have proves nothing.
- **Second candles that came once are remembered** (`lasts`), so a slow moment later changes nothing. When they come in late, an open chart takes them up once by itself.
- **Version 141: how long they count.** In full for a minute, or while the market is closed; after that for the past only. In 140, with candles going wrong at that very moment and the second candles gone, the chart could stand still for some minutes without saying so. GitHub's browser check found it, in the hour after the upload, with futures closed. Now it says alerts wait.
- **What a market settled on is kept on the disk** (`data/settled/`, about 0.7 MB a market), so a chart is right from its first look after a restart. Until now that took the background check, which was still not through on the PC after seven minutes. A check that fails is tried again after 3 minutes instead of 10.
- **After a rollover** nothing kept from the contract before is put into the new one's chart. That would have come up first with gold, late in January.
- **Side by side** with real servers and a browser, the second candles late by turns: 139 had three candles missing in 9 of 18 readings; 140 had none missing and none off, also as the first answer after a restart.
- **Not yet read on the PC.** Why its NinjaTrader is slow with MNQ's second candles isn't known; it no longer matters to the chart.

## A NinjaTrader that is slow with one market, 1 Jan 2027 (version 139)

Built for the MNQ charts above, and not their cause. What it fixes can happen all the same:

- **When NinjaTrader takes longer than half a minute over a market's history**, a chart was loaded from Yahoo instead. An open chart then asked for its newest candles, got NinjaTrader's, loaded itself again, and could get Yahoo's again.
- **The chart stays on NinjaTrader's candles** (`steady` in `lib/feeds.js`): what it sent before is remembered, and put together with its newest candles while it's slow with the rest. Only when it says nothing at all while the market trades is it Yahoo's. The same goes for the laptop and the cloud copy, and the background check waits until no chart is waiting for its history.
- **Add-on 1.4.2 lets a slow history finish.** Until now it gave up after 30 seconds and started from nothing the next time, so one that takes 45 seconds never got in. An empty answer from a NinjaTrader that wasn't ready is asked for again.
- **Yahoo's ten minutes are filled in on your own delayed charts** (`fillHoles` in `lib/candleguard.js`), from your own NinjaTrader's minutes, kept by the background check in `data/candle-fills.json`. Guests and the cloud copy on its own still see Yahoo's hole: those minutes are licensed to you.
- **Repeated side by side** with Yahoo's real MNQ minutes of that week and a NinjaTrader slow by turns: 138 went from Yahoo's (5 candles missing) to NinjaTrader's and back; 139 went to NinjaTrader's once and stayed, nothing missing. Real candles with ten minutes of each night taken out came back the same at nine sizes from 1 minute to 4 hours.
- **Left as it is:** in the first minute after Quant starts, before NinjaTrader has sent a history once, a chart can still be Yahoo's.

## The NinjaTrader add-on loads its own new versions, 1 Jan 2027 (version 137)

Asked for by the user ("this should be automated somehow"): updating the add-on took NinjaTrader's editor window, on each computer.

- **Add-on 1.4.0 takes newer versions of itself** (`QtHost` in `QuantTerminalBridge.cs`): Quant Terminal puts one in a folder of its own while futures are closed, the add-on compiles it with the C# compiler that comes with Windows, and swaps it in. One that doesn't compile or answer never takes over. After NinjaTrader restarts it does the same again. Getting 1.4.0 in takes the editor once more, on each computer.
- **Settings > Updates shows both computers' add-ons**, what each waits for and how long it has been, and the button reaches the computer it's next to. In 136 the laptop's page showed the PC's add-on, and its button acted on the PC.
- **Tested by running it**, not only compiling it: the real add-on code on Mono with a stand-in for NinjaTrader (20 checks: a newer version, the next one, one that doesn't compile, one that never answers, a file that isn't one, NinjaTrader stopping, restarting, and both at once), then with a real Quant Terminal server and its page beside it. GitHub's Windows machines run the same 20 with every upload, on the .NET Framework NinjaTrader uses.
- **The first run there** (the upload of 1 January): it loads, swaps, refuses broken code and comes back after a restart. One fault: when a new version starts but never answers, the one before was back after more than 3 minutes instead of 40 seconds, because the wait was counted in tries and each takes 2 seconds on Windows. Add-on 1.4.1 (version 138) counts the time.
- **Not proven on the real NinjaTrader:** that its own files can be compiled against from inside it. 1.4.0 tries that out as soon as it runs, without changing anything, and Settings > Updates says how it went on each computer. If it can't, the add-on works all the same and new ones go in with the editor open, as before.
- While the new version's own tests run on your computer, they can't reach your real NinjaTrader folder any more.
- **136 on the PC, read there:** 1.3.2 loaded about a minute after the button, with the editor open. Nothing missing since 28 December on five markets at 1, 3, 5 and 15 minutes; 24 December is whole on NQ, ES, GC and MGC (MNQ lacks 12:01 to 12:14, which neither source has). Of ten candles the two sources disagreed on, six are now Yahoo's; four NQ closes differ by 0.5 to 2.5 points and stay NinjaTrader's (trades on the edge of a minute).

## What an audit of 135 on the PC found, 1 Jan 2027 (version 136)

Read on the PC itself, with its own NinjaTrader: no candle missing at 1, 3, 5 or 15 minutes in the week the second candles cover, except on 24 December. Two things were open:

- **MNQ stopped at 10:00 and MGC at 8:20 (Chicago) on 24 December.** The background check looked back exactly seven days, and that morning had just passed the edge when 135 went in; Yahoo's minutes still had it (they hold seven days of trading). It now looks back as far as those go (`OUTSIDE_REACH` in `lib/candleguard.js`). Repeated here with the PC's own hours and Yahoo's real minutes: 25 and 43 five-minute candles missing on 135, none of those Yahoo has on 136, also looked at on 2 and 3 January. **Not in Yahoo**: MGC 8:20 to 8:30, and the last minutes after 12:00. Only NinjaTrader can give those, once add-on 1.3.2 runs; alerts aren't held for them.
- **Add-on 1.3.2 didn't go in.** Quant copied it at the 4 PM close, NinjaTrader didn't load it, and 1.3.1 was put back. NinjaTrader's support says a changed file is only picked up while the NinjaScript Editor window is open; 1.3.1 did go in by itself on 23 December. Now the message says to open that window, it's tried again by itself half a day later instead of never, and Settings > Updates has a button for it. **Not proven on the real NinjaTrader**: that the closed window was the reason.
- **CME's holidays count as closed hours** for updates and the add-on (`quietNow`), by the same calendar as the charts. Compared with the old hours at every five minutes of 14 months: only holidays and the hours after early closes differ.

## Full screen, 31 Dec 2026 (version 135)

On the user's yes ("Yes add it on both"): a button in the computer's top bar and at the end of the phone's bar (`public/js/full.js`).

- The charts alone fill the screen, and the browser's own bars go too. The way out is the small button, Escape or Shift+F, and a phone's Back. The side panel is back as it was.
- Checked in a real browser at computer, phone and sideways phone size (`scripts/screens.js full`): the charts reach every edge, a page opened meanwhile has its way back, and it's left cleanly by the button and by the browser. When prices aren't live, the bridge label stays in view.
- An iPhone's Safari doesn't let a page hide its bars; the app says so once. **Not tried on a real phone.**

## Market hours that follow the real markets, 31 Dec 2026

Version 129 (`lib/markethours.js`, `public/lib/sessions.js`). Holidays and early closes for CME's stock index, metals, currency, rate and crypto futures, US stocks and forex come from rules that work for any year; NYSE's own calendar is read once a day; and the trades overrule both.

- **Checked:** the US stock days against NYSE's own calendar for 2027, 2028 and 2029 (all the same); every quarter hour of 2026 to 2032 for five CME markets against the rules before (no differences, over 1.2 million); the main 2027 CME early stops against three published copies of CME's calendar.
- **Tested on a made-up clock:** a closure nobody planned, a data connection that drops (not taken for a closed market), a market that trades while its calendar has it shut, a Sunday that doesn't open, NYSE adding a day, NYSE's page changing or not answering.
- **Corrected in version 130.** 129 took Yahoo's futures prices to be up to 20 minutes late. They weren't late: that day all of CME's stood still on Yahoo for up to an hour at a time (68 minutes, measured), while the market traded on. With NinjaTrader off, 129 then said **No trades since** about an open market after an hour of it, and held alerts; with NinjaTrader's connection dropping during a standstill it could say the market itself had stopped. From 130 it takes both sources ending at the same moment, and other CME markets on Yahoo trading on; with all of CME standing still, 75 minutes. Yahoo alone never says it. Tested with that day's standstill.
- **Checked again for 130:** a list of CME and NYSE days for 2027 to 2029 put together separately, 2,297 checks, no differences.
- **Limits:** CME's website doesn't let programs read it, so its days come from the rules (one source has the rate futures stopping at 1:30 PM Chicago on 5 July 2027, not noon). A closure nobody planned is noticed about 25 minutes after trading stops, with NinjaTrader on; without it, and for US stocks, the chart says how old its prices are instead. A market that trades unexpectedly is noticed within a few minutes, with NinjaTrader on. None of it has met a real unplanned closure yet.

## How old the backup prices are, 31 Dec 2026

Version 130 (`oldBy` in `public/lib/sessions.js`, `yahooLast` in `lib/providers.js`). A chart on Yahoo's prices used to say only "delayed" and "about 10 minutes", also when they were over an hour old. Now it says how old they are, and alerts wait while that's more than 20 minutes with the market open. Tested with a stand-in for Yahoo, and looked at in a browser on PC and phone; the real Yahoo's prices were read during the standstill, and their age came out right for futures, gold, forex and stocks. The watchlist's prices don't show their age.

## Wrong candles through the NinjaTrader bridge, 31 Dec 2026

That morning every minute chart was off (NQ, ES and GC, all sizes): the candles stopped at 5:55 PM Chicago the evening before, then one stamped hours ahead held every trade since, and 21 alerts went out on it. NinjaTrader's own charts were right, and so were the second candles through the same bridge. **Why NinjaTrader gave the add-on wrong minute candles isn't known** (Reload All Historical Data and a restart didn't clear it, and the good candles end at midnight UTC, so one stored day looks bad).

- **What readings from the PC showed that day, and version 131 with add-on 1.3.2.** The add-on loaded each feed once and never again: the minute seconds had a hole from 9:50 to 11:04 AM Chicago, when the connection was down, and stood still from 11:06 while other sizes went on, so the rebuilt 1 to 4 minute charts froze. Asking for a longer history made it load again, and that healed it, as it did most of NQ's 5-minute candles; gold's stayed wrong. Both the wrong stamps and what stayed missing (6 PM to midnight Chicago) are 6 hours, Chicago's distance from UTC, so a stored day filed under the wrong hours is likely. **That is a strong hint, not proof.**
  - The add-on now loads a feed again after the connection comes back (after 5 and 90 seconds), when its last bar is behind the last trade or later than now, and when Quant Terminal finds a hole (`fresh=1`). It then asks the data provider and not NinjaTrader's own store, which by NinjaTrader's documentation also rewrites the store. A history that stays wrong is tried again after 1, 3, 10, 30 and 120 minutes. **Tested** by running the add-on's own feed code against a stand-in for NinjaTrader (29 checks); it compiles with C# 5; it has **not run in the real NinjaTrader yet**.
  - Quant Terminal does the same with add-on 1.3.1, by asking for a longer history.
  - Second candles can lack trades too: five MNQ ones on 30 December had a sixth of theirs. NinjaTrader's own candle stays where it holds more trades at the same close; minutes the seconds lack come from finer ones; and rebuilt candles that still end behind the last trade make alerts wait. Tested on made-up prices for NQ, MNQ, ES, GC and MGC with those same faults.
- **Several sources, version 132.** Asked for by the user: candles that are accurate also when they're only delayed, and matched with NinjaTrader's when the bridge comes on.
  - **What's free, tried on 31 December 2026 from a cloud machine:** only Yahoo has the real contracts (NQ, MNQ, ES, GC, MGC and the others), for the last 7 days by the minute. It ran 10 minutes to over an hour late that day, for all five alike. CNBC, MarketWatch, Investing.com and Barchart refuse automated reading; Stooq and Nasdaq gave nothing. Others have gold or index prices of their own (Swissquote, Dukascopy, Hyperliquid), which aren't these contracts, so they can't correct a candle.
  - **How right Yahoo is:** the four NinjaTrader candles read from the PC that could be compared were Yahoo's to the tick, except the last trades of one minute. Its 5-minute, 15-minute and 1-hour candles of the last week were what its minutes say, but for Christmas Eve, whose last 14 minutes aren't among the minutes. Two faults: ES changed contract in the middle of the 14 December session (a false candle of 72 points), and about 10 candles in two weeks lacked trades. The micro contract has the same faults, so it's no witness; the named contract (NQH27) hasn't, and the delayed charts are now held against it (`joinNamed` in `lib/providers.js`).
  - **With the bridge on** (`settleOn`, `againstSettled` in `lib/candleguard.js`): NinjaTrader's minute candles, its second candles and Yahoo's are compared minute by minute; two that agree have it. Checked when NinjaTrader is first used, when it's back after 10 minutes or more, and every hour. The time since Yahoo's last candle still rests on NinjaTrader's own two versions.
  - **Tested** on real Yahoo minutes for NQ, MNQ, ES, GC and MGC with that day's faults put into a stand-in for NinjaTrader (a spike, a slight error, missing candles, a missing evening, a wrong hour): 0 wrong candles at 8 sizes, with second candles and without. **Not run against the real NinjaTrader yet.**
- **Gold's candle, replayed: version 133.** More readings from the PC: the merge rule makes no difference. Gold's 5-minute history ends at 5:55 PM on 30 December, then has one candle stamped 2:45 PM the next day (open 3500.3, low -431.8), also when just loaded, so it's in what NinjaTrader has stored; NQ and ES came right for 31 December. Replaying that candle (real Yahoo minutes until noon, made up after that) through version 132 showed two faults:
  - From 2:45 PM, when the stamp isn't in the future any more, the two candles right before it were missing until the next hourly check: a hole under 15 minutes wasn't looked into. In a market with a candle each minute, a single missing one now is, in the last two hours.
  - Without second candles, a repair was noted as reaching up to now while Yahoo's minutes ended an hour before, so an hour candle made of 28 minutes passed for whole. It's noted as far as its minutes go (`runsTo`).
  - After the fix: 1,136 looks from 2:30 to 3:25 PM at 8 sizes, 0 wrong, 0 missing. The three new tests fail on version 132. **Not run on the real NinjaTrader.**
- **NinjaTrader open without prices: version 134.** The user's rule: with NinjaTrader disconnected, charts are normal, only delayed. With NinjaTrader closed that was so. With it open and its data connection down, version 133 left the chart standing where the prices stopped, for hours, under BRIDGE ON. Now (`carryOn`), from 10 minutes without a price on, Yahoo's minutes of the same contract carry the 1-minute to daily charts on; they say how late they are, the button says BRIDGE OFF and since when, and it's live again by itself. A chart in seconds can't be carried on (Yahoo has minutes only): it says how old it is.
  - From the same readings: MGC's 5-minute candles lacked 8:50 to 11:30 AM. Yahoo filled that as far as it reached, but the rest counted as fine. While a quarter of an hour or more is missing from a busy market and Yahoo doesn't reach past it yet, alerts now wait and the feed is loaded again (`openHole`, two hours at most).
  - **Version 133, read on the real NinjaTrader** (12:33 to 12:38 PM Chicago, about 4,000 minutes a market at 1, 3, 5 and 15 minutes, against its second candles): ES, GC and MGC all the same, gold's evening of 30 December included; NQ and MNQ the same since 5 PM the day before. Still off, also 12 minutes after the start: 4:34 to 4:37 AM on 30 December missing in four markets and NQ's minute before cut short; MNQ's and MGC's last hours of 24 December missing.
  - **Why: on the real NinjaTrader, versions 132 and 133 never asked Yahoo.** It writes its contracts "NQ MAR27"; `outsideMinutes` only read "NQ 03-27", and so did every stand-in, so no test could tell. With the real spelling the replay of version 133 shows the same holes. Both are read now, a name that isn't goes in the log, the stand-ins write it as the real one does, and `/api/health` says when each market was checked and whether Yahoo was there for it (`candles`).
  - Two more from the same reading: beside a hole in both of NinjaTrader's versions the two aren't two witnesses, so the candle cut off with it comes from Yahoo; and the background check goes back a week with Yahoo's minutes, not three days (24 December). Yahoo's minutes lack 12:01 to 12:15 PM that day, so those stay missing where NinjaTrader lacks them too.
  - **Ten minutes can't be promised with free sources.** Yahoo is the only free one with these contracts. Measured on 31 December: 10 to 68 minutes late, 27 at 12:31 PM Chicago, all of CME alike. The chart says how late, and past 20 minutes alerts wait. Live data without NinjaTrader needs a paid feed (CME charges for it).
  - **A chart that stood still, on the real NinjaTrader** (4:05 PM Chicago, version 133): MGC's charts from 1 to 15 minutes ended at 12:37 PM, under "Live", while its second candles went on to the close; 201 minutes missing. Every minute feed stood where it was loaded. The guard only took a feed for stopped when the last trade was under two minutes old, so never after the close or in a pause, and never when the last price stood still too. Now any trade newer than the candles counts, however long ago, and when there's none, the second candles are asked whether they have one (`newestTrade`). On long candles (an hour, four hours) a newest candle that doesn't change while there are trades counts too. Only time the market is open counts, so a settlement after the close changes nothing.
  - Not changed: two of NinjaTrader's own feeds may close a tick or two apart (NQ's 5-minute candle of 2:25 PM, 27514.75 against the 1-minute's 27515.25). Both are its own; the guard steps in from about 3 points on NQ.
  - Tested with stand-ins and real Yahoo minutes; **not on the real NinjaTrader.**
- `lib/candleguard.js` looks at each answer and rebuilds a wrong stretch from second candles, for charts, alerts and the other copies (on the computer that reads the NinjaTrader). Alerts wait when it can't be rebuilt, and none goes out on a candle from the future, whatever the source.
- **Tested** on made-up prices with that morning's fault, and with the very candle read from the PC: 1 to 240 minute and daily charts, open charts putting themselves right, PC and phone, and a real spike, a quiet market and a holiday's early stop left alone.- **It can't help when** the second candles are wrong too. When they reach back less far than the fault does, the chart has a gap and says **candles missing**, and alerts wait until 100 right candles follow it (from version 129; 128 said "candles rebuilt" then too).
- **On the real NinjaTrader, 31 Dec 2026, version 128:** NQ and gold 5-minute candles since the last evening's open matched NinjaTrader's second-by-second prices, with no gaps. Older ones were still off: an NQ spike of about 110 points at 5:55 PM Chicago on 29 December, and a few ES candles missing or wrong on the morning of the 30th. 129 compared the last three days of a market caught with wrong candles, but ES was never caught.
- **From version 130** the last three days of every market in use are compared in the background, minute by minute (when it's first looked at, every four hours, and once a session with a fault has closed), and what was wrong is kept (`data/candle-repairs.json`), so it stays right for good. The candle right before a hole is taken from the second candles too, an old stretch no longer holds up alerts, and the chart says nothing about candles that were put right (the user's choice). Tested on made-up prices with the faults found on NQ and ES, also with NinjaTrader answering slowly.

## Indicators shared with a friend, 30 Dec 2026

Two people, each with their own Quant Terminal, share indicators and nothing else (`lib/shared.js`; how to use it: quant-terminal/docs/custom-indicators.md).

- **Private until you press Share, and nothing of theirs runs until you press Add.** What's added is the exact text that was shown. A change goes across only when it's shared again, and in only when Update is pressed.
- **The way across:** a box on the cloud copy, over its public link. The friend's copy has a key that opens the box and nothing else, made from a code that works once. The two never see each other's sign-ins, links or keys.
- **What a shared indicator can do:** it runs with the app's access, like any indicator. Code that names the internet, files, the page or the app is refused on both sides, and each one is tried on its own first, stopped after 15 seconds. That isn't a guarantee: connect only with someone you trust.
- **Found and closed on the way:** people let in on the owner's link could read the code of the owner's own indicators. They now get only the ones that come with Quant Terminal. And your own files in `custom/` could have gone to the public GitHub repository with an upload; Git now leaves them out, and an update never overwrites one.
- **Checked:** `test/shared.test.js` runs three real servers (PC, cloud copy, the friend's PC), and `scripts/screens.js` does it by hand on a desktop and a phone screen, both ways. **Not checked:** two real computers over the real public link.

## Trim and Remove, joined with the held updates, 30 Dec 2026

Trimming a replay and removing a trade from the day were built in another session, from the version on GitHub, and merged there (PR #5). The PC already ran eight newer changes that wait until January 1, so it rightly refused that update. Version 125 holds both sides.

- The day's total counts dollars **after commission and without the removed trades**, and so does the message after Remove. A removed trade shows what it came to, after commission.
- Trim says its times in your charts' time zone, like the rest of the replay, and a trimmed part still stops at your entry and exit.
- `scripts/screens.js` removes and puts back a trade, and saves a trimmed and a whole video, on a desktop and a phone screen.

## Trades after commission, 24 Dec 2026

Today's trades and their replays show dollars after commission next to the points, for each trade and for the day. Before, dollars were before fees.

- The commission is an **estimate**: NinjaTrader's published all-in rate for each market on its Free plan (commission, exchange, NFA and clearing; read 24 Dec 2026), for every contract in and out: $5.14 for NQ, $1.88 for MNQ, $5.68 for GC, $2.58 for MGC. NinjaTrader's add-on doesn't send what a fill really cost. Firms charge different rates, so your own can be typed in, under Settings in Today's trades.
- A trade counts as won when it made money after commission. The day's points are added market by market, never NQ and gold together.
- Checked with the demo bridge's made-up trades on a desktop and a phone screen. Not checked against a real account statement.

## Plain version numbers, 24 Dec 2026

Versions were named by random codes (4c0b036, 3db6529), so nobody could tell which was newer. Each now has a number: how many changes led up to it (`numberOf` in `lib/update.js`). A newer version always has a higher one, every computer works out the same, and nobody has to raise it. The first with numbers is 120; the one before it was 119.

- Shown on the Updates page (big, with the code small beside the date), for each machine, in the phone's menu next to **Updates**, in Settings, in messages to Discord, and in the update file's name (`quant-update-120.mjs`).
- **The Updates page on a phone could show a version from before**, because the phone keeps the page as it was. It now looks again when you come back to it.

## The laptop's link repairs itself, and the list follows live, 24 Dec 2026

- **The private link of a linked PC or laptop puts itself right** (`linkKeeper` in `lib/tailscale.js`): looked at 5 seconds after Quant Terminal starts, then every two minutes. Tailscale had forgotten it, it goes to a port Quant Terminal isn't on any more, or the computer was renamed in Tailscale: it's set again, as `remote.js setup` does. Left alone: a link that works, another app's port or a folder you share on that address, another Quant Terminal answering at that port, a public link, a link you turned off (`remote.js off`), and Tailscale while disconnected. A copy with a data folder of its own (all the tests) never touches it. It can't help while Quant Terminal is closed on the laptop.
- **The list of machines was a picture from when the page opened**: a laptop that had finished kept saying "Updating… getting it" until a refresh. It now follows every 4 seconds while something is being updated (else every 20), with how long it has taken.
- **After an update the Updates page itself stayed on the old version's page**, with its old wording. It loads anew once the new version runs, then goes on following the other machines.

**Checked**: the link forgotten, on a wrong port, renamed, forgotten while running, and a port another copy is on, on stand-ins: back in about 6 seconds each, the last one left alone. Not tested: a real Tailscale. What had broken the real laptop's link isn't known; the repair line fixed it.

## Tailscale blamed when it was fine, 24 Dec 2026

Reported: the laptop shown as having its Tailscale off while it was connected, and still not updated. Two messages were wrong:

1. **The list of machines** (Settings > Updates on the PC) said "It's off, or its Tailscale is" whenever the PC's question to the laptop didn't get a proper answer: with Quant Terminal closed there, no longer linked, or renamed too. It now asks Tailscale whether the laptop is connected, and says which it is and what to do ("Can't reach it"). "Off" is only said when Tailscale says so too, or can't tell (`unreached` in `lib/machines.js`, `sees` in `lib/tailscale.js`).
2. **The note as the app opens** went by one look and stayed after Tailscale was back. It now looks twice, 25 seconds apart, before it says anything, and goes by itself within about 15 seconds of Tailscale connecting; so does the card on the Updates page.

Updates don't switch Tailscale off: nothing in the app has a command for that, and a whole test run only asked it for its version and state.

**Checked**: the laptop on but not answering, not linked, renamed, really off, and answering again (it then gets the version by itself), on stand-in machines behind a stand-in for Tailscale; the note in a browser in seven cases. Not tested: a real Tailscale.

## An open page moves by itself, and the laptop's empty charts, 24 Dec 2026

- **A page left open stayed on a computer that had gone off**, with stopped charts and BRIDGE OFF, until it was refreshed; only opening the app moved on. Now it goes to the other private link, else the public one, after 30 seconds of no answer. It stays put for an update's restart, when the device itself is offline, and when a change isn't saved yet (it offers a button). After one missed answer the page also forgot which copy it was on, so PRI vanished from the button: fixed.
- **NinjaTrader open but empty on one computer** (not logged in, or the market closed) could leave futures charts without NinjaTrader's bars although the other computer had them. Now the other one's are used. While prices are live on one, only that one is asked, so a chart never jumps to older bars.
- **An update over files edited on that computer** was refused only after all the tests (six minutes on the laptop). It's said at once now, with the files' names.

**Checked**: ten cases in a real browser with three stand-in machines (each computer off, asleep, restarting, back on; the device offline; a change not saved), and five new tests with two pretend NinjaTraders. Not checked: real NinjaTrader on both computers, a real phone.

## Updates for every machine from one page, 24 Dec 2026

Asked for after an update by file took an evening: a wrong window, a wrong Windows account, and Tailscale disconnected without anything saying so.

1. **Settings > Updates lists the PC, the laptop and the cloud copy**, with a tick, a version and a state each. One press: the PC tests the version once, installs it, then brings the ticked ones along. The laptop now gets it from the PC directly, not only from GitHub.
2. **Install from a file** on the page, for the same machines. The file is only read, never run.
3. **A machine that's off waits** and gets the version when it's back; so do both when Tailscale was disconnected on the PC.
4. **Any device can start it.** The laptop's page asks the PC (signed with the laptop's own key), as the public link does. With the PC off, the laptop updates itself and hands the version to the PC when it's back.
5. **Tailscale disconnected** is said on the page and as the app opens, with **Reconnect**.

**Safety.** The key the three copies share is on the cloud server too, so it isn't enough to put code on the PC or the laptop: what they send each other is signed (Ed25519) by a key that stays on the sender, and each asks the other itself for the public half, once, never the cloud copy. Files, ticks and Reconnect are refused over the public link and for people let in. Every machine still goes back by itself if a version won't start.

**Found and fixed on the way**
- *Update now* that failed said only "Something went wrong on the PC", not why (a failed test, say). The reason comes through now.
- The first file (e4267f2) was refused by the PC on 24 Dec: one of its new tests compared text in a way that fails with Windows line endings. The app was fine and nothing changed on the PC. The full suite now also runs on a copy with Windows line endings before a file goes out.
- In that same version, a laptop that updated itself while the PC was off would have been sent back to the PC's older version. Now only Go back, pressed on the PC, does that.
- In the seconds between installing a version and restarting on it, the PC could have sent the others a version it hadn't started on yet. Only a version the PC runs goes further.

**Checked**: 691 tests (on Windows line endings and Node 24 too) and 13 screens pass. Three stand-in machines with the real page in a browser: file to all three from the PC's page and from the laptop's, the PC off and back, a phone-sized page, laptop off and back, a refused cloud copy, a version that won't start, Go back, Tailscale off and Reconnect, forged and public-link requests. **Not checked**: real Windows, the real laptop, the real cloud copy and real Tailscale with this version.

## Trades off the charts, and a clearer replay, 23 Dec 2026 (night)

1. **Your trades stay off the charts** unless you tick **Show my trades on the charts** (Today's trades, or the order ticket). The tick covers past trades, the open position and working orders.
2. **Entry and exit in Today's trades**: a line each, with the price, the time to the second and the size.
3. **The replay** tags MY ENTRY (blue) and MY EXIT (green or red) on the chart with the price and the time, stops for a moment at each, marks both on the slider, and goes to either at a press. The saved picture and video show the same. A trade that would be only a candle or two of your chart opens on a finer timeframe. All times are now in the chart's own time zone (the replay's clock was New York time, the list your own).
4. **Fixed: on a phone the replay's chart was blank**, since the new phone screens. The audit below missed it; a screen check now covers it.

662 tests and all 13 screen checks pass. Tried on made-up trades only.

## Audit of the last day's changes, 23 Dec 2026 (evening)

Everything added since the full audit below, read again and tried in a real browser: the order ticket, trades and replays, news, the live data alarm, phone alerts tried again, deleted items, the files the phone keeps, holiday hours, labels, and the phone screens. **658 tests, all passing** here (Linux). All 13 of the app's own screen checks pass.

**Score: 9.5 for charting, the same as before. The order ticket has no score yet:** it has never run in a real NinjaTrader. Not for real money until the simulation checklist ([ORDERS.md](quant-terminal/ninjatrader/ORDERS.md)) is done on your PC.

**Found and fixed**

1. **NinjaTrader closing while the order ticket was open broke the ticket.** It called a simulation account REAL MONEY, left the old position on screen, and stayed dead until the page was reloaded. Now the buttons go off, the account keeps its right name, no position is claimed, and the ticket comes back by itself (7 seconds in the check).
2. **"Flatten NQ" only closed the current contract month.** A position still in last month's contract after a roll stayed open, and nothing said so. It now covers every month of that market (add-on 1.3.1), and says when there was nothing to close.
3. **Orders turned on at the PC** didn't show in a page that was already open.
4. **Switching views while a price came in** now and then left an error behind in the page (seen once in seven runs): the last candle was still moving on a chart that was gone.

**New check:** GitHub now compiles the NinjaTrader add-on on Windows with every change, against stand-ins for NinjaTrader's own code. The order calls were also compared with NinjaTrader's documentation: they match.

**Measured:** 8 live charts with 9 indicators each keep the page 13% busy; after 40 tab switches and 12 layout changes, memory was no higher.

**Known limits**

- A position held overnight: if NinjaTrader no longer lists its entry, Today's trades reads the exit as a new trade, and that market's trades can come out the wrong way round for that day. Ending the day flat avoids it.
- The live data alarm is on whenever futures are open, so closing NinjaTrader in the evening sends one phone message. Settings can limit it to 8 AM to 5 PM, or turn it off.
- The early closes on 24 December 2026 could not be read on CME's own pages again (they didn't answer).

**Only your machines can show:** the add-on in real NinjaTrader, an order on Sim101, your real fills, the phone going to PRI, and the new screens on a real phone.

## Seven audit findings, 23 Dec 2026

1. **Orders with no answer** block new ones on their account through a restart; a lost or unreadable order log blocks every account until it's checked (`lib/orders.js`).
2. **Phone alerts** are tried again for up to 10 minutes while Discord is busy or silent (`lib/outbox.js`). Links that aren't Discord, Telegram or Slack still get each alert exactly once: they may place orders.
3. **Holiday hours**, per market, to the minute (`public/lib/sessions.js`). On CME's own pages: Christmas and New Year 2026, Martin Luther King Day and Good Friday 2027. From a copy of CME's calendar only: Presidents' Day, Memorial Day, Juneteenth, 5 July, Labor Day, Thanksgiving and the early close after it, all 2027.
4. **Deleted views and drawings** can be got back for 60 days (`lib/deleted.js`, `public/js/deleted.js`). Each copy keeps its own list, in its data folder. Nothing deleted before this version is there.
5. **The phone keeps the app's files** and asks only for the page itself; a new version has new addresses, so it loads by itself (`lib/assets.js`).
6. **The public link's address**: steps for a new one in [CLOUD.md](CLOUD.md#7-a-new-address-for-the-public-link). Not changed.
7. **Today's trades** in readable sizes on a phone.

Not tried: a real NinjaTrader, real Discord, a real phone, the new address.

## Looks, 23 Dec 2026

Three things the charts lacked beside TradingView:

- **Labels.** One layer places every label on a chart (`public/lib/labels.js` decides, `public/js/labels.js` draws): the newest signals in full and off the candles, older ones as arrows, prices against the scale, nothing on anything else. No calculation or alert changed.
- **Indicator names.** Short names, folded away behind "9 indicators". Two of the same are told apart by the setting that differs ("UT Bot · ATR period 300"). All settings are in the tooltip and the settings box.
- **Phone screens** ([PHONE.md](PHONE.md)).

Checked by 19 new tests and by `scripts/screens.js`: the real app in Chrome at five screen sizes on the demo bridge's made-up prices, on every pull request. Not tried on a real phone yet.

## Order ticket, 23 Dec 2026

Market, limit and stop orders through your own NinjaTrader, on simulation and real accounts, off until you turn it on ([steps and checklist](quant-terminal/ninjatrader/ORDERS.md)). 600 tests, 599 pass, 1 is skipped here (Windows only). Only ever run against stand-ins: a pretend NinjaTrader and the demo bridge. **No order has been placed in a real NinjaTrader, simulated or real**, and nothing here should be trusted with real money until the simulation checklist has been done on your PC. Trade copiers and ATM strategies couldn't be tried at all.

## Added after the audit, 23 Dec 2026

Five additions and a daily trade replay, each with tests and tried in a real browser at desktop, tablet and phone size, on the demo bridge's made-up prices and trades. **587 tests: 586 pass, 1 is skipped here** (it needs Windows).

1. **Live data alarm**: a phone message when live futures data stops for 2 minutes while futures are open, and one when it's back. The PC sends it; the cloud copy does when the PC itself is off (after 4 minutes). Never both, and none when NinjaTrader hadn't been live in the last 6 hours.
2. **News on the charts**: a line at each big US release and a countdown for the last 5 minutes.
3. **Press and hold a price** on a phone or tablet to set an alert.
4. **ICT Killzones, Midnight Open + Opening Gaps** and **SMT Divergence**, in the Indicators list; nothing is added to your charts by itself.
5. **Your trades on the charts**, read from NinjaTrader (view only), a copied trade shown once.
6. **A replay of each trade**, to save as a video or a picture, erased at the end of the day.

**Who can see your trades:** only you, on the PC's and the laptop's private links. The public link, the cloud copy, people you let in and the sync folder never get them; there are tests for each.

**Measured:** three charts with all your indicators keep the page as busy as before (29 to 37% before, 31 to 33% after, on the slow test machine).

**Not checked, and why the score stays at 9.5 until it is:** add-on 1.2.0 inside real NinjaTrader (it compiles and answers correctly here against stand-ins for NinjaTrader's own code), your real fills and copier, the news list from its real source (blocked on the test machine, so made-up events were used), a real iPhone or Android (sizes and touch were imitated), and videos on your own browsers.

## Full audit, 23 Dec 2026

Everything read again: the server, sign-in, the PC, cloud and laptop copies, alerts, updates, the NinjaTrader add-on, and the page itself. Then the whole app opened in a real browser at desktop, tablet and phone size: every tab, panel and dialog, with live charts from the demo bridge. Each fault below was first shown on the old version, then again as fixed. **552 tests, all passing** here (Linux); GitHub runs them on Windows too.

**Score before these fixes: 8.5 out of 10. Now: 9.5 for charting.** The missing half point is what only your own PC, laptop and phone can show (the list at the end).

**Alerts and saving**

1. **An "only once" alert could go to Discord twice** when the PC and the cloud copy swapped over. Whether an alert has fired now travels with it, and is kept before the message goes out.
2. **Alerts stopped popping up** after Quant Terminal restarted, until the page was reloaded. On Android, a pop-up with notifications on failed every time.
3. **A change could be lost**: if saving failed once (a restart, a bad connection) it was never tried again, and closing the page right after a change dropped it.
4. **Making an alert reloaded your own page**, as if another device had changed something.
5. **A new alert's price was rounded**: NQ at 20,713.75 became 20,713.8.
6. An alert that can't be checked now says why on its card, and a button that doesn't go through says so. At most 200 alerts per person.

**Links (PRI and PUB)**

7. **The phone staying on PUB.** Chrome asks before a page on the internet may reach your own network, and the page gave up after 4 seconds, before anyone could answer. Now it waits for you, asks once, and **tapping PUB says exactly why you're on it**, with a button to open the PC's link. (Not proven on your phone: this is the likely cause.)
8. **PRI/PUB was off the side of the screen on phones and small tablets.** It now sits in the tab row, always in view.
9. **PC on but Quant Terminal off**: the phone showed "Can't reach your PC" and stayed there. It now goes on to the cloud copy.

**Charts**

10. **A chart whose first load failed stayed blank.** It now tries again by itself, and the message no longer shows codes in place of apostrophes.
11. **Compare**: a market with other hours (Bitcoin over NQ) put the candles, drawings and values out of step, by 249 candles in the check, and the compared line never moved after loading. Both fixed.
12. Crypto prices that went quiet while a device slept now reconnect. Typing a symbol fast and pressing Enter opens that symbol (AAPL opened AA). Dragging the chart just beside a box no longer moves the box.

**Safety and running costs**

13. **An imported indicator with a trick file name could run its own code on the PC.** Closed.
14. The PC and the cloud copy no longer send the whole workspace back and forth after each change, and watchlist prices are only fetched while the list is on screen: less of Google's free data.
15. The server's log and the list of sign-ins no longer grow for ever; the sync folder copes with OneDrive holding a file; notes-only commits no longer count as a new version; the economic calendar keeps its last list while its source is busy.
16. `node scripts/pc.js` now says whether Windows is set to sleep, and when it last started and slept.

**Measured:** 3 charts with 9 indicators each are drawn about 1.2 seconds after opening, a phone's one chart in 0.9 (on the test machine, with the demo bridge). Switching tabs takes under half a second. After 40 tab switches and 12 layout changes, memory was no higher. Eight live charts with 9 indicators each keep the page 14% busy.

**Read and fine, nothing to do:** the NinjaTrader add-on (no change, so nothing to compile again), who can see what, and the updates' test gate and way back.

**Only your machines can show:** Settings > Updates giving one version everywhere; the phone going to PRI; the laptop with its own NinjaTrader; and an update at a 5 PM break with the cloud copy following.

## Full audit, 4 Dec 2026

Everything read again with fresh eyes: the sign-in and who can see what, every request a page or another computer can make, what reaches the disk, updates, the cloud copy, the laptop link, and what happens when something goes wrong. Each fix below has its own test.

**Found and fixed:**

1. **Your own indicators' code could be downloaded without signing in** (`/custom/…`). Now only you and people you let in can load it (they need it to run your indicators).
2. **No other site can show Quant Terminal inside its own page** any more (that's how click-tricks work), and every answer now carries the standard browser protections (no guessing file types, no telling other sites where you came from).
3. **Unexpected errors showed details to people you let in**, which could name folders on the PC. They now see "Something went wrong on the PC. Try again."; the details go to the PC's log, and to you.
4. **Live-update connections had no limit**: one person opening thousands could slow the PC. Now 24 per person (the oldest makes way) and 400 in all.
5. **A guest's saved workspace could be as big as yours (20 MB)**: now 5 MB for them.
6. **Sign-in tries had a lock per name but no limit overall**: each try costs the PC real work, so a flood at made-up names could slow it. Now 30 tries a minute in all.
7. **Sign-ins lasted a year even on a device nobody used**: now a sign-in unused for 90 days ends by itself. A lost phone: change your password and every other device has to sign in again.
8. **If Quant Terminal stopped on an error on the PC, nothing started it again** (the cloud copy had systemd; the PC had nothing), so charts and alerts were gone until you were back at the PC. Now it starts itself again within seconds and tells you on Discord. Three times in ten minutes and it stops trying, so a fault can't go round and round. Tried here for real: a copy that hit an error 4 seconds in was answering again on the same address 2 seconds later.
9. **Updates went in at any time of day, with no tests.** See item 36: only while futures are closed, after the new version's own 400-odd tests pass on a separate copy.
10. **The cloud copy only got updates when someone ran `deploy` at the PC**, and its temp files (with the link's secret) stayed behind if a step failed. Now it follows the PC by itself and goes back by itself if a new version won't start on the server; the temp files are always removed.
11. **A test I almost shipped wrong**: the first version of the update tests ran the suite with the "offline" switch on, which changes what 38 tests check, so every real update would have been refused. Caught by running the gate against this repository for real before trusting it: now it runs the tests exactly as `npm test` does, and all 375 of that version's tests passed on the side copy in 10 seconds.

**Checked and fine:** passwords and recovery codes are only kept as scrypt hashes, and sign-in cookies only as fingerprints (sha256), so a copied data folder doesn't sign anyone in. Wrong guesses take as long for a name that doesn't exist as for one that does. Every change a page makes needs the app's own header and the right origin. File paths can't climb out of the app's folders. Page code is escaped wherever data is shown, and the page's security policy only runs the app's own script files, so even a slip there couldn't run code. People you let in can't reach your files, keys, sync folder, people list, updates, NinjaTrader or the laptop link (each is tested).

**Risks you're choosing to keep, in plain words:**

- **Your GitHub account is the master key.** Updates install themselves, so whoever can push to this repository's branch can run code on your PC at the next 5 PM break. The tests catch mistakes, not bad intent. Keep GitHub's two-step sign-in on, the repository private, and nobody else added to it.
- **The lock after 5 wrong passwords is per name**, so someone you let in could lock your name for 15 minutes on purpose. Your devices that are already signed in carry on as normal; only signing in afresh waits.
- **The cloud copy has no sign-in of its own.** Only your own devices on Tailscale can reach it. Never share it in Tailscale (share only the PC).
- **The data folder is plain files** (your data keys, the cloud link's secret, the laptop's sharing secret), protected by your Windows sign-in. Anyone signed in to Windows as you can read them.
- **One NinjaTrader login streams to one computer at a time.** The charts follow whichever has fresh prices; log out on the one you aren't using.

**Still to check, only possible on your machines** (tomorrow's list): the tests on Windows (`npm test` once at the PC), the first automatic update at a 5 PM break, the cloud copy taking it without Tailscale asking to confirm it's you, and the laptop link with real NinjaTrader.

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
    - Each view holds a set of charts (symbols, timeframes, indicators, layout). They're listed under the star at the top of the left edge (see 28 and 32).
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
    - **One timeframe button** at the top (see 29): a click opens the full list, in order: Second (1, 2, 3, 4, 5, 10, 15, 30, 60), Minute (1, 2, 3, 4, 5, 10, 15, 30, 60), Hour (1, 2, 3, 4, 6, 8, 12), Day, Week, Month and Year. The one the chart is on is highlighted.
    - **The box at the bottom of the list** takes any timeframe, in words too: "15 min", "30 sec", "2 hours", "week", "year", or just "5" for 5 minutes.
    - **Year charts are new.** Each candle runs January to December.
    - **Second charts on futures** come from NinjaTrader, so they need BRIDGE ON. Without it the chart says so instead of showing nothing.
    - **Fixed on the delayed data**: weekly charts showed monthly candles; November was missing from monthly charts; daily candles in summer time (March to early November) were dated a day early; and after 6pm New York, the day that had just finished was missing.
24. **Older bars show the right hour on the time axis.** Each intraday bar now shows the clock time it had on its own date. Before, every bar used today's offset, so bars from before the 1 November clock change showed an hour off: in Chicago time, October's 5pm session opens showed as 4pm. Next March's change would have done the same to everything before it.
25. **The watchlist holds only what your NinjaTrader data streams live**: NQ, ES, GC, CL, SI and YM futures, in your TradingView order. Stocks, crypto, forex, spot gold (XAUUSD) and ZB (30-year Treasury bond futures) are off it. Anything else can still be charted by typing its name, on delayed data.
26. **Full-width charts in one click**: the icons down the right edge (watchlist, alerts, calendar, news, order book) open their panel; click the lit icon again and the panel folds away so the charts fill the screen. Click any icon to bring it back. It remembers which way you left it. On a phone-sized screen the panel opens over the charts and starts folded.
27. **Up to 8 charts, laid out like TradingView**: the layout button in the top bar (a small picture of the layout you're on) lists every layout from 1 to 8 charts (31 in all: side by side, stacked, one big with others around it...). Under them, **Sync in layout** has TradingView's switches, set to its defaults:
    - **Symbol: on.** Change the symbol on one chart and every chart follows.
    - **Interval: off.** Each chart keeps its own timeframe (3m, 5m, 15m for confirmation).
    - **Crosshair: on.** The crosshair on one chart shows the same moment on the others.
    - **Time: off.** When on, scrolling one chart moves the others to the same moment, each at its own zoom.
    - **Date range: off.** When on, every chart shows exactly the same stretch of time.
    Your switches are saved with your settings. The old 16-chart layout is now the 8-chart one.
28. **The charts get the whole screen** (3 Dec 2026, after the install):
    - **No volume bars** under the candles. To add them back: Settings > Volume on the price chart > Show, or the Volume indicator in its own pane. Your PC's saved settings switched over too.
    - **Everything opens from the icons down the right edge**, in one panel: Views (the star, at the top), Watchlist, Alerts, Drawing tools (the pencil), Order book, Calendar, News, then the Strategy tester, Screener, Heatmap, Seasonals, Financials and Indicator editor, which used to sit under the charts. Those six open the panel wider, about half the screen, and it remembers each width. Click the lit icon again (or the × in the panel's title) to fold it away.
    - **No more drawing bar on the left or view tabs above the charts.**
    - **Views**: the star lists NQ, GC and Mobile, with what's in each. Pick one and it opens; the panel goes back the way it was, so the charts keep the room. **+ New view**, rename, delete and **Save** are there too.
    - **Drawing tools**: the pencil lists every tool with its name. Pick one and the panel goes back the way it was, so you draw on the whole chart; the pencil then shows the tool you're on until you finish (Esc for the cursor). It also has Alert on the drawing you clicked, Delete it, Remove every drawing, and Keep the tool after each drawing.
    - On a phone the panel opens over the chart (full width for the tester and the other wide ones) and closes after you pick a view or a tool.
29. **One timeframe button instead of a row of them**: click it for the full list (seconds, minutes, hours, day, week, month, year) and a box to type any. **On the phone, swipe up or down on it**: a small wheel shows 1m, 3m, 5m, 15m, 30m, 1h, 4h, 1D, 1W, 1M, and the chart changes when you let go. Up goes longer, down shorter.
30. **Moving and zooming the charts with the mouse**:
    - **The mouse wheel zooms** anywhere on a chart, over the indicator list too, and still works while a drawing tool is picked.
    - **Dragging moves the chart through time**, over the indicator names too. Before, the indicator list caught the mouse across the top of each chart (on your NQ charts, most of the top half), so dragging or scrolling there did nothing.
    - **Ctrl+drag moves the chart any way**, up and down in price as well, even with a drawing tool picked. Double-click the price scale to fit the candles again; a new symbol or timeframe fits them by itself.
31. **Sign-in, and letting someone else in** (3 Dec 2026). Settings > **People and sign-in**:
    - **Nobody signs in until you add someone.** First you set your own name and password, then add a person with their own (or press **Make one**). The device you add them from stays signed in; every other device signs in once and stays signed in.
    - **Each person gets their own** views, watchlists, drawings, settings and alerts, starting plain (see 34). Their changes save by themselves; they don't get the Save button or the sync folder.
    - **They never get your live data**: futures are about 10 minutes delayed for them and there's no order book, even while your bridge is on (the top button says **DELAYED** for them). Your NinjaTrader data is licensed to you.
    - **They can't reach** your files and imports, your sync folder, your cloud copy, the people list, or new custom indicators (those run on your PC; they can use yours). Their alert links go only to Discord, Telegram or Slack.
    - **How they get in**: share this PC with them in Tailscale (admin page, **…** next to the PC, **Share…**), they accept with their own Tailscale account, then open the same `https://…ts.net` address and sign in. Share only the PC, not the cloud copy (it has no sign-in).
    - **New password** signs them out everywhere until they use it; **Remove** stops them at once. Five wrong passwords lock a name for 15 minutes. Passwords are kept only as scrambled hashes.
    - This PC's own scripts (stop, launch, remote) carry a key from the `data` folder instead of signing in.
32. **Your list from 3 Dec 2026** (after using it on the PC):
    - **The panel and its icons are on the left** now, the charts on the right. Drag the panel's right edge to resize it.
    - **Click and drag moves the chart any way**, through time and up and down in price, like TradingView. No Ctrl needed (Ctrl+drag still works, even with a drawing tool picked). A drawing under the mouse moves the drawing instead. Double-click the price scale to fit the candles again.
    - **Smoother live candles**: with the bridge on, charts refresh twice a second (was once) and the last candle glides to each new price instead of jumping.
    - **The chart's name shows just the symbol and timeframe**: no open, high, low and close. "delayed" shows next to it only when that chart really is delayed. A chart that loaded from Yahoo while the bridge was starting up used to keep saying so with the bridge on; now it reloads from the bridge as soon as the bridge answers.
    - **No TradingView logo** on the charts. The chart library is credited in Settings > About the charts instead, as its licence asks.
    - **Every chart in NQ and GC has every indicator** (the 3m chart had 6 of them, the 5m 7, the 15m 8; now all 9 on each, Session Volume Profile included). Indicators > **Copy to every chart** does the same for any view.
    - **Double-click an indicator** for its settings: its name in the list at the top left, or its line on the chart.
    - **Resize the charts in a multi-chart view**: drag the line between two charts. Double-click it to make them the same size again. Saved with the view.
    - **Copy a view**: the copy icon next to each view in the Views list.
    - **Switch views from the keyboard**: press Tab for the next tab, Shift+Tab for the one before. For two real windows, press Ctrl+N in the installed app.
    - **Hide the standard candles**: the candle button > untick **Standard candles** (every chart), for when an indicator draws its own.
    - **Your TradingView watchlist**: Main now has all 21 symbols in TradingView's order (NQ, ES, GC, XAUUSD, TSLA, NVDA, AAPL, AMZN, META, PLTR, MSFT, GOOGL, BTC, CL, SI, YM, ZB, FTSE, USDJPY, EURUSD, USDCAD). Anything you'd added to Main stays, after them. BTC is Binance's BTCUSDT, which updates live. The coloured flags weren't copied.
    - **Your 8 UT Bot alerts**: UT Bot (2, 1) Buy and Sell on NQ and gold, 3m and 5m, once per minute, no expiry, to your Discord only (no pop-up or sound unless sending fails). The gold ones were on GCG2026 on TradingView, a contract that expired in February, so they're on GC1! (the front month). Paste your Discord link in Settings > Alerts to my phone. **Pop-ups on/off** on each alert, and the same choice in Create alert.
33. **Updates from anywhere, and 8 charts that keep up** (3 Dec 2026):
    - **Settings > Updates** (yours alone): shows what the PC runs and what's new on GitHub, with **Update now**. Works from the phone or laptop while the PC is on. It gets the new version, checks it starts (every server file and every changed page script) before switching, and restarts Quant Terminal on the same address. If the new version still won't start, the PC goes back to the one before by itself within seconds and says so, and that version isn't offered again until a fixed one is on GitHub. **Go back to the version before** undoes the last update. Charts, views, settings and alerts in the `data` folder aren't touched.
    - It only ever moves the PC forward to what's on GitHub. Files changed on the PC are never overwritten (it stops and says which). It needs the PC's copy to be a git copy with Git able to reach GitHub without asking; if not (a ZIP install, no Git, no saved sign-in), the page says exactly what to ask Claude Code at the PC, once.
    - Tried here on copies of the app with a stand-in GitHub, through the page on an emulated Pixel 7: an update (about 2 s to the new version answering), a version that crashes on start (back to the one before in about 3 s), the fix being offered again, and going back.
    - **A view opens all at once**: every chart with the indicators you saved on it, drawn in the same moment. Each chart fetches everything first (its candles, and any extra bars an indicator needs: its own timeframe, or daily bars), then the view waits until all its charts have their data (4 s at most, so one slow chart doesn't hold up the rest). Before, charts popped in one by one over a third of a second, and an indicator on its own timeframe showed up after the others. A chart you add (by picking a bigger layout) starts blank.
    - **Updating never changes which indicators your charts have.** The one-time step from item 32 that put every indicator on every chart of NQ and GC is gone, so a PC that hadn't run it yet keeps each chart exactly as you set it. Indicators > **Copy to every chart** still does that when you ask.
    - **8 live charts were too heavy.** With prices twice a second, every chart redrew all its indicators every 1.5 s and animated its candle about 20 frames per tick. On 8 charts with all 9 indicators, measured here: 13 frames a second, the page busy 80% of the time, freezes of half a second (2.5 s on a phone-speed CPU). Now:
      - The price formatter was rebuilt on every call (a sixth of all the work); it's made once now.
      - Charts redo their indicators in turn, never all at once, at once when a bar closes, otherwise every 1.5 s, or less often if that would take more than about a quarter of the device.
      - The candle glides smoothly on 1 or 2 charts, at 20 frames a second on 3 or 4, and steps straight to the price on 5 or more.
      - A device that falls behind draws live candles less often (up to every 4 s) until it catches up. A tab you aren't looking at does no drawing.
    - Measured after, 8 charts with 9 indicators each, prices twice a second: 42 to 46 frames a second, worst freeze about 0.1 s, on this computer; 28 to 37 frames a second on a CPU slowed 4 times (was 2). The phone's own Mobile view (1 chart): 45 frames a second (was 22). Opening the page with 8 charts: about 1 s, or 3 to 4 s at phone speed, all charts and indicators in the same moment.

34. **Your list from 3 Dec 2026, evening:**
    - **Your setup stays yours.** Everything you have now (views, indicators, watchlist, candle colours, alerts) is the owner's workspace, and setting your own name and password doesn't change it. Someone you let in starts plain: one NQ 5m chart with no indicators, a "Main" view, the six main futures in their watchlist and the standard candle colours, and makes their own from there. They don't get your watchlist, views or alerts, and updates never touch their charts either.
    - **Your sign-in name is Stevo**: Settings > People and sign-in has it filled in, so you only pick a password (8 or more characters) and press **Save me**, then add the person. Your setup stays exactly as it is behind it.
    - **Passwords, now and later:**
      - **Anyone can change their own**: Settings > You > **Change my password** (the one they use now, then the new one twice). Their other phones and computers sign in again with the new one; the device they changed it on stays signed in. Wrong guesses count towards the same 15-minute lock as signing in.
      - **Someone forgets theirs**: you give them a new one in Settings > People and sign-in > **New password** next to their name (or at the PC: `node scripts/password.js Sam`). They're signed out everywhere until they use it, and can then change it to their own.
      - **You forget yours**: at the PC, open a terminal in the `quant-terminal` folder and run `node scripts/password.js`. It asks for the new one twice, hidden as you type, and works whether Quant Terminal is running or not. Only someone at the PC can do this. Run it yourself, not through Claude Code, so nobody else sees the password. The sign-in page says this too.
      - A new password (set by you or at the PC) lifts any lock from wrong guesses at once. Passwords are only ever kept as scrambled hashes; nobody, you included, can read one back.
    - **Alerts beep three times** when they pop up: three short soft beeps, enough to hear across the room. Alerts that fire at the same moment beep once. Settings > Alerts to my phone > **Play the alert sound** to hear it. Browsers only allow sound after you've tapped or clicked the page once, so it's switched on at your first tap. A phone only beeps while Quant Terminal is open on screen; Discord is what reaches it otherwise.
    - **A live clock in the bottom-left corner of every chart**: the time where you are (your device's time zone, with its short name, like 9:42:07 PM EST), white and bold, over the indicators. An indicator's table in that corner moves up above it. Settings > **Clock on the charts** hides it.
35. **The price axis numbers (4 Dec 2026)**: whole numbers, no decimals, in round steps. NQ at an everyday zoom reads 27,550 · 27,600 · 27,650; zoomed out it's 100s, 500s and 1,000s, zoomed in 10s and 5s. Prices under 1 apart get just the decimals they need (CL: 84.5, 85.0). The coloured labels (last price, crosshair, levels like TP and SL) still show the exact price, like 27,504.25. The grid lines follow the new steps. Indicator panels get whole numbers too where their steps are whole. Log and percent (Compare) scales keep their own steps.

36. **Your list from 4 Dec 2026:**
    - **Forgotten passwords without you.** Someone you let in signs in once with the password you give them, then chooses their own straight away (a password you gave someone is never their everyday one) and gets a **recovery code** like `7KQM-2XPA-9GHT-4WNE`, shown once, to keep somewhere safe. Forgot the password? **Forgot your password?** on the sign-in page: name, recovery code, new password, and they're in, with a new code (the old one is used up). Wrong codes count towards the same 15-minute lock as wrong passwords. You get a code too (Settings > You, which also makes a new one), so you can use the same page; `node scripts/password.js` at the PC is still there for when the code is lost. Settings > People shows who hasn't chosen their own password yet and who has no code. Tried in a browser on a phone-sized screen: first sign-in, choosing, the code page, forgot-password with the code, and a new code from Settings.
    - **NinjaTrader on the laptop.** When you're logged in to NinjaTrader on the laptop instead of the PC, the laptop shares it over Tailscale (`node scripts/share-ninjatrader.js` there, then paste its `QTNT-` code in Settings > Live data on the PC). The PC uses its own NinjaTrader first and the laptop's whenever that's the one with fresh NQ prices (checked every 10 seconds, at once when one stops answering); the cloud copy uses the laptop while the PC is off, so it can be live too. Only your own devices reach the laptop, every request carries its secret, only the read-only requests go through, and people you let in still get delayed data. Tried with a stand-in laptop: a wrong code refused, the right one added, and the bridge button turning green with *from NinjaTrader on Stevo-Laptop*, on desktop and phone sizes.
    - **Updates done properly.** Was: every 15 minutes, any time of day, straight from the branch with no tests, through a task set up outside the app (on the PC only). Now, built in (Settings > Updates, **Install updates by themselves**, on): only while futures are closed (Mon to Thu 5:00 to 5:45 PM New York, Fri 5 PM to Sun 5:45 PM), the new version's own tests on a separate copy first (a failed test means nothing changes, and it waits for a newer version), the start-up check, a restart that goes back by itself, then a Discord message from the new version once it's running. The cloud copy follows in the same hours, and goes back by itself on the server if a new version won't answer. **Update now** still works any time; **Install anyway, without the tests** appears only after a version failed its tests here. Tried here: a version with a failing test refused (PC untouched, its test copy cleaned away), the cloud server's script both ways (new version answers: kept; doesn't: the one before is put back), and the gate run against this repository for real.
    - **The full audit**: above, under **Full audit, 4 Dec 2026**.

## Still to do, most important first

Quant is for charting only: no orders and no paper trading (3 Dec 2026). The Paper trading tab is hidden.

1. **Live data through the NinjaTrader bridge** (install day, checklist below).
2. **The phone screens**, like TradingView's app (plan in [PHONE.md](PHONE.md)).
3. **Later, maybe: live data without the bridge**, through NinjaTrader's API. It needs a Tradovate account with at least $1,000 in it and API access at $25 a month (checked 3 Dec 2026), so it waits. What it would add: live data on the phone and the cloud copy with the PC off.

## The plan for live data: the NinjaTrader bridge

My personal NinjaTrader account has Level 2 CME data. The bridge is a small add-on inside NinjaTrader 8 on my PC that hands its prices, order book and chart bars to Quant Terminal on the same PC. No extra cost, nothing to sign up for.

- **NinjaTrader has to be open** and logged in for live data. When it's closed, the button at the top right says **BRIDGE OFF** and futures charts fall back to delayed data (about 10 minutes), then switch back by themselves when it's open again.
- **It's read-only.** It reads prices and the order book. It can't place, change or cancel orders, and it never sees my logins.
- **The phone** gets live data through Tailscale while the PC is on with NinjaTrader open. With the PC off, it switches to the cloud copy, which is delayed.
- Setup steps: [quant-terminal/ninjatrader/README.md](quant-terminal/ninjatrader/README.md).

**For later, the no-bridge way.** `node scripts/ninjatrader-api.js test` stays in the project, ready for the day the API is worth it: it signs in once and checks a live NQ price, the order book and chart bars. Notes for building that feed: [docs/ninjatrader-api-notes.md](docs/ninjatrader-api-notes.md).

## Install day checklist

1. Install with the message in [README.md](README.md). Charts start on delayed data.
2. **The bridge**, with NinjaTrader 8 open and logged in:
   - `node scripts/ninjatrader.js setup` copies the add-on into NinjaTrader's folder.
   - In NinjaTrader: **New > NinjaScript Editor**, press **F5** to compile. The add-on was written without a copy of NinjaTrader to try it on, so a small fix on the first compile is normal: paste any red errors to Claude.
   - `node scripts/ninjatrader.js check` says **READY** with an NQ price, and the top-right button turns green: **BRIDGE ON**.
3. **Check it against NinjaTrader:**
   - `NQ1!` on 1 minute: the last price matches NinjaTrader's chart.
   - ES, GC, CL, SI and YM are live too. If one isn't, your data package doesn't cover its exchange (GC and SI are COMEX, CL is NYMEX, YM is CBOT), and it comes off the watchlist.
   - The **Book** tab matches NinjaTrader's SuperDOM.
   - NQ on the daily chart goes back years.
   - Close NinjaTrader for a moment: the button turns red (**BRIDGE OFF**) and NQ switches to delayed. Reopen it, and both come back.
4. Press **Save** (the star at the top of the left edge, then Save). It finds your OneDrive folder by itself and says which one it used.
5. Link your phone through Tailscale ([PHONE.md](PHONE.md)). It's already on the PC and the phone.
6. The always-on copy on your paid Google Cloud account ([CLOUD.md](CLOUD.md)), on delayed data, for alerts while the PC is off. Add your Discord link in Settings > Alerts to my phone.
7. Put Quant and TradingView side by side on NQ 5 minutes: the SATS BUY/SELL labels and scores, UT Bot signals, MSB boxes, Smart Money BOS/CHoCH labels and ORB lines should match. Note any that don't.
8. Open NQ on 4 hours in both. The candles open at 6pm, 10pm, 2am, 6am, 10am and 2pm New York, with the same highs and lows.
9. Try NQ on 10 seconds, 3 minutes, 1 day, 1 week, 1 month and 1 year from the timeframe arrow, against NinjaTrader's charts.
10. On the phone: Settings > **Updates** says **You're up to date**. If it says the copy can't update itself (a ZIP install, or Git can't sign in to GitHub), do what it says once, at the PC.

## Safe by design

- Quant Terminal only answers this computer, and your own devices through Tailscale. Once you add someone, everything except the sign-in page needs a sign-in.
- The NinjaTrader add-on is read-only. It can't place orders, and it never sees your account or logins.
- Everything you save stays in the `data` folder on your PC.
