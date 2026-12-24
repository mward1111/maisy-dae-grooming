import { describe, expect, test } from 'vitest'
import { deactivatePet, move, setStatus } from '../src/logic/booking'
import { dueBack, logText, saveWording, textLink, textsToSend, writeText } from '../src/logic/texts'
import { dailyAlarm } from '../src/logic/ics'
import type { State } from '../src/logic/state'
import { at, bookAt, NOW, past, seed } from './helpers'

const kinds = (s: State, when: string) => textsToSend(s, at(when)).map(t => t.kind)
const send = (s: State, when: string, outcome: 'sent' | 'skipped' | 'opened' = 'sent') => {
  const t = textsToSend(s, at(when))[0]
  logText(s, t, outcome, at(when))
  return t
}
/** Bella, Tue Jan 12 2 PM, booked Jan 4. */
const ready = () => { const x = seed(); return { ...x, a: bookAt(x.s, x.bella.id, '2027-01-12 14:00') } }

describe('when each text is offered', () => {
  test('booked straight away, once', () => {
    const { s } = ready()
    expect(send(s, '2027-01-04 10:01').body).toBe('Hi Dana, Bella is booked at Paws on Tue Jan 12 at 2:00 PM. Reply YES to confirm. Need to change it? Just text back.')
    expect(kinds(s, '2027-01-04 10:02')).toEqual([])
  })
  test('reminder from two days before, then a nudge the day before', () => {
    const { s } = ready()
    send(s, '2027-01-04 10:01')
    expect(kinds(s, '2027-01-09 23:59')).toEqual([])
    expect(kinds(s, '2027-01-10 08:00')).toEqual(['reminder'])
    send(s, '2027-01-10 08:00')
    expect(kinds(s, '2027-01-10 20:00')).toEqual([])
    expect(kinds(s, '2027-01-11 08:00')).toEqual(['nudge'])
    send(s, '2027-01-11 08:00')
    expect(kinds(s, '2027-01-11 09:00')).toEqual([])
    expect(kinds(s, '2027-01-12 09:00')).toEqual([])
  })
  test('confirmed clients get a reminder that does not ask again, and no nudge', () => {
    const { s, a } = ready()
    send(s, '2027-01-04 10:01')
    setStatus(s, a.id, 'confirmed', NOW)
    expect(send(s, '2027-01-10 08:00').body).toBe('Hi Dana, a reminder that Bella is due at Paws on Tue Jan 12 at 2:00 PM.')
    expect(kinds(s, '2027-01-11 08:00')).toEqual([])
  })
  test('app not opened for days: one text, never a stale one', () => {
    const { s } = ready()
    expect(kinds(s, '2027-01-11 08:00')).toEqual(['reminder'])
    expect(kinds(s, '2027-01-12 14:00')).toEqual([])
    expect(kinds(s, '2027-01-20 08:00')).toEqual([])
  })
  test('nudge never says tomorrow on the day itself', () => {
    const { s } = ready()
    send(s, '2027-01-10 08:00')
    expect(kinds(s, '2027-01-12 08:00')).toEqual([])
  })
  test('booked at short notice: no separate reminder', () => {
    const { s, max } = seed()
    bookAt(s, max.id, '2027-01-06 10:00', 60, { now: at('2027-01-04 12:00') })
    send(s, '2027-01-04 12:01')
    expect(kinds(s, '2027-01-04 13:00')).toEqual([])
    expect(kinds(s, '2027-01-05 09:00')).toEqual(['nudge'])
  })
  test('moved: the old text is gone, a new one names the new time, every time', () => {
    const { s, a } = ready()
    send(s, '2027-01-04 10:01')
    for (const time of ['15:00', '14:00', '15:00']) {
      move(s, a.id, { date: '2027-01-12', time, minutes: 60, tell: true }, NOW)
      expect(kinds(s, '2027-01-04 11:00')).toEqual(['moved'])
      expect(send(s, '2027-01-04 11:00').body).toContain(time === '15:00' ? '3:00 PM' : '2:00 PM')
    }
  })
  test('cancelled, and ready', () => {
    const { s, a, max } = ready()
    setStatus(s, a.id, 'cancelled', NOW)
    expect(send(s, '2027-01-04 11:00').kind).toBe('cancelled')
    expect(kinds(s, '2027-01-04 11:00')).toEqual([])
    const b = bookAt(s, max.id, '2027-01-04 11:00', 60, { tell: false })
    setStatus(s, b.id, 'checked_in', NOW)
    setStatus(s, b.id, 'ready', NOW)
    expect(send(s, '2027-01-04 12:00').body).toBe('Hi Sam, Max is all done and ready for pickup at Paws!')
    setStatus(s, b.id, 'checked_in', NOW)
    setStatus(s, b.id, 'ready', NOW)
    expect(kinds(s, '2027-01-04 12:00')).toEqual([])
  })
  test('choosing not to tell the client', () => {
    const { s, bella } = seed()
    const a = bookAt(s, bella.id, '2027-01-12 14:00', 60, { tell: false })
    expect(kinds(s, '2027-01-04 11:00')).toEqual([])
    expect(kinds(s, '2027-01-10 11:00')).toEqual(['reminder'])
    setStatus(s, a.id, 'cancelled', NOW, false)
    expect(kinds(s, '2027-01-10 11:00')).toEqual([])
  })
  test('inactive pet: nothing', () => {
    const { s, bella } = ready()
    deactivatePet(s, bella.id, NOW)
    expect(kinds(s, '2027-01-04 11:00')).toEqual([])
    expect(kinds(s, '2027-01-10 11:00')).toEqual([])
  })
})

describe('sending', () => {
  test('opened is not sent: it stays until someone says', () => {
    const { s } = ready()
    send(s, '2027-01-04 10:01', 'opened')
    expect(textsToSend(s, at('2027-01-04 10:02'))[0].opened).toBe(true)
    logText(s, textsToSend(s, at('2027-01-04 10:02'))[0], 'sent', at('2027-01-04 10:03'))
    expect(kinds(s, '2027-01-04 10:04')).toEqual([])
    expect(s.texts).toHaveLength(1)
  })
  test('odd names come out exactly', () => {
    const { s, dana, bella, a } = ready()
    dana.firstName = '$&'; bella.name = '{shop} <b>"O\'Neil"'
    expect(writeText(s, 'ready', bella.id, a)).toBe('Hi $&, {shop} <b>"O\'Neil" is all done and ready for pickup at Paws!')
  })
  test('links work on iPhone and Android', () =>
    expect(textLink('+15552345678', 'A & B?')).toBe('sms:+15552345678?&body=A%20%26%20B%3F'))
  test('people who prefer calls', () => {
    const { s, dana } = ready()
    dana.prefersCall = true
    expect(textsToSend(s, NOW)[0].by).toBe('call')
  })
  test('wording is checked', () => {
    const { s } = seed()
    expect(() => saveWording(s, 'ready', 'Hi {pett}')).toThrow('{pett}')
    expect(() => saveWording(s, 'ready', '  ')).toThrow()
    saveWording(s, 'ready', '{pet} is ready')
    expect(s.settings.wording.ready).toBe('{pet} is ready')
  })
})

describe('due back', () => {
  test('who is due', () => { // Feb 16; six-week pets
    const { s, bella, max, coco, rex } = seed(), now = at('2027-02-16 09:00')
    past(s, bella.id, '2027-01-12 10:00', 60); past(s, max.id, '2027-01-20 10:00', 60)
    past(s, coco.id, '2027-01-05 10:00', 60); bookAt(s, coco.id, '2027-03-01 10:00', 60, { now })
    past(s, rex.id, '2027-01-05 10:00', 60); deactivatePet(s, rex.id, now)
    const due = dueBack(s, now)
    expect(due.map(d => [d.pet.name, d.dueOn])).toEqual([['Bella', '2027-02-23']])
    logText(s, due[0].text!, 'sent', now)
    expect(dueBack(s, now)[0]).toMatchObject({ lastTexted: '2027-02-16', text: null })
    expect(dueBack(s, at('2027-03-05 09:00')).find(d => d.pet.id === bella.id)!.text).not.toBeNull()
  })
  test('skipping puts it off for two weeks', () => {
    const { s, bella } = seed()
    past(s, bella.id, '2026-11-01 10:00', 60)
    logText(s, dueBack(s, NOW)[0].text!, 'skipped', NOW)
    expect(dueBack(s, NOW)[0]).toMatchObject({ text: null, lastTexted: null, skippedOn: '2027-01-04' })
    expect(dueBack(s, at('2027-01-18 10:00'))[0].text).not.toBeNull()
  })
  test('left out of due-back texts', () => {
    const { s, bella, dana } = seed()
    past(s, bella.id, '2026-11-01 10:00', 60)
    dana.noPromos = true
    expect(dueBack(s, NOW)[0].text).toBeNull()
  })
})

test('daily alarm file', () => {
  const f = dailyAlarm('Maisy Dae, Grooming', '08:30', at('2027-01-04 10:00'))
  expect(f).toContain('DTSTART:20270105T083000\r\n')
  expect(f).toContain('RRULE:FREQ=DAILY\r\n')
  expect(f).toContain('SUMMARY:Maisy Dae\\, Grooming: check texts to send\r\n')
  expect(f).toContain('TRIGGER:PT0M\r\n')
})
