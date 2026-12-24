import { Component, render, type ComponentChildren } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { realClients, sampleState } from '../logic/sample'
import { Problem } from '../logic/state'
import { dateOf, deviceZone, stamp } from '../logic/time'
import { openStore, type Store } from '../store'
import { createSync, type Sync } from '../sync'
import { ApptPage } from './appt'
import { Book } from './book'
import { ClientForm, ClientPage, Clients, PetForm, PetPage } from './clients'
import { attempt, Btn, clearError, Page, StoreContext, SyncContext, Toast, useData, useNow, useStore, useSync, useTexts } from './pieces'
import { Backup, needsInstall, RestoreButton, SampleBar, ServiceForm, Services, Settings, Shop, startFresh, Tax, Wording } from './settings'
import { Texts } from './texts'
import { Today } from './today'
import { Month, Week } from './calendar'
import { CalendarPage, Devices, JoinForm, Notifications, refreshPush } from './devices'

/** The shop's dog, filled in by the build. */
declare const MAISY: string, ICON: string
declare const SERVER: string, BUILD: string

function screen(path: string[], q: URLSearchParams) {
  const [a, b, c] = path, id = Number(b)
  switch (a) {
    case undefined: return <Today />
    case 'day': return <Today date={b} />
    case 'week': return <Week date={b} />
    case 'month': return <Month month={b} />
    case 'book': return <Book q={q} />
    case 'appt': return <ApptPage id={id} />
    case 'clients': return <Clients />
    case 'client': return b === 'new' ? <ClientForm q={q} /> : c === 'edit' ? <ClientForm id={id} q={q} /> : <ClientPage id={id} />
    case 'pet': return b === 'new' ? <PetForm q={q} /> : c === 'edit' ? <PetForm id={id} q={q} /> : <PetPage id={id} />
    case 'texts': return <Texts />
    case 'service': return b === 'new' ? <ServiceForm /> : <ServiceForm id={id} />
    case 'settings': switch (b) {
      case 'shop': return <Shop />
      case 'services': return <Services />
      case 'wording': return <Wording />
      case 'tax': return <Tax />
      case 'devices': return <Devices />
      case 'calendar': return <CalendarPage />
      case 'notifications': return <Notifications />
      case 'backup': return <Backup />
      default: return <Settings />
    }
  }
  throw new Problem("That page doesn't exist.")
}

/** Keeps the menu usable if one page fails, for example a link to a deleted client. */
class Guard extends Component<{ children: ComponentChildren }, { error?: Error }> {
  static getDerivedStateFromError = (error: Error) => ({ error })
  componentDidCatch(e: Error) { if (!(e instanceof Problem)) console.error(e) }
  render() {
    const { error } = this.state
    return error ? <Page title="Can't show this page"><p>{error instanceof Problem ? error.message : 'Something went wrong on this page. Your saved data is not affected.'}</p><a class="btn main" href="#/">Go to today</a></Page> : this.props.children
  }
}

const ICONS = {
  Today: 'M5 5h14v15H5zM5 10h14M9 3v4M15 3v4M9 15l2 2 4-4', Calendar: 'M4 5h16v14H4zM9.3 5v14M14.6 5v14',
  Clients: 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 3.5-7 8-7s8 3 8 7', Texts: 'M4 5h16v11H10l-5 4v-4H4zM8 9h8M8 12h5',
  Settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
}
const MENU = [['Today', '', ['', 'day', 'book', 'appt']], ['Calendar', 'week', ['week', 'month']], ['Clients', 'clients', ['clients', 'client', 'pet']], ['Texts', 'texts', ['texts']], ['Settings', 'settings', ['settings', 'service']]] as const

function App() {
  const s = useData(), now = useNow(), [hash, set] = useState(location.hash)
  useEffect(() => { const f = () => { set(location.hash); scrollTo(0, 0); clearError() }; addEventListener('hashchange', f)
    // The page may have changed between the first drawing and now.
    if (location.hash !== hash) f()
    return () => removeEventListener('hashchange', f) }, [])
  const texts = useTexts(now), waiting = s.ready ? texts.length : 0
  useEffect(() => { (waiting ? navigator.setAppBadge?.(waiting) : navigator.clearAppBadge?.())?.catch(() => {}) }, [waiting])
  if (!s.ready) return <><Welcome /><Toast /></>
  const [p, query] = hash.replace(/^#\/?/, '').split('?'), path = p.split('/').filter(Boolean)
  return <div class="app">
    <nav class="menu" aria-label="Main"><img src={ICON} alt="" />{MENU.map(([name, to, on]) => <a href={`#/${to}`} aria-current={(on as readonly string[]).includes(path[0] ?? '') ? 'page' : undefined}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[name]} /></svg><span>{name}</span>{name === 'Texts' && waiting > 0 && <b class="count" aria-label={`${waiting} to send`}>{waiting}</b>}</a>)}</nav>
    <div class="body">
      {needsInstall() && <InstallNote />}
      <Notices />
      {s.sample && <div class="sample-note"><span>Sample data</span><SampleBar /></div>}
      <Guard key={hash}>{<Route path={path} q={new URLSearchParams(query)} />}</Guard>
    </div>
    <Toast />
  </div>
}
const Route = ({ path, q }: { path: string[]; q: URLSearchParams }) => screen(path, q)

/** Things that stop the app working as expected until someone acts. */
function Notices() {
  const sync = useSync(), [stale, setStale] = useState(false)
  useEffect(() => {
    if (!location.protocol.startsWith('http')) return
    let last = 0
    const look = async () => {
      if (document.hidden || Date.now() - last < 15 * 60_000) return
      last = Date.now()
      try { setStale((await (await fetch('version.json', { cache: 'no-store' })).json()).build !== BUILD) } catch { /* offline */ }
    }
    look()
    document.addEventListener('visibilitychange', look)
    const t = setInterval(look, 60_000)
    return () => { document.removeEventListener('visibilitychange', look); clearInterval(t) }
  }, [])
  if (stale || sync.status.state === 'update') return <div class="notice"><span>A new version is ready. Your data stays as it is.</span><Btn kind="main" onClick={() => location.reload()}>Update</Btn></div>
  if (sync.status.state === 'signed-out') return <div class="notice"><span>This device was signed out, so it isn't getting changes.</span><a class="btn main" href="#/settings/devices">Join again</a></div>
  return null
}

/** Syncs after each change, when the app comes back into view, and every 30 seconds while it's open. */
function keepInStep(store: Store, sync: Sync) {
  let t: ReturnType<typeof setTimeout>
  const copy = () => { if (store.state.ready && realClients(store.state).length) store.keepCopy(dateOf(stamp(new Date()))).catch(e => console.warn('copy', e)) }
  store.checkCopies().then(copy)
  const { ready, sample, settings } = store.state
  if (ready && !sample && !settings.zone) store.update(s => { s.settings.zone ??= deviceZone() }).catch(e => console.warn('zone', e))
  const soon = (ms: number) => { clearTimeout(t); t = setTimeout(() => { if (sync.connected) sync.run() }, ms) }
  store.subscribe(() => soon(1000))
  addEventListener('online', () => soon(0))
  document.addEventListener('visibilitychange', () => { soon(0); copy() })
  setInterval(() => { if (!document.hidden) soon(0) }, 30_000)
  soon(0)
  refreshPush(store, sync).catch(e => console.warn('push', e))
}

const InstallNote = () => <div class="install"><b>Add this to your home screen before entering clients</b>
  <p>Tap Share, then Add to Home Screen, and open it from there. Safari can delete a website's saved data after a week without use, and the home screen app keeps its own separate data.</p></div>

function Welcome() {
  const store = useStore(), [joining, setJoining] = useState(false)
  return <div class="welcome"><img class="maisy" src={MAISY} alt="" /><div class="welcome-in"><h1>Maisy Dae Grooming</h1>
    {needsInstall() && <InstallNote />}
    <p>Your appointment book, on this device. It works without internet.</p>
    <Btn kind="main" class="wide" run={() => startFresh(store, false)}>Start my book</Btn>
    {SERVER && (joining ? <JoinForm /> : <Btn class="wide" onClick={() => setJoining(true)}>Join my shop from another device</Btn>)}
    <Btn class="wide" run={() => attempt(() => store.replace({ state: sampleState(new Date()), photos: {} }))}>Look around with sample data</Btn>
    <RestoreButton label="I have a backup" /></div></div>
}

const root = document.getElementById('app')!
openStore().then(async store => {
  const sync = await createSync(store, SERVER)
  navigator.storage?.persist?.().catch(() => {})
  render(<StoreContext.Provider value={store}><SyncContext.Provider value={sync}><App /></SyncContext.Provider></StoreContext.Provider>, root)
  keepInStep(store, sync)
}).catch(e => { console.error(e); root.textContent = e instanceof Problem ? e.message : "This browser won't let the app save data, so it can't run here. Leave private browsing, or try Chrome or Safari." })

if (location.protocol.startsWith('http')) {
  navigator.serviceWorker?.register('sw.js').catch(e => console.error(e))
  // Browsers can put off looking for a new background script; ask now.
  navigator.serviceWorker?.ready.then(r => r.update()).catch(() => {})
  // A tapped notification opens its page in the app that's already open.
  navigator.serviceWorker?.addEventListener('message', e => { if (typeof e.data?.go === 'string' && e.data.go.startsWith('#/')) location.hash = e.data.go })
}
