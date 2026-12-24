import type { Snapshot } from './logic/backup'
import { emptyState, type State } from './logic/state'

const done = <T>(r: IDBRequest<T>) =>
  new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) })
const finished = (tx: IDBTransaction) =>
  new Promise<void>((ok, no) => { tx.oncomplete = () => ok(); tx.onabort = tx.onerror = () => no(tx.error) })

export type Store = Awaited<ReturnType<typeof openStore>>

/** All data lives in this browser: one 'state' record plus one record per photo. */
export async function openStore() {
  const req = indexedDB.open('maisy-dae-grooming', 1)
  req.onupgradeneeded = () => { req.result.createObjectStore('data'); req.result.createObjectStore('photos') }
  const db = await done(req)
  const listeners = new Set<() => void>()
  const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('maisy-dae-grooming')
  ;(channel as any)?.unref?.()
  const read = async () => ((await done(db.transaction('data').objectStore('data').get('state'))) as State | undefined) ?? emptyState()
  let state = await read()
  const show = (next: State) => { state = next; listeners.forEach(f => f()) }
  if (channel) channel.onmessage = async () => show(await read())

  return {
    get state() { return state },
    subscribe(f: () => void) { listeners.add(f); return () => { listeners.delete(f) } },

    /** Reads, changes and saves in one transaction. If `change` throws, nothing is saved. */
    async update<T>(change: (s: State) => T, photo?: { id: string; data: string; drop?: string }): Promise<T> {
      const tx = db.transaction(['data', 'photos'], 'readwrite', { durability: 'strict' })
      const end = finished(tx)
      end.catch(() => {})
      const data = tx.objectStore('data')
      const draft = ((await done(data.get('state'))) as State | undefined) ?? emptyState()
      let result: T
      try { result = change(draft) } catch (e) { tx.abort(); throw e }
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

    async replace(snap: Snapshot) {
      const tx = db.transaction(['data', 'photos'], 'readwrite', { durability: 'strict' })
      const photos = tx.objectStore('photos')
      photos.clear()
      for (const [id, data] of Object.entries(snap.photos)) photos.put(data, id)
      tx.objectStore('data').put(snap.state, 'state')
      await finished(tx)
      show(await read())
      channel?.postMessage(1)
    },

    photo: (id: string): Promise<string | undefined> => done(db.transaction('photos').objectStore('photos').get(id)),
    async photos(): Promise<Record<string, string>> {
      const os = db.transaction('photos').objectStore('photos')
      const [keys, values] = await Promise.all([done(os.getAllKeys()), done(os.getAll())])
      return Object.fromEntries(keys.map((k, i) => [String(k), values[i]]))
    },
  }
}
