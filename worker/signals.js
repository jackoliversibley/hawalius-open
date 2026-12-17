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

// GET /api/trips/<id>/signals, PUT /api/trips/<id>/signals/edits and GET /api/trips/<id>/signals/people/<person>.jpg,
// for the trip's admins only (worker/index.js checks).
export async function signalsApi(env, id, rest, json, request) {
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
  const file = rest[1] || "";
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
