import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, expect, test } from 'vitest'
import { openStore } from '../src/store'
import { makeBackup, readBackup } from '../src/logic/backup'
import { Problem, saveClient } from '../src/logic/state'
import { bookAt, NOW, seed } from './helpers'

beforeEach(() => { globalThis.indexedDB = new IDBFactory() })
const dana = { firstName: 'Dana', lastName: '', phone: '5552345678', notes: '', prefersCall: false, noPromos: false }
const PIC = 'data:image/jpeg;base64,/9j/4AAQ'

test('data survives reopening', async () => {
  const a = await openStore()
  expect(a.state.settings.shopName).toBe('Maisy Dae Grooming')
  await a.update(s => saveClient(s, dana))
  expect((await openStore()).state.clients[0].firstName).toBe('Dana')
})
test('two tabs saving at once both keep their change', async () => {
  const a = await openStore(), b = await openStore()
  await Promise.all([a.update(s => saveClient(s, dana)), b.update(s => saveClient(s, { ...dana, firstName: 'Sam', phone: '5552349999' }))])
  expect((await openStore()).state.clients.map(c => c.firstName).sort()).toEqual(['Dana', 'Sam'])
})
test('a double tap books once', async () => {
  const store = await openStore(), x = seed()
  await store.replace({ state: x.s, photos: {} })
  const tap = () => store.update(s => { bookAt(s, x.bella.id, '2027-01-12 10:00') })
  const results = await Promise.allSettled([tap(), tap()])
  expect(results.map(r => r.status)).toEqual(['fulfilled', 'rejected'])
  expect(store.state.appts).toHaveLength(1)
})
test('a failed change leaves everything as it was', async () => {
  const store = await openStore()
  await expect(store.update(s => { s.clients.push({ ...dana, id: 1 }); throw new Problem('no') })).rejects.toThrow('no')
  expect(store.state.clients).toEqual([])
  expect((await openStore()).state.clients).toEqual([])
})
test('backup and restore, photo included', async () => {
  const store = await openStore(), x = seed()
  x.bella.photo = 'p1'
  await store.replace({ state: x.s, photos: { p1: PIC } })
  const file = makeBackup(store.state, await store.photos(), NOW)
  globalThis.indexedDB = new IDBFactory()
  const fresh = await openStore()
  await fresh.replace(readBackup(file))
  expect(fresh.state.pets.find(p => p.name === 'Bella')!.photo).toBe('p1')
  expect(await fresh.photo('p1')).toBe(PIC)
  expect((await openStore()).state.clients).toHaveLength(2)
})
test('wrong or damaged files are refused', () => {
  const good = JSON.parse(makeBackup(seed().s, {}, NOW))
  const bad = [
    'hello', '{}', 'null', '[]',
    JSON.stringify({ ...good, state: { ...good.state, clients: undefined } }),
    JSON.stringify({ ...good, state: { ...good.state, version: 99 } }),
    JSON.stringify({ ...good, state: { ...good.state, pets: [{ id: 1, clientId: 999, name: 'Ghost' }] } }),
    JSON.stringify({ ...good, state: { ...good.state, appts: [{ id: 5, petId: 999 }] } }),
    JSON.stringify({ ...good, photos: { p: 'javascript:alert(1)' } }),
    makeBackup(seed().s, {}, NOW).slice(0, -40),
  ]
  for (const b of bad) expect(() => readBackup(b), b.slice(0, 40)).toThrow(Problem)
  expect(readBackup(JSON.stringify(good)).state.clients).toHaveLength(2)
})
test('a problem after saving never repeats the change', async () => {
  const store = await openStore(); let times = 0
  store.subscribe(() => { if (!times++) throw new DOMException('x', 'InvalidStateError') })
  await store.update(s => { s.pets.push({ id: s.pets.length } as any) }).catch(() => {})
  expect((await openStore()).state.pets).toHaveLength(1)
})
test('storage dropped in the background, as iPhones do, is reopened', async () => {
  const store = await openStore()
  await store.update(s => saveClient(s, dana))
  store.dropConnection()
  await store.update(s => saveClient(s, { ...dana, firstName: 'Sam', phone: '5552349999' }))
  store.dropConnection()
  expect(Object.keys(await store.photos())).toEqual([])
  expect((await openStore()).state.clients.map(c => c.firstName)).toEqual(['Dana', 'Sam'])
})
