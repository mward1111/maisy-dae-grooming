import { describe, expect, test } from 'vitest'
import { move, setStatus } from '../src/logic/booking'
import { calendarFeed } from '../src/logic/feed'
import { mergeIn, type Base } from '../src/logic/merge'
import { bookSeries, cancelLater, laterIn, moveLater, planMove, planSeries, seriesOf } from '../src/logic/series'
import { upgrade, type State } from '../src/logic/state'
import { logText, saveWording, textsToSend } from '../src/logic/texts'
import { at, bookAt, NOW, seed } from './helpers'

const plan = (s: State, petId: number, extra = {}) => planSeries(s, { petId, date: '2027-01-12', time: '10:00', minutes: 60, every: 6, count: 4, ...extra })
const make = (s: State, petId: number, extra = {}, tell = true) =>
  bookSeries(s, { petId, serviceIds: [101], date: '2027-01-12', time: '10:00', minutes: 60, price: 8000, notes: 'Short ears', tell }, plan(s, petId, extra), NOW)
const starts = (s: State) => s.appts.filter(a => a.status !== 'cancelled').map(a => a.start).sort()
const texts = (s: State, when = NOW) => textsToSend(s, when)

describe('planning', () => {
  test('same weekday and time, across the clock change', () => {
    const { s, bella } = seed()
    expect(plan(s, bella.id)).toEqual(['2027-01-12', '2027-02-23', '2027-04-06', '2027-05-18'].map(date => ({ date, time: '10:00', problem: null })))
  })
  test('marks full times, and never plans more than a year', () => {
    const { s, bella, max } = seed()
    bookAt(s, max.id, '2027-02-23 10:30')
    expect(plan(s, bella.id).map(v => v.problem)).toEqual([null, 'That time is full. Pick another time.', null, null])
    expect(() => plan(s, bella.id, { every: 6, count: 10 })).toThrow('a year')
    expect(plan(s, bella.id, { every: 1, count: 53 })).toHaveLength(53)
    for (const bad of [{ every: 0 }, { every: 1.5 }, { count: 1 }, { every: NaN }, { count: 1e9 }, { every: 53 }]) expect(() => plan(s, bella.id, bad)).toThrow()
    expect(() => plan(s, bella.id, { date: 'x' })).toThrow()
  })
})
describe('booking', () => {
  test('books every visit, linked, each with its own price and notes', () => {
    const { s, bella } = seed()
    const [first] = make(s, bella.id)
    expect(starts(s)).toEqual(['2027-01-12T10:00', '2027-02-23T10:00', '2027-04-06T10:00', '2027-05-18T10:00'])
    expect(seriesOf(s, first)).toHaveLength(4)
    expect(s.appts.every(a => a.price === 8000 && a.notes === 'Short ears' && a.status === 'unconfirmed')).toBe(true)
  })
  test('a visit that no longer fits is refused by date', () => {
    const { s, bella, max } = seed(), p = plan(s, bella.id)
    bookAt(s, max.id, '2027-04-06 10:00')
    expect(() => bookSeries(s, { petId: bella.id, serviceIds: [101], date: '', time: '', minutes: 60, price: 8000, notes: '', tell: true }, p, NOW)).toThrow('Tue Apr 6: That time is full')
  })
  test('one visit is just a visit', () => {
    const { s, bella } = seed()
    const [a] = bookSeries(s, { petId: bella.id, serviceIds: [101], date: '', time: '', minutes: 60, price: 8000, notes: '', tell: true }, plan(s, bella.id).slice(0, 1), NOW)
    expect(a.series).toBeUndefined(); expect(texts(s).map(t => t.kind)).toEqual(['booked'])
  })
})
describe('texts', () => {
  test('one text lists the dates; reminders still go before each visit', () => {
    const { s, bella } = seed(); make(s, bella.id)
    expect(texts(s).map(t => t.body)).toEqual(["Hi Dana, here are Bella's visits at Paws: Tue Jan 12, Tue Feb 23, Tue Apr 6 and Tue May 18, all at 10:00 AM. Need to change one? Just text back."])
    logText(s, texts(s)[0], 'sent', NOW)
    expect(texts(s)).toEqual([])
    expect(texts(s, at('2027-02-21 09:00')).map(t => [t.kind, t.appt!.start])).toEqual([['reminder', '2027-02-23T10:00']])
  })
  test('unsent, it still comes before the first reminder', () => {
    const { s, bella } = seed(); make(s, bella.id)
    expect(texts(s, at('2027-01-11 09:00')).map(t => t.kind)).toEqual(['series'])
    logText(s, texts(s, at('2027-01-11 09:00'))[0], 'sent', at('2027-01-11 09:00'))
    expect(texts(s, at('2027-01-11 09:01')).map(t => t.kind)).toEqual(['reminder'])
  })
  test('different times are spelled out, and a long list is shortened', () => {
    const { s, bella } = seed(), p = plan(s, bella.id, { count: 3 }); p[1].time = '14:00'
    bookSeries(s, { petId: bella.id, serviceIds: [101], date: '', time: '', minutes: 60, price: 1, notes: '', tell: true }, p, NOW)
    expect(texts(s)[0].body).toContain('Tue Jan 12 at 10:00 AM, Tue Feb 23 at 2:00 PM and Tue Apr 6 at 10:00 AM.')
    const y = seed(); make(y.s, y.bella.id, { every: 1, count: 30 })
    expect(texts(y.s)[0].body).toContain('Tue Mar 2 and 22 more until Tue Aug 3, all at 10:00 AM')
    expect(texts(y.s)[0].body.length).toBeLessThan(320)
  })
  test('nobody is told if you chose not to', () => { const { s, bella } = seed(); make(s, bella.id, {}, false); expect(texts(s)).toEqual([]) })
  test('changing the first visit before the list is sent: one list, no odd extra text', () => {
    const { s, bella } = seed(), [a] = make(s, bella.id)
    setStatus(s, a.id, 'cancelled', NOW)
    expect(texts(s).map(t => t.kind)).toEqual(['series']); expect(texts(s)[0].body).not.toContain('Jan 12')
    const y = seed(), [b] = make(y.s, y.bella.id)
    move(y.s, b.id, { date: '2027-01-13', time: '11:00', minutes: 60, tell: true }, NOW)
    expect(texts(y.s).map(t => t.kind)).toEqual(['series']); expect(texts(y.s)[0].body).toContain('Wed Jan 13 at 11:00 AM')
  })
  test('wording: {dates} belongs to the list text only', () => {
    const { s } = seed()
    expect(() => saveWording(s, 'ready', 'Hi {dates}')).toThrow('{dates}')
    saveWording(s, 'series', '{pet}: {dates}'); expect(s.settings.wording.series).toBe('{pet}: {dates}')
  })
})
describe('changing', () => {
  test('just this visit leaves the rest', () => {
    const { s, bella } = seed(), list = make(s, bella.id); logText(s, texts(s)[0], 'sent', NOW)
    move(s, list[1].id, { date: '2027-02-24', time: '11:00', minutes: 60, tell: true }, NOW); setStatus(s, list[2].id, 'cancelled', NOW)
    expect(starts(s)).toEqual(['2027-01-12T10:00', '2027-02-24T11:00', '2027-05-18T10:00'])
    expect(texts(s).map(t => t.kind).sort()).toEqual(['cancelled', 'moved'])
  })
  test('this and all later ones move by the same days, with one text', () => {
    const { s, bella, max } = seed(), list = make(s, bella.id); logText(s, texts(s)[0], 'sent', NOW)
    setStatus(s, list[2].id, 'confirmed', NOW); bookAt(s, max.id, '2027-05-19 14:00', 60, { tell: false })
    const to = { date: '2027-02-24', time: '14:00', minutes: 90, tell: true }
    expect(planMove(s, list[1].id, to, NOW).map(v => [v.date, !!v.problem])).toEqual([['2027-02-24', false], ['2027-04-07', false], ['2027-05-19', true]])
    expect(moveLater(s, list[1].id, to, NOW)).toEqual({ moved: 2, left: ['2027-05-18'] })
    expect(starts(s)).toEqual(['2027-01-12T10:00', '2027-02-24T14:00', '2027-04-07T14:00', '2027-05-18T10:00', '2027-05-19T14:00'])
    expect(list[2]).toMatchObject({ status: 'unconfirmed', minutes: 90, moves: 1 })
    expect(texts(s).map(t => t.kind)).toEqual(['series'])
    expect(texts(s)[0].body).toContain('Tue Jan 12 at 10:00 AM, Wed Feb 24 at 2:00 PM, Wed Apr 7 at 2:00 PM and Tue May 18 at 10:00 AM')
  })
  test('later ones can shift onto each other\'s old times', () => {
    const { s, bella } = seed(), list = make(s, bella.id, { every: 1 })
    expect(moveLater(s, list[0].id, { date: '2027-01-19', time: '10:00', minutes: 60, tell: true }, NOW)).toEqual({ moved: 4, left: [] })
    expect(starts(s)[0]).toBe('2027-01-19T10:00')
  })
  test('cancelling this and all later ones: one text, finished visits untouched', () => {
    const { s, bella } = seed(), list = make(s, bella.id); logText(s, texts(s)[0], 'sent', NOW)
    for (const to of ['checked_in', 'ready', 'done'] as const) setStatus(s, list[0].id, to, NOW)
    expect(laterIn(s, list[1])).toHaveLength(3)
    expect(cancelLater(s, list[1].id, NOW, true)).toBe(3)
    expect(starts(s)).toEqual(['2027-01-12T10:00'])
    expect(texts(s).map(t => t.body)).toEqual(["Hi Dana, Bella's visits at Paws from Tue Feb 23 on are cancelled. Text back to rebook."])
  })
  test('cancelling everything before the client heard about it needs no text', () => {
    const { s, bella } = seed(), list = make(s, bella.id); cancelLater(s, list[0].id, NOW, true); expect(texts(s)).toEqual([])
  })
})
test('works with the calendar, syncing, and data from the version before', () => {
  const { s, bella } = seed(), [a, b] = make(s, bella.id)
  expect(calendarFeed(s, NOW, false).match(/BEGIN:VEVENT/g)).toHaveLength(4)
  const k = `appt:${a.id}`, base: Base = { [k]: { rev: 1, value: structuredClone(a) } }, theirs = { ...structuredClone(a), status: 'confirmed' as const }
  mergeIn(s, base, [{ k, rev: 2, value: theirs }]); expect(s.appts.find(x => x.id === a.id)).toMatchObject({ status: 'confirmed', series: b.series, list: true })
  const before = structuredClone(s) as any; delete before.settings.wording.series; delete before.settings.wording.stopped
  expect(upgrade(before).settings.wording).toEqual(before.settings.wording)
})
