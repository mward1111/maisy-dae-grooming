import { deleteClient, emptyState, newId, type Appt, type Client, type State, type Status } from './state'
import { addDays, dateOf, stamp } from './time'

/** A made-up shop, with 555-01xx numbers that belong to nobody. */
export function sampleState(now: Date): State {
  const s = emptyState(), today = dateOf(stamp(now)), id = newId
  s.ready = s.sample = true
  const client = (firstName: string, lastName: string, n: number, more = {}) => {
    const c = { id: id(), firstName, lastName, phone: `+1555555${String(100 + n).padStart(4, '0')}`, notes: '', prefersCall: false, noPromos: false, ...more }
    s.clients.push(c); return c.id
  }
  const pet = (clientId: number, name: string, breed: string, size: any, coat: any, more = {}) => {
    const p = { id: id(), clientId, name, breed, size, coat, alert: '', notes: '', rebookWeeks: 6, vaccines: [{ name: 'Rabies', expires: addDays(today, 200) }], active: true, ...more }
    s.pets.push(p); return p.id
  }
  const visit = (petId: number, day: number, time: string, serviceIds: number[], minutes: number, price: number, status: Status, setDaysAgo = 14) => {
    const a: Appt = { id: id(), petId, serviceIds, start: `${addDays(today, day)}T${time}`, minutes, price: price * 100, tax: 0, notes: '', status, moves: 0, timeSetAt: `${addDays(today, Math.min(day, 0) - setDaysAgo)}T10:00`, tell: true }
    s.appts.push(a); return a
  }
  const dana = client('Dana', 'Reyes', 1), sam = client('Sam', 'Kim', 2), lee = client('Lee', 'Parker', 3), jo = client('Jo', 'Abbott', 4, { prefersCall: true })
  const bella = pet(dana, 'Bella', 'Goldendoodle', 'large', 'curly', { alert: 'Bites when nails are done', usual: { serviceIds: [1], minutes: 150, price: 11000 } })
  const max = pet(sam, 'Max', 'Beagle', 'medium', 'short', { vaccines: [{ name: 'Rabies', expires: addDays(today, -9) }] })
  const coco = pet(lee, 'Coco', 'Shih Tzu', 'small', 'long')
  const ziggy = pet(jo, 'Ziggy', 'Husky', 'large', 'double', { notes: 'Loves peanut butter. Hates the dryer.' })
  const olive = pet(lee, 'Olive', 'Cavapoo', 'small', 'curly')
  visit(bella, -42, '09:00', [1], 150, 110, 'done'); visit(olive, -44, '13:00', [1], 105, 65, 'done'); visit(max, -30, '10:00', [2], 60, 50, 'done')
  visit(coco, 0, '08:30', [1], 90, 65, 'checked_in'); visit(bella, 0, '10:00', [1], 150, 110, 'confirmed')
  visit(max, 0, '13:00', [2, 6], 75, 65, 'unconfirmed'); visit(ziggy, 0, '14:30', [2, 5], 120, 90, 'confirmed')
  visit(max, 2, '09:00', [6], 15, 15, 'unconfirmed'); visit(coco, 4, '11:00', [6, 7], 30, 25, 'unconfirmed', 0)
  s.texts = s.appts.filter(a => a.start.slice(0, 10) === today).flatMap(a => (['booked', 'reminder'] as const).map((kind, i) => {
    const p = s.pets.find(x => x.id === a.petId)!
    return { key: `${kind}:${a.id}:0`, kind, clientId: p.clientId, petId: p.id, apptId: a.id, body: 'Sample text', at: `${addDays(today, i ? -2 : -14)}T10:05`, outcome: 'sent' as const }
  }))
  return s
}

/** Phone numbers only the made-up clients have. */
const isSample = (c: Client) => /^\+1555555010\d$/.test(c.phone)
export const realClients = (s: State) => s.clients.filter(c => !s.sample || !isSample(c))
/** The same book without the made-up clients. Anyone added since stays. */
export function clearSample(s: State): State {
  const out = structuredClone(s)
  if (out.sample) for (const c of out.clients.filter(isSample)) deleteClient(out, c.id)
  return Object.assign(out, { sample: false, ready: true })
}
