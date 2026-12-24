import { canMove } from './booking'
import { getPet, serviceNames, type State } from './state'
import { KIND_LABEL, textsAt } from './texts'
import { addDays, addMinutes, dateOf, stamp, timeLabel } from './time'

export interface Alert { at: number; title: string; body: string; url: string; count?: number }
/** This device's clock turns a wall-clock time into a moment. */
const moment = (s: string) => new Date(s + ':00')

/** What to notify about over the next two weeks, if nothing changes. Worked out again after every change. */
export function alertsFor(s: State, now: Date): Alert[] {
  const { texts, textsTime, before } = s.settings.alerts, today = dateOf(stamp(now)), out: Alert[] = []
  const mornings = Array.from({ length: 14 }, (_, i) => moment(`${addDays(today, i)}T${textsTime}`)).filter(at => at > now)
  if (texts) for (const [i, list] of textsAt(s, mornings).entries()) {
    const at = mornings[i]
    if (list.length) out.push({
      at: +at, title: `${list.length} ${list.length === 1 ? 'text' : 'texts'} to send`, url: '#/texts', count: list.length,
      body: list.slice(0, 4).map(t => `${t.pet.name}: ${KIND_LABEL[t.kind]}`).join('\n') + (list.length > 4 ? `\nand ${list.length - 4} more` : ''),
    })
  }
  const last = addDays(today, 14)
  if (before > 0) for (const a of s.appts) {
    if (!canMove(a) || dateOf(a.start) > last) continue
    const at = moment(addMinutes(a.start, -before)), pet = getPet(s, a.petId)
    if (at > now) out.push({ at: +at, title: `${pet.name} at ${timeLabel(a.start)}`, body: [serviceNames(s, a.serviceIds), pet.alert.trim()].filter(Boolean).join('. '), url: `#/appt/${a.id}` })
  }
  const short = (t: string, n: number) => (t.length > n ? t.slice(0, n - 1) + '…' : t)
  for (const a of out) { a.title = short(a.title, 80); a.body = short(a.body, 300) }
  return out.sort((a, b) => a.at - b.at).slice(0, 300)
}
