import { expect, test } from 'vitest'
import { alertsFor } from '../src/logic/alerts'
import { logText, textsToSend } from '../src/logic/texts'
import { at, bookAt, NOW, seed } from './helpers'

test('a morning alert on each day with texts waiting', () => {
  const { s, bella } = seed()
  bookAt(s, bella.id, '2027-01-12 14:00')
  logText(s, textsToSend(s, NOW)[0], 'sent', NOW)
  const list = alertsFor(s, NOW)
  expect(list.map(a => a.at)).toEqual([at('2027-01-10 08:30'), at('2027-01-11 08:30'), at('2027-01-12 08:30')].map(Number))
  expect(list[0]).toMatchObject({ title: '1 text to send', body: 'Bella: Reminder', url: '#/texts' })
})
test('nothing once they are sent, and none in the past', () => {
  const { s, bella } = seed()
  bookAt(s, bella.id, '2027-01-12 14:00')
  const now = at('2027-01-10 09:00')
  logText(s, textsToSend(s, now)[0], 'sent', now)
  expect(alertsFor(s, now).map(a => [a.at, a.body])).toEqual([[+at('2027-01-11 08:30'), 'Bella: No reply yet']])
})
test('before each appointment, if wanted', () => {
  const { s, bella } = seed()
  s.settings.alerts = { texts: false, textsTime: '08:30', before: 15 }
  bookAt(s, bella.id, '2027-01-12 14:00')
  expect(alertsFor(s, NOW)).toEqual([expect.objectContaining({ at: +at('2027-01-12 13:45'), title: 'Bella at 2:00 PM', body: 'Full groom. Bites' })])
  s.settings.alerts.before = 0
  expect(alertsFor(s, NOW)).toEqual([])
})
