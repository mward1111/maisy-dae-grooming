import type { Snapshot } from './logic/backup'
import type { Base } from './logic/merge'
import { emptyState, upgrade, VERSION, type State } from './logic/state'

const done = <T>(r: IDBRequest<T>) =>
  new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) })
const finished = (tx: IDBTransaction) =>
  new Promise<void>((ok, no) => { tx.oncomplete = () => ok(); tx.onabort = tx.onerror = () => no(tx.error) })
const SAFE = { durability: 'strict' } as const
const KEEP_COPIES = 5

export interface SyncState { rev: number; k: string; records: Base; photos: string[] }
export type Store = Awaited<ReturnType<typeof openStore>>

/**
 * All data lives in this browser. 'data' holds 'state', copies of it, and what syncing needs; 'photos' holds pictures.
 * Keep the database's name and version: changing either would hide people's data.
 */
export async function openStore() {
  const req = indexedDB.open('maisy-dae-grooming', 1)
  req.onupgradeneeded = () => { req.result.createObjectStore('data'); req.result.createObjectStore('photos') }
  const db = await done(req)
  const listeners = new Set<() => void>()
  const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('maisy-dae-grooming')
  ;(channel as any)?.unref?.()

  const get = async <T = any>(key: string): Promise<T | undefined> => done(db.transaction('data').objectStore('data').get(key))
  const set = async (key: string, value: unknown) => {
    const tx = db.transaction('data', 'readwrite', SAFE), end = finished(tx)
    value === undefined ? tx.objectStore('data').delete(key) : tx.objectStore('data').put(value, key)
    await end
  }
  const read = async () => { const raw = await get('state'); return raw ? upgrade(raw) : emptyState() }

  let state = await read()
  const saved = await get('state')
  if (saved && saved.version < VERSION) {
    // Keep the old data untouched beside the converted data.
    const tx = db.transaction('data', 'readwrite', SAFE), end = finished(tx), data = tx.objectStore('data')
    const raw = await done(data.get('state'))
    if (raw.version < VERSION) { data.put(raw, `before-v${VERSION}`); state = upgrade(raw); data.put(state, 'state') }
    await end
  }
  const show = (next: State) => { state = next; listeners.forEach(f => f()) }
  if (channel) channel.onmessage = async () => show(await read())

  return {
    get state() { return state },
    subscribe(f: () => void) { listeners.add(f); return () => { listeners.delete(f) } },
    get, set,

    /** Reads, changes and saves in one transaction. If `change` throws, nothing is saved. */
    async update<T>(change: (s: State) => T, photo?: { id: string; data: string; drop?: string }): Promise<T> {
      const tx = db.transaction(['data', 'photos'], 'readwrite', SAFE)
      const end = finished(tx)
      end.catch(() => {})
      const data = tx.objectStore('data')
      let draft: State, result: T
      try {
        const raw = await done(data.get('state'))
        draft = raw ? upgrade(raw) : emptyState()
        result = change(draft)
      } catch (e) { tx.abort(); throw e }
      data.put(draft, 'state')
      if (photo) {
        tx.objectStore('photos').put(photo.data, photo.id)
        if (photo.drop) tx.objectStore('photos').delete(photo.drop)
      }
      await end
      show(draft)
      channel?.postMessage(1)
      return result
    },

    /** Like `update`, for changes from other devices: the data and the record of what was synced are saved together. */
    async merge(change: (s: State, sync: SyncState) => void) {
      const tx = db.transaction('data', 'readwrite', SAFE), end = finished(tx), data = tx.objectStore('data')
      end.catch(() => {})
      const [raw, rawSync] = await Promise.all([done(data.get('state')), done(data.get('sync'))])
      const draft = raw ? upgrade(raw) : emptyState(), sync: SyncState = rawSync ?? { rev: 0, k: '', records: {}, photos: [] }
      try { change(draft, sync) } catch (e) { tx.abort(); throw e }
      data.put(draft, 'state'); data.put(sync, 'sync')
      await end
      show(draft)
      channel?.postMessage(1)
    },

    async replace(snap: Snapshot) {
      const tx = db.transaction(['data', 'photos'], 'readwrite', SAFE), end = finished(tx)
      const photos = tx.objectStore('photos')
      photos.clear()
      for (const [id, data] of Object.entries(snap.photos)) photos.put(data, id)
      tx.objectStore('data').put(snap.state, 'state')
      await end
      show(await read())
      channel?.postMessage(1)
    },

    /** One copy a day on this device, in case of a mistake or a bad update. */
    async keepCopy(date: string) {
      if (await get('copy:' + date)) return
      await set('copy:' + date, state)
      for (const old of (await this.copies()).slice(KEEP_COPIES)) await set('copy:' + old, undefined)
    },
    async copies(): Promise<string[]> {
      const keys = (await done(db.transaction('data').objectStore('data').getAllKeys())).map(String)
      return keys.filter(k => k.startsWith('copy:')).map(k => k.slice(5)).sort().reverse()
    },
    async restoreCopy(date: string) {
      const copy = await get('copy:' + date), lastBackup = state.settings.lastBackup
      await this.update(s => { Object.assign(s, upgrade(copy)); s.settings.lastBackup = lastBackup })
    },

    photo: (id: string): Promise<string | undefined> => done(db.transaction('photos').objectStore('photos').get(id)),
    async savePhoto(id: string, data: string) {
      const tx = db.transaction('photos', 'readwrite'), end = finished(tx)
      tx.objectStore('photos').put(data, id)
      await end
    },
    async photos(): Promise<Record<string, string>> {
      const os = db.transaction('photos').objectStore('photos')
      const [keys, values] = await Promise.all([done(os.getAllKeys()), done(os.getAll())])
      return Object.fromEntries(keys.map((k, i) => [String(k), values[i]]))
    },
  }
}
