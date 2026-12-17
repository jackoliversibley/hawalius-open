# Changelog

Versions follow [semantic versioning](https://semver.org): a fix is 1.0.x, a new feature 1.x.0, and a change that
needs something from people already running Hawalius is a new major version. Each entry says if you need to do
anything when updating.

## 1.0.0 (17 December 2026)

The first public release.

- **Trips on a map:** stops in the order they happened, with flights, ferries, trains and drives animated between
  them on real roads and rails. Step through by stop, by journey or photo by photo, with photos beside the map or
  across the top. A space globe and a timeline of the countries you've visited.
- **Make a trip from your photos:** the New trip guide reads dates and locations from your photos (and Google
  Takeout's separate location files), suggests stops and how you travelled, and files each photo under the nearest
  stop by day. Works with exports from Apple Photos, Google Photos, Amazon Photos, OneDrive and phones.
- **Edit trips:** stops, places, side trips, stories by section, hero photos, vehicles and colours.
- **People and privacy:** invite-only sign-in with login codes or email and password; Viewers, Collaborators and
  Trip admins per trip; viewers get photo locations only as precisely as the trip allows; site admins don't see
  people's trips. A private journal per trip.
- **Export:** HTML, a printable photo book (PDF), Markdown, KML, GPX, SVG, photos and a full backup.
- **Claude (MCP):** a remote MCP server at `/mcp`, so you can file photos, write up stops and keep a journal by
  talking to Claude.
- **Host it anywhere:** Node.js with SQLite and a folder or any S3-compatible store, Docker, or Cloudflare Workers
  with D1 and R2.
