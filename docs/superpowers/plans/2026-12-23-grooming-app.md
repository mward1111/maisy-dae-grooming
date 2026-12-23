# Grooming Shop App Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A phone-and-computer web app that runs one grooming shop's calendar and texts its clients automatically.

**Architecture:** One Node process serves server-rendered pages and runs a once-a-minute texting job against one SQLite file. Rules live in plain functions taking `(db, ..., now)`, so tests control the clock. Every text goes through a `messages` table whose unique key makes double-sending impossible.

**Tech Stack:** Node 22, TypeScript 7.1.2, hono 5.0.5 (with `hono/jsx`), @hono/node-server 2.1.13, better-sqlite3 13.2.0, luxon 3.7.2, twilio 6.4.1; dev: tsx 4.23.16, vitest 5.1.2. This set was installed and exercised together before planning.

**Spec:** `docs/superpowers/specs/2026-12-23-grooming-app-design.md`

## Global Constraints

- Instants are stored as UTC ISO strings (`2027-01-12T19:00:00.000Z`); calendar dates as `YYYY-MM-DD`; money as integer cents; phones as `+1XXXXXXXXXX`.
- All date arithmetic happens in the shop's time zone, through `src/time.ts`.
- Rule functions never read the clock; `now: Date` is a parameter.
- Texts go out from 9:00 to 20:00 shop time, except `ready` and the automatic thank-you to a reply.
- No text without `text_ok_at`, after `opted_out_at`, or about an inactive pet. `rebook` also needs `promo_ok_at`.
- Statuses: `unconfirmed confirmed checked_in ready done cancelled no_show`.
- Text kinds: `booked reminder nudge moved cancelled ready rebook`.
- Screens work at 375px wide, tap targets are at least 44px, and status is always a word as well as a colour.
- No secrets in the repo. Tests never contact Twilio.
- `npm test` runs `tsc && vitest run`.

## Review Focus

1. A client replies C to an old text after the appointment moved: the new time must not become confirmed. (Task 6)
2. The server restarts mid-send, or was down when a reminder was due: never send twice, and never send a stale "tomorrow". (Tasks 5, 6)
3. Clocks change between booking and appointment: the reminder keeps the same local time of day. (Task 5)
4. The Book button is double-tapped, or two phones book the same slot: one appointment, one text. (Task 4)
5. A pet is marked inactive with a text waiting: nothing about it is sent. (Task 5)

## Files

| File | Responsibility |
|---|---|
| `src/db.ts` | Open the database, schema, default rows |
| `src/time.ts`, `src/phone.ts` | Time zone and phone conversion |
| `src/settings.ts` | Shop settings and text wording |
| `src/clients.ts` | Clients, pets, vaccines, warnings |
| `src/services.ts` | Services, prices, suggested length |
| `src/appointments.ts` | Book, move, change status |
| `src/texts.ts` | Rendering, queueing, reminder timing |
| `src/sms.ts` | Practice and Twilio senders, sending the queue |
| `src/inbound.ts` | Replies, opt-out, delivery results |
| `src/rebook.ts` | Pets due back |
| `src/web/ui.tsx`, `static/app.css` | Page frame, shared pieces, theme values |
| `src/web/*.tsx` | One file per group of pages |
| `src/app.ts`, `src/main.ts` | Assemble routes; start server and jobs |
| `src/backup.ts` | Nightly copy |

---

### Task 1: Project, database, time and phone

**Files:**
- Create: `package.json`, `tsconfig.json`, `.gitignore` (`node_modules data .env`), `src/db.ts`, `src/time.ts`, `src/phone.ts`, `src/settings.ts`
- Test: `test/time.test.ts`, `test/phone.test.ts`, `test/settings.test.ts`, `test/helpers.ts`

**Interfaces:**
- Produces:
  - `openDb(path: string): Db` (turns on foreign keys and WAL, applies the schema, inserts default settings and wording if absent)
  - `toUtc(date: string, time: string, zone: string): string | null` (null if either is malformed)
  - `localDate(utc: string, zone: string): string`; `dateLabel(utc, zone): string` → `Tue Jan 12`; `timeLabel(utc, zone): string` → `2:00 PM`
  - `addLocalDays(utc: string, days: number, zone: string): string`; `atLocalTime(utc: string, time: string, zone: string): string` (same local date, given time)
  - `nextTextTime(now: Date, zone: string): string` (`now` if within 9:00–20:00, otherwise the next 9:00)
  - `normalizePhone(raw: string): string | null`; `formatPhone(e164: string): string` → `(555) 234-5678`, used wherever a phone is shown or texted
  - `getSettings(db): Settings`; `saveSettings(db, s: Settings): void`; `getTemplate(db, kind: Kind): string`; `saveTemplate(db, kind: Kind, body: string): { ok: true } | { ok: false; error: string }`
  - `test/helpers.ts`: `testDb(): Db` (`:memory:`)

Schema:

```sql
create table settings (id integer primary key check (id = 1), shop_name text not null, shop_phone text not null,
  timezone text not null, open_time text not null, close_time text not null, capacity integer not null check (capacity >= 1));
create table templates (kind text primary key, body text not null);
create table clients (id integer primary key, first_name text not null, last_name text not null default '',
  phone text not null unique, email text not null default '', notes text not null default '',
  text_ok_at text, promo_ok_at text, opted_out_at text);
create table pets (id integer primary key, client_id integer not null references clients(id), name text not null,
  breed text not null default '', size text not null check (size in ('small','medium','large','xlarge')),
  coat text not null check (coat in ('short','long','curly','double')), alert text not null default '',
  temperament text not null default '', notes text not null default '',
  rebook_weeks integer not null default 6, active integer not null default 1);
create table vaccines (id integer primary key, pet_id integer not null references pets(id), name text not null, expires_on text not null);
create table photos (id integer primary key, pet_id integer not null references pets(id), file text not null, added_at text not null);
create table services (id integer primary key, name text not null, coat_extra_minutes integer not null default 0, active integer not null default 1);
create table service_sizes (service_id integer not null references services(id), size text not null, minutes integer not null,
  price_cents integer not null, primary key (service_id, size));
create table appointments (id integer primary key, pet_id integer not null references pets(id), service_id integer not null references services(id),
  starts_at text not null, ends_at text not null, price_cents integer not null, notes text not null default '',
  status text not null default 'unconfirmed', moves integer not null default 0, time_set_at text not null);
create index appointments_start on appointments (starts_at);
create table messages (id integer primary key, direction text not null check (direction in ('in','out')), kind text,
  client_id integer references clients(id), pet_id integer references pets(id), appointment_id integer references appointments(id),
  phone text not null, body text not null, status text not null, dedupe_key text unique, provider_sid text unique,
  error text, send_after text, created_at text not null, sent_at text, read_at text);
```

Default settings: `My Grooming Shop`, empty phone, `America/New_York`, `08:00`, `18:00`, capacity 1. Default wording:

| Kind | Body |
|---|---|
| booked | `Hi {client}, {pet} is booked at {shop} on {date} at {time}. Reply C to confirm or call {phone} to change. Reply STOP to opt out.` |
| reminder | `Reminder: {pet} is due at {shop} on {date} at {time}. {confirm}Call {phone} to change.` |
| nudge | `Hi {client}, we haven't heard back about {pet} tomorrow at {time} at {shop}. Reply C to confirm or call {phone}.` |
| moved | `Hi {client}, {pet}'s appointment at {shop} is now {date} at {time}. Reply C to confirm or call {phone} to change.` |
| cancelled | `Hi {client}, {pet}'s appointment at {shop} on {date} at {time} is cancelled. Call {phone} to rebook.` |
| ready | `{pet} is all done and ready for pickup at {shop}!` |
| rebook | `Hi {client}, {pet} is due for a groom at {shop}. Reply here or call {phone} to book. Reply STOP to opt out.` |

- [ ] **Step 1: Create the project files** (scripts: `start` = `tsx --env-file-if-exists=.env src/main.ts`, `test` = `tsc && vitest run`), run `npm install`, and commit the lockfile with this task.
- [ ] **Step 2: Write the failing tests**

```ts
const NY = 'America/New_York'
test('local to UTC', () => {
  expect(toUtc('2027-01-12', '14:00', NY)).toBe('2027-01-12T19:00:00.000Z')
  expect(toUtc('2027-02-30', '14:00', NY)).toBeNull()
})
test('days keep local time across the clock change', () => // clocks change Mar 14 2027
  expect(addLocalDays('2027-03-15T14:00:00.000Z', -2, NY)).toBe('2027-03-13T15:00:00.000Z'))
test('labels', () => {
  expect(dateLabel('2027-01-12T19:00:00.000Z', NY)).toBe('Tue Jan 12')
  expect(timeLabel('2027-01-12T19:00:00.000Z', NY)).toBe('2:00 PM')
})
test('late texts wait for 9 AM', () => {
  expect(nextTextTime(new Date('2027-01-13T02:00:00Z'), NY)).toBe('2027-01-13T14:00:00.000Z') // 9 PM
  expect(nextTextTime(new Date('2027-01-12T15:00:00Z'), NY)).toBe('2027-01-12T15:00:00.000Z') // 10 AM
})
test('phones', () => {
  expect(normalizePhone('(555) 234-5678')).toBe('+15552345678')
  expect(normalizePhone('1-555-234-5678')).toBe('+15552345678')
  expect(normalizePhone('234-5678')).toBeNull()
})
test('wording is checked', () => {
  expect(saveTemplate(db, 'ready', 'Hi {pett}').ok).toBe(false)       // unknown placeholder
  expect(saveTemplate(db, 'booked', 'Booked {date}').ok).toBe(false)  // booked and rebook must contain STOP
  expect(saveTemplate(db, 'ready', '{pet} is ready').ok).toBe(true)
})
```

- [ ] **Step 3: Run** `npm test`. Expected: FAIL, modules not found.
- [ ] **Step 4: Implement the interfaces above.**
- [ ] **Step 5: Run** `npm test`. Expected: PASS.
- [ ] **Step 6: Commit** `feat: project, database, time and settings`

### Task 2: Clients, pets and warnings

**Files:** Create `src/clients.ts`; Test `test/clients.test.ts`

**Interfaces:**
- Consumes: `normalizePhone`, `openDb`
- Produces:
  - `saveClient(db, input: ClientInput, now: Date): { ok: true; id: number } | { ok: false; error: 'bad_phone' | 'phone_taken' | 'name_required' }`; `ClientInput = { id?: number; firstName; lastName; phone; email; notes: string; textOk: boolean; promoOk: boolean }`
  - `savePet(db, input: PetInput): number`; `PetInput` carries every editable `pets` column in camelCase, with `id?`
  - `addVaccine(db, petId, name, expiresOn): void`; `removeVaccine(db, id): void`
  - `getClient(db, id)`, `getPet(db, id)`, `petsOf(db, clientId)`, `searchClients(db, q: string)` (matches client name, pet name or phone digits)
  - `warnings(db, petId: number, onDate: string): { level: 'danger' | 'note'; text: string }[]`

Rules: ticking a permission stamps `now` and keeps the original stamp on later saves; unticking clears it. `opted_out_at` is changed only by the client's own texts, never by this form.

- [ ] **Step 1: Write the failing tests**

```ts
test('warnings use the appointment day, not today', () => {
  addVaccine(db, pet, 'Rabies', '2027-01-10')
  expect(warnings(db, pet, '2027-01-10')).toEqual([{ level: 'danger', text: 'BITES' }])
  expect(warnings(db, pet, '2027-01-12')).toEqual([
    { level: 'danger', text: 'BITES' }, { level: 'danger', text: 'Rabies expired Jan 10' }])
})
test('no vaccines is a note', () =>
  expect(warnings(db, calmPet, '2027-01-12')).toEqual([{ level: 'note', text: 'No vaccines on file' }]))
test('one client per phone', () =>
  expect(saveClient(db, { ...dana, phone: '555.234.5678' }, now)).toEqual({ ok: false, error: 'phone_taken' }))
test('permission keeps its first date', () => { /* save twice with textOk: true, now then later */
  expect(getClient(db, id).text_ok_at).toBe(now.toISOString()) })
test('search', () => {
  for (const q of ['dana', 'bella', '234-5678']) expect(searchClients(db, q).map(c => c.id)).toEqual([id]) })
```

- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.** Move the shared Dana, Bella and service fixtures into `test/helpers.ts` as `seed(db)`, returning their ids.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: clients, pets and warnings`

### Task 3: Services and suggested length

**Files:** Create `src/services.ts`; Test `test/services.test.ts`

**Interfaces:**
- Produces:
  - `saveService(db, input: { id?: number; name: string; coatExtraMinutes: number; active: boolean; sizes: Record<Size, { minutes: number; priceCents: number }> }): number`
  - `listServices(db, opts?: { includeInactive?: boolean }): Service[]`
  - `suggest(db, petId: number, serviceId: number): { minutes: number; priceCents: number; from: 'last_visit' | 'service' }`

- [ ] **Step 1: Write the failing tests** for a large curly pet; service large = 90 min and $80, coat extra 30

```ts
test('new pet: size plus coat', () =>
  expect(suggest(db, pet, svc)).toEqual({ minutes: 120, priceCents: 8000, from: 'service' }))
test('last done visit of the same service sets the length; price stays current', () => {
  insertAppointment(db, { pet, svc, minutes: 150, priceCents: 7500, status: 'done' })
  insertAppointment(db, { pet, svc, minutes: 60, priceCents: 7500, status: 'cancelled', later: true })
  expect(suggest(db, pet, svc)).toEqual({ minutes: 150, priceCents: 8000, from: 'last_visit' })
})
```

- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement**, adding `insertAppointment` (a raw insert) to `test/helpers.ts`.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: services and suggested length`

### Task 4: Appointments

**Files:** Create `src/appointments.ts`; Test `test/appointments.test.ts`

**Interfaces:**
- Consumes: `toUtc`, `getSettings`, `getPet`
- Produces:
  - `book(db, input: { petId; serviceId: number; date; time: string; minutes; priceCents: number; notes: string }, now: Date): Booked`; `Booked = { ok: true; id: number } | { ok: false; error: BookError }`
  - `BookError = 'bad_time' | 'bad_minutes' | 'in_past' | 'pet_inactive' | 'pet_busy' | 'slot_full'`
  - `move(db, id, input: { date; time: string; minutes: number }, now): Booked`
  - `setStatus(db, id, to: Status, now): boolean` (false if not allowed)
  - `deactivatePet(db, petId, now): void` (sets inactive, cancels future appointments)
  - `getAppointment(db, id): ApptView`; `appointmentsBetween(db, fromUtc, toUtc): ApptView[]`; `ApptView` is the appointment row plus `pet_name, client_id, client_name, client_phone, service_name`

Rules:
- Minutes must be 5–600. `in_past` means before the start of today in shop time, so a walk-in earlier today can be logged.
- Check `pet_busy` before `slot_full`. Only `cancelled` frees a slot. Intervals are half-open. The slot is full if, at the new start or at any existing start inside the new interval, `capacity` or more others are under way.
- Check and write in one transaction. `move` ignores the appointment itself, sets `unconfirmed`, adds 1 to `moves`, sets `time_set_at = now`, and is allowed only from `unconfirmed` or `confirmed`.
- Allowed changes: unconfirmed → confirmed, checked_in, cancelled, no_show; confirmed → unconfirmed, checked_in, cancelled, no_show; checked_in → confirmed, ready, done; ready → checked_in, done; done → ready; no_show → unconfirmed.

- [ ] **Step 1: Write the failing tests** (capacity 1 unless stated; `at(time, minutes, pet?)` books on 2027-01-12)

```ts
test('overlap blocked, back-to-back allowed', () => {
  expect(at('10:00', 60).ok).toBe(true)
  expect(at('10:30', 60, max)).toEqual({ ok: false, error: 'slot_full' })
  expect(at('11:00', 60, max).ok).toBe(true)
})
test('double tap makes one appointment', () => {
  at('10:00', 60)
  expect(at('10:00', 60)).toEqual({ ok: false, error: 'pet_busy' })
})
test('capacity 2 counts pets at the same moment', () => {
  setCapacity(2); at('10:00', 60, bella); at('11:00', 60, max)
  expect(at('10:30', 60, coco).ok).toBe(true)
  expect(at('10:45', 30, rex)).toEqual({ ok: false, error: 'slot_full' })
})
test('cancelling frees the slot', () => { /* book, cancel */ expect(at('10:00', 60, max).ok).toBe(true) })
test('moving resets confirmation', () => { /* book, confirm, move to 13:00 */
  expect(getAppointment(db, id)).toMatchObject({ status: 'unconfirmed', moves: 1, time_set_at: later.toISOString() }) })
test('nudging its own time is not a clash', () => { /* 10:00 to 10:15 */ expect(result.ok).toBe(true) })
test('cancelled is final', () => expect(setStatus(db, cancelledId, 'confirmed', now)).toBe(false))
test('yesterday is refused, earlier today is not', () => { /* now = 15:00 on 2027-01-12 */
  expect(bookOn('2027-01-11', '10:00')).toEqual({ ok: false, error: 'in_past' })
  expect(bookOn('2027-01-12', '10:00').ok).toBe(true) })
```

- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: booking, moving and status rules`

### Task 5: Writing and timing texts

**Files:** Create `src/texts.ts`; Test `test/texts.test.ts`

**Interfaces:**
- Consumes: `getTemplate`, `nextTextTime`, `addLocalDays`, `atLocalTime`, `getAppointment`
- Produces:
  - `type Queued = 'queued' | 'duplicate' | 'not_allowed'`
  - `queueForAppointment(db, kind: Exclude<Kind, 'rebook'>, appointmentId: number, now: Date): Queued`
  - `queueRebook(db, petId: number, now: Date): Queued`
  - `mayText(db, clientId: number, petId: number, kind: Kind): boolean`
  - `queueDueReminders(db, now: Date): number`
  - `dropWaiting(db, appointmentId: number): void` (queued rows become `dropped`)

Rules:
- Out-message statuses: `queued sending sent delivered failed dropped`.
- Keys: `booked:{id}`, `cancelled:{id}`, `ready:{id}`, `{kind}:{id}:{moves}` for reminder, nudge and moved, `rebook:{petId}:{local date}`.
- `send_after` is `now` for `ready` and `nextTextTime(now)` otherwise. `{client}` is the first name. `{confirm}` is `Reply C to confirm. ` when unconfirmed, otherwise empty.
- Apart from `ready`, nothing is queued (`not_allowed`) if `send_after` would be at or after the appointment's start.
- `move` and `setStatus(..., 'cancelled')` call `dropWaiting` themselves, so an out-of-date text is dropped even when staff choose not to text the client.
- `queueDueReminders` does nothing outside 9:00–20:00. For each future unconfirmed or confirmed appointment:
  - Nudge is due at 9:00 the local day before, if unconfirmed, and only while it is still that local day.
  - Reminder is due at `addLocalDays(starts_at, -2)`, raised to 9:00 or pulled back to 19:59 if outside texting hours, for 24 hours after that moment.
  - Skip either if its due moment is before `time_set_at`. Skip the reminder if the nudge is due now or was already queued.

- [ ] **Step 1: Write the failing tests** (Bella, Tue 2027-01-12 14:00 New York, booked Jan 4; `run(local)` calls `queueDueReminders` at that local time and returns the kinds queued)

```ts
test('booked wording', () => expect(bodyOf('booked')).toBe(
  'Hi Dana, Bella is booked at Paws on Tue Jan 12 at 2:00 PM. Reply C to confirm or call (555) 111-2222 to change. Reply STOP to opt out.'))
test('reminder once, two days before', () => {
  expect(run('2027-01-10 13:59')).toEqual([])
  expect(run('2027-01-10 14:00')).toEqual(['reminder'])
  expect(run('2027-01-10 14:01')).toEqual([])
})
test('confirmed clients get a reminder without "Reply C", and no nudge', () => {
  confirm(); run('2027-01-10 14:00')
  expect(bodyOf('reminder')).toBe('Reminder: Bella is due at Paws on Tue Jan 12 at 2:00 PM. Call (555) 111-2222 to change.')
  expect(run('2027-01-11 09:00')).toEqual([])
})
test('nudge the day before', () => { run('2027-01-10 14:00'); expect(run('2027-01-11 09:00')).toEqual(['nudge']) })
test('after downtime: only the nudge', () => expect(run('2027-01-11 10:00')).toEqual(['nudge']))
test('no stale "tomorrow" on the day itself', () => expect(run('2027-01-12 09:30')).toEqual([]))
test('booked at short notice: no late reminder', () => { /* booked Jan 11 12:00 */ expect(run('2027-01-11 12:01')).toEqual([]) })
test('same local time across the clock change', () => { /* Mon 2027-03-15 10:00 */
  expect(run('2027-03-13 09:59')).toEqual([]); expect(run('2027-03-13 10:00')).toEqual(['reminder']) })
test('moving there and back still texts each time', () => { /* A to B to A to B */ expect(countKind('moved')).toBe(3) })
test('permissions', () => {
  expect(queueFor(noPermission, 'booked')).toBe('not_allowed')
  expect(queueFor(optedOut, 'ready')).toBe('not_allowed')
  expect(queueRebook(db, petWithoutPromo, now)).toBe('not_allowed')
  expect(queueRebook(db, inactivePet, now)).toBe('not_allowed')
})
test('no reminder after a nudge was answered', () => { run('2027-01-11 10:00'); confirm(); expect(run('2027-01-11 10:05')).toEqual([]) })
test('booked at 9 PM for 8 AM: too late to text', () => expect(queueLateBooking()).toBe('not_allowed'))
test('quiet cancel still drops the waiting text', () => { /* booked 9 PM for 2 PM next day, then setStatus cancelled */
  expect(messageStatus('booked')).toBe('dropped') })
```

- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement**, and make `deactivatePet` call `dropWaiting` for each appointment it cancels. Add the test `queued text is dropped when the pet becomes inactive`, asserting status `dropped`.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: text wording and reminder timing`

### Task 6: Sending and receiving

**Files:** Create `src/sms.ts`, `src/inbound.ts`; Test `test/sms.test.ts`, `test/inbound.test.ts`

**Interfaces:**
- Consumes: `mayText`, `setStatus`, `normalizePhone`
- Produces:
  - `interface Sms { practice: boolean; send(to: string, body: string): Promise<{ sid: string }> }`
  - `practiceSms(): Sms` (sids `SIM-` plus a UUID); `twilioSms(cfg: { accountSid; authToken; from; publicUrl: string }): Sms` (sets `statusCallback` to `{publicUrl}/hooks/sms-status`, 15-second timeout)
  - `flush(db, sms: Sms, now: Date): Promise<{ sent: number; failed: number }>`
  - `retry(db, messageId: number, now: Date): boolean` (failed rows only; except for `ready` and `rebook`, false once the appointment has started, or if the text was created before `time_set_at` and so names an old time)
  - `handleInbound(db, m: { from; body; sid: string }, now: Date): { reply: string | null }`
  - `handleDelivery(db, sid: string, status: string, errorCode?: string): void`
  - `needsAttention(db, now: Date): { replies: Message[]; failed: Message[] }`; `markRead(db, id, now): void`

Rules:
- `flush` takes queued rows with `send_after <= now`. It re-checks `mayText` (otherwise `dropped`), sets `sending`, sends, then sets `sent` with the sid, or `failed` with the error. It never picks up `sending` rows; ones older than 10 minutes are listed as failed with "May not have been sent". Overlapping `flush` calls share one run.
- Every inbound text is stored once by sid; a repeat returns `{ reply: null }`. Match ignoring case, surrounding spaces and end punctuation.
- C, CONFIRM, Y, YES: find the client's latest sent `booked`, `reminder`, `nudge` or `moved` text whose appointment is future and unconfirmed and whose `created_at >= time_set_at`. Confirm it and that client's other unconfirmed appointments the same local day. Reply `Thanks! {pets} confirmed for {date} at {time}.`, pets joined with `and`, using the earliest time. If nothing matches, leave it unread with no reply.
- STOP, STOPALL, UNSUBSCRIBE, CANCEL, END, QUIT, REVOKE, OPTOUT: set `opted_out_at`, leave unread, no reply (Twilio answers these). START, UNSTOP: clear `opted_out_at`.
- Everything else, including unknown numbers, stays unread. Successful confirmations are marked read.
- `handleDelivery`: `delivered` sets delivered; `undelivered` or `failed` sets failed with the code; anything else is ignored.

- [ ] **Step 1: Write the failing tests** (`fakeSms` records calls and can throw)

```ts
test('sends once', async () => { await Promise.all([flush(db, sms, now), flush(db, sms, now)]); expect(sms.calls).toHaveLength(1) })
test('interrupted send is reported, never repeated', async () => {
  setMessage({ status: 'sending', created_at: elevenMinutesAgo }); await flush(db, sms, now)
  expect(sms.calls).toHaveLength(0); expect(needsAttention(db, now).failed).toHaveLength(1) })
test('stop between queueing and sending wins', async () => { queueBooked(); text('STOP'); await flush(db, sms, now)
  expect(sms.calls).toHaveLength(0) })
test.each(['C', ' c. ', 'Yes!', 'confirm'])('%s confirms', body => {
  expect(text(body).reply).toBe('Thanks! Bella confirmed for Tue Jan 12 at 2:00 PM.'); expect(status(appt)).toBe('confirmed') })
test('two dogs the same day, not next month', () => { expect(text('C').reply).toBe('Thanks! Bella and Max confirmed for Tue Jan 12 at 1:00 PM.')
  expect(status(februaryAppt)).toBe('unconfirmed') })
test('C to an old text does not confirm a moved time', () => { /* booked text sent, moved, moved text still waiting */
  expect(text('C').reply).toBeNull(); expect(status(appt)).toBe('unconfirmed'); expect(unread()).toHaveLength(1) })
test('CANCEL opts out and is shown', () => { text('CANCEL'); expect(client().opted_out_at).not.toBeNull(); expect(unread()).toHaveLength(1)
  expect(status(appt)).toBe('unconfirmed') })
test('ordinary replies are shown', () => { text("can't make it"); expect(unread()[0].body).toBe("can't make it") })
test('an old time cannot be re-sent', () => { /* booked text failed, then moved */ expect(retry(db, failedId, later)).toBe(false) })
test('repeat delivery of one reply is stored once', () => { text('hi', 'SM1'); text('hi', 'SM1'); expect(unread()).toHaveLength(1) })
```

- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: send texts and handle replies`

### Task 7: Login, page frame and shared pieces

Before starting, run `ui-consistency:finding-patterns`. There are no pages yet, so this task's pieces become the pattern every later page follows.

**Files:** Create `src/app.ts`, `src/main.ts`, `src/web/ui.tsx`, `src/web/login.tsx`, `src/web/hooks.ts`, `static/app.css`, `.env.example`; Test `test/web.test.ts`

**Interfaces:**
- Produces:
  - `createApp(deps: { db: Db; sms: Sms; config: Config; clock: () => Date }): Hono`
  - `Config = { password: string; sessionSecret: string; dataDir: string; twilio?: { accountSid; authToken; from; publicUrl: string } }`; `loadConfig(env): Config` throws, naming any missing `APP_PASSWORD` or `SESSION_SECRET`, or a partly filled Twilio set
  - From `ui.tsx`: `Page({ title, active, practice, children })`, `Card`, `Field({ label, name, type, value, error, hint })`, `Select`, `Check`, `Button({ kind: 'primary' | 'plain' | 'danger' })`, `StatusTag({ status })`, `Warnings({ items })`, `Empty`, `Notice`
  - `test/helpers.ts`: `testApp()` → `{ app, db, sms, get(path), post(path, form) }`, logged in

Decisions:
- Env names: `APP_PASSWORD SESSION_SECRET DATA_DIR PORT TWILIO_ACCOUNT_SID TWILIO_AUTH_TOKEN TWILIO_FROM PUBLIC_URL`.
- 30-day signed cookie: HttpOnly, SameSite=Lax, Secure when `PUBLIC_URL` is https. Five wrong passwords lock login for 15 minutes. Everything except `/login`, `/static/*`, `/hooks/*` and `/health` needs login. `hono/csrf` covers all routes except `/hooks/*`.
- `POST /hooks/sms` and `/hooks/sms-status` check `X-Twilio-Signature` against `PUBLIC_URL` plus the path, and return 403 otherwise. They return 404 in practice mode.
- `main.ts` runs `queueDueReminders` then `flush` every 60 seconds. An error is logged and the next run still happens.
- Theme values in `app.css`: background `#f6f7f4`, surface `#ffffff`, text `#1c2a2e`, muted `#55656a`, line `#d9dedb`, accent `#0f5c63`, danger `#a3271f`, note `#7a5200`; spacing 4/8/12/16/24/32; radius 8; system font at 16px. Menu along the bottom on phones, at the left from 800px. Menu: Today, Week, Clients, Due back, Messages, Settings.

- [ ] **Step 1: Write the failing tests:** `/` without a cookie redirects to `/login`; the right password reaches `/`; the sixth attempt after five wrong ones returns 429 even with the right password; a post with `Origin: http://evil.test` returns 403; an unsigned `/hooks/sms` returns 403 and stores nothing, and a correctly signed one stores the message and returns TwiML; `Page` with `practice` contains `Practice mode: texts are not being sent`; a client named `<b>x</b>` appears escaped.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: login, page frame and shared pieces`

### Task 8: Clients, pets and settings pages

**Files:** Create `src/web/clients.tsx`, `src/web/settings.tsx`; Modify `src/app.ts`; Test `test/web-clients.test.ts`, `test/web-settings.test.ts`

**Interfaces:**
- Consumes: Tasks 1–3, `deactivatePet`, Task 7 pieces
- Produces: `/clients?q=`, `/clients/new`, `/clients/:id`, `/pets/new?client=`, `/pets/:id`, `/photos/:id`, `/settings`, `/settings/services/:id`, `/settings/texts`

Decisions:
- Permission labels: `Agreed to appointment texts` and `Also agreed to "due back" texts`. An opted-out client shows `Replied STOP on {date}. They must text START to get texts again.`
- Photos: JPEG, PNG or WebP, checked by file signature, up to 10 MB, saved in `{dataDir}/photos` under a random name and served only when logged in.
- The inactive button reads `Mark inactive`, with the hint `Cancels future appointments without texting the owner.` and a confirmation step.
- The wording page shows a sample of each text beside its box. Prices are entered in dollars.

- [ ] **Step 1: Write the failing tests:** creating a client then a pet shows both on `/clients/:id`; a bad phone redisplays the form with the typed values and `Enter a 10-digit phone number`; a taken phone shows `Another client already has this number`; `$80.50` saves as `8050`; wording with `{pett}` shows an error and leaves the old text saved; a `.jpg` containing text is refused; marking a pet inactive cancels its future appointment and sends nothing.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: client, pet and settings pages`

### Task 9: Today, week and booking pages

**Files:** Create `src/web/calendar.tsx`, `src/web/booking.tsx`, `static/booking.js`; Modify `src/app.ts`; Test `test/web-calendar.test.ts`

**Interfaces:**
- Consumes: Tasks 2–7
- Produces: `/?date=`, `/week?date=`, `/appointments/new?pet=&date=&time=`, `/appointments/:id`, `POST /appointments/:id/move`, `POST /appointments/:id/status`, `GET /api/suggest?pet=&service=&date=` → `{ minutes, priceCents, warnings }`

Decisions:
- One main button per row: unconfirmed and confirmed → `Check in`; checked_in → `Ready, text owner`, or `Ready` if the client can't be texted; ready → `Picked up`. Other changes are on the appointment page.
- Booking, moving, cancelling and ready each queue their text, then `flush` before redirecting. A failed text never undoes the change. Move and cancel have `Text the client`, ticked by default. Going back to ready does not text again.
- After booking, a notice says what happened: `Booked. Confirmation text sent.`, `Booked. The text will go out at 9 AM.` `Booked. No text: Dana hasn't agreed to texts.`, `Booked. No text: Dana replied STOP.` or `Booked. No text: it's too close to the appointment.`
- Errors keep the typed values: slot_full → `That time is full. Pick another time.`; pet_busy → `{pet} already has an appointment then.`; in_past → `That day has already passed.`
- `booking.js` fills in length and price from `/api/suggest`, but never overwrites a value the person has edited. The form works without it.

- [ ] **Step 1: Write the failing tests:** Today shows the pet, client, status word and `BITES`; booking sends exactly one `booked` text; a clash shows the message, keeps the values and sends nothing; posting the same booking twice leaves one appointment and one text; `Ready` sends one `ready` text, and stepping back then ready again still totals one; when `sms.send` throws, the appointment is still `ready` and Today lists the failed text; an unread reply appears on Today; the week view puts an 11 PM New York appointment on its local day.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: today, week and booking pages`

### Task 10: Due back and messages pages

**Files:** Create `src/rebook.ts`, `src/web/rebook.tsx`, `src/web/messages.tsx`; Modify `src/app.ts`; Test `test/rebook.test.ts`, `test/web-messages.test.ts`

**Interfaces:**
- Consumes: `queueRebook`, `flush`, `retry`, `markRead`, `handleInbound`
- Produces: `dueBack(db, now: Date): { petId; petName; clientId; clientName: string; lastVisit; dueOn: string; lastTexted: string | null; canText: boolean }[]`, sorted by `dueOn`; `/rebook`, `/messages`

Decisions: a pet is due when its last `done` visit plus `rebook_weeks` is within 7 days or past, it is active, and it has no future appointment that isn't cancelled. If texted in the last 14 days, show `Texted {date}` in place of the button. Messages offers `Send again` on failed texts and `Mark as handled` on replies. In practice mode only, it has a `Pretend a client replied` form that calls `handleInbound`.

- [ ] **Step 1: Write the failing tests**

```ts
test('due list', () => { // today 2027-02-16, 6-week pets
  // bella done Jan 12 (due Feb 23); max done Jan 20; coco done Jan 5 but booked Mar 1; rex done Jan 5, inactive
  expect(dueBack(db, now).map(p => p.petName)).toEqual(['Bella']) })
test('texted recently', () => { queueRebook(db, bella, now); expect(dueBack(db, now)[0].lastTexted).toBe('2027-02-16') })
```

Also: tapping the button twice sends one text; `Send again` sends a failed text; `Mark as handled` removes a reply from Today; the pretend form returns 404 when texting is live.

- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: due back and messages pages`

### Task 11: Backups, going live and a full walk-through

**Files:** Create `src/backup.ts`, `Dockerfile`, `README.md`, `scripts/demo.ts`; Modify `src/main.ts`, `src/web/settings.tsx`; Test `test/backup.test.ts`

**Interfaces:**
- Produces: `backup(db, dir: string, now: Date): Promise<string>` (writes `backup-YYYY-MM-DD.db` with SQLite's backup call, keeps the newest 14); `GET /settings/backup` downloads a fresh copy; `npm run demo` fills an empty database with sample clients and refuses if any client exists

- [ ] **Step 1: Write the failing tests:** a backup opens and contains the client; the 15th backup removes only the oldest; other files in the folder are untouched; the download needs login.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.** `main.ts` backs up at startup if today's file is missing, then once a day. The Dockerfile uses `node:22-slim`, with `DATA_DIR=/data`.
- [ ] **Step 4: Write the README:** running it, environment settings, hosting with a permanent disk, connecting Twilio (register, buy a number, set the reply address to `{PUBLIC_URL}/hooks/sms`, test with your own phone first), restoring a backup, and that photos are not inside the database backup.
- [ ] **Step 5: Run** `npm test`. Expected: PASS.
- [ ] **Step 6: Walk through it in a real browser** at 375px and 1280px with demo data: book, pretend to reply C, check in, ready, picked up, then due back. Expected: every step works, no sideways scrolling, no console errors. Run `ui-consistency:verifying` over the pages.
- [ ] **Step 7: Commit** `feat: backups, deployment and guide`
