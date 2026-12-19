// Best photos: what a Mac worked out about each photo of a trip (scripts/tag-photos.py), kept apart from the trip so
// faces never travel with it. In R2:
//   signals/<trip id>.json                { format: "hawalius-signals", made, people: [{ id, photos }], photos: { <src>: signals } }
//   signals/<trip id>/people/<id>.jpg     a face of each person, so a trip admin can tell who is who
//   signals/<trip id>/edits.json          a trip admin's fixes: names, merges, wrong and missed faces (scripts/faces.mjs)
// A photo's signals: apple and aesthetic (0 to 100 within the trip), people (person ids), face (how much of the
// photo the biggest of their faces fills, 0 to 1), favourite, doc, and tags. The site only ever reads them: the
// best-of score (scripts/likeness.mjs bestScore) goes out with each photo as "best", and the signals themselves, and
// the faces, only to the trip's admins, for Edit trip > Best photos.
import { applyBest } from "../scripts/likeness.mjs";
import { PERSON, MIN_DEFAULT, checkEdits, tidyEdits, withEdits } from "../scripts/faces.mjs";

export const signalsKey = (id) => `signals/${id}.json`;
export const editsKey = (id) => `signals/${id}/edits.json`;
const readJson = async (env, key) => { try { return (await (await env.MEDIA?.get(key))?.json()) || null; } catch { return null; } };

// The signals with a trip admin's fixes on top, or null when there are neither. A trip with no signals can still have
// people tagged by hand.
export async function readSignals(env, id) {
  const [sig, edits] = await Promise.all([readJson(env, signalsKey(id)), readJson(env, editsKey(id))]);
  if (!sig && !edits) return null;
  return withEdits(sig || { photos: {}, people: [] }, edits);
}

// Sets p.best on the trip's photos from its signals, if it has any.
export async function withBest(env, trip, photos) {
  const sig = await readSignals(env, trip.id);
  return sig ? applyBest(trip, photos, sig) : trip;
}

// Faces found in the browser (src/faces.js) for some photos: { model, photos: { <src>: { f, people, face, at } } },
// where f is how many faces it found (0 too, so the photo isn't looked at again), people who they are, face how much
// of the photo the biggest fills and at where each person's face is ({ <person>: [x, y, w, h] }, percent of the
// photo), so Tag people can ring it. Problems, or [] when fine. srcs: the trip's own photos.
const okAt = (at, people) => at && typeof at === "object" && !Array.isArray(at) && Object.entries(at).every(([id, b]) =>
  (people || []).includes(id) && Array.isArray(b) && b.length === 4 && b.every((n) => Number.isFinite(n) && n >= 0 && n <= 100));
export function checkFaces(x, srcs) {
  if (!x || typeof x !== "object" || !x.photos || typeof x.photos !== "object" || Array.isArray(x.photos)) return ["Send { model, photos }"];
  if (typeof x.model !== "string" || !/^[\w.-]{1,40}$/.test(x.model)) return ["model must be a short name"];
  const bad = [];
  const list = Object.entries(x.photos);
  if (list.length > 5000) return ["Too many photos at once"];
  for (const [src, v] of list) {
    if (!srcs.has(src)) { bad.push(`${src.slice(0, 80)} isn't a photo of this trip`); continue; }
    if (!v || typeof v !== "object" || !Number.isInteger(v.f) || v.f < 0 || v.f > 500) bad.push(`${src}: f must be how many faces were found`);
    else if (v.people !== undefined && (!Array.isArray(v.people) || v.people.length > 50 || v.people.some((p) => typeof p !== "string" || !PERSON.test(p)))) bad.push(`${src}: people must list person ids`);
    else if (v.face !== undefined && !(Number.isFinite(v.face) && v.face >= 0 && v.face <= 1)) bad.push(`${src}: face must be from 0 to 1`);
    else if (v.at !== undefined && !okAt(v.at, v.people)) bad.push(`${src}: at must give [x, y, w, h] in percent for people in the photo`);
  }
  return bad.slice(0, 20);
}
// Lays found faces into a trip's signals, keeping everything else in them (Apple's scores, tags and so on from the
// Mac). Each person's count comes from the photos again; names the Mac gave stay.
export function mergeFaces(sig, x, now = new Date().toISOString()) {
  const out = sig && typeof sig === "object" ? structuredClone(sig) : { format: "hawalius-signals", made: now, people: [], photos: {} };
  out.photos ||= {};
  for (const [src, v] of Object.entries(x.photos)) {
    const s = { ...(out.photos[src] || {}) };
    delete s.people; delete s.face; delete s.at;
    s.f = v.f;
    if (v.people?.length) { s.people = [...new Set(v.people)].sort(); s.face = v.face ?? 0; if (v.at) s.at = v.at; }
    out.photos[src] = s;
  }
  const count = new Map();
  for (const s of Object.values(out.photos)) for (const p of s.people || []) count.set(p, (count.get(p) || 0) + 1);
  const had = new Map((out.people || []).map((q) => [q.id, q]));
  out.people = [...count].map(([id, n]) => ({ ...(had.get(id) || {}), id, photos: n })).sort((a, b) => b.photos - a.photos || a.id.localeCompare(b.id));
  out.faces = { model: x.model, at: now };
  out.made ||= now;
  return out;
}

// GET /api/trips/<id>/signals, PUT /api/trips/<id>/signals/edits, PUT /api/trips/<id>/signals/faces and
// GET or PUT /api/trips/<id>/signals/people/<person>.jpg, for the trip's admins only (worker/index.js checks).
// srcs: the trip's own photos, for what faces may be saved against.
export async function signalsApi(env, id, rest, json, request, srcs = new Set()) {
  const out = async () => {
    const sig = await readSignals(env, id);
    const edits = (await readJson(env, editsKey(id))) || { names: {}, merged: {}, not: {}, add: {}, made: [], dismissed: [] };
    return json(sig ? { made: sig.made || null, people: Array.isArray(sig.people) ? sig.people : [], photos: sig.photos || {}, merged: sig.merged || {}, min: sig.min, edits } : { made: null, people: [], photos: {}, merged: {}, min: MIN_DEFAULT, edits });
  };
  if (!rest.length && request.method === "GET") return out();
  if (rest.length === 1 && rest[0] === "edits" && request.method === "PUT") {
    const text = await request.text();
    if (text.length > 512 * 1024) return json({ error: "Too many changes at once" }, 413);
    let body;
    try { body = JSON.parse(text); } catch { return json({ error: "Send the changes as JSON" }, 400); }
    const problems = checkEdits(body);
    if (problems.length) return json({ error: "The changes have problems", problems }, 400);
    await env.MEDIA.put(editsKey(id), JSON.stringify(tidyEdits(body)), { httpMetadata: { contentType: "application/json" } });
    return out();
  }
  if (rest.length === 1 && rest[0] === "faces" && request.method === "PUT") {
    const text = await request.text();
    if (text.length > 2 * 1024 * 1024) return json({ error: "Too many photos at once" }, 413);
    let body;
    try { body = JSON.parse(text); } catch { return json({ error: "Send the faces as JSON" }, 400); }
    const problems = checkFaces(body, srcs);
    if (problems.length) return json({ error: "The faces have problems", problems }, 400);
    await env.MEDIA.put(signalsKey(id), JSON.stringify(mergeFaces(await readJson(env, signalsKey(id)), body)), { httpMetadata: { contentType: "application/json" } });
    return out();
  }
  const file = rest[1] || "";
  // A face picture made in the browser (src/faces.js): a small JPEG.
  if (rest[0] === "people" && rest.length === 2 && file.endsWith(".jpg") && PERSON.test(file.slice(0, -4)) && request.method === "PUT") {
    if (request.headers.get("content-type") !== "image/jpeg") return json({ error: "Send a JPEG" }, 415);
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.byteLength > 300 * 1024) return json({ error: "Face picture too large" }, 413);
    if (!(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) return json({ error: "Send a JPEG" }, 415);
    await env.MEDIA.put(`signals/${id}/people/${file}`, bytes, { httpMetadata: { contentType: "image/jpeg" } });
    return json({ ok: true });
  }
  if (rest[0] === "people" && rest.length === 2 && file.endsWith(".jpg") && PERSON.test(file.slice(0, -4))) {
    const o = await env.MEDIA.get(`signals/${id}/people/${file}`);
    if (!o) return new Response("Not found", { status: 404 });
    return new Response(o.body, { headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=3600" } });
  }
  if (rest[0] === "people" && request.method !== "GET") return json({ error: "Not allowed" }, 405);
  return json({ error: "Not found" }, 404);
}

// When a deleted trip is cleared away (cleanup.js).
export async function deleteSignals(env, id, keysUnder) {
  const keys = [signalsKey(id), ...(await keysUnder(env.MEDIA, `signals/${id}/`))];
  for (let i = 0; i < keys.length; i += 1000) await env.MEDIA.delete(keys.slice(i, i + 1000));
}
