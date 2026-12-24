import { apptsOn } from '../logic/booking'
import { getPet, serviceNames } from '../logic/state'
import { addDays, dateLabel, dateOf, shortDate, stamp, timeLabel, validDate, weekday } from '../logic/time'
import { apptLink, Page, STATUS, useData, useNow } from './pieces'

export function Week({ date }: { date?: string }) {
  const s = useData(), today = dateOf(stamp(useNow())), day = date && validDate(date) ? date : today
  const start = addDays(day, -weekday(day)), days = [0, 1, 2, 3, 4, 5, 6].map(i => addDays(start, i))
  return <Page title="Week" sub={`${shortDate(start)} to ${shortDate(days[6])}`} action={<a class="btn main" href={`#/book?date=${today}`}>Book</a>}>
    <nav class="days" aria-label="Change week">
      <a class="btn plain" href={`#/week/${addDays(start, -7)}`}>Previous week</a>
      {!days.includes(today) && <a class="btn plain" href="#/week">This week</a>}
      <a class="btn plain" href={`#/week/${addDays(start, 7)}`}>Next week</a>
    </nav>
    <div class="week">{days.map(d => {
      const list = apptsOn(s, d).filter(a => a.status !== 'cancelled')
      return <section class={d === today ? 'is-today' : ''} key={d}>
        <h2><a href={`#/day/${d}`}>{dateLabel(d)}</a></h2>
        {list.map(a => <a class={`slot ${a.status}`} href={apptLink(a)} key={a.id}>
          <time>{timeLabel(a.start)}</time><b>{getPet(s, a.petId).name}</b>
          <span>{serviceNames(s, a.serviceIds)}</span><span class="state">{STATUS[a.status]}</span></a>)}
        {!list.length && <p class="none">{s.settings.closedDays.includes(weekday(d)) ? 'Closed' : 'Free'}</p>}
        {d >= today && <a class="add" href={`#/book?date=${d}`} aria-label={`Book on ${dateLabel(d)}`}>Book</a>}
      </section>
    })}</div>
  </Page>
}
