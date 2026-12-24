import { apptsOn, blockEnd, canChange, canMove, doubleBooked, setStatus, setStatusAll, together, warnings } from '../logic/booking'
import type { Warning } from '../logic/booking'
import { dollars, fullName, getClient, getPet, petNames, serviceNames, type Appt, type State } from '../logic/state'
import { logText, readyText, textLink } from '../logic/texts'
import { realClients } from '../logic/sample'
import { addDays, dateLabel, dateOf, daysBetween, lengthLabel, stamp, timeLabel, validDate, weekday } from '../logic/time'
import { apptLink, attempt, Avatar, Btn, Empty, Page, Tag, TextAction, useData, useNow, useStore, useSync, useTexts, Warn } from './pieces'

const dayWord = (date: string, today: string) => ({ '-1': 'Yesterday', 0: 'Today', 1: 'Tomorrow' })[daysBetween(today, date)] ?? dateLabel(date)

export function Today({ date }: { date?: string }) {
  const s = useData(), now = useNow(), today = dateOf(stamp(now))
  const day = date && validDate(date) ? date : today
  const list = apptsOn(s, day), live = list.filter(a => a.status !== 'cancelled' && a.status !== 'no_show')
  const waiting = useTexts(now).length, word = dayWord(day, today), tax = live.reduce((n, a) => n + a.tax, 0)
  return <Page title={word} sub={<>{word !== dateLabel(day) && <>{dateLabel(day)}. </>}{live.length ? `${live.length} ${live.length === 1 ? 'pet' : 'pets'}, ${dollars(live.reduce((n, a) => n + a.price, 0))}${tax ? ` + ${dollars(tax)} tax` : ''}` : 'Nothing booked'}</>}
    action={<a class="btn main" href={`#/book?date=${day < today ? today : day}`}>Book</a>}>
    <nav class="days" aria-label="Change day">
      <a class="btn plain" href={`#/day/${addDays(day, -1)}`}>Previous day</a>
      {day !== today && <a class="btn plain" href="#/">Today</a>}
      <a class="btn plain" href={`#/day/${addDays(day, 1)}`}>Next day</a>
    </nav>
    <BackupNudge now={now} />
    {waiting > 0 && <a class="banner tan" href="#/texts"><b>{waiting} {waiting === 1 ? 'text' : 'texts'} to send</b><span>Open</span></a>}
    {!list.length && <Empty title={s.settings.closedDays.includes(weekday(day)) ? 'Usually closed' : 'No appointments'}>
      <p>{s.settings.closedDays.includes(weekday(day)) ? 'You can still book this day by typing a time.' : 'Book a pet to fill the day.'}</p></Empty>}
    <ol class="day">{list.map(a => { const all = together(s, a); return all.length < 2 ? <Row key={a.id} a={a} now={now} /> : all[0] === a && <FamilyRow key={a.family} all={all} now={now} /> })}</ol>
  </Page>
}

export const clashWarning = (yes: boolean): Warning[] => yes ? [{ level: 'danger', text: 'Double-booked. Move one of these visits.' }] : []

function Row({ a, now }: { a: Appt; now: Date }) {
  const s = useData(), pet = getPet(s, a.petId), client = getClient(s, pet.clientId)
  return <li class={`row ${a.status}`}>
    <time dateTime={a.start}>{timeLabel(a.start)}</time>
    <a class="who" href={apptLink(a)}>
      <Avatar pet={pet} />
      <span><b>{pet.name}</b><span class="what">{serviceNames(s, a.serviceIds)}, {lengthLabel(a.minutes)}</span><span class="owner">{fullName(client)}</span></span>
    </a>
    <Tag status={a.status} />
    <Warn items={[...clashWarning(doubleBooked(s, a)), ...warnings(pet, dateOf(a.start)).filter(w => w.level === 'danger')]} />
    <NextStep a={a} now={now} />
  </li>
}

/** Pets that come together share one place in the day, and its buttons act for all of them. */
function FamilyRow({ all, now }: { all: Appt[]; now: Date }) {
  const s = useData(), [a] = all, list = byName(s, all), client = getClient(s, getPet(s, a.petId).clientId), alike = all.every(x => x.status === a.status)
  return <li class={`row family ${alike ? a.status : ''}`}>
    <time dateTime={a.start}>{timeLabel(a.start)}</time>
    {alike && <Tag status={a.status} />}
    <div class="members">{list.map(x => { const pet = getPet(s, x.petId); return <div key={x.id}><a class="who" href={apptLink(x)}><Avatar pet={pet} />
      <span><b>{pet.name}</b><span class="what">{serviceNames(s, x.serviceIds)}, {lengthLabel(x.minutes)}</span></span></a>{!alike && <Tag status={x.status} />}
      <Warn items={warnings(pet, dateOf(x.start)).filter(w => w.level === 'danger')} /></div> })}
      <span class="owner">{fullName(client)}, until {timeLabel(blockEnd(s, a))}</span></div>
    <Warn items={clashWarning(doubleBooked(s, a))} />
    <NextStep a={a} now={now} />
  </li>
}
const byName = (s: State, all: Appt[]) => [...all].sort((x, y) => getPet(s, x.petId).name.localeCompare(getPet(s, y.petId).name))

/** The usual next step for an appointment, and for the pets coming with it. "Ready" also opens the pickup text. */
export function NextStep({ a, now }: { a: Appt; now: Date }) {
  const s = useData(), store = useStore(), texts = useTexts(now), all = byName(s, together(s, a)), several = all.length > 1
  const set = (list: Appt[], to: Appt['status']) => attempt(() => store.update(d => setStatusAll(d, list.map(x => x.id), to, new Date())))
  const isToday = dateOf(a.start) <= dateOf(stamp(now)), nameOf = (x: Appt) => getPet(s, x.petId).name
  /** Says who, unless it's simply everyone. */
  const who = (list: Appt[]) => !several ? '' : list.length < all.length ? ` ${petNames(list.map(x => getPet(s, x.petId)))}` : all.length === 2 ? ' both' : ` all ${all.length}`
  const waiting = all.filter(canMove), asked = all.filter(x => x.status === 'unconfirmed'), here = all.filter(x => x.status === 'checked_in'), ready = all.filter(x => x.status === 'ready')
  const client = getClient(s, getPet(s, a.petId).clientId)
  const out = []
  if (waiting.length && (isToday || asked.length)) out.push(<div class="act" key="in">
    {isToday && <Btn kind="main" run={() => set(waiting, 'checked_in')}>Check in{who(waiting)}</Btn>}
    {asked.length > 0 && <Btn kind={isToday ? 'plain' : 'main'} run={() => set(asked, 'confirmed')}>They confirmed</Btn>}</div>)
  if (here.length > 1) out.push(<div class="act" key="here">{here.map(x => <Btn key={x.id} run={() => set([x], 'ready')}>{nameOf(x)} is ready</Btn>)}</div>)
  if (here.length === 1) {
    // The last one done: everyone who is ready goes in the same pickup text.
    const [x] = here, { key, body } = readyText(s, [...ready, x]), label = several ? `${nameOf(x)} is ready` : 'Ready'
    out.push(<div class="act" key="last">{client.prefersCall || s.texts.some(t => t.key === key) ? <Btn kind="main" run={() => set([x], 'ready')}>{label}</Btn>
      : <a class="btn main" href={textLink(client.phone, body)} onClick={() => attempt(() => store.update(d => {
        if (canChange(x.status, 'ready')) setStatus(d, x.id, 'ready', new Date())
        const pets = [...ready, x].map(y => getPet(s, y.petId))
        logText(d, { key, kind: 'ready', client, pet: pets[0], pets, appt: x, body, by: 'text', opened: true }, 'opened', new Date())
      }))}>{label}, text {client.firstName}</a>}</div>)
  }
  if (ready.length) {
    const t = texts.find(t => t.kind === 'ready' && ready.some(x => x.id === t.appt?.id))
    out.push(<div key="ready">{t && <TextAction item={t} />}<div class="act"><Btn kind={t || here.length ? 'plain' : 'main'} run={() => set(ready, 'done')}>Picked up{ready.length < all.length ? who(ready) : ''}</Btn></div></div>)
  }
  return out.length ? <>{out}</> : null
}

function BackupNudge({ now }: { now: Date }) {
  const s = useData(), sync = useSync(), last = s.settings.lastBackup
  if (sync.connected || !realClients(s).length || (last && daysBetween(last, stamp(now)) < 7)) return null
  return <a class="banner" href="#/settings/backup"><b>{last ? `Last backup: ${dateLabel(last)}` : 'No backup yet'}</b><span>Back up</span></a>
}
