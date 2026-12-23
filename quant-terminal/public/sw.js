// Quant Terminal's service worker: it makes the app installable from Chrome on a phone, and shows a
// plain page when the PC can't be reached, which opens your laptop's link or the always-on cloud copy by itself when there
// is one. It never keeps prices or pages: everything else comes straight from your PC.
const OFFLINE = "/offline.html";
const PEER = "/api/peer/public"; // where the always-on copy is (no secrets)
const CACHE = "qt-offline-v7";

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll([OFFLINE, "/offline.js", PEER])).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin === location.origin && url.pathname === PEER) {
    // Fresh when the PC answers (and kept for later), the last known answer when it doesn't, or when
    // Tailscale answers for it (502: the PC is on but Quant Terminal isn't).
    e.respondWith(
      fetch(e.request)
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const copy = r.clone();
          e.waitUntil(caches.open(CACHE).then((c) => c.put(PEER, copy)));
          return r;
        })
        .catch(() => caches.match(PEER).then((r) => r || new Response("{}", { headers: { "Content-Type": "application/json" } }))),
    );
    return;
  }
  // The can't-reach page's own script, kept with it.
  if (url.origin === location.origin && url.pathname === "/offline.js") {
    const kept = () => caches.match("/offline.js").then((r) => r || Response.error());
    e.respondWith(fetch(e.request).then((r) => (r.ok ? r : kept()), kept));
    return;
  }
  if (e.request.mode !== "navigate") return; // data and files: straight to the PC, never cached
  e.respondWith(
    fetch(e.request)
      .then((r) => {
        // Tailscale answers 502 when the PC is on but Quant Terminal isn't: that's "off" too.
        if (r.status >= 500) return caches.match(OFFLINE);
        // Keep the always-on copy's address current while the PC answers.
        e.waitUntil(fetch(PEER).then((p) => (p.ok ? caches.open(CACHE).then((c) => c.put(PEER, p)) : null)).catch(() => {}));
        return r;
      })
      .catch(() => caches.match(OFFLINE)),
  );
});

// Tapping an alert's notification opens the app (the tab that's already open, if there is one).
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window" }).then((list) => (list[0] ? list[0].focus() : self.clients.openWindow("/"))));
});
