/* Workout Tracker service worker.
 * - Precaches the app shell (every route's HTML plus the JS/CSS it references) so the app reopens offline.
 * - Never caches cross-origin requests (Supabase API/auth), so private data is not stored by the SW.
 * - Registered as /sw.js?v=<build>, so every release installs a new one with its own cache. The
 *   previous release's cache is kept for screens that are still open; older ones are deleted.
 */
const PREFIX = "wt-shell-";
const CACHE = PREFIX + (new URL(self.location.href).searchParams.get("v") || "dev");
/** How long a page may wait for the network before the saved copy is shown. */
const PAGE_WAIT_MS = 2500;
const ROUTES = [
  "/",
  "/plan",
  "/plan/split",
  "/plan/day",
  "/exercises",
  "/exercises/edit",
  "/progress",
  "/history",
  "/history/session",
  "/friends",
  "/friends/view",
  "/friends/chat",
  "/settings",
  "/workout",
  "/login",
  "/trainer",
  "/trainer/checkin",
  "/trainer/intake",
  "/nutrition",
  "/track",
  "/track/photos",
  "/messages",
  "/clients",
  "/clients/view",
  "/clients/live",
];
const STATIC = [
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
  "/icons/apple-touch-icon.png",
];
const ASSET_RE = /\/_next\/static\/[^"'\s)\\]+/g;

async function precache() {
  const cache = await caches.open(CACHE);
  const assets = new Set();
  await Promise.all(
    ROUTES.map(async (route) => {
      try {
        const res = await fetch(route, { cache: "no-store", credentials: "same-origin" });
        if (!res.ok) return;
        const html = await res.clone().text();
        await cache.put(route, res);
        for (const m of html.matchAll(ASSET_RE)) assets.add(m[0]);
      } catch (_) {
        /* offline during install: skip */
      }
    }),
  );
  await Promise.all(
    [...STATIC, ...assets].map(async (url) => {
      try {
        // Built files never change under the same name: reuse what an earlier release already downloaded.
        const known = url.startsWith("/_next/static/") && (await caches.match(url));
        const res = known || (await fetch(url, { credentials: "same-origin" }));
        if (res.ok) await cache.put(url, res);
      } catch (_) {}
    }),
  );
}

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(precache());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      // Oldest first. Keep the previous release for screens that are still open.
      const old = (await caches.keys()).filter((k) => k.startsWith(PREFIX) && k !== CACHE);
      await Promise.all(old.slice(0, -1).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

async function networkFirstPage(event) {
  const { request } = event;
  const cache = await caches.open(CACHE);
  const url = new URL(request.url);
  const saved = (await cache.match(url.pathname)) || (await caches.match(url.pathname));
  const network = fetch(request).then((res) => {
    if (res.ok && res.type === "basic") event.waitUntil(cache.put(url.pathname, res.clone()));
    return res;
  });
  if (saved) {
    event.waitUntil(network.catch(() => undefined));
    // Bad reception in the gym: open from this phone instead of staring at a blank screen.
    return Promise.race([network.catch(() => saved), new Promise((done) => setTimeout(() => done(saved), PAGE_WAIT_MS))]);
  }
  try {
    return await network;
  } catch (_) {
    return (await cache.match("/")) || new Response("Offline", { status: 503, headers: { "Content-Type": "text/plain" } });
  }
}

async function cacheFirst(request) {
  const hit = await caches.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) {
    const cache = await caches.open(CACHE);
    cache.put(request, res.clone());
  }
  return res;
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  const network = fetch(request)
    .then((res) => {
      if (res.ok && res.type === "basic") cache.put(request, res.clone());
      return res;
    })
    .catch(() => undefined);
  return hit || (await network) || new Response("", { status: 504 });
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.protocol !== "http:" && url.protocol !== "https:") return;
  if (url.origin !== self.location.origin) return; // Supabase etc: never cached.
  if (url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirstPage(event));
    return;
  }
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(request));
    return;
  }
  // RSC payloads and data requests: let the network handle them.
  if (url.searchParams.has("_rsc") || request.headers.get("RSC") === "1") return;
  if (/\.(png|svg|ico|webp|jpg|jpeg|woff2?|webmanifest|css|js)$/.test(url.pathname) || url.pathname === "/manifest.webmanifest") {
    event.respondWith(staleWhileRevalidate(request));
  }
});
