import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { createECDH, createHash, randomBytes } from 'node:crypto'
import { build } from 'esbuild'
import * as ece from 'http_ece'
import { Miniflare } from 'miniflare'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { open } from '../src/crypto'
import { alertsFor } from '../src/logic/alerts'
import { move, setStatus } from '../src/logic/booking'
import { deleteClient, saveClient, VERSION } from '../src/logic/state'
import { sampleState } from '../src/logic/sample'
import { openStore } from '../src/store'
import { createSync } from '../src/sync'
import { bookAt, NOW, seed } from './helpers'

const ORIGIN = 'https://mward1111.github.io', PIC = 'data:image/jpeg;base64,/9j/4AAQ', PASSWORD = 'three random words'
const code = (await build({ entryPoints: ['server/worker.ts'], bundle: true, write: false, format: 'esm', external: ['cloudflare:workers'] })).outputFiles[0].text
let mf: Miniflare, server: string, pushed: { url: string; headers: Headers; body: Buffer }[], pushStatus = 201
async function start() {
  pushed = []; pushStatus = 201
  mf = new Miniflare({
    modules: true, script: code, compatibilityDate: '2026-08-01', bindings: { ORIGINS: ORIGIN, SETUP_HASH: createHash('sha256').update('DAISY1234567').digest('hex') },
    durableObjects: { SHOP: { className: 'Shop', useSQLite: true } },
    outboundService: async (r: any) => { pushed.push({ url: r.url, headers: r.headers, body: Buffer.from(await r.arrayBuffer()) }); return new Response(null, { status: pushStatus }) },
  } as any)
  server = String(await mf.ready).replace(/\/$/, '')
}
beforeEach(start)
afterEach(() => mf.dispose())

async function device(filled = false) {
  globalThis.indexedDB = new IDBFactory()
  const store = await openStore(), x = seed()
  if (filled) { x.bella.photo = 'p1'; x.s.ready = true; await store.replace({ state: x.s, photos: { p1: PIC } }) }
  return { store, sync: await createSync(store, server, { rounds: 1000, now: () => new Date() }), ...x }
}
const names = (d: { store: { state: { clients: { firstName: string }[] } } }) => d.store.state.clients.map(c => c.firstName).sort()
const eve = { firstName: 'Eve', lastName: '', phone: '5552340000', notes: '', prefersCall: false, noPromos: false }
const post = (path: string, body: unknown, token = '') => fetch(server + path, { method: 'POST', body: JSON.stringify(body), headers: { authorization: `Bearer ${token}` } })

async function pair() {
  const a = await device(true), b = await device()
  await a.sync.setup('daisy-1234 567', PASSWORD, 'Phone')
  await b.sync.join(PASSWORD, 'iPad')
  return { a, b }
}

test('a second device gets the whole book, and changes go both ways', async () => {
  const { a, b } = await pair()
  expect(names(b)).toEqual(['Dana', 'Sam'])
  expect(b.store.state.settings.shopName).toBe('Paws')
  expect(b.store.state.services.map(x => x.name)).toEqual(['Full groom', 'Nail trim'])
  expect(await b.sync.photo('p1')).toBe(PIC)
  await b.store.update(s => saveClient(s, eve)); await b.sync.run(); await a.sync.run()
  expect(names(a)).toEqual(['Dana', 'Eve', 'Sam'])
  await a.store.update(s => deleteClient(s, a.dana.id)); await a.sync.run(); await b.sync.run()
  expect(names(b)).toEqual(['Eve', 'Sam'])
  expect(a.sync.status.state).toBe('ok')
})
test('both change things at once', async () => {
  const { a, b } = await pair()
  await a.store.update(s => { s.pets.find(p => p.id === a.max.id)!.alert = 'Bites' }); await b.store.update(s => { s.pets.find(p => p.id === a.max.id)!.notes = 'Shy' })
  await Promise.all([a.sync.run(), b.sync.run()]); await a.sync.run(); await b.sync.run()
  for (const d of [a, b]) expect(d.store.state.pets.find(p => p.id === a.max.id)).toMatchObject({ alert: 'Bites', notes: 'Shy' })
})
test('changes made offline wait, then go', async () => {
  const { a, b } = await pair(), real = globalThis.fetch
  globalThis.fetch = () => Promise.reject(new TypeError('offline'))
  await a.store.update(s => saveClient(s, eve)); await a.sync.run()
  expect(a.sync.status.state).toBe('offline')
  globalThis.fetch = real
  await a.sync.run(); await b.sync.run()
  expect(names(b)).toContain('Eve')
})
test('a lost reply does not duplicate or undo anything', async () => {
  const { a, b } = await pair(), real = globalThis.fetch
  globalThis.fetch = async (...x) => { await real(...x); throw new TypeError('lost') }
  await a.store.update(s => saveClient(s, eve)); await a.sync.run()
  globalThis.fetch = real
  await a.store.update(s => { s.clients.find(c => c.firstName === 'Eve')!.notes = 'Later' })
  await a.sync.run(); await b.sync.run()
  expect(b.store.state.clients.filter(c => c.firstName === 'Eve')).toEqual([expect.objectContaining({ notes: 'Later' })])
})
test('a big book arrives complete', async () => {
  const { a, b } = await pair()
  await a.store.update(s => { for (let i = 0; i < 1500; i++) saveClient(s, { ...eve, firstName: `C${i}`, phone: String(6000000000 + i) }) })
  await a.sync.run(); await b.sync.run()
  expect(b.store.state.clients).toHaveLength(1502)
}, 30_000)
test('a very big first sync finishes, and an idle one is cheap', async () => {
  const a = await device(true)
  await a.store.update(s => { for (let i = 0; i < 9000; i++) s.texts.push({ key: `booked:${i}:0`, kind: 'booked', clientId: a.dana.id, petId: a.bella.id, body: 'Hi', at: '2026-01-01T10:00', outcome: 'sent' }) })
  await a.sync.setup('DAISY1234567', PASSWORD, 'Phone')
  expect(a.sync.status.state).toBe('ok')
  const b = await device(); await b.sync.join(PASSWORD, 'iPad')
  expect(b.store.state.texts).toHaveLength(9000)
  let calls = 0; const real = globalThis.fetch
  globalThis.fetch = (u, i) => { calls++; return real(u, i) }
  await a.sync.run(); globalThis.fetch = real
  expect(calls).toBe(1)
}, 40_000)
test('the server never sees a name, number or the password', async () => {
  const bodies: string[] = [], real = globalThis.fetch
  globalThis.fetch = (u, i) => { bodies.push(String(u) + String(i?.body ?? '')); return real(u, i) }
  await pair()
  globalThis.fetch = real
  for (const secret of ['Dana', '5552345678', 'Bella', PASSWORD, PIC]) expect(bodies.some(b => b.includes(secret)), secret).toBe(false)
})
test('strangers are kept out', async () => {
  const x = await device(true)
  await expect(x.sync.setup('WRONG', PASSWORD, 'x')).rejects.toThrow("code isn't right")
  await expect(x.sync.setup('DAISY1234567', 'short', 'x')).rejects.toThrow('10 characters')
  await x.sync.setup('DAISY1234567', PASSWORD, 'Phone')
  const y = await device()
  await expect(y.sync.setup('DAISY1234567', PASSWORD, 'y')).rejects.toThrow('already set up')
  await expect(y.sync.join('not the password', 'y')).rejects.toThrow("password isn't right")
  expect(y.store.state.services.length).toBe(7) // a failed join changes nothing
  for (const [m, p] of [['POST', '/sync'], ['GET', '/devices'], ['GET', '/photo/p1'], ['PUT', '/alerts'], ['POST', '/password']]) expect((await fetch(server + p, { method: m, ...(m !== 'GET' && { body: '{}' }) })).status, p).toBe(401)
  for (let i = 0; i < 10; i++) await post('/join', { auth: 'guess' })
  await expect(y.sync.join(PASSWORD, 'y')).rejects.toThrow('Wait 15 minutes')
  const other = await fetch(server + '/shop', { headers: { origin: 'https://evil.example' } })
  expect(other.headers.get('access-control-allow-origin')).toBeNull()
})
test('a join cut off halfway never overwrites the shop', async () => {
  const a = await device(true), b = await device(), real = globalThis.fetch
  await a.sync.setup('DAISY1234567', PASSWORD, 'Phone')
  let calls = 0
  globalThis.fetch = (u, i) => String(u).endsWith('/sync') && ++calls === 2 ? Promise.reject(new TypeError('cut')) : real(u, i)
  await expect(b.sync.join(PASSWORD, 'iPad')).rejects.toThrow("Can't reach")
  globalThis.fetch = real
  await b.sync.run(); await a.sync.run()
  for (const d of [a, b]) { expect(names(d)).toEqual(['Dana', 'Sam']); expect(d.store.state.settings.shopName).toBe('Paws'); expect(d.store.state.services).toHaveLength(2) }
})
test('setup cut off halfway: joining from the same device keeps its book', async () => {
  const a = await device(true), real = globalThis.fetch
  globalThis.fetch = async (u, i) => { const r = await real(u, i); if (String(u).endsWith('/setup')) throw new TypeError('cut'); return r }
  await expect(a.sync.setup('DAISY1234567', PASSWORD, 'Phone')).rejects.toThrow("Can't reach")
  globalThis.fetch = real
  await a.sync.join(PASSWORD, 'Phone')
  expect(names(a)).toEqual(['Dana', 'Sam'])
  const b = await device(); await b.sync.join(PASSWORD, 'iPad')
  expect(names(b)).toEqual(['Dana', 'Sam'])
})
test('what was on a device before joining is kept, but can never replace the shop', async () => {
  const a = await device(true); await a.sync.setup('DAISY1234567', PASSWORD, 'Phone')
  const b = await device(); await b.store.update(s => { const c = saveClient(s, eve); s.pets.push({ ...a.bella, id: 5, clientId: c.id, photo: 'mine' }) }, { id: 'mine', data: PIC })
  await b.store.keepCopy('2026-12-01')
  await b.sync.join(PASSWORD, 'iPad')
  expect(names(b)).toEqual(['Dana', 'Sam'])
  expect(await b.store.copies()).toEqual([])
  const [before] = await b.store.asides()
  expect(before.state.clients[0].firstName).toBe('Eve')
  expect(before.photos).toEqual({ mine: PIC })
})
test('risky copies left by the earlier version are set aside once', async () => {
  const { a, b } = await pair(), foreign = (await device()).store.state
  saveClient(foreign, eve)
  await b.store.set('copy:2026-12-24', foreign); await b.store.set('copy:2026-12-25', structuredClone(b.store.state)); await b.store.set('copies-checked', undefined)
  await b.store.checkCopies()
  expect(await b.store.copies()).toEqual(['2026-12-25'])
  expect((await b.store.asides())[0].state.clients[0].firstName).toBe('Eve')
  expect(names(a)).toEqual(['Dana', 'Sam'])
})
test('a device that comes back to its shop brings its changes, whether it left or was signed out', async () => {
  for (const how of ['left', 'signed out']) {
    const { a, b } = await pair()
    if (how === 'left') await b.sync.leave(); else { await a.sync.removeDevice((await a.sync.devices()).find(d => !d.me)!.id); await b.sync.run() }
    await b.store.update(s => { bookAt(s, a.max.id, '2027-01-12 10:00'); s.pets.find(p => p.id === a.max.id)!.notes = 'Shy' })
    await a.store.update(s => saveClient(s, eve)); await a.sync.run()
    await b.sync.join(PASSWORD, 'iPad'); await a.sync.run()
    for (const d of [a, b]) {
      expect(names(d), how).toEqual(['Dana', 'Eve', 'Sam']); expect(d.store.state.appts, how).toHaveLength(1)
      expect(d.store.state.pets.find(p => p.id === a.max.id)!.notes, how).toBe('Shy')
    }
    expect(await b.store.asides()).toEqual([]); await mf.dispose(); await start()
  }
})
test('nothing done while away can delete the shop\'s clients', async () => {
  const { a, b } = await pair(); await b.store.keepCopy('2027-01-01')
  await a.store.update(s => saveClient(s, eve)); await a.sync.run(); await b.sync.run()
  await b.sync.leave(); await b.store.restoreCopy('2027-01-01')
  await b.sync.join(PASSWORD, 'iPad'); await a.sync.run()
  expect(names(a)).toEqual(['Dana', 'Eve', 'Sam']); expect(names(b)).toEqual(['Dana', 'Eve', 'Sam'])
  await b.sync.leave(); await b.store.update(s => { for (const c of [...s.clients]) deleteClient(s, c.id) })
  await b.sync.join(PASSWORD, 'iPad'); await a.sync.run()
  expect(names(a)).toEqual(['Dana', 'Eve', 'Sam']); expect(names(b)).toEqual(['Dana', 'Eve', 'Sam'])
})
test('a signed-out device that goes back cannot move the shop\'s visits', async () => {
  const { a, b } = await pair()
  const v = await a.store.update(s => bookAt(s, a.max.id, '2027-01-12 10:00')); await a.sync.run(); await b.sync.run(); await b.store.keepCopy('2027-01-01')
  await a.store.update(s => { move(s, v.id, { date: '2027-01-14', time: '11:00', minutes: 60, tell: true }, NOW) }); await a.sync.run(); await b.sync.run()
  await a.sync.removeDevice((await a.sync.devices()).find(d => !d.me)!.id); await b.sync.run()
  await b.store.restoreCopy('2027-01-01'); await b.sync.join(PASSWORD, 'iPad'); await a.sync.run()
  for (const d of [a, b]) expect(d.store.state.appts.map(x => x.start)).toEqual(['2027-01-14T11:00'])
})
test('leaving, starting over, then coming back cannot wipe the shop', async () => {
  const { a, b } = await pair()
  await b.sync.leave(); const other = seed().s; other.clients = []; other.pets = []; saveClient(other, eve)
  await b.store.restore({ state: other, photos: {} })
  await b.sync.join(PASSWORD, 'iPad'); await a.sync.run()
  expect(names(a)).toEqual(['Dana', 'Sam']); expect(names(b)).toEqual(['Dana', 'Sam'])
  expect((await b.store.asides()).map(x => x.state.clients[0].firstName)).toEqual(['Eve'])
})
test('undoing a change whose reply was lost really undoes it', async () => {
  const { a, b } = await pair(), real = globalThis.fetch
  const lost = async (work: (s: any) => void) => { globalThis.fetch = async (...x) => { await real(...x); throw new TypeError('lost') }; await a.store.update(work); await a.sync.run(); globalThis.fetch = real }
  await lost(s => { s.pets.find((p: any) => p.id === a.max.id).notes = 'Oops'; saveClient(s, eve) })
  await a.store.update(s => { s.pets.find(p => p.id === a.max.id)!.notes = ''; deleteClient(s, s.clients.find(c => c.firstName === 'Eve')!.id) })
  await a.sync.run(); await b.sync.run()
  for (const d of [a, b]) { expect(names(d)).toEqual(['Dana', 'Sam']); expect(d.store.state.pets.find(p => p.id === a.max.id)!.notes).toBe('') }
})
test('a photo the server lost is sent again', async () => {
  const { a, b } = await pair(), { token } = await a.store.get('conn')
  await fetch(server + '/photo/p1', { method: 'DELETE', headers: { authorization: `Bearer ${token}` } })
  const again = await createSync(a.store, server, { rounds: 1000, now: () => new Date() }); await again.run()
  expect(await b.sync.photo('p1')).toBe(PIC)
})
test('joining after a cut-off setup keeps the services, even with no clients yet', async () => {
  const a = await device(), real = globalThis.fetch
  await a.store.update(s => { s.settings.shopName = 'Paws'; s.ready = true })
  globalThis.fetch = async (u, i) => { const r = await real(u, i); if (String(u).endsWith('/setup')) throw new TypeError('cut'); return r }
  await a.sync.setup('DAISY1234567', PASSWORD, 'Phone').catch(() => {}); globalThis.fetch = real
  await a.sync.join(PASSWORD, 'Phone')
  expect(a.store.state.services).toHaveLength(7); expect(a.store.state.settings.shopName).toBe('Paws')
})
test('joining from sample data keeps real clients aside, without the made-up ones', async () => {
  const a = await device(true); await a.sync.setup('DAISY1234567', PASSWORD, 'Phone')
  const b = await device(); await b.store.replace({ state: sampleState(new Date()), photos: {} }); await b.store.update(s => saveClient(s, eve))
  await b.sync.join(PASSWORD, 'iPad')
  expect(names(b)).toEqual(['Dana', 'Sam']); expect((await b.store.asides()).map(x => x.state.clients.map(c => c.firstName))).toEqual([['Eve']])
})
test('going back can be undone, and keeps photos that were changed since', async () => {
  const { a, b } = await pair()
  await a.store.keepCopy('2027-01-01')
  await a.store.update(s => { s.pets.find(p => p.name === 'Bella')!.photo = 'p2' }, { id: 'p2', data: PIC + 'AAAA' }); await a.sync.run()
  await a.store.restoreCopy('2027-01-01'); await a.sync.run()
  expect(a.store.state.pets.find(p => p.name === 'Bella')!.photo).toBe('p1')
  expect(await a.sync.photo('p1')).toBe(PIC)
  await b.sync.run(); expect(await b.sync.photo('p1')).toBe(PIC)
  await a.store.undoRestore(); await a.sync.run()
  expect(await a.sync.photo('p2')).toBe(PIC + 'AAAA')
  await b.sync.run(); expect(b.store.state.pets.find(p => p.name === 'Bella')!.photo).toBe('p2')
})
test('downloading photos does not rewrite the book', async () => {
  const { b } = await pair(), before = b.store.state
  let redraws = 0; b.store.subscribe(() => { redraws++ })
  expect(await b.sync.photo('p1')).toBe(PIC)
  expect(b.store.state).toBe(before); expect(redraws).toBe(0)
})
test('a client deleted on one device stays deleted, whatever another was doing', async () => {
  const { a, b } = await pair()
  await b.store.update(s => { s.clients[0].notes = 'Called' })
  await a.store.update(s => deleteClient(s, a.dana.id)); await a.sync.run()
  await b.sync.run(); await a.sync.run()
  expect(names(a)).toEqual(['Sam']); expect(names(b)).toEqual(['Sam'])
})
test('removing a device and changing the password', async () => {
  const { a, b } = await pair()
  const list = await a.sync.devices()
  expect(list.map(d => [d.name, d.me])).toEqual([['Phone', true], ['iPad', false]])
  await a.sync.removeDevice(list[1].id); await b.sync.run()
  expect(b.sync.status.state).toBe('signed-out')
  expect(names(b)).toEqual(['Dana', 'Sam']) // its own copy is untouched
  await a.sync.changePassword('another long password')
  await expect(b.sync.join(PASSWORD, 'iPad')).rejects.toThrow("isn't right")
  await b.sync.join('another long password', 'iPad')
  expect(names(b)).toEqual(['Dana', 'Sam'])
})
test('an app that is behind stops syncing instead of damaging newer data', async () => {
  const { a } = await pair(), { token } = await a.store.get('conn')
  expect((await post('/sync', { version: VERSION + 1, since: 0, changes: [] }, token)).status).toBe(200)
  await a.sync.run()
  expect(a.sync.status.state).toBe('update')
})

test('the calendar link shows appointments, follows changes, and can be shut off', async () => {
  const { a, b } = await pair(), day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10)
  const visit = await a.store.update(s => bookAt(s, a.max.id, `${day} 12:00`, 60, { now: new Date() }))
  await a.sync.startCalendar(false)
  const link = a.sync.calendarLink()!
  expect(link).toMatch(/^http:\/\/.+\/calendar\/[\w-]{43}\.ics$/)
  const read = async (u: string) => { const r = await fetch(u); return { status: r.status, type: r.headers.get('content-type'), text: await r.text() } }
  expect(await read(link)).toMatchObject({ status: 200, type: expect.stringContaining('text/calendar'), text: expect.stringContaining('Max: Full groom') })
  await b.sync.run()
  expect(b.sync.calendarLink()).toBe(link)
  await b.store.update(s => setStatus(s, visit.id, 'cancelled', new Date())); await b.sync.run()
  expect((await read(link)).text).not.toContain('Max')
  for (const bad of ['/calendar/' + 'A'.repeat(43) + '.ics', '/calendar/', '/calendar/x.ics']) expect((await read(server + bad)).status).toBe(404)
  await a.sync.run(); await a.sync.startCalendar(true) // a new link shuts off the old one
  expect(a.sync.calendarLink()).not.toBe(link)
  expect((await read(link)).status).toBe(404)
  expect((await read(a.sync.calendarLink()!)).status).toBe(200)
  const last = a.sync.calendarLink()!
  await a.sync.stopCalendar(); await b.sync.run()
  expect((await read(last)).status).toBe(404)
  expect(b.sync.calendarLink()).toBeNull()
})
const got = async (u: string) => { const r = await fetch(u); return { status: r.status, text: await r.text() } }
test('a calendar link that was turned off or replaced can never come back', async () => {
  const { a, b } = await pair(), real = globalThis.fetch
  await a.sync.startCalendar(true); const first = a.sync.calendarLink()!
  await b.sync.run(); await a.store.keepCopy('2027-01-01')
  await a.sync.startCalendar(false); const second = a.sync.calendarLink()!
  await b.store.update(s => saveClient(s, eve)); await b.sync.run()
  expect((await got(first)).status).toBe(404); expect((await got(second)).status).toBe(200)
  await a.store.restoreCopy('2027-01-01'); await a.sync.run() // going back keeps the present link
  expect(a.sync.calendarLink()).toBe(second); expect((await got(first)).status).toBe(404); expect((await got(second)).status).toBe(200)
  // Turned off, but the reply is lost; the other device still has the link in its settings.
  globalThis.fetch = async (u, i) => { const r = await real(u, i); if (i?.method === 'DELETE') throw new TypeError('cut'); return r }
  await a.sync.stopCalendar().catch(() => {}); globalThis.fetch = real
  await b.store.update(s => { s.clients[0].notes = 'x' }); await b.sync.run(); await a.sync.run(); await b.sync.run()
  expect((await got(second)).status).toBe(404)
  expect([a.sync.calendarLink(), b.sync.calendarLink()]).toEqual([null, null])
})
test('making a link while offline changes nothing', async () => {
  const { a } = await pair(), real = globalThis.fetch
  await a.sync.startCalendar(false); const link = a.sync.calendarLink()!
  globalThis.fetch = () => Promise.reject(new TypeError('offline'))
  await expect(a.sync.startCalendar(true)).rejects.toThrow("Can't reach"); globalThis.fetch = real
  await a.sync.run()
  expect(a.sync.calendarLink()).toBe(link); expect((await got(link)).status).toBe(200)
})
test('a photo that will not go through does not hold up alerts or the calendar', async () => {
  const { a } = await pair(), real = globalThis.fetch, day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10)
  await a.sync.startCalendar(false)
  globalThis.fetch = (u, i) => String(u).includes('/photo/') ? Promise.reject(new TypeError('timeout')) : real(u, i)
  await a.store.update(s => { bookAt(s, a.max.id, `${day} 12:00`, 60, { now: new Date() }); s.pets.find(p => p.id === a.max.id)!.photo = 'p7' }, { id: 'p7', data: PIC })
  await a.sync.run(); globalThis.fetch = real
  expect((await got(a.sync.calendarLink()!)).text).toContain('Max: Full groom')
  expect(a.sync.status.state).toBe('ok')
  await a.sync.run(); expect((await createSync((await device()).store, server)).status.state).toBe('off')
  const { token } = await a.store.get('conn')
  expect((await (await fetch(server + '/photos', { headers: { authorization: `Bearer ${token}` } })).json()).ids).toContain('p7')
})
test('a new calendar link whose reply was lost still takes effect everywhere', async () => {
  const { a, b } = await pair(), real = globalThis.fetch
  await a.sync.startCalendar(false); const old = a.sync.calendarLink()!; await b.sync.run()
  globalThis.fetch = async (u, i) => { const r = await real(u, i); if (i?.method === 'PUT' && String(u).endsWith('/calendar')) throw new TypeError('lost'); return r }
  await expect(a.sync.startCalendar(true)).rejects.toThrow("Can't reach"); globalThis.fetch = real
  await a.sync.run(); await b.sync.run()
  expect(a.sync.calendarLink()).not.toBe(old); expect(b.sync.calendarLink()).toBe(a.sync.calendarLink())
  expect((await got(a.sync.calendarLink()!)).status).toBe(200); expect((await got(old)).status).toBe(404)
})
test('a link that stopped working says so', async () => {
  const { a, b } = await pair(), { token } = await a.store.get('conn')
  await a.sync.startCalendar(false); await b.sync.run()
  await fetch(server + '/calendar', { method: 'PUT', body: JSON.stringify({ id: 'a'.repeat(64), data: 'x' }), headers: { authorization: `Bearer ${token}` } })
  await a.store.update(s => { s.settings.shopName = 'Paws 2' }); await a.sync.run()
  expect(a.sync.calendarBroken).toBe(true)
  await a.sync.startCalendar(false); expect(a.sync.calendarBroken).toBe(false)
})
test('a download that stalls counts as offline, and picks up where it stopped', async () => {
  const { a } = await pair(), real = globalThis.fetch
  await a.store.update(s => { for (let i = 0; i < 1500; i++) saveClient(s, { ...eve, notes: 'n'.repeat(900), firstName: `C${i}`, phone: String(6000000000 + i) }) }); await a.sync.run()
  const c = await device(); let pages: number[] = [], stalled = 0
  globalThis.fetch = async (u, i) => {
    const r = await real(u, i)
    if (!String(u).endsWith('/sync')) return r
    const text = await r.text(), n = JSON.parse(text).records?.length ?? 0
    if (pages.length === 2 && !stalled++) return { ok: true, status: 200, headers: r.headers, json: () => Promise.reject(new DOMException('x', 'TimeoutError')) } as any
    pages.push(n); return new Response(text, { status: r.status, headers: r.headers })
  }
  await expect(c.sync.join(PASSWORD, 'Slow')).rejects.toThrow("Can't reach")
  const before = pages.reduce((x, y) => x + y, 0); pages = [0, 0, 0]
  await c.sync.run(); globalThis.fetch = real
  expect(c.store.state.clients).toHaveLength(1502)
  expect(before).toBeGreaterThan(0); expect(pages.reduce((x, y) => x + y, 0)).toBeLessThan(1600)
}, 30_000)
test('a slow connection sends smaller pieces until they fit', async () => {
  const { a, b } = await pair(), real = globalThis.fetch
  await a.store.update(s => { for (let i = 0; i < 900; i++) saveClient(s, { ...eve, notes: 'n'.repeat(400), firstName: `C${i}`, phone: String(6000000000 + i) }) })
  globalThis.fetch = (u, i) => String(i?.body ?? '').length > 200_000 ? Promise.reject(new TypeError('timeout')) : real(u, i)
  for (let i = 0; i < 4; i++) await a.sync.run()
  globalThis.fetch = real
  expect(a.sync.status.state).toBe('ok'); await b.sync.run(); expect(b.store.state.clients).toHaveLength(902)
}, 30_000)
test('notifications arrive on time, encrypted, once, on every device that wants them', async () => {
  const { a, b } = await pair(), ecdh = createECDH('prime256v1'), auth = randomBytes(16)
  ecdh.generateKeys()
  const sub = { endpoint: 'https://web.push.apple.com/abc', keys: { p256dh: ecdh.getPublicKey('base64url'), auth: auth.toString('base64url') } }
  await expect(a.sync.setPush({ ...sub, endpoint: 'https://evil.example/x' })).rejects.toThrow()
  await expect(a.sync.setPush({ ...sub, endpoint: 'https://push.apple.com.evil.example/x' })).rejects.toThrow()
  await a.sync.setPush(sub)
  expect((await a.sync.pushKey()).on).toBe(true)
  expect((await b.sync.pushKey()).on).toBe(false)
  const read = async (i: number) => JSON.parse(await open((await a.store.get('conn')).key, 'alert', ece.decrypt(pushed[i].body, { version: 'aes128gcm', privateKey: ecdh, authSecret: auth.toString('base64url') }).toString()))

  await a.sync.testPush()
  expect(await read(0)).toMatchObject({ title: 'Notifications are on' })
  const h = pushed[0].headers, [, jwt, k] = /^vapid t=(.+), k=(.+)$/.exec(h.get('authorization')!)!
  const claims = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString())
  expect(claims).toMatchObject({ aud: 'https://web.push.apple.com', sub: ORIGIN })
  const pub = await crypto.subtle.importKey('raw', Buffer.from(k, 'base64url'), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
  expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, Buffer.from(jwt.split('.')[2], 'base64url'), Buffer.from(jwt.split('.').slice(0, 2).join('.')))).toBe(true)

  const { token, key } = await a.store.get('conn'), { seal } = await import('../src/crypto')
  const put = async (at: number) => fetch(server + '/alerts', { method: 'PUT', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ alerts: [{ at, data: await seal(key, 'alert', '{"title":"2 texts to send"}') }] }) })
  expect((await put(Date.now() + 700)).status).toBe(200)
  await new Promise(r => setTimeout(r, 2500))
  expect(pushed).toHaveLength(2)
  expect(await read(1)).toEqual({ title: '2 texts to send' })

  pushStatus = 410 // the person deleted the app
  await expect(a.sync.testPush()).rejects.toThrow()
  expect((await a.sync.pushKey()).on).toBe(false)
}, 15_000)
test('real appointments make real alerts', async () => {
  const { a } = await pair(), soon = new Date(Date.now() + 5 * 86_400_000)
  await a.store.update(s => { bookAt(s, a.max.id, `${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, '0')}-${String(soon.getDate()).padStart(2, '0')} 14:00`, 60, { now: new Date() }) })
  expect(alertsFor(a.store.state, new Date()).length).toBeGreaterThan(2)
  await a.sync.run()
  expect(a.sync.status.state).toBe('ok')
})
