import { createContext, type ButtonHTMLAttributes, type ComponentChildren } from 'preact'
import { useContext, useEffect, useId, useRef, useState } from 'preact/hooks'
import type { Store } from '../store'
import type { Sync } from '../sync'
import { Problem, type Appt, type Pet, type State, type Status } from '../logic/state'
import type { Warning } from '../logic/booking'
import { forgetText, KIND_LABEL, logText, textLink, textsToSend, type TextItem } from '../logic/texts'

export const StoreContext = createContext<Store>(null!)
export const useStore = () => useContext(StoreContext)
export const SyncContext = createContext<Sync>(null!)
export function useSync(): Sync {
  const sync = useContext(SyncContext), [, redraw] = useState({})
  useEffect(() => sync.subscribe(() => redraw({})), [sync])
  return sync
}

export function useData(): State {
  const store = useStore(), [, redraw] = useState({})
  useEffect(() => store.subscribe(() => redraw({})), [store])
  return store.state
}
/** The time now, refreshed each minute and whenever the app comes back into view. */
export function useNow() {
  const [now, set] = useState(() => new Date())
  useEffect(() => {
    const tick = () => { if (!document.hidden) set(new Date()) }
    const t = setInterval(tick, 60_000)
    document.addEventListener('visibilitychange', tick)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', tick) }
  }, [])
  return now
}

let lastTexts: { s: State; minute: number; list: TextItem[] } | null = null
/** Several parts of a screen need this list; it's worked out once per change, or per minute. */
export function useTexts(now: Date): TextItem[] {
  const s = useData(), minute = Math.floor(+now / 60_000)
  if (lastTexts?.s !== s || lastTexts.minute !== minute) lastTexts = { s, minute, list: textsToSend(s, now) }
  return lastTexts.list
}

export const go = (path: string) => { location.hash = path }

let showToast: (t: { text: string; bad: boolean } | null) => void = () => {}
/** An error belongs to the page it happened on. */
export const clearError = () => hideError()
let hideError = () => {}
export const say = (text: string, bad = false) => showToast({ text, bad })
export function Toast() {
  const [t, set] = useState<{ text: string; bad: boolean } | null>(null)
  showToast = set
  hideError = () => set(x => (x?.bad ? null : x))
  useEffect(() => {
    if (!t) return
    const x = setTimeout(() => set(null), t.bad ? 8000 : 4000)
    return () => clearTimeout(x)
  }, [t])
  return <div class="toast-area" role="status" aria-live="polite">
    {t && <button class={t.bad ? 'toast bad' : 'toast'} onClick={() => set(null)}>{t.text}</button>}
  </div>
}
/** Runs a change and shows anything that goes wrong. Resolves to true if it worked. */
export async function attempt(work: () => Promise<unknown> | unknown): Promise<boolean> {
  clearError()
  try { await work(); return true } catch (e) {
    if (!(e instanceof Problem)) console.error(e)
    say(e instanceof Problem ? e.message : "That didn't save. Check that the device has free space, then try again.", true)
    return false
  }
}

export function Page(p: { title: string; back?: string; sub?: ComponentChildren; action?: ComponentChildren; children: ComponentChildren }) {
  useEffect(() => { document.title = `${p.title} | Maisy Dae Grooming` }, [p.title])
  return <>
    <header class="top">
      <div class="top-in">
        {p.back && <a class="back" href={'#' + p.back}>Back</a>}
        <div class="top-row">
          <div><h1>{p.title}</h1>{p.sub && <p class="sub">{p.sub}</p>}</div>
          {p.action}
        </div>
      </div>
    </header>
    <main>{p.children}</main>
  </>
}

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'main' | 'plain' | 'danger'; run?: () => unknown }
/** With `run`, the button is disabled until the work ends, so a double tap can't act twice. */
export function Btn({ kind = 'plain', run, class: c, ...rest }: BtnProps) {
  const [busy, set] = useState(false), alive = useRef(true)
  useEffect(() => () => { alive.current = false }, [])
  return <button type="button" {...rest} class={`btn ${kind} ${c ?? ''}`} disabled={busy || !!rest.disabled}
    onClick={run ? async () => { set(true); try { await run() } finally { if (alive.current) set(false) } } : rest.onClick} />
}

type Base = { label: string; hint?: ComponentChildren }
export function Field({ label, hint, onText, secret, ...rest }: Base & {
  value: string; onText: (v: string) => void; type?: 'text' | 'password' | 'search' | 'tel' | 'number' | 'date' | 'time'
  inputMode?: 'numeric' | 'decimal'; placeholder?: string; min?: string; max?: string; step?: string; secret?: boolean
}) {
  const id = useId()
  return <div class="field">
    <label for={id}>{label}</label>
    <input autoComplete="off" autoCapitalize={secret ? 'none' : undefined} autoCorrect={secret ? 'off' : undefined} spellcheck={secret ? false : undefined} {...rest as { type: 'text'; value: string }} id={id} aria-describedby={hint ? id + 'h' : undefined} onInput={e => onText(e.currentTarget.value)} />
    {hint && <p class="hint" id={id + 'h'}>{hint}</p>}
  </div>
}
export function Area({ label, hint, value, onText, rows = 3 }: Base & { value: string; rows?: number; onText: (v: string) => void }) {
  const id = useId()
  return <div class="field"><label for={id}>{label}</label>
    <textarea id={id} rows={rows} value={value} onInput={e => onText(e.currentTarget.value)} />{hint && <p class="hint">{hint}</p>}</div>
}
export function Pick<T extends string>({ label, value, options, onPick }: { label: string; value: T; options: readonly (readonly [T, string])[]; onPick: (v: T) => void }) {
  const id = useId()
  return <div class="field"><label for={id}>{label}</label>
    <select id={id} value={value} onChange={e => onPick(e.currentTarget.value as T)}>{options.map(([v, t]) => <option value={v}>{t}</option>)}</select></div>
}
export const Check = ({ label, checked, onCheck }: { label: string; checked: boolean; onCheck: (v: boolean) => void }) =>
  <label class="check"><input type="checkbox" checked={checked} onChange={e => onCheck(e.currentTarget.checked)} /><span>{label}</span></label>

export const STATUS: Record<Status, string> = {
  unconfirmed: 'Unconfirmed', confirmed: 'Confirmed', checked_in: 'Checked in', ready: 'Ready', done: 'Picked up', cancelled: 'Cancelled', no_show: 'No-show',
}
export const Tag = ({ status }: { status: Status }) => <span class={`tag ${status}`}>{STATUS[status]}</span>
export const Warn = ({ items }: { items: Warning[] }) =>
  items.length ? <ul class="warn">{items.map(w => <li class={w.level}>{w.text}</li>)}</ul> : null
export const Empty = ({ title, children }: { title: string; children?: ComponentChildren }) =>
  <div class="empty"><h2>{title}</h2>{children}</div>

/** A pet's photo, or its own gingham bandana. */
export function Avatar({ pet, big }: { pet: Pet; big?: boolean }) {
  const sync = useContext(SyncContext), [src, set] = useState<string>(), clip = useId()
  useEffect(() => {
    let live = true
    set(undefined)
    if (pet.photo) sync.photo(pet.photo).then(d => { if (live) set(d) }, () => {})
    return () => { live = false }
  }, [pet.photo])
  const size = big ? 96 : 48
  if (src) return <img class="photo" src={src} width={size} height={size} alt="" />
  const shape = 'M3 9 Q24 3 45 9 L26 42 Q24 45 22 42 Z'
  return <svg class={`bandana b${pet.id % 6}`} width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
    <clipPath id={clip}><path d={shape} /></clipPath>
    <g clip-path={`url(#${clip})`}>
      <rect width="48" height="48" class="cloth" />
      {[0, 1, 2, 3, 4, 5].map(i => <><rect x={i * 8} width="4" height="48" class="stripe" /><rect y={i * 8} width="48" height="4" class="stripe" /></>)}
    </g>
    <circle cx="24" cy="18" r="10.5" fill="#fff" />
    <text x="24" y="23" text-anchor="middle">{[...pet.name][0]?.toUpperCase()}</text>
  </svg>
}

export const Avatars = ({ pets }: { pets: Pet[] }) => pets.length > 1 ? <span class="avatars">{pets.slice(0, 3).map(p => <Avatar key={p.id} pet={p} />)}</span> : <Avatar pet={pets[0]} />
export { KIND_LABEL }
/** Opens the messages app, then asks whether the text really went, because a web page can't tell. */
export function TextAction({ item }: { item: TextItem }) {
  const store = useStore(), who = item.client.firstName
  const log = (o: 'opened' | 'sent' | 'skipped') => attempt(() => store.update(s => logText(s, item, o, new Date())))
  if (item.opened) return <div class="act asked">
    <p>Did the text to {who} go?</p>
    <Btn kind="main" run={() => log('sent')}>Yes, sent</Btn>
    <Btn run={() => attempt(() => store.update(s => forgetText(s, item.key)))}>Not sent</Btn>
  </div>
  if (item.by === 'call') return <div class="act">
    <a class="btn main" href={`tel:${item.client.phone}`}>Call {who}</a>
    <Btn run={() => log('sent')}>Done</Btn>
  </div>
  const copy = () => attempt(async () => {
    try { await navigator.clipboard.writeText(item.body) } catch { throw new Problem("Copying isn't allowed here. Press and hold the wording to copy it.") }
    say('Wording copied'); await store.update(s => logText(s, item, 'opened', new Date()))
  })
  return <div class="act">
    <a class="btn main" href={textLink(item.client.phone, item.body)} onClick={() => log('opened')}>Text {who}</a>
    <Btn run={copy}>Copy</Btn>
    <Btn run={() => log('skipped')}>Skip</Btn>
  </div>
}

/** Long lists are drawn in batches, so they open quickly. Changing `reset` starts over. */
export function useBatch<T>(list: T[], size: number, reset?: unknown): [T[], ComponentChildren] {
  const [n, set] = useState(size)
  useEffect(() => set(size), [reset])
  return [list.slice(0, n), list.length > n && <Btn class="wide" onClick={() => set(n + size)}>Show more ({list.length - n} left)</Btn>]
}

/** An action that asks first, in place. */
export function Confirm(p: { label: string; question: string; yes: string; run: () => unknown; children?: ComponentChildren }) {
  const [open, set] = useState(false)
  if (!open) return <Btn kind="danger" onClick={() => set(true)}>{p.label}</Btn>
  return <div class="confirm"><p>{p.question}</p>{p.children}
    <div class="act"><Btn kind="danger" run={p.run}>{p.yes}</Btn><Btn onClick={() => set(false)}>Keep it</Btn></div></div>
}
export const apptLink = (a: Appt) => `#/appt/${a.id}`
