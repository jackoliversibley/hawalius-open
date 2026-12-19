# Changelog

Versions follow [semantic versioning](https://semver.org): a fix is 1.0.x, a new feature 1.x.0, and a change that
needs something from people already running Hawalius is a new major version. Each entry says if you need to do
anything when updating.

## 1.0.0 (19 December 2026)

The first public release.

- **Trips on a map:** stops in the order they happened, with flights, ferries, trains and drives animated between
  them on real roads and rails. Step through by stop, by journey or photo by photo, with photos beside the map or
  across the top, sized by dragging their edge. Five map styles: Atlas, Terrain, Clean and Night, drawn from open
  OpenStreetMap vector tiles, and Satellite.
- **The globe is the home page:** every trip on a globe you can restyle in the Globe editor (Real Earth by night or
  day, City lights, Dots or Illustrated; arcs, routes or pins; one accent colour; stars, the Milky Way, Warp or
  Hyperdrive, which flies the world between 17 star systems). Point at a country for its years, days, photos and
  distance. Your travel stats (countries against the UN's 193, land, people, continents, distance and a rough CO2
  estimate), a home country for each year, My trips and Shared with me, and Your travels by year, a tour through
  each year's trips with their best photos.
- **Make a trip from your photos:** the New trip guide reads dates and locations from your photos (and Google
  Takeout's separate location files), suggests stops and how you travelled, and files each photo under the nearest
  stop by day. Works with exports from Apple Photos, Google Photos, Amazon Photos, OneDrive and phones.
- **Similar and best photos:** every photo gets a quality score and a similarity fingerprint (no AI, nothing sent
  anywhere). Edit trip groups near-duplicates with an "Alike at least" slider and keeps the best of each. On a Mac,
  an optional script adds Apple Photos' ratings, favourites, an image model's judgement and who is in each photo,
  and trip admins choose how much each counts towards the best photos. Faces use OpenCV's openly licensed YuNet and
  SFace models.
- **People:** name the people in a trip's photos, look through each person's photos, fix a wrong match, merge two
  people, split two faces taken for one, tag someone who was missed and choose each person's photo. Find faces runs
  in the browser with the same open models, so no Mac script is needed.
- **Photo manager and automatic clean-up:** every photo across your trips, filtered and grouped, with bulk hide, tag,
  move and hero. Site-wide clean-up settings (with a per-trip override) hide screenshots, blank photos, fingers over
  the lens and photos full of numbers, and keep only the best of each group of similar photos. Nothing is deleted.
- **Slideshows and walkthroughs:** slideshows across trips ("Ada over the years") with music timed to the beat, a
  built-in music library, and walkthroughs that play a trip on its own map.
- **Countries and layovers:** countries visited by year, edited by country or by year; an airport layover does not
  count as a visit.
- **Edit trips:** stops, places, side trips, stories by section, hero photos, vehicles and colours.
- **People and privacy:** invite-only sign-in with login codes or email and password; Viewers, Collaborators and
  Trip admins per trip; viewers get photo locations only as precisely as the trip allows; site admins don't see
  people's trips. A private journal per trip.
- **Security:** three-word login codes with per-network and site-wide limits on wrong tries, a pause on an
  account's password after ten wrong tries, links to photos only from a trip's Collaborators and Trip admins, capped uploads,
  fonts and scripts served only by the site itself, and photo links fetched only from the public internet.
- **Export:** HTML, a printable photo book (PDF), Markdown, KML, GPX, SVG, photos and a full backup.
- **Claude (MCP):** a remote MCP server at `/mcp`, so you can file photos, write up stops, make slideshows and keep
  a journal by talking to Claude or any MCP client. Connecting takes an account (email and password).
- **Host it anywhere:** Node.js with SQLite and a folder or any S3-compatible store, Docker, or Cloudflare Workers
  with D1 and R2.
