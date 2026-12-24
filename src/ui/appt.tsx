import { useState } from 'preact/hooks'
import { canChange, canMove, endOf, move, openTimes, setStatus, warnings } from '../logic/booking'
import { dollars, formatPhone, fullName, getAppt, getClient, getPet, parseDollars, Problem, serviceNames, type Appt } from '../logic/state'
import { textsToSend } from '../logic/texts'
import { addDays, dateLabel, dateOf, lengthLabel, stamp, timeLabel, timeOf } from '../logic/time'
import { Area, attempt, Avatar, Btn, Check, Confirm, Field, KIND_LABEL, Page, say, Tag, TextAction, useData, useNow, useStore, Warn } from './pieces'
import { NextStep } from './today'

const BACK: Partial<Record<Appt['status'], [Appt['status'], string]>> = {
  confirmed: ['unconfirmed', 'Undo confirmed'], checked_in: ['confirmed', 'Undo check in'], ready: ['checked_in', 'Undo ready'],
  done: ['ready', 'Undo picked up'], no_show: ['unconfirmed', 'Undo no-show'],
}

export function ApptPage({ id }: { id: number }) {
  const s = useData(), store = useStore(), now = useNow()
  const a = getAppt(s, id), pet = getPet(s, a.petId), client = getClient(s, pet.clientId)
  const text = a.status === 'ready' ? undefined : textsToSend(s, now).find(t => t.appt?.id === a.id)
  const set = (to: Appt['status'], tell = true) => attempt(() => store.update(d => setStatus(d, a.id, to, new Date(), tell)))
  const [tell, setTell] = useState(true), back = BACK[a.status]
  return <Page title={pet.name} back={`/day/${dateOf(a.start)}`} sub={`${dateLabel(a.start)}, ${timeLabel(a.start)} to ${timeLabel(endOf(a))}`} action={<Tag status={a.status} />}>
    <Warn items={warnings(pet, dateOf(a.start))} />
    {text && <section class="note"><h2>{KIND_LABEL[text.kind]} {text.by}</h2><p class="wording">{text.body}</p><TextAction item={text} /></section>}
    <NextStep a={a} now={now} />
    <dl>
      <div><dt>Services</dt><dd>{serviceNames(s, a.serviceIds)}</dd></div>
      <div><dt>Length and price</dt><dd>{lengthLabel(a.minutes)}, {dollars(a.price)}</dd></div>
      <div><dt>Client</dt><dd><a href={`#/client/${client.id}`}>{fullName(client)}</a>, <a href={`tel:${client.phone}`}>{formatPhone(client.phone)}</a></dd></div>
      <div><dt>Pet</dt><dd class="who-line"><Avatar pet={pet} /><a href={`#/pet/${pet.id}`}>{pet.name}'s page</a></dd></div>
      {pet.notes && <div><dt>About {pet.name}</dt><dd>{pet.notes}</dd></div>}
    </dl>
    <Details a={a} key={`${a.id}${a.notes}${a.price}`} />
    {canMove(a) && <Move a={a} key={a.start + a.minutes} now={now} />}
    <div class="act">
      {(a.status === 'done' || a.status === 'ready') && pet.active && <a class="btn plain" href={`#/book?pet=${pet.id}&date=${addDays(dateOf(a.start), pet.rebookWeeks * 7)}&time=${timeOf(a.start)}`}>Book next visit</a>}
      {canChange(a.status, 'no_show') && a.start <= stamp(now) && <Btn run={() => set('no_show')}>No-show</Btn>}
      {back && <Btn run={() => set(back[0])}>{back[1]}</Btn>}
    </div>
    {canChange(a.status, 'cancelled') && <Confirm label="Cancel appointment" question={`Cancel ${pet.name} on ${dateLabel(a.start)}? This can't be undone.`} yes="Cancel appointment" run={() => set('cancelled', tell)}>
      <Check label={`Then let ${client.firstName} know`} checked={tell} onCheck={setTell} /></Confirm>}
  </Page>
}

function Details({ a }: { a: Appt }) {
  const store = useStore(), [notes, setNotes] = useState(a.notes), [price, setPrice] = useState(dollars(a.price).slice(1))
  const save = () => attempt(async () => {
    const cents = parseDollars(price)
    if (cents === null) throw new Problem('Enter the price in dollars, like 65 or 65.50.')
    await store.update(d => { Object.assign(getAppt(d, a.id), { notes: notes.trim(), price: cents }) })
    say('Saved')
  })
  return <details open={!!a.notes}><summary>Notes and price</summary>
    <Area label="Notes for this visit" value={notes} onText={setNotes} /><Field label="Price ($)" inputMode="decimal" value={price} onText={setPrice} />
    <Btn run={save}>Save notes and price</Btn></details>
}

function Move({ a, now }: { a: Appt; now: Date }) {
  const s = useData(), store = useStore(), client = getClient(s, getPet(s, a.petId).clientId)
  const [f, set] = useState({ date: dateOf(a.start), time: timeOf(a.start), minutes: String(a.minutes), tell: true })
  const times = openTimes(s, { petId: a.petId, date: f.date, minutes: Number(f.minutes), ignoreId: a.id }, now)
  const save = () => attempt(async () => {
    const before = a.start
    const b = await store.update(d => move(d, a.id, { ...f, minutes: Number(f.minutes) }, new Date()))
    say(b.start === before ? 'Saved' : `Moved to ${dateLabel(b.start)} at ${timeLabel(b.start)}`)
    scrollTo(0, 0)
  })
  return <details><summary>Move or change length</summary>
    <div class="pair"><Field label="Day" type="date" value={f.date} onText={v => set({ ...f, date: v })} />
      <Field label="Minutes" type="number" inputMode="numeric" min="5" max="600" step="5" value={f.minutes} onText={v => set({ ...f, minutes: v })} /></div>
    <fieldset><legend>Open times</legend><div class="chips">{times.map(t => <label class="chip" key={t}><input type="radio" name="move" checked={f.time === t} onChange={() => set({ ...f, time: t })} /><span>{timeLabel(t)}</span></label>)}</div>
      {!times.length && <p class="hint">No open times that fit. Try another day, or type a time below.</p>}</fieldset>
    <Field label="Or type a time" type="time" value={f.time} onText={v => set({ ...f, time: v })} />
    <Check label={`Let ${client.firstName} know the new time`} checked={f.tell} onCheck={v => set({ ...f, tell: v })} />
    <Btn kind="main" run={save}>Save new time</Btn></details>
}
