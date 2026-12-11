// NEVERREST service worker: app shell offline, network first for the page
const C = 'nr-app-v1';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon.svg',
  'https://cdn.jsdelivr.net/npm/preact@10.24.3/dist/preact.module.js',
  'https://cdn.jsdelivr.net/npm/preact@10.24.3/hooks/dist/hooks.module.js',
  'https://cdn.jsdelivr.net/npm/htm@3.1.1/dist/htm.module.js'];
self.addEventListener('install', e => { e.waitUntil(caches.open(C).then(c => c.addAll(SHELL)).catch(() => {})); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== C).map(x => caches.delete(x))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open(C).then(c => c.put(e.request, copy)).catch(() => {}); return r; })
    .catch(() => caches.match(e.request)));
});
