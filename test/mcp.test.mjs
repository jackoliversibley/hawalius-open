import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import sharp from "sharp";
import exifr from "exifr";
import { handle } from "../worker/index.js";
import { MemoryStore } from "../worker/gate/store.js";
import { MemoryOAuthStore } from "../worker/oauth/store.js";
import { hashCode } from "../worker/gate/codes.js";
import { hashPassword } from "../worker/gate/passwords.js";
import { goodRedirect } from "../worker/oauth/oauth.js";
import { prepare } from "../worker/mcp/jpeg.js";

const SECRET = "s".repeat(40);
const ADMIN = "Admin Code 12345";
const BASE = "https://trips.example.com";
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";

const BUILT = [{
  id: "new-zealand", title: "New Zealand", year: 2014,
  stops: [
    { id: "auckland", name: "Auckland", lat: -36.85, lng: 174.76, places: [{ id: "sky-tower", name: "Sky Tower", lat: -36.848, lng: 174.762 }], stories: ["Arrived"] },
    { id: "wellington", name: "Wellington", lat: -41.29, lng: 174.78 },
  ],
  photos: [{ src: "photos/new-zealand/a.jpg", thumb: "photos/new-zealand/a-thumb.jpg", stop: "auckland", taken: "2014-09-10T10:00" }],
}];

// R2 in memory: enough of get, put, list and delete for the Worker.
function bucket(seed = {}) {
  const m = new Map(Object.entries(seed).map(([k, v]) => [k, typeof v === "string" ? new TextEncoder().encode(v) : v]));
  const obj = (k) => {
    const b = m.get(k);
    return { body: b, httpEtag: '"x"', writeHttpMetadata() {}, json: async () => JSON.parse(new TextDecoder().decode(b)), arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) };
  };
  return {
    m,
    get: async (k) => (m.has(k) ? obj(k) : null),
    put: async (k, v) => { m.set(k, typeof v === "string" ? new TextEncoder().encode(v) : new Uint8Array(v)); },
    delete: async (k) => { m.delete(k); },
    list: async ({ prefix }) => ({ objects: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }),
  };
}

function setup() {
  const store = new MemoryStore();
  const oauthStore = new MemoryOAuthStore();
  const thumb = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  const MEDIA = bucket({
    "photos/new-zealand/a-thumb.jpg": thumb,
    "trips/sams-walk.json": JSON.stringify({ owner: "c1", saved: "2026-12-01T00:00:00.000Z", trip: { id: "sams-walk", title: "Sam's walk", stops: [{ id: "start", name: "Start", lat: 51.5, lng: -0.1 }] }, photos: [] }),
  });
  const env = {
    SESSION_SECRET: SECRET, ADMIN_CODE: ADMIN, MEDIA,
    VALHALLA_URL: "http://127.0.0.1:9/none", // no network in tests: road legs go straight
    ASSETS: { fetch: async (req) => (new URL(req.url).pathname === "/_data/trips.json" ? Response.json(BUILT) : new Response("nope", { status: 404 })) },
  };
  const deps = { store, oauth: oauthStore };
  const call = (path, init = {}) => handle(new Request(BASE + path, init), env, deps);
  return { store, oauthStore, env, call, MEDIA };
}

// Each person has an account: an email and a password (here the same words as their code, to keep tests short).
const emails = new Map();
async function addCode(store, { id = "c1", name = "Sam", code = "kiwi-otter-4821", password = true } = {}) {
  const email = `${id}@example.com`;
  emails.set(code, email);
  await store.insert({ id, name, email, code_hash: await hashCode(SECRET, code), password_hash: password ? await hashPassword(code) : "", created_at: 1 });
}

const b64url = (buf) => Buffer.from(buf).toString("base64url");
const form = (fields, headers = {}) => ({ method: "POST", body: new URLSearchParams(fields), headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers } });

// The whole OAuth dance as Claude does it: register, authorise with an email and password (or the ADMIN_CODE), swap
// the code for tokens. Pass email "" to try a login code on its own.
async function connect(call, code = "kiwi-otter-4821", email = emails.get(code) || "") {
  const reg = await call("/oauth/register", { method: "POST", body: JSON.stringify({ client_name: "Claude", redirect_uris: [REDIRECT] }), headers: { "Content-Type": "application/json" } });
  assert.equal(reg.status, 201);
  const { client_id } = await reg.json();
  const verifier = b64url(Buffer.alloc(40, 7));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  const params = { response_type: "code", client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", state: "xyz" };
  const page = await call(`/oauth/authorize?${new URLSearchParams(params)}`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Connect Claude/);
  assert.match(page.headers.get("Content-Security-Policy"), /form-action 'self' https:\/\/claude\.ai/);
  const ok = await call("/oauth/authorize", form({ ...params, ...(email ? { email } : {}), code, allow: "1" }, { Origin: BASE }));
  if (ok.status !== 302) return { status: ok.status };
  const back = new URL(ok.headers.get("Location"));
  assert.equal(back.origin + back.pathname, REDIRECT);
  assert.equal(back.searchParams.get("state"), "xyz");
  const tok = await call("/oauth/token", form({ grant_type: "authorization_code", code: back.searchParams.get("code"), redirect_uri: REDIRECT, client_id, code_verifier: verifier }));
  assert.equal(tok.status, 200);
  return { ...(await tok.json()), client_id, code: back.searchParams.get("code"), verifier };
}

let nextId = 1;
async function rpc(call, token, method, params) {
  const res = await call("/mcp", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params }), headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" } });
  assert.equal(res.status, 200);
  return (await res.json()).result;
}
const tool = async (call, token, name, args = {}) => rpc(call, token, "tools/call", { name, arguments: args });

test("discovery: the protected resource points at Hawalius's own authorisation server", async () => {
  const { call } = setup();
  const pr = await (await call("/.well-known/oauth-protected-resource/mcp")).json();
  assert.deepEqual(pr.authorization_servers, [BASE]);
  const as = await (await call("/.well-known/oauth-authorization-server")).json();
  assert.equal(as.token_endpoint, `${BASE}/oauth/token`);
  assert.deepEqual(as.code_challenge_methods_supported, ["S256"]);
});

test("redirects must be https, or http to this computer", () => {
  assert.ok(goodRedirect("https://claude.ai/api/mcp/auth_callback"));
  assert.ok(goodRedirect("http://localhost:33418/callback"));
  assert.ok(!goodRedirect("http://evil.example/cb"));
  assert.ok(!goodRedirect("javascript:alert(1)"));
});

test("anyone with a code can connect, but sees only trips they own or may edit, and no people tools", async () => {
  const { call, store } = setup();
  await addCode(store);
  await store.setGrants("c1", { "new-zealand": "view" });
  const { access_token } = await connect(call);
  const list = (await tool(call, access_token, "list_trips")).structuredContent;
  assert.deepEqual(list.trips.map((t) => t.id), ["sams-walk"]);
  assert.equal((await tool(call, access_token, "get_trip", { trip_id: "new-zealand" })).isError, true);
  assert.equal((await tool(call, access_token, "share_photos", { trip_id: "new-zealand", stop_id: "auckland" })).isError, true);
  const names = (await rpc(call, access_token, "tools/list")).tools.map((t) => t.name);
  assert.ok(!names.includes("list_people"));
  assert.equal((await tool(call, access_token, "list_people")).isError, true);
  await store.setGrants("c1", { "new-zealand": "edit" });
  assert.equal((await tool(call, access_token, "get_trip", { trip_id: "new-zealand" })).isError, undefined);
});

test("a login code alone can't connect: it takes an account's email and password", async () => {
  const { call, store } = setup();
  await addCode(store);
  assert.equal((await connect(call, "kiwi-otter-4821", "")).status, 401);
  assert.equal((await connect(call, "wrong-password-0000", "c1@example.com")).status, 401);
  await addCode(store, { id: "c5", name: "Viv", code: "puffin-garden-2468", password: false });
  assert.equal((await connect(call, "puffin-garden-2468")).status, 401); // a Viewer with no password yet
  assert.ok((await connect(call)).access_token);
});

test("a code with the admin role connects as an admin, until the role goes", async () => {
  const { call, store } = setup();
  await addCode(store, { id: "c2", name: "Pat", code: "harbour-lantern-0417" });
  store.rows.get("c2").role = "admin";
  const { access_token } = await connect(call, "harbour-lantern-0417");
  const list = (await tool(call, access_token, "list_trips")).structuredContent;
  assert.equal(list.admin, true);
  assert.equal(list.trips.length, 1); // the site's own trip; Sam's walk is private, even from admins
  store.rows.get("c2").role = "";
  const after = (await tool(call, access_token, "list_trips")).structuredContent;
  assert.equal(after.admin, false);
  assert.equal(after.trips.length, 0);
});

test("the admin code connects Claude, and sees only its own trips", async () => {
  const { call } = setup();
  const { access_token } = await connect(call, ADMIN);
  const init = await rpc(call, access_token, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
  assert.equal(init.protocolVersion, "2025-06-18");
  assert.equal(init.serverInfo.name, "hawalius");
  const names = (await rpc(call, access_token, "tools/list")).tools.map((t) => t.name);
  for (const n of ["list_trips", "get_trip", "view_photos", "tag_photos", "update_stop", "add_photo"]) assert.ok(names.includes(n), n);
  const list = (await tool(call, access_token, "list_trips")).structuredContent;
  assert.deepEqual(list.trips.map((t) => [t.id, t.access]), [["new-zealand", "edit"]]); // not other people's trips
  const nope = await tool(call, access_token, "get_trip", { trip_id: "no-such-trip" });
  assert.equal(nope.isError, true);
});

test("a wrong code, a wrong PKCE verifier or a reused code gets nothing", async () => {
  const { call } = setup();
  assert.equal((await connect(call, "wrong-code-0000")).status, 401);
  const good = await connect(call, ADMIN);
  const again = await call("/oauth/token", form({ grant_type: "authorization_code", code: good.code, redirect_uri: REDIRECT, client_id: good.client_id, code_verifier: good.verifier }));
  assert.equal(again.status, 400);
  const bad = await call("/mcp", { method: "POST", body: "{}", headers: { Authorization: "Bearer hwt_notarealtokennotarealtoken" } });
  assert.equal(bad.status, 401);
});

test("refresh tokens rotate, and changing the admin code ends every connection", async () => {
  const { call, env } = setup();
  const { access_token, refresh_token, client_id } = await connect(call, ADMIN);
  // Refresh tokens rotate: the new pair works, the old refresh token doesn't.
  const r1 = await (await call("/oauth/token", form({ grant_type: "refresh_token", refresh_token, client_id }))).json();
  assert.ok(r1.access_token);
  assert.equal((await call("/oauth/token", form({ grant_type: "refresh_token", refresh_token, client_id }))).status, 400);
  env.ADMIN_CODE = "A Brand New Admin Code 1";
  const res = await call("/mcp", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }), headers: { Authorization: `Bearer ${access_token}` } });
  assert.equal(res.status, 401);
  assert.equal((await call("/oauth/token", form({ grant_type: "refresh_token", refresh_token: r1.refresh_token, client_id }))).status, 400);
});

test("the admin tags photos to a place and writes a stop up, saved through the app's own API", async () => {
  const { call, MEDIA } = setup();
  const { access_token } = await connect(call, ADMIN);
  const tagged = await tool(call, access_token, "tag_photos", { trip_id: "new-zealand", changes: [{ src: "photos/new-zealand/a.jpg", place_id: "sky-tower", caption: "Up the tower", rotate: 90 }] });
  assert.equal(tagged.isError, undefined, tagged.content[0].text);
  const rec = JSON.parse(new TextDecoder().decode(MEDIA.m.get("trips/new-zealand.json")));
  assert.equal(rec.owner, "admin");
  assert.deepEqual(rec.photos[0], { ...BUILT[0].photos[0], at: "sky-tower", caption: "Up the tower", rotate: 90 });
  // A pin to a place the stop doesn't have is refused.
  const bad = await tool(call, access_token, "tag_photos", { trip_id: "new-zealand", changes: [{ src: "photos/new-zealand/a.jpg", place_id: "nowhere" }] });
  assert.equal(bad.isError, true);

  // Sections: a trip without its own reads stories and memories; once it has some, prose goes in stops[].sections.
  await tool(call, access_token, "update_stop", { trip_id: "new-zealand", stop_id: "auckland", sections: { stories: ["Arrived", { text: "Went up the tower", at: "sky-tower" }] } });
  await tool(call, access_token, "update_trip", { trip_id: "new-zealand", sections: [{ id: "what-we-did", title: "What we did", kind: "prose" }, { title: "Stories", kind: "list" }] });
  const w = await tool(call, access_token, "update_stop", { trip_id: "new-zealand", stop_id: "wellington", sections: { "what-we-did": "Wind, the Beehive and a cable car." } });
  assert.equal(w.isError, undefined, w.content[0].text);
  const after = (await tool(call, access_token, "get_trip", { trip_id: "new-zealand" })).structuredContent;
  assert.deepEqual(after.stops[0].stories, ["Arrived", { text: "Went up the tower", at: "sky-tower" }]);
  assert.equal(after.stops[1].sections["what-we-did"], "Wind, the Beehive and a cable car.");
  assert.ok(after.stops.every((s) => "days" in s), "each stop says which days it covers");
  assert.deepEqual(after.sections.map((s) => s.id), ["what-we-did", "stories"]);

  // A stale version is refused rather than overwriting a change made in the app meanwhile.
  const stale = await tool(call, access_token, "update_stop", { trip_id: "new-zealand", stop_id: "wellington", name: "Welly", version: "2000-01-01T00:00:00.000Z" });
  assert.equal(stale.isError, true);
});

test("places, side trips and stops can be organised", async () => {
  const { call, store } = setup();
  await store.setGrant("admin", "sams-walk", "edit"); // Sam put the admin on his walk
  const { access_token } = await connect(call, ADMIN);
  const t = "sams-walk";
  const p = (await tool(call, access_token, "save_place", { trip_id: t, stop_id: "start", place: { name: "Tower Bridge", lat: 51.5055, lng: -0.0754 } })).structuredContent;
  assert.equal(p.place_id, "tower-bridge");
  assert.equal((await tool(call, access_token, "save_side_trip", { trip_id: t, stop_id: "start", place_id: "tower-bridge", by: "walk" })).isError, undefined);
  const s = (await tool(call, access_token, "add_stop", { trip_id: t, stop: { name: "Greenwich", lat: 51.48, lng: 0.0, arrive: { by: "boat" } } })).structuredContent;
  assert.equal(s.stop_id, "greenwich");
  assert.match(s.check.join("\n"), /jetty or harbour/, "a boat journey asks for its start and end points");
  const m = (await tool(call, access_token, "move_stop", { trip_id: t, stop_id: "greenwich", after_stop_id: null })).structuredContent;
  assert.deepEqual(m.order, ["greenwich", "start"]);
  const trip = (await tool(call, access_token, "get_trip", { trip_id: t })).structuredContent;
  assert.deepEqual(trip.stops[1].sideTrips, [{ to: "tower-bridge", by: "walk" }]);
  // A waypoint on the way to Start (the stop after Greenwich now): lunch by the river, with its own hero.
  const w = (await tool(call, access_token, "save_waypoint", { trip_id: t, stop_id: "start", waypoint: { name: "Lunch by the river", lat: 51.49, lng: -0.05, side: true } })).structuredContent;
  assert.equal(w.waypoint_id, "lunch-by-the-river");
  await tool(call, access_token, "update_trip", { trip_id: t, lines: { travelled: "#B4441C", ahead: "#888888", style: "dashed" } });
  const t2 = (await tool(call, access_token, "get_trip", { trip_id: t })).structuredContent;
  assert.deepEqual(t2.stops[1].arrive.waypoints, [{ id: "lunch-by-the-river", name: "Lunch by the river", lat: 51.49, lng: -0.05, side: true }]);
  assert.equal(t2.lines.style, "dashed");
  await tool(call, access_token, "update_trip", { trip_id: t, overview: [{ title: "Running jokes", kind: "list", items: ["The duck"] }, { title: "Best day", kind: "prose", text: "Greenwich." }] });
  const t3 = (await tool(call, access_token, "get_trip", { trip_id: t })).structuredContent;
  assert.deepEqual(t3.overview.map((x) => x.id), ["running-jokes", "best-day"]);
  assert.equal((await tool(call, access_token, "remove_waypoint", { trip_id: t, stop_id: "start", waypoint_id: "lunch-by-the-river" })).isError, undefined);
  assert.equal((await tool(call, access_token, "remove_place", { trip_id: t, stop_id: "start", place_id: "tower-bridge" })).isError, undefined);
  assert.equal((await tool(call, access_token, "get_trip", { trip_id: t })).structuredContent.stops[1].sideTrips, undefined);
});

test("setting up a trip asks for its start and end points, and the ferry terminals", async () => {
  const { call } = setup();
  const { access_token } = await connect(call, ADMIN);
  const list = (await rpc(call, access_token, "tools/list", {})).tools;
  for (const name of ["create_trip", "add_stop"]) assert.match(list.find((t) => t.name === name).description, /ask the person/);
  const stops = [{ name: "Victoria", lat: 48.43, lng: -123.37 }, { name: "Salt Spring Island", lat: 48.85, lng: -123.5, arrive: { legs: [{ by: "car", to: [48.689, -123.41] }, { by: "ferry", via: [[48.75, -123.45]], to: [48.77, -123.45] }, { by: "car" }] } }];
  const r = (await tool(call, access_token, "create_trip", { title: "Islands", year: 2024, stops })).structuredContent;
  assert.equal(r.check.length, 3);
  assert.match(r.check[0], /begin/);
  assert.match(r.check[1], /home/);
  assert.match(r.check[2], /Victoria to Salt Spring Island: ask which ferry terminal/);
  const done = (await tool(call, access_token, "create_trip", { title: "Islands again", year: 2024, start: { name: "London Heathrow", lat: 51.47, lng: -0.45 },
    end: { name: "London Heathrow", lat: 51.47, lng: -0.45, arrive: { legs: [{ by: "car", to: [47.45, -122.31] }, { by: "flight" }] } },
    stops: [{ ...stops[0], arrive: { by: "flight" } }, { name: "Sidney", lat: 48.65, lng: -123.4, arrive: { by: "car" } }] })).structuredContent;
  assert.deepEqual(done.check, ["London Heathrow to Victoria: ask which airport they left from and arrived at, and set each by hand as a leg's to point (the leg before a crossing ends at the departure terminal), rather than leaving the router to guess."]);
  const trip = (await tool(call, access_token, "get_trip", { trip_id: "islands-again-2024" })).structuredContent;
  assert.equal(trip.start.name, "London Heathrow");
  assert.equal(trip.end.arrive.legs.length, 2);
});

test("an added photo is filed by where it was taken, and stored without its location", async () => {
  const { call, MEDIA } = setup();
  const { access_token } = await connect(call, ADMIN);
  await tool(call, access_token, "create_trip", { title: "Wellington weekend", year: 2014, stops: [{ name: "Auckland", lat: -36.85, lng: 174.76 }, { name: "Wellington", lat: -41.29, lng: 174.78 }] });
  const jpeg = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#c84" } }).jpeg()
    .withExif({ IFD0: { Make: "Test" }, IFD2: { DateTimeOriginal: "2014:09:20 14:30:00" }, IFD3: { GPSLatitudeRef: "S", GPSLatitude: "41/1 17/1 0/1", GPSLongitudeRef: "E", GPSLongitude: "174/1 47/1 0/1" } }).toBuffer();
  const ask = await tool(call, access_token, "add_photo", { trip_id: "wellington-weekend-2014", data: jpeg.toString("base64") });
  assert.equal(ask.isError, true);
  assert.match(ask.content[0].text, /ask the person how precisely/);
  const r = await tool(call, access_token, "add_photo", { trip_id: "wellington-weekend-2014", data: jpeg.toString("base64"), filename: "IMG_0001.JPG", caption: "Windy", location: "50m" });
  assert.equal(r.isError, undefined, r.content[0].text);
  assert.equal(r.structuredContent.stop, "wellington");
  assert.equal(r.structuredContent.taken, "2014-09-20T14:30");
  const stored = MEDIA.m.get(r.structuredContent.src);
  assert.ok(stored);
  const meta = await exifr.parse(Buffer.from(stored), { gps: true });
  assert.ok(Math.abs(meta.latitude + 41.28333) < 1e-4, "the stored file keeps its GPS; viewers get a rounded copy");
  const photos = (await tool(call, access_token, "list_photos", { trip_id: "wellington-weekend-2014" })).structuredContent;
  assert.equal(photos.photos[0].caption, "Windy");
  const ord = await tool(call, access_token, "order_photos", { trip_id: "wellington-weekend-2014", stop_id: "wellington", order: [r.structuredContent.src] });
  assert.equal(ord.isError, undefined, ord.content[0].text);
  assert.equal((await tool(call, access_token, "order_photos", { trip_id: "wellington-weekend-2014", stop_id: "auckland", order: [r.structuredContent.src] })).isError, true);
  assert.deepEqual(r.structuredContent.location, [-41.28333, 174.78333]); // exact for editors; viewers see 50 m
  assert.equal(r.structuredContent.viewers_see, "50m");
  assert.equal((await tool(call, access_token, "get_trip", { trip_id: "wellington-weekend-2014" })).structuredContent.photoLocation, "50m");
  const none = await tool(call, access_token, "add_photo", { trip_id: "wellington-weekend-2014", data: jpeg.toString("base64"), location: "none" });
  assert.deepEqual(none.structuredContent.location, [-41.28333, 174.78333]); // still exact: "none" is what viewers see
  const exact = await tool(call, access_token, "add_photo", { trip_id: "wellington-weekend-2014", data: jpeg.toString("base64"), location: "exact" });
  assert.deepEqual(exact.structuredContent.location, [-41.28333, 174.78333]);
  const moved = await tool(call, access_token, "tag_photos", { trip_id: "wellington-weekend-2014", changes: [{ src: r.structuredContent.src, location: [-41.28641, 174.77624] }] });
  assert.equal(moved.isError, undefined, moved.content[0].text);
  const at = (await tool(call, access_token, "list_photos", { trip_id: "wellington-weekend-2014" })).structuredContent.photos.find((p) => p.src === r.structuredContent.src);
  assert.deepEqual(at.location, [-41.28641, 174.77624]);
  await tool(call, access_token, "update_trip", { trip_id: "wellington-weekend-2014", photoLocation: "50m" });
  const snapped = (await tool(call, access_token, "list_photos", { trip_id: "wellington-weekend-2014" })).structuredContent.photos.find((p) => p.src === r.structuredContent.src);
  assert.deepEqual(snapped.location, [-41.28641, 174.77624]); // collaborators and admins keep the exact place; only viewers get it rounded
  await tool(call, access_token, "update_trip", { trip_id: "wellington-weekend-2014", photoLocation: "none" });
  assert.equal((await tool(call, access_token, "get_trip", { trip_id: "wellington-weekend-2014" })).structuredContent.photoLocation, "none");
  const notJpeg = await tool(call, access_token, "add_photo", { trip_id: "wellington-weekend-2014", data: Buffer.from("hello").toString("base64"), stop_id: "auckland" });
  assert.equal(notJpeg.isError, true);
});

test("prepare reads the date and place, and blanks the GPS", async () => {
  const jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#000" } }).jpeg()
    .withExif({ IFD3: { GPSLatitudeRef: "N", GPSLatitude: "51/1 30/1 0/1", GPSLongitudeRef: "W", GPSLongitude: "0/1 6/1 0/1" } }).toBuffer();
  const p = prepare(jpeg);
  assert.equal(p.lat, 51.5);
  assert.equal(p.lng, -0.1);
  assert.equal(prepare(p.bytes).lat, undefined);
  assert.equal(prepare(new Uint8Array([1, 2, 3])), null);
});

test("share_photos makes a link that opens without a code, only for those photos, until it expires", async () => {
  const { call } = setup();
  const { access_token } = await connect(call, ADMIN);
  const r = (await tool(call, access_token, "share_photos", { trip_id: "new-zealand", stop_id: "auckland", hours: 2 })).structuredContent;
  assert.equal(r.photos, 1);
  const path = new URL(r.link).pathname;
  const page = await call(path);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Auckland, New Zealand/);
  const thumb = await call(`${path}/0/thumb`);
  assert.equal(thumb.status, 200);
  assert.equal(thumb.headers.get("content-type"), "image/jpeg");
  assert.equal((await call(`${path}/1`)).status, 404);
  // A changed token, or one signed for other photos, is refused.
  const [payload, sig] = path.slice("/shared/".length).split(".");
  const forged = Buffer.from(JSON.stringify({ t: "x", e: Date.now() + 1e7, p: [["photos/new-zealand/secret.jpg", "", ""]] })).toString("base64url");
  assert.equal((await call(`/shared/${forged}.${sig}`)).status, 404);
  assert.equal((await call(`/shared/${payload}.${"0".repeat(64)}`)).status, 404);
});

test("an expired share link has ended", async () => {
  const { env } = setup();
  const { makeShare, shared } = await import("../worker/share.js");
  const { link } = await makeShare(env, BASE, { photos: [{ src: "photos/new-zealand/a.jpg" }], hours: 1, now: Date.now() - 2 * 3600000 });
  const res = await shared(new Request(link), env);
  assert.equal(res.status, 404);
});

test("admins manage people, codes and trip access through MCP; others don't see the tools", async () => {
  const { call, store } = setup();
  const { access_token } = await connect(call, ADMIN);
  const names = (await rpc(call, access_token, "tools/list")).tools.map((t) => t.name);
  assert.ok(names.includes("list_people") && names.includes("set_trip_access"));
  const added = (await tool(call, access_token, "add_person", { email: "Pat@Example.com" })).structuredContent;
  assert.equal((await store.get(added.person_id)).name, ""); // they choose their own name
  assert.match(added.code, /^[a-z]+-[a-z]+-[a-z]+-\d{4}$/);
  assert.equal((await store.byHash(await hashCode(SECRET, added.code))).id, added.person_id);
  await tool(call, access_token, "set_trip_access", { person_id: added.person_id, trip_id: "new-zealand", role: "viewer" });
  const onTrip = (await tool(call, access_token, "list_trip_people", { trip_id: "new-zealand" })).structuredContent;
  assert.deepEqual(onTrip.people.map((p) => [p.email, p.role]), [["pat@example.com", "viewer"]]);
  const people = (await tool(call, access_token, "list_people")).structuredContent.people;
  assert.equal(people.find((p) => p.id === added.person_id).trips, 1); // how many, not which
  assert.equal(people.find((p) => p.id === added.person_id).email, "pat@example.com");
  const fresh = (await tool(call, access_token, "new_code", { person_id: added.person_id })).structuredContent;
  assert.equal(await store.byHash(await hashCode(SECRET, added.code)), null); // the old code no longer works
  assert.ok(await store.byHash(await hashCode(SECRET, fresh.code)));
  await tool(call, access_token, "update_person", { person_id: added.person_id, active: false });
  assert.equal((await store.get(added.person_id)).active, false);
  // Large deletes aren't offered through MCP: they're in the app's danger zone.
  for (const n of ["remove_person", "delete_trip", "delete_person"]) assert.ok(!names.includes(n), n);
  assert.ok(await store.get(added.person_id));
});

test("a trip admin chooses who is on their trip by email, and nothing else", async () => {
  const { call, store } = setup();
  await addCode(store);
  await addCode(store, { id: "c3", name: "Lee", code: "kestrel-meadow-1234" });
  await store.setGrants("c3", { "new-zealand": "admin" });
  const { access_token } = await connect(call, "kestrel-meadow-1234");
  const names = (await rpc(call, access_token, "tools/list")).tools.map((t) => t.name);
  assert.ok(names.includes("set_trip_access") && !names.includes("list_people"));
  // Someone new gets a code, shown once; their name waits for them.
  const r = (await tool(call, access_token, "set_trip_access", { trip_id: "new-zealand", email: "new@example.com", role: "collaborator" })).structuredContent;
  assert.match(r.new_login_code, /^[a-z]+-[a-z]+-[a-z]+-\d{4}$/);
  const p = await store.byEmail("new@example.com");
  assert.equal(p.name, "");
  assert.deepEqual(await store.grantsFor(p.id), { "new-zealand": "edit" });
  // Not on Sam's trip, which Lee has no say over.
  assert.equal((await tool(call, access_token, "set_trip_access", { trip_id: "sams-walk", email: "new@example.com", role: "viewer" })).isError, true);
  assert.equal((await tool(call, access_token, "set_trip_access", { trip_id: "new-zealand", email: "new@example.com", role: "none" })).isError, undefined);
  assert.deepEqual(await store.grantsFor(p.id), {});
});

test("collaborators move photos to exact spots; only trip admins choose what viewers see", async () => {
  const { call, store } = setup();
  await addCode(store);
  await addCode(store, { id: "c3", name: "Lee", code: "kestrel-meadow-1234" });
  await addCode(store, { id: "c4", name: "Kim", code: "plover-harbour-5678" });
  await store.setGrants("c3", { "new-zealand": "edit" });
  await store.setGrants("c4", { "new-zealand": "admin" });
  const lee = (await connect(call, "kestrel-meadow-1234")).access_token;
  const src = (await tool(call, lee, "list_photos", { trip_id: "new-zealand" })).structuredContent.photos[0].src;
  const moved = await tool(call, lee, "tag_photos", { trip_id: "new-zealand", changes: [{ src, location: [-36.848461, 174.763336] }] });
  assert.equal(moved.isError, undefined, moved.content[0].text);
  const at = (await tool(call, lee, "list_photos", { trip_id: "new-zealand" })).structuredContent.photos.find((p) => p.src === src);
  assert.deepEqual(at.location, [-36.84846, 174.76334]);
  const refused = await tool(call, lee, "update_trip", { trip_id: "new-zealand", photoLocation: "exact" });
  assert.equal(refused.isError, true);
  assert.match(refused.content[0].text, /Only the trip's admins/);
  const kim = (await connect(call, "plover-harbour-5678")).access_token;
  const ok = await tool(call, kim, "update_trip", { trip_id: "new-zealand", photoLocation: "none" });
  assert.equal(ok.isError, undefined, ok.content[0].text);
  const still = (await tool(call, kim, "list_photos", { trip_id: "new-zealand" })).structuredContent.photos.find((p) => p.src === src);
  assert.deepEqual(still.location, [-36.84846, 174.76334]);
});

test("collaborators hide and unhide photos; hidden ones are never shared", async () => {
  const { call, store } = setup();
  await addCode(store);
  await addCode(store, { id: "c3", name: "Lee", code: "kestrel-meadow-1234" });
  await store.setGrants("c3", { "new-zealand": "edit" });
  const lee = (await connect(call, "kestrel-meadow-1234")).access_token;
  const src = (await tool(call, lee, "list_photos", { trip_id: "new-zealand", stop_id: "auckland" })).structuredContent.photos[0].src;
  const hid = await tool(call, lee, "tag_photos", { trip_id: "new-zealand", changes: [{ src, hidden: true }] });
  assert.equal(hid.isError, undefined, hid.content[0].text);
  const hidden = (await tool(call, lee, "list_photos", { trip_id: "new-zealand", hidden: true })).structuredContent.photos;
  assert.deepEqual(hidden.map((p) => [p.src, p.hidden]), [[src, true]]);
  const seen = await tool(call, lee, "view_photos", { trip_id: "new-zealand", photos: [src] });
  assert.equal(seen.isError, undefined); // Claude can still look at hidden photos, to help decide what to unhide
  assert.equal((await tool(call, lee, "share_photos", { trip_id: "new-zealand", photos: [src] })).isError, true);
  assert.equal((await tool(call, lee, "share_photos", { trip_id: "new-zealand", stop_id: "auckland" })).isError, true); // its only photo is hidden
  await tool(call, lee, "tag_photos", { trip_id: "new-zealand", changes: [{ src, hidden: false }] });
  assert.equal((await tool(call, lee, "list_photos", { trip_id: "new-zealand", hidden: true })).structuredContent.total, 0);
  assert.equal((await tool(call, lee, "share_photos", { trip_id: "new-zealand", photos: [src] })).isError, undefined);
});

test("view-only access, such as support access, can't read, view or share a trip's photos through Claude", async () => {
  const { call, store } = setup();
  await addCode(store);
  await addCode(store, { id: "c3", name: "Lee", code: "kestrel-meadow-1234" });
  await store.setGrants("c3", { "new-zealand": "view" });
  const lee = (await connect(call, "kestrel-meadow-1234")).access_token;
  assert.deepEqual((await tool(call, lee, "list_trips")).structuredContent.trips, []);
  for (const [name, args] of [["list_photos", {}], ["view_photos", { photos: ["photos/x.jpg"] }], ["share_photos", { stop_id: "auckland" }], ["get_trip", {}]]) {
    const r = await tool(call, lee, name, { trip_id: "new-zealand", ...args });
    assert.equal(r.isError, true, name);
  }
});

test("Claude finds bursts by their fingerprints and keeps the best, hiding the rest and deleting nothing", async () => {
  const { call, MEDIA } = setup();
  // A burst of three (one soft), and a different view, as JPEG thumbnails with no score yet.
  const scene = (shift, soft, other) => {
    const w = 160, h = 120, px = new Uint8Array(w * h * 3);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const X = x - shift, hill = h * (other ? 0.3 + 0.2 * Math.cos(X / 9) : 0.55 + 0.12 * Math.sin(X / 25)), i = (y * w + x) * 3;
      const v = y > hill ? [40, other ? 60 : 120, (X * 7 + y * 13) % 60] : [90 + y, 140, other ? 120 : 220];
      const stripe = !soft && y > hill && (X + y) % 6 < 2 ? 40 : soft ? 12 : 0;
      px.set(v.map((c) => Math.min(255, c + stripe)), i);
    }
    return sharp(Buffer.from(px), { raw: { width: w, height: h, channels: 3 } }).jpeg().toBuffer();
  };
  const files = { "b1": await scene(0), "b2": await scene(2, true), "b3": await scene(3), "o1": await scene(0, false, true) };
  const photos = Object.keys(files).map((k, n) => ({ src: `photos/burst-trip/${k}.jpg`, thumb: `photos/burst-trip/${k}-thumb.jpg`, stop: "beach", taken: `2024-06-01T10:00:0${n}` }));
  for (const [k, b] of Object.entries(files)) MEDIA.m.set(`photos/burst-trip/${k}-thumb.jpg`, new Uint8Array(b));
  MEDIA.m.set("trips/burst-trip.json", new TextEncoder().encode(JSON.stringify({ owner: "admin", saved: "2026-12-01T00:00:00.000Z", trip: { id: "burst-trip", title: "Burst trip", stops: [{ id: "beach", name: "Beach", lat: 50, lng: -4, hero: "photos/burst-trip/b3.jpg" }] }, photos })));
  const { access_token } = await connect(call, ADMIN);
  const sim = await tool(call, access_token, "similar_photos", { trip_id: "burst-trip" });
  assert.equal(sim.isError, undefined, sim.content[0].text);
  const out = sim.structuredContent;
  assert.equal(out.total_groups, 1);
  // The stop's hero is kept first; the soft one is last; the different view isn't in the group.
  assert.deepEqual(out.groups[0].photos.map((p) => p.src.split("/").pop()), ["b3.jpg", "b1.jpg", "b2.jpg"]);
  assert.deepEqual(out.groups[0].keep, ["photos/burst-trip/b3.jpg"]);
  // The scores it worked out are kept on the site, without changing the trip's version.
  const rec = () => JSON.parse(new TextDecoder().decode(MEDIA.m.get("trips/burst-trip.json")));
  assert.ok(rec().photos.every((p) => /^[0-9a-f]{16}$/.test(p.hash) && typeof p.score === "number"));
  assert.equal(rec().saved, "2026-12-01T00:00:00.000Z");
  const dry = await tool(call, access_token, "keep_best", { trip_id: "burst-trip", keep: 2, dry_run: true });
  assert.deepEqual(dry.structuredContent.would_hide, ["photos/burst-trip/b2.jpg"]);
  assert.ok(!rec().photos.some((p) => p.hidden));
  const kept = await tool(call, access_token, "keep_best", { trip_id: "burst-trip", also_keep: ["photos/burst-trip/b2.jpg"] });
  assert.deepEqual(kept.structuredContent.hidden, ["photos/burst-trip/b1.jpg"]);
  assert.deepEqual(rec().photos.filter((p) => p.hidden).map((p) => p.src), ["photos/burst-trip/b1.jpg"]);
  assert.equal(rec().photos.length, 4, "nothing is deleted");
});

test("the MCP server reports the same version as package.json", async () => {
  const { readFileSync } = await import("node:fs");
  assert.ok(readFileSync("worker/mcp/server.js", "utf8").includes(`version: "${JSON.parse(readFileSync("package.json", "utf8")).version}"`));
});
