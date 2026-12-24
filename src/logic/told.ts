import { getPet, type Appt, type State, type TextLog } from './state'
import { stamp } from './time'

/** What someone was told of a visit: its start time, or null for "it's off". */
export type Told = string | null
/** Some earlier time that an old record didn't note. */
export const OTHER = 'other'
/** One piece of news about a visit that no later record replaced. */
export interface Heard { uids: string[]; v: Told; at: string; moves?: number; sent: boolean; /** From a version that didn't note what replaced what. */ old: boolean; /** The messages app was opened, but nobody said whether it went. */ maybe: boolean }

export const sentAt = (t: Pick<TextLog, 'at' | 'ms'>) => t.ms ?? Date.parse(t.at + ':00')
export const uidOf = (t: TextLog) => t.uid ?? `${t.key}@${t.at}`

function toldBy(t: TextLog, appts: Map<number, Appt>): Record<string, Told> {
  if (t.told) return t.told
  const a = t.apptId && t.kind !== 'ready' && t.kind !== 'rebook' && appts.get(t.apptId)
  if (!a) return {}
  return { [a.id]: t.kind === 'cancelled' ? null : Number(t.key.split(':')[2]) === a.moves ? a.start : OTHER }
}

/**
 * What each client was last told. Every record names the ones it replaces, so clocks don't matter, and news from two
 * devices that didn't know of each other both stay standing. Records from earlier versions follow their dates instead.
 */
export function heardAbout(s: State, appts: Map<number, Appt>, only?: Set<number>): Map<number, Heard[]> {
  const out = new Map<number, Heard[]>(), replaced = new Map<number, Set<string>>(), older = new Map<number, { ms: number; h: Heard }[]>()
  // A finished visit has nothing left to tell, unless its client was told some other time. That rules out most of the history.
  const odd = new Set<number>()
  if (!only) for (const t of s.texts) if (t.told && t.kind !== 'ready') for (const id in t.told) { const a = appts.get(Number(id)); if (a?.status === 'done' && t.told[id] !== a.start) odd.add(a.id) }
  const wanted = (id: number) => (only ? only.has(id) : odd.has(id) || appts.get(id)?.status !== 'done')
  const push = <V,>(m: Map<number, V[]>, id: number, v: V) => { const l = m.get(id); if (l) l.push(v); else m.set(id, [v]) }
  for (const t of s.texts) {
    if (t.kind === 'ready' || t.kind === 'rebook' || (!t.told && !(t.apptId && wanted(t.apptId)))) continue
    const told = toldBy(t, appts), uids = [uidOf(t), ...(t.also ?? [])]
    for (const key in told) {
      const id = Number(key)
      if (!wanted(id)) continue
      const h: Heard = { uids, v: told[key], at: t.at, moves: t.moves?.[key] ?? (t.told ? undefined : Number(t.key.split(':')[2]) || 0), sent: t.outcome === 'sent', maybe: t.outcome === 'opened', old: !t.uid }
      if (t.uid) push(out, id, h); else push(older, id, { ms: sentAt(t), h })
      // One that may never have gone replaces nothing yet.
      if (!h.maybe) for (const u of t.over?.[key] ?? []) { let r = replaced.get(id); if (!r) replaced.set(id, r = new Set()); r.add(u) }
    }
  }
  for (const [id, list] of older) {
    list.sort((a, b) => a.ms - b.ms)
    const last = list.findLastIndex(x => !x.h.maybe)
    for (const { h } of list.slice(Math.max(last, 0))) push(out, id, h)
  }
  for (const [id, gone] of replaced) out.set(id, (out.get(id) ?? []).filter(h => !h.uids.every(u => gone.has(u))))
  return out
}

/** The parts of a new record that place it among the news about these visits. `was` is the record it takes the place of. */
export function place(s: State, ids: number[], outcome: TextLog['outcome'], was?: TextLog): Pick<TextLog, 'uid' | 'also' | 'over'> {
  // "Yes, it was sent" speaks of when it was tapped, so news from since then still stands.
  if (outcome === 'sent' && was?.outcome === 'opened' && was.uid) return { uid: was.uid, ...(was.also && { also: was.also }), over: was.over ?? {} }
  const over: Record<string, string[]> = {}, heard = heardAbout(s, new Map(s.appts.map(a => [a.id, a])), new Set(ids))
  for (const id of ids) {
    const list = [...new Set([...(was?.over?.[id] ?? []), ...(heard.get(id) ?? []).flatMap(h => h.uids)])]
    if (list.length) over[id] = list
  }
  return { uid: Math.random().toString(36).slice(2, 12), over }
}

/** "Let them know" was left off, so whoever made the change has told the client in person. */
export function noteInPerson(s: State, a: Appt, told: Told, now: Date, name = told ?? 'off') {
  const key = `quiet:${a.id}:${a.moves}:${name}`, was = s.texts.find(t => t.key === key)
  s.texts = s.texts.filter(t => t !== was)
  s.texts.push({ key, kind: told ? 'booked' : 'cancelled', clientId: getPet(s, a.petId).clientId, petId: a.petId, apptId: a.id, body: '', at: stamp(now), ms: +now, outcome: 'skipped', told: { [a.id]: told }, moves: { [a.id]: a.moves }, ...place(s, [a.id], 'skipped', was) })
}
/** Earlier versions didn't record a change made without a text. Called before such a visit changes again. */
export function noteOlder(s: State, a: Appt, now: Date) {
  if (!a.tell && a.status !== 'cancelled' && !s.texts.some(t => t.key === `quiet:${a.id}:${a.moves}:${a.start}`)) noteInPerson(s, a, a.start, now)
}
/** The pet is here, so whatever its owner was told before, they know the time now. */
export function noteArrival(s: State, a: Appt, now: Date) {
  if (heardAbout(s, new Map([[a.id, a]]), new Set([a.id])).get(a.id)?.some(h => h.v !== a.start)) noteInPerson(s, a, a.start, now, 'here')
}
/** Check-in was a mistake, so it proves nothing after all. */
export const forgetArrival = (s: State, a: Appt) => { s.texts = s.texts.filter(t => t.key !== `quiet:${a.id}:${a.moves}:here`) }

const WEIGHT = { opened: 0, skipped: 1, sent: 2 }
/** Two devices recorded the same text without knowing of each other. One record then stands for both, and for everything either replaced. */
export function joinTexts(a: TextLog, b: TextLog): TextLog {
  const order = (t: TextLog) => [WEIGHT[t.outcome], sentAt(t), uidOf(t)] as const, [x, y] = [order(a), order(b)]
  const main = x[0] !== y[0] ? (x[0] > y[0] ? a : b) : x[1] !== y[1] ? (x[1] > y[1] ? a : b) : x[2] > y[2] ? a : b
  const uid = uidOf(main), also = [...new Set([a, b].flatMap(t => [uidOf(t), ...(t.also ?? [])]))].filter(u => u !== uid).sort(), over: Record<string, string[]> = {}
  // One that was only tapped may never have gone, so it replaces nothing on the other's behalf.
  for (const t of [a, b]) if (t.outcome !== 'opened' || main.outcome === 'opened') for (const id in t.over) over[id] = [...new Set([...(over[id] ?? []), ...t.over[id]])].sort()
  return { ...structuredClone(main), uid, ...(also.length && { also }), ...(Object.keys(over).length && { over }) }
}
