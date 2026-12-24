import { newId, type State } from './state'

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
const PROGRESS = ['unconfirmed', 'confirmed', 'checked_in', 'ready', 'done']
function mergeAppt(was: any, mine: any, theirs: any) {
  const out = merge(was, mine, theirs), take = (from: any, fields: string[]) => { for (const f of fields) out[f] = from[f] }
  const changed = (side: any, fields: string[]) => fields.some(f => !same(side[f], was?.[f]))
  if (changed(mine, MONEY) && changed(theirs, MONEY)) take(mine, MONEY)
  const cancelled = [mine, theirs].find(x => x.status === 'cancelled' && was?.status !== 'cancelled')
  // The client may have been told it's off and the time given away, so cancelling beats anything else.
  if (cancelled) take(cancelled, TIME)
  else if (mine.start !== theirs.start && mine.moves === theirs.moves) { take(mine, TIME); out.moves++; out.status = 'unconfirmed'; out.tell = true }
  else if (mine.moves !== theirs.moves) take(mine.moves > theirs.moves ? mine : theirs, TIME)
  else if (changed(mine, ['status']) && changed(theirs, ['status'])) out.status = PROGRESS.indexOf(mine.status) >= PROGRESS.indexOf(theirs.status) ? mine.status : theirs.status
  return out
}

/** Adds the clients, pets and visits of another book that this one lacks. Nothing here is changed or removed. */
export function addFrom(s: State, old: State): { clients: number; pets: number } {
  const added = { clients: 0, pets: 0 }
  for (const c of old.clients) {
    let mine = s.clients.find(x => x.phone === c.phone)
    if (!mine) { mine = { ...structuredClone(c), id: newId() }; s.clients.push(mine); added.clients++ }
    for (const p of old.pets.filter(p => p.clientId === c.id)) {
      if (s.pets.some(x => x.clientId === mine.id && x.name.toLowerCase() === p.name.toLowerCase())) continue
      const { usual, ...pet } = structuredClone(p), id = newId(), known = (ids: number[]) => ids.every(i => s.services.some(x => x.id === i))
      s.pets.push({ ...pet, id, clientId: mine.id, ...(usual && known(usual.serviceIds) && { usual }) }); added.pets++
      for (const a of old.appts.filter(a => a.petId === p.id)) s.appts.push({ ...structuredClone(a), id: newId(), petId: id })
    }
  }
  return added
}

/** Brings the server's news into `s` and `base`. With `takeTheirs`, this device's own version doesn't count. */
export function mergeIn(s: State, base: Base, incoming: Incoming[], takeTheirs = false) {
  const now = toRecords(s)
  for (const { k, rev, value } of incoming) {
    if (base[k]?.rev === rev) continue
    const was = base[k]?.value, mine = now.get(k)
    if (value === null) { now.delete(k); delete base[k]; continue }
    // Deleted here since the last sync: leave it deleted, and let that be sent.
    if (mine || !base[k]) now.set(k, !mine || takeTheirs || same(mine, was) ? structuredClone(value) : k.startsWith('appt:') ? mergeAppt(was, mine, value) : merge(was, mine, value))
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
