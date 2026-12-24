import type { Snapshot } from './logic/backup'
import { clearSample } from './logic/sample'
import { dateOf, stamp } from './logic/time'
import type { Base } from './logic/merge'
import { emptyState, upgrade, VERSION, type State } from './logic/state'

const done = <T>(r: IDBRequest<T>) =>
  new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) })
const finished = (tx: IDBTransaction) =>
  new Promise<void>((ok, no) => { tx.oncomplete = () => ok(); tx.onabort = tx.onerror = () => no(tx.error) })
const SAFE = { durability: 'strict' } as const
const KEEP_COPIES = 5

export interface SyncState { rev: number; k: string; records: Base; photos: string[] }
/** A book this device had before joining a shop. */
export interface Aside { date: string; state: State; photos: Record<string, string>; added?: boolean }
/** Texts that went out can't be unsent, so they stay recorded. What they said is then compared with the book as usual. */
function keepSent(s: State, sent: State['texts']): State {
  const pets = new Set(s.pets.map(p => p.id)), all = new Map(s.texts.map(t => [t.key, t]))
  for (const t of sent) if (pets.has(t.petId)) all.set(t.key, t)
  s.texts = [...all.values()]
  return s
}
export const NO_SYNC = (): SyncState => ({ rev: 0, k: '', records: {}, photos: [] })
export type Store = Awaited<ReturnType<typeof openStore>>

/**
 * All data lives in this browser. 'data' holds 'state', copies of it, and what syncing needs; 'photos' holds pictures.
 * Keep the database's name and version: changing either would hide people's data.
 */
export async function openStore() {
  const connect = async () => {
    const req = indexedDB.open('maisy-dae-grooming', 1)
    req.onupgradeneeded = () => { req.result.createObjectStore('data'); req.result.createObjectStore('photos') }
    return done(req)
  }
  let db = await connect()
  /** iPhones can cut the storage connection while the app is in the background. Reconnect and try once more. */
  const run = async <T>(work: () => Promise<T>): Promise<T> => {
    try { return await work() } catch (e) {
      const cut = e instanceof DOMException && (e.name === 'InvalidStateError' || e.name === 'UnknownError')
      if (!cut) throw e
      try { db.close() } catch { /* already closed */ }
      db = await connect()
      return work()
    }
  }
  const listeners = new Set<() => void>()
  const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('maisy-dae-grooming')
  ;(channel as any)?.unref?.()

  const get = <T = any>(key: string): Promise<T | undefined> => run(() => done(db.transaction('data').objectStore('data').get(key)))
  let copyPhotos: Set<string> | null = null
  const set = (key: string, value: unknown) => run(async () => {
    if (key === 'undo' || key.startsWith('copy:')) copyPhotos = null
    const tx = db.transaction('data', 'readwrite', SAFE), end = finished(tx)
    value === undefined ? tx.objectStore('data').delete(key) : tx.objectStore('data').put(value, key)
    await end
  })
  const read = async () => { const raw = await get('state'); return raw ? upgrade(raw) : emptyState() }

  const saved = await get('state')
  let state = saved ? upgrade(saved) : emptyState()
  if (saved && saved.version < VERSION) {
    // Keep the old data untouched beside the converted data.
    const tx = db.transaction('data', 'readwrite', SAFE), end = finished(tx), data = tx.objectStore('data')
    const raw = await done(data.get('state'))
    if (raw.version < VERSION) { data.put(raw, `before-v${VERSION}`); state = upgrade(raw); data.put(state, 'state') }
    await end
  }
  const show = (next: State) => { state = next; listeners.forEach(f => f()) }
  if (channel) channel.onmessage = async () => show(await read())

  // The record of what was synced is as big as the book, so it's kept in memory. The mark shows if another tab changed it.
  let known: { mark: string; sync: SyncState } | null = null

  const store = {
    get state() { return state },
    subscribe(f: () => void) { listeners.add(f); return () => { listeners.delete(f) } },
    get, set,
    /** For tests: what a phone does to an app in the background. */
    dropConnection: () => db.close(),

    async getSync(): Promise<SyncState | undefined> {
      const mark = await get<string>('sync-mark')
      if (mark && known?.mark === mark) return known.sync
      const sync = await get<SyncState>('sync')
      known = sync && mark ? { mark, sync } : null
      return sync
    },
    async clearSync() { known = null; await set('sync', undefined); await set('sync-mark', undefined) },

    /** Reads, changes and saves in one transaction. If `change` throws, nothing is saved. */
    async update<T>(change: (s: State) => T, photo?: { id: string; data: string }): Promise<T> {
      const { draft, result } = await run(async () => {
        const tx = db.transaction(['data', 'photos'], 'readwrite', SAFE)
        const end = finished(tx)
        end.catch(() => {})
        const data = tx.objectStore('data')
        let draft: State, result: T
        try {
          const raw = await done(data.get('state'))
          draft = raw ? upgrade(raw) : emptyState()
          result = change(draft)
        } catch (e) { try { tx.abort() } catch { /* the connection was cut */ } throw e }
        data.put(draft, 'state')
        if (photo) tx.objectStore('photos').put(photo.data, photo.id)
        await end
        return { draft, result }
      })
      // Outside the part that may be tried twice: by now the change is saved.
      show(draft)
      channel?.postMessage(1)
      return result
    },

    /** Like `update`, for changes from other devices: the data and the record of what was synced are saved together. */
    async merge(change: (s: State, sync: SyncState) => void) {
      const draft = await run(async () => {
      const tx = db.transaction('data', 'readwrite', SAFE), end = finished(tx), data = tx.objectStore('data')
      end.catch(() => {})
      const [raw, was] = await Promise.all([done(data.get('state')), done(data.get('sync-mark'))])
      const draft = raw ? upgrade(raw) : emptyState(), sync: SyncState = was && known?.mark === was ? known!.sync : (await done(data.get('sync'))) ?? NO_SYNC()
      // Being changed: worth nothing unless this is saved.
      known = null
      try { change(draft, sync) } catch (e) { tx.abort(); throw e }
      const mark = crypto.randomUUID()
      data.put(draft, 'state'); data.put(sync, 'sync'); data.put(mark, 'sync-mark')
      await end
      known = { mark, sync }
      return draft
      })
      show(draft)
      channel?.postMessage(1)
    },

    /** Puts in a whole other book. Photos nothing uses any more are cleared later, by `keepCopy`. */
    async replace(snap: Snapshot) {
      // A device that left its shop is no longer holding that shop's book, so it can't pick up where it left off.
      if (!(await get('conn'))) { await set('left', undefined); await this.clearSync() }
      await run(async () => {
      const tx = db.transaction(['data', 'photos'], 'readwrite', SAFE), end = finished(tx)
      const photos = tx.objectStore('photos')
      for (const [id, data] of Object.entries(snap.photos)) photos.put(data, id)
      tx.objectStore('data').put(snap.state, 'state')
      await end
      })
      show(await read())
      channel?.postMessage(1)
    },

    /** One copy a day on this device, in case of a mistake or a bad update. */
    async keepCopy(date: string) {
      // An empty book, or one still arriving, is never worth going back to.
      if (!state.clients.length || await get('joining') || await get('copy:' + date)) return
      await set('copy:' + date, state)
      for (const old of (await this.copies()).slice(KEEP_COPIES)) await set('copy:' + old, undefined)
      copyPhotos = null // another tab may have made a copy
      const keep = await this.photosInUse()
      for (const id of Object.keys(await this.photos())) if (!keep.has(id) && !(Date.now() - Number(/\d{13}$/.exec(id)?.[0] ?? 0) < 86_400_000)) await run(async () => { const tx = db.transaction('photos', 'readwrite'), end = finished(tx); tx.objectStore('photos').delete(id); await end })
    },
    /** Photos the book or any copy of it still points to. */
    async photosInUse(): Promise<Set<string>> {
      const of = (b?: State) => b?.pets.flatMap(p => p.photo ?? []) ?? []
      if (!copyPhotos) {
        const books = [await get<State>('undo'), ...await Promise.all((await this.copies()).map(d => get<State>('copy:' + d)))]
        copyPhotos = new Set(books.flatMap(of))
      }
      return new Set([...of(state), ...copyPhotos])
    },
    async copies(): Promise<string[]> {
      const keys = (await run(() => done(db.transaction('data').objectStore('data').getAllKeys()))).map(String)
      return keys.filter(k => k.startsWith('copy:')).map(k => k.slice(5)).sort().reverse()
    },
    async restoreCopy(date: string) {
      const copy = await get('copy:' + date)
      await this.goTo(upgrade(copy))
    },
    /** The first version kept a joined device's own old book among the shop's copies, where "go back" could spread it. */
    async checkCopies() {
      const checked = await get('copies-checked')
      if (checked === 2) return
      const ids = new Set(state.clients.map(c => c.id)), joined = !!(await get('conn'))
      for (const d of await this.copies()) {
        const copy = await get<State>('copy:' + d)
        if (copy?.clients.length) {
          if (checked || !joined || !ids.size || copy.clients.some(c => ids.has(c.id))) continue
          await this.addAside({ date: d, state: copy, photos: {} })
        }
        await set('copy:' + d, undefined)
      }
      await set('copies-checked', 2)
    },
    async asides(): Promise<Aside[]> {
      const older = await get<Aside>('before-join'), list = (await get<Aside[]>('set-aside')) ?? []
      return older ? [older, ...list] : list
    },
    async saveAsides(list: Aside[]) { await set('set-aside', list); await set('before-join', undefined) },
    async addAside(a: Aside) { await this.saveAsides([...await this.asides(), a]) },
    /** From a backup file. What was here can be brought back with `undoRestore`. */
    async restore(snap: Snapshot) {
      if (state.clients.length) await set('undo', state)
      await this.replace({ ...snap, state: keepSent(structuredClone(snap.state), state.texts) })
    },
    async undoRestore() { const old = await get('undo'); if (old) await this.goTo(upgrade(old)) },
    /** Changes the whole book, keeping the present one so it can be undone. */
    async goTo(book: State) {
      await set('undo', state)
      // On a device that left its shop, this is now a different book, so it can't rejoin as if nothing happened.
      if (!(await get('conn')) || await get('signed-out')) { await set('left', undefined); await this.clearSync() }
      await this.update(s => {
        const { lastBackup, calendar, zone } = s.settings, sent = s.texts
        Object.assign(s, structuredClone(book)); Object.assign(s.settings, { lastBackup, calendar, zone })
        keepSent(s, sent)
      })
    },
    /** Joining a shop: this device's own book is set aside where it can't be mistaken for the shop's. */
    async setAside(now: Date) {
      const book = clearSample(state)
      if (book.clients.length) await this.addAside({ date: dateOf(stamp(now)), state: book, photos: await this.photos() })
      for (const d of await this.copies()) await set('copy:' + d, undefined)
      await set('undo', undefined)
    },

    photo: (id: string): Promise<string | undefined> => run(() => done(db.transaction('photos').objectStore('photos').get(id))),
    savePhoto: (id: string, data: string) => run(async () => {
      const tx = db.transaction('photos', 'readwrite'), end = finished(tx)
      tx.objectStore('photos').put(data, id)
      await end
    }),
    photos: (): Promise<Record<string, string>> => run(async () => {
      const os = db.transaction('photos').objectStore('photos')
      const [keys, values] = await Promise.all([done(os.getAllKeys()), done(os.getAll())])
      return Object.fromEntries(keys.map((k, i) => [String(k), values[i]]))
    }),
  }
  return store
}
