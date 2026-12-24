// Network first, so updates arrive; the saved copy keeps the app working offline.
const CACHE = 'maisy-dae', FILES = ['./', 'manifest.webmanifest', 'icon-192.png', 'icon-180.png']
addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => skipWaiting())))
addEventListener('activate', e => e.waitUntil(clients.claim()))
addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return
  const saved = () => caches.match(e.request.mode === 'navigate' ? './' : e.request)
  e.respondWith((async () => {
    try {
      const r = await fetch(e.request, { signal: AbortSignal.timeout(4000) })
      if (!r.ok) return (await saved()) ?? r
      const copy = r.clone()
      e.waitUntil(caches.open(CACHE).then(c => c.put(e.request.mode === 'navigate' ? './' : e.request, copy)))
      return r
    } catch { return (await saved()) ?? Response.error() }
  })())
})
