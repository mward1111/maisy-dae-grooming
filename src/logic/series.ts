import { bookTogether, canMove, changeTime, laterIn, problemAt, setStatus, together, type BookInput, type Part, type To, type When } from './booking'
import { getAppt, newId, Problem, type Appt, type State } from './state'
import { addDays, dateLabel, dateOf, daysBetween, stamp, validDate, validTime } from './time'
export { laterIn, seriesOf } from './booking'

export interface Visit { date: string; time: string; problem: string | null }

/** The dates a repeating booking would use. Nothing is booked yet. */
export function planSeries(s: State, i: { petId: number | number[]; date: string; time: string; minutes: number; every: number; count: number }): Visit[] {
  if (!validDate(i.date)) throw new Problem('Pick a day.')
  if (!validTime(i.time)) throw new Problem('Pick a time.')
  if (!Number.isInteger(i.every) || i.every < 1 || i.every > 52) throw new Problem('Repeat every 1 to 52 weeks.')
  if (!Number.isInteger(i.count) || i.count < 2) throw new Problem('A repeating booking needs at least 2 visits.')
  const most = Math.floor(52 / i.every) + 1
  if (i.count > most) throw new Problem(`Visits can be booked up to a year ahead. At every ${i.every === 1 ? 'week' : `${i.every} weeks`}, that's ${most} at most.`)
  return Array.from({ length: i.count }, (_, n) => {
    const date = addDays(i.date, n * i.every * 7)
    return { date, time: i.time, problem: problemAt(s, i.petId, `${date}T${i.time}`, i.minutes) }
  })
}

/** Books every date for every pet, or nothing: the first that doesn't fit stops it. */
export function bookVisits(s: State, parts: Part[], i: Omit<When, 'date' | 'time'>, visits: Pick<Visit, 'date' | 'time'>[], now: Date): Appt[][] {
  if (!visits.length) throw new Problem('Keep at least one visit.')
  const list = [...visits].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)).map(({ date, time }, n) => {
    try { return bookTogether(s, parts.map(p => ({ ...p, saveUsual: p.saveUsual && n === 0 })), { ...i, date, time }, now) } catch (e) {
      throw e instanceof Problem && visits.length > 1 ? new Problem(`${dateLabel(date)}: ${e.message}`) : e
    }
  })
  if (list.length > 1) {
    const series = newId()
    for (const a of list.flat()) a.series = series
  }
  return list
}
export const bookSeries = (s: State, i: BookInput, visits: Pick<Visit, 'date' | 'time'>[], now: Date): Appt[] => bookVisits(s, [i], i, visits, now).flat()

/** This visit first, then the ones coming with it, if they are to change too. */
const partners = (s: State, a: Appt, all: boolean) => (all ? [a, ...together(s, a).filter(x => x !== a && canMove(x))] : [a])

/** Where this visit and the later ones would go: each moves by the same number of days, to the same time. */
export function planMove(s: State, id: number, to: To, now: Date, all = false): (Visit & { id: number })[] {
  const a = getAppt(s, id), list = laterIn(s, a)
  if (!validDate(to.date)) throw new Problem('Pick a day.')
  if (!validTime(to.time)) throw new Problem('Pick a time.')
  if (!Number.isInteger(to.minutes) || to.minutes < 5 || to.minutes > 600) throw new Problem('Length must be 5 to 600 minutes.')
  if (to.date < dateOf(stamp(now))) throw new Problem('That day has already passed.')
  const days = daysBetween(a.start, to.date), group = new Map(list.map(x => [x.id, partners(s, x, all)])), why = new Map<number, string>()
  const moving = new Set([...group.values()].flat().map(x => x.id))
  // One that has to stay put may be in the way of another, so look again until nothing changes.
  for (let again = true; again;) {
    again = false
    for (const x of list) if (moving.has(x.id)) {
      const date = addDays(dateOf(x.start), days), mates = group.get(x.id)!
      // All of them land on the same time of day, so two on one day would clash with each other.
      const twin = list.find(y => y.id < x.id && moving.has(y.id) && dateOf(y.start) === dateOf(x.start))
      const problem = twin ? 'Two of these visits would be at the same time.' : problemAt(s, mates.map(y => y.petId), `${date}T${to.time}`, to.minutes + mates.slice(1).reduce((n, y) => n + y.minutes, 0), moving)
      if (problem) { why.set(x.id, problem); for (const y of mates) moving.delete(y.id); again = true }
    }
  }
  return list.map(x => ({ id: x.id, date: addDays(dateOf(x.start), days), time: to.time, problem: why.get(x.id) ?? null }))
}

export function moveLater(s: State, id: number, to: To & { tell: boolean }, now: Date, all = false): { moved: number; left: string[] } {
  const a = getAppt(s, id)
  if (!canMove(a)) throw new Problem('Only an upcoming appointment can be moved.')
  const plan = planMove(s, id, to, now, all), own = plan.find(v => v.id === id)!
  if (own.problem) throw new Problem(own.problem)
  const left: string[] = []
  const groups = plan.map(v => partners(s, getAppt(s, v.id), all))
  for (const [n, v] of plan.entries()) {
    const x = getAppt(s, v.id), start = `${v.date}T${v.time}`
    if (v.problem) { left.push(dateOf(x.start)); continue }
    x.minutes = to.minutes
    if (start !== x.start) for (const y of groups[n]) changeTime(s, y, start, to.tell, now)
  }
  return { moved: plan.length - left.length, left }
}

/** Returns how many dates were cancelled. */
export function cancelLater(s: State, id: number, now: Date, tell: boolean, all = false): number {
  const list = laterIn(s, getAppt(s, id))
  for (const x of list.flatMap(x => partners(s, x, all))) setStatus(s, x.id, 'cancelled', now, tell)
  return list.length
}
