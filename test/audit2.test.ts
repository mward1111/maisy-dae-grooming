// One test per data problem found in the second December audit.
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, expect, test } from 'vitest'
import { move, openTimes, setStatus } from '../src/logic/booking'
import { addFrom, mergeIn, type Base } from '../src/logic/merge'
import { clearSample, sampleState } from '../src/logic/sample'
import { saveClient, type Appt, type State } from '../src/logic/state'
import { logText, textsToSend } from '../src/logic/texts'
import { openStore } from '../src/store'
import { at, bookAt, NOW, past, seed } from './helpers'

beforeEach(() => { globalThis.indexedDB = new IDBFactory() })
const eve = { firstName: 'Eve', lastName: '', phone: '5552340000', notes: '', prefersCall: false, noPromos: false }
const PIC = 'data:image/jpeg;base64,/9j/4AAQ'
const step = (...to: Appt['status'][]) => (s: State, a: Appt) => { for (const t of to) setStatus(s, a.id, t, NOW) }
const moved = (s: State, a: Appt) => { move(s, a.id, { date: '2027-01-14', time: '09:00', minutes: 60, tell: true }, NOW) }
const conflict = (before: (s: State, a: Appt) => void, mine: (s: State, a: Appt) => void, theirs: (s: State, a: Appt) => void) => {
  const { s, bella } = seed(), a = bookAt(s, bella.id, '2027-01-12 10:00')
  before(s, a)
  const k = `appt:${a.id}`, base: Base = { [k]: { rev: 1, value: structuredClone(a) } }, other = structuredClone(s)
  mine(s, a); theirs(other, other.appts[0])
  mergeIn(s, base, [{ k, rev: 2, value: other.appts[0] }])
  return s.appts[0]
}

test('adding a set-aside book brings visits for pets the shop already has, once, with their text history', () => {
  const { s, bella } = seed(), old = structuredClone(s)
  bookAt(s, bella.id, '2027-01-20 10:00')
  const a = bookAt(old, bella.id, '2027-01-12 10:00'); bookAt(old, bella.id, '2027-01-20 10:00')
  logText(old, textsToSend(old, NOW).find(t => t.appt!.id === a.id)!, 'sent', NOW)
  expect(addFrom(s, old)).toEqual({ clients: 0, pets: 0, visits: 1 })
  expect(s.appts.map(x => x.start).sort()).toEqual(['2027-01-12T10:00', '2027-01-20T10:00'])
  expect(textsToSend(s, NOW).map(t => t.appt!.start)).toEqual(['2027-01-20T10:00'])
  expect(addFrom(s, old)).toEqual({ clients: 0, pets: 0, visits: 0 })
})
test('due-back texts already sent stay sent for added pets', () => {
  const { s } = seed(), old = seed()
  old.s.clients[0].phone = '+15552340000'
  past(old.s, old.bella.id, '2026-11-01 10:00', 60)
  old.s.texts.push({ key: `rebook:${old.bella.id}:2027-01-03`, kind: 'rebook', clientId: old.dana.id, petId: old.bella.id, body: '', at: '2027-01-03T10:00', outcome: 'sent' })
  addFrom(s, old.s)
  const pet = s.pets.at(-2)!
  expect(s.texts).toEqual([expect.objectContaining({ key: `rebook:${pet.id}:2027-01-03`, petId: pet.id, clientId: pet.clientId })])
})
test('clearing sample data keeps the real clients', () => {
  const s = sampleState(NOW)
  const c = saveClient(s, eve)
  const kept = clearSample(s)
  expect(kept.clients).toEqual([c]); expect(kept.sample).toBe(false); expect(kept.ready).toBe(true)
  expect([kept.pets, kept.appts, kept.texts]).toEqual([[], [], []])
})
test('no empty copies, and going back or restoring can always be undone with photos intact', async () => {
  const store = await openStore()
  await store.keepCopy('2027-01-01')
  expect(await store.copies()).toEqual([])
  await store.set('copy:2026-12-31', store.state); await store.set('copies-checked', true)
  await store.checkCopies()
  expect(await store.copies()).toEqual([])
  const x = seed(); x.bella.photo = 'p1'
  await store.replace({ state: x.s, photos: { p1: PIC } }); await store.keepCopy('2027-01-02')
  await store.set('joining', true); await store.keepCopy('2027-01-03'); await store.set('joining', undefined)
  expect(await store.copies()).toEqual(['2027-01-02'])
  const wrong = seed(); wrong.s.clients = wrong.s.clients.slice(1); wrong.s.pets = []
  await store.restore({ state: wrong.s, photos: {} })
  expect(store.state.clients).toHaveLength(1)
  await store.undoRestore()
  expect(store.state.clients).toHaveLength(2); expect(await store.photo('p1')).toBe(PIC)
})
test('going back does not ask for texts that were really sent', async () => {
  const store = await openStore(), x = seed(), now = at('2027-01-10 09:00')
  const a = bookAt(x.s, x.bella.id, '2027-01-12 14:00'), b = bookAt(x.s, x.max.id, '2027-01-12 16:00')
  await store.replace({ state: x.s, photos: {} }); await store.keepCopy('2027-01-09')
  await store.update(s => { for (const t of textsToSend(s, now)) logText(s, t, 'sent', now) })
  await store.update(s => { move(s, b.id, { date: '2027-01-13', time: '09:00', minutes: 60, tell: true }, now); logText(s, textsToSend(s, now)[0], 'sent', now) })
  await store.restoreCopy('2027-01-09')
  // One client still expects the move that was undone, so only that one needs a text.
  expect(textsToSend(store.state, now).map(t => t.body)).toEqual([expect.stringContaining('is now Tue Jan 12 at 4:00 PM')])
  await store.update(s => { move(s, b.id, { date: '2027-01-15', time: '09:00', minutes: 60, tell: true }, now) })
  expect(textsToSend(store.state, now).map(t => t.kind)).toEqual(['moved'])
  expect(a.id).toBeTruthy()
})
test('a second set-aside never replaces the first', async () => {
  const store = await openStore()
  await store.set('before-join', { date: '2026-12-24', state: { ...seed().s, clients: [] }, photos: {} }) // left by the last version
  await store.update(s => { saveClient(s, eve) }); await store.setAside(NOW)
  const x = seed(); await store.replace({ state: x.s, photos: {} }); await store.setAside(at('2027-01-05 10:00'))
  expect((await store.asides()).map(b => b.state.clients.map(c => c.firstName))).toEqual([[], ['Eve'], ['Dana', 'Sam']])
})
test('what happened in the shop beats a late change from elsewhere', () => {
  const none = () => {}
  for (const [mine, theirs] of [[step('confirmed'), step('no_show')], [step('no_show'), step('confirmed')]]) expect(conflict(none, mine, theirs).status).toBe('no_show')
  for (const late of [moved, step('cancelled')]) {
    expect(conflict(none, late, step('checked_in', 'ready', 'done'))).toMatchObject({ status: 'done', start: '2027-01-12T10:00' })
    expect(conflict(none, step('checked_in'), late)).toMatchObject({ status: 'checked_in', start: '2027-01-12T10:00' })
  }
  expect(conflict(step('checked_in', 'ready', 'done'), step('ready'), none).status).toBe('ready')
  expect(conflict(none, step('no_show'), moved)).toMatchObject({ status: 'unconfirmed', start: '2027-01-14T09:00' })
})
test('"sent" always wins over "opened" and "not sent"', () => {
  const { s, bella, dana } = seed(), k = 'text:booked:1:0'
  const log = (outcome: 'opened' | 'sent') => ({ key: 'booked:1:0', kind: 'booked' as const, clientId: dana.id, petId: bella.id, apptId: 1, body: '', at: '2027-01-04T10:00', outcome })
  const go = (was: any, mine: any, theirs: any) => { s.texts = mine ? [mine] : []; const base: Base = was ? { [k]: { rev: 1, value: was } } : {}; mergeIn(s, base, [{ k, rev: 2, value: theirs }]); return s.texts[0]?.outcome }
  expect(go(null, log('opened'), log('sent'))).toBe('sent')
  expect(go(log('opened'), null, log('sent'))).toBe('sent')
  expect(go(log('opened'), log('sent'), null)).toBe('sent')
  expect(go(log('sent'), log('sent'), null)).toBeUndefined()
})
test('an absurd length shows no times instead of breaking the page', () => {
  const { s, bella } = seed()
  for (const minutes of [999999999999999, 601, -5, NaN]) expect(openTimes(s, { petId: bella.id, date: '2027-01-12', minutes }, NOW)).toEqual([])
})
test('adding a set-aside book never brings back a visit the shop has moved or cancelled', () => {
  const { s, bella, max } = seed(), a = bookAt(s, bella.id, '2027-01-12 10:00'), b = bookAt(s, max.id, '2027-01-12 12:00'), old = structuredClone(s)
  move(s, a.id, { date: '2027-01-14', time: '09:00', minutes: 60, tell: true }, NOW); setStatus(s, b.id, 'cancelled', NOW)
  expect(addFrom(s, old).visits).toBe(0); expect(s.appts).toHaveLength(2)
})
test('cancelled, brought back by going back, then cancelled again: the client hears each time', async () => {
  const store = await openStore(), x = seed(), a = bookAt(x.s, x.bella.id, '2027-01-12 14:00')
  const send = () => store.update(s => { for (const t of textsToSend(s, NOW)) logText(s, t, 'sent', NOW) }), kinds = () => textsToSend(store.state, NOW).map(t => t.kind)
  await store.replace({ state: x.s, photos: {} }); await send(); await store.keepCopy('2027-01-03')
  await store.update(s => { setStatus(s, a.id, 'cancelled', NOW) }); await send()
  await store.restoreCopy('2027-01-03'); expect(kinds()).toEqual(['booked']); await send()
  await store.update(s => { setStatus(s, a.id, 'cancelled', NOW) }); expect(kinds()).toEqual(['cancelled'])
})
test('restoring a backup does not ask for texts sent since', async () => {
  const store = await openStore(), x = seed(); bookAt(x.s, x.bella.id, '2027-01-12 14:00')
  await store.replace({ state: x.s, photos: {} })
  await store.update(s => { logText(s, textsToSend(s, NOW)[0], 'sent', NOW) })
  await store.restore({ state: structuredClone(x.s), photos: {} })
  expect(textsToSend(store.state, NOW)).toEqual([])
})
