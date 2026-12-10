# REA TV — State

- **Branch**: `ccr-4383961c-jlemgm` (GitHub's default; the PC is on it). `main` is a stale Dec 6 copy with unrelated history: don't use it.
- **System**: Quant Terminal charting platform with live NinjaTrader 8 CME futures feed & Level 2 order book.
- **PC (Dec 9)**: running the current code, starts with Windows, public link on the PC (`remote.js public`). Add-on 1.1.0 compiled and answering. Dec 9 6:05 PM NY the PC link reset (PC off/asleep/restarting); back by 7:55 PM.
- **Completed (Dec 10, Claude)**: a public link that opens with the PC off.
  - Sign-ins sync PC ↔ cloud copy (`lib/people.js` `forPeer`/`adoptFromPeer`: per-record `at` stamps, `removed` tombstones kept 180 days, a changed hash or a removal drops that person's sessions; `lib/peer.js` workspace carries `people`). Before this the cloud copy had no accounts, so nobody could sign in there with the PC off.
  - `scripts/cloud.js public|private`: Funnel on the cloud copy (its data/remote.json `public:true`), guests' `data/people/` folders copied over (service restarted), the PC's own link goes private, the PC's peer.json gets `cloudPublic`. `deploy` keeps whichever mode is set.
  - Guests' alerts run on whichever copy has the public link (`peer.alertsToRun` → `{owner, guests}` gate in `lib/alerts.js`).
  - "Market closed · opens …" tag in each futures chart's legend (`sessions.js nextOpen`, `chart.js closedNote`), browser-checked.
  - `/api/peer/ping` also says `signIn` and `public`. CLOUD.md step 6, PHONE.md, README. 478 tests pass (new: `test/people-sync.test.js`, two-server sign-in in `test/peer.test.js`).
- **Earlier (Dec 9)**: several pinned tabs, ⇄ swap removed, pc.js task details, audit fixes for the public link.
- **Score**: 10/10 (9 Dec), on the user's checks at the PC. Recorded in AUDIT.md.
- **Next Step** (user, at the PC, once it has this version): `node C:\Users\kezma\REA_TV\quant-terminal\scripts\cloud.js status`. If the cloud copy answers: `cloud.js deploy`, wait a minute, `cloud.js public`, send friends the printed address. If not set up: CLOUD.md steps 1–4 first.
- **Optional**: pc.js check for the Windows sleep setting and last sleep/boot, to explain PC-link outages.
