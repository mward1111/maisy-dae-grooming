import { getAppt, getPet, newId, Problem, type Appt, type Pet, type Size, type State, type Status } from './state'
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
export const canMove = (a: Appt) => a.status === 'unconfirmed' || a.status === 'confirmed'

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

/** Why this time can't be used, or null. */
export function problemAt(s: State, petId: number, start: string, minutes: number, ignore?: ReadonlySet<number>): string | null {
  const end = addMinutes(start, minutes)
  // Comparing text is quick and rules out nearly everything; no visit is longer than a day.
  const from = addMinutes(start, -1440)
  const others = s.appts.filter(a => a.start < end && a.start > from && !ignore?.has(a.id) && a.status !== 'cancelled' && a.status !== 'no_show' && endOf(a) > start)
  if (others.some(a => a.petId === petId)) return `${getPet(s, petId).name} already has an appointment then.`
  // The busiest moment is always when some appointment starts.
  const moments = [start, ...others.map(a => a.start).filter(t => t > start)]
  const busy = moments.some(t => others.filter(a => a.start <= t && endOf(a) > t).length >= s.settings.capacity)
  return busy ? 'That time is full. Pick another time.' : null
}

/** True if this visit no longer fits, which happens when two devices book while offline. */
export const doubleBooked = (s: State, a: Appt) => canMove(a) && problemAt(s, a.petId, a.start, a.minutes, new Set([a.id])) !== null

function checkTime(s: State, i: { petId: number; date: string; time: string; minutes: number }, now: Date, ignoreId?: number) {
  if (!validDate(i.date)) throw new Problem('Pick a day.')
  if (!validTime(i.time)) throw new Problem('Pick a time.')
  if (!Number.isInteger(i.minutes) || i.minutes < 5 || i.minutes > 600) throw new Problem('Length must be 5 to 600 minutes.')
  if (i.date < dateOf(stamp(now))) throw new Problem('That day has already passed.')
  const start = `${i.date}T${i.time}`
  const why = problemAt(s, i.petId, start, i.minutes, ignoreId === undefined ? undefined : new Set([ignoreId]))
  if (why) throw new Problem(why)
  return start
}

export interface BookInput {
  petId: number; serviceIds: number[]; date: string; time: string
  minutes: number; price: number; tax?: number; notes: string; tell: boolean; saveUsual?: boolean
}
export function book(s: State, i: BookInput, now: Date): Appt {
  const pet = getPet(s, i.petId)
  if (!pet.active) throw new Problem(`${pet.name} is marked inactive.`)
  if (!i.serviceIds.length) throw new Problem('Pick at least one service.')
  if (!Number.isInteger(i.price) || i.price < 0) throw new Problem('Enter the price in dollars, like 65 or 65.50.')
  if (i.tax !== undefined && (!Number.isInteger(i.tax) || i.tax < 0)) throw new Problem('Enter the tax in dollars, like 5 or 5.36.')
  const start = checkTime(s, i, now)
  const a: Appt = {
    id: newId(), petId: i.petId, serviceIds: [...i.serviceIds], start, minutes: i.minutes, price: i.price,
    tax: i.tax ?? taxFor(s, i.price, i.serviceIds, pet.size), notes: i.notes.trim(), status: 'unconfirmed', moves: 0, timeSetAt: stamp(now), tell: i.tell,
  }
  s.appts.push(a)
  if (i.saveUsual) pet.usual = { serviceIds: [...i.serviceIds], minutes: i.minutes, price: i.price }
  return a
}

export function move(s: State, id: number, i: { date: string; time: string; minutes: number; tell: boolean }, now: Date): Appt {
  const a = getAppt(s, id)
  if (!canMove(a)) throw new Problem('Only an upcoming appointment can be moved.')
  const start = checkTime(s, { ...i, petId: a.petId }, now, id)
  a.minutes = i.minutes
  if (start !== a.start) {
    const waiting = unsentList(s, a)
    Object.assign(a, { start, status: 'unconfirmed', moves: a.moves + 1, timeSetAt: stamp(now) })
    // A list of visits that hasn't been sent yet will show the new time by itself.
    if (!waiting) { a.tell = i.tell; delete a.list } else if (waiting !== a) a.tell = false
  }
  return a
}

export function setStatus(s: State, id: number, to: Status, _now: Date, tell = true): Appt {
  const a = getAppt(s, id)
  if (!canChange(a.status, to)) throw new Problem('This appointment has already changed. Check its status and try again.')
  return changeStatus(s, a, to, tell)
}
export function changeStatus(s: State, a: Appt, to: Status, tell: boolean): Appt {
  const waiting = to === 'cancelled' ? unsentList(s, a) : null
  a.status = to
  if (to !== 'cancelled') return a
  a.tell = tell && !waiting
  delete a.list
  // The client hasn't been sent the list yet, so another visit takes over sending it, without this one.
  const next = waiting === a && seriesOf(s, a).find(canMove)
  if (next) { next.tell = true; if (seriesOf(s, a).filter(canMove).length > 1) next.list = true }
  return a
}

/** The visits of a repeating booking that are still on, in order. */
export const seriesOf = (s: State, a: Appt) =>
  a.series ? s.appts.filter(x => x.series === a.series && x.status !== 'cancelled').sort((x, y) => x.start.localeCompare(y.start)) : [a]
/** This visit and the ones after it that can still change. */
export const laterIn = (s: State, a: Appt) => seriesOf(s, a).filter(x => canMove(x) && x.start >= a.start)
/** The visit holding a list of dates that hasn't been sent to the client yet. */
export const unsentList = (s: State, a: Appt) =>
  a.series ? seriesOf(s, a).find(x => x.list && x.tell && canMove(x) && !s.texts.some(t => t.key === `series:${x.id}:${x.moves}`)) ?? null : null

export function openTimes(s: State, i: { petId: number; date: string; minutes: number; ignoreId?: number }, now: Date): string[] {
  const { openTime, closeTime, closedDays } = s.settings
  if (!validDate(i.date) || !(i.minutes >= 5 && i.minutes <= 600) || closedDays.includes(weekday(i.date))) return []
  const out: string[] = [], close = `${i.date}T${closeTime}`, from = addDays(i.date, -1), to = addDays(i.date, 2)
  const near = { ...s, appts: s.appts.filter(a => a.start >= from && a.start < to) }
  for (let t = `${i.date}T${openTime}`; addMinutes(t, i.minutes) <= close; t = addMinutes(t, 30))
    if (t >= stamp(now) && !problemAt(near, i.petId, t, i.minutes, i.ignoreId === undefined ? undefined : new Set([i.ignoreId]))) out.push(timeOf(t))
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
