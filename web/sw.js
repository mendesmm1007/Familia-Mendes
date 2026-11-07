const CACHE = 'fm-20261107102747';
const PRECACHE = ['/static/css/main.css', '/static/img/icons/icon-192.png'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const r = e.request;
  const url = new URL(r.url);
  if (r.method !== 'GET' || url.origin !== self.location.origin) return;
  if (r.mode === 'navigate') {
    e.respondWith(fetch(r).then((resp) => { const c = resp.clone(); caches.open(CACHE).then((x) => x.put(r, c)); return resp; })
      .catch(() => caches.match(r).then((m) => m || caches.match('/'))));
    return;
  }
  if (url.pathname.startsWith('/static/contexto/')) {
    e.respondWith(fetch(r, {cache: 'no-store'}).then((resp) => { const c = resp.clone(); caches.open(CACHE).then((x) => x.put(r, c)); return resp; }).catch(() => caches.match(r)));
    return;
  }
  if (url.pathname.startsWith('/static/')) {
    e.respondWith(caches.match(r).then((m) => m || fetch(r).then((resp) => { const c = resp.clone(); caches.open(CACHE).then((x) => x.put(r, c)); return resp; })));
  }
});
