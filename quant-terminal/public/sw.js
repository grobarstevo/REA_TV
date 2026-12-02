// Quant Terminal's service worker: it makes the app installable from Chrome on a phone, and shows a
// plain page when the PC can't be reached, with a button to the always-on cloud copy when there is
// one. It never keeps prices or pages: everything else comes straight from your PC.
const OFFLINE = "/offline.html";
const PEER = "/api/peer/public"; // where the always-on copy is (no secrets)
const CACHE = "qt-offline-v2";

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
    // Fresh when the PC answers (and kept for later), the last known answer when it doesn't.
    e.respondWith(
      fetch(e.request)
        .then((r) => {
          const copy = r.clone();
          caches.open(CACHE).then((c) => c.put(PEER, copy));
          return r;
        })
        .catch(() => caches.match(PEER).then((r) => r || new Response("{}", { headers: { "Content-Type": "application/json" } }))),
    );
    return;
  }
  if (e.request.mode !== "navigate") return; // data and files: straight to the PC, never cached
  e.respondWith(
    fetch(e.request)
      .then((r) => {
        // Keep the always-on copy's address current while the PC answers.
        e.waitUntil(fetch(PEER).then((p) => (p.ok ? caches.open(CACHE).then((c) => c.put(PEER, p)) : null)).catch(() => {}));
        return r;
      })
      .catch(() => caches.match(OFFLINE)),
  );
});
