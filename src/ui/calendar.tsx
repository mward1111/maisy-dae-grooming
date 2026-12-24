import { apptsOn, blockEnd, monthDays, monthTotals, together } from '../logic/booking'
import { dollars, getPet, petNames, serviceNames } from '../logic/state'
import { addDays, dateLabel, dateOf, monthName, shortDate, stamp, timeLabel, validDate, weekday, dayName } from '../logic/time'
import { apptLink, Page, STATUS, useData, useNow } from './pieces'

const Views = ({ on, date }: { on: 'week' | 'month'; date: string }) => <nav class="views" aria-label="Calendar view">
  <a href={`#/week/${date}`} aria-current={on === 'week' ? 'page' : undefined}>Week</a>
  <a href={`#/month/${date.slice(0, 7)}`} aria-current={on === 'month' ? 'page' : undefined}>Month</a></nav>

export function Week({ date }: { date?: string }) {
  const s = useData(), today = dateOf(stamp(useNow())), day = date && validDate(date) ? date : today
  const start = addDays(day, -weekday(day)), days = [0, 1, 2, 3, 4, 5, 6].map(i => addDays(start, i))
  return <Page title="Week" sub={`${shortDate(start)} to ${shortDate(days[6])}`} action={<Views on="week" date={day} />}>
    <nav class="days" aria-label="Change week">
      <a class="btn plain" href={`#/week/${addDays(start, -7)}`}>Previous week</a>
      {!days.includes(today) && <a class="btn plain" href="#/week">This week</a>}
      <a class="btn plain" href={`#/week/${addDays(start, 7)}`}>Next week</a>
    </nav>
    <div class="week">{days.map(d => {
      const list = apptsOn(s, d).filter(a => a.status !== 'cancelled')
      return <section class={d === today ? 'is-today' : ''} key={d}>
        <h2><a href={`#/day/${d}`}>{dateLabel(d)}</a></h2>
        {list.map(a => {
          // Pets that come together share one place, shown at the first of them.
          const all = together(s, a).filter(x => list.includes(x)), many = all.length > 1, alike = all.every(x => x.status === a.status)
          return (!many || all[0] === a) && <a class={`slot ${alike ? a.status : ''}`} href={apptLink(a)} key={a.id}>
            <time>{timeLabel(a.start)}</time><b>{many ? petNames(all.map(x => getPet(s, x.petId))) : getPet(s, a.petId).name}</b>
            <span>{many ? `Until ${timeLabel(blockEnd(s, a))}` : serviceNames(s, a.serviceIds)}</span><span class="state">{alike ? STATUS[a.status] : all.map(x => `${getPet(s, x.petId).name}: ${STATUS[x.status].toLowerCase()}`).join(', ')}</span></a>
        })}
        {!list.length && <p class="none">{s.settings.closedDays.includes(weekday(d)) ? 'Closed' : 'Free'}</p>}
        {d >= today && <a class="add" href={`#/book?date=${d}`} aria-label={`Book on ${dateLabel(d)}`}>Book</a>}
      </section>
    })}</div>
  </Page>
}

export function Month({ month }: { month?: string }) {
  const s = useData(), today = dateOf(stamp(useNow())), m = month && validDate(month + '-01') ? month : today.slice(0, 7)
  const near = (n: number) => addDays(m + '-15', n * 30).slice(0, 7), sum = monthTotals(s, m)
  return <Page title={monthName(m)} sub={`${sum.booked} ${sum.booked === 1 ? 'visit' : 'visits'}`} action={<Views on="month" date={m === today.slice(0, 7) ? today : m + '-01'} />}>
    <nav class="days" aria-label="Change month">
      <a class="btn plain" href={`#/month/${near(-1)}`}>Previous month</a>
      {m !== today.slice(0, 7) && <a class="btn plain" href="#/month">This month</a>}
      <a class="btn plain" href={`#/month/${near(1)}`}>Next month</a>
    </nav>
    <div class="month">
      {[0, 1, 2, 3, 4, 5, 6].map(d => <span class="dow" key={d}>{dayName(d)}</span>)}
      {monthDays(m).map(d => {
        const list = apptsOn(s, d).filter(a => a.status !== 'cancelled' && a.status !== 'no_show'), waiting = list.some(a => a.status === 'unconfirmed')
        return <a key={d} href={`#/day/${d}`} class={`cell ${d.slice(0, 7) === m ? '' : 'other'} ${d === today ? 'is-today' : ''} ${s.settings.closedDays.includes(weekday(d)) ? 'closed' : ''}`}
          aria-label={`${dateLabel(d)}, ${list.length} ${list.length === 1 ? 'visit' : 'visits'}${waiting ? ', some unconfirmed' : ''}`}>
          <span class="num">{Number(d.slice(8))}</span>
          {list.length > 0 && <span class={`many ${waiting ? 'waiting' : ''}`}>{list.length}</span>}
          <span class="who-list">{list.slice(0, 3).map(a => <span class={a.status} key={a.id}>{timeLabel(a.start).replace(':00', '')} {getPet(s, a.petId).name}</span>)}{list.length > 3 && <span>and {list.length - 3} more</span>}</span>
        </a>
      })}
    </div>
    <p class="hint key"><span class="phone-only">The number is how many visits are booked. A dashed ring means some are unconfirmed.</span><span class="wide-only">A dashed line under a visit means it is unconfirmed.</span></p>
    <dl class="totals"><div><dt>Picked up this month</dt><dd>{sum.done} {sum.done === 1 ? 'visit' : 'visits'}</dd></div><div><dt>Services</dt><dd>{dollars(sum.price)}</dd></div>
      {(sum.tax > 0 || s.settings.taxRate > 0) && <div><dt>Tax collected</dt><dd>{dollars(sum.tax)}</dd></div>}</dl>
  </Page>
}
