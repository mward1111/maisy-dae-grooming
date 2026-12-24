// Uses the built app the way a person would, on a phone and a computer. Needs Playwright.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { serve } from '../build.mjs'
const { chromium } = createRequire(import.meta.url)('playwright')

const server = serve(4199), browser = await chromium.launch()
const shots = process.env.SHOTS
for (const [name, viewport] of [['phone', { width: 360, height: 780 }], ['computer', { width: 1280, height: 850 }]]) {
  const ctx = await browser.newContext({ viewport, acceptDownloads: true, permissions: ['clipboard-write'] })
  const p = await ctx.newPage(), problems = []
  p.on('console', m => { if (m.type() === 'error') problems.push(m.text()) })
  p.on('pageerror', e => problems.push(String(e)))
  await p.clock.install({ time: new Date('2027-01-12T09:40:00') })
  const tap = (n, role = 'button') => p.getByRole(role, { name: n, exact: true }).first().click()
  const see = t => p.getByText(t).first().waitFor({ timeout: 4000 })
  let n = 0
  const check = async () => {
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `sideways scrolling at ${p.url()}`)
    const small = await p.$$eval('button, a.btn, .item, .menu a, select, input:not([type=checkbox],[type=radio],[type=file]), .chip span, .check', els => els.filter(e => e.offsetParent && e.getBoundingClientRect().height < 43.5).map(e => e.outerHTML.slice(0, 80)))
    assert.deepEqual(small, [], `small tap targets at ${p.url()}`)
    if (shots) await p.screenshot({ path: `${shots}/${name}-${String(n++).padStart(2, '0')}.png`, fullPage: true })
  }
  const visit = async h => { await p.evaluate(h => { location.hash = h }, h); await p.waitForTimeout(80); await check() }

  await p.goto('http://localhost:4199/'); await check()
  await tap('Start my book'); await see('No appointments'); await check()

  // New client, pet, booking
  await tap('Book', 'link'); await tap('Add a new client', 'link')
  await p.getByLabel('First name').fill('Dana'); await p.getByLabel('Last name').fill('<b>O\'Neil</b>')
  await p.getByLabel('Mobile phone').fill('123'); await tap('Save and add their pet'); await see('10-digit'); await check()
  assert.equal(await p.getByLabel('First name').inputValue(), 'Dana')
  await p.getByLabel('Mobile phone').fill('(555) 555-0101'); await tap('Save and add their pet')
  await p.getByLabel('Name', { exact: true }).fill('Bella'); await p.getByLabel('Size').selectOption('large'); await p.getByLabel('Coat').selectOption('curly')
  await p.getByLabel('Safety warning').fill('Bites when nails are done'); await p.getByLabel('Expires').fill('2027-01-03'); await check()
  await tap('Save and book'); await see('Rabies expired Jan 3')
  await p.getByLabel('Full groom').check()
  assert.equal(await p.getByLabel('Minutes').inputValue(), '150'); assert.equal(await p.getByLabel('Price ($)').inputValue(), '95')
  await p.getByLabel('Price ($)').fill('99.50'); await p.getByText("Save these as Bella's usual").click()
  await p.getByLabel('10:00 AM').check(); await check()
  await p.getByRole('button', { name: 'Book Bella' }).dblclick(); await see('Hi Dana, Bella is booked at Maisy Dae Grooming on Tue Jan 12 at 10:00 AM. Reply YES'); await check()

  // The text: opened, not sent, then sent
  assert.match(await p.getByRole('link', { name: 'Text Dana' }).getAttribute('href'), /^sms:\+15555550101\?&body=Hi%20Dana/)
  await tap('Copy'); await see('Did the text to Dana go?'); await tap('Not sent'); await tap('Text Dana', 'link'); await see('Did the text to Dana go?')
  await p.reload(); await see('Did the text to Dana go?'); await tap('Yes, sent')
  await tap('They confirmed'); await p.locator('.tag.confirmed').waitFor(); await check()

  // The usual comes back; a clash is refused and nothing typed is lost
  await visit('#/clients'); await p.getByLabel('Find a client').fill('bella'); await p.locator('.item').click(); await see("<b>O'Neil</b>"); await check()
  await p.locator('.item').click(); await see('Good until Jan 3'); await check(); await tap('Book Bella', 'link')
  assert.equal(await p.getByLabel('Price ($)').inputValue(), '99.50')
  await p.getByLabel('Or type a time').fill('11:00'); await p.getByLabel('Notes for this visit').fill('Short ears'); await tap('Book Bella'); await see('Bella already has an appointment then.')
  assert.equal(await p.getByLabel('Notes for this visit').inputValue(), 'Short ears')
  await tap('Tomorrow'); await tap('Book Bella'); await see('Booked Bella, Wed Jan 13'); await check()

  // Move, then cancel quietly
  await p.getByText('Move or change length').click(); await p.getByLabel('Or type a time').fill('13:00'); await check(); await tap('Save new time'); await see("Bella is booked at Maisy Dae Grooming on Wed Jan 13 at 1:00 PM")
  await tap('Cancel appointment'); await p.getByText('Then let Dana know').click(); await check(); await p.locator('.confirm').getByRole('button', { name: 'Cancel appointment' }).click(); await p.locator('.tag.cancelled').waitFor()
  assert.equal(await p.locator('.count').count(), 0)

  // The day itself
  await visit('#/'); await see('1 pet, $99.50'); await see('Bites when nails are done')
  await tap('Check in'); await tap('Ready, text Dana', 'link'); await p.locator('.tag.ready').waitFor(); await check(); await tap('Yes, sent'); await tap('Picked up'); await p.locator('.tag.done').waitFor(); await check()

  // Settings
  await visit('#/settings'); await visit('#/settings/shop'); await p.getByLabel('Pets at once').fill('2'); await tap('Save shop'); await see('Services, prices and times')
  await visit('#/settings/services'); await tap('Add service', 'link'); await p.getByLabel('Service name').fill('Blueberry facial')
  for (let i = 0; i < 4; i++) await p.getByLabel('Price ($)').nth(i).fill('12'); await check(); await tap('Save service'); await see('Blueberry facial')
  await visit('#/settings/wording'); await p.getByLabel('Ready for pickup').fill('{pett} is ready'); await tap('Save wording'); await see("{pett} isn't a word")
  await visit('#/settings/notifications'); await p.getByText('Use a calendar reminder instead').click(); let dl = p.waitForEvent('download'); await tap('Add to my calendar'); assert.match(readFileSync(await (await dl).path(), 'utf8'), /DTSTART:20270113T083000/)

  // Tax: upcoming visits change, finished ones don't, and one visit can differ
  await visit('#/settings/tax'); await p.getByLabel('Tax rate (%)').fill('8.25'); await check(); await tap('Save tax'); await see('8.25% added')
  await visit('#/'); await see('1 pet, $99.50')
  await visit('#/clients'); await p.locator('.item').click(); await p.locator('.item').click(); await tap('Book Bella', 'link')
  assert.equal(await p.getByLabel('Tax ($)').inputValue(), '8.21'); await see('$107.71')
  await p.getByLabel('Price ($)').fill('100'); assert.equal(await p.getByLabel('Tax ($)').inputValue(), '8.25')
  await p.getByLabel('Day', { exact: true }).fill('2027-01-20'); await p.getByLabel('2:00 PM', { exact: true }).check(); await check(); await tap('Book Bella'); await see('$100 + $8.25 tax = $108.25')
  await p.getByText('Notes and price', { exact: true }).click(); await p.getByLabel('Tax ($)').fill('0'); await tap('Save notes and price'); await p.getByText('2 hr 30 min, $100', { exact: true }).waitFor(); await check()

  // Month view
  await visit('#/week'); await tap('Month', 'link'); await p.getByRole('heading', { name: 'January 2027' }).waitFor(); await see('Picked up this month'); await see('$99.50'); await check()
  await p.getByRole('link', { name: 'Wed Jan 20, 1 visit, some unconfirmed' }).click(); await see('Bella'); await p.getByRole('heading', { name: 'Wed Jan 20' }).waitFor()
  await visit('#/month/2027-12'); await tap('Next month', 'link'); await p.getByRole('heading', { name: 'January 2028' }).waitFor()
  await visit('#/day/2027-01-20'); await p.locator('.who').click(); await tap('Cancel appointment'); await p.getByText('Then let Dana know').click(); await p.locator('.confirm').getByRole('button', { name: 'Cancel appointment' }).click(); await p.locator('.tag.cancelled').waitFor()

  // Photo, backup, wipe, restore
  await visit('#/clients'); await p.locator('.item').click(); await p.locator('.item').click()
  await p.locator('input[type=file]').setInputFiles('static/icon-512.png'); await p.locator('img.photo').waitFor(); await check()
  await visit('#/settings/backup'); dl = p.waitForEvent('download'); await tap('Save a backup'); const file = `${tmpdir()}/maisy-${name}.json`; await (await dl).saveAs(file)
  assert.equal((await dl).suggestedFilename(), 'maisy-dae-backup-2027-01-12.json')
  await see('Last saved Tue Jan 12')
  await visit('#/clients'); await p.locator('.item').click(); await tap('Delete client'); await check(); await tap('Delete everything'); await see('No clients yet')
  await visit('#/settings/backup'); writeFileSync(file + '.bad', '{"hello":1}'); await p.locator('input[type=file]').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: readFileSync(file + '.bad') }); await see("isn't a backup")
  await p.locator('input[type=file]').setInputFiles(file); await see('This backup has 1 client and 3 visits'); assert.equal(await p.locator('.toast.bad').count(), 0); await check(); await tap('Replace with this backup'); await see('Backup restored'); await p.locator('img.photo').waitFor()

  // Six weeks on: due back. Then a dead link, an inactive pet, and no internet
  await p.clock.setSystemTime(new Date('2027-02-20T09:00:00')); await visit('#/texts'); await p.reload(); await see('Hi Dana, Bella is due for a groom'); await check()
  // Repeating: another pet is in the way on one date; it is changed, another skipped
  await visit('#/client/new'); await p.getByLabel('First name').fill('Sam'); await p.getByLabel('Mobile phone').fill('5555550130'); await tap('Save and add their pet'); await see('New pet')
  await p.getByLabel('Name', { exact: true }).fill('Max'); await tap('Save and book'); await p.getByRole('heading', { name: 'Book Max' }).waitFor(); await p.getByLabel('Nail trim').check(); await p.getByLabel('Day', { exact: true }).fill('2027-03-16')
  await p.getByLabel('Or type a time').fill('10:00'); await tap('Book Max'); await see('Booked Max'); await visit('#/settings/shop'); await p.getByLabel('Pets at once').fill('1'); await tap('Save shop'); await see('Services, prices and times')
  await visit('#/clients'); await p.getByText('Dana').first().click(); await p.locator('a.item[href^="#/pet/"]').click(); await tap('Book Bella', 'link'); await p.getByLabel('Full groom').waitFor()
  await p.getByLabel('Day', { exact: true }).fill('2027-02-23'); await p.getByLabel('Or type a time').fill('10:00'); await p.getByText('Repeat this visit').click()
  assert.equal(await p.getByLabel('Every how many weeks').inputValue(), '6')
  await p.getByLabel('How many visits').fill('20'); await see('at most'); await p.getByLabel('How many visits').fill('5'); await p.getByLabel('Every how many weeks').fill('3'); await see('That time is full'); await check()
  await tap('Book 5 visits'); await see('Change or skip the ones marked in red')
  await tap('Change Tue Mar 16'); await p.locator('.plan').getByLabel('Time').fill('14:00'); await p.locator('.bad').waitFor({ state: 'detached' }); await p.locator('.plan').getByText('Tue Apr 27 at 10:00 AM').click(); await check()
  await tap('Book 4 visits'); await see('Booked Bella for 4 visits'); await see("here are Bella's visits at Maisy Dae Grooming: Tue Feb 23 at 10:00 AM, Tue Mar 16 at 2:00 PM, Tue Apr 6 at 10:00 AM and Tue May 18 at 10:00 AM")
  await p.getByText('Visit 1 of 4 in a repeating booking').click(); await check(); await p.locator('.repeats .item').nth(2).click(); await see('Visit 3 of 4')
  await p.getByText('Move or change length').click(); await p.getByLabel('This and the later one').first().check(); await p.getByLabel('Day', { exact: true }).fill('2027-04-07'); await p.getByLabel('Or type a time').fill('09:00'); await see('Tue May 18 to Wed May 19 at 9:00 AM'); await check(); await tap('Save new times'); await see('Moved 2 visits')
  await p.getByRole('heading', { name: 'Bella' }).waitFor(); await see('Wed Apr 7, 9:00 AM'); await tap('Cancel appointment'); await p.locator('.confirm').getByLabel('This and the later one').check(); await see('and the 1 after it'); await check(); await tap('Cancel 2 appointments'); await see('Cancelled 2 appointments')
  await visit('#/month/2027-04'); await p.getByRole('link', { name: 'Wed Apr 7, 0 visits' }).waitFor(); await visit('#/texts'); await see('Tue Feb 23 at 10:00 AM and Tue Mar 16 at 2:00 PM')
  // Two pets at once: one arrival time, one text, checked in and picked up together
  await visit('#/clients'); await p.getByText('Dana').first().click(); await p.getByRole('heading', { name: /Dana/ }).waitFor(); await tap('Add a pet', 'link'); await p.getByRole('heading', { name: 'New pet' }).waitFor(); await p.getByLabel('Name', { exact: true }).fill('Coco'); await tap('Save and book'); await p.getByRole('heading', { name: 'Book Coco' }).waitFor()
  await visit('#/clients'); await p.getByText('Dana').first().click(); await tap('Book both together', 'link'); await p.getByRole('heading', { name: 'Book Bella and Coco' }).waitFor()
  const bella = p.getByRole('region', { name: 'Bella' }), coco = p.getByRole('region', { name: 'Coco' })
  assert.equal(await bella.getByLabel('Full groom').isChecked(), true); await see('Pick services for each pet')
  await tap('Book Bella and Coco'); await see('Coco: Pick at least one service'); await coco.getByLabel('Nail trim').check(); await coco.getByLabel('Minutes').fill('30'); await see('3 hr, $')
  await tap('Leave out Coco'); await p.getByRole('heading', { name: 'Book Bella' }).waitFor(); await see('bringing anyone else'); await tap('Add Coco'); await coco.getByLabel('Nail trim').check(); await coco.getByLabel('Minutes').fill('30'); await check()
  await p.getByLabel('Or type a time').fill('13:00'); await tap('Book Bella and Coco'); await see('Bella and Coco are booked at Maisy Dae Grooming on Sat Feb 20 at 1:00 PM'); await see('1:00 PM to 4:00 PM'); await see('Coming with'); await check()
  await tap('Text Dana', 'link'); await tap('Yes, sent'); await p.getByText('Move or change length').click(); await see('Which pets?'); await p.getByLabel('Or type a time').fill('12:00'); await check(); await tap('Save new time'); await see("Bella and Coco's appointment at Maisy Dae Grooming is now Sat Feb 20 at 12:00 PM")
  await visit('#/week/2027-02-20'); await see('Bella and Coco'); await check(); await visit('#/'); assert.equal(await p.locator('.row.family').count(), 1); await see('until 3:00 PM'); await check()
  await tap('Check in both'); await p.locator('.row.family').getByText('Checked in').first().waitFor(); await tap('Coco is ready'); await p.getByRole('link', { name: 'Bella is ready, text Dana' }).waitFor(); await check()
  assert.match(decodeURIComponent(await p.getByRole('link', { name: 'Bella is ready, text Dana' }).getAttribute('href')), /Bella and Coco are all done and ready for pickup/)
  await tap('Bella is ready, text Dana', 'link'); await see('Did the text to Dana go?'); await tap('Yes, sent'); await tap('Picked up'); await p.locator('.row.family.done').waitFor(); await check()
  // Then two that come and one that is called off
  await visit('#/book'); await p.getByLabel('Which pet?').fill('dana'); await p.getByRole('button', { name: /Bella and Coco/ }).click(); await tap('Tomorrow'); await coco.getByLabel('Nail trim').waitFor(); await p.getByLabel('Or type a time').fill('09:00'); await tap('Book Bella and Coco'); await see('Bella and Coco are booked')
  await tap('Cancel appointment'); await p.locator('.confirm').getByLabel('Just Bella').check(); await see('Cancel Bella on Sun Feb 21?'); await check(); await p.locator('.confirm').getByRole('button', { name: 'Cancel appointment' }).click(); await p.locator('.tag.cancelled').waitFor()
  await visit('#/day/2027-02-21'); await p.locator('.row:not(.cancelled)').getByText('Coco').waitFor()
  // Adding a pet keeps the repeat settings; one pet can leave and rejoin; the late one gets its own pickup text
  await visit('#/book'); await p.getByLabel('Which pet?').fill('dana'); await p.locator('button.item').filter({ hasNotText: 'together' }).filter({ hasText: 'Bella' }).click(); await p.getByRole('heading', { name: 'Book Bella' }).waitFor()
  await p.getByLabel('Day', { exact: true }).fill('2027-03-02'); await p.getByLabel('Or type a time').fill('10:00'); await p.getByLabel('Repeat this visit').check(); await p.getByLabel('Every how many weeks').fill('3'); await p.getByLabel('How many visits').fill('3'); await p.locator('.plan li').nth(1).getByRole('checkbox').uncheck()
  await tap('Add Coco'); await coco.getByLabel('Nail trim').check(); assert.equal(await p.getByLabel('Every how many weeks').inputValue(), '3'); assert.equal(await p.locator('.plan li').nth(1).getByRole('checkbox').isChecked(), false)
  await tap('Book 2 visits'); await see('Coming with'); await p.getByText('Move or change length').click(); await p.getByLabel('Just Bella').first().check(); await p.getByLabel('Day', { exact: true }).fill('2027-03-03'); await tap('Save new time'); await see('Moved to Wed Mar 3'); assert.equal(await p.getByText('Coming with').count(), 0)
  await p.getByText('Move or change length').click(); await p.getByLabel('Day', { exact: true }).fill('2027-03-02'); await p.locator('details[open]').getByLabel('10:00 AM').check(); await tap('Save new time'); await see('Moved to Tue Mar 2'); await see('Coming with'); await check()
  await visit('#/appt/99999'); await see('no longer exists')
  await visit('#/clients'); await p.getByText('Dana').first().click(); await p.locator('a.item[href^="#/pet/"]').first().click(); await tap('Mark inactive'); await p.locator('.confirm').getByRole('button', { name: 'Mark inactive' }).click(); await see('Bella is inactive')
  await visit('#/texts'); assert.equal(await p.getByText('is due for a groom').count(), 0)
  await visit('#/week')
  await p.evaluate(() => navigator.serviceWorker.ready); await ctx.setOffline(true); await p.reload(); await p.getByRole('heading', { name: 'Week' }).waitFor(); await ctx.setOffline(false)

  assert.deepEqual(problems.filter(x => !/ERR_INTERNET_DISCONNECTED|Failed to fetch/.test(x)), [])
  console.log(`${name}: passed`)
  await ctx.close()
}
await browser.close(); server.close()
