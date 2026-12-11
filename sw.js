/* Schedule Setter — service worker.
 * Lets the installed web app open offline. App files are network-first (so
 * updates arrive as soon as you're online) with the cache as fallback;
 * background photos are cache-first, so any photo you've seen works offline.
 * GitHub API calls are never cached.
 */
const SHELL_CACHE = 'ss-shell-v6-4ba1108';
const PHOTO_CACHE = 'ss-photos-v1';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest',
  'css/styles.css',
  'js/store.js', 'js/parser.js', 'js/sync.js', 'js/backgrounds.js', 'js/app.js',
  'icons/favicon-32.png', 'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL_CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== SHELL_CACHE && k !== PHOTO_CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.hostname === 'images.unsplash.com') {
    e.respondWith(caches.open(PHOTO_CACHE).then(async c => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok || res.type === 'opaque') c.put(req, res.clone());
      return res;
    }));
    return;
  }

  if (url.origin !== self.location.origin) return; // GitHub API and anything else: straight to the network

  // cache: 'no-cache' makes the browser check the server every time, so a stale HTTP cache can't hide updates
  e.respondWith(fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(SHELL_CACHE).then(c => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req, { ignoreSearch: true }).then(hit => hit || caches.match('index.html'))));
});
