import { book, canMove, changeStatus, laterIn, problemAt, unsentList, type BookInput } from './booking'
import { getAppt, newId, Problem, type Appt, type State } from './state'
import { addDays, dateLabel, dateOf, daysBetween, stamp, validDate, validTime } from './time'
export { laterIn, seriesOf } from './booking'

export interface Visit { date: string; time: string; problem: string | null }

/** The dates a repeating booking would use. Nothing is booked yet. */
export function planSeries(s: State, i: { petId: number; date: string; time: string; minutes: number; every: number; count: number }): Visit[] {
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

/** Books them all, or none: the first that doesn't fit stops it. */
export function bookSeries(s: State, input: BookInput, visits: Pick<Visit, 'date' | 'time'>[], now: Date): Appt[] {
  if (!visits.length) throw new Problem('Keep at least one visit.')
  const list = [...visits].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)).map(({ date, time }, n) => {
    try { return book(s, { ...input, date, time, tell: input.tell && n === 0, saveUsual: input.saveUsual && n === 0 }, now) } catch (e) {
      throw e instanceof Problem && visits.length > 1 ? new Problem(`${dateLabel(date)}: ${e.message}`) : e
    }
  })
  if (list.length > 1) {
    const series = newId()
    for (const a of list) a.series = series
    if (input.tell) list[0].list = true
  }
  return list
}

type To = { date: string; time: string; minutes: number }
/** Where this visit and the later ones would go: each moves by the same number of days, to the same time. */
export function planMove(s: State, id: number, to: To, now: Date): (Visit & { id: number })[] {
  const a = getAppt(s, id), list = laterIn(s, a)
  if (!validDate(to.date)) throw new Problem('Pick a day.')
  if (!validTime(to.time)) throw new Problem('Pick a time.')
  if (!Number.isInteger(to.minutes) || to.minutes < 5 || to.minutes > 600) throw new Problem('Length must be 5 to 600 minutes.')
  if (to.date < dateOf(stamp(now))) throw new Problem('That day has already passed.')
  const days = daysBetween(a.start, to.date), moving = new Set(list.map(x => x.id)), why = new Map<number, string>()
  // One that has to stay put may be in the way of another, so look again until nothing changes.
  for (let again = true; again;) {
    again = false
    for (const x of list) if (moving.has(x.id)) {
      const problem = problemAt(s, x.petId, `${addDays(dateOf(x.start), days)}T${to.time}`, to.minutes, moving)
      if (problem) { why.set(x.id, problem); moving.delete(x.id); again = true }
    }
  }
  return list.map(x => ({ id: x.id, date: addDays(dateOf(x.start), days), time: to.time, problem: why.get(x.id) ?? null }))
}

export function moveLater(s: State, id: number, to: To & { tell: boolean }, now: Date): { moved: number; left: string[] } {
  const a = getAppt(s, id)
  if (!canMove(a)) throw new Problem('Only an upcoming appointment can be moved.')
  const plan = planMove(s, id, to, now), own = plan.find(v => v.id === id)!
  if (own.problem) throw new Problem(own.problem)
  const waiting = unsentList(s, a), left: string[] = [], changed: Appt[] = []
  for (const v of plan) {
    const x = getAppt(s, v.id), start = `${v.date}T${v.time}`
    if (v.problem) { left.push(dateOf(x.start)); continue }
    x.minutes = to.minutes
    if (start !== x.start) { Object.assign(x, { start, status: 'unconfirmed', moves: x.moves + 1, timeSetAt: stamp(now) }); changed.push(x) }
  }
  // One text covers them all: the list that is still waiting, or a new one.
  if (changed.length) for (const x of changed) if (x !== waiting) { x.tell = !waiting && to.tell && x === changed[0]; if (x.tell && changed.length > 1) x.list = true; else delete x.list }
  return { moved: plan.length - left.length, left }
}

export function cancelLater(s: State, id: number, now: Date, tell: boolean): number {
  const a = getAppt(s, id), list = laterIn(s, a), waiting = unsentList(s, a)
  for (const x of list) changeStatus(s, x, 'cancelled', false)
  // Nobody needs to hear that visits they never knew about are off.
  if (!waiting && list.length) { list[0].tell = tell; if (list.length > 1) list[0].list = true }
  return list.length
}
