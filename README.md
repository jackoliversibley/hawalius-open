# Hawalius

Hawalius is a travel memories app you host yourself. Relive your trips on a map, with flights, ferries and campervan
drives animated between stops, and your photos and stories placed along the way. Invite family and friends with a
login code: each keeps their own trips, and each trip says who may view it, change it or manage it.

It runs on any server with Node.js (SQLite and a folder or any S3-compatible store), in Docker, or on Cloudflare
Workers. It reads photos exported from Apple Photos, Google Photos (Takeout), Amazon Photos, OneDrive and phones,
including Google's separate location files. See [Host it](#host-it) and [Import from photo apps](docs/photo-apps.md).

A map you step through, one stop at a time, in the order the trip happened. Pick a trip at the top, move along the
timeline at the bottom (or use the arrow keys), and each stop opens a panel with the stories, memories and photos from
there. Places named in a story are pinned on the map; tap the story to fly to it. ⌘K searches every story.

It comes with one made-up sample trip (`trips/highlands-2024.json`) so there is something to look at. Delete it, and
its pictures in `public/photos/`, once you have your own.

![The sample trip: Edinburgh, with its photo, the place card and Back and Next](docs/screenshot.png)

## Quick start

```sh
git clone <this repository> hawalius && cd hawalius
npm install
cp .env.example .env        # set SESSION_SECRET (openssl rand -base64 32) and ADMIN_CODE
npm run build && npm start  # http://localhost:8787
```

Sign in by ticking Admin and typing your `ADMIN_CODE`. Then press **+** to make a trip from your photos, and invite
people from /admin or from a trip's People page. Node.js 22.5 or newer.

## Add a trip

1. Copy [`docs/example-trip.json`](docs/example-trip.json) to `trips/<name>-<year>.json` and fill it in.
2. Run `npm install` once, then `npm run basemap` (draws the offline map for the new area) and `npm run build`.
3. `npm run dev` to look at it.

A trip file, field by field:

| Field | What it is |
|---|---|
| `id` | Lower-case letters, digits and hyphens. Used in links (`#japan-2019-tokyo`) |
| `title`, `short`, `subtitle`, `year` | Name, short name for the trip switcher, one grey line, and the year (trips are sorted by it) |
| `intro`, `overview` | Shown on the trip's overview: the introduction, then the trip's own sections, each `{ id, title, kind: "prose" or "list", text or items }` (for example Running jokes). An older trip's `topics` list still shows, as "Ongoing topics of chat", and Edit trip turns it into a section |
| `start` | Optional: where the trip began, `{ "name": "London Heathrow", "lat": 51.47, "lng": -0.45 }`. The first stop's `arrive` then travels from here |
| `end` | Optional: where the trip finished if that isn't a stop, such as the flight home: `{ "name": "London Heathrow", "lat": 51.47, "lng": -0.45, "arrive": { "by": "flight" } }`. `arrive` works as a stop's does and is a flight when left out. Without `start` or `end`, the first or last stop is where the trip begins or ends |
| `stops` | In the order they happened. Each needs `id`, `name`, `lat`, `lng` |
| `stops[].date` | Optional: `"2019-04-02"` or `"2019-04-02/2019-04-05"`. Without it, dates come from the stop's photos and run on to the day you reach the next stop, so a travel day counts for both: in London on the 12th and off to Birmingham on the 13th makes London 12–13 and Birmingham from the 13th. Write a `date` the same way, with the day you left as the last day of one stop and the first of the next |
| `stops[].arrive` | How you got there: `{ "by": "flight" | "campervan" | "car" | "bus" | "train" | "ferry" | "boat" | "walk" | "other", "via": [[lat, lng], ...] }`. Road legs follow the roads through each `via` point and trains follow the railways; ferries and boats go straight through their `via` points, so add a few at sea. Several ways in one journey: `{ "legs": [{ "by": "ferry", "via": [...], "to": [lat, lng] }, { "by": "campervan" }] }`, where each leg but the last says where it ends |
| `stops[].sideTrips` | Trips out from the stop to one of its places: `[{ "to": "<place id>", "by": "campervan", "via": [...] }]`. Drawn when the stop is open, and listed in the panel to play. Add `"guess": true` (to the place too) for one you think happened but nobody wrote down, and `"hidden": true` to keep one off the map |
| `stops[].places` | Named spots within the stop, pinned on the map when the stop is open. Each can have a `hero` (a photo `src`) to lead its photos |
| `stops[].arrive.waypoints` | Up to two stops on the way there, such as lunch by a river: `[{ "id": "river-lunch", "name": "Waikato River", "lat": -37.9, "lng": 175.5, "side": true }]`. The route passes through them, or with `"side": true` takes a short spur. Photos and writing pin to them with `"at"`, like a place, and they can have a `hero` |
| `sections` | The headings each stop is written under, in order: `[{ "id": "what-we-did", "title": "What we did", "kind": "prose" }]`. `"prose"` is paragraphs, `"list"` is one line per item. New trips start with What we did, Funniest story and Most interesting person we met; rename, reorder or add your own in Edit trip |
| `stops[].sections` | The stop's words under each section: `{ "what-we-did": "Paragraphs of text", "highlights": ["A line", { "text": "...", "at": "<place id>" }] }`. Each key is a section `id`; list items can be pinned to a place |
| `stops[].stories`, `memories` | Older trips without `sections`: lines of text, or `{ "text": "...", "at": "<place id>" }`, shown as Stories and Other memories |
| `photos[].hidden`, `stops[].photos[].hidden` | Optional: `true` hides a photo. It stays in Edit trip for the trip's owner, admins and collaborators; viewers and shared links never get it, and the site refuses its file to them |
| `photos[].rotate`, `stops[].photos[].rotate` | Optional: turn a photo that came out sideways, `90`, `180` or `270` degrees clockwise. Edit trip sets it with Rotate |
| `photos[].score`, `quality`, `hash`, `tone` | Worked out, not written by hand ([`scripts/likeness.mjs`](scripts/likeness.mjs)): the photo's score (0 to 100, which picks the lead photo when there is no `hero`), its parts (`sharpness`, `exposure`, `contrast`, `colour`, 0 to 100), and two fingerprints for finding near-duplicates: `hash` (16 hex digits, the shape in light and dark) and `tone` (96 hex digits, a 4 by 4 grid of colours). See Similar photos |
| `stops[].photos` | Hand-placed photos: `{ "src": "photos/x.jpg", "alt": "...", "caption": "...", "at": "<place id>" }` |
| `stops[].pending` | A note that a stop is still to be written up |
| `stops[].photoOrder` | Optional: the stop's photos in the order to show them, as a list of `src`. Set by dragging in Edit trip's Photos tab; without it, photos are grouped by place, then by date |
| `stops[].hero`, `hero` | Optional: the photo (its `src`) to lead a stop or the trip. Without one, the best-scoring photo leads |
| `photoLocation` | How precisely **viewers** see where photos were taken: `"exact"`, `"50m"` (the default) or `"none"`. The site stores locations exactly; the trip's owner, admins and collaborators see them exactly, and viewers get them rounded (`scripts/location.mjs`). Only the trip's admins can change it |
| `bestOf` | Optional: what makes a photo the best, for picking the lead photo of the trip, each stop and each place when no `hero` is chosen. `{ "quality": 25, "apple": 40, "aesthetic": 35, "people": 15, "favourite": 20, "docs": true, "who": [] }`: the first three mix how good a photo looks (its own `score`, Apple Photos' score and an image model's), `people` and `favourite` are bonus points for someone who counts being in it (more the bigger their face) and for a Photos favourite, `docs` drops documents and screenshots, and `who` lists the people who count (empty: anyone who recurs). Only the trip's admins can change it, in Edit trip > Best photos. See [Best photos](#best-photos) |
| `lines` | Optional: the route line colours and style, `{ "travelled": "#B4441C", "ahead": "#8E8E93", "style": "solid" | "dashed" | "dotted" }`. Flights, ferries and boats stay dotted |
| `vehicles` | Optional: the vehicle drawn for each way of travelling, `{ "campervan": { "design": "poptop", "colours": ["#F4F1E8", "#B4441C", "#B4441C"] } }`. Designs and their colour zones are in `src/vehicles.js`; the first of each is the default |

`npm test` and `npm run build` check every trip file and say exactly what is wrong.

## Make a trip from your photos

Press **+** (or N) for the New trip guide. Choose every photo from the trip and it reads where and when each was taken,
in the browser, so nothing is uploaded yet. It then:

1. suggests the stops in order, starting a new one when the photos move more than 30 km, and names them from the map
   (photon.komoot.io; set `geocoder` in `src/config.js` to use another). Rename, merge, reorder or remove them, or
   search to add a stop that has no photos;
2. guesses how you travelled each leg (far or over sea: flight; a short sea crossing: ferry; otherwise the campervan)
   for you to correct;
3. files each photo with a location under the nearest stop as the crow flies, among the stops that cover the day it
   was taken, so a travel day splits by where each photo was. It files photos without a location by time, fixes a
   camera whose clock was wrong (set the real date of its first photo), and lets you place any that are left.

A stop runs from its first day to the day you reach the next one, so the day you travel shows on both. A photo moved
to another stop by hand, in Edit trip or through Claude, is marked `"manual": ["stop"]` and is never filed again
automatically.

On the hosted site, **Save trip** stores the trip and web copies of its photos under your login, works out real
roads for the drives, and opens it. Elsewhere, **Download trip** gives a zip laid out like this repository.
The web copies keep where and when each photo was taken (an Exif block with only the GPS position and date,
`src/exif.js`). The trip's owner, trip admins and collaborators get them as stored; a viewer, or anyone with a
shared link, gets a copy whose GPS is no finer than the trip's `photoLocation` (`viewerCopy` in `worker/mcp/jpeg.js`).
`npm run photos` still strips GPS from its web copies, because they can end up in git.

## Export a trip

A trip's admins can download everything from Edit trip > Export as one zip that works with no internet. They tick
what they want (`scripts/export-files.mjs`): a web page (`index.html`), an A4 photo book PDF (`photo-book.pdf`, made
by `worker/pdf.js` in Inter, `worker/fonts/`, OFL), the words as Markdown, the photos exactly as stored, photos for sharing (GPS no finer than the trip's
`photoLocation`), the route as KML, GPX and SVG, and a full backup (`trip.json`, `"format": "hawalius-trip"`).
The web page and the full backup are ticked to begin with. The site streams the zip
(`GET /api/trips/<id>/export?want=html,data,...`, `worker/export.js`) as an ordinary download, so it carries on if the
page is left; the static preview makes it in the browser instead, with the photo book as a page to print. Import a backup again from the New trip guide (Import a
backup, zip or trip.json): it is saved under your login, with a new id if the old one is taken, and the photos in
the zip's `photos/` are uploaded with it.

## Private journal

A trip's Trip admins (its owner and anyone made Trip admin) keep a private journal on it: writing and photos on the
whole trip, a stop, or one of its places, side trips or waypoints. It shows as Journal, with a lock, at the bottom
of the trip and each stop; press `j` for every trip's journal in date order. Each entry is either:

- **Only me** (the default): only whoever wrote it ever sees it, not even the trip's other admins or a site admin.
- **Trip admins**: the family journal, for the trip's owner and Trip admins.

Collaborators, Viewers, shared codes, temporary photo links and exports never get any of it, and site admins only
see a journal on the trips where they are a Trip admin (a 24-hour support grant is view only, so it never opens
one). Entries are kept apart from the trip, because Collaborators save whole trips: `journal/<trip>/<entry>.json`
in the site's storage, with photos under `journal/<trip>/<entry>/`, served only by `/api/journal/...`
([`worker/journal.js`](worker/journal.js)), never by `/photos/`. Only an entry's author changes or deletes it.
Deleting a trip deletes its journal (after the same 3 days as its photos), and deleting an account deletes every
entry that person wrote. In the app it is [`src/journal.js`](src/journal.js).

**Voice journaling:** with Hawalius connected in Claude, talk an entry through (voice mode works well) and Claude
writes it up in your words with `add_journal_entry`, pinned where it happened (a place name you said is matched to
the trip's stops and places). Claude gets a transcript, not the recording, so the audio itself isn't kept.

## Journeys between stops

Stepping on to the next stop plays the journey: the map frames the leg, then a plane, ferry, campervan, bus or train
travels it, drawing the line behind it. Going back, jumping to a stop or reduced motion just moves the map.

Road legs and side trips follow real roads when you run `npm run routes`. It asks a Valhalla server (OpenStreetMap
data; the public one at valhalla1.openstreetmap.de unless you set `VALHALLA_URL`) for each one and keeps the answers
in `routes/<trip id>.json`. Commit that file. Run it again after changing a leg; `--force` fetches everything again.
A leg it hasn't fetched follows the main roads in the built-in map instead, so the build never needs the network.
Train legs work the same way along real railways: `npm run routes` asks an Overpass server (OpenStreetMap's
`railway=rail` lines, the data behind OpenRailwayMap; overpass-api.de unless you set `OVERPASS_URL`) for the
passenger lines round each leg and keeps the path. Where no railway joins the points, the leg keeps the rough line
from the built-in map. A trip saved from the site gets its train legs the same way.

## Add photos

Drop the originals (straight off a phone is fine) into `photos/<trip id>/`, then run `npm run photos`. For each photo it
reads where and when it was taken, files it under the nearest stop as the crow flies among the stops that cover that
day (within 60 km, or else the day's nearest stop; see [`scripts/filing.mjs`](scripts/filing.mjs)), and writes a web-sized copy and a
thumbnail to `public/photos/<trip id>/` with the GPS data stripped. The list goes in `trips/<trip id>.photos.json`;
add a `caption`, or set `stop` by hand for a photo without GPS and add `"manual": ["stop"]` so a re-run keeps it
(the same works for `at`, `caption`, `alt`, and `taken` when a camera clock was wrong).
Photos without GPS (for example ones that went through a chat app, which strips it) can instead go in a subfolder
named after the stop, `photos/<trip id>/<stop id>/`, or `<stop id>--<place id>/` to pin them to a place.
Photos appear as a swipeable gallery in the stop's panel and as small pins on the map. Stops get their dates from them.

`photos/` and the web copies in `public/photos/<trip id>/` are git-ignored: photos live in the site's storage, not
git. Run `npm run upload -- --server` (your own server) or `npm run upload` (Cloudflare R2, after `npx wrangler login`
once) to send new web copies there, and the originals in `photos/` to a private `originals/` folder as a backup. The site serves only the web copies; the
originals, with their GPS, are never reachable from it. The photo lists in `trips/<trip id>.photos.json` stay in git.

## Similar photos

Each photo gets a score and two fingerprints (`score`, `quality`, `hash`, `tone` in the table above), worked out the
same way everywhere from a small copy of it ([`scripts/likeness.mjs`](scripts/likeness.mjs)), with no AI and nothing
random, so the same photos always give the same answer:

- the **score** weighs sharpness (variance of the Laplacian), exposure, contrast, colour and shape, and pushes
  screenshots and documents down;
- the **hash** is a 64-bit difference hash and the **tone** a 4 by 4 grid of colours, each measured from the photo's
  own average so a lighter or darker shot of the same view still matches.

Photos at the same stop are grouped when they look nearly the same: **Bursts** (at most 10 hash bits apart, or 16 when
taken within 2 minutes, with much the same colours) or **Same scene** (similar enough overall, within 30 minutes).
Each group is sorted best first: a hero, then the score, then sharpness. Keeping the best one or two hides the others
(`hidden`); nothing is deleted.

- **Where they come from:** the New trip guide works them out from each thumbnail as it uploads; `npm run score` does
  the trips in `trips/`; on the site a job every 5 minutes (a cron trigger on Cloudflare, a timer on your own server) fills in any photo without them, 400 at a time (a photo that already has a score keeps it, so the lead photos don't change)
  ([`worker/likeness.js`](worker/likeness.js)), writing only those fields and only if nobody saved the trip meanwhile.
- **In Edit trip:** Photos, then Similar shows the groups with the best of each marked. The **Alike at least**
  slider (50% to 99%, 85% to start, remembered on the device) sets how alike every photo in a group must be to every
  other, and the groups change as it moves. Each photo in the lightbox shows its score, its four parts and how alike it
  is to its group's best. Keep best (or Keep 2) hides the
  rest of a group; Keep the best of each does every group, with Undo. Photos still without a score are scored there
  from their thumbnails.
- **From Claude:** `similar_photos` lists the groups (`mode` near or scene, or `min_similarity` from 0.5 to 1 like the
  slider) with their scores and what it would keep, `keep_best` hides the
  rest (all groups or some, `dry_run` first if you like, `also_keep` to spare a favourite), and `score_photos` fills
  in a trip's scores straight away.
- Viewers get the score but not the fingerprints.

## Best photos

When nobody has chosen a `hero`, the best photo leads the trip, each stop and each place, and the best of a set of
near-duplicates is the one kept. "Best" starts as each photo's quality `score` (sharp, well exposed, colourful; see
Similar photos). On a Mac, `scripts/tag-photos.py` adds what that can't see, for free and without sending a photo
anywhere:

- **Apple Photos' rating** of each photo (composition, lighting, focus) and your **favourites**, read from the Photos
  library with [osxphotos](https://github.com/RhetTbull/osxphotos);
- **an image model's judgement** of how good it looks, and **tags** for what's in it (lake, cable car, dog), from
  SigLIP 2;
- **who is in it**: faces grouped into people, the same person on every trip, from InsightFace's buffalo_l (free for
  non-commercial use only: check its licence before using it for a business).

The two models are [Immich](https://immich.app)'s machine-learning server, run locally in Docker; the script's first
lines say how to start it. About 7 photos a second on an M-series Mac.

The script stores these "signals" apart from the trip, in the site's storage (Cloudflare R2, or your own server's
folder or S3 store with `--server`) as `signals/<trip id>.json` with one face of each person
under `signals/<trip id>/people/`. The face embeddings themselves stay on the Mac (`~/.hawalius-faces`), never in git.
Each photo goes out with its `best` score, worked out from the signals each time the trip is read; the signals and
faces only go to the trip's admins, for **Edit trip > Best photos**, where they set the trip's `bestOf`: how much each
measure counts, bonus points for the people who count (tick their faces) and for favourites, and whether documents and
screenshots drop down. The best photos re-rank as they move the sliders. Deleting the trip deletes its signals.


## The map

Two views, switched at the top right (or S): **Satellite** (Esri World Imagery with place and road labels) and
**Map** (plain OpenStreetMap-based tiles, CARTO Positron by day and Dark Matter at night). Change them in
[`src/config.js`](src/config.js).

Where live tiles can't load (offline, or a locked-down preview such as a claude.ai artifact), the app falls back to:
- a built-in map from Natural Earth (`npm run basemap`): coastlines, built-up areas, towns, roads, rail and airports;
- baked satellite imagery (`npm run imagery`): one Sentinel-2 cloudless mosaic for each trip, each stop and each
  named place, downloaded once and shipped with the page. `npm run build:preview` writes `dist-preview/` with it.

## Login codes

The site's front page is a **Login code** box. Signed in, the same address is the app. Nobody can sign themselves up:
an admin invites each person.

- **A code is one person.** Its id is their user id in the app ([`worker/auth.js`](worker/auth.js)), so the trips they
  save are theirs. Each person has a name, an optional email (unique; kept so Google and other sign-ins can be matched
  to the same person later) and a role. **Admins** (the role, or the owner's `ADMIN_CODE` secret) manage people
  and codes at **/admin**, but not other people's trips (see below); the owner ticks Admin on the login page and types
  `ADMIN_CODE` there.
- **/admin, Login codes:** make a code for someone (one is suggested, such as `harbour-lantern-0417`, or type your
  own of 8+ letters or numbers), add a note, turn it off, give them a new one, or delete it. A code is shown once,
  when it is made: only an HMAC of it is stored, in the database ([`migrations/`](migrations)). Case, spaces and hyphens don't
  matter when typing one.
- **Shared codes:** tick Shared code on /admin/new to make a code with no email, named by the admin (such as
  "Family"), to send to whoever you like. There is no account to create: everyone who uses it signs in as the same
  account and can't be told apart. Because it can be forwarded, the page warns that anyone who gets it sees
  everything on its trips, says adding people by email is safer, and needs "I understand the risks" ticked. It can't
  be an admin, and nobody using it can rename or delete it. Signing in with any code means agreeing to the Terms, as
  the login page says; people added by email also tick to agree on their first sign-in.
- **Whoever makes a trip is its first Trip admin:** nothing more. Another Trip admin can make them a Collaborator,
  Viewer or None, any Trip admin can delete the trip, and a trip always keeps at least one Trip admin. Taking the maker
  off, or the maker deleting their account, passes the trip's record to another Trip admin; a trip is only deleted
  with an account when nobody else manages it, and the Danger zone lists which.
- **Passwords:** admins, Trip admins and Collaborators (and anyone who makes a trip) sign in with email and password;
  Viewers and shared codes keep codes. A code is a one-time invite for them: using it asks for a password at
  /welcome (`password_due`, migration 0010), then the code stops working. Passwords are PBKDF2-SHA256, 100,000
  rounds, salted (`worker/gate/passwords.js`), at least 12 characters. Forgotten: an admin gives them a new code
  (there is no email reset yet). Changing a password at /account also ends connected apps. MCP sign-in
  takes email and password too.
- **Site admins don't see people's trips:** they manage people, codes and sign-ins, and see the site's own trips and
  trips they're on. A trip's admins can let site admins view a trip for 24 hours for support, from its People page,
  with a written reason and their login code typed again (`support_access`, migration 0009). It's view only, so no
  editing, export, downloads or sharing, and they can end it early. The People page lists each grant and its reason.
  /admin only counts the trips it can't show, and so does MCP's `list_people`.
- **Retention:** a daily cron (`worker/cleanup.js`, `triggers` in `wrangler.jsonc`) deletes a deleted trip's photos
  3 days after the delete (unless it was saved again), sign-in records after 90 days and expired OAuth grants. The
  Privacy Policy's "How long we keep it" section must match it; bump `TERMS_VERSION` when it changes.
- **Sign-ins:** /admin/sign-ins shows sign-ins, wrong codes and blocked tries over 24 hours, 7 and 30 days, how
  many networks and countries they came from, and each person or code, flagging a code used from 3+ countries or 6+
  networks. Each try is a row in `sign_ins`: when, the country (where the host says, such as Cloudflare) and a keyed hash of
  the network, never the address. Rows are deleted after 90 days. Wrong codes are limited to 10 a minute per network
  (`LOGIN_LIMIT`).
- **Shared codes are Viewers only:** collaborators always need their own login, so a shared code's access is capped
  at Viewer (in the store, the admin pages and the API), it can't save or upload, and it can't connect to the MCP
  server.
- **Deleting:** admins never delete people. They take someone off a trip (None) or untick Code works. Each person
  deletes their own account at **/account** (Danger zone, typing their name), which also deletes the trips they made
  and those trips' photos.
- **Sessions:** a signed `hw_session` cookie (30 days; 12 hours for admins) that says only who. The code is
  looked up on every request, so turning one off signs its person out at once. A new code, a new password or a new `ADMIN_CODE`
  ends every session made before it.
- **Nothing is served before a code**: pages redirect to the login page, and photos, files and the API answer 401.
  Only the login page's own styles and logo (`/_gate/`) are open.
- **Wrong codes:** 10 tries a minute per network (Workers rate limiting on Cloudflare, in memory on your own
  server), counted before any code is checked.

The gate is [`worker/gate/`](worker/gate): `gate.js` (routes), `pages.js` (the pages, drawn on the server, no
scripts), `codes.js`, `session.js` and `store.js`. Tests: `test/gate.test.mjs`.

### Later: Google and other sign-ins

The plan, so the people model is ready for it: an `identities` table (provider, subject, person id) beside
`login_codes`. Signing in with Google matches a verified email to a person an admin has already added (no self sign-up),
then sets the same `hw_session` cookie. Codes keep working, so people without Google can still sign in.

## Connect Claude (MCP)

Hawalius is also a remote MCP server at `https://<your site>/mcp`, so you can work on your trips from Claude: look at
photos, file them under stops and pin them to places (points of interest, or where a side trip went), caption them,
write each stop up section by section, add places, side trips and stops, reorder them, and add a few photos at a time.
To change it or add a tool, see [docs/mcp.md](docs/mcp.md).

- **Connect:** in Claude, Settings, Connectors, Add custom connector, with the address `https://<your site>/mcp`.
  Claude registers itself and opens a Hawalius page where you type your code. In Claude Code:
  `claude mcp add --transport http hawalius https://<your site>/mcp`. Your site must be reachable from the internet
  over HTTPS for Claude to connect.
- **Who can connect:** anyone with a working login code. Everyone, admins included, sees only the trips they
  are a Collaborator or Trip admin on: trips they can only view (support access included) stay out of Claude, so
  their photos can't be viewed, downloaded or shared from it. Site admins (the admin code, or a code with the admin
  role) also get the people and code tools. `ADMIN_ONLY` in [`worker/oauth/oauth.js`](worker/oauth/oauth.js) lets only admins in.
- **Sign-in** is OAuth 2.1 with PKCE and dynamic client registration ([`worker/oauth/`](worker/oauth)). Tokens last an
  hour and refresh for 30 days. Only HMACs of them are stored, in the database. A connection ends when its code is turned off,
  replaced or deleted, or when `ADMIN_CODE` changes.
- **Tools** ([`worker/mcp/tools.js`](worker/mcp/tools.js)): `list_trips`, `get_trip`, `list_photos`, `view_photos`,
  `tag_photos`, `update_stop`, `save_place`, `remove_place`, `save_side_trip`, `remove_side_trip`, `save_waypoint`,
  `remove_waypoint`, `order_photos`, `share_photos`, `score_photos`, `similar_photos`, `keep_best`, `add_stop`,
  `move_stop`, `remove_stop`, `update_trip`, `create_trip` and `add_photo`. Every change is saved through
  `PUT /api/trips/<id>`, like the editor, so it is validated and its routes are worked out the same way. Pass the
  `version` from `get_trip` to avoid overwriting a change made in the app meanwhile.
- **Journal:** `add_journal_entry`, `list_journal`, `update_journal_entry` and `add_journal_photo`, for a trip's
  Trip admins ([`worker/mcp/journal-tools.js`](worker/mcp/journal-tools.js)), through `/api/journal` with the same
  rules as the app (see Private journal). No tool deletes an entry.
- **Photos through MCP** are JPEG, up to 8 MB each, as base64 or an https link. The date and place are read from the
  photo to file it under the nearest stop (within 60 km) or the stop whose dates match. The first time, Claude asks how
  precisely the trip keeps photo locations (`photoLocation`: `exact`, `50m` or `none`), and it is remembered for the
  trip. The stored file keeps its GPS, as photos added in the app do.
- **People (admins only):** `list_people`, `add_person` (by email: people choose their own name), `update_person` (email, role, note,
  code on or off),
  and `new_code`, as on /admin. Nothing deletes a person
  or a trip through MCP: those are in the app's danger zone only
  ([`worker/mcp/admin-tools.js`](worker/mcp/admin-tools.js)). A new code is shown once, as on /admin; existing codes
  can't be read back.
- **A trip's people:** `list_trip_people` and `set_trip_access` (viewer, collaborator, trip_admin or none, by email)
  for the trip's owner, its trip admins and site admins, as on `/trip/<id>/people`. Someone new gets a code, shown once.
- **Sharing:** `share_photos` makes a temporary link (`/shared/...`, 24 hours by default, at most 7 days, up to 60
  photos) to a page of photos that opens without a code. The link itself says which photos and until when, signed
  with `SESSION_SECRET` ([`worker/share.js`](worker/share.js)), so nothing is stored; changing that secret ends every link.
- **Photo links given to Claude** are fetched only from the public internet: on your own server
  (`server/safe-fetch.mjs`) addresses on your network, this machine or a cloud metadata service are refused.

## Host it

The same code runs everywhere. On Cloudflare it is a Worker with D1 and R2; anywhere else `server/node.mjs` gives it
the same shapes: SQLite (`node:sqlite`, built into Node) for the database, and a folder or any S3-compatible store for
photos and trips. Settings are environment variables: copy [`.env.example`](.env.example) to `.env`.

| | Database | Photos and trips | Good for |
|---|---|---|---|
| **Your own server** (`npm start`) | SQLite file in `DATA_DIR` | a folder in `DATA_DIR`, or S3 | a home server, a NAS, a small VPS |
| **Docker** (`docker compose up -d`) | the same, in the `./data` volume | the same | the same, kept tidy |
| **Cloudflare Workers** (`npm run deploy`) | D1 | R2 | free or cheap hosting with no server to look after |

Whichever you choose:

- **Use HTTPS** before anyone else signs in. Session cookies are `Secure`, so over plain http they only work on
  `localhost`. On your own server, put a reverse proxy in front, such as [Caddy](https://caddyserver.com)
  (`trips.example.com { reverse_proxy localhost:8787 }` gets its own certificate), and set `TRUST_PROXY=1` and
  `PUBLIC_URL=https://trips.example.com` so sign-in limits see each visitor's real address.
- **Back up** `DATA_DIR` (or your bucket and D1 database). The database holds people, codes and who is on which trip;
  the storage holds every trip, photo and journal entry.
- **Fill in the legal pages.** `/terms` and `/privacy` are a starting point written for a small invite-only site run
  from the UK; set `SITE_OPERATOR`, `SITE_CONTACT`, `SITE_LAW` and `SITE_HOSTING`, read
  [`worker/gate/legal.js`](worker/gate/legal.js) and change what doesn't fit you. They are not legal advice.

### Your own server

Node.js 22.5 or newer. `npm install`, `cp .env.example .env` and fill in `SESSION_SECRET` and `ADMIN_CODE`, then
`npm run build && npm start`. The database is created and migrated on start. Photos go in `DATA_DIR/media` unless
you set `STORAGE=s3` and the `S3_` settings (AWS S3, Backblaze B2, Wasabi, MinIO, Scaleway, Cloudflare R2's S3 API
and others). A daily clean-up runs inside the server. Run it under systemd, pm2 or Docker so it restarts.

### Docker

`cp .env.example .env`, fill it in, then `docker compose up -d`. Everything it keeps is in the `hawalius-data`
volume. To update: `git pull && docker compose up -d --build`. To back it up:
`docker compose exec hawalius tar -czf - -C /data . > hawalius-backup.tar.gz` (or use `STORAGE=s3`, so only the
database is in the volume).

### Cloudflare Workers

Needs a Cloudflare account and `npx wrangler login`.

1. `npx wrangler r2 bucket create hawalius-media` and `npx wrangler d1 create hawalius`; paste the `database_id` into
   [`wrangler.jsonc`](wrangler.jsonc), then `npm run db:migrate`.
2. `npx wrangler secret put SESSION_SECRET` (32+ random characters, for example `openssl rand -base64 32`) and
   `npx wrangler secret put ADMIN_CODE` (12+ characters you'll remember). Fill in the `vars` in `wrangler.jsonc`.
3. `npm run deploy`. It answers on `hawalius.<you>.workers.dev`, or add your own domain under `routes`.
4. **Check:** the address shows the login page; the admin code opens the app and /admin.

Locally: put `SESSION_SECRET` and `ADMIN_CODE` in `.dev.vars` (git-ignored), `npm run db:migrate:local`, then
`npx wrangler dev`. Add `--var DEV_USER:you` to skip the codes and be signed in as a test user (localhost only).

### Other notes

- `npm run build` writes `dist/`. The server ([`worker/index.js`](worker/index.js)) runs the login code gate, serves
  the app and streams photos from storage. It also has the small API the app saves through: `api/trips` and
  `api/photos/<trip id>/<file>`, keeping each saved trip as `trips/<id>.json` with its owner.
- To use another sign-in instead of login codes, change `who()` in `worker/auth.js` and drop the gate from
  `worker/index.js`.
- `npm run build:single` writes `dist-single/index.html`, the whole app in one file with photos and map inside, for
  sharing a preview.

## Security

Every page, photo and API call needs a signed-in person, and each trip is checked on every request. Login codes,
passwords and tokens are stored only as keyed or salted hashes. Viewers get photo locations no finer than the trip
allows, in the data and in the photo files. Session cookies are tied to the credentials that made them, so a new
password, code or `ADMIN_CODE` signs out every older session. Pages carry a Content Security Policy and can't be
framed by other sites. Found a problem? Please report it privately: see [SECURITY.md](SECURITY.md).

## More

- [docs/architecture.md](docs/architecture.md): how the pieces fit together, and what is kept where.
- [docs/mcp.md](docs/mcp.md): how the MCP server works, and how to add a tool.
- [docs/photo-apps.md](docs/photo-apps.md): getting photos out of Apple, Google, Amazon, OneDrive and phones.
- [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

## Licence

[GNU AGPL v3](LICENSE): use it, change it and host it for yourself or others. If you run a changed copy for other
people, share your changes with them under the same licence.

## Look

The interface follows Central UI (in `central-ui/`): light first, one accent, Geist.
Keyboard: ← → move between stops, O overview, T next trip, / or ⌘K search, Esc close.
