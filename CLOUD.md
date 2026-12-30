# The always-on copy (Google Cloud, free)

A second Quant Terminal on Google Cloud's free server, so my phone still works while my PC is off. With the public link on it (step 6), it's the one link I use from anywhere: live whenever NinjaTrader is logged in on the PC or the laptop, about 10 minutes delayed when neither is.

## How it works

- **Live from whichever NinjaTrader is on, on every link.** The cloud copy reads the PC's NinjaTrader through the PC (over Tailscale, with my copies' shared key, read-only), and the laptop's once it's linked (see [the laptop guide](quant-terminal/ninjatrader/README.md#ninjatrader-on-the-laptop-too)): the PC's first, the laptop's when I'm logged in there instead. The PC and the laptop read each other's the same way, so their own links are live from either one too. The top button is green **BRIDGE ON**, "live from NinjaTrader on your PC" (or the laptop), the same as on the PC's own link.
- **Neither on** (PC off, or NinjaTrader not logged in anywhere): free data about 10 minutes delayed, **BRIDGE OFF**. Live comes back by itself within seconds of either being on again. The page stays where it is: it no longer jumps to the PC's own link.
- The people I let in get delayed futures on every link, whatever is on: my CME data stays on my own screens.
- **Live needs a NinjaTrader that's on.** CME prices come through a NinjaTrader that's open and logged in: the PC's, or the laptop's once linked. The cloud copy can't sign in to NinjaTrader's data by itself. (`scripts/ninjatrader-api.js` only tests whether my account's API would allow that one day; Quant Terminal doesn't use it.)
- **Every alert reaches my phone once:** from the PC while it's on, from the cloud copy while it's off. The cloud copy checks the PC every few seconds, and its alerts wait while the PC answers.
- **The two stay in step:** a change on either reaches the other within seconds, or within a minute of the PC coming back. Whichever was changed last wins.
- **The same sign-in on both:** my name and password, and the people I let in, work on either copy. The two swap the list (names and scrambled passwords only, never a real password or a recovery code); someone added, removed or given a new password on one is the same on the other within seconds.
- **Private:** only my own devices on my Tailscale network can reach either copy, unless I move my public link to the cloud copy (step 6). The two copies share a secret key between them. My data feed keys stay on the PC.

## Cost

Google's Always Free tier includes one small e2-micro server each month in us-central1, us-west1 or us-east1, with a 30 GB standard disk, and 1 GB a month of data sent out to the internet. It needs a card on file, but stays free within those limits. **Set a $1 budget alert** (step 1), so I hear about it before any charge.

- **Private and public links.** The PC's own link (its Tailscale address) goes straight from the PC to my devices and never touches Google: no limit, full speed. The laptop can have one too ([the laptop guide](quant-terminal/ninjatrader/README.md#ninjatrader-on-the-laptop-too)), live from either computer's NinjaTrader, the same as the PC's. The public link is the cloud copy, on Google's server: it's for friends, and for me when the PC and the laptop are off. One icon does it all: the PC's link opens the laptop's by itself when the PC can't be reached and the laptop can, else the public one; the laptop's link opens the PC's when the laptop can't be reached; the public one (signed in as me, on a device with Tailscale on) goes to the PC's link, or the laptop's, as soon as one answers, checked every 2 minutes. The bridge button starts with **PRI** on a private link and **PUB** on the public one; hovering it says which. On the public link, tapping it says why you're there and opens the PC's link if it can. Chrome asks once before the public page may look for your PC on your own network: choose **Allow**. If you said no, allow **Local network access** in Chrome's settings for this site.
- **Data sent out** is the one limit use can reach: everything the cloud copy sends (charts on the public link, friends' charts, its messages to the PC) counts toward the 1 GB. Past it, Google charges about 12 cents a GB.
- **It stays under it by itself.** Answers go compressed (a chart's history is about 15 times smaller), the phone keeps the app's files between visits, the PC and the cloud copy only send each other the workspace when it changed, and the cloud copy counts what it sends each month (Pacific time, as Google bills). Near the limit every page on the public link, friends' too, asks less often until the 1st: from 800 MB live prices every 5 seconds instead of twice a second (the rest every 30), from 920 MB every 30 seconds (the rest every minute), and from 970 MB everything every 5 minutes. The top button says so. The PC's own link is always full speed.
- **How much a month:** a live chart left open on the public link uses about 8 MB an hour, so one chart for two hours a day is about 350 MB a month. With nobody on the public link, the two copies keeping in touch (is the PC on, once a minute; anything new, every 5 minutes) and Tailscale itself use roughly 100 MB a month. Indicators shared with a friend ([how](quant-terminal/docs/custom-indicators.md#sharing-with-a-friend)) go through it too: about 10 MB a month at most. `node scripts/cloud.js status` on the PC shows this month's total.

## Setting it up (after the PC and Tailscale work)

### 1. A Google Cloud account

1. Go to https://console.cloud.google.com and sign in with my Google account.
2. Create a project called `quant-terminal`, and add billing with my card when asked.
3. Billing > **Budgets & alerts** > Create budget: $1 a month, email me at 50% and 100%.

### 2. The server

Compute Engine > VM instances > **Create instance**:

| Setting | Choose |
|---|---|
| Name | `qt-cloud` |
| Region | `us-central1` (Iowa), `us-west1` (Oregon) or `us-east1` (South Carolina) |
| Machine type | **e2-micro** |
| Boot disk | Change: **Debian 12**, **Standard persistent disk**, **30 GB** |
| Advanced > Management > Automation (Startup script) | Paste all of `quant-terminal/scripts/cloud/startup.sh` |

Press **Create**. The startup script installs everything the server needs in a few minutes.

(Or Claude Code on the PC can do this step: `winget install Google.CloudSDK`, then `gcloud auth login`, then
`gcloud compute instances create qt-cloud --zone=us-central1-a --machine-type=e2-micro --image-family=debian-12 --image-project=debian-cloud --boot-disk-size=30GB --boot-disk-type=pd-standard --metadata-from-file=startup-script=scripts/cloud/startup.sh`.)

### 3. Put the server on my Tailscale network

1. In VM instances, press **SSH** next to `qt-cloud`. A terminal opens in the browser.
2. Paste: `sudo tailscale up --ssh --hostname=qt-cloud`
3. Open the link it prints and sign in with the **same Tailscale account** as my PC and phone.

### 4. Copy Quant Terminal to it, from the PC

In the `quant-terminal` folder on the PC:

```
node scripts/cloud.js deploy
```

It copies the app (not my data folder), links the server and the PC with a secret key, starts it, and prints its address. Tailscale may open a browser page once to confirm it's me. Then I restart Quant Terminal on the PC so it links up too.

`node scripts/cloud.js status` shows whether the cloud copy is answering and whether its alerts are waiting or running.

**Updates reach it by themselves.** Whenever the PC runs a different version from the cloud copy, the PC copies its version over (this same `deploy`, with no questions asked): about 20 seconds after the PC starts, so right after any update or **Go back** (pressed on any device or link), and again while futures are closed (Monday to Thursday 5:00 to 5:45 PM New York time and at weekends), which covers updates made while the cloud copy was off. The cloud copy restarts for a moment when it does. Settings > Updates, opened on the public link, asks the PC to update (the PC has to be on) and shows one version for everything; if the two ever differ, **Update now** there brings the cloud copy along. If the new version doesn't answer on the server within 40 seconds, the server puts the one before back by itself. If the copy fails (say, Tailscale wants me to confirm it's me), I get a Discord message and it tries again 6 hours later; running `node scripts/cloud.js deploy` at the PC does it at once. That confirmation is Tailscale SSH's "check" rule, and it comes back every so often (often every 12 hours): the PC's own copy has nobody to say yes, so Settings > Updates shows "Couldn't copy to the server: Tailscale wants you to confirm it's you first". Run the deploy at the PC, confirm on the page it opens, done. To stop that for good, the Tailscale admin console > Access controls can change the SSH rule for `qt-cloud` from `"action": "check"` to `"action": "accept"` (your devices can then reach the server without asking again, so only do it if you're happy with that). `deploy` runs on the PC only; on the laptop it refuses, since it would pair the cloud copy with the laptop. Away from the PC (it has to be on), **Update now** on the public link does the same, as long as Tailscale doesn't want the confirmation then. If the cloud copy was off, or Tailscale was disconnected on the PC, it gets the version within about five minutes of being back. Its tick under **Your machines** (Settings > Updates, on a private link) turns all of this off for the cloud copy alone. Turning off **Install updates by themselves** (Settings > Updates) stops the catching up in those hours; a version installed with **Update now** is still brought along.

### 5. Check it

1. Settings > **Alerts to my phone**: add my Discord link (below) and press **Send a test**. Both copies use it.
2. With NinjaTrader logged in on the PC, open the cloud copy's link on the phone (sign in with my usual name and password the first time): **BRIDGE ON**, live from NinjaTrader on your PC. Turn the PC off (or quit Quant Terminal): within seconds it's **BRIDGE OFF**, about 10 minutes delayed (or live from the laptop, if it's linked and logged in). Turn the PC back on, and it's live again.
3. `node scripts/cloud.js status` on the PC, once it's back on, says the cloud copy's alerts are waiting again.

### 6. One public link that always opens

The public link for friends (PHONE.md) lives on the PC, so it doesn't open while the PC is off, asleep or restarting. To put it on the always-on copy instead, once, at the PC:

```
node scripts/cloud.js public
```

- It checks the cloud copy already has my sign-in, copies over the charts, watchlists and alerts of the people I let in, opens the cloud copy to the internet (Tailscale Funnel), and closes the PC's own link. The first time, Tailscale prints a link to allow Funnel for that server: open it, say yes, and run the command again.
- It prints the new address, like `https://qt-cloud.tail1234.ts.net`: that's the one to send friends. The old PC address keeps working on my own devices only.
- **It always opens:** live while my NinjaTrader is logged in on the PC or the linked laptop (it reads either one through it), delayed otherwise, and each futures chart says **Market closed · opens …** over the daily break, at weekends and on holidays. The people I let in always get delayed futures, as before.
- Everyone signs in with the same name and password as before. The same safety rules apply as on the PC's link: everything signs in, and nothing over the link changes what runs on the server.
- The alerts of the people I let in now run on the cloud copy, so each goes out once whether the PC is on or not. Mine still come from the PC while it's on.
- `node scripts/cloud.js private` puts it back (their charts and alerts come back to the PC), then `node scripts/remote.js public` puts the link on the PC again.

### 7. A new address for the public link

For when I'd rather not use the old address any more. The address isn't what keeps strangers out: every address with HTTPS is listed in a public register of certificates, the new one too, and anyone who has it only gets the sign-in page. My password does that job.

At the PC, about 10 minutes, with futures closed. The public link is off from step 1 until step 2 ends; the PC's own link keeps working.

1. Tailscale admin console (https://login.tailscale.com/admin/machines) > `qt-cloud` > **…** > **Edit machine name**. Untick **Auto-generate from OS hostname**, type a new name that says nothing about me or trading (small letters, numbers and dashes), save.
2. In the `quant-terminal` folder on the PC: `node scripts/cloud.js deploy`. It still finds the server, opens the link at its new address and tells the PC. Confirm it's me if Tailscale asks. It ends with **READY** and the new address. If it says the address isn't answering yet, the certificate can take a few minutes: `node scripts/cloud.js status`.
3. Close Quant Terminal on the PC and start it again.
4. Open the new address on the phone with Wi-Fi and Tailscale off, and sign in. That's the check that it's public.
5. **The laptop**, if it's linked: on the PC, Settings > Private links > Your laptop as a private link > **Copy**. On the laptop: `node scripts/laptop.js off`, then the copied command.
6. **The phone's icon**: one made from the PC's link needs nothing, but open it once while the PC is on so it learns the new address. One made from the old public link: remove it, open the new address, menu > Add to Home screen.
7. **Friends**: send them the new address. Their names, passwords and charts are the same; they sign in again and make a new icon.
8. **Discord**: the alerts need nothing (they go out from here to Discord). A message there with the old link in it needs the new one.

To undo: the same steps, with `qt-cloud` as the name in step 1. The other half of the address (the network's own name, `tail….ts.net`) stays; changing that too (DNS page > **Rename tailnet**) breaks the PC's, the laptop's and the cloud copy's links all at once, so I leave it.

## Alerts on my phone through Discord

1. In the Discord app, make a server for myself (the **+** on the left, then **Create My Own**), or use one I have.
2. Pick a channel (for example `#alerts`), open its settings (the gear), then **Integrations** > **Webhooks** > **New Webhook**.
3. Name it `Quant Terminal`, press **Copy Webhook URL**.
4. In Quant Terminal: Settings > **Alerts to my phone**, paste it, press **Send a test**, then **Save**.
5. In Discord on my phone, make sure notifications are on for that channel.

The link works like a password for that channel: I paste it only into Quant Terminal's Settings, never into a chat. Alerts arrive as messages from "Quant Terminal", from the PC while it's on and from the cloud copy while it's off.

When Discord is busy or doesn't answer, an alert is tried again for up to 10 minutes. One that may have arrived already says "sent again", and a late one says how late.

## Good to know

- Free data from cloud servers is sometimes rate limited by Yahoo. If futures charts on the cloud copy go quiet, that's why, and they come back on their own.
- Binance blocks US servers, so crypto on the cloud copy comes from Coinbase and Kraken instead. The app switches by itself.
- The phone opens the always-on copy in a browser tab inside the app, at its own address.
