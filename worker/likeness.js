// Fingerprints photos already on the site (scripts/likeness.mjs): a quality score and a similarity fingerprint for
// every photo of every saved trip, read from its thumbnail in R2. New photos from the New trip guide arrive with
// them already (worked out in the browser); this fills in the rest:
//   - a cron trigger every 5 minutes (wrangler.jsonc) works through every saved trip, a few hundred photos at a time;
//   - Claude's score_photos and similar_photos tools (worker/mcp/tools.js) fill in a trip's at once.
// Only these fields are written, by src, into the trip as it is at that moment, and only if nobody saved the trip in
// between (R2's etag check), so an edit made meanwhile is never lost: the photos just get done next time.
import decode from "jpeg-js/lib/decoder.js";
import { fingerprintPixels, hasFingerprint } from "../scripts/likeness.mjs";
import { isBlank, isFinger, FINGER_RULE } from "../scripts/screenshots.mjs";
import { settingsOf, plan, byHand } from "../scripts/cleanup.mjs";
import { siteCleanup } from "./settings.js";

export const FIELDS = ["score", "quality", "hash", "tone", "finger", "fingerRule"];
// A photo fingerprinted before the finger check (18 Dec), or measured by an older version of it, gets just that
// measured again, and is never hidden for it here: Run clean-up in the Photo manager shows those first.
const fingerStale = (p) => typeof p.finger !== "number" || p.fingerRule !== FINGER_RULE;
const needsFinger = (p) => hasFingerprint(p) && fingerStale(p);
const todoOf = (p) => p?.src && (!hasFingerprint(p) || needsFinger(p));
const BATCH = 400; // photos per cron run: well inside a Worker's time and subrequest limits

// A JPEG's fingerprint, or null when it can't be read.
// size: the photo's own [width, height] when known (the thumbnail is smaller).
export function fingerprintJpeg(bytes, size = null) {
  try {
    const img = decode(bytes, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 40, maxMemoryUsageInMB: 256 });
    return { ...fingerprintPixels(img.data, img.width, img.height, 4, size), w: img.width, h: img.height };
  } catch { return null; }
}

// Every photo a trip keeps: its photo list and the ones placed by hand in a stop.
export const photosOf = (trip, photos) => [...(photos || []), ...(trip?.stops || []).flatMap((s) => s.photos || [])];

// Fingerprints up to max of the photos that have none, reading each thumbnail (or the photo) with read(key).
// Changes the photos in place and returns { done: Map(src => fields), left, failed }.
// start: where in the list to begin, so a few photos that can't be read (a thumbnail that never uploaded) don't hold
// the rest up run after run. set: the trip's clean-up settings (scripts/cleanup.mjs); blank photos are hidden unless
// they say not to.
export async function fillPhotos(list, read, max = BATCH, start = 0, set = null) {
  let todo = list.filter(todoOf);
  if (todo.length) { const k = start % todo.length; todo = [...todo.slice(k), ...todo.slice(0, k)]; }
  const done = new Map();
  const ok = (key) => typeof key === "string" && /^photos\/[\w./-]+\.jpg$/.test(key) && !key.includes("..");
  let failed = 0;
  for (const p of todo.slice(0, max)) {
    let got = null;
    for (const key of [...new Set([p.thumb, p.src])].filter(ok)) {
      const bytes = await read(key).catch(() => null);
      got = bytes && fingerprintJpeg(bytes, p.w && p.h ? [p.w, p.h] : null);
      if (got) break;
    }
    if (!got) { failed++; continue; }
    const { w, h, ...fields } = got;
    if (needsFinger(p)) { p.finger = fields.finger; p.fingerRule = fields.fingerRule; done.set(p.src, { finger: fields.finger, fingerRule: fields.fingerRule, only: "finger" }); continue; }
    // A score it already has (from npm run score) stays, so the photos that lead each stop don't change.
    if (typeof p.score === "number") fields.score = p.score;
    Object.assign(p, fields);
    // A new photo that is one colour all over (a pocket, a covered lens) comes in hidden (scripts/screenshots.mjs).
    if ((set?.blank ?? true) && isBlank(p) && !byHand(p) && !p.hidden) { p.hidden = true; fields.hidden = true; }
    if ((set?.finger ?? true) && isFinger(p) && !byHand(p) && !p.hidden) { p.hidden = true; fields.hidden = true; }
    // Only the shape is known from a thumbnail, which is all the app uses w and h for.
    if (!p.w || !p.h) { p.w = w; p.h = h; }
    done.set(p.src, { ...fields, w: p.w, h: p.h });
  }
  return { done, left: Math.max(0, todo.length - Math.min(todo.length, max)), failed };
}

// Writes fingerprints into a saved trip by src, unless the trip changed since it was read (then it tries again).
// When the trip's clean-up settings keep only the best of similar photos, groups the new photos join are tidied too.
// site: the site-wide clean-up settings, when already read.
export async function storeFingerprints(env, id, done, site = null) {
  if (!done.size) return true;
  for (let tries = 0; tries < 3; tries++) {
    const obj = await env.MEDIA.get(`trips/${id}.json`);
    if (!obj) return false;
    const rec = await obj.json();
    let n = 0;
    const fresh = new Set();
    for (const p of photosOf(rec.trip, rec.photos)) {
      const f = done.get(p?.src);
      if (f?.only === "finger") { if (fingerStale(p)) { p.finger = f.finger; p.fingerRule = f.fingerRule; n++; } continue; }
      if (!f || hasFingerprint(p)) continue;
      for (const k of FIELDS) p[k] = f[k];
      if (f.hidden && !byHand(p)) p.hidden = true;
      if (!p.w || !p.h) { p.w = f.w; p.h = f.h; }
      fresh.add(p);
      n++;
    }
    if (!n) return true;
    const set = settingsOf(rec.trip, site || await siteCleanup(env));
    if (set.keep > 0) for (const p of plan(rec.trip, rec.photos, set, { only: fresh, what: ["similar"] }).similar) p.hidden = true;
    const put = await env.MEDIA.put(`trips/${id}.json`, JSON.stringify(rec), { httpMetadata: { contentType: "application/json" }, onlyIf: obj.etag ? { etagMatches: obj.etag } : undefined });
    if (put !== null) return true;
  }
  return false;
}

const fromBucket = (env) => async (key) => {
  const o = await env.MEDIA.get(key);
  return o ? new Uint8Array(await o.arrayBuffer()) : null;
};

// The run every 5 minutes: every saved trip's photos with no fingerprint, up to BATCH a run.
export async function backfill(env, max = BATCH) {
  const out = { photos: 0, trips: 0, left: 0 };
  if (!env.MEDIA) return out;
  let cursor, budget = max;
  const site = await siteCleanup(env);
  do {
    const page = await env.MEDIA.list({ prefix: "trips/", cursor });
    for (const o of page.objects || []) {
      const id = o.key.slice("trips/".length).replace(/\.json$/, "");
      const rec = await (await env.MEDIA.get(o.key))?.json().catch(() => null);
      if (!rec?.trip) continue;
      const list = photosOf(rec.trip, rec.photos);
      if (budget <= 0) { out.left += list.filter(todoOf).length; continue; }
      const { done, left, failed } = await fillPhotos(list, fromBucket(env), budget, Math.floor(Date.now() / 36e5), settingsOf(rec.trip, site));
      budget -= done.size + failed;
      out.left += left;
      if (done.size && await storeFingerprints(env, id, done, site)) { out.photos += done.size; out.trips++; }
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return out;
}
