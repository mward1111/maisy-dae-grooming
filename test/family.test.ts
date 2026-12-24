// Several pets of one client, coming at one time.
import { describe, expect, test } from 'vitest'
import { alertsFor } from '../src/logic/alerts'
import { blockEnd, bookTogether, doubleBooked, move, moveTogether, openTimes, setStatus, setStatusAll, together } from '../src/logic/booking'
import { calendarFeed } from '../src/logic/feed'
import { addFrom } from '../src/logic/merge'
import { bookVisits, cancelLater, moveLater, planMove, planSeries, seriesOf } from '../src/logic/series'
import type { Appt, State } from '../src/logic/state'
import { logText, readyText, textsToSend } from '../src/logic/texts'
import { at, bookAt, NOW, seed } from './helpers'

const part = (petId: number, minutes = 60, extra = {}) => ({ petId, serviceIds: [101], minutes, price: 8000, ...extra })
const when = { date: '2027-01-12', time: '10:00', notes: 'Side door', tell: true }
const both = (x: ReturnType<typeof seed>, w = {}) => bookTogether(x.s, [part(x.bella.id, 90), part(x.coco.id, 60)], { ...when, ...w }, NOW)
const bodies = (s: State, now = NOW) => textsToSend(s, now).map(t => t.body)
const sendAll = (s: State, now = NOW) => { for (let i = 0; i < 9 && textsToSend(s, now).length; i++) logText(s, textsToSend(s, now)[0], 'sent', now) }

describe('booking', () => {
  test('one arrival time, separate services, and the time blocked for all of them', () => {
    const x = seed(), [a, b] = both(x)
    expect([a.start, b.start]).toEqual(['2027-01-12T10:00', '2027-01-12T10:00'])
    expect(a.family).toBe(b.family); expect([a.minutes, b.minutes]).toEqual([90, 60])
    expect(blockEnd(x.s, a)).toBe('2027-01-12T12:30')
    expect([a, b].map(v => doubleBooked(x.s, v))).toEqual([false, false])
    expect(() => bookAt(x.s, x.max.id, '2027-01-12 12:00')).toThrow('full')
    bookAt(x.s, x.max.id, '2027-01-12 12:30')
  })
  test('they need enough time in a row, and go in all or none', () => {
    const x = seed(); bookAt(x.s, x.max.id, '2027-01-12 12:00')
    expect(() => both(x)).toThrow('full'); expect(x.s.appts).toHaveLength(1)
    expect(openTimes(x.s, { petId: [x.bella.id, x.coco.id], date: '2027-01-12', minutes: 150 }, NOW)).toContain('09:30')
    expect(openTimes(x.s, { petId: [x.bella.id, x.coco.id], date: '2027-01-12', minutes: 150 }, NOW)).not.toContain('10:00')
  })
  test('takes one place, however many the shop can do at once', () => {
    const x = seed(); x.s.settings.capacity = 2; both(x)
    bookAt(x.s, x.max.id, '2027-01-12 10:30'); expect(() => bookAt(x.s, x.rex.id, '2027-01-12 10:45')).toThrow('full')
  })
  test('what is refused', () => {
    const x = seed(), go = (parts: any[]) => () => bookTogether(x.s, parts, when, NOW)
    expect(go([part(x.bella.id), part(x.max.id)])).toThrow('same client')
    expect(go([part(x.bella.id), part(x.bella.id)])).toThrow('twice')
    expect(go([])).toThrow('pet')
    expect(go([part(x.bella.id), part(x.coco.id, 60, { serviceIds: [] })])).toThrow('Coco: Pick at least one service')
    expect(go([part(x.bella.id), part(x.coco.id, 0)])).toThrow('Coco: Length')
    bookAt(x.s, x.coco.id, '2027-01-12 11:00'); expect(go([part(x.bella.id), part(x.coco.id)])).toThrow('Coco already has')
  })
  test('one pet on its own is just a visit', () => { const x = seed(), [a] = bookTogether(x.s, [part(x.bella.id)], when, NOW); expect(a.family).toBeUndefined() })
})
describe('texts', () => {
  test('one text for all of them, from booking to pickup', () => {
    const x = seed(), [a, b] = both(x), { s } = x
    expect(bodies(s)).toEqual(['Hi Dana, Bella and Coco are booked at Paws on Tue Jan 12 at 10:00 AM. Reply YES to confirm. Need to change it? Just text back.'])
    sendAll(s)
    const day = at('2027-01-10 09:00'); expect(bodies(s, day)).toEqual(['Hi Dana, a reminder that Bella and Coco are due at Paws on Tue Jan 12 at 10:00 AM. Reply YES to confirm.']); sendAll(s, day)
    const eve = at('2027-01-11 09:00'); expect(bodies(s, eve)).toEqual(["Hi Dana, we haven't heard back about Bella and Coco tomorrow at 10:00 AM at Paws. Reply YES to confirm."]); sendAll(s, eve)
    const now = at('2027-01-12 10:00'); setStatusAll(s, [a.id, b.id], 'checked_in', now); expect(bodies(s, now)).toEqual([])
    setStatus(s, b.id, 'ready', now); expect(bodies(s, now)).toEqual([]) // Bella is still being groomed
    setStatus(s, a.id, 'ready', now); expect(bodies(s, now)).toEqual(['Hi Dana, Bella and Coco are all done and ready for pickup at Paws!'])
    sendAll(s, now); expect(bodies(s, now)).toEqual([])
  })
  test('tapping and skipping count for all of them', () => {
    const x = seed(); both(x)
    logText(x.s, textsToSend(x.s, NOW)[0], 'opened', NOW); expect(textsToSend(x.s, NOW).map(t => t.opened)).toEqual([true])
    logText(x.s, textsToSend(x.s, NOW)[0], 'skipped', NOW); expect(bodies(x.s)).toEqual([])
  })
  test('three names read naturally', () => {
    const x = seed(), pip = x.pet(x.dana.id, 'Pip'); bookTogether(x.s, [part(x.bella.id), part(x.coco.id), part(pip.id)], when, NOW)
    expect(bodies(x.s)[0]).toContain('Bella, Coco and Pip are booked')
  })
})
describe('changing', () => {
  test('moved together: one text', () => {
    const x = seed(), [a, b] = both(x); sendAll(x.s)
    moveTogether(x.s, a.id, { date: '2027-01-13', time: '09:00', minutes: 90, tell: true }, NOW)
    expect(together(x.s, a).map(v => v.id).sort()).toEqual([a.id, b.id].sort())
    expect(bodies(x.s)).toEqual(["Hi Dana, Bella and Coco's appointment at Paws is now Wed Jan 13 at 9:00 AM. Reply YES to confirm."])
  })
  test('just one of them moves or is cancelled: the text names only that one', () => {
    const x = seed(), [a, b] = both(x); sendAll(x.s)
    move(x.s, b.id, { date: '2027-01-13', time: '09:00', minutes: 60, tell: true }, NOW)
    expect(bodies(x.s)).toEqual(["Hi Dana, Coco's appointment at Paws is now Wed Jan 13 at 9:00 AM. Reply YES to confirm."]); sendAll(x.s)
    expect(blockEnd(x.s, a)).toBe('2027-01-12T11:30'); expect(together(x.s, b)).toEqual([b])
    setStatus(x.s, a.id, 'cancelled', NOW); expect(bodies(x.s)).toEqual(["Hi Dana, Bella's appointment at Paws on Tue Jan 12 at 10:00 AM is cancelled. Text back to rebook."])
  })
  test('cancelled together: one text', () => {
    const x = seed(), [a, b] = both(x); sendAll(x.s); setStatusAll(x.s, [a.id, b.id], 'cancelled', NOW)
    expect(bodies(x.s)).toEqual(["Hi Dana, Bella and Coco's appointment at Paws on Tue Jan 12 at 10:00 AM is cancelled. Text back to rebook."])
    bookAt(x.s, x.max.id, '2027-01-12 10:00')
  })
  test('making one pet\'s part longer has to fit the whole visit', () => {
    const x = seed(), [a] = both(x); bookAt(x.s, x.max.id, '2027-01-12 12:30')
    expect(() => move(x.s, a.id, { date: '2027-01-12', time: '10:00', minutes: 120, tell: true }, NOW)).toThrow('full')
    move(x.s, a.id, { date: '2027-01-12', time: '10:00', minutes: 60, tell: true }, NOW); expect(blockEnd(x.s, a)).toBe('2027-01-12T12:00')
  })
})
describe('repeating', () => {
  const plan = (x: ReturnType<typeof seed>) => planSeries(x.s, { petId: [x.bella.id, x.coco.id], date: '2027-01-12', time: '10:00', minutes: 150, every: 6, count: 3 })
  const make = (x: ReturnType<typeof seed>) => bookVisits(x.s, [part(x.bella.id, 90), part(x.coco.id)], when, plan(x), NOW)
  test('every date for both, one list', () => {
    const x = seed(), visits = make(x)
    expect(visits.map(v => v.length)).toEqual([2, 2, 2]); expect(seriesOf(x.s, visits[0][1])).toHaveLength(3)
    expect(bodies(x.s)).toEqual(["Hi Dana, here are Bella and Coco's visits at Paws: Tue Jan 12, Tue Feb 23 and Tue Apr 6, all at 10:00 AM. Need to change one? Just text back."])
    sendAll(x.s); expect(bodies(x.s, at('2027-02-21 09:00'))).toEqual([expect.stringContaining('Bella and Coco are due at Paws on Tue Feb 23')])
  })
  test('move or cancel all later ones, for both or just one', () => {
    const x = seed(), [, second] = make(x), to = { date: '2027-02-24', time: '09:00', minutes: 90, tell: true }; sendAll(x.s)
    expect(planMove(x.s, second[0].id, to, NOW, true).map(v => v.problem)).toEqual([null, null])
    expect(moveLater(x.s, second[0].id, to, NOW, true)).toEqual({ moved: 2, left: [] })
    expect(bodies(x.s)).toEqual([expect.stringContaining("Bella and Coco's visits at Paws: Tue Jan 12 at 10:00 AM, Wed Feb 24 at 9:00 AM and Wed Apr 7 at 9:00 AM")]); sendAll(x.s)
    expect(cancelLater(x.s, second[1].id, NOW, true)).toBe(2)
    expect(bodies(x.s)).toEqual([expect.stringContaining('these visits for Coco at Paws are cancelled: Wed Feb 24 and Wed Apr 7')]); sendAll(x.s)
    expect(cancelLater(x.s, second[0].id, NOW, true, true)).toBe(2)
    expect(bodies(x.s)).toEqual([expect.stringContaining('these visits for Bella at Paws are cancelled')])
  })
})
describe('found by the audit', () => {
  const wed = { date: '2027-01-13', time: '09:00', minutes: 60, tell: true }, back = { date: '2027-01-12', time: '10:00', minutes: 60, tell: true }
  const times = (s: State, a: Appt) => openTimes(s, { petId: a.petId, family: a.family, date: '2027-01-12', minutes: a.minutes, ignore: new Set([a.id]) }, NOW)
  test('a pet can rejoin the ones it left, if the whole visit fits', () => {
    const x = seed(), [a, b] = both(x); move(x.s, b.id, wed, NOW)
    expect(times(x.s, b)).toContain('10:00'); move(x.s, b.id, back, NOW)
    expect(together(x.s, a)).toHaveLength(2); expect(blockEnd(x.s, a)).toBe('2027-01-12T12:30')
    move(x.s, b.id, wed, NOW); bookAt(x.s, x.max.id, '2027-01-12 12:00')
    expect(times(x.s, b)).not.toContain('10:00'); expect(() => move(x.s, b.id, back, NOW)).toThrow('full')
  })
  test('rejoining never overbooks a shop that takes two at once', () => {
    const x = seed(); x.s.settings.capacity = 2; const [a, b] = both(x); move(x.s, b.id, wed, NOW)
    bookAt(x.s, x.max.id, '2027-01-12 11:30'); bookAt(x.s, x.rex.id, '2027-01-12 11:30')
    expect(times(x.s, b)).not.toContain('10:00'); expect(() => move(x.s, b.id, back, NOW)).toThrow('full'); expect(doubleBooked(x.s, a)).toBe(false)
  })
  const series = (x: ReturnType<typeof seed>) => bookVisits(x.s, [part(x.bella.id, 90), part(x.coco.id)], when, ['2027-01-12', '2027-01-26', '2027-02-09'].map(date => ({ date, time: '10:00' })), NOW)
  test('one pet, all later: the length counts with its partner, and it can rejoin', () => {
    const x = seed(), v = series(x), b = v[0][1]
    expect(moveLater(x.s, b.id, { ...back, minutes: 45 }, NOW)).toEqual({ moved: 3, left: [] })
    expect(moveLater(x.s, b.id, { ...wed, minutes: 45 }, NOW)).toEqual({ moved: 3, left: [] })
    bookAt(x.s, x.max.id, '2027-01-26 11:30')
    expect(moveLater(x.s, b.id, { ...back, minutes: 45 }, NOW)).toEqual({ moved: 2, left: ['2027-01-27'] })
    expect(together(x.s, b)).toHaveLength(2)
  })
  test('"both, and all later" includes dates that only the other pet is on', () => {
    const x = seed(), v = series(x); setStatus(x.s, v[1][1].id, 'cancelled', NOW)
    expect(planMove(x.s, v[0][1].id, { ...wed, minutes: 60 }, NOW, true).map(p => p.date)).toEqual(['2027-01-13', '2027-01-27', '2027-02-10'])
    moveLater(x.s, v[0][1].id, { ...wed, minutes: 45 }, NOW, true)
    expect(v.map(d => [d[0].start, d[0].minutes])).toEqual([['2027-01-13T09:00', 90], ['2027-01-27T09:00', 90], ['2027-02-10T09:00', 90]])
    expect([v[0][1].minutes, v[2][1].minutes]).toEqual([45, 45])
    expect(cancelLater(x.s, v[0][1].id, NOW, true, true)).toBe(3); expect(v.flat().every(a => a.status === 'cancelled')).toBe(true)
  })
  test('the pet that comes later gets its own pickup text', () => {
    const x = seed(), [a, b] = both(x), now = at('2027-01-12 10:00'); sendAll(x.s)
    setStatus(x.s, a.id, 'checked_in', now); setStatus(x.s, a.id, 'ready', now); expect(bodies(x.s, now)).toEqual(['Hi Dana, Bella is all done and ready for pickup at Paws!'])
    logText(x.s, textsToSend(x.s, now)[0], 'opened', now); setStatus(x.s, b.id, 'checked_in', now); expect(textsToSend(x.s, now).map(t => t.opened)).toEqual([true])
    expect(readyText(x.s, b)?.body).toBe('Hi Dana, Coco is all done and ready for pickup at Paws!')
    logText(x.s, textsToSend(x.s, now)[0], 'sent', now); setStatus(x.s, b.id, 'ready', now)
    expect(bodies(x.s, now)).toEqual(['Hi Dana, Coco is all done and ready for pickup at Paws!']); sendAll(x.s, now); expect(bodies(x.s, now)).toEqual([])
    expect(readyText(x.s, a)).toBeNull()
  })
  test('a pet marked inactive doesn\'t hold up the other\'s pickup text', () => {
    const x = seed(), [a, b] = both(x), now = at('2027-01-12 10:00'); setStatusAll(x.s, [a.id, b.id], 'checked_in', now); x.coco.active = false
    setStatus(x.s, a.id, 'ready', now); expect(bodies(x.s, now)).toEqual(['Hi Dana, Bella is all done and ready for pickup at Paws!'])
  })
  test('a set-aside book doesn\'t offer a sent pickup text again', () => {
    const x = seed(), ids = both(x).map(v => v.id), now = at('2027-01-12 10:00'); setStatusAll(x.s, ids, 'checked_in', now); setStatusAll(x.s, ids, 'ready', now); sendAll(x.s, now)
    const y = seed().s; y.clients[0].phone = '+15550001111'; addFrom(y, x.s); expect(bodies(y, now)).toEqual([])
  })
  test('a cancellation tapped on one device is the same question on another', () => {
    const x = seed(), ids = both(x).map(v => v.id); sendAll(x.s); setStatusAll(x.s, ids, 'cancelled', NOW)
    const other = structuredClone(x.s); other.appts.reverse()
    expect(textsToSend(other, NOW)[0].key).toBe(textsToSend(x.s, NOW)[0].key)
  })
  test('an unanswered text for two stays one question when one of them moves', () => {
    const x = seed(), [, b] = both(x); logText(x.s, textsToSend(x.s, NOW)[0], 'opened', NOW); move(x.s, b.id, wed, NOW)
    const list = textsToSend(x.s, NOW); expect(list.map(t => [t.kind, t.opened, t.pets.length])).toEqual([['moved', false, 1], ['booked', true, 2]])
    logText(x.s, list[0], 'sent', NOW); logText(x.s, textsToSend(x.s, NOW)[0], 'sent', NOW); expect(bodies(x.s)).toEqual([])
  })
})
test('calendar, alerts and set-aside books', () => {
  const x = seed(), [a] = both(x); x.s.settings.alerts = { texts: false, textsTime: '08:30', before: 15 }
  const f = calendarFeed(x.s, NOW, false)
  expect(f.match(/BEGIN:VEVENT/g)).toHaveLength(1); expect(f.replace(/\r\n /g, '')).toContain('SUMMARY:Bella: Full groom\\; Coco: Full groom (unconfirmed)')
  expect(f).toContain(`DTEND:${at('2027-01-12 12:30').toISOString().replace(/[-:]|\.\d+/g, '')}`)
  expect(alertsFor(x.s, NOW).map(v => v.title)).toEqual(['Bella and Coco at 10:00 AM'])
  const y = seed().s; y.clients[0].phone = '+15550001111'; addFrom(y, x.s)
  expect(together(y, y.appts[0])).toHaveLength(2); expect(y.appts[0].family).not.toBe(a.family)
})
