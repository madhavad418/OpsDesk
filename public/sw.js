/* JSAN Ops service worker — enables PWA install.
 *
 * Deliberately minimal. An earlier version cached the "/" shell and, on ANY
 * failed request, served that cached copy — which meant a momentary network
 * blip could pin the whole app to an old build until the user cleared site
 * data. Deployed UI changes appeared not to ship at all.
 *
 * Now: HTML is never cached, so a navigation always reflects the live
 * deployment. Only content-hashed /_next/static/ assets are cached (a new
 * build produces new filenames, so they can never go stale), and the offline
 * fallback applies only to navigations. */
const CACHE = "jsan-ops-v3";

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET") return;
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return; // never cache private data

  // Navigations and RSC payloads: always straight from the network, so a
  // deploy is visible on the next load. No cached HTML to go stale.
  if (request.mode === "navigate" || request.headers.get("RSC")) {
    event.respondWith(fetch(request).catch(() => caches.match("/offline-shell") ?? Response.error()));
    return;
  }

  // Content-hashed build assets: safe to cache forever — a new build changes
  // the filename, so this can never serve yesterday's code.
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      caches.match(request).then(
        (hit) =>
          hit ??
          fetch(request).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
            }
            return res;
          })
      )
    );
  }
});
