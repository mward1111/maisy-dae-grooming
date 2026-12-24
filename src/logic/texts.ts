import { canMove, endOf } from './booking'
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
  /** Which visits it speaks for, and what it says of each. */
  told?: Record<string, string | null>
  named?: Record<string, string>
}

export function fillWording(wording: string, values: Record<(typeof PLACEHOLDERS)[number], string>) {
  return wording.replace(/\{(\w+)\}/g, (all, k) => (k in values ? values[k as 'pet'] : all)).replace(/ {2,}/g, ' ').trim()
}

/** "Tue Jan 12, Tue Feb 23 and Tue Apr 6, all at 10:00 AM", kept short enough to text. */
function listDates(starts: string[]): string {
  const list = [...starts].sort(), same = list.every(x => x.slice(11) === list[0].slice(11)), most = 8
  const words = list.slice(0, most).map(x => dateLabel(x) + (same ? '' : ` at ${timeLabel(x)}`)), left = list.length - most
  const all = left > 0 ? `${words.join(', ')} and ${left} more until ${dateLabel(list.at(-1)!)}` : words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words[0]
  return same ? `${all}, ${list.length > 1 ? 'all ' : ''}at ${timeLabel(list[0])}` : all
}

/** `starts` are the times to name, when they aren't simply the appointment's own. */
export function writeText(s: State, kind: Kind, petId: number, a?: Appt, starts: string[] = a ? [a.start] : []): string {
  const pet = getPet(s, petId)
  return fillWording(wordingOf(s, kind), {
    client: getClient(s, pet.clientId).firstName, pet: pet.name, shop: s.settings.shopName,
    date: starts.length ? dateLabel(starts[0]) : '', time: starts.length ? timeLabel(starts[0]) : '', dates: starts.length ? listDates(starts) : '',
    confirm: a?.status === 'unconfirmed' ? CONFIRM : '',
  })
}

/** A start time, null for "it's off", or OTHER: some earlier time that an old record didn't note. */
type Told = string | null
const OTHER = 'other'
interface Fact { sent?: Told; settled?: Told; opened?: Told }
/** Looked up once per list, because a shop collects tens of thousands of texts. */
interface Found { texts: Map<string, TextLog>; pets: Map<number, Pet>; series: Map<number, Appt[]>; facts: Map<number, Fact> }

function toldBy(t: TextLog, appts: Map<number, Appt>): Record<string, Told> {
  if (t.told) return t.told
  if (!t.apptId || t.kind === 'ready' || t.kind === 'rebook') return {}
  if (t.kind === 'cancelled') return { [t.apptId]: null }
  const a = appts.get(t.apptId)
  return a ? { [t.apptId]: Number(t.key.split(':')[2]) === a.moves ? a.start : OTHER } : {}
}
function index(s: State): Found {
  const appts = new Map(s.appts.map(a => [a.id, a])), series = new Map<number, Appt[]>(), facts = new Map<number, Fact>()
  for (const a of s.appts) if (a.series) { const l = series.get(a.series); if (l) l.push(a); else series.set(a.series, [a]) }
  // Oldest first, so the latest word on each visit is what stays.
  // A finished visit has nothing left to tell, unless its client was told some other time. That rules out most of the history.
  const news = s.texts.filter(t => {
    if (t.kind === 'ready' || t.kind === 'rebook') return false
    const a = t.apptId && t.kind !== 'series' && t.kind !== 'stopped' ? appts.get(t.apptId) : undefined
    return a?.status !== 'done' || (!!t.told && t.told[a.id] !== a.start)
  }).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : (a.ms ?? 0) - (b.ms ?? 0)))
  for (const t of news) {
    const told = toldBy(t, appts)
    for (const id in told) {
      let fact = facts.get(Number(id))
      if (!fact) facts.set(Number(id), fact = {})
      // Sent by a device that was out of step: it cancelled a time the client no longer had in mind.
      if (told[id] === null && t.named && typeof fact.sent === 'string' && fact.sent !== OTHER && fact.sent !== t.named[id]) continue
      if (t.outcome === 'opened') fact.opened = told[id]
      else { fact.settled = told[id]; delete fact.opened; if (t.outcome === 'sent') fact.sent = told[id] }
    }
  }
  return { texts: new Map(s.texts.map(t => [t.key, t])), pets: new Map(s.pets.map(p => [p.id, p])), series, facts }
}

type Facts = Record<string, Told>
const sameFacts = (a: Facts, b: Facts) => { const k = Object.keys(a); return k.length === Object.keys(b).length && k.every(x => a[x] === b[x]) }
function item(s: State, f: Found, kind: Kind, key: string, petId: number, a?: Appt, told?: Facts, starts?: string[], named?: Record<string, string>): TextItem {
  const pet = getPet(s, petId), client = getClient(s, pet.clientId), log = f.texts.get(key)
  return {
    key, kind, client, pet, appt: a, told, named, body: writeText(s, kind, petId, a, starts),
    by: client.prefersCall ? 'call' : 'text', opened: log?.outcome === 'opened' && (!log.told || !told || sameFacts(log.told, told)),
  }
}
/** Names a list by what it says, so a list that has since changed counts as a new text. */
const listKey = (kind: Kind, series: number, told: Facts) => {
  let h = 5381
  for (const ch of JSON.stringify(Object.entries(told).sort(([a], [b]) => (a < b ? -1 : 1)))) h = (h * 33 + ch.charCodeAt(0)) % 9007199254740
  return `${kind}:${series}:h${h.toString(36)}`
}

const HERE = new Set(['checked_in', 'ready', 'done'])
const stillExpects = (v: Told | undefined, a: Appt, now: string) => typeof v === 'string' && v !== OTHER && v !== a.start && v > now
/** What the client needs to hear about a visit: that it's on at this time, or that the one they know of is off. */
function newsOf(f: Found, a: Appt, now: string): { on: Kind } | { off: string; unheard: boolean } | null {
  const { sent, settled, opened } = f.facts.get(a.id) ?? {}
  // If the messages app was opened but nobody said whether it went, the client may know.
  const believes = opened !== undefined ? opened : sent
  if (canMove(a) && a.start > now) {
    if (settled === a.start || (sent === a.start && opened === undefined) || !a.tell) return null
    return { on: typeof believes === 'string' && believes !== a.start ? 'moved' : 'booked' }
  }
  // Another device, not yet in step, may have told them a new time for a visit that has since taken place.
  if (HERE.has(a.status)) return stillExpects(believes, a, now) ? { off: believes as string, unheard: false } : null
  const missed = a.start <= now && (canMove(a) || a.status === 'no_show')
  if (believes === null || settled === null || !(missed || (a.status === 'cancelled' && a.tell))) return null
  // Without any text they may still know, from the phone or the counter, so a cancellation is offered all the same.
  const unheard = believes === undefined, expected = unheard || believes === OTHER ? a.start : believes
  return expected > now ? { off: expected, unheard } : null
}

const URGENCY: Kind[] = ['ready', 'cancelled', 'stopped', 'moved', 'series', 'nudge', 'reminder', 'booked']
/**
 * What to text, worked out by comparing the book with what each client was last told.
 * Nothing here depends on which device made a change, or in what order.
 */
export function textsToSend(s: State, nowDate: Date, f = index(s)): TextItem[] {
  const now = stamp(nowDate), today = dateOf(now), from = addDays(today, -2), { remindDays } = s.settings, out: TextItem[] = []
  const lists = new Map<number, { on: Appt[]; off: [Appt, string, boolean][] }>(), quiet = new Set<number>()
  const add = (kind: Kind, key: string, a: Appt, told?: Facts, starts?: string[], named?: Record<string, string>) => out.push(item(s, f, kind, key, a.petId, a, told, starts, named))
  const cancelled = (a: Appt, start: string) => add('cancelled', `cancelled:${a.id}`, a, { [a.id]: null }, [start], { [a.id]: start })
  const handled = (kind: Kind, a: Appt) => {
    const t = f.texts.get(`${kind}:${a.id}:${a.moves}`)
    return t && t.outcome !== 'opened' && (!t.told || t.told[a.id] === a.start) ? t : null
  }
  const inWindow = (a: Appt) => daysBetween(a.timeSetAt, a.start) > remindDays && daysBetween(now, a.start) <= remindDays
  const single = (a: Appt, kind: Kind) => {
    // Someone who has heard nothing yet, this close to the day, needs only the reminder.
    const k = kind === 'booked' && inWindow(a) && !handled('reminder', a) ? 'reminder' : kind
    add(k, `${k}:${a.id}:${a.moves}`, a, { [a.id]: a.start })
    quiet.add(a.id)
  }

  const recent = s.appts.filter(a => {
    const fact = f.facts.get(a.id)
    return HERE.has(a.status) ? (a.status === 'ready' && a.start >= from) || (!!fact && stillExpects(fact.opened ?? fact.sent, a, now)) : a.start >= from || !!fact
  })
  for (const a of recent) {
    if (!f.pets.get(a.petId)?.active) { quiet.add(a.id); continue }
    if (a.status === 'ready') {
      const t = f.texts.get(`ready:${a.id}`)
      if (daysBetween(a.start, now) <= 1 && (!t || t.outcome === 'opened')) add('ready', `ready:${a.id}`, a)
    }
    const news = newsOf(f, a, now)
    if (!news) continue
    if (!a.series) { if ('on' in news) single(a, news.on); else cancelled(a, news.off); continue }
    let l = lists.get(a.series)
    if (!l) lists.set(a.series, l = { on: [], off: [] })
    if ('on' in news) l.on.push(a); else l.off.push([a, news.off, news.unheard])
  }
  for (const [series, { on, off: dropped }] of lists) {
    const all = f.series.get(series)!.filter(a => canMove(a) && a.start > now).sort((a, b) => a.start.localeCompare(b.start))
    // Visits dropped before the client heard of the series simply aren't in the list they get.
    const off = all.length ? dropped.filter(([, , unheard]) => !unheard) : dropped
    if (off.length === 1) cancelled(off[0][0], off[0][1])
    else if (off.length) { const told = Object.fromEntries(off.map(([a]) => [a.id, null])); add('stopped', listKey('stopped', series, told), off[0][0], told, off.map(([, start]) => start), Object.fromEntries(off.map(([a, start]) => [a.id, start]))) }
    if (!on.length) continue
    // "Bella's appointment is now…" would leave them guessing which one, so with several visits the whole list goes.
    if (all.length === 1) { const news = newsOf(f, all[0], now); if (news && 'on' in news) single(all[0], news.on); continue }
    const told = Object.fromEntries(all.map(a => [a.id, a.start]))
    add('series', listKey('series', series, told), all[0], told, all.map(a => a.start))
    for (const a of all) quiet.add(a.id)
  }
  for (const a of recent) {
    if (quiet.has(a.id) || !canMove(a) || a.start <= now) continue
    const reminding = inWindow(a), key = (k: Kind) => `${k}:${a.id}:${a.moves}`
    if (reminding && !handled('reminder', a)) { add('reminder', key('reminder'), a, { [a.id]: a.start }); continue }
    const asked = reminding ? handled('reminder', a) : handled('moved', a) ?? handled('booked', a)
    if (daysBetween(now, a.start) === 1 && a.status === 'unconfirmed' && asked?.outcome === 'sent' && dateOf(asked.at) < today && !handled('nudge', a)) add('nudge', key('nudge'), a, { [a.id]: a.start })
  }
  return out.sort((a, b) => URGENCY.indexOf(a.kind) - URGENCY.indexOf(b.kind) || a.appt!.start.localeCompare(b.appt!.start))
}

export function logText(s: State, t: TextItem, outcome: Outcome, now: Date) {
  s.texts = s.texts.filter(x => x.key !== t.key)
  s.texts.push({ key: t.key, kind: t.kind, clientId: t.client.id, petId: t.pet.id, apptId: t.appt?.id, body: t.body, at: stamp(now), ms: +now, outcome, ...(t.told && { told: t.told }), ...(t.named && { named: t.named }) })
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
  if (kind !== 'series' && kind !== 'stopped' && body.includes('{dates}')) throw new Problem('{dates} only works in the texts about repeat visits.')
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
