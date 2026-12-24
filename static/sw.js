// Network first, so updates arrive; the saved copy keeps the app working offline.
const CACHE = 'maisy-dae', FILES = ['./', 'manifest.webmanifest', 'icon-192.png', 'icon-180.png']
addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => skipWaiting())))
addEventListener('activate', e => e.waitUntil(clients.claim()))
addEventListener('fetch', e => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.endsWith('/version.json')) return
  // Only the app's own page is kept as the app; a picture opened by itself isn't.
  const home = new URL(registration.scope).pathname, page = e.request.mode === 'navigate'
  if (page && url.pathname !== home && url.pathname !== home + 'index.html') return
  const saved = () => caches.match(page ? './' : e.request)
  // The whole answer is read before it's used: on a weak signal it can start well and then stall.
  const fresh = fetch(page ? url.href : e.request, { cache: 'no-cache' }).then(async r => {
    const answer = new Response(await r.blob(), { status: r.status, headers: r.headers })
    if (r.ok && (!page || r.headers.get('content-type')?.includes('text/html'))) await (await caches.open(CACHE)).put(page ? './' : e.request, answer.clone())
    return answer
  })
  // Even if the saved copy is shown first, the download carries on, ready for next time.
  e.waitUntil(fresh.catch(() => {}))
  e.respondWith((async () => {
    const slow = new Promise(ok => setTimeout(ok, 4000))
    const first = await Promise.race([fresh.catch(() => null), slow])
    if (first?.ok) return first
    return (await saved()) ?? first ?? fresh
  })())
})

// Notifications arrive locked with the shop's key, which only the shop's own devices have.
const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0))
const shopKey = () => new Promise((ok, no) => {
  const r = indexedDB.open('maisy-dae-grooming')
  // Never create the database here: the app must do that, in its own shape.
  r.onupgradeneeded = () => r.transaction.abort()
  r.onerror = () => no(r.error)
  r.onsuccess = () => {
    const q = r.result.transaction('data').objectStore('data').get('conn')
    q.onsuccess = () => { r.result.close(); q.result ? ok(q.result.key) : no(new Error('not connected')) }
    q.onerror = () => no(q.error)
  }
})
async function read(data) {
  const b = bytes(data), key = await crypto.subtle.importKey('raw', bytes(await shopKey()), 'AES-GCM', false, ['decrypt'])
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12), additionalData: new TextEncoder().encode('alert') }, key, b.slice(12))))
}
addEventListener('push', e => e.waitUntil((async () => {
  let a
  try { a = await read(e.data.text()) } catch { a = { title: 'Maisy Dae Grooming', body: "Open the app to see what's next.", url: '#/' } }
  if (a.count) await navigator.setAppBadge?.(a.count).catch(() => {})
  // Phones withdraw permission if a push shows nothing, so something is always shown.
  await registration.showNotification(a.title, { body: a.body, icon: 'icon-192.png', tag: a.url, renotify: true, data: a.url })
})()))
addEventListener('notificationclick', e => {
  e.notification.close()
  const url = new URL(e.notification.data || '#/', registration.scope).href
  e.waitUntil((async () => {
    const [open] = await clients.matchAll({ type: 'window', includeUncontrolled: true })
    if (!open) return clients.openWindow(url)
    await open.focus()
    open.postMessage({ go: e.notification.data || '#/' })
  })())
})
