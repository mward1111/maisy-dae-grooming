import { expect, test } from 'vitest'
import { deactivatePet, move, setStatus } from '../src/logic/booking'
import { calendarFeed } from '../src/logic/feed'
import { at, bookAt, NOW, past, seed } from './helpers'

const utc = (s: string) => at(s).toISOString().replace(/[-:]|\.\d+/g, '')
const unfold = (f: string) => f.replace(/\r\n /g, '')
const events = (f: string) => unfold(f).split('BEGIN:VEVENT').slice(1)

test('upcoming and recent visits, with the right times', () => {
  const { s, bella, max } = seed()
  const a = bookAt(s, bella.id, '2027-01-12 14:00', 90); setStatus(s, a.id, 'confirmed', NOW)
  bookAt(s, max.id, '2027-07-12 09:00'); past(s, max.id, '2026-12-20 10:00', 60); past(s, max.id, '2026-10-01 10:00', 60)
  const f = calendarFeed(s, NOW, false), list = events(f)
  expect(list).toHaveLength(3)
  expect(f.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true)
  expect(f.endsWith('END:VCALENDAR\r\n')).toBe(true)
  const e = list.find(x => x.includes('Bella'))!
  expect(e).toContain(`DTSTART:${utc('2027-01-12 14:00')}\r\n`)
  expect(e).toContain(`DTEND:${utc('2027-01-12 15:30')}\r\n`)
  expect(e).toContain(`UID:${a.id}@maisy-dae-grooming\r\n`)
  expect(e).toContain('SUMMARY:Bella: Full groom\r\n')
  expect(list.find(x => x.includes(utc('2027-07-12 09:00')))).toContain('SUMMARY:Max: Full groom (unconfirmed)\r\n')
  expect(f).not.toContain('Dana'); expect(f).not.toContain('234-5678')
})
test('moved visits keep their identity; cancelled ones and inactive pets leave', () => {
  const { s, bella, max } = seed()
  const a = bookAt(s, bella.id, '2027-01-12 14:00'), b = bookAt(s, max.id, '2027-01-13 14:00')
  move(s, a.id, { date: '2027-01-14', time: '10:00', minutes: 60, tell: true }, NOW)
  expect(events(calendarFeed(s, NOW, false))[1]).toContain(`UID:${a.id}@`)
  setStatus(s, a.id, 'cancelled', NOW); deactivatePet(s, max.id, NOW)
  expect(b.status).toBe('cancelled')
  expect(events(calendarFeed(s, NOW, false))).toEqual([])
})
test('names and phones only if wanted; odd characters and long lines are safe', () => {
  const { s, dana, bella } = seed()
  bella.name = 'Bella; "the, boss"\\'; dana.firstName = 'Dañá'.repeat(20)
  bookAt(s, bella.id, '2027-01-12 14:00')
  const f = calendarFeed(s, NOW, true)
  expect(unfold(f)).toContain('SUMMARY:Bella\\; "the\\, boss"\\\\: Full groom')
  expect(unfold(f)).toContain('(555) 234-5678')
  expect(unfold(f)).toContain('Dañá'.repeat(20))
  for (const line of f.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75)
  expect(calendarFeed(s, NOW, true)).toBe(f)
  expect(calendarFeed(s, NOW, true, at('2027-01-05 10:00'))).toContain(`LAST-MODIFIED:${utc('2027-01-05 10:00')}`)
})
