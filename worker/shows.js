// Music, slideshows and the Shows shelf. In R2 (MEDIA):
//   music/<owner>/<track>.m4a | .mp3     a track someone uploaded, as uploaded (private to them)
//   music/<owner>/<track>.json           { format: "hawalius-track", id, title, artist, duration, mime, bytes, added, source, private, moods?, beats? }
//   music/<owner>/<track>.beats.json     its music map (scripts/beats.mjs), worked out in the browser on first use
//   shows/<show id>.json                 a slideshow or a saved link (scripts/shows.mjs checkShow), and who made it
// The built-in library ships with the site as files (public/music/library/, made by scripts/compose-music.mjs) under
// the owner "library": anyone signed in can pick and play it, and its music maps are exact, so never worked out.
// <owner> is the person's id; site admins also have the site's own music under "admin", as they have its own trips.
// A track is only ever played to its owner, or to someone watching a show or a trip walkthrough that uses it (the
// owner chose to put it there). A show is seen by its maker; with visibility "people" by anyone who can already see
// every trip in it; with "link" by anyone with its link, until the maker turns the link off. Hidden photos never
// show, and photo files go through the same routes as anywhere else, so their locations follow each trip's setting.
import { checkShow, tripsOfShow, SHOW_ID } from "../scripts/shows.mjs";
import { checkBeats } from "../scripts/beats.mjs";
import { isHidden, photoLocationOf } from "../scripts/location.mjs";
import { viewerCopy } from "./mcp/jpeg.js";
import { esc } from "./gate/pages.js";

const TRACK = /^[a-z0-9-]{1,120}$/;
const OWNER = /^[A-Za-z0-9_-]{1,80}$/;
const AUDIO = { "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/aac": "m4a", "audio/mpeg": "mp3", "audio/mp3": "mp3" };
export const MAX_TRACK = 25 * 1024 * 1024;
const readJson = async (env, key) => { try { return (await (await env.MEDIA.get(key))?.json()) || null; } catch { return null; } };
const putJson = (env, key, v) => env.MEDIA.put(key, JSON.stringify(v), { httpMetadata: { contentType: "application/json" } });
const randomToken = () => [...crypto.getRandomValues(new Uint8Array(18))].map((b) => b.toString(16).padStart(2, "0")).join("");

// A library track from the site's files, cut to the range asked for (Safari only plays audio it can ask for in parts).
function bytesResponse({ buf, type, etag }, request) {
  const h = new Headers({ "content-type": type, "accept-ranges": "bytes", "cache-control": "private, max-age=86400", etag });
  if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers: h });
  const m = (request.headers.get("range") || "").match(/^bytes=(\d*)-(\d*)$/);
  if (m && (m[1] || m[2])) {
    let start = m[1] ? +m[1] : Math.max(0, buf.length - +m[2]), end = m[1] && m[2] ? Math.min(+m[2], buf.length - 1) : buf.length - 1;
    if (start >= buf.length || start > end) return new Response(null, { status: 416, headers: { "content-range": `bytes */${buf.length}` } });
    h.set("content-range", `bytes ${start}-${end}/${buf.length}`);
    h.set("content-length", String(end - start + 1));
    return new Response(request.method === "HEAD" ? null : buf.slice(start, end + 1), { status: 206, headers: h });
  }
  h.set("content-length", String(buf.length));
  return new Response(request.method === "HEAD" ? null : buf, { headers: h });
}

// Whose music someone may pick from: their own, and the site's for a site admin.
export const LIBRARY = "library";
const asset = (env, name, headers) => env.ASSETS.fetch(new Request(new URL(`/music/library/${name}`, "https://assets.invalid"), headers ? { headers } : undefined));
// A track's details or music map: from R2, or from the site's files for the library.
async function trackFile(env, owner, name) {
  if (owner !== LIBRARY) return readJson(env, `music/${owner}/${name}`);
  try { const r = await asset(env, name); return r.ok && (r.headers.get("content-type") || "").includes("json") ? await r.json() : null; } catch { return null; }
}
export async function libraryTracks(env) {
  const index = await trackFile(env, LIBRARY, "index.json");
  return (index?.tracks || []).map((t) => ({ owner: LIBRARY, id: t.id, title: t.title, artist: t.artist || "", duration: t.duration || null, moods: t.moods || [], analysed: true, library: true }));
}
export const musicOwners = (user) => [...new Set([user.id, ...(user.admin ? ["admin"] : [])])];

export async function listTracks(env, user) {
  const out = [];
  for (const owner of musicOwners(user)) {
    const keys = (await env.MEDIA.list({ prefix: `music/${owner}/` })).objects.map((o) => o.key).filter((k) => k.endsWith(".json") && !k.endsWith(".beats.json") && !k.endsWith("/library.json"));
    for (const k of keys) {
      const t = await readJson(env, k);
      if (t?.id) out.push({ owner, id: t.id, title: t.title || t.id, artist: t.artist || "", duration: t.duration || null, moods: t.moods || [], analysed: !!t.beats });
    }
  }
  out.sort((a, b) => a.artist.localeCompare(b.artist) || a.title.localeCompare(b.title));
  return [...out, ...(await libraryTracks(env))];
}

// The audio file of a track: <id>.m4a or <id>.mp3, whichever is there.
async function audioOf(env, owner, id, request) {
  if (owner === LIBRARY) {
    const r = await asset(env, `${id}.m4a`);
    if (!r.ok || (r.headers.get("content-type") || "").includes("text/html")) return null;
    return { buf: new Uint8Array(await r.arrayBuffer()), type: "audio/mp4", etag: r.headers.get("etag") || `"lib-${id}"` };
  }
  const info = await readJson(env, `music/${owner}/${id}.json`);
  const ext = info?.file?.split(".").pop() || (info?.mime && AUDIO[info.mime]) || "m4a";
  for (const e of [...new Set([ext, "m4a", "mp3"])]) {
    const o = await env.MEDIA.get(`music/${owner}/${id}.${e}`, { range: request.headers, onlyIf: request.headers });
    if (o) return { o, type: e === "mp3" ? "audio/mpeg" : "audio/mp4" };
  }
  return null;
}
function audioResponse(a, request) {
  if (a.buf) return bytesResponse(a, request);
  const { o, type } = a;
  const h = new Headers({ "content-type": type, "accept-ranges": "bytes", "cache-control": "private, max-age=3600", etag: o.httpEtag });
  if (!("body" in o)) return new Response(null, { status: 304, headers: h });
  // A store that can't read part of a file (the Node server's): cut the range from the whole track (25 MB at most).
  if (request.headers.get("range") && !o.range && o.arrayBuffer) return o.arrayBuffer().then((b) => bytesResponse({ buf: new Uint8Array(b), type, etag: o.httpEtag }, request));
  let status = 200;
  if (o.range && request.headers.get("range")) {
    const { offset = 0, length = o.size - offset } = o.range;
    h.set("content-range", `bytes ${offset}-${offset + length - 1}/${o.size}`);
    h.set("content-length", String(length));
    status = 206;
  } else h.set("content-length", String(o.size));
  return new Response(request.method === "HEAD" ? null : o.body, { status, headers: h });
}

// Does a trip (one of its walkthroughs) or a show use this track?
const usesTrack = (x, owner, id) => (x?.walkthroughs || []).some((w) => [].concat(w?.music || []).some((m) => m?.owner === owner && m.id === id)) || (x?.music?.owner === owner && x.music.id === id);

// A link puts photos in front of people with no login, so it takes more than seeing a trip: the maker must be a
// Collaborator or Trip admin of every trip in it (as for Claude's share_photos), and the link shows a trip's photos
// only while they still are.
// Can this person watch this show? The maker always; anyone who can see every trip in it when it's for "people".
async function canWatch(show, user, can, ownerOfTrip) {
  if (!show) return false;
  if (show.owner === user.id) return true;
  if (show.visibility !== "people") return false;
  const trips = tripsOfShow(show);
  for (const id of trips) { const o = await ownerOfTrip(id); if (!o || !can(id, o)) return false; }
  return true;
}

// Each photo of a show with what the player needs, leaving out photos that are hidden or that this person can't see.
async function resolveShow(env, show, loadTrip, viewerOf) {
  const cache = new Map();
  const trip = async (id) => { if (!cache.has(id)) cache.set(id, await loadTrip(id)); return cache.get(id); };
  const items = [];
  for (const it of show.items || []) {
    if (it.card) { items.push(it); continue; }
    const id = it.src.split("/")[1], t = await trip(id);
    if (!t) continue;
    const all = [...(t.photos || []), ...(t.trip.stops || []).flatMap((s) => s.photos || [])];
    const p = all.find((x) => x.src === it.src);
    if (!p || p.hidden || isHidden(t.trip, t.photos, it.src)) continue;
    if (viewerOf && !(await viewerOf(id, t))) continue;
    const s = t.trip.stops.find((x) => x.id === p.stop || (x.photos || []).some((q) => q.src === p.src));
    const place = [...(s?.places || []), ...(s?.arrive?.waypoints || [])].find((q) => q.id === p.at);
    items.push({ ...it, thumb: p.thumb || null, w: p.w || null, h: p.h || null, taken: p.taken || null, trip: id, tripTitle: t.trip.title, stop: s?.id || null, stopName: s?.name || null, place: place?.name || null, caption: it.caption ?? p.caption ?? null });
  }
  return items;
}

// The site's /api/music and /api/shows. ctx: { can (trip access), ownerOf(id) -> owner, loadTrip(id) -> { trip, photos, owner } }.
export async function showsApi(request, env, parts, user, json, ctx) {
  const method = request.method;
  if (parts[0] === "music") {
    // GET /api/music: the tracks this person can pick.
    if (parts.length === 1 && method === "GET") return json(await listTracks(env, user));
    // PUT /api/music/<track>?title=&artist=&duration=: upload a track of your own.
    if (parts.length === 2 && method === "PUT") {
      const id = parts[1];
      if (!TRACK.test(id)) return json({ error: "A track id is lower-case letters, digits and hyphens" }, 400);
      const type = (request.headers.get("content-type") || "").split(";")[0].trim();
      if (!AUDIO[type]) return json({ error: "Send an M4A (AAC) or MP3 file" }, 415);
      const size = +request.headers.get("content-length") || 0;
      if (size > MAX_TRACK) return json({ error: "Tracks can be up to 25 MB" }, 413);
      const body = await request.arrayBuffer();
      if (body.byteLength > MAX_TRACK) return json({ error: "Tracks can be up to 25 MB" }, 413);
      const q = new URL(request.url).searchParams;
      const text = (k, max) => String(q.get(k) || "").replace(/[\u0000-\u001f\u007f]/g, "").slice(0, max);
      const ext = AUDIO[type];
      await env.MEDIA.put(`music/${user.id}/${id}.${ext}`, body, { httpMetadata: { contentType: ext === "mp3" ? "audio/mpeg" : "audio/mp4" } });
      const info = { format: "hawalius-track", id, title: text("title", 120) || id, artist: text("artist", 120), duration: Math.min(7200, Math.max(0, +q.get("duration") || 0)) || null, mime: ext === "mp3" ? "audio/mpeg" : "audio/mp4", file: `${id}.${ext}`, bytes: body.byteLength, added: new Date().toISOString(), source: "upload", private: true };
      await putJson(env, `music/${user.id}/${id}.json`, info);
      return json({ owner: user.id, ...info });
    }
    const [, owner, id, what] = parts;
    if (!OWNER.test(owner || "") || !TRACK.test(id || "")) return json({ error: "Not found" }, 404);
    const mine = musicOwners(user).includes(owner);
    const library = owner === LIBRARY;
    // The music map: read by anyone who may play the track, written by its owner (the browser works it out).
    if (what === "beats" && method === "PUT") {
      if (!mine) return json({ error: "Only the track's owner can do that" }, 403);
      const info = await readJson(env, `music/${owner}/${id}.json`);
      if (!info) return json({ error: "No such track" }, 404);
      const text = await request.text();
      if (text.length > 1024 * 1024) return json({ error: "Too big" }, 413);
      let body;
      try { body = JSON.parse(text); } catch { return json({ error: "Send JSON" }, 400); }
      const bad = checkBeats(body);
      if (bad.length) return json({ error: "The music map has problems", problems: bad }, 400);
      await putJson(env, `music/${owner}/${id}.beats.json`, body);
      await putJson(env, `music/${owner}/${id}.json`, { ...info, beats: `music/${owner}/${id}.beats.json`, ...(info.duration ? {} : { duration: body.duration }) });
      return json({ ok: true });
    }
    if (method !== "GET" && method !== "HEAD") return json({ error: "Not allowed" }, 405);
    // Someone else's track: only through a trip walkthrough or a show they can watch that uses it.
    if (!mine && !library) {
      const q = new URL(request.url).searchParams;
      let ok = false;
      if (q.get("trip")) {
        const tid = q.get("trip"), t = await ctx.loadTrip(tid);
        ok = !!t && !!ctx.can(tid, t.owner) && usesTrack(t.trip, owner, id);
      } else if (q.get("show") && SHOW_ID.test(q.get("show"))) {
        const show = await readJson(env, `shows/${q.get("show")}.json`);
        ok = usesTrack(show, owner, id) && (await canWatch(show, user, ctx.can, ctx.ownerOf));
      }
      if (!ok) return json({ error: "Not found" }, 404);
    }
    if (what === "beats") { const b = await trackFile(env, owner, `${id}.beats.json`); return b ? json(b) : json({ error: "Not analysed yet" }, 404); }
    if (what) return json({ error: "Not found" }, 404);
    const a = await audioOf(env, owner, id, request);
    return a ? audioResponse(a, request) : json({ error: "Not found" }, 404);
  }

  if (parts[0] === "shows") {
    const id = parts[1];
    if (!id && method === "GET") {
      const keys = (await env.MEDIA.list({ prefix: "shows/" })).objects.map((o) => o.key);
      const out = [];
      for (const k of keys) {
        const s = await readJson(env, k);
        if (s && (await canWatch(s, user, ctx.can, ctx.ownerOf))) out.push(summary(s, user));
      }
      return json(out.sort((a, b) => String(b.saved).localeCompare(String(a.saved))));
    }
    if (!SHOW_ID.test(id || "")) return json({ error: "Not found" }, 404);
    const key = `shows/${id}.json`;
    const old = await readJson(env, key);
    if (method === "GET") {
      if (!(await canWatch(old, user, ctx.can, ctx.ownerOf))) return json({ error: "No such show" }, 404);
      const items = old.kind === "slideshow" ? await resolveShow(env, old, ctx.loadTrip, async (tid, t) => !!ctx.can(tid, t.owner)) : [];
      return json({ ...summary(old, user), items, ...(old.owner === user.id && old.visibility === "link" ? { link: linkOf(request, old) } : {}) });
    }
    if (method === "PUT") {
      if (old && old.owner !== user.id) return json({ error: "Only whoever made this show can change it" }, 403);
      let body;
      try { body = await request.json(); } catch { return json({ error: "Send the show as JSON" }, 400); }
      const bad = checkShow(body);
      if (bad.length) return json({ error: "The show has problems", problems: bad }, 400);
      // You can only put photos in a show from trips you can see, and music you could pick.
      for (const tid of tripsOfShow(body)) {
        const o = await ctx.ownerOf(tid), level = o && ctx.can(tid, o);
        if (!level) return json({ error: `You can't see the trip "${tid}"` }, 403);
        // Anyone with the link sees these photos, so viewing the trip (or a 24-hour support grant) isn't enough.
        if (body.visibility === "link" && level !== "edit") return json({ error: `Only a Collaborator or Trip admin of "${tid}" can share its photos by link. Choose another way to share it.` }, 403);
      }
      if (body.music && body.music.owner !== LIBRARY && !musicOwners(user).includes(body.music.owner) && !usesTrack(old, body.music.owner, body.music.id)) return json({ error: "Pick music from your own tracks" }, 403);
      const now = new Date().toISOString();
      const show = {
        format: "hawalius-show", id, owner: user.id, title: body.title.trim(), kind: body.kind, visibility: body.visibility || "me",
        ...(body.kind === "slideshow" ? { items: body.items, music: body.music || null, pace: body.pace || (body.music ? "beat" : "seconds"), seconds: body.seconds || 4, ages: !!body.ages } : { url: body.url, ...(body.trips?.length ? { trips: [...new Set(body.trips)] } : {}) }),
        cover: body.cover || (body.items || []).find((x) => x.src)?.src || null,
        token: body.visibility === "link" ? (old?.visibility === "link" && old.token) || randomToken() : null,
        created: old?.created || now, saved: now,
      };
      await putJson(env, key, show);
      return json({ ...summary(show, user), ...(show.visibility === "link" ? { link: linkOf(request, show) } : {}) });
    }
    if (method === "DELETE") {
      if (!old) return json({ error: "No such show" }, 404);
      if (old.owner !== user.id) return json({ error: "Only whoever made this show can delete it" }, 403);
      await env.MEDIA.delete(key);
      return json({ ok: true });
    }
    return json({ error: "Not allowed" }, 405);
  }
  return null;
}

const summary = (s, user) => ({ id: s.id, title: s.title, kind: s.kind, visibility: s.visibility, mine: s.owner === user.id, cover: s.cover || null, url: s.kind === "link" ? s.url : undefined,
  music: s.music || null, pace: s.pace, seconds: s.seconds, ages: s.ages, count: (s.items || []).filter((x) => x.src).length, trips: tripsOfShow(s), saved: s.saved, created: s.created });
const linkOf = (request, s) => `${new URL(request.url).origin}/shared/show/${s.id}.${s.token}`;

// /shared/show/<id>.<token>: a show anyone with its link can watch, without a login code, until its maker turns the
// link off (or changes who can see it). The page loads the player as a file (no inline scripts); photos come through
// here as viewer copies, so hidden photos never show and locations follow each trip's setting.
// makerCan(show.owner) gives the maker's access as it is now, (trip id, owner) -> "edit" | "view" | null, or null when
// they are gone or turned off: a trip they can no longer change drops out of the link.
export async function sharedShow(request, env, loadTrip, makerCan = null) {
  const url = new URL(request.url);
  const m = url.pathname.match(/^\/shared\/show\/([a-z0-9-]{1,60})\.([0-9a-f]{36})(?:\/(data|music|p\/(\d{1,3})(\/thumb)?))?$/);
  if (!m) {
    // The player's own files.
    const f = url.pathname.match(/^\/shared\/show\/a\/(show-player\.js|show\.css)$/);
    if (f) return env.ASSETS.fetch(new Request(new URL(`/assets/${f[1]}`, url)));
    return null;
  }
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405 });
  const show = await readJson(env, `shows/${m[1]}.json`);
  const gone = () => new Response("This link has ended. Ask whoever sent it for a new one.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  if (!show || show.visibility !== "link" || !show.token || show.token !== m[2] || show.kind !== "slideshow") return gone();
  const can = makerCan ? await makerCan(show.owner) : () => "edit";
  if (!can) return gone();
  const items = await resolveShow(env, show, loadTrip, (tid, t) => can(tid, t.owner) === "edit");
  const base = `/shared/show/${m[1]}.${m[2]}`;
  if (!m[3]) {
    const body = `<!DOCTYPE html><html lang="en-GB"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="robots" content="noindex"><title>${esc(show.title)} · Hawalius</title>
<link rel="stylesheet" href="/shared/show/a/show.css"></head><body class="tm-show-page"><div id="show-root" data-src="${esc(base)}/data"></div><script src="/shared/show/a/show-player.js"></script></body></html>`;
    return new Response(body, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex, nofollow",
      "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self'; connect-src 'self'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'" } });
  }
  if (m[3] === "data") {
    let n = 0;
    const out = items.map((it) => (it.card ? it : { ...it, src: `${base}/p/${n}`, thumb: `${base}/p/${n++}/thumb` }));
    const beats = show.music ? await trackFile(env, show.music.owner, `${show.music.id}.beats.json`) : null;
    return new Response(JSON.stringify({ title: show.title, items: out, music: show.music ? { src: `${base}/music`, beats } : null, pace: show.pace, seconds: show.seconds }), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
  }
  if (m[3] === "music") {
    if (!show.music) return gone();
    const a = await audioOf(env, show.music.owner, show.music.id, request);
    return a ? audioResponse(a, request) : gone();
  }
  const photo = items.filter((it) => !it.card)[+m[4]];
  if (!photo) return gone();
  const key = m[5] && photo.thumb ? photo.thumb : photo.src;
  if (!/^photos\/[\w./-]+\.jpg$/.test(key) || key.includes("..")) return gone();
  const t = await loadTrip(photo.trip);
  const obj = await env.MEDIA.get(key);
  let body;
  if (obj) body = viewerCopy(new Uint8Array(await obj.arrayBuffer()), photoLocationOf(t?.trip));
  else { const res = await env.ASSETS.fetch(new Request(new URL(`/${key}`, url))); if (!res.ok) return gone(); body = res.body; }
  if (!body) return gone();
  return new Response(body, { headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=600" } });
}
