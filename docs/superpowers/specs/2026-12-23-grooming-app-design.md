# Grooming shop app: design

Items marked **(my call)** were not discussed. Change any that are wrong for the shop.

## What it is and why

A scheduling app for one pet grooming shop, simpler than GrooMore or Groomer.io and fitted to how the shop works. Its core job is to cut no-shows and phone calls by texting clients automatically.

## Goals

- See the day at a glance, and know who has confirmed.
- Book in under a minute, without double-booking.
- Text confirmations and reminders without anyone thinking about it.
- Put safety notes where the groomer will see them.
- Notice which pets are due back.

## Not in this version

Online booking comes next, then deposits and no-show fees, then route planning. Also left out: taking payments, separate staff logins, commissions, reports, waitlist, waivers and report cards.

## What would make it a failure

- Texting someone who said stop, or never agreed.
- Texting the same thing twice, or the wrong time.
- A client replying "can't make it" and nobody at the shop seeing it.
- Losing the client book.

## Approaches

| | Good | Bad |
|---|---|---|
| **1. One small web app with its own database file (chosen)** | One thing to run and back up. Reminders run inside it. Low hosting cost. | Needs an always-on host with a permanent disk. |
| 2. Several hosted services (site, database, scheduled jobs) | Grows easily to many shops | More accounts and more to break, for scale one shop doesn't need |
| 3. No-code tool plus a texting add-on | Quick start | Double-booking and reply rules are hard to get right; monthly fees |

Option 1 fits the "web app for phones and computers, one shop" design you approved.

## Screens

```
 Today · Tue Jan 12              [+ Book]
 ! 1 new reply   Dana: "running late"
 ------------------------------------------
  9:00  BELLA   Full groom, 2h   CONFIRMED
        Dana R.                 [Check in]
        ! BITES when nails are done
 11:00  MAX     Bath, 1h       UNCONFIRMED
        Sam K.                  [Check in]
        ! Rabies expired Jan 3
  1:00  COCO    Full groom, 2h  CHECKED IN
        Lee P.          [Ready, text owner]
```

- **Today:** each appointment is unconfirmed, confirmed, checked in, ready, done, cancelled or no-show, with one button for the usual next step. New replies and failed texts sit at the top.
- **Week:** seven columns on a computer, a list on a phone.
- **Book:** pick pet, service, day and time. Length and price are filled in and can be changed.
- **Clients and pets:** phone, texting permission, breed, size, coat, temperament, vaccines with expiry dates, photos and visit history.
- **Due back:** pets due for a groom, each with a one-tap text.
- **Messages:** everything sent and received.
- **Settings:** shop details, services and prices by size, and the wording of every text.

## Booking rules

- **Suggested length:** what this pet was booked for last time it had this service. If it's new, the service's time for the pet's size, plus extra minutes for any coat that isn't short.
- **Double-booking:** blocked. A setting says how many pets the shop can groom at once, starting at 1 **(my call)**. A pet can never be in two overlapping appointments. Back-to-back is fine.
- **Warnings:** the pet's safety note, and any vaccine that will be expired on the appointment day. "No vaccines on file" shows as a softer note. Warnings don't block booking.
- **Moving** an appointment makes it unconfirmed again and restarts its reminders.
- **Mis-taps:** check in, ready, done and no-show can be stepped back. Cancelled can't, because the slot may be taken.

## Texts

| Text | When |
|---|---|
| Booked | At booking |
| Reminder | Two days before, same time of day |
| Nudge | 9 AM the day before, only if still unconfirmed |
| Moved / Cancelled | When it happens; can be switched off each time |
| Ready for pickup | One tap |
| Due back | One tap, never automatic |

- **Hours:** texts go out from 9 AM to 8 PM shop time; anything later waits until 9 AM **(my call)**. "Ready" always goes immediately.
- **Short notice:** if the reminder time had already passed at booking, that reminder is skipped.
- **Permission:** nobody is texted unless "agreed to texts" is ticked, and the date is saved. "Due back" texts need a second tick, because rules on promotional texts are stricter **(my call)**.
- **Confirming:** C, CONFIRM, Y or YES confirms the appointment most recently asked about, plus that client's others the same day. The client gets a short thank-you.
- **Any other reply** appears on Today for a person to handle.
- **STOP** ends all texts to that client. Twilio also treats the word CANCEL as STOP, so a client replying "cancel" about an appointment will be opted out. The reply still shows on Today so someone can call.
- **Pets that have died or moved away** can be marked inactive. Their future appointments are cancelled silently and no text mentions them again **(my call)**.
- **Practice mode:** until a Twilio account is connected, texts are recorded but not sent, and a banner says so.

## How it's made (my calls)

TypeScript on Node 22, pages built on the server, and a single SQLite database file. One shop password. A nightly backup keeps 14 days, and Settings has a download button, because backups on the same disk don't survive losing the disk.

## What the shop needs to provide

- Shop name, phone, time zone, hours, services, prices and usual times
- Before real texting: a Twilio account and carrier registration, which can take days or weeks
- Before going live: a host with a permanent disk
