import { fromPassword, open, randomB64, seal, sha256 } from './crypto'
import { alertsFor } from './logic/alerts'
import { calendarFeed } from './logic/feed'
import { changes, mergeIn, restoreMissing, type Incoming, type Unanswered } from './logic/merge'
import { emptyState, Problem, VERSION, type State } from './logic/state'
import { clearSample } from './logic/sample'
import { dateOf, deviceZone, stamp } from './logic/time'
import { NO_SYNC, type Store } from './store'

export interface Conn { server: string; token: string; key: string }
export interface Device { id: string; name: string; joined: number; seen: number; push: number; me: boolean }
export type Status = { state: 'off' | 'syncing' | 'ok' | 'offline' | 'signed-out' | 'update'; at?: number }
export type Sync = Awaited<ReturnType<typeof createSync>>

const addUnanswered = (old: Unanswered, batch: { k: string; value: any }[]) => {
  const out = { ...old }
  for (const { k, value } of batch) out[k] = [...(out[k] ?? []), value].slice(-5)
  return out
}
const urlKey = (key: string) => key.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

class Refused extends Error { constructor(public code: number, message: string) { super(message) } }
const SEND = 1000, SEND_BYTES = 800_000
const SAY: Record<string, string> = {
  'wrong code': "That setup code isn't right.", 'wrong password': "That password isn't right.", wait: 'Too many wrong tries. Wait 15 minutes, then try again.',
  'already set up': 'Your shop is already set up. Choose "Join my shop" and use your shop password.', 'too many devices': 'Your shop has 20 devices, the most allowed. Remove one first.',
}

export async function createSync(store: Store, server: string, opts: { rounds?: number; now?: () => Date } = {}) {
  let conn = await store.get<Conn>('conn'), status: Status = { state: conn ? 'syncing' : 'off' }, running: Promise<void> | null = null, again = false
  const now = opts.now ?? (() => new Date()), listeners = new Set<() => void>()
  const report = (s: Status) => { status = s; listeners.forEach(f => f()) }

  async function call(path: string, method = 'GET', body?: unknown, use = conn): Promise<any> {
    let r: Response, answer: any
    try {
      r = await fetch((use?.server ?? server) + path, {
        method, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body), signal: AbortSignal.timeout(20_000),
        headers: { ...(use && { authorization: `Bearer ${use.token}` }), ...(body !== undefined && { 'content-type': typeof body === 'string' ? 'text/plain' : 'application/json' }) },
      })
      // Read here, so an answer that starts and then stalls also counts as being offline.
      if (r.ok) answer = r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text()
    } catch { throw new Refused(0, 'offline') }
    if (!r.ok) throw new Refused(r.status, (await r.json().catch(() => ({}))).error ?? 'server')
    return answer
  }
  /** For things a person asked for: failures become a message they can act on. */
  const ask = async <T>(work: () => Promise<T>): Promise<T> => {
    try { return await work() } catch (e) {
      if (!(e instanceof Refused)) throw e
      throw new Problem(e.code === 0 ? "Can't reach the shop's server. Check your internet, then try again." : SAY[e.message] ?? (e.code === 401 ? 'This device was signed out. Join your shop again.' : "The shop's server had a problem. Try again in a minute."))
    }
  }

  /** The book as it was when everything was last sent. While it's the same object, there is nothing to look for. */
  let sent: State | null = null
  const unsent = async () => { const s = store.state; if (s === sent) return []; const list = changes(s, (await store.getSync() ?? NO_SYNC()).records); if (!list.length) sent = s; return list }

  let sendBytes = SEND_BYTES, pageBytes = 900_000
  /** Pages already downloaded when a connection dropped, so the next try carries on from there. */
  let partial: { c: Conn; from: number; items: Incoming[]; next: number } | null = null
  async function round(joining = false) {
    const c = conn!
    for (let stuck = 0; stuck < 20; stuck++) {
      const known = (await store.getSync()) ?? NO_SYNC(), from = known.rev
      const all = joining ? [] : await unsent(), batch: { k: string; base: number; data: string | null; value: any }[] = []
      for (let i = 0, size = 0; i < all.length && i < SEND && size < sendBytes; i++) {
        const { k, base, value } = all[i], data = value === null ? null : await seal(c.key, k, JSON.stringify(value))
        size += data?.length ?? 0
        batch.push({ k, base, data, value: value && structuredClone(value) })
      }
      const send = batch.map(({ k, base, data }) => ({ k, base, data }))
      // Until the answer comes, nobody knows if these arrived. Remembering them means undoing one still counts as a change.
      const unanswered = (await store.get<Unanswered>('unanswered')) ?? {}
      if (batch.length) await store.set('unanswered', addUnanswered(unanswered, batch))
      const got = partial?.c === c && partial.from === from ? partial : { c, from, items: [] as Incoming[], next: from }
      const page = async (list: typeof send) => {
        try { return await call('/sync', 'POST', { version: VERSION, since: got.next, changes: list, max: pageBytes }, c) } catch (e) {
          // Too much for a slow connection: send and ask for less next time.
          if (e instanceof Refused && e.code === 0) { sendBytes = Math.max(50_000, sendBytes / 2); pageBytes = Math.max(50_000, pageBytes / 2) }
          throw e
        }
      }
      let r = await page(send)
      const accepted: Record<string, number> = r.accepted
      for (;;) {
        got.items.push(...await Promise.all(r.records.map(async (x: any) => ({ k: x.k, rev: x.rev, value: x.data === null ? null : JSON.parse(await open(c.key, x.k, x.data)) }))))
        got.next = r.next; partial = got
        if (!r.more) break
        r = await page([])
      }
      const incoming = got.items
      // Signed out or joined elsewhere while waiting: this news belongs to the old connection.
      if (conn !== c) return
      const accept = batch.filter(b => b.k in accepted)
      if (accept.length || incoming.length || r.next !== from) await store.merge((s, sync) => {
        for (const { k, value } of accept) if (value === null) delete sync.records[k]; else sync.records[k] = { rev: accepted[k], value }
        mergeIn(s, sync.records, incoming.filter(x => accepted[x.k] !== x.rev), joining, unanswered)
        sync.rev = r.next
      })
      partial = null
      if (batch.length || Object.keys(unanswered).length) await store.set('unanswered', undefined)
      joining = false
      if (accept.length) stuck = 0
      if (!(await unsent()).length) return
    }
    throw new Error('Sync did not settle')
  }

  let photosDone: State | null = null, onServer: Set<string> | null = null, usedBefore = new Set<string>()
  async function photos() {
    const c = conn!, s = store.state
    if (s === photosDone) return
    const used = new Set(s.pets.flatMap(p => p.photo ?? []))
    // Asks what the server has at each start, and when an older photo comes back into use, since another device may have cleared it.
    if (!onServer || [...used].some(id => !usedBefore.has(id) && onServer!.has(id))) onServer = new Set<string>((await call('/photos', 'GET', undefined, c)).ids)
    usedBefore = used
    for (const id of used) {
      if (onServer.has(id)) continue
      const data = await store.photo(id)
      if (!data) continue
      await call(`/photo/${encodeURIComponent(id)}`, 'PUT', await seal(c.key, id, data), c)
      onServer.add(id)
    }
    const gone = [...onServer].filter(id => !used.has(id)), keep = gone.length ? await store.photosInUse() : used
    for (const id of gone) if (!keep.has(id)) {
      await call(`/photo/${encodeURIComponent(id)}`, 'DELETE', undefined, c)
      onServer.delete(id)
    }
    if (s === store.state) photosDone = s
  }

  let sentAlerts = '', alertsDone: { s: State; day: string } | null = null
  async function alerts() {
    const c = conn!, s = store.state, day = dateOf(stamp(now()))
    if (alertsDone?.s === s && alertsDone.day === day) return
    const list = alertsFor(s, now()), text = JSON.stringify(list)
    if (text !== sentAlerts) await call('/alerts', 'PUT', { alerts: await Promise.all(list.map(async a => ({ at: a.at, data: await seal(c.key, 'alert', JSON.stringify(a)) }))) }, c)
    sentAlerts = text; alertsDone = { s, day }
  }

  /** Set when the shop's calendar link has been replaced by one no device knows. */
  let broken = false
  let sentFeed = '', feedDone: { s: State; day: string } | null = null
  const feedId = (key: string) => sha256(urlKey(key))
  async function sendFeed(c: Conn, key: string, people: boolean, s: State) {
    const text = key + people + calendarFeed(s, now(), people)
    if (text !== sentFeed) await call('/calendar', 'PUT', { id: await feedId(key), data: await seal(key, 'calendar', calendarFeed(s, now(), people, now())) }, c)
    sentFeed = text
  }
  async function calendar() {
    const c = conn!, s = store.state, day = dateOf(stamp(now())), feed = s.settings.calendar
    // A new link was asked for, but the answer never came.
    const next = await store.get<{ key: string; people: boolean }>('calendar-next')
    if (feedDone?.s === s && feedDone.day === day && !next) return
    if (next) sentFeed = ''
    if (next && !feed) await call(`/calendar/${await feedId(next.key)}`, 'DELETE', undefined, c)
    // Every device shuts off a link it knew that is no longer in use, until the server confirms.
    const id = feed && await feedId(feed.key), was = await store.get<string>('calendar-id')
    if (was && was !== id && was !== (next && await feedId(next.key))) await call(`/calendar/${was}`, 'DELETE', undefined, c)
    if (was !== (id ?? undefined)) await store.set('calendar-id', id ?? undefined)
    if (feed) try { await sendFeed(c, feed.key, feed.people, s); broken = false } catch (e) {
      if (!(e instanceof Refused) || e.code !== 410) throw e
      if (e.message === 'replaced' && next) {
        // The server did get it, so finish the job.
        await store.set('calendar-id', await feedId(next.key))
        await store.update(d => { d.settings.calendar = { key: next.key, people: next.people } }); again = true
      } else if (e.message === 'replaced') broken = true
      // Turned off by another device, or by this one just before its connection dropped.
      else { await store.update(d => { if (d.settings.calendar?.key === feed.key) d.settings.calendar = null }); again = true }
    }
    if (next) await store.set('calendar-next', undefined)
    feedDone = { s, day }
  }

  async function runOnce(joining: boolean) {
    if (!conn) return
    report({ ...status, state: 'syncing' })
    try {
      const lock = typeof navigator === 'undefined' || !navigator.locks ? null : navigator.locks
      const work = async () => {
        // Remembered on the device, so an interrupted join can't send this device's defaults.
        const first = joining || !!(await store.get('joining'))
        await round(first)
        if (first) await store.set('joining', undefined)
        await alerts(); await calendar()
        // Pictures are the biggest thing sent, so they go last, and one that won't go through holds up nothing else.
        try { await photos() } catch (e) { if (!(e instanceof Refused) || e.code === 401 || e.code === 426) throw e }
      }
      await (lock && !opts.now ? lock.request('sync', work) : work())
      report(conn ? { state: 'ok', at: Date.now() } : { state: 'off' })
    } catch (e) {
      const code = e instanceof Refused ? e.code : -1
      if (code === -1) console.error(e)
      if (code === 401) await store.set('signed-out', true)
      report({ at: status.at, state: code === 401 ? 'signed-out' : code === 426 ? 'update' : 'offline' })
      if (joining) throw e
    }
  }
  /** Runs now, or once more after the current run, so the latest change always goes. */
  function run(joining = false): Promise<void> {
    if (running) { again = true; return running }
    running = (async () => { do { again = false; await runOnce(joining); joining = false } while (again) })().finally(() => { running = null })
    return running
  }
  /** At most four photo downloads at a time. */
  const fetching: Promise<unknown>[] = []
  /** Starts using a connection. What was synced before is kept only when returning to the same shop. */
  const connect = async (c: Conn, returning = false) => {
    if (!returning) { await store.clearSync(); await store.set('calendar-id', undefined); await store.set('unanswered', undefined) }
    await store.set('left', undefined); await store.set('signed-out', undefined); await store.set('conn', c)
    conn = c; onServer = null; partial = null; broken = false; sentAlerts = ''; sentFeed = ''; sent = photosDone = alertsDone = feedDone = null
  }
  const checkPassword = (p: string) => { if (p.length < 10) throw new Problem('Use at least 10 characters. A few random words work well.') }
  const lockKey = async (key: string, password: string) => {
    const salt = randomB64(16), { auth, unlock } = await fromPassword(password, salt, opts.rounds)
    return { salt, auth, wrapped: await seal(unlock, 'shop key', key) }
  }

  return {
    get status() { return status },
    get connected() { return !!conn },
    subscribe(f: () => void) { listeners.add(f); return () => { listeners.delete(f) } },
    run: () => run(),
    /** Whether joining would merge this device's book into its old shop instead of replacing it. */
    returning: async () => !!(conn ?? await store.get('left')) && !!(await store.getSync()),

    /** The first device: its book becomes the shop's. */
    setup: (code: string, password: string, name: string) => ask(async () => {
      checkPassword(password)
      const key = randomB64(32), { token } = await call('/setup', 'POST', { code, name, ...(await lockKey(key, password)) }, undefined)
      await connect({ server, token, key })
      await run()
    }),
    /** Every other device: it takes on the shop's book, after keeping a copy of its own. */
    join: (password: string, name: string) => ask(async () => {
      const { exists, salt } = await call('/shop', 'GET', undefined, undefined)
      if (!exists) throw new Problem('Your shop isn\'t set up yet. Choose "Set up my shop" on your main device first.')
      const { auth, unlock } = await fromPassword(password, salt, opts.rounds)
      const { token, wrapped } = await call('/join', 'POST', { auth, name }, undefined)
      const key = await open(unlock, 'shop key', wrapped)
      const c = { server, token, key }
      // Coming back to the same shop: this device's changes since then are merged in, like any others.
      const last = conn ?? await store.get<Conn>('left')
      if (last?.key === key && await store.getSync()) {
        await store.merge((s, sync) => restoreMissing(s, sync.records))
        await connect(c, true); await run(); return
      }
      // Setup was interrupted before anything was sent: this device carries on with its own book.
      const first = await call('/sync', 'POST', { version: VERSION, since: 0, changes: [], max: 0 }, c)
      if (!first.records.length) {
        await store.update(s => { Object.assign(s, clearSample(s)) })
        await connect(c); await run(); return
      }
      await store.setAside(now())
      const blank = emptyState()
      await store.replace({ state: { ...blank, ready: true, services: [] }, photos: {} })
      await store.set('joining', true)
      await connect(c)
      await run(true)
    }),
    /** Stops syncing. The book stays on this device. */
    leave: () => ask(async () => {
      const mine = (await call('/devices').catch(() => null))?.devices.find((d: Device) => d.me)
      if (mine) await call(`/devices/${mine.id}`, 'DELETE').catch(() => {})
      // Remembered, so that coming back picks up where this device left off.
      await store.set('left', conn); await store.set('conn', undefined)
      await store.set('push', undefined)
      conn = undefined; report({ state: 'off' })
    }),
    devices: () => ask(async () => (await call('/devices')).devices as Device[]),
    removeDevice: (id: string) => ask(() => call(`/devices/${id}`, 'DELETE')),
    changePassword: (password: string) => ask(async () => { checkPassword(password); await call('/password', 'POST', await lockKey(conn!.key, password)) }),

    /** A pet's photo from this device, or fetched once from the shop. */
    async photo(id: string): Promise<string | undefined> {
      const mine = await store.photo(id)
      if (mine || !conn) return mine
      const c = conn, turn = fetching.length < 4 ? Promise.resolve() : fetching[fetching.length - 4]
      const work = turn.then(async () => {
        try {
          const data = await open(c.key, id, await call(`/photo/${encodeURIComponent(id)}`, 'GET', undefined, c))
          await store.savePhoto(id, data)
          onServer?.add(id); usedBefore.add(id)
          return data
        } catch { return undefined }
      })
      fetching.push(work)
      work.then(() => { fetching.splice(fetching.indexOf(work), 1) })
      return work
    },

    /** Makes a new private link, which also shuts off any earlier one. Nothing changes unless the server has it. */
    startCalendar: (people: boolean) => ask(async () => {
      const key = randomB64(32), zone = store.state.settings.zone ?? deviceZone()
      feedDone = null
      await store.set('calendar-next', { key, people })
      await sendFeed(conn!, key, people, { ...store.state, settings: { ...store.state.settings, zone } })
      broken = false
      // Settings first: a sync between the two must never see the new link as one to shut off.
      await store.update(s => { s.settings.calendar = { key, people }; s.settings.zone = zone })
      await store.set('calendar-id', await feedId(key))
      await store.set('calendar-next', undefined)
      await run()
    }),
    stopCalendar: () => ask(async () => {
      const { calendar: feed } = store.state.settings
      if (feed) await store.set('calendar-id', await feedId(feed.key))
      // Saved first; every sync then repeats it to the server until that's confirmed.
      await store.update(s => { s.settings.calendar = null })
      await run()
      if (await store.get('calendar-id')) throw new Problem("Turned off here, but the server couldn't be reached. The link stops working once this device is back online.")
    }),
    get calendarBroken() { return broken },
    calendarLink: () => { const k = store.state.settings.calendar?.key; return conn && k ? `${conn.server}/calendar/${urlKey(k)}.ics` : null },

    pushKey: () => ask(async () => (await call('/push')) as { key: string; on: boolean }),
    setPush: (subscription: unknown) => ask(() => call('/push', 'PUT', { subscription })),
    testPush: () => ask(async () => {
      const { result } = await call('/push', 'POST', { data: await seal(conn!.key, 'alert', JSON.stringify({ title: 'Notifications are on', body: 'Maisy Dae Grooming can reach this device.', url: '#/texts' })) })
      if (result !== 'ok') throw new Problem("The test didn't go through. Turn notifications off and on again, then retry.")
    }),
  }
}
