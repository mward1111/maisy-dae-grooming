// Does the client end up knowing the truth? A pretend client reads the words of every text sent, and what they
// believe is compared with the book after random histories, on one device and on two that sync late.
import { expect, test } from 'vitest'
import { canMove, move, setStatus } from '../src/logic/booking'
import { changes, mergeIn, type Base } from '../src/logic/merge'
import { bookSeries, cancelLater, moveLater, planSeries } from '../src/logic/series'
import type { State } from '../src/logic/state'
import { logText, textsToSend } from '../src/logic/texts'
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
const FROM = Number(process.env.FROM ?? 1), COUNT = Number(process.env.COUNT ?? 1500)
class Client {
  /** Visits they expect, by which visit it was. */
  expects = new Map<number, string>()
  odd: string[] = []
  read(s: State, body: string, now: string, about: number) {
    const times = timesIn(body)
    if (body.includes('cancelled')) {
      for (const t of times) { const hit = [...this.expects].find(([, x]) => x === t); if (hit) this.expects.delete(hit[0]) }
    } else if (body.includes('visits at')) {
      for (const [id, x] of this.expects) if (x > now && !times.includes(x) && !s.appts.some(a => a.id === id && canMove(a))) this.odd.push('') // left out: must be cancelled explicitly
      this.odd = this.odd.filter(Boolean)
      const live = s.appts.filter(a => a.series && canMove(a) && a.start > now)
      const seen = new Set<number>() // two visits can share a time after offline bookings
      for (const t of times) { const a = live.find(x => x.start === t && !seen.has(x.id)); if (a) { seen.add(a.id); this.expects.set(a.id, t) } else this.odd.push('listed a visit that is not booked: ' + body) }
    } else if (times.length) this.expects.set(about, times[0])
  }
}

function play(seedNumber: number, devices: 1 | 2, passing: boolean): string | null {
  let n = seedNumber * 7919 % 2147483647
  const rnd = () => (n = n * 48271 % 2147483647) / 2147483647, pick = <T,>(l: T[]) => l[Math.floor(rnd() * l.length)]
  for (let i = 0; i < 5; i++) rnd()
  const { s, bella } = seed(), client = new Client(), trace: string[] = []
  s.settings.capacity = 3
  let now = at('2027-01-04 08:00'), tick = 0
  const later = () => new Date(+now + ++tick) // each text a moment after the last
  if (rnd() < .8) bookSeries(s, { petId: bella.id, serviceIds: [101], date: '', time: '', minutes: 60, price: 1, notes: '', tell: true }, planSeries(s, { petId: bella.id, date: '2027-01-12', time: '10:00', minutes: 60, every: 2, count: 4 }), now)
  else bookAt(s, bella.id, '2027-01-12 10:00', 60, { now })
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
  if (devices === 2) { books.push(make(structuredClone(s))); sync(books[1]) }
  const both = () => { for (const d of [...books, ...books]) sync(d) }
  const id = (x: number) => 'v' + String(x).slice(-3)
  const sendAll = (state: State) => {
    for (let k = 0; k < 12; k++) {
      const t = textsToSend(state, now)[0]
      if (!t) return
      client.read(state, t.body, stamp(now), t.appt!.id); logText(state, t, 'sent', later()); trace.push(`send ${t.kind}`)
    }
    throw new Error('endless texts: ' + trace.join('; '))
  }
  const steps = 2 + Math.floor(rnd() * 5)
  for (let i = 0; i < steps; i++) {
    const which = Math.floor(rnd() * books.length), state = books[which].state, live = state.appts.filter(canMove)
    if (!live.length) break
    const a = pick(live), r = rnd(), to = { date: `2027-0${pick([1, 2])}-${pick(['13', '14', '20', '21'])}`, time: pick(['09:00', '10:00', '13:00']), minutes: 60, tell: true }
    try {
      if (r < .3) sendAll(state)
      else if (r < .48) { move(state, a.id, to, now); trace.push(`${which} move ${id(a.id)} ${to.date} ${to.time}`) }
      else if (r < .62) { moveLater(state, a.id, to, now); trace.push(`${which} moveLater ${id(a.id)} ${to.date}`) }
      else if (r < .76) { setStatus(state, a.id, 'cancelled', now); trace.push(`${which} cancel ${id(a.id)}`) }
      else if (r < .84) { cancelLater(state, a.id, now, true); trace.push(`${which} cancelLater ${id(a.id)}`) }
      else if (r < .9 && devices === 2) { both(); trace.push('sync') }
      else if (passing) {
        const first = [...live].sort((x, y) => x.start.localeCompare(y.start))[0]
        if (at(first.start.replace('T', ' ')) > now) now = new Date(+at(first.start.replace('T', ' ')) + 20 * 60_000)
        // Checking in: the pet is standing there, so there's nothing left to tell about that visit.
        if (rnd() < .6) { setStatus(state, first.id, 'checked_in', now); for (const k of [first.id]) client.expects.delete(k); trace.push(`check in ${id(first.id)}`) } else trace.push('time passes')
      }
    } catch (e) { if (!/full|passed|upcoming|changed|already|same time/.test(String(e))) throw e }
  }
  both(); for (const d of books) { sendAll(d.state); both() }
  const N = stamp(now), state = books[0].state
  const real = state.appts.filter(a => canMove(a) && a.start > N).map(a => `${id(a.id)}@${a.start}`).sort().join(), thinks = [...client.expects].filter(([, t]) => t > N).map(([i, t]) => `${id(i)}@${t}`).sort().join()
  if (real === thinks && (devices === 2 || !client.odd.length)) return null
  return `#${seedNumber} ${trace.join('; ')} | book ${real || 'none'} | client ${thinks || 'none'} ${client.odd.join(' / ')}`
}
for (const devices of [1, 2] as const) for (const passing of [false, true])
  test(`the client knows the truth: ${devices} device${devices === 2 ? 's' : ''}${passing ? ', with time passing' : ''}`, { timeout: 60_000 }, () => {
    const wrong: string[] = []
    for (let i = FROM; i < FROM + COUNT; i++) { const w = play(i, devices, passing); if (w) wrong.push(w) }
    expect(wrong.length, wrong.sort((a, b) => a.length - b.length).slice(0, 4).join('\n')).toBe(0)
  })
