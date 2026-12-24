import { DurableObject } from 'cloudflare:workers'
import { fromB64, isPushService, newVapid, send, type Subscription, type Vapid } from './push'

/**
 * Keeps one shop's devices in step and sends its notifications.
 * Everything about clients arrives already encrypted, with a key this server never sees.
 */
interface Env { SHOP: DurableObjectNamespace<Shop>; ORIGINS: string; SETUP_HASH: string }

const MAX_BODY = 1_900_000, PAGE = 2000, PAGE_BYTES = 900_000, MAX_DEVICES = 20
const json = (body: unknown, status = 200) => Response.json(body, { status })
const fail = (status: number, error: string) => json({ error }, status)
const hash = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('')
const text = (x: unknown, max: number): x is string => typeof x === 'string' && x.length > 0 && x.length <= max

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const origin = req.headers.get('origin') ?? ''
    const cors: Record<string, string> = env.ORIGINS.split(',').includes(origin)
      ? { 'access-control-allow-origin': origin, 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, PUT, DELETE', 'access-control-max-age': '86400', vary: 'Origin' } : { vary: 'Origin' }
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
    // A calendar link holds a key, so it is only ever answered over a private connection.
    const url = new URL(req.url)
    if (url.protocol === 'http:' && url.hostname.endsWith('.workers.dev')) { url.protocol = 'https:'; return Response.redirect(url.href, 301) }
    if (url.pathname === '/') return new Response('Maisy Dae Grooming sync is running.', { headers: cors })
    let r: Response
    try { r = await env.SHOP.get(env.SHOP.idFromName('shop')).fetch(req) } catch (e) { console.log(String(e)); r = fail(500, 'server') }
    const out = new Response(r.body, r)
    for (const [k, v] of Object.entries(cors)) out.headers.set(k, v)
    out.headers.set('cache-control', 'no-store')
    return out
  },
}

export class Shop extends DurableObject<Env> {
  sql = this.ctx.storage.sql

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.sql.exec(`
      create table if not exists meta (k text primary key, v text not null);
      create table if not exists records (k text primary key, rev integer not null, data text);
      create index if not exists records_rev on records (rev, k);
      create table if not exists photos (id text primary key, data text not null);
      create table if not exists devices (id text primary key, token text not null unique, name text not null, joined integer not null, seen integer not null, push text);
      create table if not exists alerts (at integer not null, data text not null);`)
  }
  meta(k: string): string | undefined { return this.sql.exec<{ v: string }>('select v from meta where k = ?', k).toArray()[0]?.v }
  setMeta(k: string, v: string) { this.sql.exec('insert into meta values (?, ?) on conflict (k) do update set v = excluded.v', k, v) }

  async fetch(req: Request): Promise<Response> {
    if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) return fail(413, 'too big')
    const url = new URL(req.url), [, what, id] = url.pathname.split('/'), route = `${req.method} /${what}`
    const raw = req.method === 'GET' || req.method === 'DELETE' ? '' : await req.text()
    if (raw.length > MAX_BODY) return fail(413, 'too big')
    let body: any = {}
    if (raw && what !== 'photo') { try { body = JSON.parse(raw) } catch { return fail(400, 'bad request') } if (!body || typeof body !== 'object') return fail(400, 'bad request') }

    if (route === 'GET /shop') return json({ exists: !!this.meta('auth'), salt: this.meta('salt') ?? null })
    if (route === 'POST /setup') return this.setup(body)
    if (route === 'POST /join') return this.join(body)
    if (what === 'calendar' && (req.method === 'GET' || req.method === 'HEAD')) return this.calendar(id ?? '')

    const token = req.headers.get('authorization')?.replace(/^Bearer /, '') ?? ''
    const device = token && this.sql.exec<{ id: string; seen: number; push: string | null }>('select id, seen, push from devices where token = ?', await hash(token)).toArray()[0]
    if (!device) return fail(401, 'signed out')
    if (Date.now() - device.seen > 3600_000) this.sql.exec('update devices set seen = ? where id = ?', Date.now(), device.id)

    switch (route) {
      case 'POST /sync': return this.sync(body)
      case 'GET /photos': return json({ ids: this.sql.exec<{ id: string }>('select id from photos').toArray().map(p => p.id) })
      case 'PUT /photo':
        if (!text(id, 80) || !raw) return fail(400, 'bad request')
        this.sql.exec('insert into photos values (?, ?) on conflict (id) do nothing', id, raw)
        return json({})
      case 'GET /photo': {
        const p = this.sql.exec<{ data: string }>('select data from photos where id = ?', id ?? '').toArray()[0]
        return p ? new Response(p.data) : fail(404, 'no photo')
      }
      case 'DELETE /photo': this.sql.exec('delete from photos where id = ?', id ?? ''); return json({})
      case 'PUT /calendar':
        if (!/^[0-9a-f]{64}$/.test(body.id) || !text(body.data, MAX_BODY)) return fail(400, 'bad request')
        return this.setCalendar(body.id, body.data)
      case 'DELETE /calendar': {
        if (!/^[0-9a-f]{64}$/.test(id ?? '')) return fail(400, 'bad request')
        this.retire(id, 'off')
        if (JSON.parse(this.meta('calendar') ?? 'null')?.id === id) this.sql.exec("delete from meta where k = 'calendar'")
        return json({})
      }
      case 'PUT /alerts': return this.setAlerts(body)
      case 'GET /push': return json({ key: (await this.vapid()).publicKey, on: !!device.push })
      case 'PUT /push': {
        const s = body.subscription
        if (s !== null && !(text(s?.endpoint, 1000) && isPushService(s.endpoint) && text(s.keys?.p256dh, 200) && text(s.keys?.auth, 100))) return fail(400, 'bad subscription')
        this.sql.exec('update devices set push = ? where id = ?', s && JSON.stringify({ endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } }), device.id)
        return json({})
      }
      case 'POST /push': {
        if (!device.push || !text(body.data, 3000)) return fail(400, 'notifications are off')
        return json({ result: await this.notify(device.id, device.push, body.data) })
      }
      case 'GET /devices':
        return json({ devices: this.sql.exec<{ id: string }>('select id, name, joined, seen, push is not null as push from devices order by joined').toArray().map(d => ({ ...d, me: d.id === device.id })) })
      case 'DELETE /devices': this.sql.exec('delete from devices where id = ?', id ?? ''); return json({})
      case 'POST /password': {
        if (![body.auth, body.salt, body.wrapped].every(x => text(x, 500))) return fail(400, 'bad request')
        const auth = await hash(body.auth)
        this.setMeta('auth', auth); this.setMeta('salt', body.salt); this.setMeta('wrapped', body.wrapped)
        return json({})
      }
    }
    return fail(404, 'not found')
  }

  /** Slows password guessing: ten wrong tries, then a 15 minute wait. */
  blocked() { const f = JSON.parse(this.meta('failures') ?? '{"n":0,"at":0}'); return f.n >= 10 && Date.now() - f.at < 15 * 60_000 }
  failed() {
    const f = JSON.parse(this.meta('failures') ?? '{"n":0,"at":0}'), old = Date.now() - f.at > 15 * 60_000
    this.setMeta('failures', JSON.stringify({ n: old ? 1 : f.n + 1, at: Date.now() }))
  }
  async addDevice(name: unknown) {
    const token = crypto.randomUUID() + crypto.randomUUID(), tokenHash = await hash(token)
    this.sql.exec('insert into devices values (?, ?, ?, ?, ?, null)', crypto.randomUUID(), tokenHash, String(name || 'Device').slice(0, 60), Date.now(), Date.now())
    return token
  }

  async setup(b: any) {
    if (this.blocked()) return fail(429, 'wait')
    // Spaces, dashes and lower case don't matter.
    if (await hash(String(b.code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')) !== this.env.SETUP_HASH) { this.failed(); return fail(403, 'wrong code') }
    if (![b.auth, b.salt, b.wrapped].every(x => text(x, 500))) return fail(400, 'bad request')
    const auth = await hash(b.auth)
    if (this.meta('auth')) return fail(409, 'already set up')
    this.setMeta('auth', auth); this.setMeta('salt', b.salt); this.setMeta('wrapped', b.wrapped)
    return json({ token: await this.addDevice(b.name) })
  }
  async join(b: any) {
    if (this.blocked()) return fail(429, 'wait')
    if (!text(b.auth, 500) || await hash(b.auth) !== this.meta('auth')) { this.failed(); return fail(403, 'wrong password') }
    if (this.sql.exec<{ n: number }>('select count(*) as n from devices').one().n >= MAX_DEVICES) return fail(409, 'too many devices')
    return json({ token: await this.addDevice(b.name), wrapped: this.meta('wrapped') })
  }

  sync(b: any) {
    const v = Number(b.version), known = Number(this.meta('version') ?? 0)
    // A device with an older app must update before it can touch newer data.
    if (!(v >= known)) return fail(426, 'update')
    if (!Array.isArray(b.changes) || !b.changes.every((c: any) => text(c?.k, 200) && Number.isInteger(c.base) && (c.data === null || text(c.data, MAX_BODY)))) return fail(400, 'bad request')
    const accepted: Record<string, number> = {}
    this.ctx.storage.transactionSync(() => {
      if (v > known) this.setMeta('version', String(v))
      let rev = Number(this.meta('rev') ?? 0)
      for (const c of b.changes) {
        const now = this.sql.exec<{ rev: number; gone: number }>('select rev, data is null as gone from records where k = ?', c.k).toArray()[0]
        // Accept only a change made to the latest version; otherwise the device merges first and tries again.
        // Something deleted can be added afresh, but an edit to the old one can't bring it back.
        if (now && now.rev !== c.base && !(now.gone && c.base === 0)) continue
        this.sql.exec('insert into records values (?, ?, ?) on conflict (k) do update set rev = excluded.rev, data = excluded.data', c.k, ++rev, c.data)
        accepted[c.k] = rev
      }
      this.setMeta('rev', String(rev))
    })
    const records: unknown[] = [], room = Number.isInteger(b.max) && b.max >= 0 ? Math.min(b.max, PAGE_BYTES) : PAGE_BYTES
    let size = 0, more = false, last = Number(b.since) || 0
    for (const r of this.sql.exec<{ k: string; rev: number; data: string | null }>('select k, rev, data from records where rev > ? order by rev limit ?', last, PAGE + 1)) {
      if (records.length >= PAGE || size > room) { more = true; break }
      last = r.rev
      if (accepted[r.k] === r.rev) continue
      records.push(r); size += r.data?.length ?? 0
    }
    return json({ accepted, records, next: last, more })
  }

  /** Links that must never work again, however late a device sends something for them. */
  retired(): Record<string, 'off' | 'replaced'> { return JSON.parse(this.meta('calendar-retired') ?? '{}') }
  retire(id: string, why: 'off' | 'replaced') {
    const all = Object.entries({ ...this.retired(), [id]: why })
    this.setMeta('calendar-retired', JSON.stringify(Object.fromEntries(all.slice(-500))))
  }
  setCalendar(id: string, data: string) {
    const why = this.retired()[id], old = JSON.parse(this.meta('calendar') ?? 'null')
    if (why) return fail(410, why)
    if (old && old.id !== id) this.retire(old.id, 'replaced')
    this.setMeta('calendar', JSON.stringify({ id, data }))
    return json({})
  }
  /** For calendar apps, which can't sign in. The link holds the key; this server keeps only its hash and the locked calendar. */
  async calendar(name: string) {
    const key = /^([\w-]{43})\.ics$/.exec(name)?.[1], saved = JSON.parse(this.meta('calendar') ?? 'null')
    if (!key || !saved || await hash(key) !== saved.id) return new Response('No calendar here.', { status: 404 })
    const b = fromB64(saved.data), aes = await crypto.subtle.importKey('raw', fromB64(key), 'AES-GCM', false, ['decrypt'])
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12), additionalData: new TextEncoder().encode('calendar') }, aes, b.slice(12))
    return new Response(plain, { headers: { 'content-type': 'text/calendar; charset=utf-8', 'content-disposition': 'inline; filename="maisy-dae.ics"' } })
  }

  async vapid(): Promise<Vapid> {
    const saved = this.meta('vapid')
    if (saved) return JSON.parse(saved)
    const v = await newVapid()
    if (!this.meta('vapid')) this.setMeta('vapid', JSON.stringify(v))
    return JSON.parse(this.meta('vapid')!)
  }
  async setAlerts(b: any) {
    if (!Array.isArray(b.alerts) || b.alerts.length > 400 || !b.alerts.every((a: any) => Number.isInteger(a?.at) && text(a.data, 3000))) return fail(400, 'bad request')
    const now = Date.now()
    this.ctx.storage.transactionSync(() => {
      // One that is due this second stays, so replacing the list can't lose it.
      this.sql.exec('delete from alerts where at > ?', now)
      for (const a of b.alerts) if (a.at > now) this.sql.exec('insert into alerts values (?, ?)', a.at, a.data)
    })
    await this.wakeForNext()
    return json({})
  }
  async wakeForNext() {
    const next = this.sql.exec<{ at: number | null }>('select min(at) as at from alerts').one().at
    if (next === null) await this.ctx.storage.deleteAlarm(); else await this.ctx.storage.setAlarm(next)
  }
  async notify(id: string, push: string, data: string) {
    const r = await send(JSON.parse(push) as Subscription, data, await this.vapid(), this.env.ORIGINS.split(',')[0])
    if (r === 'gone') this.sql.exec('update devices set push = null where id = ? and push = ?', id, push)
    return r
  }
  async alarm() {
    const now = Date.now()
    const due = this.sql.exec<{ at: number; data: string }>('select at, data from alerts where at <= ? order by at', now).toArray()
    // Removed first: a repeat would be worse than a rare miss.
    this.sql.exec('delete from alerts where at <= ?', now)
    await this.wakeForNext()
    const devices = this.sql.exec<{ id: string; push: string }>('select id, push from devices where push is not null').toArray()
    await Promise.all(due.filter(a => now - a.at < 2 * 3600_000).flatMap(a => devices.map(d => this.notify(d.id, d.push, a.data))))
  }
}
