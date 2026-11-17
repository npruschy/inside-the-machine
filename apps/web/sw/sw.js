// Cache only this deployment's versioned shell. The compiler worker manages its own verified assets.
const VERSION = "__VERSION__";
const PRECACHE = [/*PRECACHE*/];
const SCOPE = new URL(self.registration.scope);
const PREFIX = `itm-shell-v2:${encodeURIComponent(SCOPE.pathname)}:`;
const CACHE = `${PREFIX}${VERSION}`;
const STATIC = new Set(PRECACHE.map((file) => new URL(file, SCOPE).href));
const INDEX = new URL("index.html", SCOPE);

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll([...STATIC].map((u) => new Request(u, { cache: "reload" })));
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== SCOPE.origin) return;
  const home = req.mode === "navigate" && (url.pathname === SCOPE.pathname || url.pathname === INDEX.pathname);
  if (!home && !STATIC.has(url.href)) return;
  event.respondWith((async () => {
    try {
      const hit = await (await caches.open(CACHE)).match(home ? INDEX : req);
      if (hit) return hit;
    } catch { /* Storage unavailable: try the network. */ }
    return fetch(req);
  })());
});
