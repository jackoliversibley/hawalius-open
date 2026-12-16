import test from "node:test";
import assert from "node:assert/strict";
import { cleanUp, markDeleted, KEEP_DELETED_DAYS } from "../worker/cleanup.js";

function bucket(keys) {
  const objs = new Map(keys.map((k) => [k, "x"]));
  return {
    objs,
    async put(k, v) { objs.set(k, v); },
    async get(k) { return objs.has(k) ? { json: async () => JSON.parse(objs.get(k)) } : null; },
    async head(k) { return objs.has(k) ? {} : null; },
    async delete(k) { for (const key of [].concat(k)) objs.delete(key); },
    async list({ prefix }) { return { objects: [...objs.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }; },
  };
}

test("a deleted trip's photos go 30 days later, not before, and not if it was saved again", async () => {
  const MEDIA = bucket(["photos/gone/a.jpg", "photos/gone/b.jpg", "photos/back/c.jpg", "photos/kept/d.jpg", "trips/kept.json"]);
  const env = { MEDIA };
  const day = 864e5, t0 = Date.UTC(2026, 11, 1);
  await markDeleted(env, "gone", t0);
  await markDeleted(env, "back", t0);
  await cleanUp(env, t0 + (KEEP_DELETED_DAYS - 1) * day);
  assert.ok(MEDIA.objs.has("photos/gone/a.jpg"));
  await MEDIA.put("trips/back.json", "{}"); // undone: saved again
  const done = await cleanUp(env, t0 + (KEEP_DELETED_DAYS + 1) * day);
  assert.deepEqual(done.trips, ["gone"]);
  assert.equal(done.photos, 2);
  assert.deepEqual([...MEDIA.objs.keys()].sort(), ["photos/back/c.jpg", "photos/kept/d.jpg", "trips/back.json", "trips/kept.json"]);
});
