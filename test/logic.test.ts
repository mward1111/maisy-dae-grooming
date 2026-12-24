import { describe, expect, test } from 'vitest'
import { addDays, addMinutes, dateLabel, daysBetween, stamp, timeLabel, validDate } from '../src/logic/time'
import { deleteClient, dollars, formatPhone, normalizePhone, parseDollars, saveClient, savePet, searchClients, starterServices } from '../src/logic/state'
import { deactivatePet, move, openTimes, setStatus, suggest, warnings } from '../src/logic/booking'
import { at, bookAt, NOW, past, seed } from './helpers'

describe('dates, phones and money', () => {
  test('dates', () => {
    expect(stamp(at('2027-01-12 14:05'))).toBe('2027-01-12T14:05')
    expect(addDays('2027-03-15', -2)).toBe('2027-03-13')
    expect(addDays('2027-12-31', 1)).toBe('2028-01-01')
    expect(addMinutes('2027-01-12T23:30', 45)).toBe('2027-01-13T00:15')
    expect(daysBetween('2027-03-13', '2027-03-15')).toBe(2)
    expect(dateLabel('2027-01-12T14:00')).toBe('Tue Jan 12')
    expect(timeLabel('2027-01-12T14:00')).toBe('2:00 PM')
    expect(timeLabel('2027-01-12T00:15')).toBe('12:15 AM')
    expect(validDate('2027-02-30')).toBe(false)
  })
  test('phones', () => {
    expect(normalizePhone('(555) 234-5678')).toBe('+15552345678')
    expect(normalizePhone('1 555 234 5678')).toBe('+15552345678')
    expect(normalizePhone('234-5678')).toBeNull()
    expect(formatPhone('+15552345678')).toBe('(555) 234-5678')
  })
  test('money', () => {
    expect(parseDollars('$80.50')).toBe(8050)
    expect(parseDollars('19.99')).toBe(1999)
    expect(parseDollars('abc')).toBeNull()
    expect(parseDollars('-5')).toBeNull()
    expect(dollars(8000)).toBe('$80')
    expect(dollars(8050)).toBe('$80.50')
  })
})

describe('clients and pets', () => {
  test('one client per phone, and a real phone', () => {
    const { s } = seed()
    const c = { firstName: 'Eve', lastName: '', notes: '', prefersCall: false, noPromos: false }
    expect(() => saveClient(s, { ...c, phone: '555.234.5678' })).toThrow('Dana Reyes already has this number')
    expect(() => saveClient(s, { ...c, phone: '12' })).toThrow('10-digit')
    expect(() => saveClient(s, { ...c, firstName: ' ', phone: '5552340000' })).toThrow('first name')
  })
  test('editing keeps the same client', () => {
    const { s, dana } = seed()
    saveClient(s, { ...dana, lastName: 'Ruiz' })
    expect(s.clients).toHaveLength(2)
    expect(s.clients[0].lastName).toBe('Ruiz')
  })
  test('deleting a client takes only their own records', () => {
    const { s, dana, max } = seed()
    bookAt(s, max.id, '2027-01-12 10:00')
    deleteClient(s, dana.id)
    expect([s.clients.length, s.pets.length, s.appts.length]).toEqual([1, 2, 1])
  })
  test('search by client, pet or phone', () => {
    const { s, dana } = seed()
    for (const q of ['dana', 'BELLA', '234-5678', 'dana rey']) expect(searchClients(s, q).map(c => c.id)).toEqual([dana.id])
    expect(searchClients(s, '')).toHaveLength(2)
  })
  test('starter services have every size', () => {
    for (const x of starterServices()) for (const z of ['small', 'medium', 'large', 'xlarge'] as const) {
      expect(x.sizes[z].minutes).toBeGreaterThan(0)
      expect(x.sizes[z].price).toBeGreaterThan(0)
    }
  })
})

describe('suggested length and price', () => {
  test('shop preset by size plus coat', () => {
    const { s, bella } = seed()
    expect(suggest(s, bella.id, [101])).toEqual({ minutes: 120, price: 8000, from: 'preset' })
    expect(suggest(s, bella.id, [101, 102])).toEqual({ minutes: 135, price: 9500, from: 'preset' })
  })
  test('last finished visit sets the length, at the current price', () => {
    const { s, bella } = seed()
    past(s, bella.id, '2026-10-01 10:00', 150)
    past(s, bella.id, '2026-11-01 10:00', 45, 'cancelled')
    expect(suggest(s, bella.id, [101])).toEqual({ minutes: 150, price: 8000, from: 'last visit' })
    expect(suggest(s, bella.id, [101, 102]).from).toBe('preset')
  })
  test("the pet's saved usual wins", () => {
    const { s, bella } = seed()
    past(s, bella.id, '2026-10-01 10:00', 150)
    bella.usual = { serviceIds: [102, 101], minutes: 140, price: 9900 }
    expect(suggest(s, bella.id, [101, 102])).toEqual({ minutes: 140, price: 9900, from: 'usual' })
    expect(suggest(s, bella.id, [101]).from).toBe('last visit')
  })
})

describe('booking', () => {
  test('overlap blocked, back-to-back fine', () => {
    const { s, bella, max } = seed()
    bookAt(s, bella.id, '2027-01-12 10:00')
    expect(() => bookAt(s, max.id, '2027-01-12 10:30')).toThrow('full')
    expect(() => bookAt(s, max.id, '2027-01-12 09:30')).toThrow('full')
    bookAt(s, max.id, '2027-01-12 11:00')
    expect(s.appts).toHaveLength(2)
  })
  test('a double tap is refused', () => {
    const { s, bella } = seed()
    bookAt(s, bella.id, '2027-01-12 10:00')
    expect(() => bookAt(s, bella.id, '2027-01-12 10:00')).toThrow('Bella already has an appointment')
  })
  test('two pets at once counts pets at the same moment', () => {
    const { s, bella, max, coco, rex } = seed()
    s.settings.capacity = 2
    bookAt(s, bella.id, '2027-01-12 10:00')
    bookAt(s, max.id, '2027-01-12 11:00')
    bookAt(s, coco.id, '2027-01-12 10:30')
    expect(() => bookAt(s, rex.id, '2027-01-12 10:45', 30)).toThrow('full')
  })
  test('bad input', () => {
    const { s, bella } = seed()
    expect(() => bookAt(s, bella.id, '2027-02-30 10:00')).toThrow('day')
    expect(() => bookAt(s, bella.id, '2027-01-12 10:00', 0)).toThrow('minutes')
    expect(() => bookAt(s, bella.id, '2027-01-12 10:00', NaN)).toThrow('minutes')
    expect(() => bookAt(s, bella.id, '2027-01-03 10:00')).toThrow('passed')
    bookAt(s, bella.id, '2027-01-04 08:00') // earlier today: logging a walk-in
  })
  test('cancelling frees the slot and is final', () => {
    const { s, bella, max } = seed()
    const a = bookAt(s, bella.id, '2027-01-12 10:00')
    setStatus(s, a.id, 'cancelled', NOW)
    bookAt(s, max.id, '2027-01-12 10:00')
    expect(() => setStatus(s, a.id, 'confirmed', NOW)).toThrow()
  })
  test('moving resets confirmation and ignores itself', () => {
    const { s, bella } = seed()
    const a = bookAt(s, bella.id, '2027-01-12 10:00')
    setStatus(s, a.id, 'confirmed', NOW)
    move(s, a.id, { date: '2027-01-12', time: '10:15', minutes: 60, tell: true }, at('2027-01-05 09:00'))
    expect(a).toMatchObject({ start: '2027-01-12T10:15', status: 'unconfirmed', moves: 1, timeSetAt: '2027-01-05T09:00' })
  })
  test('saving the same time does not reset anything', () => {
    const { s, bella } = seed()
    const a = bookAt(s, bella.id, '2027-01-12 10:00')
    setStatus(s, a.id, 'confirmed', NOW)
    move(s, a.id, { date: '2027-01-12', time: '10:00', minutes: 90, tell: true }, NOW)
    expect(a).toMatchObject({ minutes: 90, status: 'confirmed', moves: 0 })
  })
  test('mis-taps step back', () => {
    const { s, bella } = seed()
    const a = bookAt(s, bella.id, '2027-01-12 10:00')
    for (const to of ['checked_in', 'ready', 'checked_in', 'ready', 'done', 'ready', 'done'] as const) setStatus(s, a.id, to, NOW)
    expect(a.status).toBe('done')
    expect(() => setStatus(s, a.id, 'cancelled', NOW)).toThrow()
  })
  test('open times fit the hours, the closed day and other pets', () => {
    const { s, bella, max } = seed()
    Object.assign(s.settings, { openTime: '09:00', closeTime: '12:00', closedDays: [0] })
    bookAt(s, bella.id, '2027-01-12 10:00')
    expect(openTimes(s, { petId: max.id, date: '2027-01-12', minutes: 60 }, NOW)).toEqual(['09:00', '11:00'])
    expect(openTimes(s, { petId: max.id, date: '2027-01-17', minutes: 60 }, NOW)).toEqual([])
    expect(openTimes(s, { petId: max.id, date: '2027-01-04', minutes: 60 }, NOW)).toEqual(['10:00', '10:30', '11:00'])
  })
})

describe('warnings and inactive pets', () => {
  test('judged on the appointment day', () => {
    const { s, bella, pet, dana } = seed()
    bella.vaccines = [{ name: 'Rabies', expires: '2027-01-10' }]
    expect(warnings(bella, '2027-01-10')).toEqual([{ level: 'danger', text: 'Bites' }])
    expect(warnings(bella, '2027-01-12')).toEqual([{ level: 'danger', text: 'Bites' }, { level: 'danger', text: 'Rabies expired Jan 10' }])
    const calm = pet(dana.id, 'Pip', { vaccines: [] })
    expect(warnings(calm, '2027-01-12')).toEqual([{ level: 'note', text: 'No vaccines on file' }])
    expect(s.pets).toContain(calm)
  })
  test('inactive cancels only future visits and blocks booking', () => {
    const { s, bella } = seed()
    const old = past(s, bella.id, '2026-12-01 10:00', 60)
    const next = bookAt(s, bella.id, '2027-01-12 10:00')
    deactivatePet(s, bella.id, NOW)
    expect([old.status, next.status, next.tell, bella.active]).toEqual(['done', 'cancelled', false, false])
    expect(() => bookAt(s, bella.id, '2027-01-13 10:00')).toThrow('inactive')
  })
  test('editing a pet keeps its usual and photo', () => {
    const { s, bella } = seed()
    bella.usual = { serviceIds: [101], minutes: 100, price: 9000 }
    savePet(s, { id: bella.id, clientId: bella.clientId, name: 'Bella B', breed: 'Poodle', size: 'small', coat: 'curly', alert: '', notes: '', rebookWeeks: 4, vaccines: [] })
    expect(s.pets.find(p => p.id === bella.id)).toMatchObject({ name: 'Bella B', size: 'small', usual: { minutes: 100 } })
  })
})
