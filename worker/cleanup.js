// The daily clean-up (a cron trigger in wrangler.jsonc), which keeps the Privacy Policy's retention promises:
//   - a deleted trip's photos are kept 3 days, so a mistaken delete can be undone, then deleted for good;
//   - sign-in records go after 90 days;
//   - expired sign-ins for connected apps (OAuth grants) are removed.
import { KEEP_SIGN_INS } from "./gate/store.js";
import { D1OAuthStore } from "./oauth/store.js";
import { deleteJournal } from "./journal.js";
import { deleteSignals } from "./signals.js";

export const KEEP_DELETED_DAYS = 3;
const DAY = 864e5;

// Called when a trip is deleted: remember when, so its photos can go after KEEP_DELETED_DAYS, and whose it was, so
// nobody else can take its id (and with it the photos, journal and people still kept) meanwhile.
export async function markDeleted(env, tripId, now = Date.now(), owner = "") {
  await env.MEDIA.put(`deleted/${tripId}.json`, JSON.stringify({ at: now, owner }), { httpMetadata: { contentType: "application/json" } });
}
export async function deletedMark(env, tripId) {
  try { return (await (await env.MEDIA.get(`deleted/${tripId}.json`))?.json()) || null; } catch { return null; }
}
// Saving a trip again (undoing a delete) keeps its photos.
export async function unmarkDeleted(env, tripId) { await env.MEDIA.delete(`deleted/${tripId}.json`); }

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

export async function cleanUp(env, now = Date.now()) {
  const done = { photos: 0, trips: [] };
  if (env.MEDIA) {
    for (const key of await keysUnder(env.MEDIA, "deleted/")) {
      const id = key.slice("deleted/".length).replace(/\.json$/, "");
      const mark = await (await env.MEDIA.get(key))?.json().catch(() => null);
      if (!mark || now - mark.at < KEEP_DELETED_DAYS * DAY) continue;
      if (await env.MEDIA.head?.(`trips/${id}.json`)) { await env.MEDIA.delete(key); continue; } // saved again
      const photos = await keysUnder(env.MEDIA, `photos/${id}/`);
      for (let i = 0; i < photos.length; i += 1000) await env.MEDIA.delete(photos.slice(i, i + 1000));
      await deleteJournal(env, id); // its private journal goes with it
      await deleteSignals(env, id, keysUnder); // and what a Mac worked out about its photos, faces included
      await env.MEDIA.delete(key);
      done.photos += photos.length;
      done.trips.push(id);
    }
  }
  if (env.DB) {
    await env.DB.prepare("DELETE FROM sign_ins WHERE at < ?").bind(now - KEEP_SIGN_INS).run();
    for (const id of done.trips) await env.DB.prepare("DELETE FROM trip_access WHERE trip_id = ?").bind(id).run();
    await new D1OAuthStore(env.DB).sweep(now);
  }
  return done;
}
