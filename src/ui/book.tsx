import { useState } from 'preact/hooks'
import { openTimes, percent, problemAt, suggest, taxFor, warnings } from '../logic/booking'
import { bookSeries, planSeries, type Visit } from '../logic/series'
import { dollars, fullName, getClient, parseDollars, Problem, searchClients, type Pet, type State } from '../logic/state'
import { addDays, dateLabel, dateOf, stamp, timeLabel, validDate, validTime, weekday } from '../logic/time'
import { attempt, Area, Avatar, Btn, Check, Field, go, Page, say, useData, useNow, useStore, Warn } from './pieces'

const petIn = (s: State, id: unknown) => s.pets.find(p => p.id === Number(id) && p.active)
/** What this pet usually has: its saved usual, otherwise its last finished visit. */
const usualServices = (s: State, pet?: Pet) => {
  const last = s.appts.filter(a => a.petId === pet?.id && a.status === 'done').sort((a, b) => b.start.localeCompare(a.start))[0]
  return (pet?.usual?.serviceIds ?? last?.serviceIds ?? []).filter(id => s.services.some(x => x.id === id && x.active))
}
const FROM = { usual: 'Saved usual for', 'last visit': 'Based on the last visit for', preset: 'Shop preset for' }

export function Book({ q }: { q: URLSearchParams }) {
  const s = useData(), store = useStore(), now = useNow(), today = dateOf(stamp(now))
  const first = petIn(s, q.get('pet')), asked = q.get('date')
  const guess = (pet: Pet | undefined, ids: number[]) => {
    if (!pet || !ids.length) return { minutes: '', price: '', from: null }
    const g = suggest(s, pet.id, ids)
    return { minutes: String(g.minutes), price: dollars(g.price).slice(1), from: g.from }
  }
  const [f, set] = useState(() => {
    const ids = usualServices(s, first)
    return { petId: first?.id ?? 0, ids, ...guess(first, ids), date: asked && validDate(asked) ? asked : today, time: q.get('time') ?? '', notes: '', saveUsual: false, tell: true, tax: null as string | null,
      repeat: false, every: String(first?.rebookWeeks ?? 6), count: '6' }
  })
  const [find, setFind] = useState(''), [edits, setEdits] = useState<Record<number, { date?: string; time?: string; skip?: boolean }>>({}), [open, setOpen] = useState<number>()
  const pet = petIn(s, f.petId), client = pet && getClient(s, pet.clientId)
  const choose = (p: Pet | undefined) => { setEdits({}); setOpen(undefined); const ids = usualServices(s, p); set({ ...f, petId: p?.id ?? 0, ids, ...guess(p, ids), tax: null, every: String(p?.rebookWeeks ?? 6) }) }
  const toggle = (id: number) => { const ids = f.ids.includes(id) ? f.ids.filter(x => x !== id) : [...f.ids, id]; set({ ...f, ids, ...guess(pet, ids), tax: null }) }
  const cents = parseDollars(f.price), { taxRate } = s.settings
  const autoTax = pet && cents !== null ? taxFor(s, cents, f.ids, pet.size) : 0, tax = f.tax ?? dollars(autoTax).slice(1), taxCents = parseDollars(tax)
  const minutes = Number(f.minutes), times = pet && minutes ? openTimes(s, { petId: pet.id, date: f.date, minutes }, now) : []

  const every = f.every.trim() ? Number(f.every) : NaN, total = f.count.trim() ? Number(f.count) : NaN
  const length = Number.isInteger(minutes) && minutes >= 5 && minutes <= 600 ? minutes : 60
  let plan: (Visit & { n: number; skip?: boolean })[] | string = []
  if (f.repeat && pet) try {
    plan = planSeries(s, { petId: pet.id, date: f.date, time: f.time, minutes: length, every, count: total }).map((v, n) => {
      const e = edits[n]
      if (!e) return { ...v, n }
      const date = e.date ?? v.date, time = e.time ?? v.time, ok = validDate(date) && validTime(time)
      return { date, time, n, skip: e.skip, problem: !ok ? 'Pick a day and time.' : date < today ? 'That day has already passed.' : problemAt(s, pet.id, `${date}T${time}`, length) }
    })
  } catch (e) { if (!(e instanceof Problem)) throw e; plan = e.message }
  const kept = typeof plan === 'string' ? [] : plan.filter(v => !v.skip), edit = (n: number, e: object) => setEdits({ ...edits, [n]: { ...edits[n], ...e } })
  const again = (v: object) => { set({ ...f, ...v }); setEdits({}); setOpen(undefined) }

  const save = () => attempt(async () => {
    if (!pet) throw new Problem('Pick a pet first.')
    if (f.repeat && typeof plan === 'string') throw new Problem(plan)
    if (kept.some(v => v.problem)) throw new Problem('Some of these visits don\'t fit. Change or skip the ones marked in red.')
    const [a, ...later] = await store.update(d => bookSeries(d, {
      petId: pet.id, serviceIds: f.ids, date: f.date, time: f.time, minutes: f.minutes.trim() ? minutes : NaN,
      price: cents ?? NaN, tax: taxRate ? taxCents ?? NaN : 0, notes: f.notes, tell: f.tell, saveUsual: f.saveUsual,
    }, f.repeat ? kept : [{ date: f.date, time: f.time }], new Date()))
    say(later.length ? `Booked ${pet.name} for ${later.length + 1} visits` : `Booked ${pet.name}, ${dateLabel(a.start)} at ${timeLabel(a.start)}`)
    go(`/appt/${a.id}`)
  })

  if (!pet) {
    const found = searchClients(s, find)
    return <Page title="Book" back="/">
      <Field label="Which pet?" type="search" placeholder="Pet, client or phone" value={find} onText={setFind} />
      <ul class="list">{found.flatMap(c => s.pets.filter(p => p.clientId === c.id && p.active)).slice(0, 40).map(p =>
        <li key={p.id}><button class="item" onClick={() => choose(p)}><Avatar pet={p} /><span><b>{p.name}</b><span>{fullName(getClient(s, p.clientId))}{p.breed && `, ${p.breed}`}</span></span></button></li>)}</ul>
      {find && !found.length && <p>No match for “{find}”.</p>}
      <a class="btn plain" href={`#/client/new?date=${f.date}`}>Add a new client</a>
    </Page>
  }
  return <Page title={`Book ${pet.name}`} back="/">
    <div class="chosen"><Avatar pet={pet} /><span><b>{pet.name}</b><span>{fullName(client!)}</span></span><Btn onClick={() => choose(undefined)}>Change pet</Btn></div>
    <Warn items={warnings(pet, f.date)} />

    <fieldset><legend>Services</legend><div class="chips">
      {s.services.filter(x => x.active).map(x => <label class="chip" key={x.id}><input type="checkbox" checked={f.ids.includes(x.id)} onChange={() => toggle(x.id)} /><span>{x.name}</span></label>)}
    </div></fieldset>
    <div class="pair">
      <Field label="Minutes" type="number" inputMode="numeric" min="5" max="600" step="5" value={f.minutes} onText={v => set({ ...f, minutes: v, from: null })} />
      <Field label="Price ($)" inputMode="decimal" value={f.price} onText={v => set({ ...f, price: v, from: null, tax: null })} />
    </div>
    {taxRate > 0 && <div class="pair"><Field label={`Tax ($), ${percent(taxRate)}%`} inputMode="decimal" value={tax} onText={v => set({ ...f, tax: v })} />
      <p class="sum">Total <b>{cents !== null && taxCents !== null ? dollars(cents + taxCents) : ''}</b></p></div>}
    {f.from && <p class="hint">{FROM[f.from]} {f.from === 'preset' ? `${pet.size === 'xlarge' ? 'extra large' : pet.size} pets` : pet.name}. Change it for this visit if you need to.</p>}
    <Check label={`Save these as ${pet.name}'s usual`} checked={f.saveUsual} onCheck={v => set({ ...f, saveUsual: v })} />

    <Field label="Day" type="date" min={today} value={f.date} onText={v => again({ date: v })} />
    <div class="act">
      <Btn onClick={() => again({ date: today })}>Today</Btn><Btn onClick={() => again({ date: addDays(today, 1) })}>Tomorrow</Btn>
      <Btn onClick={() => again({ date: addDays(today, pet.rebookWeeks * 7) })}>In {pet.rebookWeeks} weeks</Btn>
    </div>
    <fieldset><legend>Open times{validDate(f.date) && ` on ${dateLabel(f.date)}`}</legend>
      <div class="chips">{times.map(t => <label class="chip" key={t}><input type="radio" name="time" checked={f.time === t} onChange={() => again({ time: t })} /><span>{timeLabel(t)}</span></label>)}</div>
      {!times.length && <p class="hint">{minutes ? 'No open times that fit. Try another day, or type a time below.' : 'Pick a service to see open times.'}</p>}
    </fieldset>
    <Field label="Or type a time" type="time" value={f.time} onText={v => again({ time: v })} />
    <Check label="Repeat this visit" checked={f.repeat} onCheck={v => again({ repeat: v })} />
    {f.repeat && <section class="repeat">
      <div class="pair"><Field label="Every how many weeks" type="number" inputMode="numeric" min="1" max="52" value={f.every} onText={v => again({ every: v })} />
        <Field label="How many visits" type="number" inputMode="numeric" min="2" max="53" value={f.count} onText={v => again({ count: v })} /></div>
      {typeof plan === 'string' ? <p class="hint">{plan}</p> : <>
        <p class="hint">Untick any you don't want. {s.settings.closedDays.length > 0 && 'Days you\'re usually closed are marked, but can still be booked.'}</p>
        <ul class="plan">{plan.map(v => <li key={v.n} class={v.skip ? 'skip' : ''}>
          <Check label={`${dateLabel(v.date)}${v.date.slice(0, 4) === today.slice(0, 4) ? '' : `, ${v.date.slice(0, 4)}`} at ${validTime(v.time) ? timeLabel(v.time) : '…'}`} checked={!v.skip} onCheck={on => edit(v.n, { skip: !on })} />
          {!v.skip && <Btn aria-expanded={open === v.n} aria-label={`Change ${dateLabel(v.date)}`} onClick={() => setOpen(open === v.n ? undefined : v.n)}>Change</Btn>}
          {!v.skip && (v.problem ? <p class="bad">{v.problem}</p> : s.settings.closedDays.includes(weekday(v.date)) && <p class="hint">Usually closed</p>)}
          {!v.skip && open === v.n && <div class="pair"><Field label="Day" type="date" min={today} value={v.date} onText={x => edit(v.n, { date: x })} /><Field label="Time" type="time" value={v.time} onText={x => edit(v.n, { time: x })} /></div>}
        </li>)}</ul></>}
    </section>}
    <Area label={f.repeat ? 'Notes for every visit' : 'Notes for this visit'} rows={2} value={f.notes} onText={v => set({ ...f, notes: v })} />
    <Check label={client!.prefersCall ? `Remind me to call ${client!.firstName}` : `Prepare a confirmation text to ${client!.firstName}`} checked={f.tell} onCheck={v => set({ ...f, tell: v })} />
    <Btn kind="main" class="wide" run={save}>{f.repeat && kept.length > 1 ? `Book ${kept.length} visits` : `Book ${pet.name}`}</Btn>
  </Page>
}
