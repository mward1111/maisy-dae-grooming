# Maisy Dae Grooming

An appointment book for one grooming shop. It works offline and has no monthly fees. Clients, pets and appointments are saved on each device. If you connect devices, they stay in step through the shop's own free Cloudflare server, which only ever holds encrypted data.

## Use it

- **On a phone:** open https://mward1111.github.io/maisy-dae-grooming/ and choose **Add to Home Screen** before entering clients.
- **On a computer:** open the same address in Chrome, Edge or Safari.

The address holds only the app, never client data.

**More devices:** in Settings, Devices, choose *Set up my shop* on the main device, then *Join my shop* on the others.

## Good to know

- Texts open in the device's messages app and you press send. The app can't tell whether a text went, so it asks.
- Notifications work with the app closed once a device is connected. On iPhone they need iOS 16.4 or later and the home screen app.
- If the shop password is forgotten, any connected device can set a new one. If every device is lost too, only a backup file can bring the book back.
- Starter prices and lengths are placeholders. Set your own in Settings.
- Save a backup every week, somewhere other than this device.

## Work on it

    npm install
    npm test               # rules, texts, storage
    npm start              # builds, then http://localhost:4173
    npm run walkthrough    # uses the built app in a browser; needs Playwright

To publish a change, run `./publish.sh`. It puts the build on the `gh-pages` branch, which GitHub Pages serves.

`src/logic` has the rules, `src/store.ts` saves, `src/ui` has the screens. To change the icon, replace the files in `static` and `src/maisy.webp`.

## Updates must never lose data

- Saved data has a version number (`VERSION` in `src/logic/state.ts`). When its shape changes, raise it and teach `upgrade` the old shape.
- Never rename the database, change its version, or move the app to another web address. Any of these hides everyone's saved data.
- `test/version-1.json` is real output from the first release and must keep loading. `test/devices.mjs` updates a browser from that release and checks nothing is lost.
- The app keeps the old data beside the converted data, plus five daily copies (Settings, Backup).

## The server

`server/` is one Cloudflare Worker with one SQLite Durable Object, which fits the free plan. Cloudflare is connected to this repository and deploys `main` using `wrangler.jsonc`, where `ORIGINS` is the app's address and `SETUP_HASH` checks the one-time code that lets the first device claim the shop. The server's own address is in `server/address.txt`, which the app's build reads.

`test/audit.test.ts` has one test for each problem found in the December 2026 audit. Keep them passing.
