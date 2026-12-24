// Random days with pets coming together: never more pets at once than the shop takes, and every pickup is told once.
import { expect, test } from 'vitest'
import { move, moveTogether, openTimes, bookTogether, doubleBooked, setStatus, together } from '../src/logic/booking'
import { bookVisits, cancelLater, moveLater } from '../src/logic/series'
import { canMove } from '../src/logic/booking'
import { Problem, type State } from '../src/logic/state'
import { logText, readyText, textsToSend } from '../src/logic/texts'
import { at, NOW, seed } from './helpers'

const random = (n: number) => () => { n = (n + 0x6d2b79f5) | 0; let t = Math.imul(n ^ (n >>> 15), 1 | n); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
const COUNT = Number(process.env.COUNT ?? 400), FROM = Number(process.env.FROM ?? 0)
/** Counted minute by minute, on purpose without the app's own rules. */
function crowded(s: State): boolean {
  const blocks = new Map<string, { from: number; minutes: number }>()
  for (const a of s.appts) if (a.status !== 'cancelled' && a.status !== 'no_show') {
    const k = `${a.family ?? a.id}@${a.start}`, b = blocks.get(k)
    if (b) b.minutes += a.minutes; else blocks.set(k, { from: +new Date(a.start + ':00Z') / 6e4, minutes: a.minutes })
  }
  const use = new Map<number, number>()
  for (const b of blocks.values()) for (let m = b.from; m < b.from + b.minutes; m += 5) { const n = (use.get(m) ?? 0) + 1; if (n > s.settings.capacity) return true; use.set(m, n) }
  return false
}
test('changes on one device never overbook the shop', () => {
  let done = 0, refused = 0
  for (let n = FROM; n < FROM + COUNT; n++) {
    const rnd = random(n), pick = <T,>(l: T[]) => l[Math.floor(rnd() * l.length)], x = seed(), pip = x.pet(x.dana.id, 'Pip'), { s } = x, log: string[] = []
    s.settings.capacity = pick([1, 1, 2, 3])
    const day = () => pick(['2027-01-12', '2027-01-13', '2027-01-19']), time = () => pick(['09:00', '10:00', '10:30', '11:30']), mins = () => pick([15, 30, 60, 90])
    const go = (what: string, f: () => unknown) => { const before = structuredClone(s.appts); try { f(); done++; log.push(what) } catch (e) { if (!(e instanceof Problem)) throw e; refused++; s.appts = before } }
    const some = (list: { id: number }[]) => list.filter(() => rnd() < .7).map(p => ({ petId: p.id, serviceIds: [101], minutes: mins(), price: 1 }))
    for (let i = 0; i < 14; i++) {
      const on = s.appts.filter(canMove), a = pick(on), to = { date: day(), time: time(), minutes: mins(), tell: true }, all = rnd() < .5, how = { ...to, notes: '' }, r = rnd()
      if (!a || r < .2) go('book', () => bookTogether(s, some(rnd() < .6 ? [x.bella, x.coco, pip] : [x.max, x.rex]), how, NOW))
      else if (r < .3) go('series', () => bookVisits(s, some([x.bella, x.coco, pip]), how, ['2027-01-12', '2027-01-19', '2027-01-26'].map(date => ({ date, time: to.time })), NOW))
      else if (r < .65) {
        const list = all ? together(s, a).filter(canMove) : [a], total = to.minutes + list.reduce((k, v) => k + (v === a ? 0 : v.minutes), 0)
        const offered = openTimes(s, { petId: list.map(v => v.petId), date: to.date, minutes: total, ignore: new Set(list.map(v => v.id)), family: a.family }, NOW).includes(to.time), k = done
        go(`move ${all}`, () => (all ? moveTogether : move)(s, a.id, to, NOW))
        if (offered) expect(done, `#${n} ${log.join('; ')}: an open time was refused`).toBe(k + 1)
      } else if (r < .85) go(`later ${all}`, () => moveLater(s, a.id, to, NOW, all))
      else if (r < .92) go('cancel', () => setStatus(s, a.id, 'cancelled', NOW)); else go('cancel later', () => cancelLater(s, a.id, NOW, true, all))
      if (crowded(s) || s.appts.some(v => doubleBooked(s, v))) expect.fail(`#${n} capacity ${s.settings.capacity}: ${log.join('; ')}`)
    }
  }
  expect(done).toBeGreaterThan(COUNT * 4); expect(refused).toBeGreaterThan(COUNT)
})
test('every pet\'s pickup is told, and only once', () => {
  for (let n = FROM; n < FROM + COUNT; n++) {
    const rnd = random(n), pick = <T,>(l: T[]) => l[Math.floor(rnd() * l.length)], x = seed(), pip = x.pet(x.dana.id, 'Pip'), { s } = x, now = at('2027-01-12 10:00'), log: string[] = []
    const pets = [x.bella, x.coco, pip], list = bookTogether(s, pets.map(p => ({ petId: p.id, serviceIds: [101], minutes: 30, price: 1 })), { date: '2027-01-12', time: '10:00', notes: '', tell: false }, NOW)
    const told: string[] = [], nameOf = (id: number) => pets.find(p => p.id === id)!.name
    const hear = (body: string) => { for (const p of pets) if (body.includes(p.name)) told.push(p.name) }
    const act = () => {
      const t = pick(textsToSend(s, now).filter(t => t.kind === 'ready')), a = pick(list), r = rnd()
      if (t && r < .4) { const o = t.opened ? 'sent' : pick(['sent', 'opened'] as const); if (o === 'sent') hear(t.body); log.push(`${o} ${t.body.slice(9, 40)}`); logText(s, t, o, now) }
      else if (a.status === 'unconfirmed') { log.push('in ' + nameOf(a.petId)); setStatus(s, a.id, 'checked_in', now) }
      else if (a.status === 'checked_in') { const t = readyText(s, a); log.push('ready ' + nameOf(a.petId)); setStatus(s, a.id, 'ready', now); if (t && together(s, a).every(v => v.status !== 'checked_in') && rnd() < .5) { expect(textsToSend(s, now).map(v => v.key), log.join('; ')).toContain(t.key); logText(s, t, 'opened', now) } }
      else if (a.status === 'ready' && r > .85) { log.push('undo ' + nameOf(a.petId)); setStatus(s, a.id, 'checked_in', now) }
    }
    for (let i = 0; i < 25; i++) act()
    for (const a of list) { if (a.status === 'unconfirmed') setStatus(s, a.id, 'checked_in', now); if (a.status === 'checked_in') setStatus(s, a.id, 'ready', now) }
    for (let i = 0; i < 9; i++) { const t = textsToSend(s, now).find(t => t.kind === 'ready'); if (t) { hear(t.body); logText(s, t, 'sent', now) } }
    expect([textsToSend(s, now).length, told.sort()], `#${n} ${log.join('; ')}`).toEqual([0, ['Bella', 'Coco', 'Pip']])
  }
})
