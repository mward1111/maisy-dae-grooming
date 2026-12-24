import { Component, render, type ComponentChildren } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { sampleState } from '../logic/sample'
import { Problem } from '../logic/state'
import { textsToSend } from '../logic/texts'
import { openStore } from '../store'
import { ApptPage } from './appt'
import { Book } from './book'
import { ClientForm, ClientPage, Clients, PetForm, PetPage } from './clients'
import { attempt, Btn, clearError, Page, StoreContext, Toast, useData, useNow, useStore } from './pieces'
import { Alarm, Backup, needsInstall, RestoreButton, SampleBar, ServiceForm, Services, Settings, Shop, startFresh, Wording } from './settings'
import { Texts } from './texts'
import { Today } from './today'
import { Week } from './week'

/** The shop's dog, filled in by the build. */
declare const MAISY: string, ICON: string

function screen(path: string[], q: URLSearchParams) {
  const [a, b, c] = path, id = Number(b)
  switch (a) {
    case undefined: return <Today />
    case 'day': return <Today date={b} />
    case 'week': return <Week date={b} />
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
      case 'alarm': return <Alarm />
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
  Today: 'M5 5h14v15H5zM5 10h14M9 3v4M15 3v4M9 15l2 2 4-4', Week: 'M4 5h16v14H4zM9.3 5v14M14.6 5v14',
  Clients: 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 3.5-7 8-7s8 3 8 7', Texts: 'M4 5h16v11H10l-5 4v-4H4zM8 9h8M8 12h5',
  Settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
}
const MENU = [['Today', '', ['', 'day', 'book', 'appt']], ['Week', 'week', ['week']], ['Clients', 'clients', ['clients', 'client', 'pet']], ['Texts', 'texts', ['texts']], ['Settings', 'settings', ['settings', 'service']]] as const

function App() {
  const s = useData(), now = useNow(), [hash, set] = useState(location.hash)
  useEffect(() => { const f = () => { set(location.hash); scrollTo(0, 0); clearError() }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f) }, [])
  const waiting = s.ready ? textsToSend(s, now).length : 0
  useEffect(() => { (waiting ? navigator.setAppBadge?.(waiting) : navigator.clearAppBadge?.())?.catch(() => {}) }, [waiting])
  if (!s.ready) return <><Welcome /><Toast /></>
  const [p, query] = hash.replace(/^#\/?/, '').split('?'), path = p.split('/').filter(Boolean)
  return <div class="app">
    <nav class="menu" aria-label="Main"><img src={ICON} alt="" />{MENU.map(([name, to, on]) => <a href={`#/${to}`} aria-current={(on as readonly string[]).includes(path[0] ?? '') ? 'page' : undefined}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[name]} /></svg><span>{name}</span>{name === 'Texts' && waiting > 0 && <b class="count" aria-label={`${waiting} to send`}>{waiting}</b>}</a>)}</nav>
    <div class="body">
      {needsInstall() && <InstallNote />}
      {s.sample && <div class="sample-note"><span>Sample data</span><SampleBar /></div>}
      <Guard key={hash}>{<Route path={path} q={new URLSearchParams(query)} />}</Guard>
    </div>
    <Toast />
  </div>
}
const Route = ({ path, q }: { path: string[]; q: URLSearchParams }) => screen(path, q)

const InstallNote = () => <div class="install"><b>Add this to your home screen before entering clients</b>
  <p>Tap Share, then Add to Home Screen, and open it from there. Safari can delete a website's saved data after a week without use, and the home screen app keeps its own separate data.</p></div>

function Welcome() {
  const store = useStore()
  return <div class="welcome"><img class="maisy" src={MAISY} alt="" /><div class="welcome-in"><h1>Maisy Dae Grooming</h1>
    {needsInstall() && <InstallNote />}
    <p>Your appointment book, on this device. It works without internet and nothing is sent anywhere.</p>
    <Btn kind="main" class="wide" run={() => startFresh(store, false)}>Start my book</Btn>
    <Btn class="wide" run={() => attempt(() => store.replace({ state: sampleState(new Date()), photos: {} }))}>Look around with sample data</Btn>
    <RestoreButton label="I have a backup" /></div></div>
}

const root = document.getElementById('app')!
openStore().then(store => {
  navigator.storage?.persist?.().catch(() => {})
  render(<StoreContext.Provider value={store}><App /></StoreContext.Provider>, root)
}, e => { console.error(e); root.textContent = "This browser won't let the app save data, so it can't run here. Leave private browsing, or try Chrome or Safari." })

if (location.protocol.startsWith('http')) {
  navigator.serviceWorker?.register('sw.js').catch(e => console.error(e))
}
