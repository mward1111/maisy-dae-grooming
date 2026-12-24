import { getAppt, getPet, newId, Problem, type Appt, type Pet, type Size, type State, type Status } from './state'
import { forgetArrival, noteArrival, noteInPerson, noteOlder } from './told'
import { addDays, addMinutes, dateOf, shortDate, stamp, timeOf, validDate, validTime, weekday } from './time'

const NEXT: Record<Status, Status[]> = {
  unconfirmed: ['confirmed', 'checked_in', 'no_show', 'cancelled'],
  confirmed: ['unconfirmed', 'checked_in', 'no_show', 'cancelled'],
  checked_in: ['confirmed', 'ready', 'done'],
  ready: ['checked_in', 'done'],
  done: ['ready'],
  no_show: ['unconfirmed'],
  cancelled: [],
}
export const canChange = (from: Status, to: Status) => NEXT[from].includes(to)
export const endOf = (a: Pick<Appt, 'start' | 'minutes'>) => addMinutes(a.start, a.minutes)
const canMoveTo = (x: Status) => x === 'unconfirmed' || x === 'confirmed'
export const canMove = (a: Appt) => canMoveTo(a.status)

const sameSet = (a: number[], b: number[]) => a.length === b.length && a.every(x => b.includes(x))

export function suggest(s: State, petId: number, serviceIds: number[]) {
  const pet = getPet(s, petId)
  if (pet.usual && sameSet(pet.usual.serviceIds, serviceIds))
    return { minutes: pet.usual.minutes, price: pet.usual.price, from: 'usual' as const }
  let minutes = 0, price = 0
  for (const x of s.services.filter(x => serviceIds.includes(x.id))) {
    minutes += x.sizes[pet.size].minutes + (pet.coat === 'short' ? 0 : x.coatExtra)
    price += x.sizes[pet.size].price
  }
  const last = s.appts
    .filter(a => a.petId === petId && a.status === 'done' && sameSet(a.serviceIds, serviceIds))
    .sort((a, b) => b.start.localeCompare(a.start))[0]
  return last ? { minutes: last.minutes, price, from: 'last visit' as const } : { minutes, price, from: 'preset' as const }
}

const isOn = (a: Appt) => a.status !== 'cancelled' && a.status !== 'no_show'
/** The pets coming with this one, itself included. */
export const together = (s: State, a: Appt): Appt[] =>
  a.family && isOn(a) ? s.appts.filter(x => x.family === a.family && x.start === a.start && isOn(x)) : [a]
const total = (list: Appt[]) => list.reduce((n, x) => n + x.minutes, 0)
/** Pets that come together are done one after another, so the visit lasts as long as all of them. */
export const blockEnd = (s: State, a: Appt) => addMinutes(a.start, total(together(s, a)))

/** Why this time can't be used, or null. For pets coming together, `minutes` is for all of them. */
export function problemAt(s: State, petId: number | number[], start: string, minutes: number, ignore?: ReadonlySet<number>): string | null {
  const end = addMinutes(start, minutes), pets = [petId].flat()
  // Comparing text is quick and rules out nearly everything; no visit lasts two days.
  const from = addMinutes(start, -2880), blocks = new Map<string, { start: string; minutes: number; pets: number[] }>()
  for (const a of s.appts) if (a.start < end && a.start > from && !ignore?.has(a.id) && isOn(a)) {
    const key = a.family ? `${a.family}@${a.start}` : String(a.id), b = blocks.get(key)
    if (b) { b.minutes += a.minutes; b.pets.push(a.petId) } else blocks.set(key, { start: a.start, minutes: a.minutes, pets: [a.petId] })
  }
  const others = [...blocks.values()].map(b => ({ ...b, end: addMinutes(b.start, b.minutes) })).filter(b => b.end > start)
  const busyPet = pets.find(p => others.some(b => b.pets.includes(p)))
  if (busyPet !== undefined) return `${getPet(s, busyPet).name} already has an appointment then.`
  // The busiest moment is always when some appointment starts.
  const moments = [start, ...others.map(b => b.start).filter(t => t > start)]
  const busy = moments.some(t => others.filter(b => b.start <= t && b.end > t).length >= s.settings.capacity)
  return busy ? 'That time is full. Pick another time.' : null
}

/** True if this visit no longer fits, which happens when two devices book while offline. */
export const doubleBooked = (s: State, a: Appt) => {
  if (!canMove(a)) return false
  const all = together(s, a)
  return problemAt(s, all.map(x => x.petId), a.start, total(all), new Set(all.map(x => x.id))) !== null
}

const goodLength = (n: number) => Number.isInteger(n) && n >= 5 && n <= 600
const BAD_LENGTH = 'Length must be 5 to 600 minutes.'
function checkTime(s: State, i: { pets: number[]; date: string; time: string; minutes: number }, now: Date, ignore?: ReadonlySet<number>) {
  if (!validDate(i.date)) throw new Problem('Pick a day.')
  if (!validTime(i.time)) throw new Problem('Pick a time.')
  if (i.date < dateOf(stamp(now))) throw new Problem('That day has already passed.')
  if (i.minutes > 1440) throw new Problem('Together these take more than a day. Book them separately.')
  const start = `${i.date}T${i.time}`
  const why = problemAt(s, i.pets, start, i.minutes, ignore)
  if (why) throw new Problem(why)
  return start
}

/** One pet's part of a visit. */
export interface Part { petId: number; serviceIds: number[]; minutes: number; price: number; tax?: number; saveUsual?: boolean }
export interface When { date: string; time: string; notes: string; tell: boolean }
export type BookInput = Part & When

/** Books one client's pets to come at one time: all of them, or none. */
export function bookTogether(s: State, parts: Part[], i: When, now: Date): Appt[] {
  if (!parts.length) throw new Problem('Pick a pet first.')
  if (new Set(parts.map(p => p.petId)).size < parts.length) throw new Problem('The same pet is in this visit twice.')
  if (new Set(parts.map(p => getPet(s, p.petId).clientId)).size > 1) throw new Problem('Pets in one visit must belong to the same client.')
  for (const p of parts) {
    const pet = getPet(s, p.petId), who = parts.length > 1 ? `${pet.name}: ` : ''
    if (!pet.active) throw new Problem(`${pet.name} is marked inactive.`)
    if (!p.serviceIds.length) throw new Problem(`${who}Pick at least one service.`)
    if (!Number.isInteger(p.price) || p.price < 0) throw new Problem(`${who}Enter the price in dollars, like 65 or 65.50.`)
    if (p.tax !== undefined && (!Number.isInteger(p.tax) || p.tax < 0)) throw new Problem(`${who}Enter the tax in dollars, like 5 or 5.36.`)
    if (!goodLength(p.minutes)) throw new Problem(who + BAD_LENGTH)
  }
  const start = checkTime(s, { ...i, pets: parts.map(p => p.petId), minutes: parts.reduce((n, p) => n + p.minutes, 0) }, now)
  const family = parts.length > 1 ? newId() : undefined
  return parts.map(p => {
    const pet = getPet(s, p.petId)
    const a: Appt = {
      id: newId(), petId: p.petId, serviceIds: [...p.serviceIds], start, minutes: p.minutes, price: p.price,
      tax: p.tax ?? taxFor(s, p.price, p.serviceIds, pet.size), notes: i.notes.trim(), status: 'unconfirmed', moves: 0, timeSetAt: stamp(now), tell: i.tell,
      ...(family && { family }),
    }
    s.appts.push(a)
    if (!i.tell) noteInPerson(s, a, start, now)
    if (p.saveUsual) pet.usual = { serviceIds: [...p.serviceIds], minutes: p.minutes, price: p.price }
    return a
  })
}
export const book = (s: State, i: BookInput, now: Date): Appt => bookTogether(s, [i], i, now)[0]

/** The pets of this visit who are already expected at `start`, so whoever moves there comes with them. */
export const joining = (s: State, family: number | undefined, start: string, moving: ReadonlySet<number>): Appt[] =>
  family ? s.appts.filter(x => x.family === family && x.start === start && isOn(x) && !moving.has(x.id)) : []

export interface To { date: string; time: string; minutes: number }
/** Moves these visits, which start together, to one new time. `minutes` is for the first of them. */
function moveThese(s: State, list: Appt[], i: To & { tell: boolean }, now: Date) {
  if (!goodLength(i.minutes)) throw new Problem(BAD_LENGTH)
  const [a] = list, to = `${i.date}T${i.time}`
  // Whether it stays there or comes back, it shares the visit with the others at that time.
  const all = [...list, ...joining(s, a.family, to, new Set(list.map(x => x.id)))]
  const start = checkTime(s, { ...i, pets: all.map(x => x.petId), minutes: total(all) - a.minutes + i.minutes }, now, new Set(all.map(x => x.id)))
  a.minutes = i.minutes
  if (start !== a.start) for (const x of list) changeTime(s, x, start, i.tell, now)
}
/** Moves just this pet. */
export function move(s: State, id: number, i: To & { tell: boolean }, now: Date): Appt {
  const a = getAppt(s, id)
  if (!canMove(a)) throw new Problem('Only an upcoming appointment can be moved.')
  moveThese(s, [a], i, now)
  return a
}
/** Moves this pet and the ones coming with it. */
export function moveTogether(s: State, id: number, i: To & { tell: boolean }, now: Date): Appt {
  const a = getAppt(s, id)
  if (!canMove(a)) throw new Problem('Only an upcoming appointment can be moved.')
  moveThese(s, [a, ...together(s, a).filter(x => x !== a && canMove(x))], i, now)
  return a
}

export function changeTime(s: State, a: Appt, start: string, tell: boolean, now: Date) {
  noteOlder(s, a, now)
  Object.assign(a, { start, status: 'unconfirmed', moves: a.moves + 1, timeSetAt: stamp(now), tell })
  if (!tell) noteInPerson(s, a, start, now)
}

export function setStatus(s: State, id: number, to: Status, now: Date, tell = true): Appt {
  const a = getAppt(s, id)
  if (!canChange(a.status, to)) throw new Problem('This appointment has already changed. Check its status and try again.')
  if (to === 'cancelled') noteOlder(s, a, now)
  if (to === 'checked_in' && canMove(a)) noteArrival(s, a, now)
  if (a.status === 'checked_in' && canMoveTo(to)) forgetArrival(s, a)
  a.status = to
  if (to === 'cancelled') {
    a.tell = tell
    if (!tell) noteInPerson(s, a, null, now)
  }
  return a
}

/** The same change for several visits. Any that can't change that way are left as they are. */
export function setStatusAll(s: State, ids: number[], to: Status, now: Date, tell = true) {
  const list = ids.map(id => getAppt(s, id)).filter(a => canChange(a.status, to))
  if (!list.length) throw new Problem('This appointment has already changed. Check its status and try again.')
  for (const a of list) setStatus(s, a.id, to, now, tell)
}

/** One pet's visits in a repeating booking that are still on, in order. */
export const seriesOf = (s: State, a: Appt) =>
  a.series ? s.appts.filter(x => x.series === a.series && x.petId === a.petId && x.status !== 'cancelled').sort((x, y) => x.start.localeCompare(y.start)) : [a]
/** This visit and the ones after it that can still change. */
export const laterIn = (s: State, a: Appt) => seriesOf(s, a).filter(x => canMove(x) && x.start >= a.start)


export function openTimes(s: State, i: { petId: number | number[]; date: string; minutes: number; ignore?: ReadonlySet<number>; /** Joins the others of this visit where they are. */ family?: number }, now: Date): string[] {
  const { openTime, closeTime, closedDays } = s.settings
  if (!validDate(i.date) || !(i.minutes >= 5 && i.minutes <= 1440) || closedDays.includes(weekday(i.date))) return []
  const out: string[] = [], close = `${i.date}T${closeTime}`, from = addDays(i.date, -2), to = addDays(i.date, 2)
  const near = { ...s, appts: s.appts.filter(a => a.start >= from && a.start < to) }
  const ignore = i.ignore ?? new Set<number>()
  for (let t = `${i.date}T${openTime}`; addMinutes(t, i.minutes) <= close; t = addMinutes(t, 30)) {
    if (t < stamp(now)) continue
    const mates = joining(near, i.family, t, ignore), minutes = i.minutes + total(mates)
    if (addMinutes(t, minutes) <= close && !problemAt(near, [i.petId, mates.map(x => x.petId)].flat(), t, minutes, new Set([...ignore, ...mates.map(x => x.id)]))) out.push(timeOf(t))
  }
  return out
}

export const apptsOn = (s: State, date: string) =>
  s.appts.filter(a => dateOf(a.start) === date).sort((a, b) => a.start.localeCompare(b.start) || a.id - b.id)

export interface Warning { level: 'danger' | 'note'; text: string }
export function warnings(pet: Pet, onDate: string): Warning[] {
  const out: Warning[] = []
  if (pet.alert.trim()) out.push({ level: 'danger', text: pet.alert.trim() })
  for (const v of pet.vaccines) if (v.expires < onDate) out.push({ level: 'danger', text: `${v.name} expired ${shortDate(v.expires)}` })
  if (!pet.vaccines.length) out.push({ level: 'note', text: 'No vaccines on file' })
  return out
}

export function deactivatePet(s: State, petId: number, now: Date) {
  const pet = getPet(s, petId)
  pet.active = false
  for (const a of s.appts)
    if (a.petId === petId && canMove(a) && a.start > stamp(now)) Object.assign(a, { status: 'cancelled', tell: false })
}

export const parsePercent = (raw: string) => {
  const t = raw.replace(/[%\s]/g, '')
  return /^\d{1,2}(\.\d{1,3})?$/.test(t) ? Math.round(Number(t) * 1000) : null
}
export const percent = (rate: number) => String(rate / 1000)

/** Tax in cents. When only some services are taxable, the price is split by their preset prices. */
export function taxFor(s: State, price: number, serviceIds: number[], size: Size): number {
  const list = s.services.filter(x => serviceIds.includes(x.id))
  const sum = (l: typeof list) => l.reduce((n, x) => n + x.sizes[size].price, 0)
  const taxed = list.filter(x => x.taxable), all = sum(list)
  const share = all ? sum(taxed) / all : taxed.length ? 1 : 0
  return Math.round((price * share * s.settings.taxRate) / 100_000)
}
/** Puts today's rate on visits that haven't happened yet. */
export function applyTax(s: State, now: Date) {
  for (const a of s.appts)
    if (canMove(a) && a.start > stamp(now)) a.tax = taxFor(s, a.price, a.serviceIds, getPet(s, a.petId).size)
}

/** Whole weeks, Sunday first, that cover a month given as 'YYYY-MM'. */
export function monthDays(month: string): string[] {
  const first = month + '-01', out: string[] = []
  for (let d = addDays(first, -weekday(first)); d.slice(0, 7) <= month || out.length % 7; d = addDays(d, 1)) out.push(d)
  return out
}
export function monthTotals(s: State, month: string) {
  const list = s.appts.filter(a => a.start.startsWith(month) && a.status !== 'cancelled' && a.status !== 'no_show')
  const done = list.filter(a => a.status === 'done')
  return { booked: list.length, done: done.length, price: done.reduce((n, a) => n + a.price, 0), tax: done.reduce((n, a) => n + a.tax, 0) }
}
