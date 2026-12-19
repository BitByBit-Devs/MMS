/* FFIM MMS service worker.
 *
 * Caches only the app itself (HTML shell, scripts, styles, fonts, icons) so it
 * opens fast and installs as an app. It never stores /api responses: member
 * details, giving and money stay on the server and are not kept on the phone.
 */
const VERSION = 'mms-v1';
const SHELL = ['/', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png', '/favicon.png', '/logo.png', '/brand/waves.jpg'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key !== VERSION) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

// The page asks the waiting worker to take over when the user taps "Update"
self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Never cache the API or downloads (exports, statements)
  if (url.pathname.startsWith('/api')) return;

  // Pages: try the network first so a new version shows up, fall back to the saved shell
  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const res = await fetch(req);
          if (res.ok) (await caches.open(VERSION)).put('/', res.clone());
          return res;
        } catch {
          return (await caches.match('/')) ?? new Response('You are offline.', { status: 503, headers: { 'Content-Type': 'text/plain' } });
        }
      })(),
    );
    return;
  }

  // Built files have a hash in their name and never change: keep the first copy
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      (async () => {
        const hit = await caches.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) (await caches.open(VERSION)).put(req, res.clone());
        return res;
      })(),
    );
    return;
  }

  // Icons, images: show the saved copy, refresh it in the background
  event.respondWith(
    (async () => {
      const hit = await caches.match(req);
      const fresh = fetch(req)
        .then(async (res) => {
          if (res.ok) (await caches.open(VERSION)).put(req, res.clone());
          return res;
        })
        .catch(() => hit);
      return hit ?? fresh;
    })(),
  );
});
