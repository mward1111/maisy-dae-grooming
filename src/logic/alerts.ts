import { canMove, together } from './booking'
import { getPet, petNames, serviceNames, type State } from './state'
import { KIND_LABEL, textsAt } from './texts'
import { addDays, addMinutes, dateOf, moment as momentIn, stamp, timeLabel } from './time'

export interface Alert { at: number; title: string; body: string; url: string; count?: number }

/** What to notify about over the next two weeks, if nothing changes. Worked out again after every change. */
export function alertsFor(s: State, now: Date): Alert[] {
  const { texts, textsTime, before } = s.settings.alerts, today = dateOf(stamp(now)), out: Alert[] = [], moment = (w: string) => momentIn(w, s.settings.zone)
  const mornings = Array.from({ length: 14 }, (_, i) => moment(`${addDays(today, i)}T${textsTime}`)).filter(at => at > now)
  if (texts) for (const [i, list] of textsAt(s, mornings).entries()) {
    const at = mornings[i]
    if (list.length) out.push({
      at: +at, title: `${list.length} ${list.length === 1 ? 'text' : 'texts'} to send`, url: '#/texts', count: list.length,
      body: list.slice(0, 4).map(t => `${petNames(t.pets)}: ${KIND_LABEL[t.kind]}`).join('\n') + (list.length > 4 ? `\nand ${list.length - 4} more` : ''),
    })
  }
  const last = addDays(today, 14)
  const told = new Set<string>()
  if (before > 0) for (const a of s.appts) {
    const visit = `${a.family}@${a.start}`
    if (!canMove(a) || dateOf(a.start) > last || (a.family && told.has(visit))) continue
    told.add(visit)
    const at = moment(addMinutes(a.start, -before)), all = together(s, a).filter(canMove), several = all.length > 1
    if (at > now) out.push({ at: +at, title: `${petNames(all.map(x => getPet(s, x.petId)))} at ${timeLabel(a.start)}`, url: `#/appt/${a.id}`,
      body: all.map(x => { const p = getPet(s, x.petId); return (several ? `${p.name}: ` : '') + [serviceNames(s, x.serviceIds), p.alert.trim()].filter(Boolean).join('. ') }).join('\n') })
  }
  const short = (t: string, n: number) => (t.length > n ? t.slice(0, n - 1) + '…' : t)
  for (const a of out) { a.title = short(a.title, 80); a.body = short(a.body, 300) }
  return out.sort((a, b) => a.at - b.at).slice(0, 300)
}
