const CACHE = 'routinen-v10';
const FILES = ['./', 'index.html', 'style.css?v=10', 'app.js?v=10', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png', 'icons/badge-96.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== 'routinen-config').map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Netzwerk zuerst (damit Updates sofort ankommen), offline aus dem Cache.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const same = new URL(e.request.url).origin === self.location.origin;
  e.respondWith(
    fetch(e.request, same ? { cache: 'no-store' } : undefined)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html')))
  );
});

// ---------- Push-Erinnerungen ----------
self.addEventListener('push', (e) => {
  e.waitUntil((async () => {
    let items = [], silent = false;
    try {
      const c = await caches.open('routinen-config');
      const cfg = await (await c.match('config')).json();
      silent = !!cfg.silent;
      const res = await fetch(cfg.url + '/pending?id=' + encodeURIComponent(cfg.id));
      items = (await res.json()).items || [];
    } catch (err) { /* ohne Text */ }
    if (!items.length) items = [{ title: 'Routinen', body: 'Eine Routine ist fällig.' }];
    await Promise.all(items.map((x) => self.registration.showNotification(x.title, {
      body: x.body, icon: 'icons/icon-192.png', badge: 'icons/badge-96.png', silent, tag: x.tag || undefined, data: { url: './' }
    })));
  })());
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
    for (const c of cs) if ('focus' in c) return c.focus();
    return self.clients.openWindow('./');
  }));
});
