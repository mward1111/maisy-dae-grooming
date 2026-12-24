import { useState } from 'preact/hooks'
import { openTimes, percent, problemAt, suggest, taxFor, warnings } from '../logic/booking'
import { bookVisits, planSeries, type Visit } from '../logic/series'
import { dollars, fullName, getClient, getPet, parseDollars, petNames, Problem, searchClients, type Pet, type State } from '../logic/state'
import { addDays, dateLabel, dateOf, lengthLabel, stamp, timeLabel, validDate, validTime, weekday } from '../logic/time'
import { attempt, Area, Avatar, Avatars, Btn, Check, Field, go, Page, say, useData, useNow, useStore, Warn } from './pieces'

const petIn = (s: State, id: unknown) => s.pets.find(p => p.id === Number(id) && p.active)
/** What this pet usually has: its saved usual, otherwise its last finished visit. */
const usualServices = (s: State, pet?: Pet) => {
  const last = s.appts.filter(a => a.petId === pet?.id && a.status === 'done').sort((a, b) => b.start.localeCompare(a.start))[0]
  return (pet?.usual?.serviceIds ?? last?.serviceIds ?? []).filter(id => s.services.some(x => x.id === id && x.active))
}
const FROM = { usual: 'Saved usual for', 'last visit': 'Based on the last visit for', preset: 'Shop preset for' }

/** One pet's part of the form, as typed. */
interface PartForm { petId: number; ids: number[]; minutes: string; price: string; from: keyof typeof FROM | null; tax: string | null; saveUsual: boolean }
function guess(s: State, pet: Pet, ids: number[]): Pick<PartForm, 'minutes' | 'price' | 'from' | 'tax'> {
  if (!ids.length) return { minutes: '', price: '', from: null, tax: null }
  const g = suggest(s, pet.id, ids)
  return { minutes: String(g.minutes), price: dollars(g.price).slice(1), from: g.from, tax: null }
}
const newPart = (s: State, pet: Pet): PartForm => { const ids = usualServices(s, pet); return { petId: pet.id, ids, ...guess(s, pet, ids), saveUsual: false } }
/** The numbers behind what was typed. Anything unreadable is null. */
function worth(s: State, pet: Pet, p: PartForm) {
  const price = parseDollars(p.price), typed = p.tax ?? dollars(price === null ? 0 : taxFor(s, price, p.ids, pet.size)).slice(1), minutes = p.minutes.trim() ? Number(p.minutes) : NaN
  return { price, tax: s.settings.taxRate ? parseDollars(typed) : 0, typed, minutes: Number.isInteger(minutes) && minutes >= 5 && minutes <= 600 ? minutes : null }
}

function PetPart({ part: p, day, onChange, onRemove }: { part: PartForm; day: string; onChange: (p: PartForm) => void; onRemove?: () => void }) {
  const s = useData(), pet = getPet(s, p.petId), { taxRate } = s.settings, w = worth(s, pet, p), change = (v: Partial<PartForm>) => onChange({ ...p, ...v })
  const toggle = (id: number) => { const ids = p.ids.includes(id) ? p.ids.filter(x => x !== id) : [...p.ids, id]; change({ ids, ...guess(s, pet, ids) }) }
  return <section class="part" aria-label={pet.name}>
    {onRemove && <div class="chosen"><Avatar pet={pet} /><span><b>{pet.name}</b><span>{pet.breed}</span></span><Btn aria-label={`Leave out ${pet.name}`} onClick={onRemove}>Leave out</Btn></div>}
    <Warn items={warnings(pet, day)} />
    <fieldset><legend>Services</legend><div class="chips">
      {s.services.filter(x => x.active).map(x => <label class="chip" key={x.id}><input type="checkbox" checked={p.ids.includes(x.id)} onChange={() => toggle(x.id)} /><span>{x.name}</span></label>)}
    </div></fieldset>
    <div class="pair">
      <Field label="Minutes" type="number" inputMode="numeric" min="5" max="600" step="5" value={p.minutes} onText={v => change({ minutes: v, from: null })} />
      <Field label="Price ($)" inputMode="decimal" value={p.price} onText={v => change({ price: v, from: null, tax: null })} />
    </div>
    {taxRate > 0 && <div class="pair"><Field label={`Tax ($), ${percent(taxRate)}%`} inputMode="decimal" value={w.typed} onText={v => change({ tax: v })} />
      <p class="sum">Total <b>{w.price !== null && w.tax !== null ? dollars(w.price + w.tax) : ''}</b></p></div>}
    {p.from && <p class="hint">{FROM[p.from]} {p.from === 'preset' ? `${pet.size === 'xlarge' ? 'extra large' : pet.size} pets` : pet.name}. Change it for this visit if you need to.</p>}
    <Check label={`Save these as ${pet.name}'s usual`} checked={p.saveUsual} onCheck={v => change({ saveUsual: v })} />
  </section>
}

export function Book({ q }: { q: URLSearchParams }) {
  const s = useData(), store = useStore(), now = useNow(), today = dateOf(stamp(now)), asked = q.get('date')
  const [parts, setParts] = useState<PartForm[]>(() => {
    const first = (q.get('pets') ?? q.get('pet') ?? '').split(',').flatMap(id => petIn(s, id) ?? [])
    return first.filter(p => p.clientId === first[0].clientId).map(p => newPart(s, p))
  })
  const pets = parts.flatMap(p => petIn(s, p.petId) ?? []), pet = pets[0] as Pet | undefined, client = pet && getClient(s, pet.clientId), names = petNames(pets), several = pets.length > 1
  const weeks = (list: Pet[]) => String(list.length ? Math.min(...list.map(p => p.rebookWeeks)) : 6)
  const [f, set] = useState(() => ({ date: asked && validDate(asked) ? asked : today, time: q.get('time') ?? '', notes: '', tell: true, repeat: false, every: null as string | null, count: '6' })), every0 = f.every ?? weeks(pets)
  const [find, setFind] = useState(''), [edits, setEdits] = useState<Record<number, { date?: string; time?: string; skip?: boolean }>>({}), [open, setOpen] = useState<number>()
  const choose = (list: Pet[]) => {
    setOpen(undefined); setParts(list.map(p => parts.find(x => x.petId === p.id) ?? newPart(s, p)))
    // Dates already on the screen stay as they are when someone joins or drops out.
    if (list.length) set({ ...f, every: f.repeat ? every0 : f.every }); else { setEdits({}); set({ ...f, every: null }) }
  }
  const sums = parts.map((p, i) => pets[i] ? worth(s, pets[i], p) : null), petIds = pets.map(p => p.id)
  /** For all of them, when every length is readable. */
  const minutes = sums.length && sums.every(w => w?.minutes) ? sums.reduce((n, w) => n + w!.minutes!, 0) : 0
  const times = pet && minutes ? openTimes(s, { petId: petIds, date: f.date, minutes }, now) : []
  const others = client ? s.pets.filter(p => p.clientId === client.id && p.active && !petIds.includes(p.id)) : []

  const every = every0.trim() ? Number(every0) : NaN, total = f.count.trim() ? Number(f.count) : NaN
  const length = minutes || 60
  let plan: (Visit & { n: number; skip?: boolean })[] | string = []
  if (f.repeat && pet) try {
    plan = planSeries(s, { petId: petIds, date: f.date, time: f.time, minutes: length, every, count: total }).map((v, n) => {
      const e = edits[n]
      if (!e) return { ...v, n }
      const date = e.date ?? v.date, time = e.time ?? v.time, ok = validDate(date) && validTime(time)
      return { date, time, n, skip: e.skip, problem: !ok ? 'Pick a day and time.' : date < today ? 'That day has already passed.' : problemAt(s, petIds, `${date}T${time}`, length) }
    })
  } catch (e) { if (!(e instanceof Problem)) throw e; plan = e.message }
  const kept = typeof plan === 'string' ? [] : plan.filter(v => !v.skip), edit = (n: number, e: object) => setEdits({ ...edits, [n]: { ...edits[n], ...e } })
  const again = (v: object) => { set({ ...f, ...v }); setEdits({}); setOpen(undefined) }

  const save = () => attempt(async () => {
    if (!pet) throw new Problem('Pick a pet first.')
    if (f.repeat && typeof plan === 'string') throw new Problem(plan)
    if (kept.some(v => v.problem)) throw new Problem('Some of these visits don\'t fit. Change or skip the ones marked in red.')
    const booked = await store.update(d => bookVisits(d, parts.map((p, i) => ({
      petId: p.petId, serviceIds: p.ids, minutes: sums[i]?.minutes ?? NaN, price: sums[i]?.price ?? NaN, tax: sums[i]?.tax ?? NaN, saveUsual: p.saveUsual,
    })), { notes: f.notes, tell: f.tell }, f.repeat ? kept : [{ date: f.date, time: f.time }], new Date()))
    const [[a]] = booked
    say(booked.length > 1 ? `Booked ${names} for ${booked.length} visits` : `Booked ${names}, ${dateLabel(a.start)} at ${timeLabel(a.start)}`)
    go(`/appt/${a.id}`)
  })

  if (!pet) {
    const found = searchClients(s, find)
    return <Page title="Book" back="/">
      <Field label="Which pet?" type="search" placeholder="Pet, client or phone" value={find} onText={setFind} />
      <ul class="list">{found.flatMap(c => {
        const mine = s.pets.filter(p => p.clientId === c.id && p.active)
        return [...(mine.length > 1 ? [mine] : []), ...mine.map(p => [p])]
      }).slice(0, 40).map(list => <li key={list.map(p => p.id).join()}><button class="item" onClick={() => choose(list)}><Avatars pets={list} />
        <span><b>{petNames(list)}</b><span>{fullName(getClient(s, list[0].clientId))}{list.length > 1 ? ', together' : list[0].breed && `, ${list[0].breed}`}</span></span></button></li>)}</ul>
      {find && !found.length && <p>No match for “{find}”.</p>}
      <a class="btn plain" href={`#/client/new?date=${f.date}`}>Add a new client</a>
    </Page>
  }
  return <Page title={`Book ${names}`} back="/" sub={several ? fullName(client!) : undefined}>
    {!several && <div class="chosen"><Avatar pet={pet} /><span><b>{pet.name}</b><span>{fullName(client!)}</span></span><Btn onClick={() => choose([])}>Change pet</Btn></div>}
    {others.length > 0 && <fieldset class="bringing"><legend>{several ? 'Also bringing' : `Is ${client!.firstName} bringing anyone else?`}</legend><div class="act">
      {others.length > 1 && <Btn onClick={() => choose([...pets, ...others])}>Add all {others.length + pets.length > 2 ? `${others.length + pets.length} pets` : ''}</Btn>}
      {others.map(p => <Btn key={p.id} onClick={() => choose([...pets, p])}>Add {p.name}</Btn>)}</div></fieldset>}
    {parts.map((p, i) => pets[i] && <PetPart key={p.petId} part={p} day={f.date} onChange={v => setParts(parts.map((x, n) => n === i ? v : x))} onRemove={several ? () => choose(pets.filter(x => x.id !== p.petId)) : undefined} />)}
    {several && <p class="together"><b>Together</b> {minutes ? lengthLabel(minutes) : '…'}{sums.every(w => w && w.price !== null && w.tax !== null) && `, ${dollars(sums.reduce((n, w) => n + w!.price! + w!.tax!, 0))}`}
      <span class="hint">One arrival time and one text. The time is blocked for all of them, one after another.</span></p>}

    <Field label="Day" type="date" min={today} value={f.date} onText={v => again({ date: v })} />
    <div class="act">
      <Btn onClick={() => again({ date: today })}>Today</Btn><Btn onClick={() => again({ date: addDays(today, 1) })}>Tomorrow</Btn>
      <Btn onClick={() => again({ date: addDays(today, Number(weeks(pets)) * 7) })}>In {weeks(pets)} weeks</Btn>
    </div>
    <fieldset><legend>Open times{validDate(f.date) && ` on ${dateLabel(f.date)}`}</legend>
      <div class="chips">{times.map(t => <label class="chip" key={t}><input type="radio" name="time" checked={f.time === t} onChange={() => again({ time: t })} /><span>{timeLabel(t)}</span></label>)}</div>
      {!times.length && <p class="hint">{minutes ? 'No open times that fit. Try another day, or type a time below.' : several ? 'Pick services for each pet to see open times.' : 'Pick a service to see open times.'}</p>}
    </fieldset>
    <Field label="Or type a time" type="time" value={f.time} onText={v => again({ time: v })} />
    <Check label="Repeat this visit" checked={f.repeat} onCheck={v => again({ repeat: v })} />
    {f.repeat && <section class="repeat">
      <div class="pair"><Field label="Every how many weeks" type="number" inputMode="numeric" min="1" max="52" value={every0} onText={v => again({ every: v })} />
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
    <Btn kind="main" class="wide" run={save}>{f.repeat && kept.length > 1 ? `Book ${kept.length} visits` : `Book ${names}`}</Btn>
  </Page>
}
