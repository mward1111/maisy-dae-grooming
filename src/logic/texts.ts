import { canMove, endOf, seriesOf } from './booking'
import { getClient, getPet, KINDS, Problem, wordingOf, type Appt, type Client, type Kind, type Outcome, type Pet, type State, type TextLog } from './state'
import { addDays, dateLabel, dateOf, daysBetween, stamp, timeLabel } from './time'

export const PLACEHOLDERS = ['client', 'pet', 'shop', 'date', 'time', 'confirm', 'dates'] as const
const CONFIRM = 'Reply YES to confirm. '

export const KIND_LABEL: Record<Kind, string> = {
  booked: 'Booking', moved: 'New time', reminder: 'Reminder', nudge: 'No reply yet', cancelled: 'Cancelled', ready: 'Ready for pickup', rebook: 'Due back',
  series: 'Repeat visits', stopped: 'Repeat cancelled',
}

export interface TextItem {
  key: string; kind: Kind; client: Client; pet: Pet; appt?: Appt; body: string
  by: 'text' | 'call'
  /** The messages app was opened, but nobody has said whether it was sent. */
  opened: boolean
}

export function fillWording(wording: string, values: Record<(typeof PLACEHOLDERS)[number], string>) {
  return wording.replace(/\{(\w+)\}/g, (all, k) => (k in values ? values[k as 'pet'] : all)).replace(/ {2,}/g, ' ').trim()
}

/** "Tue Jan 12, Tue Feb 23 and Tue Apr 6, all at 10:00 AM", kept short enough to text. */
function listDates(list: Appt[]): string {
  const same = list.every(a => a.start.slice(11) === list[0].start.slice(11)), most = 8
  const words = list.slice(0, most).map(a => dateLabel(a.start) + (same ? '' : ` at ${timeLabel(a.start)}`))
  const left = list.length - most, last = list.at(-1)!
  const all = left > 0 ? `${words.join(', ')} and ${left} more until ${dateLabel(last.start)}` : words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words[0]
  return same ? `${all}, ${list.length > 1 ? 'all ' : ''}at ${timeLabel(list[0].start)}` : all
}

export function writeText(s: State, kind: Kind, petId: number, a?: Appt, now = ''): string {
  const pet = getPet(s, petId)
  return fillWording(wordingOf(s, kind), {
    client: getClient(s, pet.clientId).firstName, pet: pet.name, shop: s.settings.shopName,
    date: a ? dateLabel(a.start) : '', time: a ? timeLabel(a.start) : '',
    dates: a && kind === 'series' ? listDates(seriesOf(s, a).filter(x => canMove(x) && x.start > now)) : '',
    confirm: a?.status === 'unconfirmed' ? CONFIRM : '',
  })
}

/** Looked up once per list, because a shop collects tens of thousands of texts. */
interface Found { texts: Map<string, TextLog>; pets: Map<number, Pet> }
const index = (s: State): Found => ({ texts: new Map(s.texts.map(t => [t.key, t])), pets: new Map(s.pets.map(p => [p.id, p])) })

function item(s: State, f: Found, kind: Kind, key: string, petId: number, a?: Appt, now = ''): TextItem {
  const pet = getPet(s, petId), client = getClient(s, pet.clientId)
  return {
    key, kind, client, pet, appt: a, body: writeText(s, kind, petId, a, now),
    by: client.prefersCall ? 'call' : 'text', opened: f.texts.get(key)?.outcome === 'opened',
  }
}

/** The one text this appointment needs now, if any. */
function textFor(s: State, f: Found, a: Appt, now: string): TextItem | null {
  if (!f.pets.get(a.petId)?.active) return null
  const key = (k: Kind) => (k === 'ready' || k === 'cancelled' || k === 'stopped' ? `${k}:${a.id}` : `${k}:${a.id}:${a.moves}`)
  const handled = (k: Kind) => { const t = f.texts.get(key(k)); return t && t.outcome !== 'opened' ? t : undefined }
  const offer = (k: Kind) => (handled(k) ? null : item(s, f, k, key(k), a.petId, a, now))

  if (a.status === 'ready') return daysBetween(a.start, now) <= 1 ? offer('ready') : null
  if (a.start <= now) return null
  if (a.status === 'cancelled') return a.tell ? offer(a.list ? 'stopped' : 'cancelled') : null
  if (a.status !== 'unconfirmed' && a.status !== 'confirmed') return null

  const days = daysBetween(now, a.start)
  const { remindDays } = s.settings
  const wantsReminder = daysBetween(a.timeSetAt, a.start) > remindDays
  const first: Kind = a.list ? 'series' : a.moves ? 'moved' : 'booked'
  // The list tells of later visits too, so it goes out even when the first reminder is already due.
  const asked = wantsReminder && days <= remindDays && !(first === 'series' && a.tell && !handled('series')) ? 'reminder' : first
  if (!handled(asked) && (asked === 'reminder' || a.tell)) return offer(asked)
  const last = handled(asked)
  if (days === 1 && asked !== 'series' && a.status === 'unconfirmed' && last?.outcome === 'sent' && dateOf(last.at) < dateOf(now)) return offer('nudge')
  return null
}

const URGENCY: Kind[] = ['ready', 'cancelled', 'stopped', 'moved', 'series', 'nudge', 'reminder', 'booked']
export function textsToSend(s: State, nowDate: Date, f = index(s)): TextItem[] {
  const now = stamp(nowDate), from = addDays(dateOf(now), -2)
  return s.appts
    .filter(a => a.start >= from && a.status !== 'done' && a.status !== 'no_show')
    .map(a => textFor(s, f, a, now))
    .filter(t => t !== null)
    .sort((a, b) => URGENCY.indexOf(a.kind) - URGENCY.indexOf(b.kind) || a.appt!.start.localeCompare(b.appt!.start))
}

export function logText(s: State, t: TextItem, outcome: Outcome, now: Date) {
  s.texts = s.texts.filter(x => x.key !== t.key)
  s.texts.push({ key: t.key, kind: t.kind, clientId: t.client.id, petId: t.pet.id, apptId: t.appt?.id, body: t.body, at: stamp(now), outcome })
}
/** "Not sent": offer it again. */
export const forgetText = (s: State, key: string) => { s.texts = s.texts.filter(x => x.key !== key) }

/** `?&body=` is the form that both iPhone and Android accept. */
export const textLink = (phone: string, body: string) => `sms:${phone}?&body=${encodeURIComponent(body)}`

export function saveWording(s: State, kind: Kind, body: string) {
  if (!KINDS.includes(kind)) throw new Problem('Unknown text.')
  if (!body.trim()) throw new Problem("The wording can't be empty.")
  const bad = [...body.matchAll(/\{(.*?)\}/g)].find(m => !(PLACEHOLDERS as readonly string[]).includes(m[1]))
  if (bad) throw new Problem(`${bad[0]} isn't a word the app can fill in.`)
  if (kind !== 'series' && body.includes('{dates}')) throw new Problem('{dates} only works in the text about repeat visits.')
  s.settings.wording[kind] = body.trim()
}

/** The lists for several moments at once. */
export function textsAt(s: State, moments: Date[]): TextItem[][] {
  const f = index(s)
  return moments.map(m => textsToSend(s, m, f))
}

export interface Due { pet: Pet; client: Client; lastVisit: string; dueOn: string; lastTexted: string | null; skippedOn: string | null; text: TextItem | null }
export function dueBack(s: State, nowDate: Date): Due[] {
  const now = stamp(nowDate), today = dateOf(now), out: Due[] = [], f = index(s)
  const visits = new Map<number, Appt[]>(), rebooks = new Map<number, TextLog[]>()
  for (const a of s.appts) { const l = visits.get(a.petId); if (l) l.push(a); else visits.set(a.petId, [a]) }
  for (const t of s.texts) if (t.kind === 'rebook') { const l = rebooks.get(t.petId); if (l) l.push(t); else rebooks.set(t.petId, [t]) }
  for (const pet of s.pets) {
    if (!pet.active) continue
    const mine = visits.get(pet.id) ?? []
    if (mine.some(a => (a.status === 'unconfirmed' || a.status === 'confirmed') && endOf(a) > now)) continue
    // Someone may forget to tap Picked up; the pet was still groomed.
    const lastVisit = mine.filter(a => a.status === 'done' || a.status === 'ready' || a.status === 'checked_in').map(a => dateOf(a.start)).sort().at(-1)
    if (!lastVisit) continue
    const dueOn = addDays(lastVisit, pet.rebookWeeks * 7)
    if (dueOn > addDays(today, 7)) continue
    const texts = (rebooks.get(pet.id) ?? []).filter(t => dateOf(t.at) > lastVisit)
    const last = (o: Outcome) => texts.filter(t => t.outcome === o).map(t => dateOf(t.at)).sort().at(-1) ?? null
    const sent = last('sent'), skipped = last('skipped')
    const client = getClient(s, pet.clientId)
    const recent = [sent, skipped].some(d => d !== null && daysBetween(d, today) < 14)
    const open = texts.find(t => t.outcome === 'opened')
    out.push({
      pet, client, lastVisit, dueOn, lastTexted: sent, skippedOn: skipped,
      text: recent || client.noPromos ? null : item(s, f, 'rebook', open?.key ?? `rebook:${pet.id}:${today}`, pet.id),
    })
  }
  return out.sort((a, b) => a.dueOn.localeCompare(b.dueOn))
}
