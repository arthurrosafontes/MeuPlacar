// Service worker: app abre offline; dados = rede primeiro, cache como reserva; escudos em cache.
const VERSION = 'meuplacar-v10';
const BASE = new URL('./', self.location).pathname; // ex.: /meuplacar/
const SHELL = ['', 'index.html', 'styles.css', 'app.js', 'api.js', 'config.js', 'manifest.webmanifest', 'apple-touch-icon.png', 'icons/logo.svg', 'icons/icon-192.png', 'icons/icon-512.png'].map((p) => BASE + p);

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('meuplacar-v') && k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);

  // dados (./data/*.json e ESPN direto): rede primeiro, cache se offline
  if ((url.origin === location.origin && url.pathname.startsWith(BASE + 'data/')) || url.hostname === 'site.api.espn.com') {
    e.respondWith((async () => {
      const cache = await caches.open('meuplacar-data');
      const key = url.origin + url.pathname + (url.hostname === 'site.api.espn.com' ? url.search : '');
      try {
        const res = await fetch(e.request);
        if (res.ok) cache.put(key, res.clone());
        return res;
      } catch (err) {
        const hit = await cache.match(key);
        if (hit) return hit;
        throw err;
      }
    })());
    return;
  }

  // arquivos do app: cache + atualiza em segundo plano
  if (url.origin === location.origin) {
    e.respondWith((async () => {
      const cache = await caches.open(VERSION);
      const hit = await cache.match(e.request, { ignoreSearch: true });
      const net = fetch(e.request).then((r) => { if (r.ok) cache.put(e.request, r.clone()); return r; }).catch(() => null);
      return hit || (await net) || cache.match(BASE + 'index.html');
    })());
    return;
  }

  // escudos e logos: cache primeiro (ficam salvos no celular)
  if (e.request.destination === 'image') {
    e.respondWith((async () => {
      const cache = await caches.open('meuplacar-img');
      const hit = await cache.match(e.request);
      if (hit) return hit;
      try { const r = await fetch(e.request); if (r.ok || r.type === 'opaque') cache.put(e.request, r.clone()); return r; } catch { return Response.error(); }
    })());
  }
});

// Notificações Web Push (iPhone iOS 16.4+ PWA e Android)
self.addEventListener('push', (e) => {
  let data = { title: 'MeuPlacar', body: 'Atualização de partida' };
  try { if (e.data) data = { ...data, ...e.data.json() }; } catch { if (e.data) data.body = e.data.text(); }
  e.waitUntil(self.registration.showNotification(data.title, {
    body: data.body,
    icon: BASE + 'icons/icon-192.png',
    badge: BASE + 'icons/icon-192.png',
    tag: data.tag || 'meuplacar',
    renotify: !!data.tag,
    data: { url: data.url || BASE },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = e.notification.data?.url || BASE;
  e.waitUntil((async () => {
    const list = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of list) {
      if (c.url.includes(BASE) && 'focus' in c) return c.focus();
    }
    return clients.openWindow(target);
  })());
});
