// One test per problem found in the December audit.
import { expect, test } from 'vitest'
import { alertsFor } from '../src/logic/alerts'
import { deactivatePet, move, setStatus } from '../src/logic/booking'
import { addFrom, changes, mergeIn, toRecords, keepOthers, type Base } from '../src/logic/merge'
import type { Appt, State } from '../src/logic/state'
import { dueBack, logText, textsToSend } from '../src/logic/texts'
import { calendarFeed } from '../src/logic/feed'
import { moment } from '../src/logic/time'
import { at, bookAt, NOW, past, seed } from './helpers'

/** What this device ends up with after `mine` and `theirs` were both made from the same visit. */
function conflict(before: (s: State, a: Appt) => void, mine: (s: State, a: Appt) => void, theirs: (s: State, a: Appt) => void) {
  const { s, bella } = seed(), a = bookAt(s, bella.id, '2027-01-12 10:00')
  before(s, a)
  const k = `appt:${a.id}`, base: Base = { [k]: { rev: 1, value: structuredClone(a) } }, other = structuredClone(s)
  mine(s, a); theirs(other, other.appts[0])
  mergeIn(s, base, [{ k, rev: 2, value: other.appts[0] }])
  return { s, a: s.appts[0], other: other.appts[0] }
}
const step = (...to: Appt['status'][]) => (s: State, a: Appt) => { for (const t of to) setStatus(s, a.id, t, NOW) }
const none = () => {}
const moveTo = (date: string, time: string) => (s: State, a: Appt) => { move(s, a.id, { date, time, minutes: 60, tell: true }, NOW) }

test('a cancelled visit stays cancelled, whatever the other device did', () => {
  expect(conflict(none, step('confirmed'), step('cancelled')).a.status).toBe('cancelled')
  expect(conflict(none, step('cancelled'), step('confirmed')).a.status).toBe('cancelled')
  expect(conflict(none, moveTo('2027-01-13', '09:00'), step('cancelled')).a).toMatchObject({ status: 'cancelled', start: '2027-01-12T10:00' })
  expect(conflict(none, step('cancelled'), moveTo('2027-01-13', '09:00')).a.status).toBe('cancelled')
})
test('a visit never goes backwards by accident, but a real undo still works', () => {
  expect(conflict(step('checked_in'), step('ready'), step('ready', 'done')).a.status).toBe('done')
  expect(conflict(step('checked_in', 'ready', 'done'), none, step('ready')).a.status).toBe('ready')
})
test('two different moves ask for a new text', () => {
  const { s, a, other } = conflict(none, moveTo('2027-01-13', '09:00'), moveTo('2027-01-14', '11:00'))
  expect(a.moves).toBeGreaterThan(other.moves)
  expect(a.status).toBe('unconfirmed')
  s.texts.push({ key: `moved:${a.id}:${other.moves}`, kind: 'moved', clientId: 1, petId: a.petId, apptId: a.id, body: '', at: '2027-01-04T10:00', outcome: 'sent' })
  expect(textsToSend(s, NOW).map(t => t.kind)).toEqual(['moved'])
})
test('a saved usual, and a price with its tax, are never mixed from two devices', () => {
  const { s, bella } = seed(), k = `pet:${bella.id}`
  bella.usual = { serviceIds: [101], minutes: 60, price: 5000 }
  const base: Base = { [k]: { rev: 1, value: structuredClone(bella) } }, theirs = structuredClone(bella)
  bella.usual!.price = 5500
  theirs.usual = { serviceIds: [101, 102], minutes: 90, price: 9500 }
  mergeIn(s, base, [{ k, rev: 2, value: theirs }])
  expect(s.pets.find(p => p.id === bella.id)!.usual).toEqual({ serviceIds: [101], minutes: 60, price: 5500 })
  const m = conflict((_, a) => { a.tax = 660 }, (_, a) => { a.tax = 0 }, (_, a) => { a.price = 10000; a.tax = 825 })
  expect([m.a.price, m.a.tax]).toEqual([8000, 0])
})
test('saving a form changes only what the person changed', () => {
  const opened = { name: 'Bella', breed: '', alert: '', vaccines: [{ name: 'Rabies', expires: '2027-01-01' }] }
  const now = { ...opened, alert: 'BITES', active: true }
  expect(keepOthers(opened, { ...opened, breed: 'Poodle' }, now)).toEqual({ ...now, breed: 'Poodle' })
})
test('clients from before joining can be added without touching the shop', () => {
  const { s } = seed(), old = seed()
  old.s.clients[0].firstName = 'Eve'; old.s.clients[0].phone = '+15552340000'
  old.bella.photo = 'p9'
  bookAt(old.s, old.bella.id, '2027-01-12 10:00'); past(old.s, old.max.id, '2026-12-01 10:00', 60)
  const added = addFrom(s, old.s)
  expect(added).toEqual({ clients: 1, pets: 2, visits: 2 })
  expect(s.clients.map(c => c.firstName)).toEqual(['Dana', 'Sam', 'Eve'])
  const eve = s.clients[2], pets = s.pets.filter(p => p.clientId === eve.id)
  expect(pets.map(p => [p.name, p.photo])).toEqual([['Bella', 'p9'], ['Coco', undefined]])
  expect(s.appts.map(a => a.petId)).toEqual([pets[0].id, s.pets.find(p => p.name === 'Max')!.id])
  expect(new Set([...s.clients, ...s.pets].map(x => x.id)).size).toBe(s.clients.length + s.pets.length)
  expect(addFrom(s, old.s)).toEqual({ clients: 0, pets: 0, visits: 0 })
})
test('no "due for a groom" while the pet is here or was just groomed', () => {
  const { s, bella, max } = seed(), now = at('2027-01-12 15:00')
  for (const p of [bella, max]) past(s, p.id, '2026-11-01 10:00', 60)
  past(s, bella.id, '2027-01-12 13:00', 60, 'checked_in'); past(s, max.id, '2027-01-11 13:00', 60, 'ready')
  expect(dueBack(s, now)).toEqual([])
  expect(dueBack(s, at('2027-03-12 15:00')).map(d => d.pet.name).sort()).toEqual(['Bella', 'Max'])
})
test('a no-show frees its time', () => {
  const { s, bella, max } = seed()
  const a = bookAt(s, bella.id, '2027-01-04 11:00')
  setStatus(s, a.id, 'no_show', NOW)
  expect(bookAt(s, max.id, '2027-01-04 11:00').id).toBeTruthy()
})
test('"we haven\'t heard back" only after a text was really sent', () => {
  const { s, bella } = seed()
  bookAt(s, bella.id, '2027-01-12 14:00')
  logText(s, textsToSend(s, NOW)[0], 'skipped', NOW)
  logText(s, textsToSend(s, at('2027-01-10 09:00'))[0], 'skipped', at('2027-01-10 09:00'))
  expect(textsToSend(s, at('2027-01-11 09:00'))).toEqual([])
})
test('a very long note cannot make an alert too big to send', () => {
  const { s, bella } = seed()
  s.settings.alerts.before = 15; bella.alert = 'é'.repeat(5000)
  bookAt(s, bella.id, '2027-01-12 14:00')
  for (const a of alertsFor(s, NOW)) expect(JSON.stringify(a).length).toBeLessThan(700)
  deactivatePet(s, bella.id, NOW)
})
test('a setting that is new in this version is not a change made by this device', () => {
  const { s } = seed(), base: Base = {}
  for (const [k, value] of toRecords(s)) base[k] = { rev: 1, value: structuredClone(value) }
  delete base.settings.value.calendar; delete base.settings.value.zone
  expect(changes(s, base)).toEqual([])
  mergeIn(s, base, [{ k: 'settings', rev: 2, value: { ...base.settings.value, calendar: { key: 'k', people: true } } }])
  expect(s.settings.calendar).toEqual({ key: 'k', people: true })
})
test("times are the shop's, wherever the device is", () => {
  const iso = (w: string, z: string | null) => moment(w, z).toISOString()
  expect(iso('2027-01-12T14:00', 'America/Chicago')).toBe('2027-01-12T20:00:00.000Z')
  expect(iso('2027-07-12T14:00', 'America/Chicago')).toBe('2027-07-12T19:00:00.000Z')
  expect(iso('2027-07-12T14:00', 'America/Phoenix')).toBe('2027-07-12T21:00:00.000Z')
  expect(iso('2027-03-14T01:30', 'America/New_York')).toBe('2027-03-14T06:30:00.000Z')
  expect(iso('2027-03-14T03:30', 'America/New_York')).toBe('2027-03-14T07:30:00.000Z')
  expect(iso('2027-01-12T14:00', null)).toBe(at('2027-01-12 14:00').toISOString())
  const { s, bella } = seed()
  s.settings.zone = 'Asia/Tokyo'; s.settings.alerts.before = 15
  bookAt(s, bella.id, '2027-01-12 14:00')
  expect(calendarFeed(s, NOW, false)).toContain('DTSTART:20270112T050000Z')
  expect(alertsFor(s, NOW).find(a => a.title.startsWith('Bella at'))!.at).toBe(Date.UTC(2027, 0, 12, 4, 45))
})
test('an empty calendar is still a valid one', () => {
  const f = calendarFeed(seed().s, NOW, false)
  expect(f).toContain('BEGIN:VTIMEZONE'); expect(f).not.toContain('VEVENT')
})
