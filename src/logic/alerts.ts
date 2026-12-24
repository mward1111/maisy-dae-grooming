import { canMove } from './booking'
import { getPet, serviceNames, type State } from './state'
import { KIND_LABEL, textsToSend } from './texts'
import { addDays, addMinutes, dateOf, stamp, timeLabel } from './time'

export interface Alert { at: number; title: string; body: string; url: string; count?: number }
/** This device's clock turns a wall-clock time into a moment. */
const moment = (s: string) => new Date(s + ':00')

/** What to notify about over the next two weeks, if nothing changes. Worked out again after every change. */
export function alertsFor(s: State, now: Date): Alert[] {
  const { texts, textsTime, before } = s.settings.alerts, today = dateOf(stamp(now)), out: Alert[] = []
  if (texts) for (let i = 0; i < 14; i++) {
    const at = moment(`${addDays(today, i)}T${textsTime}`), list = at > now ? textsToSend(s, at) : []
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
  return out.sort((a, b) => a.at - b.at).slice(0, 300)
}
