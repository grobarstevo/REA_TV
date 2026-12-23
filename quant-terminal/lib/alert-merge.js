// One list of alerts out of two copies of it: the PC's and the cloud copy's (lib/peer.js), or this
// computer's and the sync folder's (lib/sync.js).
//
// What an alert is (its symbol, conditions, message, whether you stopped it) comes from the newer
// workspace, whole, so an alert deleted there is deleted here. When it last went out is different:
// that happens on whichever copy is checking alerts, without anyone changing the workspace, so it's
// taken from the copy where the alert went out last. Without that, an "Only once" alert sent by the
// PC was sent again by the cloud copy as soon as the PC went to sleep, and the other way round.

// What firing changes on an alert, besides stopping an "Only once" one.
const RAN = ["fired", "lastFiredAt", "lastBar", "lastMinuteAt", "lastBars", "lastMinute"];
const firedAt = (a) => Date.parse(a?.lastFiredAt || "") || 0;

// `base`: the list to keep. `other`: the same alerts on the other copy. An alert that went out later
// there gets that from there. (Restarting a stopped alert keeps its last time, so the two are equal
// then and the list kept decides.)
export function withLatestRuns(base, other) {
  const by = new Map((Array.isArray(other) ? other : []).filter((a) => a?.id).map((a) => [a.id, a]));
  return (Array.isArray(base) ? base : []).map((a) => {
    const o = by.get(a?.id);
    if (!o || !(firedAt(o) > firedAt(a))) return a;
    const out = { ...a };
    for (const k of RAN) if (o[k] !== undefined) out[k] = o[k];
    if (out.trigger === "once" && !out.watchlist && o.active === false) out.active = false;
    return out;
  });
}
