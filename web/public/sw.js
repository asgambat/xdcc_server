// Service worker: app-shell precache + offline fallback.
//
// Strategy:
// - install:  precache the app shell (HTML, manifest, icons)
// - fetch:    network-first for navigations (HTML), stale-while-revalidate
//             for same-origin assets, never intercept SSE
// - activate: drop caches from older versions of this file

const CACHE_NAME = 'xdcc_server-v3';
const APP_SHELL = [
  '/',
  '/index.html',
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png',
];

self.addEventListener('install', (event) => {
  console.log('[SW] Installing...');
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  console.log('[SW] Activating...');
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  // Never intercept the SSE stream — it must always reach the network.
  if (req.headers.get('accept') === 'text/event-stream') return;
  // Never cache API responses — they must always be fresh from the server.
  if (new URL(req.url).pathname.startsWith('/api/')) return;
  // Only handle same-origin requests (CDN/hotlink assets stay uncached).
  if (new URL(req.url).origin !== self.location.origin) return;

  // Navigations (HTML pages): network-first, cached copy as offline fallback.
  // All routes share the same SPA shell, so every fresh page refreshes the
  // single '/index.html' entry.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', copy)).catch(() => {});
          }
          return res;
        })
        .catch(() =>
          caches.match('/index.html').then((cached) =>
            cached || new Response('Offline', { status: 503 })
          )
        )
    );
    return;
  }

  // Other same-origin GETs (hashed JS/CSS, icons, manifest): serve cache
  // instantly, refresh it in the background.
  event.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
