# Quant Terminal on my phone and laptop

## How it works

Quant Terminal keeps running on my **home PC**, with NinjaTrader. My phone and laptop open it through **Tailscale**, a free app that links my own devices privately. They see the same charts, watchlist, alerts and views as the PC.

- **BRIDGE ON** (NinjaTrader logged in on the PC, or on the laptop if it's shared): live futures, on every device and link, the public link included, the same as on the PC.
- **BRIDGE OFF** (neither is): everything still works, with futures about 10 minutes delayed. Live comes back by itself.
- **PC off**: the public link on the always-on cloud copy keeps working (live from the laptop if it's on, delayed if not), and is live from the PC again as soon as it's back ([CLOUD.md](CLOUD.md)). The PC's own link opens the laptop's instead if that's on, else the cloud copy. A page I left open does the same by itself after about half a minute of no answer (a little longer if the PC went to sleep); if I'd just changed something that isn't saved yet, it asks first. From the public link it goes back to the private one by itself within a couple of minutes of the PC or laptop being back on.

Until I turn on the public link (below), nothing is put on the internet: only devices signed into my Tailscale account can reach it. My CME data stays on my own screens, as its license requires: the people I let in always get delayed futures.

### Why not a store app or a website?

- **App Store or Play Store app:** needs developer accounts, fees and reviews, and would show the same screens.
- **A website (Netlify or similar):** would be public, and live CME data can't go on a public site. The bridge and alerts live on the PC anyway.
- **What we use instead:** Chrome installs Quant Terminal as an app (a PWA). It gets an icon on the home screen, opens full-screen with no address bar, and updates itself whenever Quant Terminal is updated.

## Setting it up (after the PC install works)

On the **PC**:

1. Install Tailscale from https://tailscale.com/download and sign in (Google or Microsoft account is fine).
2. In the `quant-terminal` folder, with Quant Terminal running, run:

   ```
   node scripts/remote.js setup
   ```

   It connects Quant Terminal to Tailscale and prints my address, like `https://my-pc.tail1234.ts.net`. If Tailscale asks to allow HTTPS for my devices the first time, I click its link and say yes.

On the **phone** (and the laptop):

3. Install Tailscale from the app store and sign in with the **same account**.
4. Open Chrome and go to the address from step 2.
5. Tap the menu (three dots), then **Add to Home screen**, then **Install**. Quant Terminal is now an app icon.

To stop sharing it: `node scripts/remote.js off`. To see what's shared: `node scripts/remote.js status`.

**Press and hold a price** on the chart to set an alert there: a line follows the finger, − and + move it a tick at a time, and **Set alert** makes it. It fires once, when price gets there. Holding on an alert's own line offers to remove it.

Every alert reaches the phone through Discord: Settings > **Alerts to my phone** (steps in [CLOUD.md](CLOUD.md#alerts-on-my-phone-through-discord)).

### Letting friends in: the public link (they install nothing)

Settings > **People and sign-in**: set my own name and password, then add the person. They get their own charts and alerts, with futures about 10 minutes delayed and no order book (my NinjaTrader data is licensed to me). They start plain (one NQ chart, no indicators) and set up their own; my views, watchlist and alerts stay mine.

1. **Once, at the PC** (Tailscale installed and signed in there, Quant Terminal running): in the `quant-terminal` folder run `node scripts/remote.js public`. The first time, Tailscale prints a link to allow **Funnel** for this PC: open it, say yes, and run the command again. It prints my link, like `https://my-pc.tail1234.ts.net`, and Settings > People and sign-in shows it with a **Copy** button from then on.
2. I send them the link, their name and the password I gave them.
3. They open the link in any browser, phone or computer, with **nothing to install**, and sign in. That password works once: the next screen has them choose their own, then shows their **recovery code** (like `7KQM-2XPA-9GHT-4WNE`) to save somewhere safe, such as a photo or a note on their own phone. On a phone, "Add to Home screen" makes it an app.

How the link is kept safe:

- Anyone can open the sign-in page; nothing else answers without signing in, even before I've added anyone.
- Wrong guesses count per name **and** per address: five from one place lock that name for 15 minutes *there*, so a stranger guessing at a friend's name locks out only themselves (25 from all over the internet together lock it on the public link only: at the PC, on the home Wi-Fi and on your own Tailscale you still sign in). One address gets at most 10 tries a minute, so nobody can keep everyone else out.
- Over the link, even signed in as me, nothing that changes what runs on the PC itself works: my own indicators' code, the sync folder, other NinjaTraders, NinjaTrader sharing, stopping the app. Those work at the PC, on the home Wi-Fi, and over my own Tailscale.
- The sign-in cookie only travels over HTTPS.
- The link opens only while the PC is on. To have it open always, even with the PC off, move it to the always-on cloud copy: `node scripts/cloud.js public` ([CLOUD.md](CLOUD.md#6-one-public-link-that-always-opens)). It gives a new address to send friends, and everyone signs in there with the same name and password.

`node scripts/remote.js private` closes the link again (my own Tailscale devices keep working); `node scripts/remote.js status` says which it is.

Once anyone is added (or the public link is on), my own phone and laptop sign in once too, with my name and password. I get a recovery code too, shown once; Settings > You says whether I have one and makes a new one.

Passwords later, without me doing anything:

- **They want a new password**: Settings > You > **Change my password**. Their other devices sign in again with it.
- **They forgot it**: on the sign-in page, **Forgot your password?** Their name, their recovery code and a new password, and they're in. The code works once and they get a new one on the next screen. Five wrong codes lock that name for 15 minutes, like wrong passwords.
- **They lost the code too**: Settings > People and sign-in > **New password** next to their name, and tell them the new one. It works once, and they choose their own and get a new code.
- **I forgot mine**: **Forgot your password?** with my recovery code, the same way. Without the code: at the PC, open a terminal in the `quant-terminal` folder and run `node scripts/password.js` myself (not through Claude Code). It asks for the new one, hidden as I type.
- **A lost phone**: change my password (Settings > You). Every other device has to sign in again. A device nobody uses for 90 days is signed out by itself.

### PRI or PUB on the phone

The button at the top right starts with **PRI** (my PC's or laptop's own link) or **PUB** (the public link, on the cloud copy). Signed in as me with Tailscale on, the public link goes to my PC's by itself when the PC is on: as it opens, every 2 minutes, and as soon as I come back to it from another app. It needs no permission from Chrome: the cloud copy sees that the phone came in over Tailscale. The first time, the PC's link asks me to sign in once. If it stays on PUB, **tap it**: it says why, with a button to open the PC's link. The usual reasons:

- **Chrome is left out of Tailscale.** The Tailscale app then says Connected, and Chrome still says "This site can't be reached" (DNS_PROBE_FINISHED_NXDOMAIN) on the PC's link. In the Tailscale app, tap my picture, then **App split tunneling**, and take Chrome off the apps that are left out. (This was it on my phone, January 1.)
- The phone isn't on Tailscale: the app must say **Connected**, with my PC in its list. (A page opened before I turned it on finds out when I come back to it.)
- The phone looks up names elsewhere: in its Settings, **Private DNS** must be Off or Automatic.
- The PC is off or asleep. `node scripts/pc.js` at the PC says whether Windows is set to sleep.

The surest way is to install the app from the **PC's own link**: that icon opens PRI first and only goes to PUB when the PC and the laptop are off.

### On the home Wi-Fi, without Tailscale

At home the phone can also open `http://192.168.86.186:3777` (the PC's address on the Wi-Fi). It asks me to sign in once, with my own name and password, even before I add anyone: anyone on the Wi-Fi can reach that address, not only me. Through Tailscale and on the PC itself nothing changes.

### Updating from the phone

Settings > **Updates** (only on my own sign-in). The same page on every device and link (the PC's own link, the public link, the phone, the laptop): what's running now and whether a newer version is on GitHub, with **Update now**. The PC does the update (it keeps the copy from GitHub), so it has to be on; from the public link the page asks the PC, and if the PC is off it says updates wait until it's back. Right after the PC restarts on the new version it brings my laptop and the cloud copy (the public link) to the same version, a minute or two later, so everything runs one version.

**It doesn't matter which device I start from.** The laptop's page and the public link both ask the PC to do it, so the PC, the laptop and the cloud copy all get it. If the PC is off, the laptop's page still works: the update goes on the laptop at once, and the PC gets it from the laptop when it's back on, then brings the cloud copy along. The public link needs the PC on.

**Which version is newer?** The one with the higher number: it goes up with each update, sometimes by more than one (Version 121, then 125). My phone's number is next to **Updates** in its menu. The phone has no version of its own: it shows the one the PC, the laptop or the cloud copy runs.

**Your machines** on that page lists the PC, the laptop and the cloud copy, each with its version and how it's doing. On my private links (PRI) it also has:

- **A tick for each machine.** Update now brings the ticked ones along; an unticked one is left as it is. The PC always goes first: it tests the new version once, and the others get the version it runs. The laptop gets it straight from the PC over Tailscale, not from GitHub.
- **Install from a file**, for an update that isn't on GitHub: choose the `quant-update-….mjs` file, then **Update now**. It goes to every ticked machine, with the same tests and the same way back. Nothing to run in PowerShell.
- **A machine that's off** shows as waiting and gets the version within a minute or so of being back on (the cloud copy within about five). The laptop restarts Quant Terminal for a moment when it does, whatever the time.
- **A warning when Tailscale isn't connected on that computer**, with **Reconnect**. Its icon can still sit by the clock while the connection is off. The app shows the same note as it opens, and it goes by itself once Tailscale is connected.
- **Can't reach it**, on the laptop's line: the laptop is on, but the PC can't ask it. The line says why (Quant Terminal closed there, no longer linked, renamed) and what to do; the laptop then gets the version by itself. With Quant Terminal open there, the laptop repairs its own link within a couple of minutes.

The PC and the laptop each sign what they send the other, with a key that never leaves the machine, so even someone who got into the cloud copy couldn't put anything on either. The ticks, the file and Reconnect are refused over the public link. A laptop still on a version from before 24 Dec 2026 needs the newer one once by hand (run the update file there) or from GitHub; after that the PC does it.

- **Updates install by themselves** (the switch at the top, on unless I turn it off), only while futures are closed so nothing restarts while I trade: Monday to Thursday 5:00 to 5:45 PM New York time, and from Friday 5 PM to Sunday 5:45 PM. I get a Discord message after each one, sent by the new version once it's running (or saying it went back, and why). The laptop and the cloud copy follow right after.
- **Every update runs the new version's own tests first** (400-odd of them, on a separate copy, about a minute on the PC). A test file that fails is run once more on its own first, so a one-off hiccup on the PC (antivirus holding a file for a moment, a port Windows keeps for itself) doesn't stop an update. If it fails again, nothing changes, the page and Discord say which test or file and why, and the automatic one waits for a newer version. The whole test output is kept in `quant-terminal\data\update-tests.txt`. **Install anyway, without the tests** appears then, for when I know why (say, a test that only fails on the PC).
- Then it checks the new version starts, and restarts Quant Terminal on the PC. If the new version won't start, the PC goes back to the one before by itself and says so. **Go back to the version before** undoes the last update by hand.
- It never overwrites files changed on the PC; it stops and says which.
- **After an update nothing is left to do by hand.** Open pages (the PC's browser, the phone) load the new version by themselves within a few seconds, no Ctrl+F5. If the update brought a new NinjaTrader add-on, it's copied in during the same quiet hours and NinjaTrader compiles it; Discord says when it's running, or, if NinjaTrader couldn't load it, that the one before was put back and what to do.
- It finds Git even when Quant Terminal can't see it on the PATH (Git installed after Quant Terminal first started, or set up for Git Bash only): it also looks where Windows says the PATH is now, and where Git for Windows, GitHub Desktop and Scoop put `git.exe`. Git somewhere else: `set QT_GIT=<full path to git.exe>` in `quant-terminal/start.bat`, before the `node` line.
- **If Quant Terminal stops on an error** on the PC, it starts itself again within seconds and tells me on Discord. Three times in ten minutes and it stops trying (the PC's `data/server.log` says why); `node scripts/launch.js` starts it again.

## The phone screens

A phone gets screens of its own, like TradingView's app. The PC keeps its layout. Both are the same app with the same settings, views, drawings and alerts, so there's nothing to set up: it switches by the size of the screen. A tablet gets the PC's layout.

| Tab at the bottom | What's on it |
|---|---|
| **Watchlist** | Each symbol with its icon, name, price and change. Tap one to open its chart. Edit: flags, order, remove. Add symbol is at the end of the list |
| **Chart** | One full-screen chart |
| **Alerts** | List and Log (with a count of new ones), and Create alert. Tap an alert to open its chart, stop it or delete it |
| **Book** | The order book, Place orders (once turned on at the PC, with the same rules as there) and Today's trades with their replays |
| **Menu** | My views, calendar, news, heatmap, screener, strategy tester, settings and the rest |

**The chart screen**

- **Top:** the symbol and its change today (tap it to change symbol), the charts of this view when it has more than one (3m, 5m, 15m), and the PRI or PUB button.
- **"∨ 8"** is how many indicators are on. Tap it for the list, tap one for its settings, hide or remove.
- **Bar under the chart:** symbol and timeframe (swipe up or down on either for the next one, tap for all of them), drawing tools, indicators, alert, more (…), undo and full screen.
- **Turned sideways:** the chart gets the whole width, and the bar joins the top row.
- **Full screen** (the four corners at the end of the bar): only the chart, upright or sideways. The small button at its top right leaves it, and so does Back on Android. When prices aren't live, PRI or PUB stays in view beside it. An iPhone's Safari keeps its own bars; open Quant from the home screen and they're gone too.
- **Press and hold a price** to set an alert there.
- **Back** on Android closes what's open before it leaves the app.
- **Messages** come in at the top. Tap one to clear it.

**Labels on the charts (phone and PC).** The newest BUY and SELL tags are written out, off the candles. Older ones become small arrows in the same place: tap one (or point at it with the mouse), or zoom in, to read it. Entry, stop and target tags sit against the price scale and never cover each other. PO3's H, O, C and L prices are left out when there's no room beside their own level.

Drawn from my TradingView screenshots in [docs/phone-reference](docs/phone-reference). Not the same as TradingView: no after-hours price on US stocks, and no volume beside the change, because the app's quotes don't have them.

Checked in a real browser at phone, small phone, sideways, tablet and PC size on every change (`scripts/screens.js`, on made-up prices).

### Later, if wanted

- **Alerts as phone notifications** straight from Quant Terminal, without Telegram or Discord.
- **The always-on copy** on Google Cloud's free server is built and ready to set up: see [CLOUD.md](CLOUD.md).
