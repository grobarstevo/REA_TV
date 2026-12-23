// Messages to your phone (Discord, Telegram, Slack), tried again until they're in. One line per link,
// in the order they came, so two alerts at the same moment arrive in order and one busy signal holds
// the rest back too.
//
// What happens after a try:
//   busy (429)                    it wasn't taken: sent again when the service says to
//   no connection                 it never got there: again after 2 seconds, then 4, 8 ... 60
//   no answer, or an error (5xx)  it may have arrived: at most two more tries, each saying so, since
//                                 a message twice is better than an alert you never get
//   refused (404, 401 ...)        the link is wrong or deleted: no more tries
// After 10 minutes it gives up. A message more than a minute late says how late it is.
//
// Only for the chat apps. Any other address (an order service, your own program) may act on every
// message it gets, so it gets each one once, on time or not at all (lib/alerts.js).
export const timing = { answer: 15000, first: 2000, most: 60000, within: 10 * 60000 };
const MOST_WAITING = 100;
const NEVER_LEFT = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH", "ENETDOWN", "UND_ERR_CONNECT_TIMEOUT"]);

const lines = new Map(); // link -> { waiting: [message], going, holdUntil, pause }
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const seconds = (v) => (Number.isFinite(parseFloat(v)) && parseFloat(v) >= 0 ? parseFloat(v) * 1000 : null);

// One try: { ok } | { again, after } | { doubt } | { no }, with why in words.
export async function tryOnce(url, body, timeout = timing.answer) {
  let res;
  try {
    res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
  } catch (e) {
    const code = e.cause?.code || e.code;
    if (NEVER_LEFT.has(code)) return { again: true, why: "no connection to it" };
    return { doubt: true, why: e.name === "TimeoutError" ? "it didn't answer" : "the connection broke" };
  }
  const text = await res.text().catch(() => "");
  if (res.ok) {
    // Discord says when the next one would be too many
    const pause = res.headers.get("x-ratelimit-remaining") === "0" ? seconds(res.headers.get("x-ratelimit-reset-after")) : null;
    return { ok: true, pause: pause || 0 };
  }
  const why = `HTTP ${res.status}`;
  if (res.status === 429) {
    let said = null;
    try {
      const j = JSON.parse(text);
      said = seconds(j.retry_after ?? j.parameters?.retry_after); // Discord's, Telegram's
    } catch {
      /* the header, then */
    }
    return { again: true, after: Math.max(said ?? 0, seconds(res.headers.get("retry-after")) ?? 0) || null, why };
  }
  if (res.status >= 500 || res.status === 408) return { doubt: true, why };
  return { no: true, why };
}

// Send text to a link. make(text) gives the body for that service. Resolves once it's in; rejects
// with why when it's given up (maybe: true when it may have arrived all the same).
// `at`: when it happened, for one picked up again after a restart; `again`: it may have gone already.
export function send(url, text, make, { within = timing.within, at = Date.now(), again = false } = {}) {
  const line = lines.get(url) || { waiting: [], going: false, holdUntil: 0, pause: 0 };
  lines.set(url, line);
  const m = { text, make, at, until: at + within, tries: 0, doubts: again ? 1 : 0 };
  const done = new Promise((resolve, reject) => Object.assign(m, { resolve, reject }));
  line.waiting.push(m);
  // a flood: the oldest one still waiting its turn makes room
  if (line.waiting.length > MOST_WAITING) line.waiting.splice(1, 1)[0].reject(new Error("too many messages were waiting"));
  if (!line.going) go(url, line);
  return done;
}
// Whether messages to this link are held up right now (so nobody waits for one more)
export const heldUp = (url) => (lines.get(url)?.holdUntil || 0) > Date.now() || (lines.get(url)?.waiting.length || 0) > 1;

function words(m) {
  const late = Math.round((Date.now() - m.at) / 60000);
  const notes = [m.doubts ? "sent again: no answer the first time" : "", late >= 1 ? `${late} minute${late === 1 ? "" : "s"} late` : ""].filter(Boolean);
  return notes.length ? `${m.text} (${notes.join(", ")})` : m.text;
}

async function go(url, line) {
  line.going = true;
  while (line.waiting.length) {
    const m = line.waiting[0];
    const end = (fn) => {
      line.waiting.splice(line.waiting.indexOf(m), 1);
      fn();
    };
    const hold = line.holdUntil - Date.now();
    if (hold > 0) {
      if (line.holdUntil > m.until) {
        end(() => m.reject(Object.assign(new Error(m.why || "it's too busy"), { maybe: m.doubts > 0 })));
        continue;
      }
      await wait(hold);
    }
    m.tries++;
    const r = await tryOnce(url, m.make(words(m)));
    if (r.ok) {
      line.pause = 0;
      line.holdUntil = Date.now() + r.pause;
      end(m.resolve);
      continue;
    }
    m.why = r.why;
    if (r.doubt) m.doubts++;
    if (r.no || m.doubts >= 3) {
      end(() => m.reject(Object.assign(new Error(r.why), { maybe: m.doubts > 0 })));
      continue;
    }
    line.pause = Math.min(timing.most, line.pause * 2 || timing.first);
    line.holdUntil = Date.now() + (r.after || line.pause);
  }
  line.going = false;
  if (line.holdUntil <= Date.now()) lines.delete(url);
}
