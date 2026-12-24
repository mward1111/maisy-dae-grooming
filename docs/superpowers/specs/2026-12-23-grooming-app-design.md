# Maisy Dae Grooming: app design (one device, no texting service)

Replaces the first version, which used a paid host and Twilio. **(my call)** marks choices nobody has confirmed.

## What it is and why

A scheduling app for one grooming shop, running on one device with no monthly cost. It cuts no-shows by telling you who needs a text and writing it; you press send from your own phone.

## Decided

- The name is Maisy Dae Grooming. The icon is the shop's photo of Maisy, and the app's aqua and tan come from it.
- One shop, one device. The client list is stored on that device and never leaves it, except in backups you save.
- No Twilio. Texts open in the device's own messages app with number and wording filled in. Replies arrive there like any other text.
- Services, prices and times come preset and are adjustable for the shop, for one pet, and for one booking.
- Online booking, deposits, route planning, automatic texting, staff logins and reports are not in this version.

## What would make it a failure

- Losing the client book.
- Texting about a pet that has died, or giving an old appointment time.
- Claiming a text was sent when it wasn't.
- Double-booking.

## Approaches

| | Good | Bad |
|---|---|---|
| **1. Web app installed on the device (chosen)** | Free, works offline, no app store, runs on any phone or computer | No notifications while closed; needs a free web address to install from |
| 2. App store app | Real notifications | Developer fees, store review, separate iPhone and Android versions |
| 3. Hosted app | Several devices, notifications | Monthly cost; you chose one device |

## Screens

- **Today:** the day's pets in order with status, warnings and one button for the next step. Shows how many texts are waiting.
- **Week:** seven columns on a wide screen, a list on a phone.
- **Book:** pet, services, length and price (filled in), day, and the open times that fit.
- **Clients:** search by client, pet or phone. Pet pages hold size, coat, safety note, vaccines, photo, usual service and past visits.
- **Texts:** waiting to send, pets due back, and history.
- **Settings:** shop details, services, wording, daily reminder, backup.

## Rules

- **Length and price:** the pet's saved usual if the same services are picked; otherwise the length of its last finished visit with those services, at current prices; otherwise the shop presets for its size, plus extra minutes for coats that aren't short.
- **Double-booking** is blocked. "Pets at once" starts at 1. One pet can't be in two places. Back-to-back is fine.
- **Warnings:** safety note, and vaccines expired by the appointment day.
- **Moving** an appointment makes it unconfirmed and asks for a new text.
- **Texts:** booked or moved straight away; reminder from two days before (adjustable); nudge the day before if still unconfirmed; cancelled; ready for pickup; due back. At most one waiting text per appointment.
- **After you tap Text,** the app asks whether it was sent, because it can't know.
- **Clients who prefer calls** get a Call button. Clients can be left out of due-back texts.
- **Inactive pets:** future appointments are cancelled and nothing more is suggested.

## Limits to be honest about

- **No alerts while closed.** Settings makes a daily calendar alarm ("Check texts to send") that the phone's own calendar rings.
- **Device loss.** The app asks for a backup every 7 days. A backup file restores everything, photos included.
- **iPhone:** add it to the home screen before entering clients. Safari may delete a website's saved data after a week unused, and the home-screen copy keeps its own separate data.

## How it's made (my calls)

TypeScript and Preact, built into a single HTML file, with data in the browser's IndexedDB. Times are stored as shop wall-clock times, so clock changes can't shift them.

## Added December 24: several devices, notifications, tax, month view

Requested by the shop. This replaces "one shop, one device" and the limit on notifications above.

- **Several devices, free.** Each device keeps the full book and works offline. A small server on the shop's own free Cloudflare account passes changes between them. Supabase was ruled out because free projects pause after a week unused.
- **Privacy (my call).** Everything is encrypted on the device with a key locked by the shop password. The server stores only encrypted records, times of alerts, and device names.
- **Two people editing at once.** Changes merge field by field. An appointment's time and status move together, so confirming an old time can't confirm a new one. Two offline bookings for the same time are both kept and marked double-booked.
- **Notifications.** Sent by the server at a set time each day there are texts to send, and optionally before each appointment. They cover the next two weeks after any device was last opened.
- **Tax.** One rate, added on top, switchable per service and editable per visit. A visit keeps the tax it was given.
- **Month view.** Visits per day, with the month's finished visits, income and tax.
- **Updates.** Old data is converted, with the original kept. Five daily copies stay on each device. The app says when a new version is ready.
- **The app's address doesn't change,** because a new address would hide data already saved.
- **Apple and Google Calendar.** One-way, through a private link the calendar app subscribes to. The link holds the key; the server stores only the link's hash and the locked calendar. Google checks for changes on its own schedule, up to a day apart.

## Recurring appointments (December 24)

Requested by the shop. Booking can repeat every 1 to 52 weeks, starting from the pet's own "weeks between visits", for a chosen number of visits up to a year ahead.

- Every date is shown before booking. Any can be changed or skipped, and ones that don't fit must be. All are booked, or none.
- Each visit is a normal appointment with its own price, status, reminders and calendar entry, linked by a shared `series` number.
- Moving or cancelling asks "just this visit" or "this and all later ones". Later visits move by the same number of days to the same time; ones that don't fit stay put and are named.
- The client gets one text listing the dates.
- **What to text is worked out, not remembered.** Each text records what it told the client: every visit's time, or that it's off. The app compares the latest of those with the book and offers a text whenever they differ. It doesn't matter which device made a change, or in what order.
  - Each record names the earlier ones it replaces, so clocks that disagree don't matter. If two devices told a client different things without knowing of each other, both count until a newer text settles it.
  - A text that was tapped but never answered raises a doubt and settles nothing. If it can't be ruled out, a cancellation names every time the client may expect.
  - Skipping a text, or leaving "let them know" off, means the client was told in person. So does the pet arriving.
  - `test/belief.test.ts` checks all this with a pretend client who reads the texts, and `test/oneoff.test.ts` covers ordinary single visits.
- With several visits still ahead, any news goes as the full list, because "Bella's appointment is now…" wouldn't say which.
- A cancellation is offered even if no text ever went out, since the client may have been told in person.
- Coming back to a shop never deletes anything there. What was deleted while away comes back.
- Prices don't change on visits already booked **(my call)**.

## Several pets of one client together (December 24)

Requested by the shop: one booking for all of a client's pets coming at once.

- Pick the pets together, or start with one and add the others. Each keeps its own services, length, price, tax, usual, warnings and history.
- They share one arrival time. The shop is blocked for all their lengths added up, one after another, and they take one place whatever "pets at once" says **(my call)**.
- The client gets one text naming all of them, for booking, moves, reminders, cancellations and pickup. The pickup text waits until the last one is ready.
- Moving and cancelling ask "all of them" or "just this one". Checking in acts on all of them. Works with repeat visits.
- A pet that was moved away can come back to the same time and joins the others again, if the whole visit fits.
- "This and all later ones" for all pets covers every later date any of them is on.
- A pickup text remembers which pets it named, so one that arrives later gets its own.
- In the data each pet still has its own appointment. They share a `family` number, and count as together while they start at the same time.
