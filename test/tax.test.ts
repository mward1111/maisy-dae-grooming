import { expect, test } from 'vitest'
import { bookAt, NOW, past, seed } from './helpers'
import { applyTax, monthDays, monthTotals, parsePercent, percent, setStatus, taxFor } from '../src/logic/booking'

test('rates', () => {
  expect(parsePercent('8.25')).toBe(8250)
  expect(parsePercent('8.875%')).toBe(8875)
  expect(parsePercent('0')).toBe(0)
  for (const bad of ['', 'abc', '-1', '100', '8.1234']) expect(parsePercent(bad)).toBeNull()
  expect(percent(8250)).toBe('8.25')
  expect(percent(7000)).toBe('7')
})
test('tax on a visit', () => {
  const { s } = seed()
  expect(taxFor(s, 8000, [101], 'large')).toBe(0)
  s.settings.taxRate = 8250
  expect(taxFor(s, 8000, [101], 'large')).toBe(660)
  expect(taxFor(s, 9950, [101], 'large')).toBe(821) // 820.875
  s.services[1].taxable = false // $15 nail trim beside an $80 groom
  expect(taxFor(s, 9500, [101, 102], 'large')).toBe(660)
  expect(taxFor(s, 1500, [102], 'large')).toBe(0)
  s.services[0].sizes.large.price = 0; s.services[1].sizes.large.price = 0
  expect(taxFor(s, 1000, [101], 'large')).toBe(83)
})
test('booking stores the tax, so a later rate change leaves it alone', () => {
  const { s, bella, max } = seed()
  s.settings.taxRate = 8250
  const a = bookAt(s, bella.id, '2027-01-12 10:00')
  s.settings.taxRate = 10000
  expect(a.tax).toBe(660)
  const done = past(s, max.id, '2027-01-02 10:00', 60)
  applyTax(s, NOW)
  expect([a.tax, done.tax]).toEqual([800, 0])
})
test('month grid and totals', () => {
  expect(monthDays('2027-02')[0]).toBe('2027-01-31')
  expect(monthDays('2027-02')).toHaveLength(35)
  expect(monthDays('2027-05')).toHaveLength(42)
  const { s, bella, max } = seed()
  s.settings.taxRate = 10000
  const a = bookAt(s, bella.id, '2027-01-12 10:00'); bookAt(s, max.id, '2027-01-13 10:00')
  for (const to of ['checked_in', 'ready', 'done'] as const) setStatus(s, a.id, to, NOW)
  setStatus(s, bookAt(s, max.id, '2027-01-20 10:00').id, 'cancelled', NOW)
  expect(monthTotals(s, '2027-01')).toEqual({ booked: 2, done: 1, price: 8000, tax: 800 })
})
