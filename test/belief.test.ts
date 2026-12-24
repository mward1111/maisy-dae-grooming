// Does the client end up knowing the truth? A pretend client reads the words of every text sent, and what they
// believe is compared with the book after random histories, on one device and on two that sync late.
import { expect, test } from 'vitest'
import { bookTogether, canMove, move, moveTogether, setStatus, setStatusAll, together } from '../src/logic/booking'
import { changes, mergeIn, type Base } from '../src/logic/merge'
import { bookSeries, bookVisits, cancelLater, moveLater, planSeries } from '../src/logic/series'
import type { State } from '../src/logic/state'
import { forgetText, logText, textsToSend } from '../src/logic/texts'
import { stamp } from '../src/logic/time'
import { at, bookAt, seed } from './helpers'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul']
/** Every "Tue Jan 12 … 10:00 AM" in a text, as start times. */
function timesIn(body: string): string[] {
  const clock = (t: string) => { const [, h, m, half] = /(\d+):(\d\d) (AM|PM)/.exec(t)!; return `${String(Number(h) % 12 + (half === 'PM' ? 12 : 0)).padStart(2, '0')}:${m}` }
  const shared = /all at (\d+:\d\d [AP]M)/.exec(body)?.[1], out: string[] = []
  for (const [, mon, d, own] of body.matchAll(/[A-Z][a-z]{2} ([A-Z][a-z]{2}) (\d+)(?: at (\d+:\d\d [AP]M))?/g)) out.push(`2027-${String(MONTHS.indexOf(mon) + 1).padStart(2, '0')}-${d.padStart(2, '0')}T${clock(own ?? shared!)}`)
  return out
}
const FROM = Number(process.env.FROM ?? 1), COUNT = Number(process.env.COUNT ?? 600)
/** The visits a text says are on. */
const telling = (t: { told?: Record<string, string | null> }) => Object.entries(t.told ?? {}).filter(([, v]) => v !== null).map(([id]) => Number(id))
class Client {
  /** Visits they expect, by which visit it was. */
  expects = new Map<number, string>()
  odd: string[] = []
  read(s: State, body: string, now: string, about: number[]) {
    const times = timesIn(body), named = (id: number) => { const a = s.appts.find(x => x.id === id); return !!a && body.includes(s.pets.find(p => p.id === a.petId)!.name) }
    if (body.includes('cancelled')) {
      for (const t of times) { for (const [id, x] of this.expects) if (x === t && named(id)) this.expects.delete(id) }
    } else if (body.includes('visits at')) {
      for (const [id, x] of this.expects) if (x > now && named(id) && !times.includes(x) && !s.appts.some(a => a.id === id && canMove(a))) this.odd.push('') // left out: must be cancelled explicitly
      this.odd = this.odd.filter(Boolean)
      const live = s.appts.filter(a => a.series && canMove(a) && a.start > now && named(a.id))
      const seen = new Set<number>() // two visits can share a time after offline bookings
      for (const t of times) { const hit = live.filter(x => x.start === t && !seen.has(x.id)); if (hit.length) for (const a of hit) { seen.add(a.id); this.expects.set(a.id, t) } else this.odd.push('listed a visit that is not booked: ' + body) }
    } else if (times.length) for (const id of about) if (named(id)) this.expects.set(id, times[0])
  }
}

/** `messy`: texts are tapped and left unanswered, skipped, or changes are saved with "let them know" off, and clocks disagree. */
function play(seedNumber: number, devices: 1 | 2 | 3, passing: boolean, messy: boolean): string | null {
  let n = seedNumber * 7919 % 2147483647
  const rnd = () => (n = n * 48271 % 2147483647) / 2147483647, pick = <T,>(l: T[]) => l[Math.floor(rnd() * l.length)]
  for (let i = 0; i < 5; i++) rnd()
  const { s, bella, coco } = seed(), client = new Client(), trace: string[] = []
  s.settings.capacity = 3
  let now = at('2027-01-04 08:00'), tick = 0
  const skew = messy ? [0, pick([0, -3, 4, -120]) * 60_000, pick([0, -2, 90]) * 60_000] : [0, 0, 0]
  const later = (d: number) => new Date(+now + skew[d] + ++tick) // each text a moment after the last, by that device's clock
  const ticked = () => !messy || rnd() < .75
  // Whoever leaves "let them know" off, or skips a text, has told the client in person.
  const inPerson = (state: State, ids: Iterable<number>) => { for (const x of ids) { const a = state.appts.find(y => y.id === x); if (a && canMove(a) && a.start > stamp(now)) client.expects.set(x, a.start); else client.expects.delete(x) } }
  const quietly = (state: State, tell: boolean, work: () => void) => { const was = new Map(state.appts.map(a => [a.id, a.start + a.status])); work(); if (!tell) inPerson(state, state.appts.filter(a => canMove(a) || a.status === 'cancelled').filter(a => was.get(a.id) !== a.start + a.status).map(a => a.id)) }
  const tell0 = ticked()
  const two = rnd() < .5, parts = [bella, coco].map(p => ({ petId: p.id, serviceIds: [101], minutes: 60, price: 1 })), how = { date: '2027-01-12', time: '10:00', notes: '', tell: tell0 }
  if (two && rnd() < .6) bookVisits(s, parts, how, planSeries(s, { petId: parts.map(p => p.petId), date: how.date, time: how.time, minutes: 120, every: 2, count: 3 }), now)
  else if (two) bookTogether(s, parts, how, now)
  else if (rnd() < .6) bookSeries(s, { petId: bella.id, serviceIds: [101], date: '', time: '', minutes: 60, price: 1, notes: '', tell: tell0 }, planSeries(s, { petId: bella.id, date: '2027-01-12', time: '10:00', minutes: 60, every: 2, count: 4 }), now)
  else bookAt(s, bella.id, '2027-01-12 10:00', 60, { now, tell: tell0 })
  if (!tell0) inPerson(s, s.appts.map(a => a.id))
  // A small server, so late syncing behaves as it really does.
  const rows = new Map<string, { rev: number; value: any }>(); let rev = 0
  const make = (state: State) => ({ state, base: {} as Base, seen: 0 })
  const books = [make(s)]
  const sync = (d: ReturnType<typeof make>) => {
    for (let i = 0; i < 9; i++) {
      mergeIn(d.state, d.base, [...rows].filter(([, x]) => x.rev > d.seen).map(([k, x]) => ({ k, ...structuredClone(x) }))); d.seen = rev
      const out = changes(d.state, d.base)
      if (!out.length) return
      for (const c of out) { rows.set(c.k, { rev: ++rev, value: structuredClone(c.value) }); if (c.value) d.base[c.k] = { rev, value: structuredClone(c.value) }; else delete d.base[c.k] }
    }
    throw new Error('never settled')
  }
  sync(books[0])
  while (books.length < devices) { const d = make(structuredClone(s)); books.push(d); sync(d) }
  const both = () => { for (const d of [...books, ...books]) sync(d) }
  const id = (x: number) => 'v' + String(x).slice(-3)
  /** Which texts really left the phone, for those tapped but not yet answered. */
  const really = new Map<string, boolean>()
  const sendAll = (d: number, finish = false) => {
    const { state } = books[d], open = new Set<string>()
    for (let k = 0; k < 40; k++) {
      const t = textsToSend(state, now).find(x => finish || !open.has(x.key))
      if (!t) return
      const mark = t.key
      if (t.opened) {
        // Asked whether it went, they answer truthfully, or not at all for now.
        if (!finish && rnd() < .4) { open.add(t.key); continue }
        if (really.get(mark) ?? true) { logText(state, t, 'sent', later(d)); trace.push(`${d} yes ${t.kind}`) } else { forgetText(state, t.key); trace.push(`${d} not sent ${t.kind}`) }
        continue
      }
      const r = messy && !finish ? rnd() : 1
      if (r < .3) { const went = rnd() < .5; really.set(mark, went); if (went) client.read(state, t.body, stamp(now), telling(t)); logText(state, t, 'opened', later(d)); open.add(t.key); trace.push(`${d} tap ${t.kind}${went ? '' : ' (unsent)'}`); continue }
      if (r < .45) { logText(state, t, 'skipped', later(d)); inPerson(state, Object.keys(t.told ?? {}).map(Number)); trace.push(`${d} skip ${t.kind}`); continue }
      client.read(state, t.body, stamp(now), telling(t)); logText(state, t, 'sent', later(d)); trace.push(`${d} send ${t.kind}`)
    }
    throw new Error('endless texts: ' + trace.join('; '))
  }
  const steps = 2 + Math.floor(rnd() * 5)
  for (let i = 0; i < steps; i++) {
    const which = Math.floor(rnd() * books.length), state = books[which].state, live = state.appts.filter(canMove)
    if (!live.length) break
    const a = pick(live), r = rnd(), to = { date: `2027-0${pick([1, 2])}-${pick(['13', '14', '20', '21'])}`, time: pick(['09:00', '10:00', '13:00']), minutes: 60, tell: ticked() }, all = two && rnd() < .6
    try {
      if (r < .3) sendAll(which)
      else if (r < .48) { quietly(state, to.tell, () => all ? moveTogether(state, a.id, to, now) : move(state, a.id, to, now)); trace.push(`${which} move ${id(a.id)}${all ? '+' : ''} ${to.date} ${to.time}${to.tell ? '' : ' quietly'}`) }
      else if (r < .62) { quietly(state, to.tell, () => moveLater(state, a.id, to, now, all)); trace.push(`${which} moveLater ${id(a.id)}${all ? '+' : ''} ${to.date}${to.tell ? '' : ' quietly'}`) }
      else if (r < .76) { quietly(state, to.tell, () => setStatusAll(state, all ? together(state, a).map(x => x.id) : [a.id], 'cancelled', now, to.tell)); trace.push(`${which} cancel ${id(a.id)}${all ? '+' : ''}${to.tell ? '' : ' quietly'}`) }
      else if (r < .84) { quietly(state, to.tell, () => cancelLater(state, a.id, now, to.tell, all)); trace.push(`${which} cancelLater ${id(a.id)}${all ? '+' : ''}${to.tell ? '' : ' quietly'}`) }
      else if (r < .9 && devices > 1) { both(); trace.push('sync') }
      else if (passing) {
        const first = [...live].sort((x, y) => x.start.localeCompare(y.start))[0]
        if (at(first.start.replace('T', ' ')) > now) now = new Date(+at(first.start.replace('T', ' ')) + 20 * 60_000)
        // Checking in: the pet is standing there, so there's nothing left to tell about that visit.
        if (rnd() < .6) { setStatus(state, first.id, 'checked_in', now); for (const k of [first.id]) client.expects.delete(k); trace.push(`check in ${id(first.id)}`) } else trace.push('time passes')
      }
    } catch (e) { if (!/full|passed|upcoming|changed|already|same time/.test(String(e))) throw e }
  }
  both(); for (let k = 0; k < 2; k++) for (const d of books.keys()) { sendAll(d, true); both() }
  const N = stamp(now), state = books[0].state
  const real = state.appts.filter(a => canMove(a) && a.start > N).map(a => `${a.petId === bella.id ? 'Bella' : 'Coco'} ${a.start}`), thinks = [...client.expects].filter(([, t]) => t > N).map(([i, t]) => `${state.appts.find(a => a.id === i)?.petId === bella.id ? 'Bella' : 'Coco'} ${t}`)
  // Clients think in pets and times, not in which visit is which.
  const [is, seems] = [real, thinks].map(l => [...new Set(l)].sort().join())
  if (is === seems && (devices > 1 || messy || !client.odd.length)) return null
  return `#${seedNumber} ${trace.join('; ')} | book ${is || 'none'} | client ${seems || 'none'} ${client.odd.join(' / ')}`
}
for (const devices of [1, 2, 3] as const) for (const passing of [false, true]) for (const messy of [false, true])
  test(`the client knows the truth: ${devices} device${devices > 1 ? 's' : ''}${passing ? ', time passing' : ''}${messy ? ', messy' : ''}`, { timeout: 100_000 }, () => {
    const wrong: string[] = []
    for (let i = FROM; i < FROM + COUNT; i++) { let w; try { w = play(i, devices, passing, messy) } catch (e) { w = `#${i} ${e}` } if (w) wrong.push(w) }
    expect(wrong.length, wrong.sort((a, b) => a.length - b.length).slice(0, 4).join('\n')).toBe(0)
  })
