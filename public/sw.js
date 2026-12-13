const cacheName = "lokasiaga-shell-v1";

function staticAsset(url) {
  return url.origin === self.location.origin &&
    (url.pathname.startsWith("/_next/static/") ||
      ["/manifest.json", "/maplibre-gl-worker.js", "/lokasiaga-icon.svg"].includes(url.pathname));
}

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(cacheName).then(async (cache) => {
    await cache.add(new Request("/", { cache: "reload", credentials: "omit" }));
    await self.skipWaiting();
  }));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith("lokasiaga-shell-") && key !== cacheName).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  if (event.data?.type !== "cache-shell-assets" || !Array.isArray(event.data.assets)) return;
  event.waitUntil(caches.open(cacheName).then(async (cache) => {
    const urls = event.data.assets.map((asset) => new URL(asset, self.location.origin)).filter(staticAsset);
    await Promise.allSettled(urls.map(async (url) => {
      if (!await cache.match(url)) await cache.add(new Request(url, { credentials: "omit" }));
    }));
  }));
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate" && url.pathname === "/") {
    event.respondWith((async () => {
      try {
        const response = await fetch(url, { credentials: "omit", cache: "no-store" });
        if (response.ok && response.headers.get("content-type")?.includes("text/html")) {
          const cache = await caches.open(cacheName);
          await cache.put("/", response.clone()).catch(() => {});
        }
        return response;
      } catch {
        return (await caches.match("/", { cacheName })) ?? Response.error();
      }
    })());
  } else if (staticAsset(url)) {
    event.respondWith((async () => {
      const cache = await caches.open(cacheName);
      const cached = await cache.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok) await cache.put(request, response.clone()).catch(() => {});
      return response;
    })());
  }
});
