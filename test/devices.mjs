// Updating from the first published version, two devices sharing one shop, and a notification. Needs Playwright.
import assert from 'node:assert/strict'
import { execSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { build } from 'esbuild'
import { Miniflare } from 'miniflare'
const { chromium } = createRequire(import.meta.url)('playwright')
const APP = 'http://localhost:4197', SERVER = 'http://localhost:4198', FIRST = 'bf50035a9037686275233ff84ac830ae07c08ca7', shots = process.env.SHOTS, OUT = 'dist-test'

const mf = new Miniflare({
  modules: true, compatibilityDate: '2026-08-01', port: 4198, bindings: { ORIGINS: APP, SETUP_HASH: createHash('sha256').update('DAISY1234567').digest('hex') }, durableObjects: { SHOP: { className: 'Shop', useSQLite: true } },
  script: (await build({ entryPoints: ['server/worker.ts'], bundle: true, write: false, format: 'esm', external: ['cloudflare:workers'] })).outputFiles[0].text,
})
await mf.ready
execSync('node build.mjs', { env: { ...process.env, MAISY_SERVER: SERVER, MAISY_OUT: OUT } })
const old = mkdtempSync(`${tmpdir()}/first-`)
execSync(`git archive ${FIRST} | tar -x -C ${old}`)
let from = old, stall = false
const TYPES = { html: 'text/html', js: 'text/javascript', png: 'image/png', webmanifest: 'application/manifest+json', json: 'application/json' }
const web = createServer((q, r) => {
  const f = new URL(q.url, APP).pathname.slice(1) || 'index.html'
  try { const b = readFileSync(`${from}/${f}`); r.writeHead(200, { 'content-type': TYPES[f.split('.').pop()] }); if (stall && f === 'index.html') { r.write(b.subarray(0, 2000)); setTimeout(() => r.end(b.subarray(2000)), 9000) } else r.end(b) } catch { r.writeHead(404).end() }
}).listen(4197)

const browser = await chromium.launch({ channel: 'chromium' }), problems = []
const open = async viewport => {
  const c = await browser.newContext({ viewport, permissions: ['notifications'] }), p = await c.newPage()
  p.on('console', m => { if (m.type() === 'error') problems.push(m.text()) }); p.on('pageerror', e => problems.push(String(e)))
  await p.goto(APP)
  return p
}
const tap = (p, n, role = 'button') => p.getByRole(role, { name: n, exact: true }).first().click()
const see = (p, t) => p.getByText(t).first().waitFor({ timeout: 8000 })
const visit = async (p, h) => { await p.evaluate(h => { location.hash = h }, h); await p.waitForTimeout(100) }
const shot = async (p, n) => { assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'sideways scrolling: ' + n); if (shots) await p.screenshot({ path: `${shots}/dev-${n}.png`, fullPage: true }) }

// 1. A real book in the first version, then the update
const a = await open({ width: 390, height: 844 })
await tap(a, 'Start my book'); await tap(a, 'Book', 'link'); await tap(a, 'Add a new client', 'link')
await a.getByLabel('First name').fill('Dana'); await a.getByLabel('Mobile phone').fill('5555550101'); await tap(a, 'Save and add their pet')
await a.getByLabel('Name', { exact: true }).fill('Bella'); await tap(a, 'Save and book')
await a.getByLabel('Full groom').check(); await tap(a, 'Tomorrow'); await a.getByLabel('Or type a time').fill('10:00'); await tap(a, 'Book Bella'); await see(a, 'Booked Bella')
from = OUT
await a.reload(); await visit(a, '#/clients'); await see(a, 'Dana'); await a.locator('.item').click(); await a.locator('.item').click(); await see(a, '10:00 AM')
await visit(a, '#/settings'); await see(a, 'Only this device')
console.log('update from the first version: data kept')

// 2. The next update announces itself, and data stays
const v = readFileSync(OUT + '/version.json', 'utf8')
writeFileSync(OUT + '/version.json', '{"build":"next"}'); await a.reload(); await see(a, 'A new version is ready'); await shot(a, 'update')
writeFileSync(OUT + '/version.json', v); await Promise.all([a.waitForEvent('load'), tap(a, 'Update')]); await visit(a, '#/clients'); await see(a, 'Dana')
assert.equal(await a.getByText('A new version is ready').count(), 0)
await visit(a, '#/settings/backup'); await see(a, 'Go back to'); await shot(a, 'backup')
console.log('update notice: works, data kept')

// 2b. A signal that starts, then stalls: the saved copy opens
await a.waitForTimeout(1500); stall = true; const t0 = Date.now(); await a.goto(APP); await a.getByRole('heading', { name: 'Today' }).waitFor({ timeout: 7000 }); stall = false
console.log(`weak signal: opened from the saved copy in ${((Date.now() - t0) / 1000).toFixed(1)}s`)

// 3. Set up on one device, join on another
await visit(a, '#/settings/devices'); await tap(a, 'Set up my shop'); await a.getByLabel('Setup code').fill('daisy-1234-567')
await a.getByLabel('Choose a shop password').fill('three random words'); await a.getByLabel('Type it again').fill('three random word'); await a.getByRole('button', { name: 'Set up my shop' }).last().click(); await see(a, "don't match"); await shot(a, 'setup')
await a.getByLabel('Type it again').fill('three random words'); await a.getByRole('button', { name: 'Set up my shop' }).last().click(); await see(a, 'Up to date')
const b = await open({ width: 1280, height: 850 })
await tap(b, 'Join my shop from another device'); await b.getByLabel('Shop password').fill('wrong password'); await tap(b, 'Join my shop'); await see(b, "password isn't right"); await shot(b, 'join')
await b.getByLabel('Shop password').fill('three random words'); await tap(b, 'Join my shop'); await see(b, 'Connected'); await visit(b, '#/clients'); await see(b, 'Dana')
await visit(b, '#/client/new'); await b.getByLabel('First name').fill('Sam'); await b.getByLabel('Mobile phone').fill('5555550102'); await tap(b, 'Save and add their pet'); await see(b, 'New pet')
await visit(a, '#/clients'); await a.waitForTimeout(2500); await a.evaluate(() => dispatchEvent(new Event('online'))); await see(a, 'Sam')
await visit(a, '#/settings/devices'); await see(a, 'Last used'); await shot(a, 'devices')
console.log('two devices: both see each other\'s changes')

// 4. Offline changes wait, then arrive
await b.context().setOffline(true); await visit(b, '#/client/new'); await b.getByLabel('First name').fill('Lee'); await b.getByLabel('Mobile phone').fill('5555550103'); await tap(b, 'Save and add their pet'); await see(b, 'New pet'); await visit(b, '#/settings'); await see(b, 'Offline')
await b.context().setOffline(false); await see(b, 'Up to date'); await visit(a, '#/clients'); await a.evaluate(() => dispatchEvent(new Event('online'))); await see(a, 'Lee')
console.log('offline changes: sent once back online')

// 4a. One edits a pet while the other adds a safety warning: both survive
await visit(a, '#/clients'); await a.getByText('Dana').click(); await a.locator('a.item[href^="#/pet/"]').click(); await a.getByRole('heading', { name: 'Bella' }).waitFor(); await tap(a, 'Edit', 'link'); await a.getByLabel('Breed').fill('Poodle')
await visit(b, '#/clients'); await b.getByText('Dana').click(); await b.locator('a.item[href^="#/pet/"]').click(); await b.getByRole('heading', { name: 'Bella' }).waitFor(); await tap(b, 'Edit', 'link'); await b.getByLabel('Safety warning').fill('BITES'); await tap(b, 'Save pet'); await see(b, 'BITES'); await b.waitForTimeout(2000)
await a.evaluate(() => dispatchEvent(new Event('online'))); await a.waitForTimeout(1000); await tap(a, 'Save pet'); await see(a, 'BITES'); await see(a, 'Poodle')
console.log('two people editing one pet: both changes kept')

// 4a2. A device with its own clients joins: they're set aside, and can be added
const c = await open({ width: 390, height: 844 })
await tap(c, 'Start my book'); await see(c, 'No appointments').catch(() => see(c, 'Usually closed')); await visit(c, '#/client/new'); await c.getByLabel('First name').fill('Eve'); await c.getByLabel('Mobile phone').fill('5555550109'); await tap(c, 'Save and add their pet'); await see(c, 'New pet')
await visit(c, '#/settings/devices'); await tap(c, 'Join my shop'); await see(c, 'will be replaced'); await c.getByLabel('Shop password').fill('three random words'); await c.getByRole('button', { name: 'Join my shop' }).last().click(); await see(c, 'Connected')
await visit(c, '#/settings/backup'); await see(c, "This device's earlier book"); assert.equal(await c.getByText('Go back to').count(), 0); await shot(c, 'before-join')
await tap(c, 'Add them to my shop'); await see(c, 'Added 1 client'); await visit(c, '#/clients'); await see(c, 'Eve'); await see(c, 'Dana'); await c.close()
console.log('joining with clients of its own: set aside, then added safely')

// 4a3. Sample data: clearing it keeps a real client added on top
const e = await open({ width: 390, height: 844 })
await tap(e, 'Look around with sample data'); await see(e, 'Sample data'); await visit(e, '#/client/new'); await e.getByLabel('First name').fill('Real'); await e.getByLabel('Mobile phone').fill('5555550120'); await tap(e, 'Save and add their pet'); await see(e, 'New pet')
await tap(e, 'Clear it'); await see(e, 'The 1 client you added stays'); await shot(e, 'clear-sample'); await tap(e, 'Clear sample data'); await e.getByRole('heading', { name: 'Today' }).waitFor(); await e.waitForTimeout(300); await visit(e, '#/clients'); await see(e, 'Real'); assert.equal(await e.locator('.item').count(), 1); await e.close()
console.log('clearing sample data: the real client stays')

// 4a4. The computer leaves, books a visit on its own, and comes back
await visit(b, '#/settings/devices'); await tap(b, 'Stop syncing this device'); await b.locator('.confirm').getByRole('button', { name: 'Stop syncing' }).click(); await see(b, 'Only this device')
await visit(b, '#/client/new'); await b.getByLabel('First name').fill('Away'); await b.getByLabel('Mobile phone').fill('5555550121'); await tap(b, 'Save and add their pet'); await see(b, 'New pet')
await visit(b, '#/settings/devices'); await tap(b, 'Join my shop'); await see(b, 'changes made here since then are added'); await b.getByLabel('Shop password').fill('three random words'); await b.getByRole('button', { name: 'Join my shop' }).last().click(); await see(b, 'Connected')
await visit(a, '#/clients'); await a.evaluate(() => dispatchEvent(new Event('online'))); await see(a, 'Away'); await visit(b, '#/clients'); await see(b, 'Dana'); await see(b, 'Away')
console.log('leaving and coming back: changes kept')

// 4a5. A repeating booking reaches the other device whole
await visit(b, '#/clients'); await b.getByText('Dana').click(); await b.locator('a.item[href^="#/pet/"]').click(); await tap(b, 'Book Bella', 'link'); await b.getByLabel('Full groom').check(); await b.getByLabel('Or type a time').fill('15:00'); await tap(b, 'Tomorrow'); await b.getByLabel('Or type a time').fill('15:00')
await b.getByText('Repeat this visit').click(); await b.getByLabel('How many visits').fill('3'); await tap(b, 'Book 3 visits'); await see(b, 'Visit 1 of 3'); const first = await b.evaluate(() => location.hash)
await b.waitForTimeout(2000); await a.evaluate(() => dispatchEvent(new Event('online'))); await a.waitForTimeout(1200); await visit(a, first); await see(a, 'Visit 1 of 3')
console.log('repeating booking: all visits on both devices')

// 4b. The calendar link
await visit(a, '#/settings/calendar'); await shot(a, 'calendar-off'); await tap(a, 'Make my calendar link'); await see(a, 'Add to Apple Calendar'); await shot(a, 'calendar')
const link = await a.getByRole('link', { name: 'Add to Apple Calendar' }).getAttribute('href')
assert.match(link, /^webcal:\/\/localhost:4198\/calendar\/[\w-]{43}\.ics$/)
assert.match(await (await fetch(link.replace('webcal', 'http'))).text(), /SUMMARY:Bella: Full groom/)
assert.ok((await a.getByRole('link', { name: 'Add to Google Calendar' }).getAttribute('href')).endsWith(encodeURIComponent(link)))
await tap(a, 'Turn off'); await a.locator('.confirm').getByRole('button', { name: 'Turn off' }).click(); await see(a, 'Calendar link is off')
assert.equal((await fetch(link.replace('webcal', 'http'))).status, 404)
console.log('calendar link: shows the appointment, and turns off')

// 5. A notification, locked with the shop's key and read by the service worker
await visit(a, '#/settings/notifications'); await see(a, 'Turn on notifications'); await shot(a, 'notifications')
const cdp = await a.context().newCDPSession(a), data = await a.evaluate(async () => {
  const conn = await new Promise(ok => { const r = indexedDB.open('maisy-dae-grooming'); r.onsuccess = () => { const q = r.result.transaction('data').objectStore('data').get('conn'); q.onsuccess = () => { r.result.close(); ok(q.result) } } })
  const un = s => Uint8Array.from(atob(s), c => c.charCodeAt(0)), iv = crypto.getRandomValues(new Uint8Array(12)), e = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', un(conn.key), 'AES-GCM', false, ['encrypt'])
  const c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: e.encode('alert') }, key, e.encode(JSON.stringify({ title: '2 texts to send', body: 'Bella: Reminder', url: '#/texts', count: 2 }))))
  return btoa(String.fromCharCode(...iv, ...c))
})
let id; cdp.on('ServiceWorker.workerRegistrationUpdated', e => { id = e.registrations.at(-1)?.registrationId ?? id }); await cdp.send('ServiceWorker.enable'); await a.waitForTimeout(400)
for (const d of [data, 'garbage']) await cdp.send('ServiceWorker.deliverPushMessage', { origin: APP, registrationId: id, data: d })
await a.waitForTimeout(800)
const shown = await a.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map(n => [n.title, n.body]))
assert.deepEqual(shown.sort(), [['2 texts to send', 'Bella: Reminder'], ['Maisy Dae Grooming', "Open the app to see what's next."]])
console.log('notification: shown with the right words')

assert.deepEqual(problems.filter(x => !/ERR_INTERNET_DISCONNECTED|Failed to fetch|status of 40[39]/.test(x)), [])
await browser.close(); web.close(); await mf.dispose()
