// Samantha Offline: the app works with no internet.
// App files: network first (updates arrive when online), cache when offline.
// Voice and speech models (engine/, models/, workers): saved once by the app, then always served from the device.
const SHELL = 'samantha-shell-v2', ASSETS = 'samantha-assets-v1';
const FILES = ['./', './index.html', './engine.js', './assets.json', './manifest.webmanifest', './icon.svg', './icon-192.png', './icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== SHELL && k !== ASSETS).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const asset = await (await caches.open(ASSETS)).match(req, { ignoreSearch: true });
    if (asset) return asset;
    try {
      const r = await fetch(req);
      if (r.ok && FILES.some(f => new URL(f, location).pathname === new URL(req.url).pathname)) { const cp = r.clone(); caches.open(SHELL).then(c => c.put(req, cp)); }
      return r;
    } catch (err) {
      return (await caches.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' ? caches.match('./index.html') : Response.error());
    }
  })());
});
