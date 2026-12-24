/** Web Push (RFC 8291 and 8292) with nothing but the platform's own crypto. */
const enc = new TextEncoder()
type Bytes = Uint8Array<ArrayBuffer>
export const toB64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
export const fromB64 = (s: string): Bytes => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
const join = (...parts: Uint8Array[]): Bytes => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let i = 0
  for (const p of parts) { out.set(p, i); i += p.length }
  return out
}

export interface Subscription { endpoint: string; keys: { p256dh: string; auth: string } }
export interface Vapid { publicKey: string; privateKey: JsonWebKey }

/** Only the real push services, so the server can't be pointed at anything else. */
export const isPushService = (url: string) => {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && !u.port && /(^|\.)(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/.test(u.hostname)
  } catch { return false }
}

export async function newVapid(): Promise<Vapid> {
  const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair
  return { publicKey: toB64(await crypto.subtle.exportKey('raw', k.publicKey) as ArrayBuffer), privateKey: await crypto.subtle.exportKey('jwk', k.privateKey) as JsonWebKey }
}

async function hkdf(salt: Bytes, secret: Bytes, info: Uint8Array, length: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: info as Bytes }, key, length * 8))
}

export async function encrypt(sub: Subscription, text: string): Promise<Bytes> {
  const theirs = fromB64(sub.keys.p256dh), auth = fromB64(sub.keys.auth), salt = crypto.getRandomValues(new Uint8Array(16))
  const mine = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair
  const mineRaw = new Uint8Array(await crypto.subtle.exportKey('raw', mine.publicKey) as ArrayBuffer)
  const theirKey = await crypto.subtle.importKey('raw', theirs, { name: 'ECDH', namedCurve: 'P-256' }, false, [])
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: theirKey } as any, mine.privateKey, 256))
  const ikm = await hkdf(auth, shared, join(enc.encode('WebPush: info\0'), theirs, mineRaw), 32)
  const key = await crypto.subtle.importKey('raw', await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt'])
  const iv = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12)
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, join(enc.encode(text), new Uint8Array([2]))))
  return join(salt, new Uint8Array([0, 0, 16, 0, mineRaw.length]), mineRaw, body)
}

export async function authorization(endpoint: string, vapid: Vapid, contact: string, now: number) {
  const part = (x: object) => toB64(enc.encode(JSON.stringify(x)))
  const claim = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: contact })}`
  const key = await crypto.subtle.importKey('jwk', vapid.privateKey, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  return `vapid t=${claim}.${toB64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(claim)))}, k=${vapid.publicKey}`
}

/** 'gone' means the person turned notifications off or removed the app. */
export async function send(sub: Subscription, text: string, vapid: Vapid, contact: string): Promise<'ok' | 'gone' | 'failed'> {
  try {
    const r = await fetch(sub.endpoint, {
      method: 'POST', body: await encrypt(sub, text), signal: AbortSignal.timeout(10_000),
      headers: { authorization: await authorization(sub.endpoint, vapid, contact, Date.now()), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '7200', urgency: 'high' },
    })
    await r.body?.cancel()
    if (!r.ok) console.log('push refused', r.status)
    return r.ok ? 'ok' : r.status === 404 || r.status === 410 ? 'gone' : 'failed'
  } catch (e) { console.log('push failed', String(e)); return 'failed' }
}
