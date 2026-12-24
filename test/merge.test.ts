import { expect, test } from 'vitest'
import { changes, mergeIn, type Base } from '../src/logic/merge'
import { deleteClient, type State } from '../src/logic/state'
import { doubleBooked, move, setStatus } from '../src/logic/booking'
import { bookAt, NOW, seed } from './helpers'

/** A tiny stand-in for the server and two devices that start out the same. */
function world() {
  const x = seed(), rows = new Map<string, { rev: number; value: any }>()
  let rev = 0
  const device = (state: State) => {
    const base: Base = {}
    let seen = 0
    return {
      state,
      sync() {
        for (let i = 0; i < 5; i++) {
          mergeIn(this.state, base, [...rows].filter(([, r]) => r.rev > seen).map(([k, r]) => ({ k, ...structuredClone(r) })))
          seen = rev
          const out = changes(this.state, base)
          if (!out.length) return
          for (const c of out) { rows.set(c.k, { rev: ++rev, value: structuredClone(c.value) }); if (c.value) base[c.k] = { rev, value: structuredClone(c.value) }; else delete base[c.k] }
        }
        throw new Error('never settled')
      },
    }
  }
  const a = device(x.s); a.sync()
  const b = device(structuredClone(x.s)); b.sync()
  return { ...x, a, b, both() { a.sync(); b.sync(); a.sync() } }
}

test('new entries from both devices arrive on both', () => {
  const { a, b, both, bella, max } = world()
  bookAt(a.state, bella.id, '2027-01-12 10:00'); bookAt(b.state, max.id, '2027-01-13 10:00')
  both()
  expect(a.state.appts).toHaveLength(2)
  expect(b.state.appts.map(x => x.start).sort()).toEqual(a.state.appts.map(x => x.start).sort())
})
test('edits to different parts of one pet are both kept', () => {
  const { a, b, both, bella } = world()
  a.state.pets.find(p => p.id === bella.id)!.alert = 'Bites'
  a.state.pets.find(p => p.id === bella.id)!.alert = 'Bites a lot'
  b.state.pets.find(p => p.id === bella.id)!.notes = 'Hates the dryer'
  both()
  for (const d of [a, b]) expect(d.state.pets.find(p => p.id === bella.id)).toMatchObject({ alert: 'Bites a lot', notes: 'Hates the dryer' })
})
test('confirming the old time never confirms a new time', () => {
  const { a, b, both, bella } = world()
  const id = bookAt(a.state, bella.id, '2027-01-12 10:00').id
  both()
  move(a.state, id, { date: '2027-01-14', time: '09:00', minutes: 60, tell: true }, NOW)
  setStatus(b.state, id, 'confirmed', NOW)
  both()
  for (const d of [a, b]) expect(d.state.appts[0]).toMatchObject({ start: '2027-01-14T09:00', status: 'unconfirmed', moves: 1 })
})
test('deleting wins, and nothing is left pointing at a missing client', () => {
  const { a, b, both, dana, bella } = world()
  deleteClient(a.state, dana.id)
  bookAt(b.state, bella.id, '2027-01-12 10:00')
  both()
  for (const d of [a, b]) { expect(d.state.clients).toHaveLength(1); expect(d.state.appts).toEqual([]); expect(d.state.pets.some(p => p.clientId === dana.id)).toBe(false) }
})
test('two offline bookings for one time are both kept and flagged', () => {
  const { a, b, both, bella, max } = world()
  const first = bookAt(a.state, bella.id, '2027-01-12 10:00')
  expect(doubleBooked(a.state, first)).toBe(false)
  bookAt(b.state, max.id, '2027-01-12 10:30')
  both()
  for (const d of [a, b]) expect(d.state.appts.map(x => doubleBooked(d.state, x))).toEqual([true, true])
})
test('settings merge, but the last backup date stays with its device', () => {
  const { a, b, both } = world()
  a.state.settings.taxRate = 8250; a.state.settings.wording.ready = 'Done!'
  b.state.settings.capacity = 3; b.state.settings.wording.nudge = 'Hello?'; b.state.settings.lastBackup = '2027-01-01T10:00'
  both()
  for (const d of [a, b]) expect(d.state.settings).toMatchObject({ taxRate: 8250, capacity: 3, wording: { ready: 'Done!', nudge: 'Hello?' } })
  expect(a.state.settings.lastBackup).toBeNull()
})
test('joining takes the shop as it is, not this device\'s defaults', () => {
  const { a } = world(), fresh = structuredClone(a.state)
  fresh.settings.shopName = 'Default'
  mergeIn(fresh, {}, [{ k: 'settings', rev: 1, value: { ...a.state.settings, shopName: 'Paws' } }], true)
  expect(fresh.settings.shopName).toBe('Paws')
})
