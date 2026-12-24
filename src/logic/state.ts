import { stamp } from './time'

export const SIZES = ['small', 'medium', 'large', 'xlarge'] as const
export const COATS = ['short', 'long', 'curly', 'double'] as const
export const KINDS = ['booked', 'moved', 'reminder', 'nudge', 'cancelled', 'ready', 'rebook', 'series', 'stopped'] as const
export type Size = (typeof SIZES)[number]
export type Coat = (typeof COATS)[number]
export type Kind = (typeof KINDS)[number]
export type Status = 'unconfirmed' | 'confirmed' | 'checked_in' | 'ready' | 'done' | 'cancelled' | 'no_show'

export interface Client {
  id: number; firstName: string; lastName: string; phone: string; notes: string
  prefersCall: boolean; noPromos: boolean
}
export interface Usual { serviceIds: number[]; minutes: number; price: number }
export interface Vaccine { name: string; expires: string }
export interface Pet {
  id: number; clientId: number; name: string; breed: string; size: Size; coat: Coat
  alert: string; notes: string; rebookWeeks: number; vaccines: Vaccine[]
  active: boolean; usual?: Usual; photo?: string
}
export interface Service {
  id: number; name: string; coatExtra: number; active: boolean; taxable: boolean
  sizes: Record<Size, { minutes: number; price: number }>
}
export interface Appt {
  id: number; petId: number; serviceIds: number[]; start: string; minutes: number; price: number
  /** In cents, on top of the price. Kept with the visit, so a new rate doesn't change old ones. */
  tax: number
  notes: string; status: Status
  /** How often it has moved; part of each text's key, so a move asks for new texts. */
  moves: number
  timeSetAt: string
  /** Whether to offer the booked, moved or cancelled text. */
  tell: boolean
  /** Shared by the visits of one repeating booking. */
  series?: number
  /** Shared by pets of one client booked to come together. They count as together while they start at the same time. */
  family?: number
}
/** 'opened' means the messages app was opened, but nobody has said whether the text went. */
export type Outcome = 'opened' | 'sent' | 'skipped'
export interface TextLog {
  key: string; kind: Kind; clientId: number; petId: number; apptId?: number
  body: string; at: string; outcome: Outcome
  /** What the client was told: each visit's start, or null for "it's off". Older records don't have it. */
  told?: Record<string, string | null>
  /** How often each visit had moved by then. */
  moves?: Record<string, number>
  ms?: number
  /** Its own name, and the names of the earlier records about each visit that it replaces. */
  uid?: string
  /** The names of records from other devices of this very same text, joined into this one. */
  also?: string[]
  over?: Record<string, string[]>
}
export interface Settings {
  shopName: string; openTime: string; closeTime: string; closedDays: number[]
  capacity: number; remindDays: number; /** Only what the shop has. A kind added later is missing here until someone edits it. */
  wording: Partial<Record<Kind, string>>; lastBackup: string | null
  /** Thousandths of a percent: 8250 is 8.25%. */
  taxRate: number
  alerts: { texts: boolean; textsTime: string; before: number }
  /** Set while calendar apps can subscribe. The key is part of the link and unlocks the calendar. */
  calendar: { key: string; people: boolean } | null
  /** Where the shop is, such as 'America/Chicago', so travelling with a phone doesn't shift its times. */
  zone: string | null
}
/** Raise this, and teach `upgrade` the old shape, whenever saved data changes shape. */
export const VERSION = 4
export interface State {
  version: typeof VERSION; ready: boolean; sample: boolean
  settings: Settings; clients: Client[]; pets: Pet[]; services: Service[]; appts: Appt[]; texts: TextLog[]
}

/** A mistake the person can fix. The message is shown to them as it is. */
export class Problem extends Error {}

export const WORDING: Record<Kind, string> = {
  booked: 'Hi {client}, {pet} is booked at {shop} on {date} at {time}. {confirm}Need to change it? Just text back.',
  moved: "Hi {client}, {pet}'s appointment at {shop} is now {date} at {time}. {confirm}",
  reminder: 'Hi {client}, a reminder that {pet} is due at {shop} on {date} at {time}. {confirm}',
  nudge: "Hi {client}, we haven't heard back about {pet} tomorrow at {time} at {shop}. {confirm}",
  cancelled: "Hi {client}, {pet}'s appointment at {shop} on {date} at {time} is cancelled. Text back to rebook.",
  ready: 'Hi {client}, {pet} is all done and ready for pickup at {shop}!',
  rebook: 'Hi {client}, {pet} is due for a groom at {shop}. Text back and we will find a time.',
  series: "Hi {client}, here are {pet}'s visits at {shop}: {dates}. Need to change one? Just text back.",
  stopped: "Hi {client}, these visits for {pet} at {shop} are cancelled: {dates}. Text back to rebook.",
}
export const wordingOf = (s: State, kind: Kind) => s.settings.wording[kind] ?? WORDING[kind]
/** The kinds every version has known. Filling in newer ones would look like an edit made on this device. */
const FIRST = Object.fromEntries(Object.entries(WORDING).filter(([k]) => k !== 'series' && k !== 'stopped')) as Partial<Record<Kind, string>>

const sizes = (minutes: number[], price: number[]) =>
  Object.fromEntries(SIZES.map((z, i) => [z, { minutes: minutes[i], price: price[i] * 100 }])) as Service['sizes']

/** Placeholder numbers to edit, not market prices. */
export const starterServices = (): Service[] => [
  { id: 1, name: 'Full groom', coatExtra: 30, active: true, taxable: true, sizes: sizes([75, 90, 120, 150], [65, 75, 95, 120]) },
  { id: 2, name: 'Bath and brush', coatExtra: 15, active: true, taxable: true, sizes: sizes([45, 60, 75, 90], [40, 50, 65, 80]) },
  { id: 3, name: 'Puppy first groom', coatExtra: 0, active: true, taxable: true, sizes: sizes([45, 45, 60, 60], [45, 50, 55, 60]) },
  { id: 4, name: 'Face, feet and tidy', coatExtra: 0, active: true, taxable: true, sizes: sizes([30, 30, 45, 45], [30, 35, 40, 45]) },
  { id: 5, name: 'De-shedding', coatExtra: 0, active: true, taxable: true, sizes: sizes([15, 30, 30, 45], [15, 20, 25, 35]) },
  { id: 6, name: 'Nail trim', coatExtra: 0, active: true, taxable: true, sizes: sizes([15, 15, 15, 15], [15, 15, 18, 20]) },
  { id: 7, name: 'Teeth brushing', coatExtra: 0, active: true, taxable: true, sizes: sizes([15, 15, 15, 15], [10, 10, 12, 12]) },
]

export const emptyState = (): State => ({
  version: VERSION, ready: false, sample: false,
  settings: {
    shopName: 'Maisy Dae Grooming', openTime: '08:00', closeTime: '18:00', closedDays: [0],
    capacity: 1, remindDays: 2, wording: { ...FIRST }, lastBackup: null,
    taxRate: 0, alerts: { texts: true, textsTime: '08:30', before: 0 }, calendar: null, zone: null,
  },
  clients: [], pets: [], services: starterServices(), appts: [], texts: [],
})

/** Random, so two devices that are offline can't pick the same one. */
export const newId = () => Math.floor(Math.random() * 9e15) + 1e6

/** Turns data saved by any earlier version into today's shape, losing nothing. */
export function upgrade(raw: any): State {
  if (raw.version > VERSION) throw new Problem('This data was saved by a newer version of the app. Reload to update.')
  const base = emptyState(), { nextId: _, ...rest } = raw
  return {
    ...base, ...rest, version: VERSION,
    settings: {
      ...base.settings, ...raw.settings, wording: { ...base.settings.wording, ...raw.settings.wording },
      alerts: { ...base.settings.alerts, ...raw.settings.alerts },
    },
    services: raw.services.map((x: Service) => ({ ...x, taxable: x.taxable ?? true })),
    appts: raw.appts.map((a: Appt) => ({ ...a, tax: a.tax ?? 0 })),
  }
}

export const normalizePhone = (raw: string) => {
  const d = raw.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '')
  return d.length === 10 ? '+1' + d : null
}
export const formatPhone = (p: string) => p.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3')
export const parseDollars = (raw: string) => {
  const s = raw.replace(/[$,\s]/g, '')
  return /^\d{1,6}(\.\d{1,2})?$/.test(s) ? Math.round(Number(s) * 100) : null
}
export const dollars = (cents: number) => '$' + (cents % 100 ? (cents / 100).toFixed(2) : String(cents / 100))

const find = <T extends { id: number }>(list: T[], id: number, what: string) => {
  const x = list.find(i => i.id === id)
  if (!x) throw new Problem(`That ${what} no longer exists.`)
  return x
}
export const getClient = (s: State, id: number) => find(s.clients, id, 'client')
export const getPet = (s: State, id: number) => find(s.pets, id, 'pet')
export const getAppt = (s: State, id: number) => find(s.appts, id, 'appointment')
/** "Bella, Coco and Pip", in the same order on every device. */
export const petNames = (pets: Pet[]) => { const n = [...new Set(pets.map(p => p.name))].sort((a, b) => a.localeCompare(b)); return n.length > 1 ? `${n.slice(0, -1).join(', ')} and ${n.at(-1)}` : n[0] ?? '' }
export const fullName = (c: Client) => `${c.firstName} ${c.lastName}`.trim()
export const serviceNames = (s: State, ids: number[]) =>
  ids.map(id => s.services.find(x => x.id === id)?.name ?? 'Removed service').join(', ')

export function saveClient(s: State, input: Omit<Client, 'id'> & { id?: number }): Client {
  const phone = normalizePhone(input.phone)
  if (!input.firstName.trim()) throw new Problem("Enter the client's first name.")
  if (!phone) throw new Problem('Enter a 10-digit phone number.')
  const taken = s.clients.find(c => c.phone === phone && c.id !== input.id)
  if (taken) throw new Problem(`${fullName(taken)} already has this number.`)
  const values = { ...input, firstName: input.firstName.trim(), lastName: input.lastName.trim(), phone }
  if (input.id) return Object.assign(getClient(s, input.id), values)
  const c: Client = { ...values, id: newId() }
  s.clients.push(c)
  return c
}

export function savePet(s: State, input: Omit<Pet, 'id' | 'active' | 'usual' | 'photo'> & { id?: number }): Pet {
  if (!input.name.trim()) throw new Problem("Enter the pet's name.")
  if (!Number.isInteger(input.rebookWeeks) || input.rebookWeeks < 1 || input.rebookWeeks > 104)
    throw new Problem('Weeks between visits must be 1 to 104.')
  getClient(s, input.clientId)
  const values = { ...input, name: input.name.trim() }
  if (input.id) return Object.assign(getPet(s, input.id), values)
  const p: Pet = { ...values, id: newId(), active: true }
  s.pets.push(p)
  return p
}

export function saveService(s: State, input: Omit<Service, 'id'> & { id?: number }): Service {
  if (!input.name.trim()) throw new Problem('Enter a name for the service.')
  const okMinutes = (n: number, min: number) => Number.isInteger(n) && n >= min && n <= 600
  if (!okMinutes(input.coatExtra, 0)) throw new Problem('Extra coat time must be 0 to 600 minutes.')
  for (const z of SIZES) {
    if (!okMinutes(input.sizes[z].minutes, 5)) throw new Problem('Each length must be 5 to 600 minutes.')
    if (!Number.isInteger(input.sizes[z].price) || input.sizes[z].price < 0) throw new Problem('Enter each price in dollars, like 65 or 65.50.')
  }
  const values = { ...input, name: input.name.trim() }
  if (input.id) return Object.assign(find(s.services, input.id, 'service'), values)
  const x: Service = { ...values, id: newId() }
  s.services.push(x)
  return x
}

export function searchClients(s: State, q: string): Client[] {
  const text = q.trim().toLowerCase(), digits = q.replace(/\D/g, '')
  return s.clients
    .filter(c => !text
      || fullName(c).toLowerCase().includes(text)
      || s.pets.some(p => p.clientId === c.id && p.name.toLowerCase().includes(text))
      || (digits.length >= 3 && c.phone.includes(digits)))
    .sort((a, b) => fullName(a).localeCompare(fullName(b)))
}

export const markBackedUp = (s: State, now: Date) => { s.settings.lastBackup = stamp(now) }

/** Removes a client with their pets, appointments and text history. */
export function deleteClient(s: State, id: number) {
  getClient(s, id)
  const pets = new Set(s.pets.filter(p => p.clientId === id).map(p => p.id))
  s.clients = s.clients.filter(c => c.id !== id)
  s.pets = s.pets.filter(p => !pets.has(p.id))
  s.appts = s.appts.filter(a => !pets.has(a.petId))
  s.texts = s.texts.filter(t => t.clientId !== id)
}
