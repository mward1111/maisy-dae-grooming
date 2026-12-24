import { useEffect, useState } from 'preact/hooks'
import type { Device, Sync } from '../sync'
import { dailyAlarm } from '../logic/ics'
import { shortDate, stamp, timeLabel, validTime } from '../logic/time'
import { Problem } from '../logic/state'
import { realClients } from '../logic/sample'
import type { Store } from '../store'
import { attempt, Btn, Check, Confirm, Field, go, Page, Pick, say, useData, useStore, useSync } from './pieces'
import { needsInstall, saveFile } from './settings'

declare const SERVER: string

export const STATE_WORDS = {
  off: 'Only this device', syncing: 'Syncing', ok: 'Up to date', offline: "Offline. Changes will sync when you're back online",
  'signed-out': 'This device was signed out', update: 'Update the app to keep syncing',
}
const thisDevice = () => /iPhone/.test(navigator.userAgent) ? 'iPhone' : /iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) ? 'iPad'
  : /Android/.test(navigator.userAgent) ? 'Android phone' : /Mac/.test(navigator.userAgent) ? 'Mac' : /Windows/.test(navigator.userAgent) ? 'Windows computer' : 'Computer'

export function JoinForm() {
  const sync = useSync(), store = useStore(), s = useData(), [f, set] = useState({ password: '', name: thisDevice(), show: false }), [back, setBack] = useState(false), mine = realClients(s).length
  useEffect(() => { sync.returning().then(setBack) }, [])
  return <>
    <Field secret label="Shop password" type={f.show ? 'text' : 'password'} value={f.password} onText={v => set({ ...f, password: v })} />
    <Check label="Show password" checked={f.show} onCheck={v => set({ ...f, show: v })} />
    <Field label="Name for this device" value={f.name} onText={v => set({ ...f, name: v })} />
    {back ? <p class="banner">If this is the shop this device was in before, what you added or changed here since then is added to it. Anything you deleted here comes back.</p> : mine > 0 && <p class="banner">This device's {mine === 1 ? 'client' : `${mine} clients`} will be replaced by your shop's. They're kept in Settings, Backup, where you can add them to the shop.</p>}
    <Btn kind="main" class="wide" run={() => attempt(async () => { await sync.join(f.password, f.name); refreshPush(store, sync).catch(() => {}); say("Connected. This device has your shop's book."); go('/') })}>Join my shop</Btn>
  </>
}
function SetupForm() {
  const sync = useSync(), store = useStore(), s = useData(), [f, set] = useState({ code: '', password: '', again: '', name: thisDevice(), show: false })
  if (s.sample) return <p>Clear the sample data first, using the button at the top. Then set up your shop here.</p>
  const type = f.show ? 'text' : 'password'
  return <>
    <p>Use the device that has your real clients. Its book becomes the shop's.</p>
    <Field label="Setup code" value={f.code} onText={v => set({ ...f, code: v })} />
    <Field secret label="Choose a shop password" type={type} hint="At least 10 characters. A few random words work well. You'll type it once on each device." value={f.password} onText={v => set({ ...f, password: v })} />
    <Field secret label="Type it again" type={type} value={f.again} onText={v => set({ ...f, again: v })} />
    <Check label="Show password" checked={f.show} onCheck={v => set({ ...f, show: v })} />
    <Field label="Name for this device" value={f.name} onText={v => set({ ...f, name: v })} />
    <p><b>Write the password down.</b> It locks your client list, so nobody can look it up for you.</p>
    <Btn kind="main" class="wide" run={() => attempt(async () => {
      if (f.password !== f.again) throw new Problem("The two passwords don't match.")
      await sync.setup(f.code, f.password, f.name); refreshPush(store, sync).catch(() => {}); say('Your shop is set up')
    })}>Set up my shop</Btn>
  </>
}

export function Devices() {
  const sync = useSync(), [list, setList] = useState<Device[]>(), [mode, setMode] = useState<'setup' | 'join'>(), [pw, setPw] = useState({ a: '', b: '' }), cal = useData().settings.calendar, [relink, setRelink] = useState(true)
  const load = () => attempt(async () => setList(await sync.devices()))
  useEffect(() => { if (sync.connected && navigator.onLine) load() }, [sync.connected])
  if (!SERVER) return <Page title="Devices" back="/settings"><p>Sharing between devices isn't switched on yet. The shop's free server has to be set up first.</p></Page>
  if (!sync.connected || sync.status.state === 'signed-out') return <Page title="Devices" back="/settings" sub={STATE_WORDS[sync.status.state]}>
    <p>See and change the same book on several phones, tablets and computers. It's free, and client details are locked with your password before they leave this device.</p>
    <div class="act"><Btn kind={mode === 'join' ? 'plain' : 'main'} aria-expanded={mode === 'setup'} onClick={() => setMode('setup')}>Set up my shop</Btn><Btn kind={mode === 'setup' ? 'plain' : 'main'} aria-expanded={mode === 'join'} onClick={() => setMode('join')}>Join my shop</Btn></div>
    {mode === 'setup' && <SetupForm />}{mode === 'join' && <JoinForm />}
  </Page>
  return <Page title="Devices" back="/settings" sub={STATE_WORDS[sync.status.state]} action={<Btn run={() => sync.run()}>Sync now</Btn>}>
    <ul class="queue">{list?.map(d => <li key={d.id}><div class="queue-head"><span><b>{d.name}{d.me && ' (this one)'}</b><span>Last used {shortDate(stamp(new Date(d.seen)))}{d.push ? '. Gets notifications' : ''}</span></span></div>
      {!d.me && <Confirm label="Sign out" question={`Sign out ${d.name}? It stops getting updates but keeps what it already has.`} yes="Sign out" run={() => attempt(async () => {
          await sync.removeDevice(d.id)
          if (cal && relink) { await sync.startCalendar(cal.people); say('Signed out. Add the new calendar link to your calendar app.') }
          await load()
        })}>{cal && <Check label="Make a new calendar link too, because this device has the current one" checked={relink} onCheck={setRelink} />}</Confirm>}</li>)}</ul>
    <p class="hint">To add a device, open the app there, go to Settings, Devices, and choose Join my shop.</p>
    <details><summary>Change the shop password</summary>
      <Field secret label="New password" type="password" value={pw.a} onText={v => setPw({ ...pw, a: v })} /><Field secret label="Type it again" type="password" value={pw.b} onText={v => setPw({ ...pw, b: v })} />
      <Btn run={() => attempt(async () => { if (pw.a !== pw.b) throw new Problem("The two passwords don't match."); await sync.changePassword(pw.a); setPw({ a: '', b: '' }); say('Password changed. Devices already connected stay connected.') })}>Change password</Btn></details>
    <hr />
    <Confirm label="Stop syncing this device" question="This device keeps its copy of the book, but stops sending and getting changes." yes="Stop syncing" run={() => attempt(() => sync.leave())} />
  </Page>
}

/** Phones sometimes replace a subscription; this keeps the server's copy current. */
export async function refreshPush(store: Store, sync: Sync) {
  if (!sync.connected || !(await store.get('push')) || !('Notification' in window) || Notification.permission !== 'granted') return
  await subscribe(store, sync)
}
async function subscribe(store: Store, sync: Sync) {
  const { key, on } = await sync.pushKey(), reg = await navigator.serviceWorker.ready
  const sub = await reg.pushManager.getSubscription() ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)) })
  if (!on || (await store.get('push')) !== sub.endpoint) { await sync.setPush(sub.toJSON()); await store.set('push', sub.endpoint) }
}

export function Notifications() {
  const s = useData(), store = useStore(), sync = useSync(), a = s.settings.alerts
  const can = 'Notification' in window && 'PushManager' in window && 'serviceWorker' in navigator
  const [on, setOn] = useState(false), [denied, setDenied] = useState(can && Notification.permission === 'denied')
  useEffect(() => { store.get('push').then(e => setOn(!!e && can && Notification.permission === 'granted')) }, [])
  const save = (v: Partial<typeof a>) => attempt(() => store.update(d => { Object.assign(d.settings.alerts, v) }))
  const turnOn = () => attempt(async () => {
    // Asked first: phones only allow the question straight after a tap.
    const answer = await Notification.requestPermission()
    setDenied(answer === 'denied')
    if (answer !== 'granted') throw new Problem('Notifications are blocked on this device.')
    await subscribe(store, sync); setOn(true); say('Notifications are on')
  })
  const turnOff = () => attempt(async () => {
    await sync.setPush(null)
    await (await (await navigator.serviceWorker.ready).pushManager.getSubscription())?.unsubscribe()
    await store.set('push', undefined); setOn(false); say('Notifications are off on this device')
  })
  return <Page title="Notifications" back="/settings">
    {needsInstall() ? <p>On iPhone and iPad, notifications only work from the home screen app. Tap Share, then Add to Home Screen, open it from there, and come back to this page.</p>
      : !can ? <p>This browser can't show notifications. Try Chrome, Edge or Safari.</p>
      : !sync.connected ? <><p>Your phone can alert you even when the app is closed. The alerts come from your shop's free server, so connect this device first.</p><a class="btn main" href="#/settings/devices">Connect this device</a></>
      : <>
        <h2>This device</h2>
        {denied ? <p>Notifications are blocked. On iPhone, open the Settings app, then Notifications, then Maisy Dae, and turn on Allow Notifications. Then come back here.</p> : null}
        <div class="act">{on ? <><Btn kind="main" run={() => attempt(async () => { await sync.testPush(); say('Sent. It should appear in a few seconds.') })}>Send a test</Btn><Btn run={turnOff}>Turn off</Btn></> : !denied && <Btn kind="main" run={turnOn}>Turn on notifications</Btn>}</div>
        <h2>What to notify about</h2>
        <Check label="Texts to send, each morning there are some" checked={a.texts} onCheck={v => save({ texts: v })} />
        {a.texts && <Field label="At" type="time" value={a.textsTime} onText={v => { if (validTime(v)) save({ textsTime: v }) }} />}
        <Pick label="Before each appointment" value={String(a.before)} options={[['0', 'No alert'], ['10', '10 minutes before'], ['15', '15 minutes before'], ['30', '30 minutes before'], ['60', '1 hour before']]} onPick={v => save({ before: Number(v) })} />
        <p class="hint">These choices apply to every device that has notifications on. They cover the next two weeks, so open the app at least that often.</p>
      </>}
    <hr /><Alarm />
  </Page>
}

export function CalendarPage() {
  const s = useData(), sync = useSync(), c = s.settings.calendar, link = sync.calendarLink(), [people, setPeople] = useState(c?.people ?? false)
  const start = (done: string) => attempt(async () => { await sync.startCalendar(people); say(done) })
  if (!sync.connected) return <Page title="Apple or Google Calendar" back="/settings"><p>Your appointments can appear in Apple Calendar or Google Calendar by themselves. The link comes from your shop's server, so connect this device first.</p><a class="btn main" href="#/settings/devices">Connect this device</a></Page>
  if (!link || !c) return <Page title="Apple or Google Calendar" back="/settings">
    <p>Show your appointments in Apple Calendar or Google Calendar. New, moved and cancelled visits update there by themselves. Changes made in the calendar don't come back here.</p>
    <Check label="Include client names and phone numbers" checked={people} onCheck={setPeople} />
    <p class="hint">Pet names and services are always included. Your calendar company can read whatever the calendar shows.</p>
    <Btn kind="main" class="wide" run={() => start('Your calendar link is ready')}>Make my calendar link</Btn></Page>
  const web = link.replace(/^https?:/, 'webcal:')
  return <Page title="Apple or Google Calendar" back="/settings" sub={c.people ? 'Shows pets, services, clients and phones' : 'Shows pets and services'}>
    {sync.calendarBroken && <p class="banner tan"><b>This link has stopped working. Make a new link below, then add it to your calendar again.</b></p>}
    <h2>Apple Calendar</h2>
    <p>On your iPhone, iPad or Mac, tap this and choose Subscribe.</p>
    <a class="btn main" href={web}>Add to Apple Calendar</a>
    <h2>Google Calendar</h2>
    <p>Do this once on a computer, signed in to Google. It then shows in the Google Calendar app on your phone too.</p>
    <a class="btn main" href={`https://calendar.google.com/calendar/r?cid=${encodeURIComponent(web)}`} target="_blank" rel="noopener">Add to Google Calendar</a>
    <p class="hint">Google decides how often to check for changes, and it can take up to a day. Apple is usually quicker. This app always has the latest times.</p>
    <h2>The link</h2>
    <p>Anyone with this link can see this calendar, so keep it private.</p>
    <Btn run={() => attempt(async () => { try { await navigator.clipboard.writeText(link) } catch { throw new Problem("Copying isn't allowed here. Press and hold the Apple button to copy the link.") } say('Link copied') })}>Copy link</Btn>
    <hr />
    <Confirm label="Make a new link" question="The old link stops working everywhere, and you'll need to add the calendar again." yes="Make a new link" run={() => start('New link made')}><Check label="Include client names and phone numbers" checked={people} onCheck={setPeople} /></Confirm>
    <div class="act"><Confirm label="Turn off" question="The link stops working. Calendar apps may show old visits until you remove the calendar there." yes="Turn off" run={() => attempt(async () => { await sync.stopCalendar(); say('Calendar link is off') })} /></div>
  </Page>
}

function Alarm() {
  const s = useData(), [time, set] = useState('08:30')
  const add = () => attempt(async () => {
    if (!validTime(time)) throw new Problem('Pick a time.')
    if (await saveFile('daily-texts.ics', 'text/calendar', dailyAlarm(s.settings.shopName, time, new Date()))) say('Open the file to add it to your calendar')
  })
  return <details><summary>Use a calendar reminder instead</summary>
    <p>This adds a daily event at {validTime(time) ? timeLabel(time) : 'your chosen time'} to your phone's calendar. It rings every day, whether or not there are texts to send.</p>
    <Field label="Remind me at" type="time" value={time} onText={set} /><Btn run={add}>Add to my calendar</Btn></details>
}
