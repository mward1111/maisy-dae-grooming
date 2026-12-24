import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, test } from 'vitest'
import { readBackup } from '../src/logic/backup'
import { saveClient, upgrade, VERSION } from '../src/logic/state'
import { openStore } from '../src/store'

// Saved by the first published version. Never regenerate this file: it stands for a real shop's book.
const text = readFileSync('test/version-1.json', 'utf8'), old = JSON.parse(text)
beforeEach(() => { globalThis.indexedDB = new IDBFactory() })
const eve = { firstName: 'Eve', lastName: '', phone: '5552340000', notes: '', prefersCall: false, noPromos: false }

/** Puts data in the browser exactly as the first version did. */
const oldBrowser = (state: unknown) => new Promise<void>(ok => {
  const r = indexedDB.open('maisy-dae-grooming', 1)
  r.onupgradeneeded = () => { r.result.createObjectStore('data'); r.result.createObjectStore('photos') }
  r.onsuccess = () => {
    const tx = r.result.transaction(['data', 'photos'], 'readwrite')
    tx.objectStore('data').put(state, 'state'); tx.objectStore('photos').put(old.photos.p1, 'p1')
    tx.oncomplete = () => { r.result.close(); ok() }
  }
})

describe('updating from the first version', () => {
  test('every client, pet, visit, text and photo is still there', async () => {
    await oldBrowser(old.state)
    const store = await openStore(), s = store.state
    expect(s.version).toBe(VERSION)
    expect(s.clients).toEqual(old.state.clients)
    expect(s.pets).toEqual(old.state.pets)
    expect(s.texts).toEqual(old.state.texts)
    expect(s.appts).toEqual(old.state.appts.map((a: object) => ({ ...a, tax: 0 })))
    expect(s.settings).toMatchObject(old.state.settings)
    expect(await store.photo('p1')).toBe(old.photos.p1)
    expect(await store.get(`before-v${VERSION}`)).toEqual(old.state)
  })
  test('new entries never reuse an old id', async () => {
    await oldBrowser(old.state)
    const store = await openStore()
    const c = await store.update(s => saveClient(s, eve))
    expect(old.state.clients.map((x: { id: number }) => x.id)).not.toContain(c.id)
    expect(Number.isSafeInteger(c.id)).toBe(true)
    expect((await openStore()).state.clients).toHaveLength(old.state.clients.length + 1)
  })
  test('old backup files still restore', () => {
    expect(readBackup(text).state).toMatchObject({ version: VERSION, clients: old.state.clients })
  })
  test('an older app refuses newer data instead of damaging it', async () => {
    await oldBrowser({ ...old.state, version: 99 })
    await expect(openStore()).rejects.toThrow('newer version')
    expect(() => upgrade({ ...old.state, version: 99 })).toThrow('newer version')
  })
})

test('a copy is kept each day, and the oldest are dropped', async () => {
  const store = await openStore()
  await store.update(s => saveClient(s, eve))
  for (let d = 1; d <= 7; d++) await store.keepCopy(`2027-01-0${d}`)
  await store.keepCopy('2027-01-07')
  expect(await store.copies()).toEqual(['2027-01-07', '2027-01-06', '2027-01-05', '2027-01-04', '2027-01-03'])
  await store.update(s => { s.clients = [] })
  await store.restoreCopy('2027-01-06')
  expect(store.state.clients[0].firstName).toBe('Eve')
})
