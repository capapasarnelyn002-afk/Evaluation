/* SLSU Extension Evaluation: service worker for offline use of the PUBLIC pages.
 *
 * What it keeps on the device:
 *   - the app shell (index.html and its JS/CSS/images), so /evaluate and /survey pages open without internet
 *   - GET responses of /api/public/* (the form list, each form, each survey, the public configuration)
 * What it never touches:
 *   - POST requests (submissions are queued by the page itself)
 *   - any other /api/ route (admin data is never stored by this worker)
 *
 * __BUILD_ID__ is replaced at build time (see vite.config.ts) so every deploy refreshes the caches.
 */
const BUILD = '__BUILD_ID__';
const SHELL_CACHE = 'slsu-shell-' + BUILD;
const DATA_CACHE = 'slsu-data-' + BUILD;
const SHELL_KEY = '/index.html';
const NETWORK_TIMEOUT_MS = 4000;
const PRECACHE = [SHELL_KEY, '/manifest.webmanifest', '/images/slsu-logo.png', '/images/slsu-mascots.png'];

const isSameOrigin = (url) => url.origin === self.location.origin;
const isStaticAsset = (url) => url.pathname.startsWith('/assets/') || url.pathname.startsWith('/images/');
const isPublicApi = (url) => url.pathname.startsWith('/api/public/');
const isSubmissionPath = (url) => /\/(submissions|responses)$/.test(url.pathname);

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    await Promise.all(PRECACHE.map((path) => cache.add(new Request(path, { cache: 'reload' })).catch(() => undefined)));
    // Also keep the JS/CSS files that index.html points to, so a first visit already works offline.
    try {
      const html = await (await cache.match(SHELL_KEY)).text();
      const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((match) => match[1]);
      await Promise.all(assets.map((path) => cache.add(path).catch(() => undefined)));
    } catch (error) { /* offline install: nothing more to keep */ }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL_CACHE, DATA_CACHE]);
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith('slsu-') && !keep.has(name)).map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

/* The page sends the URLs it already loaded (before this worker took control), so they are kept too. */
self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== 'CACHE_URLS' || !Array.isArray(data.urls)) return;
  event.waitUntil((async () => {
    for (const raw of data.urls.slice(0, 80)) {
      try {
        const url = new URL(raw, self.location.origin);
        if (!isSameOrigin(url) || isSubmissionPath(url)) continue;
        if (isStaticAsset(url)) {
          const cache = await caches.open(SHELL_CACHE);
          if (!(await cache.match(url.pathname))) await cache.add(url.pathname);
        } else if (isPublicApi(url)) {
          const cache = await caches.open(DATA_CACHE);
          const response = await fetch(url.pathname + url.search, { cache: 'no-store' });
          if (response.ok) await cache.put(url.pathname + url.search, response);
        }
      } catch (error) { /* skip this URL */ }
    }
  })());
});

const isHtml = (response) => (response.headers.get('Content-Type') || '').includes('text/html');

async function networkFirst(request, cacheName, cacheKey, shouldStore) {
  const cache = await caches.open(cacheName);
  const network = fetch(request).then((response) => {
    if (response && response.ok && shouldStore(response)) cache.put(cacheKey, response.clone());
    // A form that was closed or deleted must not keep being served from the old copy.
    if (response && (response.status === 404 || response.status === 410)) cache.delete(cacheKey);
    return response;
  });
  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), NETWORK_TIMEOUT_MS));
  const first = await Promise.race([network.catch(() => null), timeout]);
  if (first) return first;
  const cached = await cache.match(cacheKey);
  if (cached) return cached;
  return network; // no copy saved: wait for the network (it may still answer, or fail normally)
}

async function cacheFirst(request, cacheName, key) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(key);
  if (hit) return hit;
  const response = await fetch(request);
  if (response && response.ok) cache.put(key, response.clone());
  return response;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (!isSameOrigin(url)) return;

  if (request.mode === 'navigate') {
    if (url.pathname.startsWith('/api/')) return;
    event.respondWith(networkFirst(request, SHELL_CACHE, SHELL_KEY, isHtml));
    return;
  }
  if (isPublicApi(url) && !isSubmissionPath(url)) {
    event.respondWith(networkFirst(request, DATA_CACHE, url.pathname + url.search, () => true));
    return;
  }
  if (isStaticAsset(url) || url.pathname === '/manifest.webmanifest') {
    event.respondWith(cacheFirst(request, SHELL_CACHE, url.pathname));
  }
});
