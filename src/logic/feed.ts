import { endOf } from './booking'
import { formatPhone, fullName, getClient, getPet, serviceNames, type State } from './state'
import { addDays, dateOf, moment, stamp } from './time'

const utc = (d: Date) => d.toISOString().replace(/[-:]|\.\d+/g, '')
const text = (s: string) => s.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n')
/** Calendar files allow 75 bytes a line, and a letter must not be cut in half. */
function fold(line: string): string {
  const enc = new TextEncoder()
  let out = '', size = 0
  for (const ch of line) {
    const n = enc.encode(ch).length
    if (size + n > 75) { out += '\r\n '; size = 1 }
    out += ch; size += n
  }
  return out
}

/** The shop's visits from the last month onward, as a calendar other apps can subscribe to. `made` marks when it last changed; without it, the same book always gives the same text. */
export function calendarFeed(s: State, now: Date, people: boolean, made = new Date(0)): string {
  const from = addDays(dateOf(stamp(now)), -30), at = (w: string) => utc(moment(w, s.settings.zone))
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Maisy Dae Grooming//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${text(s.settings.shopName)}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT15M', 'X-PUBLISHED-TTL:PT15M']
  const list = s.appts.filter(a => a.start >= from && a.status !== 'cancelled' && a.status !== 'no_show').sort((a, b) => a.start.localeCompare(b.start) || a.id - b.id).slice(0, 3000)
  // A calendar must contain something, so an empty one says which clock it uses.
  if (!list.length) lines.push('BEGIN:VTIMEZONE', 'TZID:UTC', 'BEGIN:STANDARD', 'DTSTART:19700101T000000', 'TZOFFSETFROM:+0000', 'TZOFFSETTO:+0000', 'END:STANDARD', 'END:VTIMEZONE')
  for (const a of list) {
    const pet = getPet(s, a.petId), client = getClient(s, pet.clientId)
    lines.push('BEGIN:VEVENT', `UID:${a.id}@maisy-dae-grooming`, `DTSTAMP:${utc(made)}`, `LAST-MODIFIED:${utc(made)}`, `DTSTART:${at(a.start)}`, `DTEND:${at(endOf(a))}`,
      `SUMMARY:${text(`${pet.name}: ${serviceNames(s, a.serviceIds)}${a.status === 'unconfirmed' ? ' (unconfirmed)' : ''}`)}`)
    if (people) lines.push(`DESCRIPTION:${text(`${fullName(client)}, ${formatPhone(client.phone)}`)}`)
    lines.push('END:VEVENT')
  }
  return [...lines, 'END:VCALENDAR', ''].map(fold).join('\r\n')
}
