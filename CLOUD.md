# The always-on copy (Google Cloud, free)

A second Quant Terminal on Google Cloud's free server, so my phone still works while my PC is off, with futures about 10 minutes delayed.

## How it works

- **PC on:** my phone opens the PC's Quant Terminal, live through the bridge. The PC sends my alerts to my phone.
- **PC off:** the phone's "Can't reach your PC" page has an **Open the always-on copy** button, with the same charts, watchlists and views on delayed data. The cloud copy sends my alerts to my phone.
- **Every alert reaches my phone once:** from the PC while it's on, from the cloud copy while it's off. The cloud copy checks the PC every few seconds, and its alerts wait while the PC answers.
- **The two stay in step:** a change on either reaches the other within seconds, or within a minute of the PC coming back. Whichever was changed last wins.
- **Private:** only my own devices on my Tailscale network can reach either copy, and the two copies share a secret key between them. My data feed keys stay on the PC.

## Cost

Google's Always Free tier includes one small e2-micro server each month in us-central1, us-west1 or us-east1, with a 30 GB standard disk. It needs a card on file, but stays free within those limits. **Set a $1 budget alert** (step 1), so I hear about it before any charge.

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

`node scripts/cloud.js status` shows whether the cloud copy is answering and whether its alerts are waiting or running. After updating the app on the PC, `deploy` again updates the cloud copy.

### 5. Check it

1. Settings > **Alerts to my phone**: add my Telegram or Discord link and press **Send a test**. Both copies use it.
2. Turn the PC off (or quit Quant Terminal), and open Quant Terminal on the phone. It says "Can't reach your PC" with **Open the always-on copy**. That opens my charts, on delayed data.
3. `node scripts/cloud.js status` on the PC, once it's back on, says the cloud copy's alerts are waiting again.

## Good to know

- Free data from cloud servers is sometimes rate limited by Yahoo. If futures charts on the cloud copy go quiet, that's why, and they come back on their own.
- Binance blocks US servers, so crypto on the cloud copy comes from Coinbase and Kraken instead. The app switches by itself.
- The phone opens the always-on copy in a browser tab inside the app, at its own address.
