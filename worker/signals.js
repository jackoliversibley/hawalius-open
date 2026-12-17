// Best photos: what a Mac worked out about each photo of a trip (scripts/tag-photos.py), kept apart from the trip so
// faces never travel with it. In R2:
//   signals/<trip id>.json                { format: "hawalius-signals", made, people: [{ id, photos }], photos: { <src>: signals } }
//   signals/<trip id>/people/<id>.jpg     a face of each person, so a trip admin can tell who is who
// A photo's signals: apple and aesthetic (0 to 100 within the trip), people (person ids), face (how much of the
// photo the biggest of their faces fills, 0 to 1), favourite, doc, and tags. The site only ever reads them: the
// best-of score (scripts/likeness.mjs bestScore) goes out with each photo as "best", and the signals themselves, and
// the faces, only to the trip's admins, for Edit trip > Best photos.
import { applyBest } from "../scripts/likeness.mjs";

const PERSON = /^[a-z0-9-]{1,40}$/;
export const signalsKey = (id) => `signals/${id}.json`;

export async function readSignals(env, id) {
  try { return (await (await env.MEDIA?.get(signalsKey(id)))?.json()) || null; } catch { return null; }
}

// Sets p.best on the trip's photos from its signals, if it has any.
export async function withBest(env, trip, photos) {
  const sig = await readSignals(env, trip.id);
  return sig ? applyBest(trip, photos, sig) : trip;
}

// GET /api/trips/<id>/signals and /api/trips/<id>/signals/people/<person>.jpg, for the trip's admins only.
export async function signalsApi(env, id, rest, json) {
  if (!rest.length) {
    const sig = await readSignals(env, id);
    return json(sig ? { made: sig.made || null, people: Array.isArray(sig.people) ? sig.people : [], photos: sig.photos || {} } : { made: null, people: [], photos: {} });
  }
  const file = rest[1] || "";
  if (rest[0] === "people" && rest.length === 2 && file.endsWith(".jpg") && PERSON.test(file.slice(0, -4))) {
    const o = await env.MEDIA.get(`signals/${id}/people/${file}`);
    if (!o) return new Response("Not found", { status: 404 });
    return new Response(o.body, { headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=3600" } });
  }
  return json({ error: "Not found" }, 404);
}

// When a deleted trip is cleared away (cleanup.js).
export async function deleteSignals(env, id, keysUnder) {
  const keys = [signalsKey(id), ...(await keysUnder(env.MEDIA, `signals/${id}/`))];
  for (let i = 0; i < keys.length; i += 1000) await env.MEDIA.delete(keys.slice(i, i + 1000));
}
