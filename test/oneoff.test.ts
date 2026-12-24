// Ordinary single visits: tapped, skipped, unticked, and arranged by phone. From the third audit.
import { expect, test } from 'vitest'
import { move, setStatus } from '../src/logic/booking'
import { addFrom } from '../src/logic/merge'
import { bookSeries, cancelLater, planSeries } from '../src/logic/series'
import type { State } from '../src/logic/state'
import { forgetText, logText, textsToSend } from '../src/logic/texts'
import { at, bookAt, NOW, seed } from './helpers'

const list = (s: State, now = NOW) => textsToSend(s, now)
const show = (s: State, now = NOW) => list(s, now).map(t => `${t.kind}${t.opened ? '?' : ''}`)
const answer = (s: State, how: 'opened' | 'sent' | 'skipped', now = NOW) => logText(s, list(s, now)[0], how, now)
const to = (date: string, time: string, tell = true) => ({ date, time, minutes: 60, tell })
/** Bella, booked for Tue Jan 12 at 2 PM, and Dana has been texted. */
const booked = () => { const x = seed(), a = bookAt(x.s, x.bella.id, '2027-01-12 14:00'); answer(x.s, 'sent'); return { ...x, a } }

test('a tapped text is asked about, not replaced by another', () => {
  const { s, a } = booked(); move(s, a.id, to('2027-01-15', '09:00'), NOW)
  expect(show(s)).toEqual(['moved']); answer(s, 'opened'); expect(show(s)).toEqual(['moved?'])
  const before = structuredClone(s)
  answer(s, 'sent'); expect(show(s)).toEqual([])
  forgetText(before, list(before)[0].key); expect(show(before)).toEqual(['moved'])
})
test('a question left open by the live version is still asked after updating', () => {
  const { s, a, bella, dana } = booked(); move(s, a.id, to('2027-01-15', '09:00'), NOW)
  s.texts = [{ key: `booked:${a.id}:0`, kind: 'booked', clientId: dana.id, petId: bella.id, apptId: a.id, body: 'x', at: '2027-01-04T10:00', outcome: 'sent' }, { key: `moved:${a.id}:1`, kind: 'moved', clientId: dana.id, petId: bella.id, apptId: a.id, body: 'x', at: '2027-01-04T10:01', outcome: 'opened' }]
  expect(show(s)).toEqual(['moved?']); answer(s, 'sent'); expect(show(s)).toEqual([])
})
test('a tapped cancellation is asked about, for one visit or several', () => {
  const { s, a } = booked(); setStatus(s, a.id, 'cancelled', NOW)
  answer(s, 'opened'); expect(show(s)).toEqual(['cancelled?']); answer(s, 'sent'); expect(show(s)).toEqual([])
  const x = seed(), all = bookSeries(x.s, { petId: x.bella.id, serviceIds: [101], date: '', time: '', minutes: 60, price: 1, notes: '', tell: true }, planSeries(x.s, { petId: x.bella.id, date: '2027-01-12', time: '10:00', minutes: 60, every: 2, count: 3 }), NOW)
  answer(x.s, 'sent'); cancelLater(x.s, all[0].id, NOW, true); answer(x.s, 'opened'); expect(show(x.s)).toEqual(['stopped?'])
})
test('a move agreed by phone, or a skipped text, is what a later cancellation names', () => {
  for (const how of ['unticked', 'skipped']) for (const day of ['2027-01-05 09:00', '2027-01-13 09:00']) {
    const { s, a } = booked(); move(s, a.id, to('2027-01-15', '09:00', how === 'skipped'), NOW)
    if (how === 'skipped') answer(s, 'skipped')
    setStatus(s, a.id, 'cancelled', at(day))
    expect(list(s, at(day)).map(t => t.body), how + day).toEqual([expect.stringContaining('on Fri Jan 15 at 9:00 AM is cancelled')])
    answer(s, 'sent', at(day)); expect(show(s, at(day))).toEqual([])
  }
})
test('coming in early, arranged by phone: nothing is offered while the pet is here or after', () => {
  for (const tell of [false, true]) {
    const { s, a } = booked(); move(s, a.id, to('2027-01-04', '11:00', tell), NOW)
    setStatus(s, a.id, 'checked_in', NOW); expect(show(s)).toEqual([])
    setStatus(s, a.id, 'ready', NOW); expect(show(s)).toEqual(['ready']); answer(s, 'sent')
    setStatus(s, a.id, 'done', NOW); expect(show(s)).toEqual([])
  }
})
test('a cancellation after an unanswered move text can always be finished', () => {
  const { s, a } = booked(); move(s, a.id, to('2027-01-15', '09:00'), NOW); answer(s, 'opened')
  setStatus(s, a.id, 'cancelled', NOW)
  // They may expect either day, so it names both.
  expect(list(s).map(t => t.body)).toEqual([expect.stringMatching(/Tue Jan 12 at 2:00 PM and Fri Jan 15 at 9:00 AM/)])
  answer(s, 'sent'); expect(show(s)).toEqual([])
})
test('repeat visits arranged in person: a cancellation is still offered', () => {
  for (const tell of [false, true]) for (const whole of [false, true]) {
    const { s, bella } = seed(), all = bookSeries(s, { petId: bella.id, serviceIds: [101], date: '', time: '', minutes: 60, price: 1, notes: '', tell }, planSeries(s, { petId: bella.id, date: '2027-01-12', time: '10:00', minutes: 60, every: 2, count: 4 }), NOW)
    if (tell) answer(s, 'skipped')
    expect(show(s)).toEqual([])
    if (whole) cancelLater(s, all[1].id, NOW, true); else setStatus(s, all[1].id, 'cancelled', NOW)
    expect(show(s)).toEqual([whole ? 'stopped' : 'cancelled'])
  }
})
test('a slow clock never makes a text come back', () => {
  const { s, a } = booked(); move(s, a.id, to('2027-01-15', '09:00'), NOW)
  answer(s, 'sent', at('2027-01-04 08:00')); expect(show(s)).toEqual([])
  move(s, a.id, to('2027-01-16', '09:00'), NOW); expect(show(s)).toEqual(['moved'])
})
test('a move text sent at reminder time is not followed by a reminder', () => {
  const { s, a } = booked(); move(s, a.id, to('2027-01-13', '09:00'), NOW)
  const day = at('2027-01-11 10:00'); expect(show(s, day)).toEqual(['moved']); answer(s, 'sent', day)
  expect(show(s, day)).toEqual([]); expect(show(s, at('2027-01-12 09:00'))).toEqual(['nudge'])
})
test('small numbers from the first release do not make two visits look the same', () => {
  const { s, bella } = seed(), a = bookAt(s, bella.id, '2027-01-12 14:00'); a.id = 1005
  const old = structuredClone(s); old.appts[0].start = '2027-01-20T14:00'
  expect(addFrom(s, old).visits).toBe(1)
})
test('a cancellation never names a time the pet is still booked for', () => {
  const { s, bella, a } = booked(), b = bookAt(s, bella.id, '2027-01-14 10:00'); answer(s, 'sent')
  setStatus(s, a.id, 'cancelled', NOW); move(s, b.id, to('2027-01-12', '14:00', false), NOW)
  expect(show(s)).toEqual([])
  move(s, b.id, to('2027-01-15', '10:00', false), NOW) // that time is free again, and Dana may still have it in mind
  expect(list(s).map(t => t.body)).toEqual([expect.stringContaining('on Tue Jan 12 at 2:00 PM is cancelled')])
})

// From the fourth audit.
test('moved by phone with the text left unsent: a cancellation names the new day too', () => {
  for (const day of ['2027-01-05 09:00', '2027-01-13 09:00']) {
    const { s, a } = booked(); move(s, a.id, to('2027-01-15', '09:00'), NOW); setStatus(s, a.id, 'cancelled', at(day))
    expect(list(s, at(day))).toHaveLength(1); expect(list(s, at(day))[0].body).toContain('Fri Jan 15 at 9:00 AM')
    answer(s, 'opened', at(day)); expect(show(s, at(day))[0]).toMatch(/\?$/); answer(s, 'sent', at(day)); expect(show(s, at(day))).toEqual([])
  }
})
test('a tapped cancellation is asked about even if the booking was never texted', () => {
  const { s, bella } = seed(), a = bookAt(s, bella.id, '2027-01-12 14:00'); setStatus(s, a.id, 'cancelled', NOW)
  expect(show(s)).toEqual(['cancelled']); answer(s, 'opened'); expect(show(s)).toEqual(['cancelled?']); answer(s, 'sent'); expect(show(s)).toEqual([])
})
test('rebooked for the same time and checked in early: nothing is called off', () => {
  const { s, bella, a } = booked(); setStatus(s, a.id, 'cancelled', NOW)
  const b = bookAt(s, bella.id, '2027-01-12 14:00'), early = at('2027-01-12 13:45')
  setStatus(s, b.id, 'checked_in', early); expect(show(s, early)).toEqual([])
})
test('undoing a check-in brings a waiting text back', () => {
  const { s, a } = booked(); move(s, a.id, to('2027-01-04', '15:00'), NOW); expect(show(s)).toEqual(['moved'])
  setStatus(s, a.id, 'checked_in', NOW); expect(show(s)).toEqual([]); setStatus(s, a.id, 'confirmed', NOW); expect(show(s)).toEqual(['moved'])
})
test('going back to before a move the client was texted about: they are told the old time again', () => {
  const { s, bella } = seed(), a = bookAt(s, bella.id, '2027-01-12 14:00', 60, { tell: false }), before = structuredClone(a)
  move(s, a.id, to('2027-01-15', '09:00'), NOW); answer(s, 'sent'); Object.assign(a, before)
  expect(list(s).map(t => t.body)).toEqual([expect.stringContaining('is now Tue Jan 12 at 2:00 PM')])
})
test('an unanswered move text from the live version stays the same question', () => {
  const { s, dana, bella } = seed(), a = bookAt(s, bella.id, '2027-01-12 14:00'); move(s, a.id, to('2027-01-15', '09:00'), NOW)
  s.texts = [{ key: `moved:${a.id}:1`, kind: 'moved', clientId: dana.id, petId: bella.id, apptId: a.id, body: 'x', at: '2027-01-04T10:01', outcome: 'opened' }]
  expect(show(s)).toEqual(['moved?']); answer(s, 'sent'); expect(show(s)).toEqual([])
})
test('a silent change made in the live version is still not texted about', () => {
  const { s, dana, bella } = seed(), a = bookAt(s, bella.id, '2027-01-12 14:00')
  s.texts = [{ key: `booked:${a.id}:0`, kind: 'booked', clientId: dana.id, petId: bella.id, apptId: a.id, body: 'x', at: '2027-01-04T10:01', outcome: 'sent' }]
  Object.assign(a, { start: '2027-01-15T09:00', moves: 1, tell: false }); expect(show(s)).toEqual([])
})
test('adding a set-aside book with texts from before and after the update asks for nothing again', () => {
  const { s: old, dana, bella } = seed(), a = bookAt(old, bella.id, '2027-01-12 14:00')
  old.texts = [{ key: `booked:${a.id}:0`, kind: 'booked', clientId: dana.id, petId: bella.id, apptId: a.id, body: 'x', at: '2027-01-04T10:01', outcome: 'sent' }]
  move(old, a.id, to('2027-01-14', '09:00'), NOW); answer(old, 'sent'); expect(show(old)).toEqual([])
  const { s } = seed(); s.clients[0].phone = '+15559990000'
  expect(addFrom(s, old).visits).toBe(1); expect(show(s)).toEqual([])
})
