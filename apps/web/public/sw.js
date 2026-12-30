// Service worker: caches the static application shell only (HTML, JS, CSS, icons).
// API responses (genealogy data, media) are never cached: private data must not persist on shared
// devices and revoked permissions must take effect immediately. See docs/architecture/offline.md.
//
// Allowlist, not denylist: only page navigations and static shell files are handled here. Every other
// request (all API routes, media, exports) goes straight to the network, so offline API calls fail as
// network errors instead of receiving the cached HTML shell.
const CACHE = 'fh-shell-v2';
const STATIC = ['/manifest.webmanifest', '/icon.svg'];

// Precache the shell and the hashed bundles it references, so the app opens offline after one visit.
async function precache() {
  const c = await caches.open(CACHE);
  const res = await fetch('/', { cache: 'no-store' });
  if (!res.ok) throw new Error('shell not available');
  const html = await res.clone().text();
  const assets = [...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]))];
  await c.put('/', res);
  await c.addAll([...STATIC, ...assets]);
}
self.addEventListener('install', (e) => {
  e.waitUntil(precache().then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  const asset = url.pathname.startsWith('/assets/') || STATIC.includes(url.pathname);
  const shell = req.mode === 'navigate' && url.pathname === '/';
  if (!asset && !shell) {
    // Other navigations (e.g. /clans/<id>/export.ged downloads): network only; offline shows the shell.
    if (req.mode === 'navigate') e.respondWith(fetch(req).catch(() => caches.match('/')));
    return;
  }
  // Network first; cache the shell and hashed assets; fall back to the cache when offline.
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(shell ? '/' : req, copy));
        }
        return res;
      })
      .catch(() => caches.match(shell ? '/' : req).then((r) => r || Response.error())),
  );
});
