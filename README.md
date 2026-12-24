# Maisy Dae Grooming

An appointment book for one grooming shop, on one device. It works offline and has no accounts, monthly fees or server. Clients, pets and appointments are saved only in the browser it runs in.

## Use it

- **On a phone:** open https://mward1111.github.io/maisy-dae-grooming/ and choose **Add to Home Screen** before entering clients.
- **On a computer:** open the same address in Chrome, Edge or Safari.

The address holds only the app. Client data stays on the device.

To move to another device, save a backup in Settings and restore it there.

## Good to know

- Texts open in the device's messages app and you press send. The app can't tell whether a text went, so it asks.
- It can't alert you while closed. Settings, Daily reminder makes a repeating calendar event that can.
- Starter prices and lengths are placeholders. Set your own in Settings.
- Save a backup every week, somewhere other than this device.

## Work on it

    npm install
    npm test               # rules, texts, storage
    npm start              # builds, then http://localhost:4173
    npm run walkthrough    # uses the built app in a browser; needs Playwright

To publish a change, run `npm run build` and commit the contents of `dist` to the `gh-pages` branch. GitHub Pages serves that branch.

`src/logic` has the rules, `src/store.ts` saves, `src/ui` has the screens. To change the icon, replace the files in `static` and `src/maisy.webp`.

If the saved data's shape ever changes, convert older data in `store.ts` and `backup.ts`; people's client books depend on it.
