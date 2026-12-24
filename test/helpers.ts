import { emptyState, newId, savePet, saveClient, type State, type Appt, type Status } from '../src/logic/state'
import { book } from '../src/logic/booking'

/** A Date in the device's own time, from 'YYYY-MM-DD HH:mm'. */
export const at = (s: string) => new Date(s.replace(' ', 'T') + ':00')
export const NOW = at('2027-01-04 10:00')

export function seed() {
  const s = emptyState()
  s.settings.shopName = 'Paws'
  s.services = [
    { id: 101, name: 'Full groom', coatExtra: 30, active: true, taxable: true, sizes: { small: { minutes: 60, price: 6000 }, medium: { minutes: 75, price: 7000 }, large: { minutes: 90, price: 8000 }, xlarge: { minutes: 120, price: 10000 } } },
    { id: 102, name: 'Nail trim', coatExtra: 0, active: true, taxable: true, sizes: { small: { minutes: 15, price: 1500 }, medium: { minutes: 15, price: 1500 }, large: { minutes: 15, price: 1500 }, xlarge: { minutes: 15, price: 1500 } } },
  ]
  const dana = saveClient(s, { firstName: 'Dana', lastName: 'Reyes', phone: '(555) 234-5678', notes: '', prefersCall: false, noPromos: false })
  const sam = saveClient(s, { firstName: 'Sam', lastName: 'Kim', phone: '555-234-9999', notes: '', prefersCall: false, noPromos: false })
  const pet = (clientId: number, name: string, extra = {}) => savePet(s, { clientId, name, breed: '', size: 'large', coat: 'curly', alert: '', notes: '', rebookWeeks: 6, vaccines: [{ name: 'Rabies', expires: '2028-01-01' }], ...extra })
  return { s, dana, sam, bella: pet(dana.id, 'Bella', { alert: 'Bites' }), max: pet(sam.id, 'Max'), coco: pet(dana.id, 'Coco'), rex: pet(sam.id, 'Rex'), pet }
}

export const bookAt = (s: State, petId: number, start: string, minutes = 60, extra: { now?: Date; tell?: boolean } = {}): Appt =>
  book(s, { petId, serviceIds: [101], date: start.slice(0, 10), time: start.slice(11), minutes, price: 8000, notes: '', tell: extra.tell ?? true }, extra.now ?? NOW)

export const past = (s: State, petId: number, start: string, minutes: number, status: Status = 'done', serviceIds = [101]) => {
  const a: Appt = { id: newId(), petId, serviceIds, start: start.replace(' ', 'T'), minutes, price: 7500, tax: 0, notes: '', status, moves: 0, timeSetAt: start.replace(' ', 'T'), tell: true }
  s.appts.push(a)
  return a
}
