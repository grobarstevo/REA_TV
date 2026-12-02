// Quant Terminal's service worker: it makes the app installable from Chrome on a phone, and shows a
// plain page when the PC can't be reached. It never keeps prices or pages: everything else comes
// straight from your PC, so what you see is always current.
const OFFLINE = "/offline.html";
const CACHE = "qt-offline-v1";

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll([OFFLINE, "/offline.js"])).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  if (e.request.mode !== "navigate") return; // data and files: straight to the PC, never cached
  e.respondWith(fetch(e.request).catch(() => caches.match(OFFLINE)));
});
