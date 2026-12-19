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

Sign in by typing your `ADMIN_CODE` in the login code box. Then press **+** to make a trip from your photos, and invite
people from /admin or from a trip's People page. Node.js 22.5 or newer.

## Host it

The same code runs everywhere. On Cloudflare it is a Worker with D1 and R2; anywhere else `server/node.mjs` gives it
the same shapes: SQLite (`node:sqlite`, built into Node) for the database, and a folder or any S3-compatible store for
photos and trips. Settings are environment variables: copy [`.env.example`](.env.example) to `.env`.

| | Database | Photos and trips | Good for |
|---|---|---|---|
| **Your own server** (`npm start`) | SQLite file in `DATA_DIR` | a folder in `DATA_DIR`, or S3 | a home server, a NAS, a small VPS |
| **Docker** (`docker compose up -d`) | the same, in the `hawalius-data` volume | the same | the same, kept tidy |
| **Cloudflare Workers** (`npm run deploy`) | D1 | R2 | free or cheap hosting with no server to look after |

Whichever you choose:

- **Use HTTPS** before anyone else signs in. Session cookies are `Secure`, so over plain http they only work on
  `localhost`. On your own server, put a reverse proxy in front, such as [Caddy](https://caddyserver.com)
  (`trips.example.com { reverse_proxy localhost:8787 }` gets its own certificate), and set `TRUST_PROXY=1` and
  `PUBLIC_URL=https://trips.example.com` so the site knows its own address and sign-in limits see each visitor's
  real address. Without them the sign-in page says what is missing. Docker publishes the port to the server itself
  only (`127.0.0.1:8787`), so nobody can go round the proxy.
- **Back up** `DATA_DIR` (or your bucket and D1 database). The database holds people, codes and who is on which trip;
  the storage holds every trip, photo and journal entry. Stop the server first, or the copy can catch the database
  halfway through a change (the steps are under each host below).
- **Fill in the legal pages.** `/terms` and `/privacy` are a starting point written for a small invite-only site run
  from the UK; set `SITE_OPERATOR`, `SITE_CONTACT`, `SITE_LAW` and `SITE_HOSTING`, read
  [`worker/gate/legal.js`](worker/gate/legal.js) and change what doesn't fit you. They are not legal advice.

### Your own server

Node.js 22.5 or newer. `npm install`, `cp .env.example .env` and fill in `SESSION_SECRET` and `ADMIN_CODE`, then
`npm run build && npm start`. The database is created and migrated on start. Photos go in `DATA_DIR/media` unless
you set `STORAGE=s3` and the `S3_` settings (AWS S3, Backblaze B2, Wasabi, MinIO, Scaleway, Cloudflare R2's S3 API
and others). A daily clean-up runs inside the server. Run it under systemd, pm2 or Docker so it restarts.

To back up, stop the server and copy `DATA_DIR` (`./data` unless you set it); to restore, stop it, put the copy back
and start it. One request can send at most 32 MB (`MAX_BODY_MB`), and 1 MB before signing in.

### Docker

`cp .env.example .env`, fill it in, then `docker compose up -d`. Everything it keeps is in the `hawalius-data`
volume. To update: `git pull && docker compose up -d --build`.

Back up with the site stopped for a moment, so the database is copied whole:

```sh
docker compose stop
docker compose run --rm -T --no-deps hawalius tar -czf - -C /data . > hawalius-backup.tar.gz
docker compose start
```

To restore, on a stopped site: `docker compose run --rm -T --no-deps hawalius tar -xzf - -C /data < hawalius-backup.tar.gz`,
then `docker compose start`. With `STORAGE=s3` only the database is in the volume.

### Cloudflare Workers

Needs a Cloudflare account and `npx wrangler login`.

1. `npx wrangler r2 bucket create hawalius-media` and `npx wrangler d1 create hawalius`; paste the `database_id` into
   [`wrangler.jsonc`](wrangler.jsonc), then `npm run db:migrate`.
2. `npx wrangler secret put SESSION_SECRET` (32+ random characters, for example `openssl rand -base64 32`) and
   `npx wrangler secret put ADMIN_CODE` (12+ characters you'll remember). Fill in the `vars` in `wrangler.jsonc`.
3. `npm run deploy`. It answers on `hawalius.<you>.workers.dev`, or add your own domain under `routes`.
4. **Check:** the address shows the login page; the admin code opens the app and /admin.

Locally: put `SESSION_SECRET` and `ADMIN_CODE` in `.dev.vars` (git-ignored), `npm run db:migrate:local`, then
`npx wrangler dev`. Add `--var DEV_USER:you` to skip the codes and be signed in as a test user (localhost only). On your own server,
`DEV_USER` in `.env` does the same for connections from that computer, and is ignored once `NODE_ENV=production`
(as in Docker), `PUBLIC_URL` or `TRUST_PROXY` is set.

### Other notes

- `npm run build` writes `dist/`. The server ([`worker/index.js`](worker/index.js)) runs the login code gate, serves
  the app and streams photos from storage. It also has the small API the app saves through: `api/trips` and
  `api/photos/<trip id>/<file>`, keeping each saved trip as `trips/<id>.json` with its owner.
- To use another sign-in instead of login codes, change `who()` in `worker/auth.js` and drop the gate from
  `worker/index.js`.
- `npm run build:single` writes `dist-single/index.html`, the whole app in one file with photos and map inside, for
  sharing a preview.

## Add a trip

1. Copy [`docs/example-trip.json`](docs/example-trip.json) to `trips/<name>-<year>.json` and fill it in.
2. Run `npm install` once, then `npm run basemap` (draws the offline map for the new area) and `npm run build`.
3. `npm run dev` to look at it.

Every field of a trip file is in [docs/trip-format.md](docs/trip-format.md).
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

**For the best routes, set each journey's start and end points by hand.** A road leg is routed from point to point,
so a ferry crossing that starts from a stop's centre gets snapped to whichever dock the router finds first, which can
mean the wrong ferry, two crossings and a long drive round. Split such a journey into legs and give each leg's `to`
at the exact ferry terminal, station or airport you used (the leg before a crossing ends at the departure terminal),
and set the trip's `start` and `end`, with the journey home in legs too (for example the ferry back, the drive to
the airport and the flight). Claude asks for these when it sets up a trip or a stop through MCP.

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

Screenshots come in hidden: the New trip guide and `npm run photos` hide any file named like a screenshot, tagged
as one by the phone, or a PNG with no camera, so viewers never see it and Edit trip can show it again. So do blank
photos, one colour all over like one taken in a pocket, or with no edges at all like a finger over the lens (`isBlank`, from the photo's fingerprint and sharpness) ([`scripts/screenshots.mjs`](scripts/screenshots.mjs)).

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
  slider (50% to 99%, starting at the trip's [clean-up setting](#automatic-clean-up)) sets how alike every photo in a group must be to every
  other, and the groups change as it moves. Each photo in the lightbox shows its score, its four parts and how alike it
  is to its group's best. Keep best (or Keep 2) hides the
  rest of a group; Keep the best of each does every group, with Undo. Photos still without a score are scored there
  from their thumbnails.
- **Copies:** in Edit trip's Photos tab, a photo that is 95% or more alike to another in the trip is marked **Copy**,
  and a photo with no location that is 85% or more alike to another is marked **Look-alike**, "with location" when
  its twin has one (`twins` in `scripts/likeness.mjs`). Tap the mark to see the two together, then **Use its location**
  (and its stop, if it is in another) or **Hide this copy**. A cropped copy looks different to the fingerprint, so it
  isn't found.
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
- **who is in it**: faces grouped into people, the same person on every trip, from OpenCV's
  [YuNet](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet) (MIT) and
  [SFace](https://github.com/opencv/opencv_zoo/tree/main/models/face_recognition_sface) (Apache 2.0), free for any use.

SigLIP 2 runs in [Immich](https://immich.app)'s machine-learning server, locally in Docker; the faces run in the script
itself. The script's first lines say how to set it up. About 7 photos a second on an M-series Mac.

The script stores these "signals" apart from the trip, in the site's storage (Cloudflare R2, or your own server's
folder or S3 store with `--server`) as `signals/<trip id>.json` with one face of each person
under `signals/<trip id>/people/`. The face embeddings themselves stay on the Mac (`~/.hawalius-faces`), never in git.
Each photo goes out with its `best` score, worked out from the signals each time the trip is read; the signals and
faces only go to the trip's admins, for **Edit trip > Best photos**, where they set the trip's `bestOf`: how much each
measure counts, bonus points for the people who count (tick their faces) and for favourites, and whether documents and
screenshots drop down. The best photos re-rank as they move the sliders. Deleting the trip deletes its signals.

### Find faces, in the browser

Faces don't need the Mac. **Photo manager > Tag people > Find faces** looks through every photo of the trips in view
that nobody has looked at yet, right there in the browser ([`src/faces.js`](src/faces.js),
[`scripts/face-math.mjs`](scripts/face-math.mjs)), with the same two open models as the Mac script: YuNet finds the
faces and SFace (8-bit) tells them apart ([`models/faces/`](models/faces/README.md), run by ONNX Runtime Web, MIT;
about 25 MB, loaded the first time). It first learns each known person's average face, from their face picture and up to 8 photos
the site says show only them, on any trip you manage. A face within 0.5 of that average is them, with the same id
(p1, p2, ...), so names and fixes carry on; faces nobody knows that turn up at least 3 times, each within 0.5 of the
others, become new people (0.6 ran different people of one family together; measured on 144 named faces). Each photo's people and face size are saved to the trip's signals (`PUT /api/trips/<id>/signals/faces`, trip
admins only), with `f`, how many faces it found, so it isn't looked at again, and a face picture of each new person.
The 128 numbers for each face are never stored or sent anywhere. About 3 photos a second; Stop keeps what is done.
The site's CSP allows `'wasm-unsafe-eval'` for this, which lets WebAssembly run and nothing else.

### People

**Edit trip > Photos > People** (trip admins only) shows everyone found in the trip's photos, most photos first. Open
someone to give them a name, look through their photos, tick any that aren't them and press **Not them**, or choose
**Same person as** to merge them with someone else. To tag someone who was missed, tick their photos anywhere in Photos
and pick them (or **New person**) under **Tag person**. **Add a person** makes someone to tag by hand, so a trip that
never ran the Mac script can have people too. The lightbox lists who is in each photo. In the Photo manager, **Two
people** is for a "person" who is really two faces close together (a kiss, cheek to cheek): name both, and both are
tagged in all of that person's photos, which is then dismissed. The Mac script only makes someone new once they turn up
at two moments at least half an hour apart, so a burst of shots of one odd face doesn't become a person.

People you have named or added are listed first. The rest are **Suggestions**, shown only when they are in at least as
many photos as the **In at least** slider says (starting at the trip's Tag people clean-up setting, 3 to begin with). **Dismiss** anyone you don't want to
tag: they aren't suggested again and don't count towards the best photos. **Dismissed**, at the bottom, lists them, and
**Bring back** (or naming or tagging them) undoes it.

Typing a name someone else already has asks whether they are the same person (**Yes** merges them) or someone else:
two people can't share a name, because named people are one person across trips, so **No** asks for a name of
their own and links to the other person to rename them too.

The fixes are kept apart from what the Mac found, in `signals/<trip id>/edits.json` ([`scripts/faces.mjs`](scripts/faces.mjs)),
and laid on top of it each time, so running the script again keeps them. The script starts from what the site already
knows: a face in a photo tagged with just one person shapes that person's average face, and each face is matched to
the nearest average face (so names and fixes carry over, also when the face model changes). Only the faces left over
are grouped into new people. It sends everyone found in at least 3 photos; the slider decides who is suggested.
Photos the app's Find faces has already looked at keep its people. What each photo gave is kept in
`~/.hawalius-faces/cache`, so running it again takes seconds (`--fresh` looks again). The script reads them back too: people merged
on the site are merged in its memory, and names given on one trip show on every trip it covers. The best photos follow
straight away (someone tagged by hand counts as a middling face). Like the faces, names only ever go to the trip's
admins, never to viewers, shared links or exports.

People you have named also have a photo of their own: tick one of their photos in the Photo manager, press **Use as
their photo** and tap their face in it (`cover` in [`scripts/faces.mjs`](scripts/faces.mjs)).

### Automatic clean-up

What the site tidies by itself, set once for the whole site in the **Photo manager > Automatic clean-up** (site
admins), kept in the media store as `settings/cleanup.json` ([`scripts/cleanup.mjs`](scripts/cleanup.mjs)):

- **Hide automatically:** screenshots and one-colour photos (a pocket, a covered lens), as they come in; **A finger
  over the lens** (off to begin with: it can also catch warm evening light and wood or sand at an edge): a soft, skin-coloured patch at an edge of an otherwise sharp photo, at least 8% of it (`finger`,
  worked out with the fingerprint, and by the 5-minute cron for older photos without hiding them); **Photos full of
  numbers**: more than the slider's number of numbers (signs, receipts, tickets), Off to begin with. Numbers are read
  by **Read numbers** on the same page, in the browser, with PaddleOCR's PP-OCRv4 models (Apache 2.0,
  [`models/text/`](models/text/README.md), about 15 MB, loaded the first time); only the count is kept (`digits`).
- **Similar photos:** how alike photos must be to group (the Similar slider starts here), and **Keep only the best
  automatically** Off, Best 1 or Best 2: from each group of similar photos keep the best 1 or 2 and hide the rest as new
  photos arrive (the New trip guide and the 5-minute fingerprint cron, for the groups new photos join).
- **Best photos:** how much each measure counts towards the best photo. **Photos with people in** gives a bonus for
  faces of anyone found or tagged and not dismissed, bigger faces more; Edit trip > Best photos > **Whose photos get
  the bonus** narrows it to the people you tick, per trip.
- **Tag people:** suggest someone once they are in at least this many photos, counted across all the trips shown in
  the Photo manager (in Edit trip, that trip alone).

Every trip follows these until one of its admins presses **Change from site-wide defaults** (in the Photo manager
with that trip open, or in Edit trip), which gives the trip its own copy (`cleanup`) to change; **Back to site-wide
defaults** removes it. A trip that had its own Best photos weights before keeps them as its own settings.
**Run clean-up now** does the same to the photos already in the trips in view, by each trip's settings: it says what
it would hide, **See them** shows exactly those photos, and **Hide** hides them, with Undo. Nothing is deleted, heroes
are never hidden, and a photo someone showed or hid by hand (`"manual": ["hidden"]`, set by Hide and Show again) is
left as they chose.

### Photo manager

**Photo manager** (beside Edit on the map, or press P; also on the globe and in Edit trip) shows every photo of one
trip, a few trips or all the trips you can see. **Tag people** and **Automatic clean-up** are at the top of its
sidebar, above the filters. Filter by trip, stop, who is in them (people named in People, matched
by name across trips), the best of each stop, hidden, no location, not on a stop, dates, and words (places, captions,
names, dates); group by trip, stop, month, day or person. Tick photos to hide or show them, tag someone, move them to a
stop or make one a stop's hero, in the trips you may edit. A photo's lightbox has **Show on map** and **Edit trip**.
**Map** (one trip) or **Globe** (several) takes you back; `#photos` and `#photos/<trip id>` open it directly.
## The map

Five map styles, picked from the layers button at the top right (on a phone, the swatches at the foot of the top
menu), or stepped through with S:

| Style | Look |
| --- | --- |
| **Atlas** | Warm paper map with soft hills. The default by day. |
| **Terrain** | Forests, parks and strong hill shading. |
| **Clean** | Almost white, so the photos lead. |
| **Night** | Deep blue-black with faint hills. The default in dark mode. |
| **Satellite** | Esri World Imagery, with a dark tint over the sea so the joins between captures (haze, sun glare) fade on water. Without WebGL it is the plain imagery. |

Until someone picks a style it is automatic (Atlas, or Night in dark mode); picking the one automatic would show keeps
it automatic. The choice is remembered per browser (`tm-mode`), and `defaultMode` in [`src/config.js`](src/config.js)
sets the starting style for a copy of the app.

The four designed maps ([`src/mapstyles.js`](src/mapstyles.js)) recolour the same open OpenStreetMap vector tiles,
served free by [OpenFreeMap](https://openfreemap.org) (commercial use allowed, no key; it can be self-hosted, for
example as one PMTiles file), and add shaded relief from the open [Terrain Tiles on AWS](https://registry.opendata.aws/terrain-tiles/).
MapLibre GL draws them underneath Leaflet, which still draws the route, stops and photos; `assets/maplibre.js` loads
the first time a designed map is shown. To add a style, add an entry to `LOOKS` in `src/mapstyles.js`.

**If you run Hawalius for money:** Esri World Imagery is licensed for personal, non-commercial use only. Buy an Esri
licence, or switch Satellite to open imagery first by changing `layers.satellite` in [`src/config.js`](src/config.js)
(Sentinel-2 cloudless 2016, CC BY 4.0, as `npm run imagery` uses, is open, though softer close up).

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
- **/admin, Login codes:** make a code for someone (one is suggested, such as `harbour-lantern-maple-0417`: three words and four digits, or type your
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
  server), counted before any code is checked. There is also a brake for the whole site: after 300 wrong tries in
  10 minutes from anywhere, login codes pause until it calms down (`BRAKE` in `worker/gate/gate.js`), so a code
  can't be guessed from thousands of addresses at once. Email and password, the admin code and people already signed
  in carry on.

The gate is [`worker/gate/`](worker/gate): `gate.js` (routes), `pages.js` (the pages, drawn on the server, no
scripts), `codes.js`, `session.js` and `store.js`. Tests: `test/gate.test.mjs`.

### Later: Google and other sign-ins

The plan, so the people model is ready for it: an `identities` table (provider, subject, person id) beside
`login_codes`. Signing in with Google matches a verified email to a person an admin has already added (no self sign-up),
then sets the same `hw_session` cookie. Codes keep working, so people without Google can still sign in.

## Saved, music and walkthroughs

- **Saved** (the bookmark in the top bar, the trip menu, the globe, or W): slideshows made in Hawalius or by Claude, and saved links to pages
  made elsewhere, such as a claude.ai artifact. A slideshow is `shows/<id>.json` in the media store ([`worker/shows.js`](worker/shows.js),
  [`scripts/shows.mjs`](scripts/shows.mjs)). It can be seen by its maker only (the default), by everyone who can see
  all its trips, or by anyone with its link (`/shared/show/<id>.<token>`, turned off by changing who can watch).
  Hidden photos, screenshots, face data and birthdays never go into one, and locations follow each trip's
  `photoLocation`.
- **Slides** are laid out from the photos' shapes and groups (one, two side by side, one big and two small, four,
  a mosaic, a title card or a map moment), with cuts, crossfades, pushes, zooms and grid builds, and change on the
  music's downbeats, with title cards on phrase starts.
- **Built-in music:** six original tracks (calm, upbeat, nostalgic, playful, dreamy, uplifting) in
  `public/music/library/`, made from scratch by [`scripts/compose-music.mjs`](scripts/compose-music.mjs) (a small
  synthesiser, no samples), so they are the site's own and free to use in shows, links and exports. Their music maps
  are exact. Anyone signed in can pick them. Run `node scripts/compose-music.mjs` (needs ffmpeg) after changing a
  track or adding one to `SONGS`.
- **Music** is `music/<owner>/<id>.m4a` (or `.mp3`) with `<id>.json` beside it. Each person's tracks are private;
  site admins also get `music/admin/`. Upload in the music picker (up to 25 MB). The first play works out the beats in
  the browser ([`scripts/beats.mjs`](scripts/beats.mjs)) and saves them as `<id>.beats.json`. Others hear a track
  only inside a show or walkthrough it is part of.
- **Birthdays:** in the Photo manager, a named person's Birthday gives "Ada, aged 6" captions and the
  "Birthdays over the years" idea. It is kept in each trip's people edits, which only its Trip admins can read.
- **Walkthroughs:** on a trip's map, Walkthrough plays the trip with its photos beside the map, from saved
  `walkthroughs` in the trip file (Create walkthrough: hero only, top 1 to 10 or all photos per stop, which stops,
  where photos sit, journey, pace and music).

## Connect Claude (MCP)

Hawalius is also a remote MCP server at `https://<your site>/mcp`, so you can work on your trips from Claude: look at
photos, file them under stops and pin them to places (points of interest, or where a side trip went), caption them,
write each stop up section by section, add places, side trips and stops, reorder them, and add a few photos at a time.
To change it or add a tool, see [docs/mcp.md](docs/mcp.md).

- **Connect:** in Claude, Settings, Connectors, Add custom connector, with the address `https://<your site>/mcp`.
  Claude registers itself and opens a Hawalius page where you sign in with your email and password. In Claude Code:
  `claude mcp add --transport http hawalius https://<your site>/mcp`. Your site must be reachable from the internet
  over HTTPS for Claude to connect.
- **Who can connect:** anyone with an account (email and password; a login code alone is not enough), and the
  owner's `ADMIN_CODE`. Everyone, admins included, sees only the trips they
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
- **Start and end points:** `create_trip` and `add_stop` tell Claude to ask where the trip began and ended (the
  journey home included) and where each leg started and ended, such as the exact ferry terminals and airports, and
  their answers list anything still to confirm under `check`. For best results, set these by hand rather than letting
  the router guess (see Journeys between stops).
- **Journal:** `add_journal_entry`, `list_journal`, `update_journal_entry` and `add_journal_photo`, for a trip's
  Trip admins ([`worker/mcp/journal-tools.js`](worker/mcp/journal-tools.js)), through `/api/journal` with the same
  rules as the app (see Private journal). No tool deletes an entry.
- **Slideshows and walkthroughs** ([`worker/mcp/show-tools.js`](worker/mcp/show-tools.js)): `slideshow_ideas`,
  `list_photo_people`, `set_person_details` (a birthday), `find_photos` and `pick_photos` (across trips, by people,
  dates, places, tags and scores, one or two of the best per year, age, trip or place, near-copies dropped),
  `list_music`, `list_shows`, `save_slideshow`, `save_show_link` (a claude.ai artifact or any page) and
  `save_walkthrough`. The server's instructions and its MCP prompts (`person_over_the_years`, `birthdays`,
  `trip_highlights`, `year_in_review`) carry the recipe, so any Claude gets it without a skill.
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

## Security

Every page, photo and API call needs a signed-in person, and each trip is checked on every request. Login codes,
passwords and tokens are stored only as keyed or salted hashes. Viewers get photo locations no finer than the trip
allows, in the data and in the photo files. Session cookies are tied to the credentials that made them, so a new
password, code or `ADMIN_CODE` signs out every older session. Pages carry a Content Security Policy and can't be
framed by other sites, and fonts, styles and scripts all come from the site itself. Login codes are limited per
network and by a site-wide brake, an account's password pauses for 15 minutes after ten wrong tries, uploads are
capped, and photo links given to Claude are only fetched from the public internet. Sharing photos by link, from the
app or from Claude, takes a Collaborator or Trip admin of the trip.

Worth knowing when you run a site: signing out clears the cookie on that device, and changing your password is what
ends sessions everywhere. A temporary photo link from Claude works until it expires (a week at most), and only
changing `SESSION_SECRET` ends it sooner. A site admin can give anyone a new login code, which lets that person set
a new password, so choose site admins as you would choose who holds the server. Found a problem? Please report it privately: see [SECURITY.md](SECURITY.md).

## More

- [docs/trip-format.md](docs/trip-format.md): every field of a trip file.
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
