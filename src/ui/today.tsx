import { apptsOn, canChange, doubleBooked, setStatus, warnings } from '../logic/booking'
import type { Warning } from '../logic/booking'
import { dollars, fullName, getClient, getPet, serviceNames, type Appt } from '../logic/state'
import { logText, textLink, writeText } from '../logic/texts'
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
    <ol class="day">{list.map(a => <Row key={a.id} a={a} now={now} />)}</ol>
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

/** The usual next step for an appointment. "Ready" also opens the pickup text. */
export function NextStep({ a, now }: { a: Appt; now: Date }) {
  const s = useData(), store = useStore(), texts = useTexts(now)
  const set = (to: Appt['status']) => attempt(() => store.update(d => setStatus(d, a.id, to, new Date())))
  const isToday = dateOf(a.start) <= dateOf(stamp(now))
  if (a.status === 'unconfirmed') return <div class="act">
    {isToday && <Btn kind="main" run={() => set('checked_in')}>Check in</Btn>}
    <Btn kind={isToday ? 'plain' : 'main'} run={() => set('confirmed')}>They confirmed</Btn></div>
  if (a.status === 'confirmed') return isToday ? <div class="act"><Btn kind="main" run={() => set('checked_in')}>Check in</Btn></div> : null
  if (a.status === 'checked_in') {
    const pet = getPet(s, a.petId), client = getClient(s, pet.clientId), body = writeText(s, 'ready', pet.id, a), key = `ready:${a.id}`
    if (client.prefersCall || s.texts.some(t => t.key === key)) return <div class="act"><Btn kind="main" run={() => set('ready')}>Ready</Btn></div>
    return <div class="act"><a class="btn main" href={textLink(client.phone, body)} onClick={() => attempt(() => store.update(d => {
      if (canChange(a.status, 'ready')) setStatus(d, a.id, 'ready', new Date())
      logText(d, { key, kind: 'ready', client, pet, appt: a, body, by: 'text', opened: true }, 'opened', new Date())
    }))}>Ready, text {client.firstName}</a></div>
  }
  if (a.status === 'ready') {
    const t = texts.find(t => t.appt?.id === a.id)
    return <>{t && <TextAction item={t} />}<div class="act"><Btn kind={t ? 'plain' : 'main'} run={() => set('done')}>Picked up</Btn></div></>
  }
  return null
}

function BackupNudge({ now }: { now: Date }) {
  const s = useData(), sync = useSync(), last = s.settings.lastBackup
  if (sync.connected || !realClients(s).length || (last && daysBetween(last, stamp(now)) < 7)) return null
  return <a class="banner" href="#/settings/backup"><b>{last ? `Last backup: ${dateLabel(last)}` : 'No backup yet'}</b><span>Back up</span></a>
}
