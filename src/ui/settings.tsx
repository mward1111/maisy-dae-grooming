import { useEffect, useState } from 'preact/hooks'
import { makeBackup, readBackup } from '../logic/backup'
import { addFrom, keepOthers } from '../logic/merge'
import { applyTax, parsePercent, percent } from '../logic/booking'
import { dollars, emptyState, KINDS, markBackedUp, parseDollars, Problem, saveService, SIZES, upgrade, WORDING, type Kind, type Size, type State } from '../logic/state'
import { fillWording, PLACEHOLDERS, saveWording } from '../logic/texts'
import { dateLabel, dayName, dateOf, deviceZone, stamp, validTime } from '../logic/time'
import { SIZE_LABEL } from './clients'
import { Area, attempt, Btn, Check, Confirm, Field, go, KIND_LABEL, Page, Pick, say, useData, useStore, useSync } from './pieces'
import { clearSample, realClients } from '../logic/sample'
import type { Aside } from '../store'
import { STATE_WORDS } from './devices'

declare const BUILD: string

export const needsInstall = () => (/iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)) && !matchMedia('(display-mode: standalone)').matches && !(navigator as any).standalone

/** Shares the file on phones, where downloads are easy to lose, and downloads it elsewhere. False if the person backed out. */
export async function saveFile(name: string, type: string, text: string): Promise<boolean> {
  const file = new File([text], name, { type })
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return true } catch (e) { if ((e as Error).name === 'AbortError') return false }
  }
  const a = document.createElement('a')
  a.href = URL.createObjectURL(file); a.download = name; a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
  return true
}

export function Settings() {
  const s = useData(), sync = useSync(), a = s.settings.alerts
  return <Page title="Settings">
    <ul class="list">{([['shop', 'Shop and hours', s.settings.shopName], ['services', 'Services, prices and times', `${s.services.filter(x => x.active).length} services`],
      ['tax', 'Tax', s.settings.taxRate ? `${percent(s.settings.taxRate)}% added to taxable services` : 'No tax added'],
      ['wording', 'Text wording', 'What each text says'], ['devices', 'Devices', STATE_WORDS[sync.status.state]],
      ['calendar', 'Apple or Google Calendar', s.settings.calendar ? 'On' : 'Off'],
      ['notifications', 'Notifications', [a.texts && 'Texts to send', a.before > 0 && 'Upcoming appointments'].filter(Boolean).join(', ') || 'Off'],
      ['backup', 'Backup', s.settings.lastBackup ? `Last saved ${dateLabel(s.settings.lastBackup)}` : 'Not backed up yet']] as const).map(([p, t, d]) =>
      <li><a class="item" href={`#/settings/${p}`}><span><b>{t}</b><span>{d}</span></span></a></li>)}</ul>
    <p class="hint">Version {BUILD}</p>
  </Page>
}

export function Tax() {
  const s = useData(), store = useStore(), [rate, setRate] = useState(percent(s.settings.taxRate)), [upcoming, setUpcoming] = useState(true)
  const save = () => attempt(async () => {
    const taxRate = parsePercent(rate)
    if (taxRate === null) throw new Problem('Enter the rate as a percent, like 8.25. Use 0 for no tax.')
    await store.update(d => { d.settings.taxRate = taxRate; if (upcoming) applyTax(d, new Date()) })
    say('Tax saved'); go('/settings')
  })
  return <Page title="Tax" back="/settings">
    <Field label="Tax rate (%)" inputMode="decimal" hint="Added on top of your prices. Use 0 for no tax. Not sure of your rate, or whether grooming is taxed? Check your state's tax website." value={rate} onText={setRate} />
    <Check label="Also update upcoming visits already booked" checked={upcoming} onCheck={setUpcoming} />
    <p class="hint">Finished visits keep the tax they had. To leave one service untaxed, open it in Services. You can also change the tax on any single visit.</p>
    <Btn kind="main" class="wide" run={save}>Save tax</Btn>
  </Page>
}

export function Shop() {
  const s = useData(), store = useStore()
  const [opened] = useState(s.settings), [f, set] = useState({ ...s.settings, capacity: String(s.settings.capacity), remindDays: String(s.settings.remindDays) })
  const save = () => attempt(async () => {
    const capacity = Number(f.capacity), remindDays = Number(f.remindDays)
    if (!f.shopName.trim()) throw new Problem('Enter the shop name.')
    if (!validTime(f.openTime) || !validTime(f.closeTime) || f.openTime >= f.closeTime) throw new Problem('Closing time must be after opening time.')
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 20) throw new Problem('Pets at once must be 1 to 20.')
    if (!Number.isInteger(remindDays) || remindDays < 1 || remindDays > 14) throw new Problem('Remind clients 1 to 14 days before.')
    await store.update(d => { d.settings = keepOthers(opened, { shopName: f.shopName.trim(), openTime: f.openTime, closeTime: f.closeTime, closedDays: f.closedDays, capacity, remindDays, zone: f.zone }, d.settings) })
    say('Saved'); go('/settings')
  })
  return <Page title="Shop and hours" back="/settings">
    <Field label="Shop name" hint="Used in every text." value={f.shopName} onText={v => set({ ...f, shopName: v })} />
    <div class="pair"><Field label="Opens" type="time" value={f.openTime} onText={v => set({ ...f, openTime: v })} /><Field label="Closes" type="time" value={f.closeTime} onText={v => set({ ...f, closeTime: v })} /></div>
    <fieldset><legend>Closed on</legend><div class="chips">{[0, 1, 2, 3, 4, 5, 6].map(n => <label class="chip"><input type="checkbox" checked={f.closedDays.includes(n)}
      onChange={() => set({ ...f, closedDays: f.closedDays.includes(n) ? f.closedDays.filter(x => x !== n) : [...f.closedDays, n] })} /><span>{dayName(n)}</span></label>)}</div></fieldset>
    <Field label="Pets at once" hint="How many appointments can overlap before a time counts as full." type="number" inputMode="numeric" min="1" max="20" value={f.capacity} onText={v => set({ ...f, capacity: v })} />
    <Field label="Remind clients this many days before" type="number" inputMode="numeric" min="1" max="14" value={f.remindDays} onText={v => set({ ...f, remindDays: v })} />
    <Pick label="Shop time zone" value={f.zone ?? deviceZone()} options={[...new Set([s.settings.zone ?? deviceZone(), deviceZone()])].map(z => [z, z.replace(/_/g, ' ')] as const)} onPick={v => set({ ...f, zone: v })} />
    <p class="hint">Used for notifications and the calendar link. If the shop moves, open this page there to choose the new zone.</p>
    <Btn kind="main" class="wide" run={save}>Save shop</Btn>
  </Page>
}

export function Services() {
  const s = useData()
  const range = (n: number[], f: (n: number) => string) => Math.min(...n) === Math.max(...n) ? f(n[0]) : `${f(Math.min(...n))} to ${f(Math.max(...n))}`
  return <Page title="Services" back="/settings" action={<a class="btn main" href="#/service/new">Add service</a>}>
    <p class="hint">These fill in the price and length when you book. Changing them doesn't change visits already booked.</p>
    <ul class="list">{s.services.map(x => <li key={x.id}><a class="item" href={`#/service/${x.id}`}><span><b>{x.name}{!x.active && ' (hidden)'}</b>
      <span>{range(SIZES.map(z => x.sizes[z].price), dollars)}, {range(SIZES.map(z => x.sizes[z].minutes), String)} min</span></span></a></li>)}</ul>
  </Page>
}

export function ServiceForm({ id }: { id?: number }) {
  const s = useData(), store = useStore(), x = s.services.find(x => x.id === id)
  if (id && !x) throw new Problem('That service no longer exists.')
  const [opened] = useState(x)
  const [f, set] = useState({
    name: x?.name ?? '', coatExtra: String(x?.coatExtra ?? 0), active: x?.active ?? true, taxable: x?.taxable ?? true,
    sizes: Object.fromEntries(SIZES.map(z => [z, { minutes: String(x?.sizes[z].minutes ?? 60), price: x ? dollars(x.sizes[z].price).slice(1) : '' }])) as Record<Size, { minutes: string; price: string }>,
  })
  const size = (z: Size, v: object) => set({ ...f, sizes: { ...f.sizes, [z]: { ...f.sizes[z], ...v } } })
  const whole = (v: string) => v.trim() ? Number(v) : NaN
  const save = () => attempt(async () => {
    const sizes = Object.fromEntries(SIZES.map(z => [z, { minutes: whole(f.sizes[z].minutes), price: parseDollars(f.sizes[z].price) ?? NaN }])) as any
    const typed = { name: f.name, coatExtra: whole(f.coatExtra), active: f.active, taxable: f.taxable, sizes }
    await store.update(d => saveService(d, id ? { ...keepOthers(opened!, typed, d.services.find(x => x.id === id) ?? opened!), id } : typed))
    say('Saved'); go('/settings/services')
  })
  return <Page title={x ? x.name : 'New service'} back="/settings/services">
    <Field label="Service name" value={f.name} onText={v => set({ ...f, name: v })} />
    {SIZES.map(z => <fieldset key={z}><legend>{SIZE_LABEL[z]}</legend><div class="pair">
      <Field label="Price ($)" inputMode="decimal" value={f.sizes[z].price} onText={v => size(z, { price: v })} />
      <Field label="Minutes" type="number" inputMode="numeric" min="5" max="600" step="5" value={f.sizes[z].minutes} onText={v => size(z, { minutes: v })} /></div></fieldset>)}
    <Field label="Extra minutes for long, curly or double coats" type="number" inputMode="numeric" min="0" max="600" step="5" value={f.coatExtra} onText={v => set({ ...f, coatExtra: v })} />
    <Check label="Charge tax on this service" checked={f.taxable} onCheck={v => set({ ...f, taxable: v })} />
    <Check label="Offer this service when booking" checked={f.active} onCheck={v => set({ ...f, active: v })} />
    <Btn kind="main" class="wide" run={save}>Save service</Btn>
  </Page>
}

export function Wording() {
  const s = useData(), store = useStore(), [opened] = useState({ ...WORDING, ...s.settings.wording }), [f, set] = useState(opened)
  const sample = { client: 'Dana', pet: 'Bella', shop: s.settings.shopName, date: 'Tue Jan 12', time: '2:00 PM', confirm: 'Reply YES to confirm. ', dates: 'Tue Jan 12, Tue Feb 23 and Tue Apr 6, all at 2:00 PM' }
  const save = () => attempt(async () => { await store.update(d => { for (const k of KINDS) if (f[k] !== opened[k]) saveWording(d, k, f[k]) }); say('Wording saved'); go('/settings') })
  return <Page title="Text wording" back="/settings">
    <p class="hint">The app fills in {PLACEHOLDERS.map(p => `{${p}}`).join(', ')}. {'{confirm}'} becomes “Reply YES to confirm.” and disappears once they have. {'{dates}'} is only for repeat visits.</p>
    {KINDS.map((k: Kind) => <section class="note" key={k}><Area label={KIND_LABEL[k]} value={f[k]} onText={v => set({ ...f, [k]: v })} />
      <p class="wording">{fillWording(f[k], sample)}</p>{f[k] !== WORDING[k] && <Btn onClick={() => set({ ...f, [k]: WORDING[k] })}>Use the original</Btn>}</section>)}
    <Btn kind="main" class="wide" run={save}>Save wording</Btn>
  </Page>
}

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`
export function RestoreButton({ label = 'Restore from a backup' }) {
  const store = useStore(), sync = useSync(), [found, set] = useState<ReturnType<typeof readBackup> | null>(null)
  const pick = (file?: File) => file && attempt(async () => set(readBackup(await file.text())))
  if (found) return <div class="confirm"><p>This backup has {count(found.state.clients.length, 'client')} and {count(found.state.appts.length, 'visit')}. Restoring it replaces everything on {sync.connected ? 'all your devices' : 'this device'}.</p>
    <div class="act"><Btn kind="danger" run={() => attempt(async () => { found.state.settings.calendar = store.state.settings.calendar; await store.restore(found); say('Backup restored'); go('/') })}>Replace with this backup</Btn><Btn onClick={() => set(null)}>Keep what I have</Btn></div></div>
  return <label class="btn plain">{label}<input class="hidden" type="file" accept=".json,application/json" onChange={e => { pick(e.currentTarget.files?.[0]); e.currentTarget.value = '' }} /></label>
}

export function Backup() {
  const s = useData(), store = useStore(), sync = useSync(), [copies, setCopies] = useState<string[]>([]), [undo, setUndo] = useState(false)
  const [asides, setAsides] = useState<Aside[]>([]), [sizes, setSizes] = useState<Record<string, number>>({})
  useEffect(() => { store.copies().then(async list => { setCopies(list); for (const d of list) { const n = (await store.get<State>('copy:' + d))?.clients.length ?? 0; setSizes(x => ({ ...x, [d]: n })) } }); store.get('undo').then(u => setUndo(!!u)); store.asides().then(setAsides) }, [])
  const addAside = (a: Aside, i: number) => attempt(async () => {
    for (const [id, data] of Object.entries(a.photos)) await store.savePhoto(id, data)
    const n = await store.update(d => addFrom(d, upgrade(a.state)))
    const list = (await store.asides()).map((x, k) => k === i ? { ...x, added: true } : x)
    await store.saveAsides(list); setAsides(list)
    const what = [n.clients && count(n.clients, 'client'), n.pets && count(n.pets, 'pet'), n.visits && count(n.visits, 'visit')].filter(Boolean).join(', ')
    say(what ? `Added ${what}` : 'Your shop already has them all')
  })
  const removeAside = (i: number) => attempt(async () => { const list = (await store.asides()).filter((_, n) => n !== i); await store.saveAsides(list); setAsides(list) })
  const save = () => attempt(async () => {
    let missing = 0
    for (const p of store.state.pets) if (p.photo && !(await sync.photo(p.photo))) missing++
    const now = new Date(), text = makeBackup(store.state, await store.photos(), now)
    if (!(await saveFile(`maisy-dae-backup-${dateOf(stamp(now))}.json`, 'application/json', text))) return
    await store.update(d => markBackedUp(d, now)); say(missing ? `Saved without ${count(missing, 'photo')} this device doesn't have. Connect to the internet and save again to include them.` : 'Check that the file saved', !!missing)
  })
  return <Page title="Backup" back="/settings" sub={s.settings.lastBackup ? `Last saved ${dateLabel(s.settings.lastBackup)}` : 'Not backed up yet'}>
    <p>{sync.connected ? "Your book is on every connected device and, locked, on your shop's server. A backup file protects you if something is deleted by mistake everywhere." : "Your clients and appointments exist only on this device. If it's lost, broken or has its browser data cleared, a backup is the only way to get them back."}</p>
    <p>Save the file somewhere else, such as iCloud Drive, Google Drive or an email to yourself. It holds client phone numbers, so keep it private.</p>
    <Btn kind="main" class="wide" run={save}>Save a backup</Btn>
    <hr /><RestoreButton />
    {asides.map((a, i) => <section key={a.date + i}><h2>This device's earlier book</h2>
      <p>Before joining your shop on {dateLabel(a.date)}, this device had its own book with {count(a.state.clients.length, 'client')} and {count(a.state.appts.length, 'visit')}. You can add any that your shop doesn't have. Nothing in your shop is changed or removed.</p>
      <div class="act">{a.added ? <p><b>Added to your shop.</b></p> : <Btn run={() => addAside(a, i)}>Add them to my shop</Btn>}<Btn run={() => attempt(() => saveFile(`before-joining-${a.date}.json`, 'application/json', makeBackup(a.state, a.photos, new Date())))}>Save as a file</Btn></div>
      <Confirm label="Remove it" question="Remove this earlier book from this device? Anything you haven't added or saved is lost." yes="Remove it" run={() => removeAside(i)} /></section>)}
    {undo && <><h2>Undo going back</h2><p>Puts things back to how they were just before you last went back to an earlier day or restored a backup.</p>
      <Confirm label="Undo going back" question="Changes made since then are lost." yes="Undo" run={() => attempt(async () => { await store.undoRestore(); say('Undone'); go('/') })} /></>}
    {copies.length > 0 && <><h2>Automatic copies</h2>
      <p class="hint">The app keeps one copy a day on this device for the last five days it was opened, in case of a mistake or a bad update.</p>
      {copies.map(d => <Confirm key={d} label={`Go back to ${dateLabel(d)}`} question={`Put ${sync.connected ? 'all your devices' : 'this device'} back to how things were on ${dateLabel(d)}? ${sizes[d] === undefined ? '' : `That copy has ${count(sizes[d], 'client')}; you have ${s.clients.length} now. `}Changes since then are lost, but you can undo this afterwards.`} yes="Go back" run={() => attempt(async () => { await store.restoreCopy(d); say(`Back to ${dateLabel(d)}`); go('/') })} />)}</>}
  </Page>
}

export const startFresh = (store: ReturnType<typeof useStore>, keepSettings: boolean) => attempt(async () => {
  const fresh = emptyState()
  fresh.ready = true
  if (keepSettings) Object.assign(fresh, { settings: { ...store.state.settings, lastBackup: null }, services: store.state.services })
  await store.replace({ state: fresh, photos: {} }); go('/')
})
export const SampleBar = () => {
  const store = useStore(), mine = realClients(useData()).length
  return <div class="sample"><Confirm label="Clear it" question={`Remove the made-up clients? ${mine ? `The ${count(mine, 'client')} you added stay${mine === 1 ? 's' : ''}, and so do your` : 'Your'} settings and services${mine ? '.' : ' stay.'}`} yes="Clear sample data"
    run={() => attempt(async () => { await store.update(s => { Object.assign(s, clearSample(s)) }); go('/') })} /></div>
}
