import { fullName, petNames } from '../logic/state'
import { dueBack } from '../logic/texts'
import { dateLabel, shortDate, timeLabel } from '../logic/time'
import { Avatar, Avatars, Empty, KIND_LABEL, Page, TextAction, useData, useNow, useBatch, useTexts } from './pieces'

export function Texts() {
  const s = useData(), now = useNow(), list = useTexts(now), due = dueBack(s, now)
  const [soon, more] = useBatch(due, 20)
  const past = s.texts.filter(t => t.outcome !== 'opened' && !t.key.startsWith('quiet:')).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 50)
  return <Page title="Texts" sub={list.length ? `${list.length} to send` : 'All caught up'}>
    {!list.length && <Empty title="Nothing to send"><p>Confirmations and reminders appear here when they're due.</p></Empty>}
    <ul class="queue">{list.map(t => <li key={t.key}>
      <div class="queue-head"><Avatars pets={t.pets} /><span><b>{petNames(t.pets)}</b><span>{fullName(t.client)}</span></span><span class="kind">{KIND_LABEL[t.kind]}</span></div>
      <p class="wording">{t.body}</p><TextAction item={t} /></li>)}</ul>
    <h2>Due back</h2>
    {!due.length && <p class="hint">Pets show up here a week before their next groom is due.</p>}
    <ul class="queue">{soon.map(d => <li key={d.pet.id}>
      <div class="queue-head"><Avatar pet={d.pet} /><span><b>{d.pet.name}</b><span>{fullName(d.client)}. Last visit {shortDate(d.lastVisit)}, due {shortDate(d.dueOn)}</span></span><a class="btn plain" href={`#/book?pet=${d.pet.id}`}>Book</a></div>
      {d.text ? <><p class="wording">{d.text.body}</p><TextAction item={d.text} /></> : <p class="hint">{d.client.noPromos ? "Asked not to get due-back texts" : d.lastTexted && d.lastTexted >= (d.skippedOn ?? '') ? `Contacted ${shortDate(d.lastTexted)}` : `Skipped ${shortDate(d.skippedOn!)}`}</p>}</li>)}</ul>
    {more}
    {past.length > 0 && <details><summary>History</summary><ul class="list history">{past.map(t => <li key={t.key}>
      <b>{s.pets.find(p => p.id === t.petId)?.name}: {KIND_LABEL[t.kind]}</b><span>{t.outcome === 'skipped' ? 'Skipped' : s.clients.find(c => c.id === t.clientId)?.prefersCall ? 'Called' : 'Sent'} {dateLabel(t.at)}, {timeLabel(t.at)}</span></li>)}</ul></details>}
  </Page>
}
