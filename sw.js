// Network-first for app files so updates show up right away; falls back to cache when offline.
// (no-cache: GitHub Pages lets files be cached for 10 minutes, which could pair a new index.html with old scripts)
const CACHE = "guitaric-mr-v3";
const ASSETS = ["./", "index.html", "css/style.css", "css/xr.css",
  "js/shared/icons.js", "js/shared/core.js", "js/shared/songs.js", "js/shared/tab.js", "js/shared/player.js",
  "js/shared/metronome.js", "js/shared/judge.js", "js/shared/songio.js", "js/panel.js", "js/xr.js", "js/neck.js", "js/main.js", "js/share.js", "js/vendor/qrcode.js", "js/vendor/jsqr.js",
  "manifest.webmanifest", "icons/icon.svg", "icons/icon-192.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS.map(u => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith("guitaric-mr-") && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET") return;
  e.respondWith(
    fetch(e.request, { cache: "no-cache" }).then(res => {
      if (res.ok && new URL(e.request.url).origin === location.origin && new URL(e.request.url).pathname.startsWith(new URL(self.registration.scope).pathname)) {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(e.request, copy));
      }
      return res;
    }).catch(() => caches.match(e.request))
  );
});
