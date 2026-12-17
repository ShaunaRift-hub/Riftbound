// Service worker mínimo: red primero y caché de respaldo para usar la app sin conexión.
const CACHE = 'riftbound-v1';
const SHELL = ['./', 'index.html', 'styles.css', 'manifest.json', 'icon.svg', 'js/app.js', 'js/catalog.js', 'js/csv.js', 'js/deck.js', 'js/store.js', 'data/cards.json'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {})); self.skipWaiting(); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // imágenes y Supabase van directas
  e.respondWith(fetch(e.request).then((r) => { if (r.ok) { const cp = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, cp)); } return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});