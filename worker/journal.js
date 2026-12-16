// The private journal: writing and photos kept on a trip, a stop, or a place, side trip or waypoint, that only Trip
// admins ever see. Each entry is one of two kinds of private:
//   "me"      Only me: its author and nobody else, ever. The default.
//   "admins"  Trip admins: the family journal, for the trip's owner and its Trip admins.
// Site admins get no more than anyone else here: being a site admin never opens someone else's journal, and a
// 24-hour support grant is view only, so it never does. Collaborators, Viewers, shared codes and temporary photo
// links never get anything.
//
// Entries are kept apart from the trip, because Collaborators save whole trips and must never see or overwrite them.
// R2 (bound as MEDIA) holds:
//   journal/<trip id>/<entry id>.json        one entry
//   journal/<trip id>/<entry id>/<name>.jpg  its photos, served only by /api/journal/..., never by /photos/
//
// The API, all behind the login code and checked on every request:
//   GET    /api/journal                                  every entry you may read, on every trip, newest first
//   GET    /api/journal/<trip>                           the entries you may read on one trip
//   POST   /api/journal/<trip>                           write one { at, date, title, text, visibility }
//   PUT    /api/journal/<trip>/<entry>                   change your own entry
//   DELETE /api/journal/<trip>/<entry>                   delete your own entry and its photos
//   PUT    /api/journal/<trip>/<entry>/photos/<name>.jpg add a photo to your own entry (JPEG)
//   GET    /api/journal/<trip>/<entry>/photos/<name>.jpg one photo, if you may read the entry
import { tripRoles } from "./gate/access.js";

export const VISIBILITY = ["me", "admins"];
export const LIMITS = { title: 120, text: 20000, photos: 30, photoBytes: 8 * 1024 * 1024 };
const ID = /^[a-z0-9-]{1,80}$/, ENTRY = /^j-[a-z0-9]{6,40}$/, FILE = /^[a-z0-9-]{1,120}\.jpg$/, DAY = /^\d{4}-\d{2}-\d{2}$/;

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const notFound = () => json({ error: "Not found" }, 404);

// A person's role on a trip, the same as everywhere else (worker/gate/access.js): site admins are only Trip admins
// of the trips that come with the site and of trips where they were made one. Support access is view only, so it
// never opens a journal. A shared code is never a Trip admin.
export async function journalRoles(env, user, deps = {}) {
  if (!user?.id || user.shared) return () => null;
  return tripRoles(env, user, deps);
}

// Whether one person may read one entry: only Trip admins, and then only the entries shared with Trip admins and
// their own.
export const mayRead = (role, user, e) => role === "admin" && (e.author === user.id || e.visibility === "admins");

export function newEntryId(now = Date.now()) {
  const rand = [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(36).padStart(2, "0")).join("");
  return `j-${now.toString(36)}${rand}`.slice(0, 42);
}

// Where an entry sits: the whole trip ({}), a stop ({ stop }), or one of the stop's places, side trips or the
// waypoints on the way to it ({ stop, place }). Returns an error message, or "".
export function placeProblem(trip, at) {
  if (!at || (!at.stop && !at.place)) return "";
  const s = (trip.stops || []).find((x) => x.id === at.stop);
  if (!s) return `No stop "${at.stop}" in this trip`;
  if (at.place && ![...(s.places || []), ...(s.arrive?.waypoints || [])].some((p) => p.id === at.place)) return `"${at.place}" isn't one of ${s.name}'s places or waypoints`;
  return "";
}

// Checks and tidies what someone sent. Returns { entry } or { error }.
export function clean(trip, body, was = {}) {
  const has = (k) => body && Object.prototype.hasOwnProperty.call(body, k);
  const e = { ...was };
  if (has("title")) e.title = String(body.title ?? "").trim();
  if (has("text")) e.text = String(body.text ?? "").replace(/\r\n/g, "\n").trim();
  if (has("date")) e.date = body.date ? String(body.date) : null;
  if (has("visibility")) e.visibility = body.visibility;
  if (has("at")) e.at = body.at && (body.at.stop || body.at.place) ? { stop: String(body.at.stop || ""), ...(body.at.place ? { place: String(body.at.place) } : {}) } : {};
  e.title ??= ""; e.text ??= ""; e.date ??= null; e.at ??= {}; e.visibility ??= "me"; e.photos ??= [];
  if (e.title.length > LIMITS.title) return { error: `A title can be at most ${LIMITS.title} characters` };
  if (e.text.length > LIMITS.text) return { error: `An entry can be at most ${LIMITS.text} characters. Split it into two.` };
  if (!e.title && !e.text && !e.photos.length && !body?.withPhotos) return { error: "Write something first" };
  if (e.date && !DAY.test(e.date)) return { error: "date is YYYY-MM-DD" };
  if (!VISIBILITY.includes(e.visibility)) return { error: 'visibility is "me" (only you) or "admins" (the trip\'s admins)' };
  const where = placeProblem(trip, e.at);
  if (where) return { error: where };
  return { entry: e };
}

async function keysUnder(bucket, prefix) {
  const keys = [];
  let cursor;
  do {
    const page = await bucket.list({ prefix, cursor });
    keys.push(...(page.objects || []).map((o) => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return keys;
}
const entryKeys = (keys) => keys.filter((k) => /^journal\/[a-z0-9-]+\/j-[a-z0-9]+\.json$/.test(k));
const getJson = async (env, key) => { try { return await (await env.MEDIA.get(key))?.json(); } catch { return null; } };
// R2 deletes up to 1000 keys at a time.
async function remove(env, keys) { for (let i = 0; i < keys.length; i += 1000) await env.MEDIA.delete(keys.slice(i, i + 1000)); }
const put = (env, key, value) => env.MEDIA.put(key, JSON.stringify(value), { httpMetadata: { contentType: "application/json" } });

// Every entry on one trip, whoever may read them; callers filter with mayRead.
export async function entriesOf(env, tripId) {
  const out = [];
  for (const key of entryKeys(await keysUnder(env.MEDIA, `journal/${tripId}/`))) { const e = await getJson(env, key); if (e?.id) out.push(e); }
  return out;
}

// Deletes a trip's whole journal (the trip itself is gone: cleanup.js, or its last Trip admin deleted their account).
export async function deleteJournal(env, tripId) {
  const keys = await keysUnder(env.MEDIA, `journal/${tripId}/`);
  await remove(env, keys);
  return keys.length;
}

// Deletes everything one person wrote, on every trip (they deleted their account).
export async function deleteAuthor(env, personId) {
  let n = 0;
  for (const key of entryKeys(await keysUnder(env.MEDIA, "journal/"))) {
    const e = await getJson(env, key);
    if (e?.author !== personId) continue;
    const media = await keysUnder(env.MEDIA, `journal/${e.trip}/${e.id}/`);
    await remove(env, [...media, key]);
    n++;
  }
  return n;
}

const order = (a, b) => String(b.date || b.created).localeCompare(String(a.date || a.created)) || String(b.created).localeCompare(String(a.created));

// What a reader gets: the entry, with addresses for its photos and whether it is theirs.
const out = (e, user, names = {}) => ({
  ...e,
  mine: e.author === user.id,
  authorName: e.author === user.id ? user.name : names[e.author] || e.authorName || "A Trip admin",
  photos: (e.photos || []).map((name) => ({ name, src: `api/journal/${e.trip}/${e.id}/photos/${name}` })),
});

// /api/journal/...: answers here, for app.api in worker/index.js. app: { builtIn, record } from worker/index.js.
export async function journalApi(request, env, url, user, deps, app) {
  if (!env.MEDIA) return json({ error: "Storage isn't set up" }, 503);
  const parts = url.pathname.split("/").filter(Boolean).slice(2); // after "api/journal"
  const method = request.method;
  const role = await journalRoles(env, user, deps);
  const built = await app.builtIn(env, request);
  async function tripOf(id) {
    if (!ID.test(id || "")) return null;
    const rec = await app.record(env, id);
    if (rec?.trip) return { trip: rec.trip, owner: built.has(id) ? "admin" : rec.owner };
    if (built.has(id)) return { trip: built.get(id), owner: "admin" };
    return null;
  }

  // Every entry this person may read, across all their trips: the Journal page.
  if (!parts.length && method === "GET") {
    const tripIds = new Set(entryKeys(await keysUnder(env.MEDIA, "journal/")).map((k) => k.split("/")[1]));
    const list = [], trips = [];
    for (const id of tripIds) {
      const t = await tripOf(id);
      const r = t && role(id, t.owner);
      if (r !== "admin") continue;
      const mine = (await entriesOf(env, id)).filter((e) => mayRead(r, user, e));
      if (!mine.length) continue;
      trips.push({ id, title: t.trip.title || id });
      list.push(...mine.map((e) => out(e, user)));
    }
    return json({ trips, entries: list.sort(order) });
  }

  const t = await tripOf(parts[0]);
  const r = t ? role(parts[0], t.owner) : null;
  // Anyone who isn't a Trip admin learns nothing, not even that the trip has a journal.
  if (r !== "admin") return notFound();
  const tripId = parts[0];

  if (parts.length === 1 && method === "GET") {
    return json({ trip: tripId, entries: (await entriesOf(env, tripId)).filter((e) => mayRead(r, user, e)).map((e) => out(e, user)).sort(order) });
  }
  if (parts.length === 1 && method === "POST") {
    let body;
    try { body = await request.json(); } catch { return json({ error: "Send the entry as JSON" }, 400); }
    const { entry, error } = clean(t.trip, body);
    if (error) return json({ error }, 400);
    const now = new Date().toISOString();
    const e = { id: newEntryId(), trip: tripId, author: user.id, authorName: user.name || "", source: body.source === "claude" ? "claude" : "app", created: now, updated: now, ...entry };
    await put(env, `journal/${tripId}/${e.id}.json`, e);
    return json({ ok: true, entry: out(e, user) }, 201);
  }

  if (!ENTRY.test(parts[1] || "")) return notFound();
  const key = `journal/${tripId}/${parts[1]}.json`;
  const e = await getJson(env, key);
  if (!e || !mayRead(r, user, e)) return notFound();

  if (parts.length === 2 && method === "GET") return json({ entry: out(e, user) });
  // Only whoever wrote an entry changes or deletes it; the other Trip admins can read the shared ones.
  if (parts.length === 2 && method === "PUT") {
    if (e.author !== user.id) return json({ error: "Only whoever wrote this entry can change it" }, 403);
    let body;
    try { body = await request.json(); } catch { return json({ error: "Send the entry as JSON" }, 400); }
    const keep = Array.isArray(body.photos) ? e.photos.filter((n) => body.photos.includes(n)) : e.photos;
    const { entry, error } = clean(t.trip, { ...body, photos: undefined }, { ...e, photos: keep });
    if (error) return json({ error }, 400);
    const gone = e.photos.filter((n) => !keep.includes(n));
    if (gone.length) await remove(env, gone.map((n) => `journal/${tripId}/${e.id}/${n}`));
    const next = { ...entry, id: e.id, trip: tripId, author: e.author, created: e.created, updated: new Date().toISOString() };
    await put(env, key, next);
    return json({ ok: true, entry: out(next, user) });
  }
  if (parts.length === 2 && method === "DELETE") {
    if (e.author !== user.id) return json({ error: "Only whoever wrote this entry can delete it" }, 403);
    const media = await keysUnder(env.MEDIA, `journal/${tripId}/${e.id}/`);
    await remove(env, [...media, key]);
    return json({ ok: true });
  }
  if (parts.length === 4 && parts[2] === "photos" && FILE.test(parts[3])) {
    const file = `journal/${tripId}/${e.id}/${parts[3]}`;
    if (method === "GET" || method === "HEAD") {
      if (!e.photos.includes(parts[3])) return notFound();
      const obj = await env.MEDIA.get(file);
      if (!obj) return notFound();
      // Private to whoever asked: never in a shared cache, checked again each time.
      const headers = new Headers({ "content-type": "image/jpeg", "cache-control": "private, no-store" });
      return new Response(method === "HEAD" ? null : obj.body, { headers });
    }
    if (method === "PUT") {
      if (e.author !== user.id) return json({ error: "Only whoever wrote this entry can add photos to it" }, 403);
      if (!e.photos.includes(parts[3]) && e.photos.length >= LIMITS.photos) return json({ error: `An entry can have at most ${LIMITS.photos} photos` }, 400);
      if (request.headers.get("content-type") !== "image/jpeg") return json({ error: "Photos must be JPEG" }, 415);
      if ((+request.headers.get("content-length") || 0) > LIMITS.photoBytes) return json({ error: "Photo too large" }, 413);
      const bytes = await request.arrayBuffer();
      if (bytes.byteLength > LIMITS.photoBytes) return json({ error: "Photo too large" }, 413);
      const head = new Uint8Array(bytes, 0, Math.min(3, bytes.byteLength));
      if (!(head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff)) return json({ error: "Photos must be JPEG" }, 415);
      await env.MEDIA.put(file, bytes, { httpMetadata: { contentType: "image/jpeg" } });
      if (!e.photos.includes(parts[3])) {
        const next = { ...e, photos: [...e.photos, parts[3]], updated: new Date().toISOString() };
        await put(env, key, next);
      }
      return json({ ok: true, src: `api/journal/${tripId}/${e.id}/photos/${parts[3]}` });
    }
  }
  return notFound();
}
