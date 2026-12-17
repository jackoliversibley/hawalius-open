# Working in this repository

- A self-hosted travel memories app: trips are data (`trips/*.json` or saved by the app), the app is `src/`, the
  server is `worker/` (Cloudflare Worker), `server/` runs that same code on Node, scripts are in `scripts/`. Read
  README.md first.
- Adding or editing a trip never needs code changes. Keep it that way: new trip features go in the trip format, the table in
  `docs/trip-format.md`, `scripts/validate.mjs` and the example in `docs/`.
- Stops are chronological: the order in the file is the order on the timeline.
- Keep `worker/` free of Node-only APIs and `server/` free of app logic: the server only supplies D1-, R2- and
  ASSETS-shaped bindings, so both hosts run identical app code.
- Never commit originals from `photos/` (they carry GPS); only `npm run photos` output in `public/photos/`.
- Never store or log a login code, password or token itself (only hashes), and keep the gate's pages free of inline
  scripts and styles (the CSP blocks them).
- Run `npm test` and `npm run build` before committing.
- Plain British English, no em-dashes.

## UI
Use the `--ui-` variables and `ui-` classes from `central-ui/` rather than new colours or sizes.
