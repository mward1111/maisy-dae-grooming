import { useState } from 'preact/hooks'
import { makeBackup, readBackup } from '../logic/backup'
import { dailyAlarm } from '../logic/ics'
import { dollars, emptyState, KINDS, markBackedUp, parseDollars, Problem, saveService, SIZES, WORDING, type Kind, type Size } from '../logic/state'
import { fillWording, PLACEHOLDERS, saveWording } from '../logic/texts'
import { dateLabel, dayName, dateOf, stamp, validTime } from '../logic/time'
import { SIZE_LABEL } from './clients'
import { Area, attempt, Btn, Check, Confirm, Field, go, KIND_LABEL, Page, say, useData, useStore } from './pieces'

export const needsInstall = () => /iPhone|iPad|iPod/.test(navigator.userAgent) && !matchMedia('(display-mode: standalone)').matches && !(navigator as any).standalone

/** Shares the file on phones, where downloads are easy to lose, and downloads it elsewhere. False if the person backed out. */
async function saveFile(name: string, type: string, text: string): Promise<boolean> {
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
  const s = useData()
  return <Page title="Settings">
    <ul class="list">{([['shop', 'Shop and hours', s.settings.shopName], ['services', 'Services, prices and times', `${s.services.filter(x => x.active).length} services`],
      ['wording', 'Text wording', 'What each text says'], ['alarm', 'Daily reminder', 'Have your phone remind you to check texts'],
      ['backup', 'Backup', s.settings.lastBackup ? `Last saved ${dateLabel(s.settings.lastBackup)}` : 'Not backed up yet']] as const).map(([p, t, d]) =>
      <li><a class="item" href={`#/settings/${p}`}><span><b>{t}</b><span>{d}</span></span></a></li>)}</ul>
  </Page>
}

export function Shop() {
  const s = useData(), store = useStore()
  const [f, set] = useState({ ...s.settings, capacity: String(s.settings.capacity), remindDays: String(s.settings.remindDays) })
  const save = () => attempt(async () => {
    const capacity = Number(f.capacity), remindDays = Number(f.remindDays)
    if (!f.shopName.trim()) throw new Problem('Enter the shop name.')
    if (!validTime(f.openTime) || !validTime(f.closeTime) || f.openTime >= f.closeTime) throw new Problem('Closing time must be after opening time.')
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 20) throw new Problem('Pets at once must be 1 to 20.')
    if (!Number.isInteger(remindDays) || remindDays < 1 || remindDays > 14) throw new Problem('Remind clients 1 to 14 days before.')
    await store.update(d => { Object.assign(d.settings, { shopName: f.shopName.trim(), openTime: f.openTime, closeTime: f.closeTime, closedDays: f.closedDays, capacity, remindDays }) })
    say('Saved'); go('/settings')
  })
  return <Page title="Shop and hours" back="/settings">
    <Field label="Shop name" hint="Used in every text." value={f.shopName} onText={v => set({ ...f, shopName: v })} />
    <div class="pair"><Field label="Opens" type="time" value={f.openTime} onText={v => set({ ...f, openTime: v })} /><Field label="Closes" type="time" value={f.closeTime} onText={v => set({ ...f, closeTime: v })} /></div>
    <fieldset><legend>Closed on</legend><div class="chips">{[0, 1, 2, 3, 4, 5, 6].map(n => <label class="chip"><input type="checkbox" checked={f.closedDays.includes(n)}
      onChange={() => set({ ...f, closedDays: f.closedDays.includes(n) ? f.closedDays.filter(x => x !== n) : [...f.closedDays, n] })} /><span>{dayName(n)}</span></label>)}</div></fieldset>
    <Field label="Pets at once" hint="How many appointments can overlap before a time counts as full." type="number" inputMode="numeric" min="1" max="20" value={f.capacity} onText={v => set({ ...f, capacity: v })} />
    <Field label="Remind clients this many days before" type="number" inputMode="numeric" min="1" max="14" value={f.remindDays} onText={v => set({ ...f, remindDays: v })} />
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
  const [f, set] = useState({
    name: x?.name ?? '', coatExtra: String(x?.coatExtra ?? 0), active: x?.active ?? true, taxable: x?.taxable ?? true,
    sizes: Object.fromEntries(SIZES.map(z => [z, { minutes: String(x?.sizes[z].minutes ?? 60), price: x ? dollars(x.sizes[z].price).slice(1) : '' }])) as Record<Size, { minutes: string; price: string }>,
  })
  const size = (z: Size, v: object) => set({ ...f, sizes: { ...f.sizes, [z]: { ...f.sizes[z], ...v } } })
  const whole = (v: string) => v.trim() ? Number(v) : NaN
  const save = () => attempt(async () => {
    const sizes = Object.fromEntries(SIZES.map(z => [z, { minutes: whole(f.sizes[z].minutes), price: parseDollars(f.sizes[z].price) ?? NaN }])) as any
    await store.update(d => saveService(d, { id, name: f.name, coatExtra: whole(f.coatExtra), active: f.active, taxable: f.taxable, sizes }))
    say('Saved'); go('/settings/services')
  })
  return <Page title={x ? x.name : 'New service'} back="/settings/services">
    <Field label="Service name" value={f.name} onText={v => set({ ...f, name: v })} />
    {SIZES.map(z => <fieldset key={z}><legend>{SIZE_LABEL[z]}</legend><div class="pair">
      <Field label="Price ($)" inputMode="decimal" value={f.sizes[z].price} onText={v => size(z, { price: v })} />
      <Field label="Minutes" type="number" inputMode="numeric" min="5" max="600" step="5" value={f.sizes[z].minutes} onText={v => size(z, { minutes: v })} /></div></fieldset>)}
    <Field label="Extra minutes for long, curly or double coats" type="number" inputMode="numeric" min="0" max="600" step="5" value={f.coatExtra} onText={v => set({ ...f, coatExtra: v })} />
    <Check label="Offer this service when booking" checked={f.active} onCheck={v => set({ ...f, active: v })} />
    <Btn kind="main" class="wide" run={save}>Save service</Btn>
  </Page>
}

export function Wording() {
  const s = useData(), store = useStore(), [f, set] = useState({ ...s.settings.wording })
  const sample = { client: 'Dana', pet: 'Bella', shop: s.settings.shopName, date: 'Tue Jan 12', time: '2:00 PM', confirm: 'Reply YES to confirm. ' }
  const save = () => attempt(async () => { await store.update(d => { for (const k of KINDS) saveWording(d, k, f[k]) }); say('Wording saved'); go('/settings') })
  return <Page title="Text wording" back="/settings">
    <p class="hint">The app fills in {PLACEHOLDERS.map(p => `{${p}}`).join(', ')}. {'{confirm}'} becomes “Reply YES to confirm.” and disappears once they have.</p>
    {KINDS.map((k: Kind) => <section class="note" key={k}><Area label={KIND_LABEL[k]} value={f[k]} onText={v => set({ ...f, [k]: v })} />
      <p class="wording">{fillWording(f[k], sample)}</p>{f[k] !== WORDING[k] && <Btn onClick={() => set({ ...f, [k]: WORDING[k] })}>Use the original</Btn>}</section>)}
    <Btn kind="main" class="wide" run={save}>Save wording</Btn>
  </Page>
}

export function Alarm() {
  const s = useData(), [time, set] = useState('08:30')
  const add = () => attempt(async () => {
    if (!validTime(time)) throw new Problem('Pick a time.')
    if (await saveFile('daily-texts.ics', 'text/calendar', dailyAlarm(s.settings.shopName, time, new Date()))) say('Open the file to add it to your calendar')
  })
  return <Page title="Daily reminder" back="/settings">
    <p>This app can't alert you while it's closed. Your phone's calendar can: this adds a daily event with an alert that reminds you to open the app and check for texts.</p>
    <Field label="Remind me at" type="time" value={time} onText={set} />
    <Btn kind="main" class="wide" run={add}>Add to my calendar</Btn>
    <p class="hint">To stop or change it, delete the event in your calendar. A repeating alarm in your clock app works too.</p>
  </Page>
}

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`
export function RestoreButton({ label = 'Restore from a backup' }) {
  const store = useStore(), [found, set] = useState<ReturnType<typeof readBackup> | null>(null)
  const pick = (file?: File) => file && attempt(async () => set(readBackup(await file.text())))
  if (found) return <div class="confirm"><p>This backup has {count(found.state.clients.length, 'client')} and {count(found.state.appts.length, 'visit')}. Restoring it replaces everything on this device now.</p>
    <div class="act"><Btn kind="danger" run={() => attempt(async () => { await store.replace(found); say('Backup restored'); go('/') })}>Replace with this backup</Btn><Btn onClick={() => set(null)}>Keep what I have</Btn></div></div>
  return <label class="btn plain">{label}<input class="hidden" type="file" accept=".json,application/json" onChange={e => { pick(e.currentTarget.files?.[0]); e.currentTarget.value = '' }} /></label>
}

export function Backup() {
  const s = useData(), store = useStore()
  const save = () => attempt(async () => {
    const now = new Date(), text = makeBackup(store.state, await store.photos(), now)
    if (!(await saveFile(`maisy-dae-backup-${dateOf(stamp(now))}.json`, 'application/json', text))) return
    await store.update(d => markBackedUp(d, now)); say('Check that the file saved')
  })
  return <Page title="Backup" back="/settings" sub={s.settings.lastBackup ? `Last saved ${dateLabel(s.settings.lastBackup)}` : 'Not backed up yet'}>
    <p>Your clients and appointments exist only on this device. If it's lost, broken or has its browser data cleared, a backup is the only way to get them back.</p>
    <p>Save the file somewhere else, such as iCloud Drive, Google Drive or an email to yourself. It holds client phone numbers, so keep it private.</p>
    <Btn kind="main" class="wide" run={save}>Save a backup</Btn>
    <hr /><RestoreButton />
  </Page>
}

export const startFresh = (store: ReturnType<typeof useStore>, keepSettings: boolean) => attempt(async () => {
  const fresh = emptyState()
  fresh.ready = true
  if (keepSettings) Object.assign(fresh, { settings: { ...store.state.settings, lastBackup: null }, services: store.state.services })
  await store.replace({ state: fresh, photos: {} }); go('/')
})
export const SampleBar = () => {
  const store = useStore()
  return <div class="sample"><Confirm label="Clear it" question="Remove the made-up clients and start with an empty book? Your settings and services stay." yes="Start fresh" run={() => startFresh(store, true)} /></div>
}
