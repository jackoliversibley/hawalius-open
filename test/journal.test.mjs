// The private journal (worker/journal.js): only Trip admins ever read it, "Only me" entries only their author, and
// being a site admin opens nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { api } from "../worker/index.js";
import { MemoryStore } from "../worker/gate/store.js";
import { cleanUp, markDeleted } from "../worker/cleanup.js";
import { deleteAuthor } from "../worker/journal.js";

const BASE = "https://trips.example.com";
const BUILT = [{ id: "new-zealand", title: "New Zealand", stops: [{ id: "auckland", name: "Auckland", lat: -36.85, lng: 174.76, places: [{ id: "sky-tower", name: "Sky Tower", lat: -36.848, lng: 174.762 }] }] }];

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
  owner: { id: "p-owner", name: "Robin" },        // made the trip: its first Trip admin
  partner: { id: "p-partner", name: "Sam" },     // granted Trip admin
  collab: { id: "p-collab", name: "Alex" },      // Collaborator
  viewer: { id: "p-viewer", name: "Gran" },      // Viewer
  site: { id: "p-site", name: "Site admin", admin: true }, // a site admin who isn't on the trip
  shared: { id: "p-shared", name: "Shared", shared: true }, // a shared code on the trip
  stranger: { id: "p-stranger", name: "Nobody" },
  builtInAdmin: { id: "admin", name: "Admin", admin: true }, // the site's admin code
};

async function setup() {
  const store = new MemoryStore();
  for (const p of Object.values(PEOPLE)) store.rows.set(p.id, { id: p.id, name: p.name, active: 1, shared: p.shared ? 1 : 0 });
  await store.setGrant("p-partner", "road-trip", "admin");
  await store.setGrant("p-collab", "road-trip", "edit");
  await store.setGrant("p-viewer", "road-trip", "view");
  await store.setGrant("p-shared", "road-trip", "view");
  const MEDIA = bucket({
    "trips/road-trip.json": JSON.stringify({ owner: "p-owner", trip: { id: "road-trip", title: "Road trip", stops: [
      { id: "tekapo", name: "Tekapo", lat: -44, lng: 170.5, places: [{ id: "church", name: "Church", lat: -44.01, lng: 170.48 }], arrive: { by: "car", waypoints: [{ id: "lunch", name: "Lunch", lat: -44.2, lng: 170.2 }] } },
    ] }, photos: [] }),
  });
  const env = { MEDIA, ASSETS: { fetch: async (req) => (new URL(req.url).pathname === "/_data/trips.json" ? Response.json(BUILT) : new Response("nope", { status: 404 })) } };
  const deps = { store };
  const as = (who) => async (method, path, body, headers = {}) => {
    const init = { method, headers };
    if (body !== undefined) init.body = body instanceof Uint8Array ? body : JSON.stringify(body);
    if (body !== undefined && !(body instanceof Uint8Array)) init.headers = { "content-type": "application/json", ...headers };
    const req = new Request(BASE + path, init);
    const res = await api(req, env, new URL(req.url), PEOPLE[who], deps);
    const type = res.headers.get("content-type") || "";
    return { status: res.status, body: type.includes("json") ? await res.json() : new Uint8Array(await res.arrayBuffer()), headers: res.headers };
  };
  return { env, store, MEDIA, as };
}

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0xff, 0xd9]);

test("Only me is the default, and nobody else ever reads it: not Trip admins, site admins, collaborators or viewers", async () => {
  const { as } = await setup();
  const w = await as("owner")("POST", "/api/journal/road-trip", { text: "Feeling tired today", at: { stop: "tekapo" } });
  assert.equal(w.status, 201);
  assert.equal(w.body.entry.visibility, "me");
  assert.equal(w.body.entry.mine, true);
  const own = await as("owner")("GET", "/api/journal/road-trip");
  assert.equal(own.body.entries.length, 1);
  const partner = await as("partner")("GET", "/api/journal/road-trip");
  assert.equal(partner.status, 200);
  assert.deepEqual(partner.body.entries, []);
  assert.equal((await as("partner")("GET", `/api/journal/road-trip/${w.body.entry.id}`)).status, 404);
  for (const who of ["collab", "viewer", "site", "shared", "stranger", "builtInAdmin"]) { // site admins too
    assert.equal((await as(who)("GET", "/api/journal/road-trip")).status, 404, who);
    assert.equal((await as(who)("GET", `/api/journal/road-trip/${w.body.entry.id}`)).status, 404, who);
    assert.deepEqual((await as(who)("GET", "/api/journal")).body.entries, [], who);
  }
});

test("Trip admins share entries marked for Trip admins; nobody else gets them", async () => {
  const { as } = await setup();
  const w = await as("partner")("POST", "/api/journal/road-trip", { title: "The church", text: "Stars over the lake", visibility: "admins", at: { stop: "tekapo", place: "church" }, date: "2014-09-20" });
  assert.equal(w.status, 201);
  const owner = await as("owner")("GET", "/api/journal/road-trip");
  assert.equal(owner.body.entries.length, 1);
  assert.equal(owner.body.entries[0].mine, false);
  assert.equal(owner.body.entries[0].authorName, "Sam");
  for (const who of ["collab", "viewer", "site", "shared", "stranger"]) assert.equal((await as(who)("GET", "/api/journal/road-trip")).status, 404, who);
  // Only its author changes or deletes it.
  assert.equal((await as("owner")("PUT", `/api/journal/road-trip/${w.body.entry.id}`, { text: "edited" })).status, 403);
  assert.equal((await as("owner")("DELETE", `/api/journal/road-trip/${w.body.entry.id}`)).status, 403);
  const moved = await as("partner")("PUT", `/api/journal/road-trip/${w.body.entry.id}`, { visibility: "me" });
  assert.equal(moved.status, 200);
  assert.deepEqual((await as("owner")("GET", "/api/journal/road-trip")).body.entries, []);
});

test("trip data never carries the journal, and saving the trip leaves it alone", async () => {
  const { as, MEDIA } = await setup();
  await as("owner")("POST", "/api/journal/road-trip", { text: "secret", visibility: "admins" });
  for (const who of ["owner", "collab", "viewer"]) {
    const list = await as(who)("GET", "/api/trips");
    assert.doesNotMatch(JSON.stringify(list.body), /secret/, who);
  }
  const rec = JSON.parse(new TextDecoder().decode(MEDIA.m.get("trips/road-trip.json")));
  assert.equal((await as("collab")("PUT", "/api/trips/road-trip", { trip: rec.trip, photos: [] })).status, 200);
  assert.equal((await as("owner")("GET", "/api/journal/road-trip")).body.entries.length, 1);
});

test("only Trip admins can write, and only to real stops, places and waypoints", async () => {
  const { as } = await setup();
  for (const who of ["collab", "viewer", "site", "shared", "stranger"]) assert.equal((await as(who)("POST", "/api/journal/road-trip", { text: "x" })).status, who === "shared" ? 403 : 404, who);
  const ok = (body) => as("owner")("POST", "/api/journal/road-trip", body);
  assert.equal((await ok({ text: "x", at: { stop: "tekapo", place: "lunch" } })).status, 201); // a waypoint
  assert.equal((await ok({ text: "x", at: { stop: "nowhere" } })).status, 400);
  assert.equal((await ok({ text: "x", at: { stop: "tekapo", place: "nope" } })).status, 400);
  assert.equal((await ok({ text: "x", visibility: "everyone" })).status, 400);
  assert.equal((await ok({ text: "x", date: "20 Sept" })).status, 400);
  assert.equal((await ok({ text: "" })).status, 400);
  assert.equal((await ok({ text: "x".repeat(20001) })).status, 400);
});

test("site admins: built-in trips are theirs, but a 24-hour support grant never opens a journal", async () => {
  const { as, store } = await setup();
  assert.equal((await as("builtInAdmin")("POST", "/api/journal/new-zealand", { text: "Kia ora", visibility: "admins" })).status, 201);
  assert.equal((await as("builtInAdmin")("POST", "/api/journal/new-zealand", { text: "Just mine" })).status, 201);
  assert.deepEqual((await as("site")("GET", "/api/journal/new-zealand")).body.entries.map((e) => e.text), ["Kia ora"]);
  await as("partner")("POST", "/api/journal/road-trip", { text: "family", visibility: "admins" });
  await store.allowSupport("road-trip", "p-owner", Date.now(), Date.now() + 864e5, "help");
  assert.equal((await as("site")("GET", "/api/trips")).body.some((t) => t.id === "road-trip"), true); // they can view the trip
  assert.equal((await as("site")("GET", "/api/journal/road-trip")).status, 404); // but never its journal
  assert.deepEqual((await as("site")("GET", "/api/journal")).body.trips.map((t) => t.id), ["new-zealand"]);
});

test("journal photos are served only to whoever may read the entry, never from /photos/", async () => {
  const { as, MEDIA } = await setup();
  const e = (await as("owner")("POST", "/api/journal/road-trip", { text: "Picnic", withPhotos: true })).body.entry;
  assert.equal((await as("owner")("PUT", `/api/journal/road-trip/${e.id}/photos/picnic.jpg`, JPEG, { "content-type": "image/jpeg" })).status, 200);
  assert.ok(MEDIA.m.has(`journal/road-trip/${e.id}/picnic.jpg`));
  const got = await as("owner")("GET", `/api/journal/road-trip/${e.id}/photos/picnic.jpg`);
  assert.equal(got.status, 200);
  assert.equal(got.headers.get("cache-control"), "private, no-store");
  assert.deepEqual([...got.body], [...JPEG]);
  assert.equal((await as("partner")("GET", `/api/journal/road-trip/${e.id}/photos/picnic.jpg`)).status, 404);
  assert.equal((await as("collab")("GET", `/api/journal/road-trip/${e.id}/photos/picnic.jpg`)).status, 404);
  const listed = (await as("owner")("GET", "/api/journal/road-trip")).body.entries[0];
  assert.deepEqual(listed.photos, [{ name: "picnic.jpg", src: `api/journal/road-trip/${e.id}/photos/picnic.jpg` }]);
  // Taking a photo off the entry deletes it.
  await as("owner")("PUT", `/api/journal/road-trip/${e.id}`, { photos: [] });
  assert.ok(!MEDIA.m.has(`journal/road-trip/${e.id}/picnic.jpg`));
});

test("the Journal page lists every readable entry across trips, newest first", async () => {
  const { as } = await setup();
  await as("builtInAdmin")("POST", "/api/journal/new-zealand", { text: "older", date: "2014-01-01" });
  await as("builtInAdmin")("POST", "/api/journal/new-zealand", { text: "newer", date: "2015-01-01" });
  const all = await as("builtInAdmin")("GET", "/api/journal");
  assert.deepEqual(all.body.entries.map((e) => e.text), ["newer", "older"]);
  assert.deepEqual(all.body.trips, [{ id: "new-zealand", title: "New Zealand" }]);
});

test("deleting an entry, a trip or an account deletes the journal with it", async () => {
  const { as, env, MEDIA } = await setup();
  const mine = (await as("owner")("POST", "/api/journal/road-trip", { text: "a", withPhotos: true })).body.entry;
  await as("owner")("PUT", `/api/journal/road-trip/${mine.id}/photos/a.jpg`, JPEG, { "content-type": "image/jpeg" });
  assert.equal((await as("owner")("DELETE", `/api/journal/road-trip/${mine.id}`)).status, 200);
  assert.ok(![...MEDIA.m.keys()].some((k) => k.includes(mine.id)));

  await as("partner")("POST", "/api/journal/road-trip", { text: "b" });
  await as("owner")("POST", "/api/journal/road-trip", { text: "c" });
  await deleteAuthor(env, "p-partner");
  assert.deepEqual((await as("owner")("GET", "/api/journal/road-trip")).body.entries.map((e) => e.text), ["c"]);

  assert.equal((await as("owner")("DELETE", "/api/trips/road-trip")).status, 200);
  await markDeleted(env, "road-trip", 0);
  await cleanUp(env, 10 * 864e5);
  assert.ok(![...MEDIA.m.keys()].some((k) => k.startsWith("journal/")));
});

test("MCP journal tools: voice notes land as private entries, matched to places by name", async () => {
  const { context } = await import("../worker/mcp/tools.js");
  const { JOURNAL_TOOLS, whereOf } = await import("../worker/mcp/journal-tools.js");
  const { builtIn, record } = await import("../worker/index.js");
  const { tripAccess } = await import("../worker/gate/access.js");
  const { env, store } = await setup();
  const tool = (name) => JOURNAL_TOOLS.find((t) => t.name === name);
  const ctx = (who) => context({ request: new Request(BASE + "/mcp", { method: "POST" }), env, user: PEOPLE[who], deps: { store }, app: { api, builtIn, record, tripAccess } });

  const added = await tool("add_journal_entry").run(ctx("owner"), { trip_id: "road-trip", near: "church", text: "We sat in the church and it was silent.", date: "2014-09-20" });
  assert.deepEqual(added.saved.where, { stop: "tekapo", place: "church" });
  assert.equal(added.saved.visibility, "me");
  const more = await tool("update_journal_entry").run(ctx("owner"), { trip_id: "road-trip", entry_id: added.saved.id, append: "Then it snowed." });
  assert.equal(more.saved.text, "We sat in the church and it was silent.\n\nThen it snowed.");
  assert.deepEqual((await tool("list_journal").run(ctx("partner"), { trip_id: "road-trip" })).entries, []);
  await assert.rejects(tool("add_journal_entry").run(ctx("collab"), { trip_id: "road-trip", text: "x" }), /Trip admins/);
  await assert.rejects(tool("list_journal").run(ctx("site"), { trip_id: "road-trip" }), /No trip|Trip admins/);
  assert.throws(() => whereOf({ stops: [{ id: "a", name: "Lake Tekapo" }, { id: "b", name: "Tekapo village" }] }, { near: "tekapo" }), /could be/);
  assert.deepEqual(whereOf({ stops: [{ id: "a", name: "Lake Tekapo" }] }, { near: "Lake Tekapo" }), { stop: "a" });
});
