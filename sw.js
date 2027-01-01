/* My Solar: works offline, and receives bills shared from other apps. */
const CACHE = 'mysolar-1', INBOX = 'mysolar-inbox';
const FILES = ['./', 'index.html', 'solar.js', 'manifest.json', 'icon-192.png', 'icon-512.png', 'pdf.min.js', 'pdf.worker.min.js', 'exceljs.min.js'];
const KNOWN = FILES.map(f => new URL(f, self.registration.scope).href);
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('mysolar-') && k !== CACHE && k !== INBOX).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method === 'POST' && u.pathname.endsWith('/share-bill')) {
    e.respondWith((async () => {
      try {
        const files = (await e.request.formData()).getAll('bill'), c = await caches.open(INBOX);
        await Promise.all(files.map((f, i) => c.put('inbox-' + Date.now() + '-' + i, new Response(f))));
      } catch (_) {}
      return Response.redirect('./?shared=1', 303);
    })());
    return;
  }
  u.search = ''; u.hash = '';
  if (e.request.method !== 'GET' || !KNOWN.includes(u.href)) return;
  /* newest version when online, saved copy when not */
  e.respondWith(caches.open(CACHE).then(async c => {
    const big = /\.min\.js$/.test(u.pathname), hit = await c.match(u.href);
    if (big && hit) return hit;
    try {
      const r = await fetch(u.href, { cache: 'no-cache', signal: AbortSignal.timeout(4000) });
      if (r.ok) { await c.put(u.href, r.clone()); return r; }
      return hit || r;
    } catch (err) { if (hit) return hit; throw err; }
  }));
});
