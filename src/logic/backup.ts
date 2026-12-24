import { KINDS, Problem, SIZES, upgrade, VERSION, type State } from './state'
import { stamp, validDate } from './time'

export interface Snapshot { state: State; photos: Record<string, string> }
const APP = 'maisy-dae-grooming'

export const makeBackup = (state: State, photos: Record<string, string>, now: Date) =>
  // The calendar link is a key to live data, so it stays out of files.
  JSON.stringify({ app: APP, savedAt: stamp(now), state: { ...state, settings: { ...state.settings, calendar: null } }, photos })

export function readBackup(text: string): Snapshot {
  let f: any
  try { f = JSON.parse(text) } catch { throw new Problem("That file isn't a complete backup. Nothing was changed.") }
  if (f?.app === APP && f.state?.version > VERSION) throw new Problem('That backup was made by a newer version of the app. Reload to update, then try again.')
  if (f?.app !== APP || !valid(f)) throw new Problem("That file isn't a backup from this app, or it's damaged. Nothing was changed.")
  const state = upgrade(f.state)
  state.settings.calendar = null
  return { state, photos: f.photos ?? {} }
}

function valid(f: any): boolean {
  const s = f.state
  const num = Number.isFinite, str = (x: unknown) => typeof x === 'string'
  if (!num(s?.version) || !str(s.settings?.shopName)) return false
  if (![s.clients, s.pets, s.services, s.appts, s.texts].every(Array.isArray)) return false
  const ids = (list: any[]) => new Set(list.map(x => x?.id))
  const clients = ids(s.clients), pets = ids(s.pets)
  return s.clients.every((c: any) => num(c?.id) && str(c.firstName) && str(c.lastName) && str(c.phone))
    && s.pets.every((p: any) => num(p?.id) && clients.has(p.clientId) && str(p.name) && str(p.alert) && SIZES.includes(p.size)
      && num(p.rebookWeeks) && Array.isArray(p.vaccines) && p.vaccines.every((v: any) => str(v?.name) && validDate(String(v.expires))))
    && s.services.every((x: any) => num(x?.id) && str(x.name) && SIZES.every(z => num(x.sizes?.[z]?.minutes) && num(x.sizes[z].price)))
    && s.appts.every((a: any) => num(a?.id) && pets.has(a.petId) && Array.isArray(a.serviceIds) && num(a.minutes) && num(a.price) && num(a.tax ?? 0)
      && str(a.status) && /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(a.start) && /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(a.timeSetAt))
    && s.texts.every((t: any) => str(t?.key) && KINDS.includes(t.kind) && str(t.body) && str(t.at) && clients.has(t.clientId) && pets.has(t.petId))
    && Object.values(f.photos ?? {}).every(p => str(p) && /^data:image\/(jpeg|png|webp);base64,/.test(p as string))
}
