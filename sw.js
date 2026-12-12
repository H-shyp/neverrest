// Cache the app shell and keep the published version network-first.
const CACHE = 'nr-app-v2';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon.svg',
  './band-sync.js', './band-storage.js', './ble.js', './protocol.js',
  'https://cdn.jsdelivr.net/npm/preact@10.24.3/dist/preact.module.js',
  'https://cdn.jsdelivr.net/npm/preact@10.24.3/hooks/dist/hooks.module.js',
  'https://cdn.jsdelivr.net/npm/htm@3.1.1/dist/htm.module.js'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith('nr-app-') && key !== CACHE)
    .map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  event.respondWith(fetch(request).then(response => {
    if (response.ok || response.type === 'opaque') {
      const copy = response.clone();
      caches.open(CACHE).then(cache => cache.put(request, copy)).catch(() => {});
    }
    return response;
  }).catch(async () => {
    const cached = await caches.match(request);
    if (cached) return cached;
    const url = new URL(request.url);
    const root = new URL(self.registration.scope);
    if (request.mode === 'navigate' && url.origin === root.origin && url.pathname === root.pathname) {
      return (await caches.match(new URL('index.html', root))) || Response.error();
    }
    return Response.error();
  }));
});
