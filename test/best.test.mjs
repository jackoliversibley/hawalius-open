// Best photos: the best-of score (scripts/likeness.mjs bestScore), a trip's bestOf settings, and the signals a Mac
// works out (worker/signals.js), which only the trip's admins ever get.
import test from "node:test";
import assert from "node:assert/strict";
import { api } from "../worker/index.js";
import { MemoryStore } from "../worker/gate/store.js";
import { cleanUp, markDeleted } from "../worker/cleanup.js";
import { bestScore, bestOf, applyBest, BEST_DEFAULTS, rank, groups, keepBest } from "../scripts/likeness.mjs";
import { validate } from "../scripts/validate.mjs";

test("bestScore mixes the scores it has by weight, and falls back to the quality score", () => {
  assert.equal(bestScore({ score: 70 }, null), 70);
  assert.equal(bestScore({}, null), null);
  // quality 25 x 80, apple 40 x 50, aesthetic 35 x 90 over 100
  assert.equal(bestScore({ score: 80 }, { apple: 50, aesthetic: 90 }), Math.round((25 * 80 + 40 * 50 + 35 * 90) / 100));
  // only what's there counts: no aesthetic, so quality and apple share it
  assert.equal(bestScore({ score: 80 }, { apple: 50 }), Math.round((25 * 80 + 40 * 50) / 65));
  // a weight of 0 leaves a part out; all at 0 falls back to quality
  assert.equal(bestScore({ score: 80 }, { apple: 50 }, { ...BEST_DEFAULTS, quality: 0 }), 50);
  assert.equal(bestScore({ score: 80 }, { apple: 50 }, { ...BEST_DEFAULTS, quality: 0, apple: 0 }), 80);
});

test("bestScore adds points for people who count and favourites, and pushes documents down", () => {
  const base = bestScore({ score: 60 }, { apple: 60, aesthetic: 60 });
  assert.equal(base, 60);
  assert.equal(bestScore({ score: 60 }, { apple: 60, aesthetic: 60, people: ["p1"], face: 0.2 }), 75); // big face: full 15
  assert.equal(bestScore({ score: 60 }, { apple: 60, aesthetic: 60, people: ["p1"], face: 0.02 }), 68); // half the face size counts half
  const who = { ...BEST_DEFAULTS, who: ["p2"] };
  assert.equal(bestScore({ score: 60 }, { apple: 60, aesthetic: 60, people: ["p1"], face: 0.2 }, who), 60); // p1 doesn't count
  assert.equal(bestScore({ score: 60 }, { apple: 60, aesthetic: 60, people: ["p1", "p2"], face: 0.2 }, who), 75);
  assert.equal(bestScore({ score: 60 }, { apple: 60, aesthetic: 60, favourite: true }), 80);
  assert.equal(bestScore({ score: 90 }, { apple: 90, aesthetic: 90, doc: true }), 27);
  assert.equal(bestScore({ score: 90 }, { apple: 90, aesthetic: 90, doc: true }, { ...BEST_DEFAULTS, docs: false }), 90);
  assert.equal(bestScore({ score: 95 }, { apple: 95, aesthetic: 95, favourite: true, people: ["p1"], face: 1 }), 100);
});

test("bestOf fills in the defaults and keeps weights in 0 to 100", () => {
  assert.deepEqual(bestOf({}), { ...BEST_DEFAULTS, who: [] });
  assert.deepEqual(bestOf({ bestOf: { apple: 140, people: -3, docs: false, who: ["p1", 2] } }), { ...BEST_DEFAULTS, apple: 100, people: 0, docs: false, who: ["p1"] });
});

test("applyBest sets best from signals, and the best photo leads and is kept among near-duplicates", () => {
  const trip = { id: "t", stops: [{ id: "a", photos: [{ src: "photos/t/x.jpg", score: 50 }] }] };
  const photos = [{ src: "photos/t/sharp-dull.jpg", score: 90, hash: "0000000000000000", tone: "0".repeat(96) }, { src: "photos/t/family.jpg", score: 70, hash: "0000000000000001", tone: "0".repeat(96) }];
  applyBest(trip, photos, { photos: { "photos/t/sharp-dull.jpg": { apple: 20, aesthetic: 20 }, "photos/t/family.jpg": { apple: 90, aesthetic: 85, people: ["p1"], face: 0.1 } } });
  assert.ok(photos[1].best > photos[0].best);
  assert.equal(trip.stops[0].photos[0].best, 50); // no signals: its quality score
  assert.ok(rank(photos[1]) > rank(photos[0]));
  const [g] = groups(photos.map((p) => ({ p, stop: "a" })));
  assert.equal(keepBest(g).keep[0].p.src, "photos/t/family.jpg");
});

test("validate checks bestOf", () => {
  const t = (bestOf) => validate({ id: "x", title: "X", bestOf, stops: [{ id: "a", name: "A", lat: 1, lng: 2 }] });
  assert.deepEqual(t({ quality: 25, apple: 40, aesthetic: 35, people: 15, favourite: 20, docs: true, who: ["p1"] }), []);
  assert.deepEqual(t({ apple: 10 }), []);
  for (const bad of [{ apple: 101 }, { apple: 2.5 }, { docs: "yes" }, { who: ["Robin Example"] }, [], "x"]) assert.equal(t(bad).length, 1, JSON.stringify(bad));
});

// The site, with a trip that has signals.
const BASE = "https://trips.example.com";
function bucket(seed = {}) {
  const m = new Map(Object.entries(seed).map(([k, v]) => [k, typeof v === "string" ? new TextEncoder().encode(v) : v]));
  const obj = (k) => { const b = m.get(k); return { body: b, httpEtag: '"x"', json: async () => JSON.parse(new TextDecoder().decode(b)), arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) }; };
  return {
    m,
    get: async (k) => (m.has(k) ? obj(k) : null),
    head: async (k) => (m.has(k) ? {} : null),
    put: async (k, v) => { m.set(k, typeof v === "string" ? new TextEncoder().encode(v) : new Uint8Array(v)); },
    delete: async (k) => { for (const x of [].concat(k)) m.delete(x); },
    list: async ({ prefix }) => ({ objects: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }),
  };
}
const PEOPLE = {
  owner: { id: "p-owner", name: "Robin" }, partner: { id: "p-partner", name: "Sam" }, collab: { id: "p-collab", name: "Alex" },
  viewer: { id: "p-viewer", name: "Gran" }, stranger: { id: "p-stranger", name: "Nobody" },
};
const FACE = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0xff, 0xd9]);
async function setup() {
  const store = new MemoryStore();
  for (const p of Object.values(PEOPLE)) store.rows.set(p.id, { id: p.id, name: p.name, active: 1, shared: 0 });
  await store.setGrant("p-partner", "walk", "admin");
  await store.setGrant("p-collab", "walk", "edit");
  await store.setGrant("p-viewer", "walk", "view");
  const trip = { id: "walk", title: "Walk", bestOf: { people: 30, who: ["p1"] }, stops: [{ id: "a", name: "A", lat: 1, lng: 2 }] };
  const photos = [{ src: "photos/walk/a.jpg", stop: "a", score: 90 }, { src: "photos/walk/b.jpg", stop: "a", score: 60 }];
  const MEDIA = bucket({
    "trips/walk.json": JSON.stringify({ owner: "p-owner", trip, photos }),
    "signals/walk.json": JSON.stringify({ format: "hawalius-signals", people: [{ id: "p1", photos: 12 }], photos: { "photos/walk/a.jpg": { apple: 10, aesthetic: 20 }, "photos/walk/b.jpg": { apple: 90, aesthetic: 95, people: ["p1"], face: 0.1, tags: ["lake"] } } }),
    "signals/walk/people/p1.jpg": FACE,
  });
  const env = { MEDIA, ASSETS: { fetch: async () => Response.json([]) } };
  const as = (who) => async (method, path, body) => {
    const init = { method, ...(body !== undefined ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } } : {}) };
    const req = new Request(BASE + path, init);
    const res = await api(req, env, new URL(req.url), PEOPLE[who], { store });
    const type = res.headers.get("content-type") || "";
    return { status: res.status, body: type.includes("json") ? await res.json() : new Uint8Array(await res.arrayBuffer()) };
  };
  return { MEDIA, as };
}

test("Everyone who sees a trip gets each photo's best-of score; viewers never get which people count", async () => {
  const { as } = await setup();
  for (const who of ["owner", "collab", "viewer"]) {
    const [t] = (await as(who)("GET", "/api/trips")).body;
    const by = Object.fromEntries(t.photos.map((p) => [p.src, p]));
    assert.ok(by["photos/walk/b.jpg"].best > by["photos/walk/a.jpg"].best, who); // the family photo beats the sharp dull one
    assert.equal(by["photos/walk/b.jpg"].tags, undefined, who); // signals stay out of the trip
    assert.equal(by["photos/walk/b.jpg"].people, undefined, who);
    assert.equal(t.bestOf === undefined, who === "viewer", who);
  }
});

test("Only the trip's admins get its signals and faces", async () => {
  const { as } = await setup();
  for (const who of ["owner", "partner"]) {
    const r = await as(who)("GET", "/api/trips/walk/signals");
    assert.equal(r.status, 200, who);
    assert.deepEqual(r.body.people, [{ id: "p1", photos: 12 }]);
    assert.deepEqual(r.body.photos["photos/walk/b.jpg"].people, ["p1"]);
    const f = await as(who)("GET", "/api/trips/walk/signals/people/p1.jpg");
    assert.equal(f.status, 200, who);
    assert.deepEqual(f.body, FACE);
  }
  assert.equal((await as("owner")("GET", "/api/trips/walk/signals/people/..%2Fx.jpg")).status, 404);
  for (const [who, status] of [["collab", 403], ["viewer", 403], ["stranger", 404]]) {
    assert.equal((await as(who)("GET", "/api/trips/walk/signals")).status, status, who);
    assert.equal((await as(who)("GET", "/api/trips/walk/signals/people/p1.jpg")).status, status, who);
  }
});

test("Only trip admins change bestOf, and best is never stored", async () => {
  const { as, MEDIA } = await setup();
  const [t] = (await as("collab")("GET", "/api/trips")).body;
  const { photos, routes, owner, access, manage, ...trip } = t;
  assert.equal((await as("collab")("PUT", "/api/trips/walk", { trip: { ...trip, bestOf: { people: 0 } }, photos })).status, 403);
  assert.equal((await as("collab")("PUT", "/api/trips/walk", { trip: { ...trip, title: "Long walk" }, photos })).status, 200);
  assert.equal((await as("partner")("PUT", "/api/trips/walk", { trip: { ...trip, title: "Long walk", bestOf: { people: 0 } }, photos })).status, 200);
  const rec = JSON.parse(new TextDecoder().decode(MEDIA.m.get("trips/walk.json")));
  assert.deepEqual(rec.trip.bestOf, { people: 0 });
  assert.ok(rec.photos.every((p) => p.best === undefined));
});

test("Clearing away a deleted trip deletes its signals and faces", async () => {
  const { MEDIA } = await setup();
  MEDIA.m.delete("trips/walk.json");
  await markDeleted({ MEDIA }, "walk", 0, "p-owner");
  await cleanUp({ MEDIA }, 10 * 864e5);
  assert.equal(MEDIA.m.has("signals/walk.json"), false);
  assert.equal(MEDIA.m.has("signals/walk/people/p1.jpg"), false);
});
