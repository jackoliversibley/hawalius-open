// The MCP server's tools: what someone can do with their trips from Claude. Every read checks the same per-trip access
// as the app (worker/gate/access.js), and every change goes through the app's own API (PUT /api/trips/<id> and
// PUT /api/photos/...), so it is validated, permission-checked and routed exactly like a change made in the editor.
import { prepare } from "./jpeg.js";
import { PHOTO_LOCATION, placePhoto, photoLocationOf } from "../../scripts/location.mjs";
import { tripRoles } from "../gate/access.js";
import { stopDays, daysText, nearestStop, stopByTime } from "../../scripts/filing.mjs";
import { groups as similarGroups, keepBest, similarity, hasFingerprint, MODES } from "../../scripts/likeness.mjs";
import { fillPhotos, storeFingerprints } from "../likeness.js";

const ID = /^[a-z0-9-]{1,80}$/;
const BY = ["flight", "campervan", "car", "ev", "road", "bus", "train", "ferry", "boat", "walk", "other"];
const MAX_PHOTO = 8 * 1024 * 1024;
const MAX_VIEW_BYTES = 6 * 1024 * 1024;
const NEAR_KM = 60;
// Photo locations are kept exact (5 decimal places). trip.photoLocation, "exact", "50m" or "none", is how precisely
// VIEWERS see them (scripts/location.mjs; the site rounds on read). Only the trip's admins change it. Claude here
// always works for someone who can edit the trip, so it sees exact locations.
const LOCATIONS = PHOTO_LOCATION;
// The person's role on a loaded trip: "admin" (owner, trip admin, site admin) or "edit".
const roleOf = async (c, t) => (await tripRoles(c.env, c.user, c.deps))(t.trip.id, t.owner);
async function adminOf(c, t, what) {
  if ((await roleOf(c, t)) !== "admin") fail(`Only the trip's admins (its owner, trip admins and site admins) can ${what}.`);
}
function placed(lat, lng, mode) {
  const p = placePhoto({ lat, lng }, mode);
  return p?.lat == null ? null : [p.lat, p.lng];
}

// A trip with no sections of its own reads its stops' stories and memories as these two (src/sections.js does the same).
const LEGACY_SECTIONS = [{ id: "stories", title: "Stories", kind: "list" }, { id: "memories", title: "Other memories", kind: "list" }];

export class ToolError extends Error {}
const fail = (msg) => { throw new ToolError(msg); };

const slug = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
const copy = (x) => JSON.parse(JSON.stringify(x));
function freeId(base, taken) {
  let id = slug(base) || "item", n = 2;
  const root = id;
  while (taken.has(id)) id = `${root}-${n++}`;
  return id;
}
function b64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function unb64(text) {
  const s = atob(String(text).replace(/^data:[^,]*,/, "").replace(/\s+/g, ""));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export const sectionsOf = (trip) => (Array.isArray(trip.sections) ? trip.sections : LEGACY_SECTIONS);

// Through MCP, everyone, site admins included, works only on trips where they are a Collaborator or Trip admin
// (tripAccess, worker/gate/access.js). A trip they can only view, such as a 24-hour support grant, stays out of
// Claude, so nothing here can read, download or share its photos.
const mcpAccess = (level) => (level === "edit" ? "edit" : null);

// The tools' shared plumbing for one request: who is asking, and how to read and save their trips.
export function context({ request, env, user, deps, app }) {
  const origin = new URL(request.url).origin;
  const call = async (method, path, body, headers = {}) => {
    const req = new Request(origin + path, { method, body, headers });
    const res = await app.api(req, env, new URL(req.url), user, deps);
    const out = await res.json().catch(() => ({}));
    return Array.isArray(out) ? { status: res.status, list: out } : { status: res.status, ...out };
  };

  async function load(id, need = "view") {
    if (!ID.test(String(id || ""))) fail("trip_id must be a trip's id, from list_trips");
    const built = await app.builtIn(env, request);
    const rec = await app.record(env, id);
    const owner = built.has(id) ? "admin" : rec?.owner;
    const can = await app.tripAccess(env, user, deps);
    const access = owner ? mcpAccess(can(id, owner)) : null;
    if (!access) fail(`No trip "${id}" that you can open. list_trips shows yours.`);
    if (need === "edit" && access !== "edit") fail(`You're a viewer of "${id}", not a collaborator. Ask one of its trip admins to make you a collaborator.`);
    let trip, photos;
    if (rec) ({ trip, photos = [] } = rec);
    else { const { photos: p = [], routes, owner: o, access: a, ...t } = built.get(id); trip = t; photos = p; }
    return { trip: copy(trip), photos: copy(photos || []), access, owner, saved: rec?.saved || null, stored: !!rec };
  }

  async function save(t, version) {
    if (version && t.saved && version !== t.saved) fail(`The trip was changed since you read it (version ${t.saved}). Read it again with get_trip, then make your change.`);
    const r = await call("PUT", `/api/trips/${t.trip.id}`, JSON.stringify({ trip: t.trip, photos: t.photos }), { "content-type": "application/json" });
    if (r.status !== 200) fail([r.error || `Saving failed (${r.status})`, ...(r.problems || [])].join("\n"));
    const after = await app.record(env, t.trip.id);
    return after?.saved || null;
  }

  async function photoBytes(key) {
    const obj = await env.MEDIA.get(key);
    if (obj) return new Uint8Array(await obj.arrayBuffer());
    const res = await env.ASSETS.fetch(new Request(`${origin}/${key}`));
    return res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
  }

  const share = (opts) => app.makeShare(env, origin, opts);

  return { origin, user, env, deps, request, call, load, save, photoBytes, share };
}

// Routes are worked out from the points a journey gives, and a guessed point goes wrong quietly: a ferry leg that
// starts from a stop's centre gets snapped to whichever dock the road router finds, which can mean two ferries and a
// long drive round. So after a trip or stop is set up, Claude is asked to check the hand-set start and end points.
const TERMINAL = { flight: "airport", ferry: "ferry terminal", boat: "jetty or harbour", train: "station" };
const legsOf = (arrive) => (arrive?.legs?.length ? arrive.legs : arrive?.by ? [arrive] : []);
function routeChecks(trip, only) {
  const out = [];
  if (!only && !trip.start) out.push("Where did the trip begin, such as their home airport? Ask, and set start with update_trip.");
  if (!only && !trip.end) out.push("How did they get home after the last stop? Ask for each part (for example the ferry back, the drive to the airport and the flight home) and set end with update_trip, with a leg for each part and its to point at the exact terminal or airport.");
  trip.stops.forEach((s, i) => {
    if (only && s.id !== only) return;
    const from = i ? trip.stops[i - 1].name : trip.start?.name;
    if (!from) return;
    const legs = legsOf(s.arrive);
    if (!legs.length) { out.push(`How did they get from ${from} to ${s.name}? Ask, then set arrive with update_stop.`); return; }
    const kinds = [...new Set(legs.map((l) => TERMINAL[l.by]).filter(Boolean))];
    if (kinds.length) out.push(`${from} to ${s.name}: ask which ${kinds.join(" and ")} they left from and arrived at, and set each by hand as a leg's to point (the leg before a crossing ends at the departure terminal), rather than leaving the router to guess.`);
  });
  return out;
}
const CHECK = " The answer's check lists start and end points to confirm: ask the person about each, and set them by hand, before going on.";

const stopOf = (trip, id) => trip.stops.find((s) => s.id === id) || fail(`No stop "${id}" in this trip. get_trip lists the stops.`);
// A stop's places, and the waypoints on the way to it (arrive.waypoints): photos and lines can be pinned to either.
const spotsOf = (stop) => [...(stop.places || []), ...(stop.arrive?.waypoints || [])];
const placeOk = (stop, at) => {
  if (at == null || at === "") return;
  if (!spotsOf(stop).some((p) => p.id === at)) fail(`"${at}" isn't one of ${stop.name}'s places or waypoints. Add it with save_place or save_waypoint first.`);
};
const heroOk = (t, hero) => { if (hero) findPhoto(t, hero); };

// Every photo in a trip, wherever it is kept: the trip's photo list (from the guide, npm run photos or upload) and
// photos placed by hand in a stop. [{ p, stop, own }] where own is the stop it is kept in, if hand-placed.
function allPhotos(t) {
  return [
    ...t.photos.map((p) => ({ p, stop: p.stop || null, own: null })),
    ...t.trip.stops.flatMap((s) => (s.photos || []).map((p) => ({ p, stop: s.id, own: s.id }))),
  ];
}
// Each stop's days, from its date or its photos, running on to the next stop's first day (scripts/filing.mjs).
const photosAt = (t) => (s) => allPhotos(t).filter((x) => x.stop === s.id && !x.p.hidden).map((x) => x.p);
const daysOf = (t) => stopDays(t.trip.stops, photosAt(t));
const findPhoto = (t, src) => allPhotos(t).find((x) => x.p.src === src) || fail(`No photo "${src}" in this trip. list_photos shows them.`);
// Every photo that leads something: the trip, a stop, a place or a waypoint.
const heroesOf = (trip) => new Set([trip.hero, ...trip.stops.flatMap((s) => [s.hero, ...spotsOf(s).map((q) => q.hero)])].filter(Boolean));
// Fills in the score and similarity fingerprint (scripts/likeness.mjs) of photos that have none, up to max, from
// their thumbnails, and keeps them on the site for a saved trip. Returns how many are still to do.
async function fingerprints(c, t, max = 300) {
  const { done, left, failed } = await fillPhotos(allPhotos(t).map((x) => x.p), (key) => c.photoBytes(key), max);
  if (done.size && t.stored) await storeFingerprints(c.env, t.trip.id, done);
  return { done: done.size, left, failed };
}
const MODE = {
  mode: { type: "string", enum: Object.keys(MODES), default: "near", description: "near: bursts and the same shot taken twice (default). scene: the same scene from a slightly different angle or moment, so bigger groups" },
  min_similarity: { type: "number", minimum: 0.5, maximum: 1, description: "Instead of mode: group photos where every one is at least this similar to every other (0.5 to 1, as the similarity each photo shows). About 0.85 is a burst; the Similar slider in Edit trip uses the same scale as a percentage" },
};
// The trip's groups of similar photos that show (or, with hidden, hidden ones too), at one stop or all.
function similarOf(t, a) {
  const heroes = heroesOf(t.trip);
  if (a.stop_id) stopOf(t.trip, a.stop_id);
  const items = allPhotos(t).filter((x) => (!a.stop_id || x.stop === a.stop_id) && (a.hidden || x.p.hidden !== true)).map((x) => ({ ...x, hero: heroes.has(x.p.src) }));
  return similarGroups(items, typeof a.min_similarity === "number" ? a.min_similarity : a.mode || "near");
}
const photoOut = (origin, x, heroes) => ({
  src: x.p.src, stop: x.stop, place: x.p.at || null, taken: x.p.taken || null, caption: x.p.caption || null, alt: x.p.alt || null,
  location: x.p.lat != null ? [x.p.lat, x.p.lng] : null, rotate: x.p.rotate || undefined, hidden: x.p.hidden === true || undefined,
  score: x.p.score ?? null, quality: x.p.quality || undefined, hero: heroes.has(x.p.src) || undefined, url: `${origin}/${x.p.src}`,
});

// Unpins every photo and line of a stop from a place or waypoint that is going away.
function unpinAll(t, s, id) {
  for (const x of allPhotos(t)) if (x.stop === s.id && x.p.at === id) delete x.p.at;
  const unpin = (list) => list.map((l) => (typeof l === "object" && l.at === id ? l.text : l));
  for (const k of ["stories", "memories"]) if (Array.isArray(s[k])) s[k] = unpin(s[k]);
  for (const [k, v] of Object.entries(s.sections || {})) if (Array.isArray(v)) s.sections[k] = unpin(v);
}

function checkList(items, stop) {
  if (!Array.isArray(items)) fail("A list section is an array of lines: \"text\" or { \"text\": \"...\", \"at\": \"<place id>\" }");
  return items.map((x) => {
    if (typeof x === "string") return x;
    if (!x || typeof x.text !== "string") fail("Each line is a string or { text, at }");
    placeOk(stop, x.at);
    return x.at ? { text: x.text, at: x.at } : x.text;
  });
}

const TRIP_ID = { trip_id: { type: "string", description: "The trip's id, from list_trips" } };
const VERSION = { version: { type: "string", description: "Optional: the version get_trip returned. If the trip has changed since, nothing is saved." } };
const POINT = { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2, description: "[lat, lng]" };
const ARRIVE = {
  type: "object",
  description: `How they got to this stop: { "by": one of ${BY.join(", ")}, "via": [[lat, lng], ...] }, or several legs: { "legs": [{ "by": "ferry", "via": [...], "to": [lat, lng] }, { "by": "campervan" }] } where each leg but the last says where it ends. Set where each leg starts and ends by hand, at the exact terminal, station or airport they used (ask the person if you don't know): a ferry or flight from a guessed point can be routed from the wrong dock or airport`,
};
const LINES = { type: "array", items: { anyOf: [{ type: "string" }, { type: "object", properties: { text: { type: "string" }, at: { type: "string" } }, required: ["text"] }] } };

const read = { readOnlyHint: true, openWorldHint: false };
const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const destructive = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };

export const TOOLS = [
  {
    name: "list_trips",
    title: "List trips",
    description: "The trips you can work on here (ones you own, or are a collaborator on; trips you are only a viewer of aren't shown), with how many stops and photos each has.",
    inputSchema: { type: "object", properties: {} },
    annotations: read,
    async run(c) {
      const r = await c.call("GET", "/api/trips");
      if (r.status !== 200) fail(r.error || "Couldn't read trips");
      const list = (r.list || []).filter((t) => mcpAccess(t.access));
      return {
        you: c.user.name, admin: !!c.user.admin,
        trips: list.map((t) => ({
          id: t.id, title: t.title, year: t.year ?? null, access: t.access, owner: t.owner === c.user.id ? "you" : t.owner,
          stops: (t.stops || []).length,
          photos: (t.photos || []).length + (t.stops || []).reduce((n, s) => n + (s.photos || []).length, 0),
        })),
      };
    },
  },
  {
    name: "get_trip",
    title: "Read a trip",
    description: "A whole trip: its stops in order, each with its days (from its date, or from its photos, running on to the day of the next stop, so a travel day belongs to both), each stop's places (points of interest), side trips, how they travelled there, and the writing in each section, with the number of photos per stop and per place. Returns a version to pass back when saving.",
    inputSchema: { type: "object", properties: { ...TRIP_ID }, required: ["trip_id"] },
    annotations: read,
    async run(c, a) {
      const t = await c.load(a.trip_id);
      const count = {};
      for (const x of allPhotos(t)) {
        const k = x.stop || "(no stop)";
        count[k] ||= { total: 0, places: {} };
        count[k].total++;
        if (x.p.at) count[k].places[x.p.at] = (count[k].places[x.p.at] || 0) + 1;
      }
      const { stops, topics, ...head } = t.trip;
      const days = daysOf(t);
      const overview = Array.isArray(t.trip.overview) ? t.trip.overview
        : topics?.length ? [{ id: "topics", title: "Ongoing topics of chat", kind: "list", items: topics.map((x) => (typeof x === "string" ? x : x.text)) }] : [];
      return {
        version: t.saved, access: t.access, ...head, overview, sections: sectionsOf(t.trip),
        stops: stops.map(({ photos, ...s }, i) => ({ ...s, days: daysText(days[i]), photo_count: count[s.id]?.total || 0, photos_by_place: count[s.id]?.places || {} })),
        unfiled_photos: count["(no stop)"]?.total || 0,
      };
    },
  },
  {
    name: "list_photos",
    title: "List photos",
    description: "A trip's photos with when they were taken, the stop and place each is pinned to, caption, and a quality score (higher is better, used to pick hero photos). Filter by stop, or ask for unfiled or hidden ones. Hidden photos (hidden: true) are seen only in the editor and here, never by viewers. Look at them with view_photos.",
    inputSchema: {
      type: "object",
      properties: {
        ...TRIP_ID,
        stop_id: { type: "string", description: "Only this stop's photos" },
        unfiled: { type: "boolean", description: "Only photos with no stop" },
        hidden: { type: "boolean", description: "true: only hidden photos; false: only shown ones" },
        offset: { type: "integer", minimum: 0, default: 0 },
        limit: { type: "integer", minimum: 1, maximum: 200, default: 50 },
      },
      required: ["trip_id"],
    },
    annotations: read,
    async run(c, a) {
      const t = await c.load(a.trip_id);
      const heroes = heroesOf(t.trip);
      let list = allPhotos(t);
      if (a.stop_id) list = list.filter((x) => x.stop === a.stop_id);
      if (a.unfiled) list = list.filter((x) => !x.stop);
      if (typeof a.hidden === "boolean") list = list.filter((x) => (x.p.hidden === true) === a.hidden);
      list.sort((x, y) => String(x.p.taken || "").localeCompare(String(y.p.taken || "")));
      const offset = a.offset || 0, limit = Math.min(a.limit || 50, 200);
      return { total: list.length, offset, photos: list.slice(offset, offset + limit).map((x) => photoOut(c.origin, x, heroes)) };
    },
  },
  {
    name: "view_photos",
    title: "Look at photos",
    description: "Shows up to 10 photos so you can see what is in them (to caption them, pin them to the right place, or pick a hero). Uses small thumbnails unless size is \"full\".",
    inputSchema: {
      type: "object",
      properties: { ...TRIP_ID, photos: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 10, description: "Photo srcs from list_photos" }, size: { type: "string", enum: ["thumb", "full"], default: "thumb" } },
      required: ["trip_id", "photos"],
    },
    annotations: read,
    async run(c, a) {
      const t = await c.load(a.trip_id);
      const content = [];
      let total = 0;
      for (const src of (a.photos || []).slice(0, 10)) {
        const x = findPhoto(t, src);
        const key = (a.size !== "full" && x.p.thumb) || x.p.src;
        if (!/^photos\/[\w./-]+$/.test(key) || key.includes("..")) fail(`Can't read "${src}"`);
        const bytes = await c.photoBytes(key);
        const label = `${src}${x.stop ? ` (stop ${x.stop}${x.p.at ? `, place ${x.p.at}` : ""})` : " (no stop)"}${x.p.caption ? `: ${x.p.caption}` : ""}`;
        if (!bytes) { content.push({ type: "text", text: `${label}: the file isn't uploaded yet` }); continue; }
        if (total + bytes.length > MAX_VIEW_BYTES) { content.push({ type: "text", text: `${label}: skipped, too much at once. Ask for fewer, or thumbnails.` }); continue; }
        total += bytes.length;
        content.push({ type: "text", text: label }, { type: "image", data: b64(bytes), mimeType: "image/jpeg" });
      }
      return { content };
    },
  },
  {
    name: "share_photos",
    title: "Share photos for a while",
    description: "Makes a temporary link to a page of photos that anyone with the link can open without a login code, until it expires (24 hours unless you say, at most 7 days). Choose photos by src, or all of a stop's. Up to 60. Hidden photos are never shared. Give the link to the person; don't post it anywhere public.",
    inputSchema: {
      type: "object",
      properties: {
        ...TRIP_ID,
        photos: { type: "array", items: { type: "string" }, maxItems: 60, description: "Photo srcs from list_photos" },
        stop_id: { type: "string", description: "Or every photo of this stop" },
        hours: { type: "integer", minimum: 1, maximum: 168, default: 24 },
        title: { type: "string", description: "A heading for the page" },
      },
      required: ["trip_id"],
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
    async run(c, a) {
      const t = await c.load(a.trip_id);
      let list;
      if (a.photos?.length) {
        list = a.photos.map((src) => findPhoto(t, src));
        const hid = list.filter((x) => x.p.hidden === true).map((x) => x.p.src);
        if (hid.length) fail(`Hidden photos can't be shared: ${hid.join(", ")}. Unhide them with tag_photos first if the person wants to.`);
      }
      else if (a.stop_id) { stopOf(t.trip, a.stop_id); list = allPhotos(t).filter((x) => x.stop === a.stop_id && x.p.hidden !== true); }
      else fail("Say which photos: photos (srcs) or stop_id");
      if (!list.length) fail("That stop has no photos");
      if (list.length > 60) fail(`That's ${list.length} photos; a link holds up to 60. Pick some, or share in parts.`);
      const stop = a.stop_id && stopOf(t.trip, a.stop_id);
      const title = a.title || (stop ? `${stop.name}, ${t.trip.title}` : t.trip.title);
      const out = await c.share({ title, photos: list.map((x) => ({ src: x.p.src, thumb: x.p.thumb, caption: x.p.caption })), hours: a.hours || 24 });
      return { link: out.link, expires: out.expires, photos: list.length };
    },
  },
  {
    name: "tag_photos",
    title: "Tag photos",
    description: "Files photos under a stop and pins them to one of its places (a point of interest, or the place a side trip goes to) or to a waypoint on the way there, sets captions and alt text, fixes where a photo was taken, turns sideways photos, and hides or unhides photos (hidden ones are kept, but only people who can edit the trip see them). Pass place_id null to unpin. Up to 200 changes at once.",
    inputSchema: {
      type: "object",
      properties: {
        ...TRIP_ID, ...VERSION,
        changes: {
          type: "array", minItems: 1, maxItems: 200,
          items: {
            type: "object",
            properties: {
              src: { type: "string" },
              stop_id: { type: "string", description: "Move it to this stop" },
              place_id: { type: ["string", "null"], description: "Pin it to this place or waypoint of the stop; null unpins" },
              caption: { type: "string" }, alt: { type: "string", description: "What the photo shows, for screen readers" },
              hidden: { type: "boolean", description: "true hides the photo from everyone outside the editor (viewers never get it); false shows it again" },
              rotate: { type: "integer", enum: [0, 90, 180, 270], description: "Turn a sideways photo clockwise; 0 undoes it" },
              location: { type: ["array", "null"], items: { type: "number" }, minItems: 2, maxItems: 2, description: "[lat, lng] where it was taken; null removes it. Kept exact; viewers see it only as precisely as the trip's photoLocation allows" },
            },
            required: ["src"],
          },
        },
      },
      required: ["trip_id", "changes"],
    },
    annotations: write,
    async run(c, a) {
      const t = await c.load(a.trip_id, "edit");
      for (const ch of a.changes || []) {
        const x = findPhoto(t, ch.src);
        const to = ch.stop_id ? stopOf(t.trip, ch.stop_id) : x.stop ? stopOf(t.trip, x.stop) : null;
        if ("place_id" in ch && ch.place_id && !to) fail(`Give ${ch.src} a stop_id before pinning it to a place`);
        if (ch.stop_id && x.stop !== ch.stop_id && !("place_id" in ch)) delete x.p.at; // a place belongs to its stop
        if ("place_id" in ch) { placeOk(to, ch.place_id); if (ch.place_id) x.p.at = ch.place_id; else delete x.p.at; }
        if (typeof ch.caption === "string") { if (ch.caption) x.p.caption = ch.caption; else delete x.p.caption; }
        if (typeof ch.alt === "string") { if (ch.alt) x.p.alt = ch.alt; else delete x.p.alt; }
        if (ch.location !== undefined) {
          if (ch.location === null) { delete x.p.lat; delete x.p.lng; }
          else {
            const [lat, lng] = ch.location;
            if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) fail("location is [lat, lng]");
            [x.p.lat, x.p.lng] = placed(lat, lng, "exact");
          }
        }
        if (ch.hidden !== undefined) { if (ch.hidden === true) x.p.hidden = true; else if (ch.hidden === false) delete x.p.hidden; else fail("hidden is true or false"); }
        if (ch.rotate !== undefined) { if ([90, 180, 270].includes(ch.rotate)) x.p.rotate = ch.rotate; else if (ch.rotate === 0) delete x.p.rotate; else fail("rotate is 0, 90, 180 or 270"); }
        if (ch.stop_id && x.own && x.own !== ch.stop_id) {
          const from = stopOf(t.trip, x.own);
          from.photos = from.photos.filter((p) => p !== x.p);
          if (!from.photos.length) delete from.photos;
          (to.photos ||= []).push(x.p);
        } else if (ch.stop_id && !x.own) { x.p.stop = ch.stop_id; x.p.manual = [...new Set([...(x.p.manual || []), "stop"])]; } // filed by hand: kept
      }
      const version = await c.save(t, a.version);
      return { ok: true, changed: (a.changes || []).length, version };
    },
  },
  {
    name: "score_photos",
    title: "Score photos",
    description: "Works out each photo's quality score (sharpness, exposure, contrast, colour; 0 to 100) and a similarity fingerprint, for photos that don't have them yet, and keeps them on the site. The same measurements every time, no AI. New photos usually have them already and the site fills in the rest every 5 minutes, so you rarely need this; similar_photos and keep_best call it themselves. Up to 300 photos a call: call again while left is more than 0.",
    inputSchema: { type: "object", properties: { ...TRIP_ID }, required: ["trip_id"] },
    annotations: write,
    async run(c, a) {
      const t = await c.load(a.trip_id, "edit");
      const out = await fingerprints(c, t);
      const all = allPhotos(t);
      return { ...out, scored: all.filter((x) => hasFingerprint(x.p)).length, photos: all.length, kept: t.stored };
    },
  },
  {
    name: "similar_photos",
    title: "Find similar photos",
    description: "Groups a trip's near-duplicate photos (bursts, the same shot twice, or with mode scene the same scene from another angle), stop by stop, using each photo's similarity fingerprint and quality score, so picks are repeatable. Each group lists its photos best first (a hero always first, then by score, then sharpness) with keep and hide: the best `keep` (default 1) and the rest. Look at a group with view_photos if the pick matters, then hide with keep_best (all groups, or some) or tag_photos. Hidden photos are left out unless hidden is true. Nothing is deleted.",
    inputSchema: {
      type: "object",
      properties: {
        ...TRIP_ID, ...MODE,
        stop_id: { type: "string", description: "Only this stop" },
        keep: { type: "integer", minimum: 1, maximum: 10, default: 1, description: "How many of each group to suggest keeping" },
        hidden: { type: "boolean", description: "Include hidden photos too" },
        offset: { type: "integer", minimum: 0, default: 0 },
        limit: { type: "integer", minimum: 1, maximum: 100, default: 30, description: "Groups to return" },
      },
      required: ["trip_id"],
    },
    annotations: write, // it keeps the scores it works out
    async run(c, a) {
      const t = await c.load(a.trip_id);
      const filled = await fingerprints(c, t);
      const gs = similarOf(t, a);
      const offset = a.offset || 0, limit = Math.min(a.limit || 30, 100), keep = a.keep || 1;
      const out = gs.slice(offset, offset + limit).map((g, i) => {
        const pick = keepBest(g, keep), best = g[0];
        return {
          group: offset + i + 1, stop: g[0].stop,
          keep: pick.keep.map((x) => x.p.src), hide: pick.hide.map((x) => x.p.src),
          photos: g.map((x) => ({ src: x.p.src, taken: x.p.taken || null, score: x.p.score ?? null, quality: x.p.quality || null, hero: x.hero || undefined, hidden: x.p.hidden === true || undefined, caption: x.p.caption || undefined, similarity: x === best ? 1 : similarity(x.p, best.p) })),
        };
      });
      return {
        mode: typeof a.min_similarity === "number" ? `min_similarity ${a.min_similarity}` : a.mode || "near", total_groups: gs.length, offset, photos_in_groups: gs.reduce((n, g) => n + g.length, 0),
        would_hide: gs.reduce((n, g) => n + keepBest(g, keep).hide.length, 0), groups: out,
        ...(filled.left || filled.failed ? { not_scored_yet: filled.left + filled.failed, note: filled.left ? "Some photos aren't scored yet, so they aren't grouped. Call again to score more." : "Some photos couldn't be read, so they aren't grouped." } : {}),
      };
    },
  },
  {
    name: "keep_best",
    title: "Keep the best of similar photos",
    description: "Hides all but the best photos of each group of similar photos (from similar_photos with the same mode or min_similarity, and stop), so viewers see the best one or two of each burst. Heroes are always kept. Hidden photos stay in the trip and can be shown again with tag_photos; nothing is deleted. Choose groups by number to do only some, list srcs in keep to save photos you prefer from being hidden, and use dry_run to see what would change first. Tell the person how many were hidden.",
    inputSchema: {
      type: "object",
      properties: {
        ...TRIP_ID, ...VERSION, ...MODE,
        stop_id: { type: "string", description: "Only this stop's groups" },
        keep: { type: "integer", minimum: 1, maximum: 10, default: 1, description: "How many of each group to keep" },
        groups: { type: "array", items: { type: "integer", minimum: 1 }, description: "Only these groups (numbers from similar_photos with the same mode or min_similarity, and stop_id)" },
        also_keep: { type: "array", items: { type: "string" }, description: "Photo srcs never to hide, on top of the best ones" },
        dry_run: { type: "boolean", description: "Only say what would be hidden" },
      },
      required: ["trip_id"],
    },
    annotations: write,
    async run(c, a) {
      const t = await c.load(a.trip_id, "edit");
      await fingerprints(c, t);
      const gs = similarOf(t, { ...a, hidden: false });
      const only = a.groups?.length ? new Set(a.groups) : null;
      if (only) for (const n of only) if (n > gs.length) fail(`There are only ${gs.length} groups. Run similar_photos again: the groups change when photos are hidden.`);
      const spare = new Set(a.also_keep || []);
      for (const src of spare) findPhoto(t, src);
      const hide = [], kept = [];
      gs.forEach((g, i) => {
        if (only && !only.has(i + 1)) return;
        const pick = keepBest(g, a.keep || 1);
        kept.push(...pick.keep.map((x) => x.p.src));
        for (const x of pick.hide) if (spare.has(x.p.src)) kept.push(x.p.src); else hide.push(x);
      });
      if (a.dry_run || !hide.length) return { ok: true, dry_run: !!a.dry_run, groups: only ? only.size : gs.length, would_hide: hide.map((x) => x.p.src), keeping: kept };
      for (const x of hide) x.p.hidden = true;
      const version = await c.save(t, a.version);
      return { ok: true, hidden: hide.map((x) => x.p.src), keeping: kept, groups: only ? only.size : gs.length, version, undo: "tag_photos with hidden false shows any of them again" };
    },
  },
  {
    name: "update_stop",
    title: "Write up a stop",
    description: "Changes one stop: its name, where it is, its dates, how they got there, its hero photo, and the writing in its sections. sections maps a section id (see get_trip's sections) to prose text for a prose section, or to an array of lines for a list section; a section you leave out is kept, and null clears one. Lines can be pinned to a place with { text, at }.",
    inputSchema: {
      type: "object",
      properties: {
        ...TRIP_ID, ...VERSION,
        stop_id: { type: "string" },
        name: { type: "string" }, short: { type: "string", description: "A short name for the timeline" },
        lat: { type: "number" }, lng: { type: "number" },
        date: { type: ["string", "null"], description: "\"2019-04-02\" or \"2019-04-02/2019-04-05\"; null to take dates from the photos. A travel day belongs to both stops: the day they left is the last day of this stop and the first of the next" },
        arrive: ARRIVE,
        hero: { type: ["string", "null"], description: "A photo src to lead the stop; null to let the best photo lead" },
        pending: { type: ["string", "null"], description: "A note that the stop is still to be written up; null removes it" },
        layover: { type: "boolean", description: "true for an airport layover where they never left the airport: its country isn't counted as visited unless another stop of the trip is in it. false clears it" },
        sections: { type: "object", additionalProperties: { anyOf: [{ type: "string" }, LINES, { type: "null" }] } },
      },
      required: ["trip_id", "stop_id"],
    },
    annotations: write,
    async run(c, a) {
      const t = await c.load(a.trip_id, "edit");
      const s = stopOf(t.trip, a.stop_id);
      for (const k of ["name", "short", "lat", "lng"]) if (a[k] !== undefined) s[k] = a[k];
      for (const k of ["date", "pending", "hero"]) if (a[k] !== undefined) { if (a[k] === null || a[k] === "") delete s[k]; else s[k] = a[k]; }
      if (a.hero) findPhoto(t, a.hero);
      if (a.layover !== undefined) { if (a.layover) s.layover = true; else delete s.layover; }
      if (a.arrive !== undefined) s.arrive = a.arrive;
      const defs = sectionsOf(t.trip);
      // As src/sections.js reads them: a stop with a sections object is read from it; otherwise an older trip's
      // stories and memories live on the stop itself.
      const legacy = !Array.isArray(t.trip.sections) && !(s.sections && typeof s.sections === "object");
      for (const [id, value] of Object.entries(a.sections || {})) {
        const def = defs.find((d) => d.id === id) || fail(`No section "${id}". This trip's sections: ${defs.map((d) => d.id).join(", ")}. Add one with update_trip.`);
        if (legacy) { // stories and memories live on the stop itself
          if (value === null) delete s[id]; else s[id] = checkList(typeof value === "string" ? [value] : value, s);
          continue;
        }
        s.sections ||= {};
        if (value === null) delete s.sections[id];
        else if (def.kind === "prose") s.sections[id] = typeof value === "string" ? value : fail(`"${id}" is a prose section: send text`);
        else s.sections[id] = checkList(typeof value === "string" ? [value] : value, s);
      }
      const version = await c.save(t, a.version);
      return { ok: true, version };
    },
  },
  {
    name: "save_place",
    title: "Add or change a place",
    description: "Adds a place (a point of interest) to a stop, or changes one: it is pinned on the map when the stop is open, and photos and lines of writing can be pinned to it. Give place.id to change an existing place.",
    inputSchema: {
      type: "object",
      properties: {
        ...TRIP_ID, ...VERSION, stop_id: { type: "string" },
        place: { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, lat: { type: "number" }, lng: { type: "number" }, guess: { type: "boolean", description: "True if you think they went but nobody wrote it down" }, hero: { type: ["string", "null"], description: "A photo src to lead this place (and its side trip); null to let the best photo lead" } }, required: ["name", "lat", "lng"] },
      },
      required: ["trip_id", "stop_id", "place"],
    },
    annotations: write,
    async run(c, a) {
      const t = await c.load(a.trip_id, "edit");
      const s = stopOf(t.trip, a.stop_id);
      const p = a.place || {};
      s.places ||= [];
      let place = p.id && s.places.find((x) => x.id === p.id);
      if (!place) {
        if (p.id && !/^[a-z0-9-]+$/.test(p.id)) fail("A place id is lower-case letters, digits and hyphens");
        if (p.id && spotsOf(s).some((x) => x.id === p.id)) fail(`"${p.id}" is already a waypoint of this stop`);
        place = { id: p.id || freeId(p.name, new Set(spotsOf(s).map((x) => x.id))) };
        s.places.push(place);
      }
      Object.assign(place, { name: p.name, lat: p.lat, lng: p.lng });
      if (p.guess) place.guess = true; else delete place.guess;
      if (p.hero !== undefined) { heroOk(t, p.hero); if (p.hero) place.hero = p.hero; else delete place.hero; }
      const version = await c.save(t, a.version);
      return { ok: true, place_id: place.id, version };
    },
  },
  {
    name: "remove_place",
    title: "Remove a place",
    description: "Removes a place from a stop. Its side trip goes too, and photos and lines pinned to it stay with the stop but are unpinned.",
    inputSchema: { type: "object", properties: { ...TRIP_ID, ...VERSION, stop_id: { type: "string" }, place_id: { type: "string" } }, required: ["trip_id", "stop_id", "place_id"] },
    annotations: destructive,
    async run(c, a) {
      const t = await c.load(a.trip_id, "edit");
      const s = stopOf(t.trip, a.stop_id);
      placeOk(s, a.place_id);
      s.places = s.places.filter((p) => p.id !== a.place_id);
      if (s.sideTrips) s.sideTrips = s.sideTrips.filter((x) => x.to !== a.place_id);
      if (s.sideTrips && !s.sideTrips.length) delete s.sideTrips;
      if (!s.places.length) delete s.places;
      unpinAll(t, s, a.place_id);
      const version = await c.save(t, a.version);
      return { ok: true, version };
    },
  },
  {
    name: "save_side_trip",
    title: "Add or change a side trip",
    description: "A trip out from a stop to one of its places and back, drawn when the stop is open. Adds one, or changes the one to that place.",
    inputSchema: {
      type: "object",
      properties: {
        ...TRIP_ID, ...VERSION, stop_id: { type: "string" }, place_id: { type: "string", description: "Where the side trip goes: one of the stop's places" },
        by: { type: "string", enum: BY.filter((b) => b !== "flight"), default: "campervan" },
        via: { type: "array", items: POINT, description: "Points to go through" },
        guess: { type: "boolean", description: "True if it probably happened but nobody wrote it down" },
        hidden: { type: "boolean", description: "True to keep it off the map" },
      },
      required: ["trip_id", "stop_id", "place_id"],
    },
    annotations: write,
    async run(c, a) {
      const t = await c.load(a.trip_id, "edit");
      const s = stopOf(t.trip, a.stop_id);
      placeOk(s, a.place_id);
      s.sideTrips ||= [];
      let x = s.sideTrips.find((y) => y.to === a.place_id);
      if (!x) { x = { to: a.place_id }; s.sideTrips.push(x); }
      if (a.by) x.by = a.by;
      if (a.via) x.via = a.via;
      for (const k of ["guess", "hidden"]) if (a[k] !== undefined) { if (a[k]) x[k] = true; else delete x[k]; }
      const version = await c.save(t, a.version);
      return { ok: true, version };
    },
  },
  {
    name: "remove_side_trip",
    title: "Remove a side trip",
    description: "Removes the side trip to a place. The place itself stays.",
    inputSchema: { type: "object", properties: { ...TRIP_ID, ...VERSION, stop_id: { type: "string" }, place_id: { type: "string" } }, required: ["trip_id", "stop_id", "place_id"] },
    annotations: destructive,
    async run(c, a) {
      const t = await c.load(a.trip_id, "edit");
      const s = stopOf(t.trip, a.stop_id);
      const before = (s.sideTrips || []).length;
      s.sideTrips = (s.sideTrips || []).filter((x) => x.to !== a.place_id);
      if (s.sideTrips.length === before) fail(`${s.name} has no side trip to "${a.place_id}"`);
      if (!s.sideTrips.length) delete s.sideTrips;
      const version = await c.save(t, a.version);
      return { ok: true, version };
    },
  },
  {
    name: "save_waypoint",
    title: "Add or change a waypoint",
    description: "A stop on the way between two stops that isn't a stop itself, such as lunch by a river: up to two on the journey into a stop. The route passes through it, or with side: true it is a short detour out and back. Photos and lines of writing can be pinned to it like a place. Give waypoint.id to change one.",
    inputSchema: {
      type: "object",
      properties: {
        ...TRIP_ID, ...VERSION, stop_id: { type: "string", description: "The stop the journey goes to" },
        waypoint: { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, lat: { type: "number" }, lng: { type: "number" }, side: { type: "boolean", description: "A detour off the route, out and back" }, hero: { type: ["string", "null"] } }, required: ["name", "lat", "lng"] },
        before_waypoint_id: { type: "string", description: "Optional: put it before this one (the order along the way)" },
      },
      required: ["trip_id", "stop_id", "waypoint"],
    },
    annotations: write,
    async run(c, a) {
      const t = await c.load(a.trip_id, "edit");
      const s = stopOf(t.trip, a.stop_id);
      if (s === t.trip.stops[0] && !t.trip.start) fail("The first stop has no journey into it. Set the trip's start with update_trip first.");
      const w = a.waypoint || {};
      s.arrive ||= { by: "campervan" };
      const list = (s.arrive.waypoints ||= []);
      let x = w.id && list.find((y) => y.id === w.id);
      if (!x) {
        if (list.length >= 2) fail("A journey has at most two waypoints. Change or remove one first.");
        if (w.id && (!/^[a-z0-9-]+$/.test(w.id) || spotsOf(s).some((y) => y.id === w.id))) fail(`Waypoint id "${w.id}" must be new, lower-case letters, digits and hyphens`);
        x = { id: w.id || freeId(w.name, new Set(spotsOf(s).map((y) => y.id))) };
        const at = a.before_waypoint_id ? list.findIndex((y) => y.id === a.before_waypoint_id) : -1;
        list.splice(at < 0 ? list.length : at, 0, x);
      }
      Object.assign(x, { name: w.name, lat: w.lat, lng: w.lng });
      if (w.side) x.side = true; else delete x.side;
      if (w.hero !== undefined) { heroOk(t, w.hero); if (w.hero) x.hero = w.hero; else delete x.hero; }
      const version = await c.save(t, a.version);
      return { ok: true, waypoint_id: x.id, version };
    },
  },
  {
    name: "remove_waypoint",
    title: "Remove a waypoint",
    description: "Removes a waypoint from the journey into a stop. Photos and lines pinned to it stay with the stop but are unpinned.",
    inputSchema: { type: "object", properties: { ...TRIP_ID, ...VERSION, stop_id: { type: "string" }, waypoint_id: { type: "string" } }, required: ["trip_id", "stop_id", "waypoint_id"] },
    annotations: destructive,
    async run(c, a) {
      const t = await c.load(a.trip_id, "edit");
      const s = stopOf(t.trip, a.stop_id);
      const list = s.arrive?.waypoints || [];
      if (!list.some((x) => x.id === a.waypoint_id)) fail(`No waypoint "${a.waypoint_id}" on the way to ${s.name}`);
      s.arrive.waypoints = list.filter((x) => x.id !== a.waypoint_id);
      if (!s.arrive.waypoints.length) delete s.arrive.waypoints;
      unpinAll(t, s, a.waypoint_id);
      const version = await c.save(t, a.version);
      return { ok: true, version };
    },
  },
  {
    name: "order_photos",
    title: "Order a stop's photos",
    description: "Sets the order a stop's photos are shown in. List the photo srcs in order; any you leave out follow in their usual order (by place, then date). Pass order: null to go back to the usual order.",
    inputSchema: { type: "object", properties: { ...TRIP_ID, ...VERSION, stop_id: { type: "string" }, order: { type: ["array", "null"], items: { type: "string" } } }, required: ["trip_id", "stop_id", "order"] },
    annotations: write,
    async run(c, a) {
      const t = await c.load(a.trip_id, "edit");
      const s = stopOf(t.trip, a.stop_id);
      if (a.order === null) delete s.photoOrder;
      else {
        const mine = new Set(allPhotos(t).filter((x) => x.stop === s.id).map((x) => x.p.src));
        const bad = (a.order || []).filter((src) => !mine.has(src));
        if (bad.length) fail(`Not ${s.name}'s photos: ${bad.join(", ")}. Move them with tag_photos first.`);
        s.photoOrder = [...new Set(a.order)];
      }
      const version = await c.save(t, a.version);
      return { ok: true, version };
    },
  },
  {
    name: "add_stop",
    title: "Add a stop",
    description: "Adds a stop to a trip. Stops are in the order they happened: give after_stop_id (or null for the first stop). Before you call it, ask the person how they got there and where each leg started and ended (the exact ferry terminal, station or airport), and set those in arrive." + CHECK,
    inputSchema: {
      type: "object",
      properties: {
        ...TRIP_ID, ...VERSION,
        after_stop_id: { type: ["string", "null"], description: "The stop it comes after; null makes it the first. Leave out to add it at the end." },
        stop: { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, short: { type: "string" }, lat: { type: "number" }, lng: { type: "number" }, date: { type: "string" }, layover: { type: "boolean", description: "true for an airport layover where they never left the airport (its country isn't counted as visited)" }, arrive: ARRIVE }, required: ["name", "lat", "lng"] },
      },
      required: ["trip_id", "stop"],
    },
    annotations: write,
    async run(c, a) {
      const t = await c.load(a.trip_id, "edit");
      const st = a.stop || {};
      const ids = new Set(t.trip.stops.map((s) => s.id));
      if (st.id && ids.has(st.id)) fail(`There's already a stop "${st.id}"`);
      const stop = { id: st.id || freeId(st.name, ids), name: st.name, ...(st.short ? { short: st.short } : {}), lat: st.lat, lng: st.lng, ...(st.date ? { date: st.date } : {}), ...(st.layover ? { layover: true } : {}), ...(st.arrive ? { arrive: st.arrive } : {}) };
      const at = a.after_stop_id === undefined ? t.trip.stops.length : a.after_stop_id === null ? 0 : t.trip.stops.indexOf(stopOf(t.trip, a.after_stop_id)) + 1;
      t.trip.stops.splice(at, 0, stop);
      const version = await c.save(t, a.version);
      const check = routeChecks(t.trip, stop.id);
      return { ok: true, stop_id: stop.id, position: at + 1, version, ...(check.length ? { check } : {}) };
    },
  },
  {
    name: "move_stop",
    title: "Move a stop",
    description: "Moves a stop to another point in the trip's order.",
    inputSchema: { type: "object", properties: { ...TRIP_ID, ...VERSION, stop_id: { type: "string" }, after_stop_id: { type: ["string", "null"], description: "The stop it should come after; null makes it the first" } }, required: ["trip_id", "stop_id", "after_stop_id"] },
    annotations: write,
    async run(c, a) {
      const t = await c.load(a.trip_id, "edit");
      const s = stopOf(t.trip, a.stop_id);
      if (a.after_stop_id === a.stop_id) fail("A stop can't come after itself");
      t.trip.stops = t.trip.stops.filter((x) => x !== s);
      const at = a.after_stop_id === null ? 0 : t.trip.stops.indexOf(stopOf(t.trip, a.after_stop_id)) + 1;
      t.trip.stops.splice(at, 0, s);
      const version = await c.save(t, a.version);
      return { ok: true, order: t.trip.stops.map((x) => x.id), version };
    },
  },
  {
    name: "remove_stop",
    title: "Remove a stop",
    description: "Removes a stop and its writing, places and side trips. Its photos move to move_photos_to (another stop), or become unfiled. The photo files are kept.",
    inputSchema: { type: "object", properties: { ...TRIP_ID, ...VERSION, stop_id: { type: "string" }, move_photos_to: { type: "string" } }, required: ["trip_id", "stop_id"] },
    annotations: destructive,
    async run(c, a) {
      const t = await c.load(a.trip_id, "edit");
      const s = stopOf(t.trip, a.stop_id);
      if (t.trip.stops.length === 1) fail("A trip needs at least one stop");
      const to = a.move_photos_to ? stopOf(t.trip, a.move_photos_to) : null;
      if (to === s) fail("Move the photos to a different stop");
      for (const p of t.photos) if (p.stop === s.id) { delete p.at; if (to) p.stop = to.id; else delete p.stop; }
      for (const p of s.photos || []) { delete p.at; if (to) (to.photos ||= []).push(p); else t.photos.push(p); }
      t.trip.stops = t.trip.stops.filter((x) => x !== s);
      const version = await c.save(t, a.version);
      return { ok: true, version };
    },
  },
  {
    name: "update_trip",
    title: "Change a trip's details",
    description: "Changes the trip's title, short name, subtitle, year, intro, overview sections, start and end points, hero photo, route line colours and style or its sections (the headings each stop's writing goes under, in order: { id, title, kind: \"prose\" | \"list\" }). Fields you leave out are kept.",
    inputSchema: {
      type: "object",
      properties: {
        ...TRIP_ID, ...VERSION,
        title: { type: "string" }, short: { type: "string" }, subtitle: { type: "string" }, year: { type: "integer" }, intro: { type: "string" },
        overview: { type: "array", description: "The trip's own overview sections under the intro, in order (replaces the whole list): { id?, title, kind: \"prose\", text } or { id?, title, kind: \"list\", items: [text] }", items: { type: "object", properties: { id: { type: "string" }, title: { type: "string" }, kind: { type: "string", enum: ["prose", "list"] }, text: { type: "string" }, items: { type: "array", items: { type: "string" } } }, required: ["title", "kind"] } },
        start: { type: ["object", "null"], description: "Where the trip began, e.g. London Heathrow; the first stop's arrive travels from here", properties: { name: { type: "string" }, lat: { type: "number" }, lng: { type: "number" } } },
        end: { type: ["object", "null"], description: "Where the trip ended, e.g. back home. arrive is how they got there from the last stop (a flight if left out)", properties: { name: { type: "string" }, lat: { type: "number" }, lng: { type: "number" }, arrive: ARRIVE } },
        hero: { type: ["string", "null"] },
        photoLocation: { type: "string", enum: ["exact", "50m", "none"], description: "How precisely the trip's viewers see where photos were taken (exact, about 50 m, or not at all). Locations themselves stay exact. Only the trip's admins (owner, trip admins, site admins) can change it" },
        lines: { type: ["object", "null"], description: "How the route line is drawn", properties: { travelled: { type: "string", description: "#rrggbb for the part already travelled" }, ahead: { type: "string", description: "#rrggbb for the part still to come" }, style: { type: "string", enum: ["solid", "dashed", "dotted"] } } },
        sections: { type: "array", items: { type: "object", properties: { id: { type: "string" }, title: { type: "string" }, kind: { type: "string", enum: ["prose", "list"] } }, required: ["title", "kind"] } },
      },
      required: ["trip_id"],
    },
    annotations: write,
    async run(c, a) {
      const t = await c.load(a.trip_id, "edit");
      for (const k of ["title", "short", "subtitle", "year", "intro"]) if (a[k] !== undefined) t.trip[k] = a[k];
      if (a.overview) { // as the editor does: overview replaces an older trip's topics list
        const ids = new Set();
        t.trip.overview = a.overview.map((x) => {
          const id = x.id || freeId(x.title, ids);
          if (!/^[a-z0-9-]{1,60}$/.test(id) || ids.has(id)) fail(`Overview id "${id}" must be unique lower-case letters, digits and hyphens`);
          ids.add(id);
          if (x.kind === "list") return { id, title: x.title, kind: "list", items: Array.isArray(x.items) ? x.items.map(String) : fail(`"${x.title}" is a list: send items`) };
          return { id, title: x.title, kind: "prose", text: String(x.text ?? "") };
        });
        delete t.trip.topics;
      }
      if (a.photoLocation !== undefined && a.photoLocation !== t.trip.photoLocation) {
        if (!LOCATIONS.includes(a.photoLocation)) fail("photoLocation is exact, 50m or none");
        await adminOf(c, t, "change how precisely viewers see photo locations");
        t.trip.photoLocation = a.photoLocation;
      }
      for (const k of ["start", "end", "hero", "lines"]) if (a[k] !== undefined) { if (a[k] === null) delete t.trip[k]; else t.trip[k] = a[k]; }
      if (a.hero) findPhoto(t, a.hero);
      if (a.sections) {
        const ids = new Set();
        t.trip.sections = a.sections.map((x) => {
          const id = x.id || freeId(x.title, ids);
          if (!/^[a-z0-9-]+$/.test(id) || ids.has(id)) fail(`Section id "${id}" must be unique lower-case letters, digits and hyphens`);
          ids.add(id);
          return { id, title: x.title, kind: x.kind };
        });
      }
      const version = await c.save(t, a.version);
      return { ok: true, version };
    },
  },
  {
    name: "create_trip",
    title: "Start a trip",
    description: "Starts a new trip of your own with at least one stop. Add photos with add_photo, and more stops with add_stop. Before you call it, ask the person where the trip began and ended (the journey home too, such as the drive to the airport and the flight), and for each journey between stops where each leg started and ended: the exact ferry terminals, stations and airports, and any stops on the way. Routes follow those points, so a guessed one can send a route the wrong way round." + CHECK,
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Optional: lower-case letters, digits and hyphens, e.g. japan-2019" },
        title: { type: "string" }, subtitle: { type: "string" }, year: { type: "integer" }, intro: { type: "string" },
        start: { type: "object", description: "Where the trip began, e.g. London Heathrow; the first stop's arrive travels from here", properties: { name: { type: "string" }, lat: { type: "number" }, lng: { type: "number" } }, required: ["name", "lat", "lng"] },
        end: { type: "object", description: "Where the trip ended, e.g. back home. arrive is how they got there from the last stop (a flight if left out); give it legs for a journey home in parts", properties: { name: { type: "string" }, lat: { type: "number" }, lng: { type: "number" }, arrive: ARRIVE }, required: ["name", "lat", "lng"] },
        stops: { type: "array", minItems: 1, items: { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, lat: { type: "number" }, lng: { type: "number" }, date: { type: "string" }, arrive: ARRIVE }, required: ["name", "lat", "lng"] } },
      },
      required: ["title", "stops"],
    },
    annotations: write,
    async run(c, a) {
      const id = a.id || slug(`${a.title} ${a.year || ""}`);
      if (!ID.test(id)) fail("The trip id must be lower-case letters, digits and hyphens");
      const built = await c.load(id).then(() => true, () => false);
      if (built || (await c.call("GET", "/api/trips")).list?.some((x) => x.id === id)) fail(`There's already a trip "${id}": pick another id`);
      const ids = new Set();
      const stops = a.stops.map((s) => { const sid = s.id || freeId(s.name, ids); ids.add(sid); return { id: sid, name: s.name, lat: s.lat, lng: s.lng, ...(s.date ? { date: s.date } : {}), ...(s.arrive ? { arrive: s.arrive } : {}) }; });
      const point = (p) => ({ name: p.name, lat: p.lat, lng: p.lng, ...(p.arrive ? { arrive: p.arrive } : {}) });
      const trip = { id, title: a.title, ...(a.subtitle ? { subtitle: a.subtitle } : {}), ...(a.year ? { year: a.year } : {}), ...(a.intro ? { intro: a.intro } : {}), ...(a.start ? { start: { name: a.start.name, lat: a.start.lat, lng: a.start.lng } } : {}), ...(a.end ? { end: point(a.end) } : {}), stops };
      const r = await c.call("PUT", `/api/trips/${id}`, JSON.stringify({ trip, photos: [] }), { "content-type": "application/json" });
      if (r.status !== 200) fail([r.error || `Saving failed (${r.status})`, ...(r.problems || [])].join("\n"));
      const check = routeChecks(trip);
      return { ok: true, trip_id: id, stops: stops.map((s) => s.id), ...(check.length ? { check } : {}) };
    },
  },
  {
    name: "add_photo",
    title: "Add a photo",
    description: "Adds one JPEG photo to a trip, from base64 data or an https link to the image. Best for a few photos; for a whole album use the New trip guide on the site. Where it was taken is read from the photo and kept exact, in the trip and in the stored file; the trip's viewers see it only as precisely as the trip allows (exact, about 50 m, or not at all). Without stop_id it goes to the nearest stop as the crow flies among the stops whose days include the day it was taken (so a travel day splits by where each photo was), else the nearest within 60 km; a photo with no location goes to the stop whose days match, on a shared day the one with photos closest in time. If the trip hasn't chosen yet and the person is one of its admins, ask them how precisely viewers should see photo locations, and pass it as location.",
    inputSchema: {
      type: "object",
      properties: {
        ...TRIP_ID,
        data: { type: "string", description: "The JPEG, base64" },
        url: { type: "string", description: "Or an https link to the JPEG" },
        filename: { type: "string" },
        stop_id: { type: "string" }, place_id: { type: "string" },
        caption: { type: "string" }, alt: { type: "string" },
        taken: { type: "string", description: "When it was taken, e.g. 2019-04-02T14:30, if the photo doesn't say" },
        location: { type: "string", enum: LOCATIONS, description: "How precisely the trip's viewers see where photos were taken: exact, 50m (about 50 m) or none. Needed the first time from a trip admin; ask the person, don't choose for them. It is remembered for the trip, and only its admins can change it." },
      },
      required: ["trip_id"],
    },
    annotations: { ...write, openWorldHint: true },
    async run(c, a) {
      let t = await c.load(a.trip_id, "edit");
      if (a.location && !LOCATIONS.includes(a.location)) fail(`location must be one of ${LOCATIONS.join(", ")}`);
      const admin = (await roleOf(c, t)) === "admin";
      if (a.location && a.location !== t.trip.photoLocation) await adminOf(c, t, "choose how precisely viewers see photo locations");
      if (admin && !a.location && !LOCATIONS.includes(t.trip.photoLocation)) fail("Before adding photos to this trip, ask the person how precisely its viewers should see where each photo was taken: exact, to about 50 m, or not at all (none). Then call add_photo again with location set to exact, 50m or none. Their answer is remembered for this trip. You, they and the trip's collaborators always see exact locations.");
      const mode = a.location || photoLocationOf(t.trip);
      let raw;
      if (a.data) {
        try { raw = unb64(a.data); } catch { fail("data must be base64"); }
      } else if (a.url) {
        let u;
        try { u = new URL(a.url); } catch { fail("url must be an https link"); }
        if (u.protocol !== "https:") fail("url must be an https link");
        // On a plain server SAFE_FETCH only reaches the public internet (server/safe-fetch.mjs); a Worker can't reach private networks anyway.
        const res = await (c.env.SAFE_FETCH || fetch)(u.href, { redirect: "follow", headers: { accept: "image/jpeg,image/*" } }).catch(() => null);
        if (!res?.ok) fail(`Couldn't download the photo (${res ? res.status : "no answer"})`);
        if (+res.headers.get("content-length") > MAX_PHOTO) fail("The photo is over 8 MB");
        // A sender needn't say how much it is sending, so stop reading once it passes the limit.
        const chunks = [];
        let size = 0;
        for await (const chunk of res.body || []) {
          size += chunk.byteLength;
          if (size > MAX_PHOTO) fail("The photo is over 8 MB"); // leaving the loop stops the download
          chunks.push(chunk);
        }
        raw = new Uint8Array(size);
        let at = 0;
        for (const chunk of chunks) { raw.set(chunk, at); at += chunk.byteLength; }
      } else fail("Send the photo as data (base64) or url");
      if (raw.length > MAX_PHOTO) fail("The photo is over 8 MB. Send a smaller copy (about 1600 px across is plenty).");
      const img = prepare(raw);
      if (!img) fail("Only JPEG photos for now. Convert HEIC or PNG to JPEG first.");
      // Nearest stop as the crow flies among those covering the day it was taken; with no location, by time.
      const taken = a.taken || img.taken;
      const days = daysOf(t);
      let stop = a.stop_id ? stopOf(t.trip, a.stop_id) : null;
      if (!stop && img.lat != null) stop = nearestStop(t.trip.stops, days, [img.lat, img.lng], (taken || "").slice(0, 10), NEAR_KM)?.stop || null;
      if (!stop && taken) stop = stopByTime(t.trip.stops, days, taken, photosAt(t));
      if (!stop) fail(`Couldn't tell which stop this photo belongs to${img.lat != null ? " (it was taken more than 60 km from every stop, on a day no stop covers)" : ""}. Say which with stop_id.`);
      placeOk(stop, a.place_id);
      if (a.location) t.trip.photoLocation = a.location;
      if (!t.stored) { await c.save(t); t = await c.load(a.trip_id, "edit"); } // photos need the trip saved on the site first
      const where = placed(img.lat, img.lng, "exact");
      const base = slug((a.filename || "photo").replace(/\.[a-z0-9]+$/i, "")).slice(0, 40) || "photo";
      const rand = crypto.getRandomValues(new Uint8Array(4)).reduce((s, n) => s + n.toString(16).padStart(2, "0"), "");
      const file = `${base}-${rand}.jpg`;
      // The file keeps its GPS: the site gives viewers a copy rounded to the trip's setting.
      const up = await c.call("PUT", `/api/photos/${t.trip.id}/${file}`, raw, { "content-type": "image/jpeg", "content-length": String(raw.length) });
      if (up.status !== 200) fail(up.error || `Upload failed (${up.status})`);
      const entry = { file: a.filename || file, src: `photos/${t.trip.id}/${file}`, ...(taken ? { taken } : {}), ...(where ? { lat: where[0], lng: where[1] } : {}), stop: stop.id, ...(a.place_id ? { at: a.place_id } : {}), ...(a.caption ? { caption: a.caption } : {}), ...(a.alt ? { alt: a.alt } : {}) };
      t.photos.push(entry);
      const version = await c.save(t);
      return { ok: true, src: entry.src, stop: stop.id, taken: taken || null, location: where, viewers_see: mode, version };
    },
  },
];
