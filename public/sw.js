// Keeps the app's own files so it opens without a signal. Recipes are kept by the page itself.
const P = 'twoforks-photos'; // photos already seen, so they show without a signal
const C = 'twoforks-14', FILES = ['/', '/app.js', '/manifest.webmanifest', '/icon-192.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(C).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== C && x !== P).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method === 'GET' && u.origin === location.origin && u.pathname.startsWith('/api/photos/')) {
    e.respondWith(caches.open(P).then(async c => (await c.match(e.request)) || fetch(e.request).then(r => {
      if (r.ok) { const k = r.clone(); e.waitUntil(c.put(e.request, k).then(() => c.keys()).then(l => (l.length > 300 ? c.delete(l[0]) : 0)).catch(() => {})); }
      return r;
    })));
    return;
  }
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  const key = e.request.mode === 'navigate' ? '/' : e.request;
  e.respondWith(fetch(e.request).then(r => { if (r.ok && !r.redirected) { const k = r.clone(); e.waitUntil(caches.open(C).then(c => c.put(key, k))); } return r; }).catch(async () => (await caches.match(key)) || Response.error()));
});
self.addEventListener('push', e => {
  let d = {}; try { d = e.data.json(); } catch {}
  e.waitUntil(self.registration.showNotification(d.title || 'Two Forks, One Plate', { body: d.body || 'There is something new in the book.', icon: '/icon-192.png', data: { url: d.url || '/' } }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close(); const url = e.notification.data?.url || '/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(l => { if (!l[0]) return self.clients.openWindow(url); l[0].postMessage({ go: url.split('#')[1] || 'book' }); return l[0].focus(); }));
});
