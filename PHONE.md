# Quant Terminal on my phone and laptop

## How it works

Quant Terminal keeps running on my **home PC**, with NinjaTrader. My phone and laptop open it through **Tailscale**, a free app that links my own devices privately. They see the same charts, watchlist, alerts and views as the PC.

- **BRIDGE ON** (NinjaTrader running on the PC): live futures, the same as on the PC.
- **BRIDGE OFF**: everything still works, with futures about 10 minutes delayed.
- **PC off**: the phone shows "Can't reach your PC". Quant Terminal lives on the PC, so the PC has to be on.

Nothing is put on the internet: only devices signed into my Tailscale account can reach it. My CME data stays on my own screens, as its license requires.

### Why not a store app or a website?

- **App Store or Play Store app:** needs developer accounts, fees and reviews, and would show the same screens.
- **A website (Netlify or similar):** would be public, and live CME data can't go on a public site. The bridge and alerts live on the PC anyway.
- **What we use instead:** Chrome installs Quant Terminal as an app (a PWA). It gets an icon on the home screen, opens full-screen with no address bar, and updates itself whenever the PC's copy is updated.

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

Alerts already reach the phone through Telegram or Discord: add the link in an alert's "Also send to" box.

## The phone screens (next project, after the PC works)

Today the phone shows the desktop screen squeezed down: the chart works, but the toolbar is cut off and the watchlist is hidden. The phone version will work like TradingView's app:

| Bottom tab | What's on it |
|---|---|
| **Watchlist** | My list with symbol, name, price and change in green or red, like TradingView. Tap a symbol to open its chart |
| **Chart** | One full-screen chart. Symbol and price at the top (tap to change symbol), timeframes in a row I can swipe, indicators, drawing tools in a pop-up, the BRIDGE dot, and a full-width chart when the phone is turned sideways |
| **Alerts** | My alerts like TradingView's list (name, symbol and timeframe, Active, last fired), the Log, and Create alert |
| **Book** | The order book for the chart's future |
| **Menu** | My views, paper trading, Save and sync, settings |

The same app serves both: a phone gets the phone screens and the PC keeps the desktop, from the same settings and data. My views, drawings and alerts are shared between them.

### Later, if wanted

- **Alerts as phone notifications** straight from Quant Terminal, without Telegram or Discord.
- **An always-on copy** in the cloud, so the phone works with delayed data while the PC is off. This is a bigger project with a small monthly cost.
