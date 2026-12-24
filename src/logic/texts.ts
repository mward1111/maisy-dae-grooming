import { canMove, endOf, together } from './booking'
import { getClient, getPet, petNames, KINDS, Problem, wordingOf, type Appt, type Client, type Kind, type Outcome, type Pet, type State, type TextLog } from './state'
import { heardAbout, OTHER, place, sentAt, type Heard, type Told } from './told'
import { addDays, dateLabel, dateOf, daysBetween, stamp, timeLabel } from './time'

export const PLACEHOLDERS = ['client', 'pet', 'shop', 'date', 'time', 'confirm', 'dates'] as const
const CONFIRM = 'Reply YES to confirm. '

export const KIND_LABEL: Record<Kind, string> = {
  booked: 'Booking', moved: 'New time', reminder: 'Reminder', nudge: 'No reply yet', cancelled: 'Cancelled', ready: 'Ready for pickup', rebook: 'Due back',
  series: 'Repeat visits', stopped: 'Repeat cancelled',
}

export interface TextItem {
  key: string; kind: Kind; client: Client; pet: Pet; /** Every pet it names. */ pets: Pet[]; appt?: Appt; body: string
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
export function writeText(s: State, kind: Kind, petId: number | number[], a?: Appt, starts: string[] = a ? [a.start] : [], ask = a?.status === 'unconfirmed'): string {
  const pets = [petId].flat().map(id => getPet(s, id)), wording = wordingOf(s, kind)
  // The shop writes its wording for one pet; "Bella is" becomes "Bella and Coco are".
  const fitted = pets.length > 1 ? wording.replace(/(\{pet\} )(is|was|has)\b/g, (_, who, verb) => who + { is: 'are', was: 'were', has: 'have' }[verb as 'is']) : wording
  return fillWording(fitted, {
    client: getClient(s, pets[0].clientId).firstName, pet: petNames(pets), shop: s.settings.shopName,
    date: starts.length ? dateLabel(starts[0]) : '', time: starts.length ? timeLabel(starts[0]) : '', dates: starts.length ? listDates(starts) : '',
    confirm: ask ? CONFIRM : '',
  })
}

/** Looked up once per list, because a shop collects tens of thousands of texts. */
interface Found {
  texts: Map<string, TextLog>; pets: Map<number, Pet>; heard: Map<number, Heard[]>
  /** Visits of one repeating booking, for one pet. */
  series: Map<string, Appt[]>
  /** Visits of pets that come together. */
  family: Map<string, Appt[]>
  /** The latest record of each kind that named this visit at this time. */
  said: Map<string, TextLog>
  /** Every time a pet is booked for. */
  booked: Set<string>
  /** Pickup texts that named this visit. */
  ready: Map<number, TextLog[]>
}
const visitKey = (a: Appt) => (a.family ? `${a.family}@${a.start}` : `${a.id}`)
const isOn = (a: Appt) => a.status !== 'cancelled' && a.status !== 'no_show'
function index(s: State): Found {
  const series = new Map<string, Appt[]>(), family = new Map<string, Appt[]>(), booked = new Set<string>(), appts = new Map(s.appts.map(a => [a.id, a])), said = new Map<string, TextLog>(), ready = pickups(s)
  const push = <V,>(m: Map<string, V[]>, k: string, v: V) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]) }
  for (const a of s.appts) {
    if (a.series) push(series, `${a.series}|${a.petId}`, a)
    if (a.family && isOn(a)) push(family, visitKey(a), a)
    if (isOn(a)) booked.add(`${a.petId}@${a.start}`)
  }
  for (const t of s.texts) {
    if (!t.apptId || t.key.startsWith('quiet:') || !(t.kind === 'booked' || t.kind === 'moved' || t.kind === 'reminder' || t.kind === 'nudge')) continue
    // Records from the first versions name one visit, and say how often it had moved instead of when it was.
    const a = appts.get(t.apptId), told = t.told ?? (a && Number(t.key.split(':')[2]) === a.moves ? { [a.id]: a.start } : {})
    for (const id in told) { const b = appts.get(Number(id)); if (!b || !canMove(b)) continue; const k = `${t.kind}|${id}|${told[id]}`, old = said.get(k); if (!old || sentAt(t) >= sentAt(old)) said.set(k, t) }
  }
  return { series, family, booked, said, ready, texts: new Map(s.texts.map(t => [t.key, t])), pets: new Map(s.pets.map(p => [p.id, p])), heard: heardAbout(s, appts) }
}

type Facts = Record<string, Told>
const sameFacts = (a: Facts, b: Facts) => { const k = Object.keys(a); return k.length === Object.keys(b).length && k.every(x => a[x] === b[x]) }
function item(s: State, f: Pick<Found, 'texts'>, kind: Kind, key: string, about: Appt[], told?: Facts, starts?: string[], ids?: number[]): TextItem {
  const pets = [...new Set(ids ?? about.map(a => a.petId))].map(id => getPet(s, id)), client = getClient(s, pets[0].clientId), log = f.texts.get(key), a = about[0] as Appt | undefined
  return {
    key, kind, client, pet: pets[0], pets, appt: a, told, moves: told && Object.fromEntries(about.map(x => [x.id, x.moves])),
    body: writeText(s, kind, pets.map(p => p.id), a, starts, about.some(x => x.status === 'unconfirmed')),
    by: client.prefersCall ? 'call' : 'text', opened: log?.outcome === 'opened' && (!log.told || !told || sameFacts(log.told, told)),
  }
}
function pickups(s: State): Map<number, TextLog[]> {
  const out = new Map<number, TextLog[]>()
  for (const t of s.texts) if (t.kind === 'ready') for (const id of t.told ? Object.keys(t.told).map(Number) : [t.apptId!]) { const l = out.get(id); if (l) l.push(t); else out.set(id, [t]) }
  return out
}
/** Pickup texts for the pets of one visit: any that's still a question, and one for those whose owner hasn't been told. */
function pickupTexts(s: State, f: Pick<Found, 'texts' | 'ready'>, all: Appt[]): TextItem[] {
  const out: TextItem[] = [], logs = (a: Appt) => f.ready.get(a.id) ?? [], fresh: Appt[] = []
  let left = all.filter(x => x.status === 'ready' && logs(x).every(t => t.outcome === 'opened')).sort((x, y) => x.id - y.id)
  while (left.length) {
    const [x] = left, t = logs(x).sort((p, q) => sentAt(q) - sentAt(p))[0], named = t?.told ? all.filter(y => t.told![y.id]) : [x]
    if (!t) fresh.push(x)
    else if (!named.some(y => y.status === 'checked_in')) out.push(item(s, f, 'ready', t.key, named, t.told))
    left = left.filter(y => !named.includes(y))
  }
  // Pets that came together go home together, so a new one waits until the last of them is done.
  if (fresh.length && !all.some(x => x.status === 'checked_in'))
    out.push(item(s, f, 'ready', readyKey(fresh.map(x => x.id)), fresh, fresh[0].family ? Object.fromEntries(fresh.map(x => [x.id, x.start])) : undefined))
  return out
}
export const readyKey = (ids: number[]) => `ready:${[...ids].sort((a, b) => a - b).join('+')}`
/** The pickup text to send as this one is finished, with any others waiting for it. Null if its owner was told already. */
export function readyText(s: State, a: Appt): TextItem | null {
  const all = together(s, a).filter(x => x === a || getPet(s, x.petId).active).map(x => (x === a ? { ...x, status: 'ready' as const } : x))
  return pickupTexts(s, { texts: new Map(), ready: pickups(s) }, all).find(t => !s.texts.some(x => x.key === t.key) && t.pets.some(p => p.id === a.petId)) ?? null
}

/** Names a list by what it says, so a list that has since changed counts as a new text. */
const listKey = (kind: Kind, series: number | string, told: Facts) => {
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
  type Off = { a: Appt; times: string[]; unheard: boolean }
  const done = new Set<number>(), asked = new Map<number, Kind>()
  /** `pets` names only some of those it speaks for, when the rest are simply left out of what the client gets. */
  const add = (kind: Kind, key: string, about: Appt[], told?: Facts, starts?: string[], pets?: number[]) => out.push(item(s, f, kind, key, about, told, starts, pets))
  const said = (kind: Kind, a: Appt) => f.said.get(`${kind}|${a.id}|${a.start}`)
  const handled = (kind: Kind, a: Appt) => { const t = said(kind, a); return t && t.outcome !== 'opened' ? t : null }
  const active = (a: Appt) => !!f.pets.get(a.petId)?.active
  const live = (a: Appt) => canMove(a) && a.start > now && active(a)
  const inWindow = (a: Appt) => daysBetween(a.timeSetAt, a.start) > remindDays && daysBetween(now, a.start) <= remindDays
  /** Everyone expected at this time with this pet. */
  const party = (a: Appt) => (a.family ? (f.family.get(visitKey(a)) ?? [a]).filter(live) : [a]).sort((x, y) => x.id - y.id)
  const say = (kind: Kind, all: Appt[], gone: Appt[] = []) => {
    const told: Facts = Object.fromEntries([...all.map(a => [a.id, a.start]), ...gone.map(a => [a.id, null])]), [a] = all, before = said(kind, a)
    // One of the pets it named may have changed since. For these it's still the same question, about the same text.
    if (a.family && before?.outcome === 'opened' && before.told && !sameFacts(before.told, told) && Object.keys(told).every(id => before.told![id] === told[id])) {
      const ids = s.appts.filter(x => before.told![x.id]).map(x => x.petId)
      out.push({ ...item(s, f, kind, before.key, all, undefined, undefined, ids), told: before.told, moves: before.moves, body: before.body })
      for (const x of all) done.add(x.id)
      return
    }
    const open = before?.outcome === 'opened' && (before.told ? sameFacts(before.told, told) : all.length === 1)
    const plain = `${kind}:${a.id}:${a.moves}:${a.start}`
    add(kind, open ? before.key : all.length > 1 ? `${plain}:${listKey(kind, '', told).split(':').at(-1)}` : plain, [...all, ...gone], told, undefined, all.map(x => x.petId))
    for (const x of all) done.add(x.id)
  }
  /** Tells of one time, for every pet expected then. */
  const announce = (all: Appt[], gone: Appt[] = []) => {
    // A question that is still open stays the same question.
    const open = (['moved', 'booked'] as const).find(k => { const t = said(k, all[0]); return t?.outcome === 'opened' && (t.told ? all.every(a => t.told![a.id] === a.start) : all.length === 1) })
    const kind = all.some(a => asked.get(a.id) === 'moved') ? 'moved' : 'booked'
    // Someone who has heard nothing yet, this close to the day, needs only the reminder.
    say(open ?? (kind === 'booked' && all.every(a => inWindow(a) && !handled('reminder', a)) ? 'reminder' : kind), all, gone)
  }
  const cancelled = (off: Off[], series: number | string) => {
    const about = off.map(x => x.a).sort((x, y) => x.id - y.id), told = Object.fromEntries(about.map(a => [a.id, null])), starts = [...new Set(off.flatMap(x => x.times))]
    if (starts.length === 1) add('cancelled', about.length > 1 ? listKey('cancelled', about[0].id, told) : `cancelled:${about[0].id}`, about, told, starts)
    else add('stopped', listKey('stopped', series, Object.fromEntries(off.map(x => [x.a.id, x.times.join()]))), about, told, starts)
  }
  const bundle = <V,>(list: V[], key: (v: V) => string) => { const m = new Map<string, V[]>(); for (const v of list) { const k = key(v), l = m.get(k); if (l) l.push(v); else m.set(k, [v]) } return [...m.values()] }

  const recent = s.appts.filter(a => HERE.has(a.status) ? (a.status === 'ready' && a.start >= from) || !!f.heard.get(a.id)?.some(h => stray(h, a, now)) : a.start >= from || f.heard.has(a.id))
  const on: Appt[] = [], off: Off[] = [], lists = new Map<string, { on: Appt[]; off: Off[] }>()
  for (const a of recent) {
    if (!active(a)) { done.add(a.id); continue }
    if (a.status === 'ready' && daysBetween(a.start, now) <= 1 && !done.has(a.id)) {
      const all = a.family ? f.family.get(visitKey(a))!.filter(active) : [a]
      for (const x of all) if (x.status === 'ready') done.add(x.id)
      out.push(...pickupTexts(s, f, all))
    }
    const news = newsOf(f, a, now)
    if (!news) continue
    if ('on' in news) asked.set(a.id, news.on)
    if (!a.series) { if ('on' in news) on.push(a); else off.push({ a, times: news.off, unheard: news.unheard }); continue }
    const key = `${a.series}|${a.petId}`
    let l = lists.get(key)
    if (!l) lists.set(key, l = { on: [], off: [] })
    if ('on' in news) l.on.push(a); else l.off.push({ a, times: news.off, unheard: news.unheard })
  }
  const dates: { series: number; all: Appt[]; gone: Appt[] }[] = [], dropped: Off[][] = [], lone = new Map<number, Appt[]>()
  for (const [key, l] of lists) {
    // Visits dropped before the client heard of the series simply aren't in the list they are about to get.
    const drop = l.on.length ? l.off.filter(x => !x.unheard) : l.off, gone = l.on.length ? l.off.filter(x => x.unheard).map(x => x.a) : []
    if (drop.length) dropped.push(drop)
    if (!l.on.length) continue
    // "Bella's appointment is now…" would leave them guessing which one, so with several visits the whole list goes.
    const all = f.series.get(key)!.filter(live).sort((a, b) => a.start.localeCompare(b.start))
    if (all.length > 1) dates.push({ series: all[0].series!, all, gone }); else { on.push(all[0]); lone.set(all[0].id, gone) }
  }
  // Pets with the same dates share one text.
  for (const same of bundle(dates, d => `${d.series}|${d.all.map(a => a.start).join()}`)) {
    const all = same.flatMap(d => d.all), gone = same.flatMap(d => d.gone), told: Facts = Object.fromEntries([...all.map(a => [a.id, a.start]), ...gone.map(a => [a.id, null])])
    add('series', listKey('series', same[0].series, told), [...all, ...gone], told, same[0].all.map(a => a.start), all.map(a => a.petId))
    for (const a of all) done.add(a.id)
  }
  for (const same of bundle(dropped, d => `${d[0].a.series}|${d.flatMap(x => x.times).sort().join()}`)) cancelled(same.flat(), same[0][0].a.series!)
  for (const same of bundle(off, x => `${x.a.family ?? x.a.id}|${x.times.join()}`)) cancelled(same, same[0].a.id)
  for (const a of on) if (!done.has(a.id)) { const all = party(a).filter(x => !done.has(x.id)); announce(all, all.flatMap(x => lone.get(x.id) ?? [])) }

  for (const a of recent) {
    if (done.has(a.id) || !live(a)) continue
    const all = party(a).filter(x => !done.has(x.id))
    for (const x of all) done.add(x.id)
    // Any text naming the time this close to the day has done the reminder's job.
    const due = all.some(x => inWindow(x) && !handled('reminder', x) && !f.heard.get(x.id)?.some(h => h.sent && h.v === x.start && daysBetween(h.at, x.start) <= remindDays))
    if (due) { say('reminder', all); continue }
    const quiet = all.filter(x => { const t = handled('reminder', x) ?? handled('moved', x) ?? handled('booked', x); return x.status === 'unconfirmed' && t?.outcome === 'sent' && dateOf(t.at) < today && !handled('nudge', x) })
    if (daysBetween(now, a.start) === 1 && quiet.length) say('nudge', quiet)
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
      text: recent || client.noPromos ? null : item(s, f, 'rebook', open?.key ?? `rebook:${pet.id}:${today}`, [], undefined, undefined, [pet.id]),
    })
  }
  return out.sort((a, b) => a.dueOn.localeCompare(b.dueOn))
}
