import { newId, type Pet, type State, type TextLog } from './state'
import { joinTexts, uidOf } from './told'
import { readyKey } from './texts'

/** Each saved thing travels on its own, under a key such as 'pet:123'. A null value means deleted. */
export interface Incoming { k: string; rev: number; value: any }
/** What the server last had, as this device knows it. Comparing with it shows who changed what. */
export type Base = Record<string, { rev: number; value: any }>

const LISTS = { client: 'clients', pet: 'pets', service: 'services', appt: 'appts', text: 'texts' } as const
type Kind = keyof typeof LISTS
const idOf = (kind: Kind, x: any): string => `${kind}:${kind === 'text' ? x.key : x.id}`

export function toRecords(s: State): Map<string, any> {
  const { lastBackup: _, ...settings } = s.settings, out = new Map<string, any>([['settings', settings]])
  for (const kind of Object.keys(LISTS) as Kind[]) for (const x of s[LISTS[kind]]) out.set(idOf(kind, x), x)
  return out
}

const isObject = (x: any) => x !== null && typeof x === 'object' && !Array.isArray(x)
export function same(a: any, b: any): boolean {
  // Missing and null both mean "not set": a setting that is new in this version isn't a change.
  if (a === b || (a ?? null) === (b ?? null)) return true
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]))
  if (!isObject(a) || !isObject(b)) return false
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every(k => same(a[k], b[k]))
}

/** Changes on this device that the server doesn't have yet. */
export function changes(s: State, base: Base): { k: string; base: number; value: any }[] {
  const now = toRecords(s), out: { k: string; base: number; value: any }[] = []
  for (const [k, value] of now) if (!base[k] || !same(base[k].value, value)) out.push({ k, base: base[k]?.rev ?? 0, value })
  for (const k in base) if (!now.has(k)) out.push({ k, base: base[k].rev, value: null })
  return out
}

/** Values that only make sense whole. */
const WHOLE = new Set(['usual', 'calendar'])
/** Field by field: whichever side changed it wins, and this device wins if both did. */
function merge(was: any, mine: any, theirs: any): any {
  const out: any = {}
  for (const f of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
    const v = isObject(mine[f]) && isObject(theirs[f]) && !WHOLE.has(f) ? merge(was?.[f] ?? {}, mine[f], theirs[f]) : same(mine[f], was?.[f]) ? theirs[f] : mine[f]
    if (v !== undefined) out[f] = v
  }
  return out
}
/** For forms: writes only what the person changed since `opened`, so another device's edits made meanwhile survive. */
export const keepOthers = <T extends object>(opened: Partial<T>, edited: Partial<T>, now: T): T => merge(opened, { ...opened, ...edited }, now)

/** An appointment's time and status belong together, or confirming the old time would confirm a new one. */
const TIME = ['start', 'minutes', 'status', 'moves', 'timeSetAt', 'tell'], MONEY = ['price', 'tax']
const RANK: Record<string, number> = { cancelled: -1, unconfirmed: 0, confirmed: 1, no_show: 2, checked_in: 3, ready: 4, done: 5 }
function mergeAppt(was: any, mine: any, theirs: any) {
  const out = merge(was, mine, theirs), take = (from: any, fields: string[]) => { for (const f of fields) out[f] = from[f] }
  const changed = (side: any, fields: string[]) => fields.some(f => !same(side[f], was?.[f]))
  if (changed(mine, MONEY) && changed(theirs, MONEY)) take(mine, MONEY)
  if (!changed(mine, TIME) || !changed(theirs, TIME)) return out
  const further = RANK[mine.status] >= RANK[theirs.status] ? mine : theirs
  const cameIn = [mine, theirs].filter(x => RANK[x.status] >= RANK.checked_in && changed(x, ['status']))
  // The pet was really there: no late move or cancellation can undo that.
  if (cameIn.length) take(cameIn.length === 2 ? further : cameIn[0], TIME)
  // The client may have been told it's off and the time given away, so cancelling beats the rest.
  else if (mine.status === 'cancelled' || theirs.status === 'cancelled') take(mine.status === 'cancelled' ? mine : theirs, TIME)
  else if (mine.start !== theirs.start && mine.moves === theirs.moves) { take(mine, TIME); out.moves++; out.status = 'unconfirmed'; out.tell = true }
  else if (mine.moves !== theirs.moves) take(mine.moves > theirs.moves ? mine : theirs, TIME)
  else out.status = further.status
  return out
}

/** Adds the clients, pets and visits of another book that this one lacks, with their text history. Nothing here is changed or removed. */
export function addFrom(s: State, old: State): { clients: number; pets: number; visits: number } {
  const added = { clients: 0, pets: 0, visits: 0 }, haveText = new Set(s.texts.map(t => t.key)), here = new Map(s.appts.map(a => [a.id, a]))
  // Where each old pet, visit and repeating booking ended up.
  const pets = new Map<number, Pet>(), visits = new Map<number, number>(), series = new Map<number, number>(), family = new Map<number, number>()
  for (const c of old.clients) {
    let mine = s.clients.find(x => x.phone === c.phone)
    if (!mine) { mine = { ...structuredClone(c), id: newId() }; s.clients.push(mine); added.clients++ }
    for (const p of old.pets.filter(p => p.clientId === c.id)) {
      let pet = s.pets.find(x => x.clientId === mine.id && x.name.trim().toLowerCase() === p.name.trim().toLowerCase())
      if (!pet) {
        const { usual, ...rest } = structuredClone(p)
        pet = { ...rest, id: newId(), clientId: mine.id, ...(usual?.serviceIds.every(i => s.services.some(x => x.id === i)) && { usual }) }
        s.pets.push(pet); added.pets++
      }
      pets.set(p.id, pet)
      const starts = new Map(s.appts.filter(a => a.petId === pet.id).map(a => [a.start, a.id]))
      for (const a of old.appts.filter(a => a.petId === p.id)) {
        // The same visit, perhaps moved or cancelled here since: this book's version is the right one.
        // The first release counted 1, 2, 3, so small numbers can match by chance.
        const same = a.id >= 1e6 && pet.id === p.id && here.get(a.id)?.petId === pet.id ? a.id : starts.get(a.start)
        if (same !== undefined) { visits.set(a.id, same); continue }
        const id = newId()
        visits.set(a.id, id)
        if (a.series && !series.has(a.series)) series.set(a.series, newId())
        if (a.family && !family.has(a.family)) family.set(a.family, newId())
        s.appts.push({ ...structuredClone(a), id, petId: pet.id, ...(a.series && { series: series.get(a.series) }), ...(a.family && { family: family.get(a.family) }) }); added.visits++
      }
    }
  }
  // Records from the live version are named after their key, so when that changes, whatever refers to them must follow.
  const renamed = new Map<string, string>(), later: TextLog[] = []
  for (const t of old.texts) {
    const pet = pets.get(t.petId), apptId = t.apptId && visits.get(t.apptId)
    if (!pet || (t.apptId && !apptId)) continue
    const from = t.kind === 'rebook' ? t.petId : t.apptId, to = t.kind === 'rebook' ? pet.id : apptId
    const key = t.kind === 'ready' && t.told ? readyKey(Object.keys(t.told).flatMap(id => visits.get(Number(id)) ?? [])) : t.kind === 'series' || t.kind === 'stopped' ? t.key : t.key.replace(`:${from}`, `:${to}`)
    if (haveText.has(key)) continue
    haveText.add(key)
    if (!t.uid) renamed.set(uidOf(t), uidOf({ ...t, key }))
    const remap = <V,>(m?: Record<string, V>) => m && Object.fromEntries(Object.entries(m).flatMap(([id, v]) => visits.has(Number(id)) ? [[visits.get(Number(id))!, v]] : []))
    const news = Object.fromEntries(Object.entries({ told: remap(t.told), moves: remap(t.moves), over: remap(t.over) }).filter(([, v]) => v))
    later.push({ ...structuredClone(t), key, clientId: pet.clientId, petId: pet.id, ...(apptId && { apptId }), ...news })
  }
  const name = (u: string) => renamed.get(u) ?? u
  for (const t of later) s.texts.push({ ...t, ...(t.also && { also: t.also.map(name) }), ...(t.over && { over: Object.fromEntries(Object.entries(t.over).map(([id, us]) => [id, us.map(name)])) }) })
  return added
}

/** What was sent without hearing back, by record. The server may or may not have it. */
export type Unanswered = Record<string, any[]>

/** Puts back what is missing here but was in the shop when last synced. Used on returning, when nobody can say if a deletion was meant for everyone. */
export function restoreMissing(s: State, base: Base) {
  const now = toRecords(s)
  for (const kind of Object.keys(LISTS) as Kind[]) for (const k in base) if (k.startsWith(kind + ':') && !now.has(k)) (s as any)[LISTS[kind]].push(structuredClone(base[k].value))
}

/** Brings the server's news into `s` and `base`. With `takeTheirs`, this device's own version doesn't count. */
export function mergeIn(s: State, base: Base, incoming: Incoming[], takeTheirs = false, unanswered: Unanswered = {}) {
  const now = toRecords(s)
  for (const { k, rev, value } of incoming) {
    if (base[k]?.rev === rev) continue
    const mine = now.get(k), ours = !takeTheirs && unanswered[k]?.some(v => same(v, value))
    const was = ours ? value : base[k]?.value
    const hadIt = !!base[k] || ours
    if (k.startsWith('text:') && !takeTheirs) {
      const settled = (t: any) => !!t && t.outcome !== 'opened'
      // Both devices dealt with the same text.
      if (mine && value && !same(mine, was) && !same(mine, value)) { now.set(k, joinTexts(mine, value)); base[k] = { rev, value }; continue }
      // An answer stays recorded, even if the other device said "not sent" to its own.
      if (settled(value) && !mine) { now.set(k, structuredClone(value)); base[k] = { rev, value }; continue }
      if (!value && settled(mine) && !settled(was)) { delete base[k]; continue }
    }
    if (value === null) { if (!ours) now.delete(k); delete base[k]; continue }
    // Deleted here since the last sync: leave it deleted, and let that be sent.
    if (mine || !hadIt) now.set(k, !mine || takeTheirs || same(mine, was) ? structuredClone(value) : k.startsWith('appt:') ? mergeAppt(was, mine, value) : merge(was, mine, value))
    base[k] = { rev, value }
  }
  const lastBackup = s.settings.lastBackup
  s.settings = { ...now.get('settings'), lastBackup }
  for (const kind of Object.keys(LISTS) as Kind[]) (s as any)[LISTS[kind]] = [...now].filter(([k]) => k.startsWith(kind + ':')).map(([, x]) => x)
  // One device may delete a client while another adds to them.
  const clients = new Set(s.clients.map(c => c.id))
  s.pets = s.pets.filter(p => clients.has(p.clientId))
  const pets = new Set(s.pets.map(p => p.id))
  s.appts = s.appts.filter(a => pets.has(a.petId))
  s.texts = s.texts.filter(t => pets.has(t.petId) && clients.has(t.clientId))
}
