// Best photos: the best-of score (scripts/likeness.mjs bestScore), a trip's bestOf settings, and the signals a Mac
// works out (worker/signals.js), which only the trip's admins ever get.
import test from "node:test";
import assert from "node:assert/strict";
import { api } from "../worker/index.js";
import { MemoryStore } from "../worker/gate/store.js";
import { cleanUp, markDeleted } from "../worker/cleanup.js";
import { bestScore, bestOf, applyBest, BEST_DEFAULTS, rank, groups, keepBest } from "../scripts/likeness.mjs";
import { validate } from "../scripts/validate.mjs";
import { withEdits, checkEdits, mergedInto, newPerson } from "../scripts/faces.mjs";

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
  const noGroup = { ...BEST_DEFAULTS, group: 0 }; // the group bonus has its own test (finger-numbers.test.mjs)
  assert.equal(bestScore({ score: 60 }, { apple: 60, aesthetic: 60, people: ["p1"], face: 0.2 }, noGroup), 75); // big face: full 15
  assert.equal(bestScore({ score: 60 }, { apple: 60, aesthetic: 60, people: ["p1"], face: 0.02 }, noGroup), 68); // half the face size counts half
  const who = { ...noGroup, who: ["p2"] };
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
    assert.deepEqual(r.body.people, [{ id: "p1", photos: 1, face: "p1" }]); // counted in this trip's photos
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

test("withEdits puts a trip admin's fixes on top of what the Mac found", () => {
  const sig = { people: [{ id: "p1", photos: 3 }, { id: "p2", photos: 2 }, { id: "p3", photos: 2 }], photos: {
    a: { apple: 50, people: ["p1", "p2"], face: 0.1 }, b: { people: ["p2"], face: 0.05 }, c: { people: ["p3"], face: 0.2 }, d: { apple: 10 } } };
  const out = withEdits(sig, { names: { p1: "Mum", n1: "Grandad" }, merged: { p3: "p2" }, not: { a: ["p2"] }, add: { d: ["n1"], b: ["p1"] }, made: ["n1"] });
  assert.deepEqual(out.photos.a.people, ["p1"]); // not p2 in a
  assert.deepEqual(out.photos.b.people.sort(), ["p1", "p2"]);
  assert.deepEqual(out.photos.c.people, ["p2"]); // p3 is p2
  assert.deepEqual(out.photos.d, { apple: 10, people: ["n1"], face: 0.02 }); // tagged by hand: a middling face
  const by = Object.fromEntries(out.people.map((x) => [x.id, x]));
  assert.deepEqual(by.p1, { id: "p1", name: "Mum", photos: 2, face: "p1" });
  assert.deepEqual(by.p2, { id: "p2", photos: 2, face: "p2" });
  assert.deepEqual(by.n1, { id: "n1", name: "Grandad", photos: 1, face: null });
  assert.equal(by.p3, undefined);
  assert.deepEqual(out.merged, { p3: "p2" });
  // The signals themselves are untouched
  assert.deepEqual(sig.photos.a.people, ["p1", "p2"]);
  // No edits: the same people, counted
  assert.deepEqual(withEdits(sig, null).people.map((x) => x.id).sort(), ["p1", "p2", "p3"]);
});

test("Merges follow a chain and never loop; new people get the next free id", () => {
  assert.equal(mergedInto({ a: "b", b: "c" }, "a"), "c");
  assert.equal(mergedInto({ a: "b", b: "a" }, "a"), "a");
  assert.equal(mergedInto({}, "a"), "a");
  assert.equal(newPerson({ made: ["n1", "n3"] }), "n2");
  assert.equal(newPerson(null, ["n1"]), "n2");
});

test("checkEdits refuses what isn't a fix", () => {
  assert.deepEqual(checkEdits({ names: { p1: "Mum" }, merged: { p2: "p1" }, not: { "photos/t/a.jpg": ["p1"] }, add: {}, made: ["n1"] }), []);
  for (const bad of [null, [], { names: { "P 1": "x" } }, { names: { p1: "x".repeat(61) } }, { names: { p1: "a\u0000b" } }, { merged: { p1: "p1" } },
    { not: { "../x": ["p1"] } }, { add: { "photos/t/a.jpg": "p1" } }, { made: ["N1"] }]) assert.ok(checkEdits(bad).length, JSON.stringify(bad));
});

test("Trip admins fix who is in which photo; the fixes change the best photos and survive new signals", async () => {
  const { as, MEDIA } = await setup();
  const bestNow = async () => Object.fromEntries((await as("viewer")("GET", "/api/trips")).body[0].photos.map((p) => [p.src, p.best]));
  const before = await bestNow();
  // a: nobody; b: p1. Trip counts p1 (bestOf.who). Tag p1 in a, and say b isn't them.
  const put = (who, edits) => as(who)("PUT", "/api/trips/walk/signals/edits", edits);
  for (const [who, status] of [["collab", 403], ["viewer", 403], ["stranger", 404]]) assert.equal((await put(who, { names: { p1: "Mum" } })).status, status, who);
  assert.equal((await put("owner", { names: { "bad id": "x" } })).status, 400);
  const r = await put("partner", { names: { p1: "Mum" }, add: { "photos/walk/a.jpg": ["p1"] }, not: { "photos/walk/b.jpg": ["p1"] } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.people, [{ id: "p1", name: "Mum", photos: 1, face: "p1" }]);
  assert.deepEqual(r.body.photos["photos/walk/a.jpg"].people, ["p1"]);
  assert.equal(r.body.photos["photos/walk/b.jpg"]?.people, undefined);
  assert.deepEqual(r.body.edits.names, { p1: "Mum" });
  // The trip's best photos follow: a now has Mum in it, b doesn't
  const after = await bestNow();
  assert.ok(after["photos/walk/a.jpg"] > before["photos/walk/a.jpg"]);
  assert.ok(after["photos/walk/b.jpg"] < before["photos/walk/b.jpg"]);
  // New signals from the Mac keep the fixes
  MEDIA.m.set("signals/walk.json", new TextEncoder().encode(JSON.stringify({ people: [{ id: "p1", photos: 5 }], photos: { "photos/walk/b.jpg": { people: ["p1"], face: 0.2 } } })));
  const again = (await as("owner")("GET", "/api/trips/walk/signals")).body;
  assert.equal(again.photos["photos/walk/b.jpg"]?.people, undefined);
  assert.equal(again.people[0].name, "Mum");
  // A merge: someone chosen to count before still counts as who they were merged into
  const m = await put("owner", { names: { p1: "Mum" }, merged: { p1: "n1" }, made: ["n1"], add: { "photos/walk/b.jpg": ["n1"] } });
  assert.equal(m.status, 200, JSON.stringify(m.body));
  assert.deepEqual(m.body.photos["photos/walk/b.jpg"].people, ["n1"]);
  assert.deepEqual(m.body.people.map((x) => [x.id, x.name, x.face]), [["n1", "Mum", "p1"]]); // their name and face come along
});

test("A trip with no signals can still have people tagged by hand", async () => {
  const { as, MEDIA } = await setup();
  MEDIA.m.delete("signals/walk.json");
  assert.deepEqual((await as("owner")("GET", "/api/trips/walk/signals")).body.people, []);
  const r = await as("owner")("PUT", "/api/trips/walk/signals/edits", { names: { n1: "Robin" }, made: ["n1"], add: { "photos/walk/b.jpg": ["n1"] } });
  assert.deepEqual(r.body.people, [{ id: "n1", name: "Robin", photos: 1, face: null }]);
});

test("Dismissed people aren't anyone: kept apart in each photo, not counted, and back again when brought back", () => {
  const sig = { people: [{ id: "p1", photos: 2 }, { id: "p2", photos: 4 }], photos: { a: { people: ["p1", "p2"], face: 0.1 }, b: { people: ["p2"], face: 0.2 } } };
  const out = withEdits(sig, { dismissed: ["p2"], min: 5 });
  assert.deepEqual(out.photos.a, { people: ["p1"], face: 0.1, dismissed: ["p2"] });
  assert.deepEqual(out.photos.b, { dismissed: ["p2"] }); // nobody left who counts, so no face points either
  assert.deepEqual(out.people.find((x) => x.id === "p2"), { id: "p2", photos: 2, face: "p2", dismissed: true });
  assert.equal(out.min, 5);
  assert.equal(withEdits(sig, null).min, 3);
  // Brought back: as before
  assert.deepEqual(withEdits(sig, { dismissed: [] }).photos.b, { people: ["p2"], face: 0.2 });
  // Validation
  assert.deepEqual(checkEdits({ dismissed: ["p2"], min: 4 }), []);
  for (const bad of [{ dismissed: "p2" }, { min: 0 }, { min: 51 }, { min: 2.5 }]) assert.ok(checkEdits(bad).length, JSON.stringify(bad));
});
