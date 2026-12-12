const CACHE = "pokerm-offline-v1";
const OFFLINE = "/pokerm-offline.html";

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll([OFFLINE, "/pokerm-icon.png"])));
});

self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith("pokerm-offline-") && key !== CACHE).map(key => caches.delete(key))
  )));
});

self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || event.request.method !== "GET") return;
  if (event.request.mode === "navigate" && ["/", "/rooms", "/games"].includes(url.pathname)) {
    event.respondWith(fetch(event.request).catch(async () => (await caches.match(OFFLINE)) ?? Response.error()));
  } else if (url.pathname === "/pokerm-icon.png") {
    event.respondWith(caches.match(event.request).then(cached => cached ?? fetch(event.request)));
  }
});
