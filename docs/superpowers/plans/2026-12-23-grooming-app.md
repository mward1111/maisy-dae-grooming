# Grooming Shop App (one device) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** An installable, offline scheduling app that keeps one shop's calendar and prepares its client texts.

**Architecture:** Plain functions in `src/logic` change a `State` object and take `now` as a parameter. `src/store.ts` runs each change inside one IndexedDB transaction, so two open tabs can't overwrite each other. Preact screens in `src/ui` only call those two layers.

**Tech Stack:** TypeScript, Preact, esbuild, vitest, fake-indexeddb; Gabarito and Figtree fonts built in.

**Spec:** `docs/superpowers/specs/2026-12-23-grooming-app-design.md`

## Global Constraints

- The app and the default shop name are `Maisy Dae Grooming`.

- No network requests at run time. Everything ships in `dist/index.html`, plus a manifest, service worker and icons for installing.
- Times are local wall-clock strings `YYYY-MM-DDTHH:mm`; dates `YYYY-MM-DD`; money integer cents; phones `+1XXXXXXXXXX`.
- Logic never reads the clock. User-facing failures throw `Problem(message)` and leave data unchanged.
- Works at 360px wide, tap targets at least 44px, status always written as a word.
- Never record a text as sent until the person says so.

## Review Focus

1. Two tabs, or a double tap, saving at once: neither change is lost, and one appointment is made.
2. The wrong file, or a damaged one, chosen as a backup: refused, current data untouched.
3. A pet marked inactive, or an appointment moved, while a text waits: the old text disappears.
4. The app was not opened for days: no stale "tomorrow", no texts for appointments already past.
5. Names containing `<`, quotes, `&` or `$&`: shown and texted exactly.

### Task 1: Rules (`src/logic/*`, `test/logic.test.ts`)
- [x] Failing tests for dates, phones, suggested length and price, double-booking, open times, status steps, warnings, inactive pets
- [x] Implement `time.ts`, `state.ts`, `booking.ts`; tests pass; commit

### Task 2: Texts, due back, calendar alarm (`texts.ts`, `ics.ts`, `test/texts.test.ts`)
- [x] Failing tests for each kind's timing, one text per appointment, wording, sent/skip, links, due list
- [x] Implement; tests pass; commit

### Task 3: Storage and backup (`store.ts`, `backup.ts`, `test/store.test.ts`)
- [x] Failing tests for overlapping saves, failed change keeps data, backup round trip with photo, bad files refused
- [x] Implement; tests pass; commit

### Task 4: Screens (`src/ui/*`, `src/app.css`, `build.mjs`)
- [x] Build all screens from shared pieces in `ui/pieces.tsx`; commit

### Task 5: Browser walk-through (`test/walkthrough.mjs`)
- [x] Scripted run at 390px and 1280px: set up, add client, book, clash, text, confirm, check in, ready, picked up, reload, back up, restore, offline. No console errors or sideways scrolling
- [x] README, review against Review Focus, commit
