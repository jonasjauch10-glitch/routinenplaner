const CACHE = 'routinen-v15';
const FILES = ['./', 'index.html', 'style.css?v=15', 'app.js?v=15', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png', 'icons/badge-96.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== 'routinen-config').map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Netzwerk zuerst (damit Updates sofort ankommen). Offline, bei Serverfehlern oder nach 3 Sekunden ohne Antwort aus dem Cache.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.endsWith('/version.json')) return;
  const page = e.request.mode === 'navigate';
  const key = page ? './' : e.request;
  const net = fetch(e.request, { cache: 'no-store' });
  e.waitUntil(net.then((res) => { if (res.ok) { const copy = res.clone(); return caches.open(CACHE).then((c) => c.put(key, copy)); } }).catch(() => {}));
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const exact = await c.match(key);
    const late = new Promise((r) => { if (exact) setTimeout(r, 3000); });
    try {
      const res = await Promise.race([net, late]);
      if (res && res.ok) return res;
      return exact || (await c.match(key, { ignoreSearch: true })) || res;
    } catch (err) {
      return exact || (await c.match(key, { ignoreSearch: true })) || Response.error();
    }
  })());
});

// ---------- Push-Erinnerungen ----------
const MAX_AGE = 65 * 60000; // so lange darf eine Erinnerung verspätet ankommen
// Kennung einer Aufgabe an einem Tag: "<Routine>-<Tag>", die Vorab-Meldung hängt "-pre" an
const taskKey = (tag) => { const m = /^([\w-]+-\d+?)(-pre)?$/.exec(tag || ''); return m ? m[1] : null; };
async function dueItems(c, cfg) {
  const now = Date.now();
  const read = async (k) => { try { return await (await c.match(k)).json(); } catch (e) { return []; } };
  const local = await read('items'), shown = (await read('shown')).filter((x) => x.t > now - 2 * MAX_AGE);
  const fresh = (x) => x.t <= now + 2 * 60000 && x.t > now - MAX_AGE && !shown.some((y) => y.t === x.t && y.tag === x.tag);
  const ticked = async (list) => {
    const hit = await Promise.all(list.map((x) => taskKey(x.tag) ? c.match('tick/' + taskKey(x.tag)) : null));
    return list.filter((x, i) => !hit[i]);
  };
  // Zuerst die Kopie auf dem Handy, sie funktioniert auch ohne Netz
  let items = await ticked(local.filter(fresh));
  if (!items.length) {
    const res = await fetch(cfg.url + '/pending?id=' + encodeURIComponent(cfg.id));
    const pending = ((await res.json()).items || []).filter(fresh);
    items = await ticked(pending);
    // nichts Neues: schon über „Erledigt“ abgehakt oder gerade eben gezeigt
    if (!items.length && (pending.length || shown.some((x) => now - x.t < 5 * 60000))) return null;
  }
  await c.put('shown', new Response(JSON.stringify(shown.concat(items.map((x) => ({ t: x.t, tag: x.tag }))))));
  return items;
}
self.addEventListener('push', (e) => {
  e.waitUntil((async () => {
    let items = [], silent = false;
    try {
      const c = await caches.open('routinen-config');
      const cfg = await (await c.match('config')).json();
      silent = !!cfg.silent;
      items = await dueItems(c, cfg);
    } catch (err) { /* ohne Text */ }
    if (!items) return;
    if (!items.length) items = [{ title: 'Routinen', body: 'Eine Routine ist fällig.' }];
    await Promise.all(items.map((x) => self.registration.showNotification(x.title, {
      body: x.body, icon: 'icons/icon-192.png', badge: 'icons/badge-96.png', silent, tag: x.tag || undefined, data: { url: './' },
      actions: taskKey(x.tag) ? [{ action: 'done', title: 'Erledigt' }] : []
    })));
  })());
});

// „Erledigt“: Häkchen für die App hinterlegen und weitere Meldungen zu dieser Aufgabe abbestellen
async function tickOff(tag) {
  const key = taskKey(tag);
  if (!key) return;
  const c = await caches.open('routinen-config');
  await c.put('tick/' + key, new Response('1'));
  (await self.registration.getNotifications()).filter((x) => taskKey(x.tag) === key).forEach((x) => x.close());
  const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  open.forEach((w) => w.postMessage('tick'));
  try {
    const items = (await (await c.match('items')).json()).filter((x) => taskKey(x.tag) !== key);
    await c.put('items', new Response(JSON.stringify(items)));
    const cfg = await (await c.match('config')).json(), sub = await self.registration.pushManager.getSubscription();
    await fetch(cfg.url + '/schedule', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: cfg.id, sub: { endpoint: sub.endpoint }, items: items.filter((x) => x.t > Date.now()) }) });
  } catch (err) { /* offline: die App gleicht beim nächsten Öffnen ab */ }
}
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  if (e.action === 'done') { e.waitUntil(tickOff(e.notification.tag)); return; }
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
    for (const c of cs) if ('focus' in c) return c.focus();
    return self.clients.openWindow('./');
  }));
});
