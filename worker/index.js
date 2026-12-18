// The hosted site: the static app from assets, trip photos from R2, and a small API so trips made in the app's
// New trip guide are saved straight into R2. R2 (bound as MEDIA) holds:
//   photos/<trip id>/<name>.jpg   web copies the app shows (the same paths the app asks for, local or hosted)
//   originals/...                 private backups from npm run upload, never served
//   trips/<trip id>.json          a trip saved from the guide: { owner, trip, photos, saved }
// Every trip has an owner, so several people can each keep their own trips. Site admins only see the site's own
// trips and trips they're on, unless a trip's admins let them view it for support (worker/gate/access.js).
import { validate } from "../scripts/validate.mjs";
import { legsOf, legCount, sideTripsOf, keyOf, ROAD, flightPath, valhalla, rail, round } from "../scripts/geometry.mjs";
import { who } from "./auth.js";
import { gate, storeOf } from "./gate/gate.js";
import { tripAccess, tripRoles } from "./gate/access.js";
import { oauth } from "./oauth/oauth.js";
import { mcp } from "./mcp/server.js";
import { shared, makeShare } from "./share.js";
import { placePhotos, photoLocationOf, isHidden, withoutHidden } from "../scripts/location.mjs";
import { viewerCopy } from "./mcp/jpeg.js";
import { exportResponse } from "./export.js";
import { cleanUp, deletedMark, markDeleted, unmarkDeleted } from "./cleanup.js";
import { journalApi } from "./journal.js";
import { backfill, FIELDS as LIKENESS } from "./likeness.js";
import { readSignals, signalsApi } from "./signals.js";
import { applyBest } from "../scripts/likeness.mjs";
import { showsApi, sharedShow } from "./shows.js";

// A viewer never gets photo locations finer than the trip's setting; collaborators and admins get them exactly.
function forViewer(t) {
  if (t.access !== "view") return t;
  const trip = structuredClone(t);
  trip.photos = placePhotos(trip, withoutHidden(trip, trip.photos || []));
  // Viewers need the score (it picks the lead photos) but not the fingerprints for finding similar ones.
  for (const p of [...trip.photos, ...(trip.stops || []).flatMap((s) => s.photos || [])]) for (const k of LIKENESS) if (k !== "score") delete p[k];
  // Nor which people count towards the best photos (each photo's "best" score is all they need).
  delete trip.bestOf;
  return trip;
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const ID = /^[a-z0-9-]{1,80}$/, FILE = /^[a-z0-9-]{1,120}\.jpg$/;
const MAX_PHOTO = 8 * 1024 * 1024;
export const isJpeg = (bytes) => bytes.byteLength > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;

// Every photo file a trip names, as src or thumb.
const photoFiles = (trip, photos) => [...(photos || []), ...(trip?.stops || []).flatMap((s) => s.photos || [])].flatMap((p) => [p?.src, p?.thumb]).filter(Boolean);

// A trip may only name photo files in its own folder (photos/<trip id>/), or ones it already named. Without this, a
// trip someone makes could name another trip's photos, and its export, shares and Claude's view_photos (which read
// the files the trip names) would hand them over.
export function foreignPhotos(id, trip, photos, before) {
  const had = new Set(before ? photoFiles(before.trip, before.photos) : []);
  const own = new RegExp(`^photos/${id}/[a-z0-9-]{1,120}\\.jpg$`);
  return [...new Set(photoFiles(trip, photos))].filter((src) => typeof src !== "string" || (!own.test(src) && !had.has(src)));
}

// The trips that ship with the site (dist/_data/trips.json, written by the build). The gate keeps the file itself
// private; the app gets the trips through /api/trips, filtered by login code. Owned by the admin.
let builtInCache = null;
export async function builtIn(env, request) {
  if (builtInCache) return builtInCache;
  try {
    const res = await env.ASSETS.fetch(new Request(new URL("/_data/trips.json", request.url)));
    builtInCache = res.ok ? new Map((await res.json()).map((t) => [t.id, t])) : new Map();
  } catch { builtInCache = new Map(); }
  return builtInCache;
}

// Any trip by id, saved or built in: { trip, photos, owner }, or null.
export async function loadAnyTrip(env, built, id) {
  if (!ID.test(String(id || ""))) return null;
  const rec = await record(env, id);
  if (rec) return { trip: rec.trip, photos: rec.photos || [], owner: built.has(id) ? "admin" : rec.owner };
  const b = built.get(id);
  if (!b) return null;
  const { photos = [], routes, ...trip } = b;
  return { trip, photos, owner: "admin" };
}

export async function record(env, id) {
  const o = await env.MEDIA.get(`trips/${id}.json`);
  return o ? o.json() : null;
}

// Photo files never change under the same name. A browser keeps its own copy for a while (never a shared cache, as
// what's served depends on who asks): a day for the trip's own people and ten minutes for viewers, so hiding a photo or
// changing the trip's location setting reaches viewers soon.
const PHOTO_CACHE = "private, max-age=86400, stale-while-revalidate=604800";
const VIEWER_CACHE = "private, max-age=600";

// Road legs get real roads from Valhalla when the trip is saved, and train legs real railways from OpenStreetMap;
// flights arc; the rest go straight. A leg or side
// trip that is unchanged since the last save (same way of travelling, same points) keeps the route it had, so an
// edit to a story never redraws the railways the build worked out.
async function routes(env, trip, before) {
  const url = env.VALHALLA_URL || "https://valhalla1.openstreetmap.de/route";
  const known = new Map();
  if (before?.trip && Array.isArray(before.routes)) {
    for (let i = 0; i < legCount(before.trip); i++) {
      const r = before.routes[i];
      if (!r) continue;
      legsOf(before.trip, i).forEach((l, n) => r.legs?.[n]?.path && known.set(keyOf(l), r.legs[n].path));
      for (const x of sideTripsOf(before.trip.stops[i] || {})) if (r.side?.[x.to]?.path) known.set(keyOf(x), r.side[x.to].path);
    }
  }
  const route = async (l) => {
    const k = keyOf(l);
    if (known.has(k)) return known.get(k);
    let path = l.stops;
    if (l.by === "flight") path = flightPath(l.stops);
    else if (ROAD.has(l.by)) { try { path = await valhalla(url, l); } catch {} }
    else if (l.by === "train") { try { path = (await rail(env.OVERPASS_URL || "https://overpass-api.de/api/interpreter", l)) || path; } catch {} }
    return path.map(round);
  };
  const out = [];
  for (let i = 0; i < legCount(trip); i++) {
    const legs = [];
    for (const l of legsOf(trip, i)) legs.push({ by: l.by, path: await route(l) });
    const side = {};
    for (const x of sideTripsOf(trip.stops[i] || {})) side[x.to] = { by: x.by, path: await route(x) };
    out.push({ legs, side });
  }
  return out;
}

export async function api(request, env, url, user, deps) {
  const parts = url.pathname.split("/").filter(Boolean).slice(1); // after "api"
  const method = request.method;
  const SETTINGS = ["photoLocation", "bestOf"]; // trip fields only its admins may change
  if (parts[0] === "me" && !parts[1] && method === "GET") return json(user ? { user: user.id, name: user.name, admin: !!user.admin, shared: !!user.shared } : { user: null }, user ? 200 : 401);
  if (!user) return json({ error: "Enter your login code first" }, 401);
  // A shared code can be forwarded, so it only ever views: no saving, uploading or deleting.
  if (user.shared && method !== "GET" && method !== "HEAD") return json({ error: "A shared code can only view trips. Ask an admin to add you by email to make changes." }, 403);
  // Countries you've been to, as you've changed them on the globe (src/globe.js): { add: [names], remove: [names],
  // years: { name: [years typed] }, skip: { name: [trip years taken off] } }.
  // Yours alone, kept in R2 beside nothing else of yours; a shared code never gets here for a PUT (above).
  if (parts[0] === "me" && parts[1] === "countries" && !parts[2]) {
    const key = `people/${user.id}/countries.json`;
    if (method === "GET") { const o = await env.MEDIA.get(key); return json(o ? await o.json() : { add: [], remove: [] }); }
    if (method === "PUT") {
      let body;
      try { body = await request.json(); } catch { return json({ error: "Send JSON" }, 400); }
      const list = (x) => (Array.isArray(x) ? [...new Set(x.filter((n) => typeof n === "string" && n.length <= 80))].slice(0, 400) : []);
      // Per country, years for the timeline: years typed by hand, and skip, trip years taken off. Each is a list of
      // years; an older save's single year is read as a list of one.
      const yearMap = (x) => Object.fromEntries(Object.entries(x && typeof x === "object" && !Array.isArray(x) ? x : {})
        .map(([n, y]) => [n, [...new Set((Array.isArray(y) ? y : [y]).filter((v) => Number.isInteger(v) && v >= 1900 && v <= 2100))].sort((a, b) => a - b).slice(0, 120)])
        .filter(([n, y]) => n.length <= 80 && y.length).slice(0, 400));
      const out = { add: list(body?.add), remove: list(body?.remove), years: yearMap(body?.years), skip: yearMap(body?.skip) };
      await env.MEDIA.put(key, JSON.stringify(out), { httpMetadata: { contentType: "application/json" } });
      return json(out);
    }
    return json({ error: "Not allowed" }, 405);
  }
  // The private journal has its own rules (Trip admins only, never site admins as such): worker/journal.js.
  if (parts[0] === "journal") return journalApi(request, env, url, user, deps, { builtIn, record });
  const can = await tripAccess(env, user, deps);
  const built = await builtIn(env, request);
  // A trip's owner: whoever saved it, or the admin for a built-in trip. A saved copy of a built-in trip stays the admin's.
  const ownerOf = (id, rec) => (built.has(id) ? "admin" : rec?.owner);
  // Music and the Shows shelf (worker/shows.js).
  if (parts[0] === "music" || parts[0] === "shows") {
    const loadTrip = (tid) => loadAnyTrip(env, built, tid);
    const out = await showsApi(request, env, parts, user, json, { can, loadTrip, ownerOf: async (tid) => (await loadTrip(tid))?.owner || null });
    if (out) return out;
  }

  if (parts[0] === "trips" && parts.length === 1 && method === "GET") {
    const list = await env.MEDIA.list({ prefix: "trips/" });
    const recs = await Promise.all(list.objects.map((o) => env.MEDIA.get(o.key).then((x) => x?.json())));
    const out = new Map([...built].map(([id, t]) => [id, { ...structuredClone(t), owner: "admin" }]));
    for (const r of recs) if (r?.trip?.id) out.set(r.trip.id, { ...r.trip, photos: r.photos, routes: r.routes, owner: ownerOf(r.trip.id, r) });
    const seen = [];
    const role = await tripRoles(env, user, deps);
    // manage: this person may choose who is on the trip (/trip/<id>/people) and change its settings.
    for (const t of out.values()) {
      const access = can(t.id, t.owner);
      if (!access) continue;
      // Each photo's best-of score, from the signals a Mac worked out (worker/signals.js), for picking lead photos.
      const sig = await readSignals(env, t.id);
      if (sig) applyBest(t, t.photos, sig);
      seen.push(forViewer({ ...t, access, manage: role(t.id, t.owner) === "admin" }));
    }
    return json(seen);
  }
  const id = parts[1];
  // A trip's export, streamed as a download, for its admins (worker/export.js).
  if (parts[0] === "trips" && ID.test(id || "") && parts[2] === "export" && method === "GET") {
    const rec = await record(env, id);
    const owner = ownerOf(id, rec);
    if (!owner || !can(id, owner)) return json({ error: "No such trip" }, 404);
    if ((await tripRoles(env, user, deps))(id, owner) !== "admin") return json({ error: "Only the trip's admins can export it" }, 403);
    const trip = rec ? { ...rec.trip, photos: rec.photos || [], routes: rec.routes || [] } : structuredClone(built.get(id));
    const sig = await readSignals(env, id);
    if (sig) applyBest(trip, trip.photos, sig);
    return exportResponse(request, env, trip, url);
  }
  // A trip's best-photo signals and faces (worker/signals.js), and fixes to who is in which photo, for its admins:
  // Edit trip > Best photos and Photos > People.
  if (parts[0] === "trips" && ID.test(id || "") && parts[2] === "signals" && (method === "GET" || method === "PUT")) {
    const rec = await record(env, id);
    const owner = ownerOf(id, rec);
    if (!owner || !can(id, owner)) return json({ error: "No such trip" }, 404);
    if ((await tripRoles(env, user, deps))(id, owner) !== "admin") return json({ error: "Only the trip's admins can see who is in its photos" }, 403);
    return signalsApi(env, id, parts.slice(3), json, request);
  }
  if (parts[0] === "trips" && ID.test(id || "")) {
    const old = await record(env, id);
    const owner = ownerOf(id, old);
    // A new id is free to whoever saves it first, except one deleted in the last few days: its photos, journal and
    // people are still kept so the delete can be undone, so only whoever owned it may take it back.
    const mark = !owner && method === "PUT" ? await deletedMark(env, id) : null;
    if (mark && mark.owner !== user.id) return json({ error: "That trip id was used by a trip deleted in the last few days; rename the trip" }, 409);
    const access = owner ? can(id, owner) : "edit";
    if (owner && access !== "edit") return json({ error: access ? "You can view this trip but not change it" : "That trip id belongs to someone else; rename the trip" }, access ? 403 : 409);
    if (method === "PUT") {
      let body;
      try { body = await request.json(); } catch { return json({ error: "Send the trip as JSON" }, 400); }
      const { trip } = body || {};
      // Trip settings (the photo location precision viewers get) are for the trip's admins: site admins, its owner
      // and its trip admins. Collaborators change content, including photo locations themselves.
      const was = old?.trip || (built.has(id) ? built.get(id) : null);
      if (was && trip && SETTINGS.some((k) => JSON.stringify(trip[k] ?? null) !== JSON.stringify(was[k] ?? null))
        && (await tripRoles(env, user, deps))(id, owner) !== "admin") {
        return json({ error: "Only the trip's admins can change its settings: how precisely viewers see photo locations, and what makes a photo the best" }, 403);
      }
      // Locations are stored exactly (to about 1 m); viewers get them rounded to the trip's setting when they read it.
      const photos = trip ? placePhotos(trip, body.photos || [], "exact") : [];
      // The best-of score is worked out each time the trip is read (from its signals), never stored.
      if (trip) for (const p of [...photos, ...(trip.stops || []).flatMap((s) => s.photos || [])]) if (p && typeof p === "object") delete p.best;
      if (!trip || trip.id !== id) return json({ error: "The trip's id must match the address" }, 400);
      const problems = validate({ ...trip, photos });
      if (problems.length) return json({ error: "The trip has problems", problems }, 400);
      const before = old || (built.has(id) ? { trip: built.get(id), photos: built.get(id).photos, routes: built.get(id).routes } : null);
      const foreign = foreignPhotos(id, trip, photos, before);
      if (foreign.length) return json({ error: "The trip names photos from outside its own folder", problems: foreign.slice(0, 10).map((x) => `${x}: photos for this trip live in photos/${id}/`) }, 400);
      const rec = { owner: owner || user.id, trip, photos, routes: await routes(env, trip, before), saved: new Date().toISOString() };
      await env.MEDIA.put(`trips/${id}.json`, JSON.stringify(rec), { httpMetadata: { contentType: "application/json" } });
      if (!old) await unmarkDeleted(env, id).catch(() => {});
      // Making a trip makes you its Trip admin, and anyone who changes trips needs a password (gate/passwords.js).
      if (!old && !user.admin && !user.hasPassword) await storeOf(env, deps)?.passwordDue?.(user.id);
      return json({ ok: true, id });
    }
    if (method === "DELETE") {
      // Deleting is for the trip's admins (whoever made it is one), not for someone who was only allowed to edit.
      if ((await tripRoles(env, user, deps))(id, owner) !== "admin") return json({ error: "Only the trip's admins can delete it" }, 403);
      if (!old) return json({ error: built.has(id) ? "This trip ships with the site; there are no changes to undo" : "No such trip" }, built.has(id) ? 409 : 404);
      await env.MEDIA.delete(`trips/${id}.json`);
      // Its photos stay 3 days, so a mistaken delete can be undone, then the daily clean-up deletes them (cleanup.js).
      await markDeleted(env, id, Date.now(), owner);
      return json({ ok: true });
    }
  }
  if (parts[0] === "photos" && ID.test(parts[1] || "") && FILE.test(parts[2] || "") && method === "PUT") {
    const rec = await record(env, parts[1]);
    const owner = ownerOf(parts[1], rec);
    if (!owner) return json({ error: "Save the trip before its photos" }, 409);
    if (can(parts[1], owner) !== "edit") return json({ error: "You can't change this trip" }, 403);
    if (request.headers.get("content-type") !== "image/jpeg") return json({ error: "Photos must be JPEG web copies" }, 415);
    const size = +request.headers.get("content-length") || 0;
    if (size > MAX_PHOTO) return json({ error: "Photo too large" }, 413);
    const body = await request.arrayBuffer();
    if (body.byteLength > MAX_PHOTO) return json({ error: "Photo too large" }, 413);
    if (!isJpeg(new Uint8Array(body))) return json({ error: "Photos must be JPEG web copies" }, 415);
    await env.MEDIA.put(`photos/${parts[1]}/${parts[2]}`, body, { httpMetadata: { contentType: "image/jpeg", cacheControl: "public, max-age=31536000, immutable" } });
    return json({ ok: true });
  }
  return json({ error: "Not found" }, 404);
}

// Sent with every answer: never framed by another site, no type sniffing, no full addresses leaked to other sites.
// The app's pages also get a Content Security Policy that only runs the site's own scripts (the gate's pages and the
// shared photo pages set a stricter one of their own).
const APP_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; "
  + "connect-src 'self' https:; font-src 'self' data:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; "
  + "form-action 'self'; frame-ancestors 'none'";
export function secure(res) {
  if (!res || res.status === 101) return res;
  const out = new Response(res.body, res);
  const h = out.headers;
  if (!h.has("X-Content-Type-Options")) h.set("X-Content-Type-Options", "nosniff");
  if (!h.has("Referrer-Policy")) h.set("Referrer-Policy", "strict-origin-when-cross-origin");
  if (!h.has("X-Frame-Options")) h.set("X-Frame-Options", "DENY");
  if (!h.has("Strict-Transport-Security")) h.set("Strict-Transport-Security", "max-age=31536000");
  if (!h.has("Content-Security-Policy") && (h.get("content-type") || "").includes("text/html")) h.set("Content-Security-Policy", APP_CSP);
  return out;
}

// Changes to the API come only from this site's own pages (and Claude, whose requests carry no Origin). The session
// cookie is SameSite=Lax already; this is a second lock.
const crossSite = (request, url) => {
  const o = request.headers.get("Origin");
  return !!o && o !== url.origin && !["GET", "HEAD", "OPTIONS"].includes(request.method);
};

export async function handle(request, env, deps = {}) {
  return secure(await answer(request, env, deps));
}

async function answer(request, env, deps = {}) {
    const url = new URL(request.url);
    // Claude and other MCP clients: /mcp takes an OAuth token (worker/mcp/, worker/oauth/), not the session cookie.
    if (url.pathname === "/mcp") return mcp(request, env, deps, { api, builtIn, record, tripAccess, makeShare });
    // Temporary photo links made by the MCP server's share_photos: open without a login code until they expire.
    if (url.pathname.startsWith("/shared/show/")) { const built = await builtIn(env, request); return (await sharedShow(request, env, (id) => loadAnyTrip(env, built, id))) || new Response("Not found", { status: 404 }); }
    if (url.pathname.startsWith("/shared/")) return shared(request, env);
    const signIn = await oauth(request, env, deps);
    if (signIn) return signIn;
    const user = await who(request, env, deps);
    const gated = await gate(request, env, user, deps); // the login code gate answers first (worker/gate/gate.js)
    if (gated) return gated;
    if (url.pathname.startsWith("/api/")) {
      if (crossSite(request, url)) return json({ error: "Changes can only come from this site" }, 403);
      return api(request, env, url, user, deps);
    }
    if (url.pathname.startsWith("/photos/") && (request.method === "GET" || request.method === "HEAD")) {
      const key = decodeURIComponent(url.pathname.slice(1));
      // A trip's photos are for the people who may see the trip.
      const built = await builtIn(env, request);
      const seg = key.split("/");
      // photos/<trip id>/<file>, or an older photos/<file> that a built-in trip names directly.
      const tripId = seg.length > 2 ? seg[1] : [...built.values()].find((t) => (t.stops || []).some((s) => (s.photos || []).some((p) => p.src === key)))?.id || "";
      if (!ID.test(tripId) || key.includes("..")) return new Response("Not found", { status: 404 });
      const rec = built.has(tripId) ? null : await record(env, tripId);
      const owner = built.has(tripId) ? "admin" : rec?.owner;
      const access = owner ? (await tripAccess(env, user, deps))(tripId, owner) : null;
      if (!access) return new Response("Not found", { status: 404 });
      // A hidden photo is for the trip's collaborators and admins only.
      const t = rec?.trip || built.get(tripId);
      if (access === "view" && isHidden(t, rec ? rec.photos : t?.photos, key)) return new Response("Not found", { status: 404 });
      // Photo files keep their GPS. A viewer gets it no finer than the trip's setting: rounded to about 50 m, or
      // taken out. Owners, trip admins and collaborators get the file as stored.
      const mode = access === "view" ? photoLocationOf(rec?.trip || built.get(tripId)) : "exact";
      if (mode !== "exact") {
        const whole = await env.MEDIA.get(key);
        if (!whole) return env.ASSETS.fetch(request);
        const body = viewerCopy(new Uint8Array(await whole.arrayBuffer()), mode);
        if (!body) return new Response("Not found", { status: 404 });
        const h = { "content-type": "image/jpeg", "cache-control": VIEWER_CACHE, etag: `"${mode}-${whole.httpEtag.replace(/"/g, "")}"` };
        if (request.headers.get("if-none-match") === h.etag) return new Response(null, { status: 304, headers: h });
        return new Response(request.method === "HEAD" ? null : body, { headers: h });
      }
      const obj = await env.MEDIA.get(key, { onlyIf: request.headers, range: request.headers });
      if (!obj) return env.ASSETS.fetch(request); // not in R2: fall back to photos shipped with the site
      const headers = new Headers();
      obj.writeHttpMetadata(headers);
      headers.set("etag", obj.httpEtag);
      headers.set("cache-control", access === "view" ? VIEWER_CACHE : PHOTO_CACHE);
      if (!("body" in obj)) return new Response(null, { status: 304, headers });
      return new Response(request.method === "HEAD" ? null : obj.body, { headers });
    }
    const res = await env.ASSETS.fetch(request);
    // Behind a login: the app's pages and files must never sit in a shared cache.
    const out = new Response(res.body, res);
    out.headers.set("Cache-Control", "private, no-cache");
    return out;
}

const FILL = "*/5 * * * *"; // as in wrangler.jsonc

export default {
  fetch: (request, env) => handle(request, env),
  // Daily: the clean-up (cleanup.js). Every 5 minutes: scores and fingerprints for photos that have none (likeness.js).
  scheduled: (event, env, ctx) => ctx.waitUntil(event.cron === FILL ? backfill(env) : cleanUp(env)),
};
