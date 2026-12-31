// Three notes to your phone (Settings > Alerts to my phone), looked at every 20 seconds:
//
// 1. Live data stopped while futures are open: NinjaTrader closed, its data connection dropped (the
//    add-on answers but no new NQ price has come for 2.5 minutes), or the PC is off or asleep. One
//    message for each time it stops, and one when it's back. Only when it had been live in the past
//    few hours, so a Sunday evening with NinjaTrader never opened says nothing.
// 2. Big news coming up, if you turn that on (Settings > News on the charts).
// 3. Wrong candles coming through the NinjaTrader bridge (lib/candleguard.js): put right, or alerts
//    waiting. From the copy that reads that NinjaTrader; not the laptop, and not the cloud copy while
//    the PC is up.
//
// The PC sends them. The cloud copy only does while the PC doesn't answer, so each comes once: the
// PC says in its ping whether prices are live and whether it has told you, and before the PC tells
// you it asks the cloud copy whether it already did (lib/peer.js). The laptop never sends any.
import * as store from "./store.js";
import { isMarketOpen, stoppedSince } from "../public/lib/sessions.js";
import { keyEvents, newsSettings, dueWarning } from "../public/lib/news.js";
import { nyTime } from "./autoupdate.js";

const FILE = "feed-watch";
export const GRACE_MS = 2 * 60000; // down this long before the PC says so
export const CLOUD_GRACE_MS = 4 * 60000; // and this long before the cloud copy does
export const STALE_MS = 150000; // no NQ trade for this long while futures are open: not live
const RECENT_MS = 6 * 3600000; // it must have been live this recently
const TICK_MS = Number(process.env.QT_WATCH_MS) || 20000;

// Settings > Live data alarm: "on" (any time futures are open), "day" (8 AM to 5 PM New York), "off".
export const alarmSetting = () => {
  const v = store.read("state", {})?.settings?.feedAlarm;
  return ["day", "off"].includes(v) ? v : "on";
};
export function alarmHours(setting, at) {
  if (setting === "off") return false;
  if (setting !== "day") return true;
  const { mins } = nyTime(new Date(at));
  return mins >= 8 * 60 && mins < 17 * 60;
}

// Whether futures prices are live, from what NinjaTrader's add-on says.
// { live: true | false | null (not set up, or the practice bridge), why: "closed" | "noPrices" }
export async function feedNow({ status, quote, now = Date.now }) {
  const s = await status();
  if (!s.setUp || s.demo) return { live: null };
  if (!s.connected) return { live: false, why: "closed" };
  if (s.busy) return { live: true };
  try {
    const t = Number((await quote("NQ")).time);
    const ms = t > 1e12 ? t : t * 1000;
    return Number.isFinite(ms) && ms > 0 && now() - ms < STALE_MS ? { live: true } : { live: false, why: "noPrices" };
  } catch (e) {
    return e.busy ? { live: true } : { live: false, why: e.unreachable ? "closed" : "noPrices" };
  }
}

const mins = (ms) => {
  const m = Math.max(1, Math.round(ms / 60000));
  return m < 90 ? `${m} minute${m === 1 ? "" : "s"}` : `${Math.round(m / 60)} hours`;
};
const STOPPED = {
  closed: "NinjaTrader isn't answering on your PC. Open it and log in to your data.",
  noPrices: "NinjaTrader is open, but no new NQ price is coming in. Check its data connection. If the market itself has stopped, a message here says so.",
  pcOff: "Your PC isn't answering (off, asleep or offline). Alerts carry on from the cloud copy.",
};

// Everything it uses can be swapped in tests.
//   role()        "primary" (the PC), "standby" (the cloud copy), "laptop" or null (a PC on its own)
//   feed()        feedNow() on this copy
//   pc()          on the cloud copy: { up, feed: { live, told } | null } from the PC's ping
//   other()       on the PC: the cloud copy's own { told } (null when it doesn't answer)
export function feedWatch({ now = Date.now, open = () => isMarketOpen("CME:NQ1!", now()), stopped = () => stoppedSince("CME:NQ1!", now()), hours = () => alarmHours(alarmSetting(), now()), role = () => null, feed, pc = async () => ({ up: false, feed: null }), other = async () => null, tell = async () => {} }) {
  const load = () => ({ lastLive: 0, downSince: 0, told: null, ...(store.read(FILE, {}) || {}) });
  let st = load();
  let written = JSON.stringify(st);
  let live = null;
  let doubts = 0; // times "stopped" went out with no answer: it may have arrived
  const save = () => {
    // when it was last live only needs to be right to a few minutes on disk
    const text = JSON.stringify({ ...st, lastLive: Math.floor(st.lastLive / 300000) * 300000 });
    if (text === written) return;
    written = text;
    store.write(FILE, st);
  };
  async function tick() {
    const r = role();
    if (r === "laptop") return null;
    const cloud = r === "standby";
    let why = "closed";
    if (cloud) {
      const p = await pc();
      if (p.up) {
        live = p.feed ? p.feed.live : null;
        // the PC told you about this one: it isn't said again from here
        if (p.feed?.told && !st.told) st.told = { by: "pc", at: now() };
      } else {
        live = (await feed()).live === true; // the laptop's NinjaTrader, if you're logged in there
        why = "pcOff";
      }
    } else {
      const f = await feed();
      live = f.live;
      why = f.why || why;
    }
    if (!open()) {
      st.downSince = 0; // prices stand still while futures are closed
      // It was the market, not your connection (lib/markethours.js)
      const since = stopped();
      let said = null;
      if (since && st.told?.by === "me") {
        const { mins: m } = nyTime(new Date(since * 1000));
        said = `NQ has had no trades anywhere since ${((Math.floor(m / 60) + 11) % 12) + 1}:${String(m % 60).padStart(2, "0")} ${m < 720 ? "AM" : "PM"} New York time, so the market itself has stopped, not your connection. Alerts on it wait until it trades again.`;
        st.told = null;
        await tell(said, "stopped market").catch(() => {});
      }
      save();
      return said;
    }
    if (live === null) return null;
    let said = null;
    if (live) {
      if (st.told?.by === "me") {
        said = `Live data is back after ${mins(now() - st.told.at + (cloud ? CLOUD_GRACE_MS : GRACE_MS))}. Futures charts are live from NinjaTrader again.`;
        await tell(said, "back").catch(() => {});
      }
      doubts = 0;
      st = { lastLive: now(), downSince: 0, told: null };
      save();
      return said;
    }
    st.downSince ||= now();
    const due = now() - st.downSince >= (cloud ? CLOUD_GRACE_MS : GRACE_MS);
    if (due && !st.told && st.lastLive && st.downSince - st.lastLive <= RECENT_MS && hours() && !(cloud && why !== "pcOff")) {
      if (!cloud && (await other().catch(() => null))?.told) st.told = { by: "cloud", at: now() };
      else {
        said = `Live data stopped while futures are open. ${STOPPED[why]} Until it's back, futures charts are 10 minutes or more behind and say how old their prices are. Alerts wait while those are over 20 minutes old.`;
        try {
          await tell(said, "stopped");
          st.told = { by: "me", at: now() };
        } catch (e) {
          said = null; // not sent (this computer offline, say): tried again next time
          // sent twice with no answer either time: likely there, so not over and over
          if (e?.maybe && ++doubts >= 2) st.told = { by: "me", at: now() };
        }
      }
    }
    save();
    return said;
  }
  return { tick, status: () => ({ live, told: !!st.told }) };
}

// News on your phone, when that's on: once per release.
export function newsWatch({ now = Date.now, calendar, settings = () => store.read("state", {})?.settings || {}, mayTell = async () => true, tell = async () => {} }) {
  const told = new Set((store.read("news-told", []) || []).slice(-50));
  return {
    async tick() {
      const s = newsSettings(settings());
      if (!s.phone || !s.warn) return null;
      const t = now() / 1000;
      const e = dueWarning(keyEvents(await calendar(), s), t, s.warn, told);
      // only in the first minute of the warning, so a copy that takes over later doesn't repeat it
      if (!e || e.time - t < s.warn * 60 - 60 || !(await mayTell())) return null;
      told.add(e.time);
      store.write("news-told", [...told].slice(-50));
      const text = `News in ${s.warn} minutes: ${e.titles.join(", ")}.`;
      await tell(text).catch(() => {});
      return text;
    },
  };
}

// Wrong candles through the bridge: said once when it goes on for two minutes, and again only if
// it turns from rebuilt to not rebuilt, or comes back after a day without. `state()`: the guard's
// markets, [{ market, bad, since }].
export function candleWatch({ now = Date.now, state, role = () => null, mayTell = async () => true, tell = async () => {} }) {
  const FILE = "candle-watch";
  let st = { at: 0, bad: false, ...(store.read(FILE, {}) || {}) };
  return {
    async tick() {
      const list = state().filter((s) => now() - s.since >= GRACE_MS);
      if (!list.length || role() === "laptop") return null;
      const bad = list.some((s) => s.bad);
      const same = st.at && now() - st.at < 24 * 3600000 && (st.bad || !bad);
      if (same) {
        // still going on: a day without it starts from its end
        if (now() - st.at > 3600000) store.write(FILE, (st = { ...st, at: now() }));
        return null;
      }
      if (!(await mayTell())) return null;
      const markets = list.map((s) => s.market).sort().join(", ");
      const text = `Wrong candles are coming through the NinjaTrader bridge (${markets}). ${bad ? "They can't be rebuilt right now, so alerts on them wait." : "Quant Terminal rebuilds them from second-by-second prices, so its charts and alerts are right."}`;
      store.write(FILE, (st = { at: now(), bad }));
      await tell(text).catch(() => {});
      return text;
    },
  };
}

export function startWatches(list) {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    for (const w of list) {
      try {
        await w.tick();
      } catch (e) {
        console.error(`Watch: ${e.message}`);
      }
    }
    busy = false;
  }, TICK_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}
