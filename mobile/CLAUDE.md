# mobile/ — Cancha Live (Expo, React Native, TypeScript)

Read-only phone app: open a tournament by slug or link, see its pools' standings and next matches,
live. It only reads the public API `GET /api/tournament/<slug>` of the web app; it never writes,
never logs in, never sees contacts.

- **Own project.** Its own `package.json` and `package-lock.json` (npm, as Expo expects). The web app
  at the repo root ignores this folder (root `tsconfig.json` excludes `mobile`; root lint and tests
  cover `src` and `app` only). Never import from `../src` here.
- **Logic is pure and tested.** Anything that reads the API, sorts, decides a state or words a
  message lives in `src/logic/` (no React Native import) with `logic.test.ts` (Vitest). Screens in
  `src/ui/` only render it.
- **Same rules as the site.** The pools stay hidden between the draw and the TV reveal
  (`poolsRevealed`, mirror of `src/lib/tournament/public-visibility.ts`). The server's `rank` is
  the order; the app does not re-rank.
- **Text.** Every string the user sees is in `src/logic/i18n.ts`, in FR, NL and EN with the same
  keys and placeholders (a test checks it). The phone's language picks one; French otherwise.
- **Checks.** `npm run check` = type check, lint, tests. The hook in `.claude/settings.json` runs it
  after each edit in this folder.
- Run: `npm install`, then `npm start` (Expo Go on a phone) or `npm run web`.
