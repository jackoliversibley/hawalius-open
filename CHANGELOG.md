# Changelog

Versions follow [semantic versioning](https://semver.org): a fix is 1.0.x, a new feature 1.x.0, and a change that
needs something from people already running Hawalius is a new major version. Each entry says if you need to do
anything when updating.

## 1.0.0 (17 December 2026)

The first public release.

- **Trips on a map:** stops in the order they happened, with flights, ferries, trains and drives animated between
  them on real roads and rails. Step through by stop, by journey or photo by photo, with photos beside the map or
  across the top, sized by dragging their edge. A space globe and a timeline of the countries you've visited.
- **Make a trip from your photos:** the New trip guide reads dates and locations from your photos (and Google
  Takeout's separate location files), suggests stops and how you travelled, and files each photo under the nearest
  stop by day. Works with exports from Apple Photos, Google Photos, Amazon Photos, OneDrive and phones.
- **Similar and best photos:** every photo gets a quality score and a similarity fingerprint (no AI, nothing sent
  anywhere). Edit trip groups near-duplicates with an "Alike at least" slider and keeps the best of each. On a Mac,
  an optional script adds Apple Photos' ratings, favourites, an image model's judgement and who is in each photo,
  and trip admins choose how much each counts towards the best photos. Faces use OpenCV's openly licensed YuNet and
  SFace models.
- **People:** name the people in a trip's photos, look through each person's photos, fix a wrong match, merge two
  people and tag someone who was missed, by hand if you don't use the Mac script.
- **Edit trips:** stops, places, side trips, stories by section, hero photos, vehicles and colours.
- **People and privacy:** invite-only sign-in with login codes or email and password; Viewers, Collaborators and
  Trip admins per trip; viewers get photo locations only as precisely as the trip allows; site admins don't see
  people's trips. A private journal per trip.
- **Security:** three-word login codes with per-network and site-wide limits on wrong tries, capped uploads,
  fonts and scripts served only by the site itself, and photo links fetched only from the public internet.
- **Export:** HTML, a printable photo book (PDF), Markdown, KML, GPX, SVG, photos and a full backup.
- **Claude (MCP):** a remote MCP server at `/mcp`, so you can file photos, write up stops and keep a journal by
  talking to Claude.
- **Host it anywhere:** Node.js with SQLite and a folder or any S3-compatible store, Docker, or Cloudflare Workers
  with D1 and R2.
