import { addDays, dateOf, stamp } from './time'

/** A repeating calendar event that the phone's own calendar app rings, since a closed web app can't. */
export function dailyAlarm(shop: string, time: string, now: Date) {
  const compact = (s: string) => s.replace(/[-:]/g, '') + '00'
  const start = `${addDays(dateOf(stamp(now)), 1)}T${time}`
  const text = (s: string) => s.replace(/[\\;,]/g, '\\$&').replace(/\n/g, '\\n')
  const summary = text(`${shop}: check texts to send`)
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Maisy Dae Grooming//EN', 'BEGIN:VEVENT',
    'UID:daily-texts@maisy-dae-grooming', `DTSTAMP:${now.toISOString().replace(/[-:]|\.\d+/g, '')}`,
    `DTSTART:${compact(start)}`, 'DURATION:PT5M', 'RRULE:FREQ=DAILY', `SUMMARY:${summary}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:PT0M', `DESCRIPTION:${summary}`, 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR', '',
  ].join('\r\n')
}
