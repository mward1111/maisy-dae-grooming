import { useState } from 'preact/hooks'
import { deactivatePet, warnings } from '../logic/booking'
import { keepOthers } from '../logic/merge'
import { COATS, deleteClient, dollars, formatPhone, fullName, getClient, getPet, saveClient, savePet, searchClients, serviceNames, SIZES, Problem, type Coat, type Size } from '../logic/state'
import { dateLabel, dateOf, lengthLabel, shortDate, stamp, timeLabel, validDate } from '../logic/time'
import { apptLink, Area, attempt, Avatar, Btn, Check, Confirm, Empty, Field, go, Page, Pick, say, STATUS, useBatch, useData, useNow, useStore, Warn } from './pieces'

export const SIZE_LABEL: Record<Size, string> = { small: 'Small', medium: 'Medium', large: 'Large', xlarge: 'Extra large' }
const COAT_LABEL: Record<Coat, string> = { short: 'Short', long: 'Long', curly: 'Curly', double: 'Double' }

export function Clients() {
  const s = useData(), [q, setQ] = useState(''), list = searchClients(s, q), [shown, more] = useBatch(list, 60, q)
  return <Page title="Clients" sub={`${s.clients.length} ${s.clients.length === 1 ? 'client' : 'clients'}`} action={<a class="btn main" href="#/client/new">Add client</a>}>
    <Field label="Find a client" type="search" placeholder="Client, pet or phone" value={q} onText={setQ} />
    {!list.length && <Empty title={q ? `No match for “${q}”` : 'No clients yet'}><p>{q ? 'Check the spelling, or search by phone.' : 'Add your first client and their pet to start booking.'}</p></Empty>}
    <ul class="list">{shown.map(c => { const pets = s.pets.filter(p => p.clientId === c.id)
      return <li key={c.id}><a class="item" href={`#/client/${c.id}`}>{pets[0] && <Avatar pet={pets[0]} />}<span><b>{fullName(c)}</b><span>{pets.map(p => p.name).join(', ') || 'No pets yet'}</span></span></a></li> })}</ul>
    {more}
  </Page>
}

export function ClientPage({ id }: { id: number }) {
  const s = useData(), store = useStore(), c = getClient(s, id), pets = s.pets.filter(p => p.clientId === id), active = pets.filter(p => p.active)
  return <Page title={fullName(c)} back="/clients" sub={formatPhone(c.phone)} action={<a class="btn plain" href={`#/client/${id}/edit`}>Edit</a>}>
    <div class="act"><a class="btn main" href={`sms:${c.phone}`}>Text</a><a class="btn plain" href={`tel:${c.phone}`}>Call</a></div>
    {(c.prefersCall || c.noPromos) && <p class="hint">{[c.prefersCall && 'Prefers phone calls.', c.noPromos && 'No due-back texts.'].filter(Boolean).join(' ')}</p>}
    {c.notes && <p>{c.notes}</p>}
    <h2>Pets</h2>
    <ul class="list">{pets.map(p => <li key={p.id}><a class="item" href={`#/pet/${p.id}`}><Avatar pet={p} /><span><b>{p.name}</b><span>{[p.breed, SIZE_LABEL[p.size], !p.active && 'Inactive'].filter(Boolean).join(', ')}</span></span></a></li>)}</ul>
    <div class="act">{active.length > 1 && <a class="btn main" href={`#/book?pets=${active.map(p => p.id).join()}`}>Book {active.length === 2 ? 'both' : `all ${active.length}`} together</a>}
      <a class="btn plain" href={`#/pet/new?client=${id}`}>Add a pet</a></div>
    <hr />
    <Confirm label="Delete client" question={`Delete ${fullName(c)}, their pets and all their visits? This can't be undone.`} yes="Delete everything"
      run={() => attempt(async () => { go('/clients'); await store.update(d => deleteClient(d, id)); say(`Deleted ${fullName(c)}`) })} />
  </Page>
}

export function ClientForm({ id, q }: { id?: number; q: URLSearchParams }) {
  const s = useData(), store = useStore()
  const [f, set] = useState(() => id ? { ...getClient(s, id), phone: formatPhone(getClient(s, id).phone) } : { firstName: '', lastName: '', phone: '', notes: '', prefersCall: false, noPromos: false })
  const [opened] = useState(f)
  const save = () => attempt(async () => {
    const c = await store.update(d => saveClient(d, id ? { ...keepOthers(opened, f, { ...getClient(d, id), phone: formatPhone(getClient(d, id).phone) }), id } : f))
    go(id ? `/client/${id}` : `/pet/new?client=${c.id}${q.get('date') ? '&date=' + q.get('date') : ''}`)
  })
  return <Page title={id ? 'Edit client' : 'New client'} back={id ? `/client/${id}` : '/clients'}>
    <div class="pair"><Field label="First name" value={f.firstName} onText={v => set({ ...f, firstName: v })} /><Field label="Last name" value={f.lastName} onText={v => set({ ...f, lastName: v })} /></div>
    <Field label="Mobile phone" type="tel" value={f.phone} onText={v => set({ ...f, phone: v })} />
    <Area label="Notes" value={f.notes} onText={v => set({ ...f, notes: v })} />
    <Check label="Prefers phone calls to texts" checked={f.prefersCall} onCheck={v => set({ ...f, prefersCall: v })} />
    <Check label="Don't send due-back texts" checked={f.noPromos} onCheck={v => set({ ...f, noPromos: v })} />
    <Btn kind="main" class="wide" run={save}>{id ? 'Save client' : 'Save and add their pet'}</Btn>
  </Page>
}

export function PetPage({ id }: { id: number }) {
  const s = useData(), store = useStore(), now = useNow(), p = getPet(s, id), c = getClient(s, p.clientId)
  const visits = s.appts.filter(a => a.petId === id).sort((a, b) => b.start.localeCompare(a.start))
  const addPhoto = (file?: File) => file && attempt(async () => {
    const data = await shrink(file), photo = `pet-${id}-${Date.now()}`
    await store.update(d => { getPet(d, id).photo = photo }, { id: photo, data})
  })
  return <Page title={p.name} back={`/client/${c.id}`} sub={[p.breed, SIZE_LABEL[p.size], `${COAT_LABEL[p.coat].toLowerCase()} coat`].filter(Boolean).join(', ')} action={<a class="btn plain" href={`#/pet/${id}/edit`}>Edit</a>}>
    <div class="portrait"><Avatar pet={p} big />
      <div><p><a href={`#/client/${c.id}`}>{fullName(c)}</a></p>
        <label class="btn plain">{p.photo ? 'Change photo' : 'Add photo'}<input class="hidden" type="file" accept="image/*" onChange={e => { addPhoto(e.currentTarget.files?.[0]); e.currentTarget.value = '' }} /></label></div></div>
    {p.active ? <a class="btn main wide" href={`#/book?pet=${id}`}>Book {p.name}</a> : <p class="banner"><b>{p.name} is inactive</b></p>}
    <Warn items={warnings(p, dateOf(stamp(now)))} />
    {p.notes && <p>{p.notes}</p>}
    <dl>
      <div><dt>Usual</dt><dd>{p.usual ? `${serviceNames(s, p.usual.serviceIds)}, ${lengthLabel(p.usual.minutes)}, ${dollars(p.usual.price)}` : "Not saved. Tick “Save these as the usual” when booking."}</dd></div>
      <div><dt>Comes back every</dt><dd>{p.rebookWeeks} weeks</dd></div>
      {p.vaccines.map(v => <div><dt>{v.name}</dt><dd>Good until {shortDate(v.expires)}, {v.expires.slice(0, 4)}</dd></div>)}
    </dl>
    {p.usual && <Btn run={() => attempt(() => store.update(d => { delete getPet(d, id).usual }))}>Clear usual</Btn>}
    <h2>Visits</h2>
    {!visits.length && <p class="hint">None yet.</p>}
    <ul class="list">{visits.map(a => <li key={a.id}><a class="item" href={apptLink(a)}><span><b>{dateLabel(a.start)}, {a.start.slice(0, 4)} at {timeLabel(a.start)}</b><span>{serviceNames(s, a.serviceIds)}, {lengthLabel(a.minutes)}, {dollars(a.price + a.tax)}. {STATUS[a.status]}{a.notes && `. ${a.notes}`}</span></span></a></li>)}</ul>
    <hr />
    {p.active ? <Confirm label="Mark inactive" question={`Use this if ${p.name} has died or moved away. Future appointments are cancelled, and nobody is asked to text about ${p.name} again.`} yes="Mark inactive" run={() => attempt(() => store.update(d => deactivatePet(d, id, new Date())))} />
      : <Btn run={() => attempt(() => store.update(d => { getPet(d, id).active = true }))}>Make active again</Btn>}
  </Page>
}

async function shrink(file: File): Promise<string> {
  const img = await createImageBitmap(file).catch(() => { throw new Problem("That photo couldn't be opened. Try a JPEG or PNG.") })
  const k = Math.min(1, 800 / Math.max(img.width, img.height)), c = document.createElement('canvas')
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k)
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
  return c.toDataURL('image/jpeg', 0.82)
}

export function PetForm({ id, q }: { id?: number; q: URLSearchParams }) {
  const s = useData(), store = useStore()
  const [f, set] = useState(() => {
    if (id) { const p = getPet(s, id); return { ...p, vaccines: p.vaccines.map(v => ({ ...v })), rebookWeeks: String(p.rebookWeeks) } }
    return { clientId: Number(q.get('client')), name: '', breed: '', size: 'medium' as Size, coat: 'short' as Coat, alert: '', notes: '', rebookWeeks: '6', vaccines: [{ name: 'Rabies', expires: '' }] }
  })
  const [opened] = useState(() => id ? structuredClone(getPet(s, id)) : undefined)
  const c = getClient(s, f.clientId), vaccine = (i: number, v: object) => set({ ...f, vaccines: f.vaccines.map((x, n) => n === i ? { ...x, ...v } : x) })
  const save = () => attempt(async () => {
    const vaccines = f.vaccines.filter(v => v.expires || (v.name.trim() && v.name !== 'Rabies')).map(v => ({ ...v, name: v.name.trim() }))
    if (vaccines.some(v => !v.name || !validDate(v.expires))) throw new Problem('Give each vaccine a name and an expiry date, or remove it.')
    const { clientId, name, breed, size, coat, alert, notes } = f
    const typed = { clientId, name, breed: breed.trim(), size, coat, alert, notes, rebookWeeks: Number(f.rebookWeeks), vaccines }
    const p = await store.update(d => savePet(d, id ? { ...keepOthers(opened!, typed, getPet(d, id)), id } : typed))
    go(id ? `/pet/${id}` : `/book?pet=${p.id}${q.get('date') ? '&date=' + q.get('date') : ''}`)
  })
  return <Page title={id ? `Edit ${f.name}` : 'New pet'} back={id ? `/pet/${id}` : `/client/${c.id}`} sub={fullName(c)}>
    <div class="pair"><Field label="Name" value={f.name} onText={v => set({ ...f, name: v })} /><Field label="Breed" value={f.breed} onText={v => set({ ...f, breed: v })} /></div>
    <div class="pair"><Pick label="Size" value={f.size} options={SIZES.map(z => [z, SIZE_LABEL[z]] as const)} onPick={v => set({ ...f, size: v })} />
      <Pick label="Coat" value={f.coat} options={COATS.map(z => [z, COAT_LABEL[z]] as const)} onPick={v => set({ ...f, coat: v })} /></div>
    <Field label="Safety warning" hint="Shown in red on every appointment. For example: bites when nails are done." value={f.alert} onText={v => set({ ...f, alert: v })} />
    <Area label="Notes" value={f.notes} onText={v => set({ ...f, notes: v })} />
    <fieldset><legend>Vaccines</legend>
      {f.vaccines.map((v, i) => <div class="trio" key={i}><Field label="Vaccine" value={v.name} onText={x => vaccine(i, { name: x })} /><Field label="Expires" type="date" value={v.expires} onText={x => vaccine(i, { expires: x })} />
        <Btn aria-label={`Remove ${v.name || 'vaccine'}`} onClick={() => set({ ...f, vaccines: f.vaccines.filter((_, n) => n !== i) })}>Remove</Btn></div>)}
      <Btn onClick={() => set({ ...f, vaccines: [...f.vaccines, { name: '', expires: '' }] })}>Add a vaccine</Btn></fieldset>
    <Field label="Weeks between visits" type="number" inputMode="numeric" min="1" max="104" value={f.rebookWeeks} onText={v => set({ ...f, rebookWeeks: v })} />
    <Btn kind="main" class="wide" run={save}>{id ? 'Save pet' : 'Save and book'}</Btn>
  </Page>
}
