import { canMove, endOf } from './booking'
import { getClient, getPet, KINDS, Problem, wordingOf, type Appt, type Client, type Kind, type Outcome, type Pet, type State, type TextLog } from './state'
import { heardAbout, OTHER, place, type Heard, type Told } from './told'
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
  moves?: Record<string, number>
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

/** Looked up once per list, because a shop collects tens of thousands of texts. */
interface Found { texts: Map<string, TextLog>; pets: Map<number, Pet>; series: Map<number, Appt[]>; heard: Map<number, Heard[]>; /** Every time a pet is booked for. */ booked: Set<string> }
function index(s: State): Found {
  const series = new Map<number, Appt[]>()
  for (const a of s.appts) if (a.series) { const l = series.get(a.series); if (l) l.push(a); else series.set(a.series, [a]) }
  const booked = new Set(s.appts.filter(a => a.status !== 'cancelled' && a.status !== 'no_show').map(a => `${a.petId}@${a.start}`))
  return { booked, texts: new Map(s.texts.map(t => [t.key, t])), pets: new Map(s.pets.map(p => [p.id, p])), series, heard: heardAbout(s, new Map(s.appts.map(a => [a.id, a]))) }
}

type Facts = Record<string, Told>
const sameFacts = (a: Facts, b: Facts) => { const k = Object.keys(a); return k.length === Object.keys(b).length && k.every(x => a[x] === b[x]) }
function item(s: State, f: Found, kind: Kind, key: string, petId: number, a?: Appt, told?: Facts, moves?: Record<string, number>, starts?: string[]): TextItem {
  const pet = getPet(s, petId), client = getClient(s, pet.clientId), log = f.texts.get(key)
  return {
    key, kind, client, pet, appt: a, told, moves, body: writeText(s, kind, petId, a, starts),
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
/** A time they were told for a visit that has taken place, by a device that hadn't heard. Arriving settles all earlier news. */
const stray = (h: Heard, a: Appt, now: string) => typeof h.v === 'string' && h.v !== a.start && h.v > now && !h.old

/**
 * What the client needs to hear about a visit: that it's on at this time, or that the ones they may expect are off.
 * A text that was opened but never answered might have gone, so it's enough to raise a doubt, never to settle one.
 */
function newsOf(f: Found, a: Appt, now: string): { on: Kind } | { off: string[]; unheard: boolean } | null {
  const heard = f.heard.get(a.id) ?? [], firm = heard.filter(h => !h.maybe)
  if (canMove(a) && a.start > now) {
    if (firm.length && heard.every(h => h.v === a.start)) return null
    // Earlier versions kept no record of a change made without a text, only that it was.
    if (!a.tell && firm.every(h => h.old)) return null
    return { on: heard.some(h => h.v !== null && h.v !== a.start) ? 'moved' : 'booked' }
  }
  const off = (list: Heard[]) => {
    const times = [...new Set(list.flatMap(h => (h.v === null ? [] : [h.v === OTHER ? a.start : h.v])))]
      // Another visit may have taken that time since; calling it off would only confuse.
      .filter(x => x > now && !f.booked.has(`${a.petId}@${x}`)).sort()
    return times.length ? { off: times, unheard: false } : null
  }
  if (HERE.has(a.status)) return off(heard.filter(h => stray(h, a, now)))
  const missed = a.start <= now && (canMove(a) || a.status === 'no_show')
  if (!missed && !(a.status === 'cancelled' && (a.tell || firm.some(h => h.v === null)))) return null
  // They may also know the time in the book, from the phone or the counter, even if no text about it went.
  const book: Heard[] = !missed && a.tell && !firm.some(h => h.v === null) ? [{ uids: [], v: a.start, at: '', sent: false, old: false, maybe: false }] : []
  const news = off([...heard, ...book])
  return news && { ...news, unheard: !heard.length }
}

const URGENCY: Kind[] = ['ready', 'cancelled', 'stopped', 'moved', 'series', 'nudge', 'reminder', 'booked']
/**
 * What to text, worked out by comparing the book with what each client was last told.
 * Nothing here depends on which device made a change, or in what order.
 */
export function textsToSend(s: State, nowDate: Date, f = index(s)): TextItem[] {
  const now = stamp(nowDate), today = dateOf(now), from = addDays(today, -2), { remindDays } = s.settings, out: TextItem[] = []
  const lists = new Map<number, { on: Appt[]; off: [Appt, string[], boolean][] }>(), quiet = new Set<number>()
  const add = (kind: Kind, key: string, about: Appt[], told?: Facts, starts?: string[]) =>
    out.push(item(s, f, kind, key, about[0].petId, about[0], told, told && Object.fromEntries(about.map(a => [a.id, a.moves])), starts))
  // Earlier versions left the time out of the key.
  const keyOf = (kind: Kind, a: Appt) => { const old = `${kind}:${a.id}:${a.moves}`, t = f.texts.get(old); return t && (!t.told || t.told[a.id] === a.start) ? old : `${old}:${a.start}` }
  const handled = (kind: Kind, a: Appt) => { const t = f.texts.get(keyOf(kind, a)); return t && t.outcome !== 'opened' ? t : null }
  const inWindow = (a: Appt) => daysBetween(a.timeSetAt, a.start) > remindDays && daysBetween(now, a.start) <= remindDays
  const single = (a: Appt, kind: Kind, gone: Appt[] = []) => {
    // Someone who has heard nothing yet, this close to the day, needs only the reminder.
    // A question that is still open stays the same question.
    const asking = (['moved', 'booked'] as const).find(k => { const t = f.texts.get(keyOf(k, a)); return t?.outcome === 'opened' && (!t.told || t.told[a.id] === a.start) })
    const k = asking ?? (kind === 'booked' && inWindow(a) && !handled('reminder', a) ? 'reminder' : kind)
    add(k, keyOf(k, a), [a, ...gone], { [a.id]: a.start, ...Object.fromEntries(gone.map(x => [x.id, null])) })
    quiet.add(a.id)
  }
  const cancelled = (off: [Appt, string[], boolean][], series: number) => {
    const about = off.map(([a]) => a), told = Object.fromEntries(about.map(a => [a.id, null])), starts = off.flatMap(([, x]) => x)
    if (starts.length === 1) add('cancelled', `cancelled:${about[0].id}`, about, told, starts)
    else add('stopped', listKey('stopped', series, Object.fromEntries(off.map(([a, x]) => [a.id, x.join()]))), about, told, starts)
  }

  const recent = s.appts.filter(a => HERE.has(a.status) ? (a.status === 'ready' && a.start >= from) || !!f.heard.get(a.id)?.some(h => stray(h, a, now)) : a.start >= from || f.heard.has(a.id))
  for (const a of recent) {
    if (!f.pets.get(a.petId)?.active) { quiet.add(a.id); continue }
    if (a.status === 'ready') {
      const t = f.texts.get(`ready:${a.id}`)
      if (daysBetween(a.start, now) <= 1 && (!t || t.outcome === 'opened')) add('ready', `ready:${a.id}`, [a])
    }
    const news = newsOf(f, a, now)
    if (!news) continue
    if (!a.series) { if ('on' in news) single(a, news.on); else cancelled([[a, news.off, news.unheard]], a.id); continue }
    let l = lists.get(a.series)
    if (!l) lists.set(a.series, l = { on: [], off: [] })
    if ('on' in news) l.on.push(a); else l.off.push([a, news.off, news.unheard])
  }
  for (const [series, { on, off: dropped }] of lists) {
    // Visits dropped before the client heard of the series simply aren't in the list they are about to get.
    const off = on.length ? dropped.filter(([, , unheard]) => !unheard) : dropped, gone = on.length ? dropped.filter(([, , unheard]) => unheard).map(([a]) => a) : []
    if (off.length) cancelled(off, series)
    if (!on.length) continue
    // "Bella's appointment is now…" would leave them guessing which one, so with several visits the whole list goes.
    const all = f.series.get(series)!.filter(a => canMove(a) && a.start > now).sort((a, b) => a.start.localeCompare(b.start))
    if (all.length === 1) { const news = newsOf(f, all[0], now); if (news && 'on' in news) single(all[0], news.on, gone); continue }
    const told: Facts = Object.fromEntries([...all.map(a => [a.id, a.start]), ...gone.map(a => [a.id, null])])
    add('series', listKey('series', series, told), [...all, ...gone], told, all.map(a => a.start))
    for (const a of all) quiet.add(a.id)
  }
  for (const a of recent) {
    if (quiet.has(a.id) || !canMove(a) || a.start <= now) continue
    // Any text naming the time this close to the day has done the reminder's job.
    const fresh = f.heard.get(a.id)?.some(h => h.sent && h.v === a.start && daysBetween(h.at, a.start) <= remindDays)
    const due = inWindow(a) && !fresh, reminded = handled('reminder', a)
    if (due && !reminded) { add('reminder', keyOf('reminder', a), [a], { [a.id]: a.start }); continue }
    const asked = reminded ?? handled('moved', a) ?? handled('booked', a)
    if (daysBetween(now, a.start) === 1 && a.status === 'unconfirmed' && asked?.outcome === 'sent' && dateOf(asked.at) < today && !handled('nudge', a)) add('nudge', keyOf('nudge', a), [a], { [a.id]: a.start })
  }
  return out.sort((a, b) => URGENCY.indexOf(a.kind) - URGENCY.indexOf(b.kind) || a.appt!.start.localeCompare(b.appt!.start))
}

export function logText(s: State, t: TextItem, outcome: Outcome, now: Date) {
  const was = s.texts.find(x => x.key === t.key)
  s.texts = s.texts.filter(x => x !== was)
  const news = t.told && { told: t.told, moves: t.moves, ...place(s, Object.keys(t.told).map(Number), outcome, was) }
  s.texts.push({ key: t.key, kind: t.kind, clientId: t.client.id, petId: t.pet.id, apptId: t.appt?.id, body: t.body, at: stamp(now), ms: +now, outcome, ...news })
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
