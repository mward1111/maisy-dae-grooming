import { useId, useState } from 'preact/hooks'
import { blockEnd, canChange, canMove, doubleBooked, move, moveTogether, openTimes, setStatus, setStatusAll, taxFor, together, warnings } from '../logic/booking'
import { dollars, formatPhone, fullName, getAppt, getClient, getPet, parseDollars, petNames, Problem, serviceNames, type Appt } from '../logic/state'
import { addDays, dateLabel, dateOf, lengthLabel, stamp, timeLabel, timeOf } from '../logic/time'
import { apptLink, Area, attempt, Avatar, Btn, Check, Confirm, Field, KIND_LABEL, Page, say, STATUS, Tag, TextAction, useData, useNow, useStore, useTexts, Warn } from './pieces'
import { cancelLater, laterIn, moveLater, planMove, seriesOf } from '../logic/series'
import { clashWarning, NextStep } from './today'

const BACK: Partial<Record<Appt['status'], [Appt['status'], string]>> = {
  confirmed: ['unconfirmed', 'Undo confirmed'], checked_in: ['confirmed', 'Undo check in'], ready: ['checked_in', 'Undo ready'],
  done: ['ready', 'Undo picked up'], no_show: ['unconfirmed', 'Undo no-show'],
}

export function ApptPage({ id }: { id: number }) {
  const s = useData(), store = useStore(), now = useNow(), texts = useTexts(now)
  const a = getAppt(s, id), pet = getPet(s, a.petId), client = getClient(s, pet.clientId)
  const text = a.status === 'ready' ? undefined : texts.find(t => t.appt?.id === a.id || (t.told && t.told[a.id] !== undefined))
  const set = (to: Appt['status']) => attempt(() => store.update(d => setStatus(d, a.id, to, new Date())))
  const visits = seriesOf(s, a), later = laterIn(s, a), more = later.length > 1 && a.series
  const family = together(s, a), mates = family.filter(x => x !== a), coming = [a, ...mates.filter(canMove)], all = petNames(coming.map(x => getPet(s, x.petId)))
  const [scope, setScope] = useState<Scope>('one'), [who, setWho] = useState<Who>('all'), whole = who === 'all' && coming.length > 1, named = whole ? all : pet.name, [tell, setTell] = useState(true), [saves, setSaves] = useState(0), back = BACK[a.status]
  return <Page title={pet.name} back={`/day/${dateOf(a.start)}`} sub={`${dateLabel(a.start)}, ${timeLabel(a.start)} to ${timeLabel(blockEnd(s, a))}`} action={<Tag status={a.status} />}>
    <Warn items={[...clashWarning(doubleBooked(s, a)), ...warnings(pet, dateOf(a.start))]} />
    {text && <section class="note"><h2>{KIND_LABEL[text.kind]} {text.by}</h2><p class="wording">{text.body}</p><TextAction item={text} /></section>}
    <NextStep a={a} now={now} />
    {mates.length > 0 && <p class="mates">Coming with {mates.map((m, i) => <>{i > 0 && ', '}<a href={apptLink(m)}>{getPet(s, m.petId).name}</a></>)}</p>}
    {a.series && visits.length > 1 && <details class="repeats"><summary>{visits.includes(a) ? `Visit ${visits.indexOf(a) + 1} of ${visits.length} in a repeating booking` : 'Part of a repeating booking'}</summary>
      <ul class="list">{visits.map(v => <li key={v.id}><a class="item" href={apptLink(v)} aria-current={v === a ? 'true' : undefined}><span><b>{dateLabel(v.start)}, {v.start.slice(0, 4)} at {timeLabel(v.start)}</b><span>{STATUS[v.status]}{v === a && '. This visit'}</span></span></a></li>)}</ul></details>}
    <dl>
      <div><dt>Services</dt><dd>{serviceNames(s, a.serviceIds)}</dd></div>
      <div><dt>Length and price</dt><dd>{lengthLabel(a.minutes)}, {dollars(a.price)}{a.tax > 0 && ` + ${dollars(a.tax)} tax = ${dollars(a.price + a.tax)}`}</dd></div>
      <div><dt>Client</dt><dd><a href={`#/client/${client.id}`}>{fullName(client)}</a>, <a href={`tel:${client.phone}`}>{formatPhone(client.phone)}</a></dd></div>
      <div><dt>Pet</dt><dd class="who-line"><Avatar pet={pet} /><a href={`#/pet/${pet.id}`}>{pet.name}'s page</a></dd></div>
      {pet.notes && <div><dt>About {pet.name}</dt><dd>{pet.notes}</dd></div>}
    </dl>
    <Details a={a} key={`${a.id}/${saves}`} saved={() => setSaves(saves + 1)} />
    {canMove(a) && <Move a={a} key={a.start + a.minutes} now={now} />}
    <div class="act">
      {(a.status === 'done' || a.status === 'ready') && pet.active && <a class="btn plain" href={`#/book?pets=${[a, ...mates].map(x => x.petId).join()}&date=${addDays(dateOf(a.start), pet.rebookWeeks * 7)}&time=${timeOf(a.start)}`}>Book next visit</a>}
      {canChange(a.status, 'no_show') && a.start <= stamp(now) && <Btn run={() => set('no_show')}>No-show</Btn>}
      {back && <Btn run={() => set(back[0])}>{back[1]}</Btn>}
    </div>
    {canChange(a.status, 'cancelled') && <Confirm label="Cancel appointment" question={`Cancel ${named} on ${dateLabel(a.start)}${scope === 'later' && more ? ` and the ${later.length - 1} after it` : ''}? This can't be undone.`}
      yes={scope === 'later' && more ? `Cancel ${later.length} appointments` : 'Cancel appointment'} run={() => attempt(async () => {
        if (scope === 'later' && more) { const n = await store.update(d => cancelLater(d, a.id, new Date(), tell, whole)); say(`Cancelled ${n} appointments`) }
        else await store.update(d => setStatusAll(d, (whole ? coming : [a]).map(x => x.id), 'cancelled', new Date(), tell))
      })}>
      {coming.length > 1 && <WhoPick all={all} one={pet.name} value={who} onPick={setWho} />}
      {more && <ScopePick n={later.length} value={scope} onPick={setScope} />}
      <Check label={`Then let ${client.firstName} know`} checked={tell} onCheck={setTell} /></Confirm>}
  </Page>
}

function Details({ a, saved }: { a: Appt; saved: () => void }) {
  const s = useData(), store = useStore(), pet = getPet(s, a.petId), taxed = s.settings.taxRate > 0 || a.tax > 0
  const [notes, setNotes] = useState(a.notes), [price, setPrice] = useState(dollars(a.price).slice(1)), [tax, setTax] = useState(dollars(a.tax).slice(1))
  const [opened] = useState({ notes: a.notes, price: a.price, tax: a.tax })
  const newPrice = (v: string) => { setPrice(v); const cents = parseDollars(v); if (cents !== null) setTax(dollars(taxFor(s, cents, a.serviceIds, pet.size)).slice(1)) }
  const save = () => attempt(async () => {
    const cents = parseDollars(price)
    if (cents === null) throw new Problem('Enter the price in dollars, like 65 or 65.50.')
    const taxCents = parseDollars(tax)
    if (taxCents === null) throw new Problem('Enter the tax in dollars, like 5 or 5.36.')
    await store.update(d => { const now = getAppt(d, a.id), was = opened
      if (notes.trim() !== was.notes) now.notes = notes.trim()
      if (cents !== was.price || taxCents !== was.tax) Object.assign(now, { price: cents, tax: taxCents }) })
    say('Saved'); saved()
  })
  return <details open={!!a.notes}><summary>Notes and price</summary>
    <Area label="Notes for this visit" value={notes} onText={setNotes} /><div class="pair"><Field label="Price ($)" inputMode="decimal" value={price} onText={newPrice} />{taxed && <Field label="Tax ($)" inputMode="decimal" value={tax} onText={setTax} />}</div>
    <Btn run={save}>Save notes and price</Btn></details>
}

type Scope = 'one' | 'later'
type Who = 'all' | 'one'
const WhoPick = ({ all, one, value, onPick }: { all: string; one: string; value: Who; onPick: (v: Who) => void }) => { const group = useId(); return <fieldset><legend>Which pets?</legend><div class="chips">
  {([['all', all], ['one', `Just ${one}`]] as const).map(([v, t]) => <label class="chip" key={v}><input type="radio" name={group} checked={value === v} onChange={() => onPick(v)} /><span>{t}</span></label>)}</div></fieldset> }
const ScopePick = ({ n, value, onPick }: { n: number; value: Scope; onPick: (v: Scope) => void }) => { const group = useId(); return <fieldset><legend>Which visits?</legend><div class="chips">
  {([['one', 'Just this visit'], ['later', n === 2 ? 'This and the later one' : `This and all ${n - 1} later ones`]] as const).map(([v, t]) => <label class="chip" key={v}><input type="radio" name={group} checked={value === v} onChange={() => onPick(v)} /><span>{t}</span></label>)}</div></fieldset> }

function Move({ a, now }: { a: Appt; now: Date }) {
  const s = useData(), store = useStore(), pet = getPet(s, a.petId), client = getClient(s, pet.clientId), later = laterIn(s, a), more = !!a.series && later.length > 1
  const coming = [a, ...together(s, a).filter(x => x !== a && canMove(x))], family = coming.length > 1, names = petNames(coming.map(x => getPet(s, x.petId)))
  const [f, set] = useState({ date: dateOf(a.start), time: timeOf(a.start), minutes: String(a.minutes), tell: true }), [scope, setScope] = useState<Scope>('one'), all = more && scope === 'later'
  const [who, setWho] = useState<Who>('all'), whole = family && who === 'all', moving = whole ? coming : [a]
  const to = { date: f.date, time: f.time, minutes: f.minutes.trim() ? Number(f.minutes) : NaN }
  // Whatever moves too doesn't count as taken.
  const gone = new Set((all ? later : [a]).flatMap(x => whole ? together(s, x) : [x]).map(x => x.id))
  const times = openTimes(s, { petId: moving.map(x => x.petId), date: f.date, minutes: to.minutes + moving.slice(1).reduce((n, x) => n + x.minutes, 0), ignore: gone }, now)
  let plan: ReturnType<typeof planMove> | string = []
  if (all) try { plan = planMove(s, a.id, to, now, whole) } catch (e) { if (!(e instanceof Problem)) throw e; plan = e.message }
  const stay = typeof plan === 'string' ? 0 : plan.filter(v => v.problem).length
  const save = () => attempt(async () => {
    const before = a.start
    if (all) {
      const { moved, left } = await store.update(d => moveLater(d, a.id, { ...to, tell: f.tell }, new Date(), whole))
      say(left.length ? `Moved ${moved}. Still at the old time: ${left.map(dateLabel).join(', ')}` : `Moved ${moved} visits`, left.length > 0)
    } else {
      const b = await store.update(d => (whole ? moveTogether : move)(d, a.id, { ...to, tell: f.tell }, new Date()))
      say(b.start === before ? 'Saved' : `Moved to ${dateLabel(b.start)} at ${timeLabel(b.start)}`)
    }
    scrollTo(0, 0)
  })
  return <details><summary>Move or change length</summary>
    {family && <WhoPick all={names} one={pet.name} value={who} onPick={setWho} />}
    {more && <ScopePick n={later.length} value={scope} onPick={setScope} />}
    <div class="pair"><Field label="Day" type="date" value={f.date} onText={v => set({ ...f, date: v })} />
      <Field label={family ? `Minutes for ${pet.name}` : 'Minutes'} type="number" inputMode="numeric" min="5" max="600" step="5" value={f.minutes} onText={v => set({ ...f, minutes: v })} /></div>
    <fieldset><legend>Open times</legend><div class="chips">{times.map(t => <label class="chip" key={t}><input type="radio" name="move" checked={f.time === t} onChange={() => set({ ...f, time: t })} /><span>{timeLabel(t)}</span></label>)}</div>
      {!times.length && <p class="hint">No open times that fit. Try another day, or type a time below.</p>}</fieldset>
    <Field label="Or type a time" type="time" value={f.time} onText={v => set({ ...f, time: v })} />
    {all && (typeof plan === 'string' ? <p class="hint">{plan}</p> : <><p class="hint">Each moves by the same number of days.{stay > 0 && ' Those in red don\'t fit, so they stay where they are.'}</p>
      <ul class="plan">{plan.map(v => <li key={v.id}><b>{dateLabel(getAppt(s, v.id).start)} to {dateLabel(v.date)} at {timeLabel(v.time)}</b>{v.problem && <p class="bad">{v.problem}</p>}</li>)}</ul></>)}
    <Check label={`Let ${client.firstName} know the new ${all ? 'times' : 'time'}`} checked={f.tell} onCheck={v => set({ ...f, tell: v })} />
    <Btn kind="main" run={save}>{all ? 'Save new times' : 'Save new time'}</Btn></details>
}
