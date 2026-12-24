// Dates are 'YYYY-MM-DD' and times 'YYYY-MM-DDTHH:mm', both as read off the shop's wall clock.
const pad = (n: number) => String(n).padStart(2, '0')
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** UTC is used only as a calendar without clock changes; no value is really in UTC. */
const parse = (s: string) => new Date((s.length === 10 ? s + 'T00:00' : s) + 'Z')
const iso = (d: Date) => d.toISOString().slice(0, 16)

export const stamp = (now: Date) =>
  `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`
export const dateOf = (s: string) => s.slice(0, 10)
export const timeOf = (s: string) => s.slice(11, 16)
export const addMinutes = (s: string, n: number) => iso(new Date(parse(s).getTime() + n * 60_000))
export const addDays = (date: string, n: number) => dateOf(addMinutes(date + 'T00:00', n * 1440))
export const daysBetween = (from: string, to: string) =>
  Math.round((parse(dateOf(to)).getTime() - parse(dateOf(from)).getTime()) / 86_400_000)
export const weekday = (date: string) => parse(dateOf(date)).getUTCDay()
export const dayName = (n: number) => DAYS[n]
export const shortDate = (s: string) => `${MONTHS[parse(s).getUTCMonth()]} ${parse(s).getUTCDate()}`
export const dateLabel = (s: string) => `${DAYS[weekday(s)]} ${shortDate(s)}`
export const timeLabel = (s: string) => {
  const [h, m] = (s.length > 5 ? timeOf(s) : s).split(':').map(Number)
  return `${h % 12 || 12}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}`
}
export const lengthLabel = (min: number) => {
  const h = Math.floor(min / 60), m = min % 60
  return [h && `${h} hr`, m && `${m} min`].filter(Boolean).join(' ') || '0 min'
}
export const validDate = (s: string) =>
  /^\d{4}-\d\d-\d\d$/.test(s) && !isNaN(parse(s).getTime()) && dateOf(iso(parse(s))) === s
export const validTime = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s)
export const monthName = (month: string) =>
  `${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`

export const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone
const clocks = new Map<string, Intl.DateTimeFormat>()
/** The moment a wall clock shows this time, in the shop's zone, or this device's if none is set. */
export function moment(wallClock: string, zone: string | null | undefined): Date {
  if (!zone) return new Date(wallClock + ':00')
  let clock = clocks.get(zone)
  if (!clock) clocks.set(zone, clock = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }))
  const wanted = Date.parse(wallClock + ':00Z')
  const ahead = (t: number) => { const p = Object.fromEntries(clock.formatToParts(t).map(x => [x.type, Number(x.value)])); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - t }
  // The second look settles times just after the clocks change.
  return new Date(wanted - ahead(wanted - ahead(wanted)))
}
