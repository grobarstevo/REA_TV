// From the public link to your PC's or laptop's private one: whether this device can reach it, and
// what to say when it can't.
//
// Chrome (since 142) asks before a page on the internet may reach an address on a private network,
// and Tailscale's addresses count as one. The request waits while it asks, so a check that gives up
// after 4 seconds took the question away before anyone could answer it, and asked again 2 minutes
// later. Now it waits for the answer, asks by itself only once, and a tap on the PUB button asks
// again. Opening the private link yourself needs no permission, so that's always offered.
//
// Chrome also keeps a "no" (a tap beside its question counts as one after a few times), and the page
// then stayed on the public link for good. So it goes by what the cloud copy sees instead: a device
// that came in over Tailscale can open your PC's link, whatever Chrome says about looking for it.

// Your PC's or laptop's private link (a Tailscale name), not the one this page is on
export const privateUrl = (u, here = location.origin) => /^(https:\/\/[a-z0-9.-]+\.ts\.net|http:\/\/127\.0\.0\.1:\d+)$/.test(u || "") && u !== here;

// Whether this browser lets this page reach private addresses: "granted", "denied", "prompt" (it
// will ask), or null (a browser that doesn't ask).
export async function lanPermission(permissions = globalThis.navigator?.permissions) {
  try {
    return (await permissions.query({ name: "local-network" })).state || null;
  } catch {
    return null; // it doesn't know the name: nothing to allow
  }
}

// Whether your Quant Terminal answers there from this device, as that copy: "pc" or "laptop" (it
// says so to any page: server.js /api/here). A laptop unlinked since says "pc", and doesn't count.
export async function answers(u, copy, ms = 4000) {
  try {
    const j = await (await fetch(`${u}/api/here`, { cache: "no-store", signal: AbortSignal.timeout(ms) })).json();
    return j?.ok === true && j.app === "quant-terminal" && j.copy === copy;
  } catch {
    return false;
  }
}

// How to get from here to a private link, from what the cloud copy says (`j`) and lanPermission
// (`perm`), or null to stay. `asked`: you tapped the button; `before`: Chrome's question was already
// up once; `inside`: this page itself was opened over Tailscale, so Chrome has nothing to ask.
//   ask: ms to wait for an answer from there, 0 to not try (Chrome would put its question up, or has a no)
//   open: if there's no answer, open the link anyway once the cloud copy says that computer answers now
export function wayThere(j, perm, { asked = false, before = false, inside = false } = {}, here) {
  if (!candidates(j, here).length) return null;
  const free = perm !== "denied" && perm !== "prompt"; // Chrome said yes, or a browser that doesn't ask
  if (j.tailscale === true) return { ask: free || inside ? 4000 : 0, open: !free };
  if (free) return { ask: 4000, open: false };
  if (perm === "denied") return null;
  // over the internet, nothing private can be reached, so nothing is worth a question by itself
  if (!asked && (before || j.tailscale === false)) return null;
  return { ask: 60000, open: false, question: true };
}

// The private links to try, in order, from what the cloud copy knows (/api/peer/public): the PC's
// unless it's off, then the laptop's. [[url, copy, name]]
export const candidates = (j, here) =>
  [
    [j?.primaryUp === false ? null : j?.primary, "pc", "Your PC"],
    [j?.laptop, "laptop", "Your laptop"],
  ].filter(([u]) => privateUrl(u, here));

// The one to open without having reached it from here: only what answers the cloud copy right now.
export const openable = (j, here) => candidates(j, here).find(([, copy]) => (copy === "pc" ? j.primaryUp === true : j.laptopUp === true)) || null;

// Opened by itself without having reached it: `rec` is what this browser keeps about that ({ at:
// when, failed: when it turned out not to open }). Not twice within 10 minutes, and not for a day
// after you were back here within a minute of it. A tap on the button always may.
export const mayOpen = (rec, now = Date.now()) => now - (rec?.at || 0) > 600000 && now - (rec?.failed || 0) > 86400000;
export const backAgain = (rec, now = Date.now()) => (rec?.at && now - rec.at < 60000 ? { ...rec, failed: now } : rec || {});

// Where a page left open goes when the computer behind it doesn't answer any more, in order: your
// other private link, else the public one. `j` is what that computer last said (/api/peer/public).
// [[url, copy, words]]
export const elsewhere = (j, here) =>
  [
    [j?.primary, "pc", "opening your PC's private link"],
    [j?.laptop, "laptop", "opening your laptop's private link"],
    [j?.standby, "cloud", "opening the public link (futures about 10 minutes delayed). It goes back to your private link by itself when one is on again"],
  ].filter(([u]) => privateUrl(u, here));

// Why this page stays on the public link, in words, with the link to open by hand if there's one.
// `perm`: lanPermission's answer.
export function whyPublic(j, perm, here, agent = globalThis.navigator?.userAgent || "") {
  const pcKnown = privateUrl(j?.primary, here);
  if (!pcKnown && !privateUrl(j?.laptop, here)) return { text: "No private link is set up yet, so this is the public one." };
  const pcOff = pcKnown && j.primaryUp === false;
  const open = pcKnown && !pcOff ? { url: j.primary, label: "Open the PC's link" } : privateUrl(j?.laptop, here) ? { url: j.laptop, label: "Open the laptop's link" } : null;
  if (pcOff && !open) return { text: "Your PC is off or asleep, so this is the public link. It switches to the PC's private link by itself when the PC is back on." };
  const who = open.label.includes("PC") ? "Your PC is on" : "Your PC is off";
  // (no button: on a device that isn't using Tailscale the link only gives the browser's error page)
  if (j.tailscale === false)
    return {
      text:
        `${who}, but this page came over the internet, not through Tailscale, which ${open.label.includes("PC") ? "its" : "your laptop's"} private link needs. ` +
        (/Android/.test(agent)
          ? "If the Tailscale app says Connected, look there at App split tunneling: your browser must not be left out. Then at Private DNS in this phone's settings: Off or Automatic. Then tap again."
          : "Check that the Tailscale app here says Connected, then tap again."),
    };
  if (perm === "denied" || perm === "prompt")
    return {
      text: `${who}, but this browser hasn't let this page look for ${open.label.includes("PC") ? "it" : "your laptop"}. Allow "Local network access" for this site (tap the icon beside the address, then the site's settings), or open the link yourself.`,
      open,
    };
  return {
    text: open.label.includes("PC")
      ? "Your PC is on, but this device can't reach its private link. Turn Tailscale on here, then tap again."
      : "Your PC is off, and your laptop's private link doesn't answer from this device. Check that the laptop is on, and Tailscale here.",
    open,
  };
}
