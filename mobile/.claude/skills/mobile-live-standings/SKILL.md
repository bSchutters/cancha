---
name: mobile-live-standings
description: Change the Cancha Live phone app in mobile/ (Expo): add a field from the public tournament API, a screen state, a translation, or check it on a phone. Use for any edit under mobile/.
---

# Working on mobile/

1. **New data from the API.** Check the field exists in the web app's `PublicTournament`
   (`src/lib/tournament/public-view.ts`). Add it to `mobile/src/logic/types.ts`, read it
   defensively in `parse.ts` (a wrong or missing value never throws, it falls back), and add a
   case to `logic.test.ts`.
2. **New state or rule.** Put it in `src/logic/view.ts` as a pure function and test it, then
   render it in `src/ui/`. Keep the reveal rule identical to the site's.
3. **New text.** Add the key to `fr`, then `nl` and `en` in `src/logic/i18n.ts`, same placeholders.
4. **Check.** `cd mobile && npm run check`. On a phone: `npm start`, scan the QR code with Expo Go
   (phone and PC on the same Wi-Fi). In a browser: `npm run web`.
5. **Against a local site.** Paste `http://<PC address on the Wi-Fi>:3000/<slug>` in the app; a
   bare slug uses `expo.extra.apiBaseUrl` from `app.json`. An `http://` address works in Expo Go
   only; a release build on Android refuses cleartext, so real use goes through `https://`.

Do not add a login, a write call or a dependency on the web app's code.
