/** Everything about clients is encrypted here, on the device, before it is sent. */
type Bytes = Uint8Array<ArrayBuffer>
const enc = new TextEncoder(), dec = new TextDecoder()
export const toB64 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s) }
export const fromB64 = (s: string): Bytes => Uint8Array.from(atob(s), c => c.charCodeAt(0))
export const randomB64 = (n: number) => toB64(crypto.getRandomValues(new Uint8Array(n)))

let last: { raw: string; key: Promise<CryptoKey> } | null = null
/** Remembers the latest key, since a sync uses one key thousands of times. */
const aes = (raw: string) => {
  if (last?.raw !== raw) last = { raw, key: crypto.subtle.importKey('raw', fromB64(raw), 'AES-GCM', false, ['encrypt', 'decrypt']) }
  return last.key
}
/** `label` ties the text to its place, so one record can't be passed off as another. */
export async function seal(key: string, label: string, text: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(label) }, await aes(key), enc.encode(text)))
  const out = new Uint8Array(12 + body.length)
  out.set(iv); out.set(body, 12)
  return toB64(out)
}
export async function open(key: string, label: string, data: string): Promise<string> {
  const b = fromB64(data)
  return dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12), additionalData: enc.encode(label) }, await aes(key), b.slice(12)))
}

/** One password makes two unrelated secrets: one signs in, the other unlocks the shop's key. The server only sees the first. */
export async function fromPassword(password: string, salt: string, rounds = 600_000) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits'])
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromB64(salt), iterations: rounds }, key, 512))
  return { auth: toB64(bits.slice(0, 32)), unlock: toB64(bits.slice(32)) }
}

export const sha256 = async (text: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)))].map(b => b.toString(16).padStart(2, '0')).join('')
