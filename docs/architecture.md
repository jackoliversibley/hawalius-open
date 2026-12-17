# How Hawalius fits together

```
browser ─────────────▶ worker/index.js handle()          one entry point, whichever host
  src/ (the app)         ├─ /_gate/, /, /admin, /account  worker/gate/: login codes, passwords, people, legal pages
                         ├─ /oauth/..., /mcp              worker/oauth/, worker/mcp/: Claude and other AI assistants
Claude ──────────────▶   ├─ /shared/...                   worker/share.js: signed temporary photo links
                         ├─ /api/...                      trips, photos, journal, countries (in index.js, journal.js)
                         ├─ /photos/...                   photo files, rounded GPS for viewers (mcp/jpeg.js)
                         └─ everything else               the built app from dist/ (ASSETS)

bindings ───────────── Cloudflare                         your own server (server/node.mjs)
  DB                     D1                               SQLite (server/sqlite.mjs)
  MEDIA                  R2                               a folder or S3 (server/bucket-fs.mjs, bucket-s3.mjs)
  ASSETS                 Workers static assets            dist/ on disk (server/assets.mjs)
  LOGIN_LIMIT            rate limiting binding            in memory (server/ratelimit.mjs)
  daily clean-up         cron trigger                     a timer in the server
```

The app's code only ever talks to those four bindings, so it runs unchanged on both hosts. `server/` never contains
app logic; it only supplies the bindings and turns Node's requests into web `Request`s.

## Where things are kept

**Database** (people and permissions): `login_codes` (each person: name, email, role, a hash of their code, a hash of
their password), `trip_access` (who is Viewer, Collaborator or Trip admin of which trip), `oauth_clients` and
`oauth_grants` (hashed tokens), `sign_ins` (90 days, a keyed hash of the network rather than the address),
`support_access`. The schema is the migrations in `migrations/`, applied in order.

**Storage** (everything people make), by key:

| Key | What |
|---|---|
| `trips/<id>.json` | a saved trip: `{ owner, trip, photos, routes, saved }` |
| `photos/<trip id>/<name>.jpg` | web copies and thumbnails, with their GPS |
| `journal/<trip id>/<entry>.json`, `journal/<trip id>/<entry>/<name>.jpg` | private journal entries and photos |
| `people/<person id>/countries.json` | countries visited, from the globe |
| `deleted/<trip id>.json` | a deleted trip's photos are kept 3 days, then the clean-up removes them |
| `originals/...` | optional private backups from `npm run upload`, never served |

**Built in:** trips in `trips/*.json` are built into `dist/_data/trips.json`, owned by the site's admin, and their
photos ship in `dist/photos/` (or storage, after `npm run upload`).

## Who may do what

Every request finds the signed-in person (`worker/auth.js`), then the trip's role for them
(`worker/gate/access.js`): Trip admin (whoever made it, and anyone made one), Collaborator, Viewer, or nothing. Site
admins manage people but see a trip only if they are on it, or its Trip admins let them view it for 24 hours. Shared
codes are only ever Viewers. Viewers get photo locations no finer than the trip's `photoLocation`, in the trip data
and in the photo files.

## The app

`src/` is plain JavaScript with no framework, built by `scripts/build.mjs` into `dist/`: `app.js` (the map,
timeline and panels, on Leaflet), `guide.js` (New trip), `editor.js` (Edit trip), `globe.js` (d3-geo), `journal.js`.
Trip files are checked by `scripts/validate.mjs`, the same code the server runs before saving.
