import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { handle } from "../worker/index.js";
import { safeNext, networkKey, BRAKE, codesPaused } from "../worker/gate/gate.js";
import { MemoryStore } from "../worker/gate/store.js";
import { tripAccess } from "../worker/gate/access.js";
import { hashCode, normalise, generateCode } from "../worker/gate/codes.js";
import { readSession, makeSession } from "../worker/gate/session.js";
import { stampFor } from "../worker/gate/gate.js";
import { TERMS_VERSION } from "../worker/gate/legal.js";

const SECRET = "s".repeat(40);
const ADMIN = "Admin Code 12345";
const BASE = "https://trips.example.com";

function setup(extra = {}) {
  const store = new MemoryStore();
  const seen = { origin: [], assets: [] };
  const env = {
    SESSION_SECRET: SECRET,
    ADMIN_CODE: ADMIN,
    ASSETS: { fetch: async (req) => {
      const path = new URL(req.url).pathname;
      if (path === "/_data/trips.json") return Response.json([{ id: "new-zealand", title: "New Zealand" }, { id: "se-asia", title: "SE Asia" }]);
      seen.assets.push(path);
      return new Response("asset", { headers: { "Cache-Control": "public, max-age=3600" } });
    } },
    MEDIA: {
      list: async () => ({ objects: [{ key: "trips/sams-walk.json" }] }),
      get: async (key) => (key === "trips/sams-walk.json" ? { json: async () => ({ owner: "c1", trip: { id: "sams-walk", title: "Sam's walk" } }) } : null),
    },
    ...extra,
  };
  const deps = { store, origin: async (req) => { seen.origin.push(req); return new Response("origin"); } };
  // As the app asks for them: Login codes, My profile and People come back as the pop-up's contents (X-Hw-Part).
  const call = (path, init = {}) => { const r = new Request(BASE + path, init); if (!r.headers.has("X-Hw-Part")) r.headers.set("X-Hw-Part", "1"); return handle(r, env, deps); };
  return { store, env, call, seen };
}

const post = (fields, cookie = "") => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return { method: "POST", body, headers: { Origin: BASE, "Content-Type": "application/x-www-form-urlencoded", ...(cookie ? { Cookie: cookie } : {}) } };
};
const cookieOf = (res) => (res.headers.get("Set-Cookie") || "").split(";")[0];
const html = { Accept: "text/html" };
const PW = "correct horse battery staple";
// Anyone who can change trips sets a password the first time they use their code (passwords.js).
const setPassword = (call, cookie, password = PW) => call("/welcome", post({ password, password2: password }, cookie));

async function addCode(store, { id = "c1", name = "Sam", code = "kiwi-otter-4821", active = true } = {}) {
  await store.insert({ id, name, code_hash: await hashCode(SECRET, code), created_at: 1, terms_version: TERMS_VERSION });
  if (!active) await store.update(id, { name, active: false });
}

test("signed out, the front page is the login code box", async () => {
  const { call, seen } = setup();
  const res = await call("/", { headers: html });
  assert.equal(res.status, 200);
  const page = await res.text();
  assert.match(page, /<h1 class="ui-large-title">Sign in<\/h1>/);
  assert.deepEqual(seen.assets, []);
  assert.match(res.headers.get("Content-Security-Policy"), /default-src 'none'/);
});

test("nothing of the app is served before a code: pages redirect, files and the API refuse", async () => {
  const { call, seen } = setup();
  assert.equal((await call("/assets/app.css", { headers: html })).headers.get("Location"), "/?next=%2Fassets%2Fapp.css");
  assert.equal((await call("/photos/nz/a.jpg")).status, 401);
  assert.equal((await call("/api/trips")).status, 401);
  assert.deepEqual(seen.assets, []);
  assert.equal((await call("/_gate/gate.css")).status, 200); // the login page's own styles are open
});

test("/mcp is behind a token", async () => {
  const { call, seen } = setup();
  const res = await call("/mcp", { method: "POST", body: "{}" });
  assert.equal(res.status, 401);
  assert.match(res.headers.get("WWW-Authenticate"), /resource_metadata="https:\/\/trips\.example\.com\/\.well-known\/oauth-protected-resource\/mcp"/);
  const meta = await (await call("/.well-known/oauth-protected-resource")).json();
  assert.equal(meta.resource, "https://trips.example.com/mcp");
  assert.deepEqual(seen.origin, []);
});

test("a code signs in, opens the app, and is that person's user id", async () => {
  const { call, store, seen } = setup();
  await addCode(store, { id: "v1" }); // a Viewer: codes are enough
  const res = await call("/", post({ code: "KIWI OTTER 4821" }));
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("Location"), "/");
  assert.match(res.headers.get("Set-Cookie"), /HttpOnly; Secure; SameSite=Lax/);
  const cookie = cookieOf(res);
  const app = await call("/", { headers: { ...html, Cookie: cookie } });
  assert.equal(await app.text(), "asset");
  assert.equal(app.headers.get("Cache-Control"), "private, no-cache");
  const me = await (await call("/api/me", { headers: { Cookie: cookie } })).json();
  assert.deepEqual(me, { user: "v1", name: "Sam", email: "", admin: false, shared: false });
  assert.equal((await store.get("v1")).uses, 1);
  assert.deepEqual(seen.assets, ["/"]);
});

test("twin codes sign in as one account; each keeps its own row", async () => {
  const { call, store } = setup();
  await addCode(store, { id: "v1" });
  await addCode(store, { id: "v2", name: "Sam on the laptop", code: "tui-weka-7310" });
  store.rows.get("v2").person = "v1"; // migrations/0011: login_codes.person
  const cookie = cookieOf(await call("/", post({ code: "tui weka 7310" })));
  const me = await (await call("/api/me", { headers: { Cookie: cookie } })).json();
  assert.equal(me.user, "v1");
  assert.equal(me.name, "Sam on the laptop");
  assert.equal((await store.get("v2")).uses, 1);
  assert.equal((await store.get("v1")).uses || 0, 0);
});

test("a wrong or turned-off code is refused", async () => {
  const { call, store } = setup();
  await addCode(store, { active: false });
  for (const code of ["kiwi-otter-4821", "nope", ""]) {
    const res = await call("/", post({ code }));
    assert.equal(res.status, 401);
    assert.match(await res.text(), /didn&#39;t work/);
  }
});

test("the rate limit is checked before any code", async () => {
  const keys = [];
  const { call } = setup({ LOGIN_LIMIT: { limit: async ({ key }) => { keys.push(key); return { success: false }; } } });
  const init = post({ code: ADMIN });
  init.headers["CF-Connecting-IP"] = "2001:db8:1:2:3:4:5:6";
  assert.equal((await call("/", init)).status, 429);
  assert.deepEqual(keys, ["2001:db8:1:2::/64"]);
});

test("a form posted from another site is refused", async () => {
  const { call } = setup();
  const init = post({ code: ADMIN });
  init.headers.Origin = "https://evil.example";
  assert.equal((await call("/", init)).status, 400);
});

test("the admin code opens Login codes and sees every trip; a user code cannot", async () => {
  const { call, store } = setup();
  await addCode(store);
  const admin = cookieOf(await call("/", post({ code: "admin code 12345" })));
  assert.match(await (await call("/admin", { headers: { Cookie: admin } })).text(), /Sam/);
  assert.deepEqual(await (await call("/api/me", { headers: { Cookie: admin } })).json(), { user: "admin", name: "Admin", email: "", admin: true, shared: false });
  const user = cookieOf(await call("/", post({ code: "kiwi-otter-4821" })));
  assert.equal((await call("/admin", { headers: { Cookie: user } })).headers.get("Location"), "/");
  assert.equal((await call("/admin")).headers.get("Location"), "/?next=%2Fadmin");
  // signing in from there goes back to it
  assert.equal((await call("/", post({ code: ADMIN, next: "/admin" }))).headers.get("Location"), "/admin");
});

test("the sign-in page has no Admin box any more; a host's ADMIN_CODE still works where it is set", async () => {
  const { call } = setup();
  const page = await (await call("/", { headers: html })).text();
  assert.doesNotMatch(page, /name="admin" type="checkbox"|admin_code/);
  const res = await call("/", post({ admin: "1", admin_code: ADMIN, code: "" }));
  assert.equal(res.status, 303);
  const env0 = { SESSION_SECRET: SECRET, ADMIN_CODE: ADMIN };
  assert.equal((await readSession(SECRET, cookieOf(res), Date.now(), () => stampFor(env0, "admin"))).who, "admin");
  // A new ADMIN_CODE ends the admin's sessions.
  assert.equal(await readSession(SECRET, cookieOf(res), Date.now(), () => stampFor({ ...env0, ADMIN_CODE: "Another Admin Code 99" }, "admin")), null);
  // with the box ticked, only the password field counts
  assert.equal((await call("/", post({ admin: "1", admin_code: "", code: ADMIN }))).status, 401);
});

test("the admin chooses which trips each code can see or edit", async () => {
  const { call, store, env } = setup();
  await addCode(store);
  await addCode(store, { id: "c2", name: "Mum", code: "harbour-lantern-77" });
  const admin = cookieOf(await call("/", post({ code: ADMIN })));
  const page = await (await call("/admin/c/c2", { headers: { Cookie: admin } })).text();
  assert.match(page, /Trips Mum can see/);
  // Site admins only see the trips that come with the site (and trips they're on): Sam's walk is private.
  for (const t of ["new-zealand", "se-asia"]) assert.match(page, new RegExp(`name="trip:${t}" value="edit"`));
  assert.doesNotMatch(page, /sams-walk/);
  assert.match(await (await call("/admin/c/c1", { headers: { Cookie: admin } })).text(), /Also on 1 trip you can't see/);

  await store.setGrant("c2", "sams-walk", "edit"); // Sam put Mum on his walk
  await call("/admin/c/c2", post({ name: "Mum", active: "1", "trip:new-zealand": "view", "trip:sams-walk": "", "trip:se-asia": "", "trip:made-up": "edit" }, admin));
  assert.deepEqual(await store.grantsFor("c2"), { "new-zealand": "view", "sams-walk": "edit" }); // the admin can't change a trip they can't see
  assert.match(await (await call("/admin/c/c2", { headers: { Cookie: admin } })).text(), /name="trip:new-zealand" value="view" checked/);

  const mum = await tripAccess(env, { id: "c2", admin: false }, { store });
  assert.equal(mum("new-zealand", "admin"), "view");
  assert.equal(mum("sams-walk", "c1"), "edit");
  assert.equal(mum("se-asia", "admin"), null);
  const sam = await tripAccess(env, { id: "c1", admin: false }, { store });
  assert.equal(sam("sams-walk", "c1"), "edit");
  assert.equal(sam("new-zealand", "admin"), null);
  assert.equal((await tripAccess(env, { id: "admin", admin: true }, { store }))("anything", "c1"), null); // not without permission
  assert.equal((await tripAccess(env, { id: "admin", admin: true }, { store }))("new-zealand", "admin"), "edit");
  assert.equal((await tripAccess(env, null, { store }))("new-zealand", "admin"), null);

  await store.remove("c2");
  assert.deepEqual(await store.grantsFor("c2"), {});
});

test("built-in trip data is never served to a browser", async () => {
  const { call, store } = setup();
  await addCode(store);
  const user = cookieOf(await call("/", post({ code: "kiwi-otter-4821" })));
  assert.equal((await call("/_data/trips.json", { headers: { Cookie: user } })).status, 404);
});

test("a short admin code is never accepted", async () => {
  const { call } = setup({ ADMIN_CODE: "short" });
  assert.equal((await call("/", post({ code: "short" }))).status, 401);
});

test("the admin creates a code, sees it once, and it works", async () => {
  const { call, store } = setup();
  const admin = cookieOf(await call("/", post({ code: ADMIN })));
  const form = await (await call("/admin/new", { headers: { Cookie: admin } })).text();
  assert.match(form, /name="code" value="[a-z]+-[a-z]+-[a-z]+-\d{4}"/);
  const res = await call("/admin/new", post({ email: "mum@example.com", code: "Harbour Lantern 77" }, admin));
  assert.equal(res.status, 201);
  assert.match(await res.text(), /Harbour Lantern 77/);
  const [row] = await store.list();
  assert.ok(!JSON.stringify(row).includes("Harbour"), "the code itself is not stored");
  assert.equal((await call("/", post({ code: "harbour-lantern-77" }))).status, 303);
  assert.equal((await call("/admin/new", post({ email: "b@example.com", code: "harbourlantern77" }, admin))).status, 400);
  assert.equal((await call("/admin/new", post({ email: "c@example.com", code: ADMIN }, admin))).status, 400);
  assert.equal((await call("/admin/new", post({ email: "d@example.com", code: "short" }, admin))).status, 400);
  assert.equal((await call("/admin/new", post({ name: "No email", code: "harbour-lantern-99" }, admin))).status, 400);
});

test("turning a code off signs its user out at once; a new code replaces the old", async () => {
  const { call, store } = setup();
  await addCode(store);
  const admin = cookieOf(await call("/", post({ code: ADMIN })));
  const user = cookieOf(await call("/", post({ code: "kiwi-otter-4821" })));
  assert.equal((await call("/api/me", { headers: { Cookie: user } })).status, 200);
  await call("/admin/c/c1", post({ name: "Sam" }, admin)); // Code works unticked
  assert.equal((await call("/api/me", { headers: { Cookie: user } })).status, 401);
  await call("/admin/c/c1", post({ name: "Sam", active: "1" }, admin));
  const page = await (await call("/admin/c/c1/new-code", post({}, admin))).text();
  const code = page.match(/<p class="hw-code">([^<]+)<\/p>/)[1];
  assert.equal((await call("/", post({ code: "kiwi-otter-4821" }))).status, 401);
  assert.equal((await call("/", post({ code }))).status, 303);
});

test("admins can't delete people; a person deletes their own account and trips from the Danger zone", async () => {
  const { call, store, env } = setup();
  const gone = [];
  env.MEDIA.list = async ({ prefix }) => ({ objects: prefix === "trips/" ? [{ key: "trips/sams-walk.json" }] : prefix === "photos/sams-walk/" ? [{ key: "photos/sams-walk/a.jpg" }] : prefix === "people/c1/" ? [{ key: "people/c1/countries.json" }] : [] });
  env.MEDIA.delete = async (k) => { gone.push(k); };
  await addCode(store);
  const admin = cookieOf(await call("/", post({ code: ADMIN })));
  assert.doesNotMatch(await (await call("/admin/c/c1", { headers: { Cookie: admin } })).text(), /Danger zone/);
  assert.equal((await call("/admin/c/c1/delete", post({ confirm: "Sam" }, admin))).status, 404);
  assert.ok(await store.get("c1"));

  const sam = cookieOf(await call("/", post({ code: "kiwi-otter-4821" })));
  assert.match(await (await call("/account", { headers: { ...html, Cookie: sam } })).text(), /Danger zone/);
  const wrong = await call("/account/delete", post({ confirm: "Sa" }, sam));
  assert.equal(wrong.status, 400);
  assert.ok(await store.get("c1"));
  const done = await call("/account/delete", post({ confirm: " sam " }, sam));
  assert.equal(done.status, 200);
  assert.match(done.headers.get("Set-Cookie"), /Max-Age=0/);
  assert.equal(await store.get("c1"), null);
  assert.deepEqual(gone, [["photos/sams-walk/a.jpg"], "trips/sams-walk.json", ["people/c1/countries.json"]]);
  // The owner's ADMIN_CODE has no account to delete.
  assert.equal((await call("/account", { headers: { ...html, Cookie: admin } })).headers.get("Location"), "/");
});

test("without a session secret the site says it is not set up rather than signing anyone in", async () => {
  const { call } = setup({ SESSION_SECRET: "" });
  assert.equal((await call("/", { headers: html })).status, 503);
});

test("local development with DEV_USER skips the codes", async () => {
  const { call, env } = setup({ DEV_USER: "dev", SESSION_SECRET: "" });
  const local = await handle(new Request("http://localhost:8787/", { headers: html }), env, { store: new MemoryStore() });
  assert.equal(await local.text(), "asset");
  // Left set on a real deployment, it lets nobody in.
  assert.notEqual(await (await call("/", { headers: html })).text(), "asset");
  assert.equal((await call("/api/trips")).status, 503);
});

test("every answer carries the security headers; the app's pages get a CSP", async () => {
  const { call, store, env } = setup();
  await addCode(store, { id: "v1", name: "Vee", code: "moss-fern-5555" });
  env.ASSETS.fetch = async () => new Response("<!doctype html>", { headers: { "content-type": "text/html" } });
  const vee = cookieOf(await call("/", post({ code: "moss-fern-5555" })));
  const page = await call("/", { headers: { ...html, Cookie: vee } });
  assert.equal(page.headers.get("X-Frame-Options"), "DENY");
  assert.equal(page.headers.get("X-Content-Type-Options"), "nosniff");
  assert.match(page.headers.get("Content-Security-Policy"), /script-src 'self' 'wasm-unsafe-eval';.*frame-ancestors 'none'/);
  const login = await call("/", { headers: html });
  assert.match(login.headers.get("Content-Security-Policy"), /default-src 'none'|script-src 'none'|default-src/);
  // Another site can't make changes through the API, even with the cookie.
  const put = await call("/api/me/countries", { method: "PUT", headers: { Cookie: vee, Origin: "https://evil.example", "Content-Type": "application/json" }, body: "{}" });
  assert.equal(put.status, 403);
});

test("session cookies cannot be forged or kept past their time", async () => {
  const t = Date.UTC(2026, 11, 14);
  const good = await makeSession(SECRET, "c1", t);
  assert.equal((await readSession(SECRET, `hw_session=${good}`, t + 1)).who, "c1");
  assert.equal(await readSession(SECRET, `hw_session=${good.replace("c1", "admin")}`, t + 1), null);
  assert.equal(await readSession("t".repeat(40), `hw_session=${good}`, t + 1), null);
  assert.equal(await readSession(SECRET, `hw_session=${good}`, t + 31 * 86400_000), null);
});

test("gate helpers", () => {
  assert.equal(safeNext("/admin"), "/admin");
  assert.equal(safeNext("//evil.example"), "");
  assert.equal(safeNext("https://evil.example"), "");
  assert.equal(safeNext("/a/../b"), "");
  assert.equal(networkKey("1.2.3.4"), "1.2.3.4");
  assert.equal(normalise(" Kiwi-Otter 4821 "), "kiwiotter4821");
  assert.match(generateCode(), /^[a-z]+-[a-z]+-[a-z]+-\d{4}$/);
});

test("the gate's pages carry no inline scripts or styles (the content-security policy blocks them)", () => {
  const src = readFileSync(new URL("../worker/gate/pages.js", import.meta.url), "utf8");
  assert.ok(!/style=|<script/.test(src));
});

test("the trips API and photos follow each code's trip access", async () => {
  const { call, store, env } = setup();
  env.MEDIA.put = async () => {};
  env.MEDIA.delete = async () => {};
  await addCode(store);
  await addCode(store, { id: "c2", name: "Mum", code: "harbour-lantern-77" });
  await store.setGrants("c2", { "new-zealand": "view", "sams-walk": "edit" });
  const sam = cookieOf(await call("/", post({ code: "kiwi-otter-4821" })));
  const mum = cookieOf(await call("/", post({ code: "harbour-lantern-77" })));
  const admin = cookieOf(await call("/", post({ code: ADMIN })));
  const list = async (c) => (await (await call("/api/trips", { headers: { Cookie: c } })).json()).map((t) => `${t.id}:${t.access}`).sort();

  assert.deepEqual(await list(sam), ["sams-walk:edit"]);
  assert.deepEqual(await list(mum), ["new-zealand:view", "sams-walk:edit"]);
  assert.deepEqual(await list(admin), ["new-zealand:edit", "se-asia:edit"]); // not Sam's walk: it's private

  const put = (c, id) => call(`/api/trips/${id}`, { method: "PUT", headers: { Cookie: c, "Content-Type": "application/json" }, body: JSON.stringify({ trip: { id, title: "x", stops: [] } }) });
  assert.equal((await put(mum, "new-zealand")).status, 403); // view only
  assert.equal((await put(sam, "new-zealand")).status, 409); // not theirs at all
  // Mum may edit Sam's walk but not delete it; Sam may.
  assert.equal((await call("/api/trips/sams-walk", { method: "DELETE", headers: { Cookie: mum } })).status, 403);
  assert.equal((await call("/api/trips/sams-walk", { method: "DELETE", headers: { Cookie: sam } })).status, 200);
  // A built-in trip with no saved changes has nothing to delete.
  assert.equal((await call("/api/trips/se-asia", { method: "DELETE", headers: { Cookie: admin } })).status, 409);

  // Photo locations are stored exactly (about 1 m), whatever the trip's setting: the setting is what viewers get.
  let saved;
  env.MEDIA.put = async (k, v) => { if (k.startsWith("trips/")) saved = JSON.parse(v); };
  const send = (photoLocation) => call("/api/trips/sams-new", { method: "PUT", headers: { Cookie: sam, "Content-Type": "application/json" },
    body: JSON.stringify({ trip: { id: "sams-new", title: "x", stops: [{ id: "a", name: "A", lat: -41, lng: 173 }], ...(photoLocation ? { photoLocation } : {}) }, photos: [{ src: "photos/sams-new/a.jpg", lat: -41.271234, lng: 173.283456 }] }) });
  assert.equal((await send()).status, 200);
  assert.deepEqual([saved.photos[0].lat, saved.photos[0].lng], [-41.27123, 173.28346]);
  await send("none");
  assert.deepEqual([saved.photos[0].lat, saved.photos[0].lng], [-41.27123, 173.28346]);

  const photo = (c, path) => call(path, { headers: { Cookie: c } });
  assert.equal((await photo(sam, "/photos/new-zealand/a.jpg")).status, 404);
  assert.equal((await photo(mum, "/photos/se-asia/a.jpg")).status, 404);
  assert.notEqual((await photo(mum, "/photos/new-zealand/a.jpg")).status, 404);
});

test("admins add people by email only; they name themselves on first sign-in; admins can make admins", async () => {
  const { call, store } = setup();
  const boss = cookieOf(await call("/", post({ admin: "1", admin_code: ADMIN })));
  const made = await call("/admin/new", post({ name: "Ignored", email: "Alex@Example.com", role: "admin", code: "alex-admin-0001" }, boss));
  assert.equal(made.status, 201);
  const alex = (await store.list()).find((c) => c.email === "alex@example.com");
  assert.equal(alex.name, "");
  assert.equal(alex.email, "alex@example.com");
  assert.equal(alex.role, "admin");
  const dupe = await call("/admin/new", post({ name: "Other", email: "alex@EXAMPLE.com", code: "other-code-0002" }, boss));
  assert.equal(dupe.status, 400);
  assert.match(await dupe.text(), /already has that email/);

  const signIn = await call("/", post({ admin: "1", admin_code: "alex-admin-0001" }));
  assert.match(signIn.headers.get("Set-Cookie"), /Max-Age=43200/);
  let alexCookie = cookieOf(signIn);
  assert.equal((await call("/admin", { headers: { ...html, Cookie: alexCookie } })).headers.get("Location"), "/welcome");
  assert.equal((await call("/welcome", post({ name: "" }, alexCookie))).status, 400);
  assert.equal((await call("/welcome", post({ name: "Alex Lee" }, alexCookie))).status, 400); // must agree to the Terms
  assert.equal((await call("/welcome", post({ name: "Alex Lee", agree: "1" }, alexCookie))).status, 400); // an admin needs a password
  assert.equal((await call("/welcome", post({ name: "Alex Lee", agree: "1", password: "short", password2: "short" }, alexCookie))).status, 400);
  assert.equal((await call("/welcome", post({ name: "Alex Lee", agree: "1", password: PW, password2: PW + "x" }, alexCookie))).status, 400);
  alexCookie = cookieOf(await call("/welcome", post({ name: " Alex  Lee ", agree: "1", password: PW, password2: PW }, alexCookie)));
  assert.equal((await store.get(alex.id)).terms_version, TERMS_VERSION);
  assert.equal((await store.get(alex.id)).name, "Alex Lee");
  assert.equal((await call("/admin", { headers: { ...html, Cookie: alexCookie } })).status, 200);

  // An admin can't rename someone; a person can rename themselves.
  await call(`/admin/c/${alex.id}`, post({ name: "Bob", email: "alex@example.com", role: "admin", active: "1" }, boss));
  assert.equal((await store.get(alex.id)).name, "Alex Lee");
  await call("/account", post({ name: "Alex" }, alexCookie));
  assert.equal((await store.get(alex.id)).name, "Alex");

  await call(`/admin/c/${alex.id}`, post({ email: "alex@example.com", active: "1" }, boss));
  const after = await call("/admin", { headers: { ...html, Cookie: alexCookie } });
  assert.equal(after.status, 303);
});

test("trip admins choose who is on their trip; collaborators can't", async () => {
  const { call, store } = setup();
  await addCode(store); // Sam owns sams-walk (MEDIA in setup)
  await addCode(store, { id: "c2", name: "Mum", code: "harbour-lantern-77" });
  await addCode(store, { id: "c3", name: "Kit", code: "moss-fern-5555" });
  await store.setGrant("c2", "sams-walk", "admin");
  await store.setGrant("c3", "sams-walk", "edit");
  const [mum, kit, sam] = await Promise.all(["harbour-lantern-77", "moss-fern-5555", "kiwi-otter-4821"]
    .map(async (code) => cookieOf(await setPassword(call, cookieOf(await call("/", post({ code })))))));

  assert.equal((await call("/trip/sams-walk/people", { headers: { ...html, Cookie: kit } })).status, 404);
  const page = await (await call("/trip/sams-walk/people", { headers: { ...html, Cookie: mum } })).text();
  assert.match(page, /Trip admin/);
  assert.match(page, /Made this trip/); // the maker is listed like any Trip admin
  assert.equal((await call("/trip/sams-walk/people", { headers: { ...html, Cookie: sam } })).status, 200);

  // Mum makes Kit a viewer, then adds a new person by email, who gets a code once.
  await call("/trip/sams-walk/people", post({ "p:c3": "view" }, mum));
  assert.equal((await store.grantsFor("c3"))["sams-walk"], "view");
  const added = await call("/trip/sams-walk/people/add", post({ email: "New@Example.com", level: "edit" }, mum));
  assert.equal(added.status, 201);
  assert.match(await added.text(), /[a-z]+-[a-z]+-[a-z]+-\d{4}/);
  const nu = await store.byEmail("new@example.com");
  assert.equal(nu.name, "");
  assert.equal((await store.grantsFor(nu.id))["sams-walk"], "edit");

  // Trip admins edit like collaborators, and /api/trips says who can manage.
  const trips = await (await call("/api/trips", { headers: { Cookie: mum } })).json();
  const walk = trips.find((t) => t.id === "sams-walk");
  assert.equal(walk.access, "edit");
  assert.equal(walk.manage, true);
  const kits = await (await call("/api/trips", { headers: { Cookie: kit } })).json();
  assert.equal(kits.find((t) => t.id === "sams-walk").manage, false);
});

test("viewers get photo locations only as precisely as the trip allows; only trip admins change that", async () => {
  const { call, store, env } = setup();
  const rec = { owner: "c1", trip: { id: "sams-walk", title: "Sam's walk", photoLocation: "50m", stops: [{ id: "a", name: "A", lat: -41, lng: 173 }] }, photos: [{ src: "photos/sams-walk/a.jpg", lat: -41.27123, lng: 173.28346 }] };
  env.MEDIA.get = async (key) => (key === "trips/sams-walk.json" ? { json: async () => structuredClone(rec) } : null);
  const saved = [];
  env.MEDIA.put = async (k) => { saved.push(k); };
  await addCode(store);
  await addCode(store, { id: "c2", name: "Mum", code: "harbour-lantern-77" });
  await addCode(store, { id: "c3", name: "Kit", code: "moss-fern-5555" });
  await store.setGrant("c2", "sams-walk", "view");
  await store.setGrant("c3", "sams-walk", "edit");
  const get = async (code) => {
    const cookie = cookieOf(await call("/", post({ code })));
    const trips = await (await call("/api/trips", { headers: { Cookie: cookie } })).json();
    return { cookie, photo: trips.find((t) => t.id === "sams-walk").photos[0] };
  };
  const mum = await get("harbour-lantern-77");
  assert.deepEqual([mum.photo.lat, mum.photo.lng], [-41.271, 173.2835]);
  const kit = await get("moss-fern-5555");
  assert.deepEqual([kit.photo.lat, kit.photo.lng], [-41.27123, 173.28346]);
  rec.trip.photoLocation = "none";
  assert.ok(!("lat" in (await get("harbour-lantern-77")).photo));

  // A collaborator can move photos but not change the precision; a trip admin can.
  const put = (photoLocation) => call("/api/trips/sams-walk", { method: "PUT", headers: { Cookie: kit.cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ trip: { ...rec.trip, photoLocation }, photos: [{ src: "photos/sams-walk/a.jpg", lat: -41.2, lng: 173.2 }] }) });
  assert.equal((await put("none")).status, 200);
  assert.equal((await put("exact")).status, 403);
  await store.setGrant("c3", "sams-walk", "admin");
  assert.equal((await put("exact")).status, 200);
});

test("photo files keep their GPS for collaborators; viewers and shared links get it no finer than the trip allows", async () => {
  const sharp = (await import("sharp")).default, exifr = (await import("exifr")).default;
  const { withGps } = await import("../src/exif.js");
  const { makeShare } = await import("../worker/share.js");
  const plain = new Uint8Array(await sharp({ create: { width: 8, height: 8, channels: 3, background: "#888" } }).jpeg().toBuffer());
  const file = withGps(plain, { lat: -41.27123, lng: 173.28346, taken: "2014-09-10T10:05" });
  const { call, store, env } = setup();
  const rec = { owner: "c1", trip: { id: "sams-walk", title: "Sam's walk", photoLocation: "50m", stops: [{ id: "a", name: "A", lat: -41, lng: 173 }] }, photos: [] };
  const obj = (b) => ({ body: b, httpEtag: '"e1"', writeHttpMetadata() {}, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), json: async () => structuredClone(rec) });
  env.MEDIA.get = async (key) => (key === "trips/sams-walk.json" ? obj(new Uint8Array()) : key === "photos/sams-walk/a.jpg" ? obj(file) : null);
  await addCode(store);
  await addCode(store, { id: "c2", name: "Mum", code: "harbour-lantern-77" });
  await addCode(store, { id: "c3", name: "Kit", code: "moss-fern-5555" });
  await store.setGrant("c2", "sams-walk", "view");
  await store.setGrant("c3", "sams-walk", "edit");
  const gps = async (res) => { assert.equal(res.status, 200); return exifr.parse(Buffer.from(await res.arrayBuffer()), { gps: true }).then((m) => [m?.latitude ?? null, m?.longitude ?? null]); };
  const as = async (code) => cookieOf(await call("/", post({ code })));
  const kit = await as("moss-fern-5555"), mum = await as("harbour-lantern-77");
  const near = (a, b) => a.every((x, i) => Math.abs(x - b[i]) < 1e-6);
  // The browser keeps its own copy: a day for the trip's people, ten minutes for a viewer. Never a shared cache.
  assert.match((await call("/photos/sams-walk/a.jpg", { headers: { Cookie: kit } })).headers.get("cache-control"), /^private, max-age=2592000, immutable$/);
  assert.equal((await call("/photos/sams-walk/a.jpg", { headers: { Cookie: mum } })).headers.get("cache-control"), "private, max-age=600");
  assert.ok(near(await gps(await call("/photos/sams-walk/a.jpg", { headers: { Cookie: kit } })), [-41.27123, 173.28346]));
  assert.ok(near(await gps(await call("/photos/sams-walk/a.jpg", { headers: { Cookie: mum } })), [-41.271, 173.2835]));
  rec.trip.photoLocation = "none";
  const hidden = await gps(await call("/photos/sams-walk/a.jpg", { headers: { Cookie: mum } }));
  assert.ok(!hidden[0] && !hidden[1]);
  const { link } = await makeShare(env, BASE, { photos: [{ src: "photos/sams-walk/a.jpg" }] });
  const viaLink = await gps(await call(new URL(link).pathname + "/0"));
  assert.ok(!viaLink[0] && !viaLink[1]);
});

test("the Terms and Privacy pages are open; a new version asks people to agree again", async () => {
  const { call, store } = setup();
  for (const p of ["/terms", "/privacy"]) {
    const res = await call(p, { headers: html });
    assert.equal(res.status, 200);
    assert.doesNotMatch(await res.text(), /style=|<script/);
  }
  assert.match(await (await call("/", { headers: html })).text(), /href="\/privacy"/);
  await addCode(store, { id: "v1" }); // a Viewer
  await store.acceptTerms("v1", "2000-01-01", 1);
  const sam = cookieOf(await call("/", post({ code: "kiwi-otter-4821" })));
  assert.equal((await call("/", { headers: { ...html, Cookie: sam } })).headers.get("Location"), "/welcome");
  const page = await (await call("/welcome", { headers: { ...html, Cookie: sam } })).text();
  assert.doesNotMatch(page, /id="name"/); // their name is kept
  await call("/welcome", post({ agree: "1" }, sam));
  assert.equal((await store.get("v1")).name, "Sam");
  assert.equal((await call("/", { headers: { ...html, Cookie: sam } })).status, 200);
});

test("shared codes: no email, no account to create, and the admin must accept the risks", async () => {
  const { call, store } = setup();
  const boss = cookieOf(await call("/", post({ admin: "1", admin_code: ADMIN })));
  assert.equal((await call("/admin/new", post({ shared: "1", risks: "1", code: "family-trips-2026" }, boss))).status, 400); // needs a name
  const risky = await call("/admin/new", post({ shared: "1", name: "Family", code: "family-trips-2026" }, boss));
  assert.equal(risky.status, 400);
  assert.match(await risky.text(), /I understand the risks/);
  const made = await call("/admin/new", post({ shared: "1", risks: "1", name: "Family", email: "ignored@example.com", role: "admin", code: "family-trips-2026" }, boss));
  assert.equal(made.status, 201);
  const fam = (await store.list()).find((c) => c.name === "Family");
  assert.equal(fam.shared, true);
  assert.equal(fam.email, "");
  assert.equal(fam.role, "user");
  assert.match((await call("/admin", { headers: { ...html, Cookie: boss } }).then((r) => r.text())), /Shared code/);

  // Anyone with the code goes straight in: same account, no welcome step.
  const one = cookieOf(await call("/", post({ code: "family-trips-2026" })));
  const two = cookieOf(await call("/", post({ code: "Family Trips 2026" })));
  assert.equal((await call("/", { headers: { ...html, Cookie: one } })).status, 200);
  assert.equal((await call("/", { headers: { ...html, Cookie: two } })).status, 200);
  assert.equal((await call("/welcome", { headers: { ...html, Cookie: one } })).headers.get("Location"), "/");
  // Nobody using it can rename or delete it: it isn't their own account.
  assert.equal((await call("/account/delete", post({ confirm: "Family" }, one))).headers.get("Location"), "/");
  assert.ok(await store.get(fam.id));
  // The admin can rename it, and it stays shared with no email.
  await call(`/admin/c/${fam.id}`, post({ name: "Family and friends", email: "x@example.com", role: "admin", active: "1" }, boss));
  const after = await store.get(fam.id);
  assert.equal(after.name, "Family and friends");
  assert.equal(after.email, "");
  assert.equal(after.role, "user");
});

test("hidden photos are for collaborators and admins: viewers and shared links never get them", async () => {
  const { makeShare } = await import("../worker/share.js");
  const { call, store, env } = setup();
  const rec = { owner: "c1", trip: { id: "sams-walk", title: "Sam's walk", hero: "photos/sams-walk/b.jpg", stops: [{ id: "a", name: "A", lat: -41, lng: 173, hero: "photos/sams-walk/b.jpg" }] },
    photos: [{ src: "photos/sams-walk/a.jpg", stop: "a" }, { src: "photos/sams-walk/b.jpg", thumb: "photos/sams-walk/b-thumb.jpg", stop: "a", hidden: true }] };
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  const obj = (b) => ({ body: b, httpEtag: '"e1"', writeHttpMetadata() {}, arrayBuffer: async () => b.buffer.slice(0), json: async () => structuredClone(rec) });
  env.MEDIA.get = async (key) => (key === "trips/sams-walk.json" ? obj(new Uint8Array()) : key.startsWith("photos/sams-walk/") ? obj(jpeg) : null);
  await addCode(store);
  await addCode(store, { id: "c2", name: "Mum", code: "harbour-lantern-77" });
  await addCode(store, { id: "c3", name: "Kit", code: "moss-fern-5555" });
  await store.setGrant("c2", "sams-walk", "view");
  await store.setGrant("c3", "sams-walk", "edit");
  const mum = cookieOf(await call("/", post({ code: "harbour-lantern-77" }))), kit = cookieOf(await call("/", post({ code: "moss-fern-5555" })));
  const tripFor = async (c) => (await (await call("/api/trips", { headers: { Cookie: c } })).json()).find((t) => t.id === "sams-walk");
  const seen = await tripFor(mum);
  assert.deepEqual(seen.photos.map((p) => p.src), ["photos/sams-walk/a.jpg"]);
  assert.equal(seen.hero, undefined);
  assert.equal(seen.stops[0].hero, undefined);
  assert.equal((await tripFor(kit)).photos.length, 2);
  for (const f of ["b.jpg", "b-thumb.jpg"]) {
    assert.equal((await call(`/photos/sams-walk/${f}`, { headers: { Cookie: mum } })).status, 404);
    assert.equal((await call(`/photos/sams-walk/${f}`, { headers: { Cookie: kit } })).status, 200);
  }
  assert.equal((await call("/photos/sams-walk/a.jpg", { headers: { Cookie: mum } })).status, 200);
  const { link } = await makeShare(env, BASE, { photos: [{ src: "photos/sams-walk/a.jpg" }, { src: "photos/sams-walk/b.jpg" }] });
  const path = new URL(link).pathname;
  assert.equal((await call(path + "/1")).status, 404);
  assert.equal((await call(path + "/0")).status, 200);
  assert.match(await (await call(path)).text(), /1 photo ·/);
});

test("the sign-in log: counts sign-ins, networks and countries for admins, never keeps an address", async () => {
  const { call, store } = setup();
  await addCode(store);
  const from = (ip, country) => ({ "CF-Connecting-IP": ip, "CF-IPCountry": country });
  const tryCode = (code, ip, country) => { const init = post({ code }); Object.assign(init.headers, from(ip, country)); return call("/", init); };
  await tryCode("kiwi-otter-4821", "203.0.113.5", "GB");
  await tryCode("kiwi-otter-4821", "203.0.113.9", "GB"); // another address
  await tryCode("kiwi-otter-4821", "198.51.100.7", "NZ");
  await tryCode("wrong-code-0000", "192.0.2.1", "US");
  assert.equal(store.events.length, 4);
  assert.ok(store.events.every((e) => !JSON.stringify(e).includes("203.0.113") && !JSON.stringify(e).includes("192.0.2")));
  assert.deepEqual(store.events.map((e) => e.outcome).sort(), ["ok", "ok", "ok", "wrong"]);

  const boss = cookieOf(await call("/", post({ admin: "1", admin_code: ADMIN })));
  const page = await (await call("/admin/sign-ins", { headers: { ...html, Cookie: boss } })).text();
  assert.match(page, /4 sign-ins · 4 networks · 2 countries · 1 wrong code/);
  assert.match(page, /Sam/); // and the admin sign-in just now, from an unknown place
  assert.match(page, /United Kingdom/);
  assert.match(await (await call("/admin/c/c1", { headers: { ...html, Cookie: boss } })).text(), /Last 30 days: 3 sign-ins from 3 networks in United Kingdom, New Zealand/);
  const sam = cookieOf(await call("/", post({ code: "kiwi-otter-4821" })));
  assert.equal((await call("/admin/sign-ins", { headers: { ...html, Cookie: sam } })).status, 303); // admins only
});

test("a code used from many countries is flagged", async () => {
  const { summariseSignIns } = await import("../worker/gate/signins.js");
  const now = Date.now();
  const events = ["GB", "NZ", "US"].map((country, i) => ({ at: now - i, code_id: "c1", outcome: "ok", net: `n${i}`, country }));
  const s = summariseSignIns(events, [{ id: "c1", name: "Sam" }], now);
  assert.deepEqual(s.people[0].flags, ["3 countries"]);
  assert.match(s.alerts.join(" "), /1 code was used from an unusual number of places/);
});

test("a shared code is only ever a Viewer and can't change anything", async () => {
  const { call, store } = setup();
  const boss = cookieOf(await call("/", post({ admin: "1", admin_code: ADMIN })));
  await call("/admin/new", post({ shared: "1", risks: "1", name: "Family", code: "family-trips-2026" }, boss));
  const fam = (await store.list()).find((c) => c.shared);
  await call(`/admin/c/${fam.id}`, post({ name: "Family", active: "1", "trip:new-zealand": "edit", "trip:se-asia": "admin" }, boss));
  assert.deepEqual(await store.grantsFor(fam.id), { "new-zealand": "view", "se-asia": "view" });
  await store.setGrant(fam.id, "new-zealand", "admin");
  assert.equal((await store.grantsFor(fam.id))["new-zealand"], "view");
  const page = await (await call(`/admin/c/${fam.id}`, { headers: { ...html, Cookie: boss } })).text();
  assert.doesNotMatch(page, /Collaborator<\/span>/);
  const them = cookieOf(await call("/", post({ code: "family-trips-2026" })));
  const save = await call("/api/trips/their-own", { method: "PUT", headers: { Cookie: them, "Content-Type": "application/json" }, body: JSON.stringify({ trip: { id: "their-own", title: "Theirs", stops: [] } }) });
  assert.equal(save.status, 403);
});

test("whoever made a trip is just its first Trip admin", async () => {
  const { call, store, env } = setup();
  let rec = { owner: "c1", trip: { id: "sams-walk", title: "Sam's walk", stops: [] }, photos: [] };
  env.MEDIA.get = async (key) => (key === "trips/sams-walk.json" ? { json: async () => structuredClone(rec) } : null);
  env.MEDIA.list = async () => ({ objects: [{ key: "trips/sams-walk.json" }] });
  env.MEDIA.put = async (k, body) => { if (k === "trips/sams-walk.json") rec = JSON.parse(body); };
  const deleted = [];
  env.MEDIA.delete = async (k) => { deleted.push(k); };
  await addCode(store); // Sam made it
  await addCode(store, { id: "c2", name: "Mum", code: "harbour-lantern-77" });
  const sam = cookieOf(await call("/", post({ code: "kiwi-otter-4821" })));
  const mum = cookieOf(await call("/", post({ code: "harbour-lantern-77" })));

  // Alone, Sam can't step down: a trip keeps a Trip admin.
  const alone = await call("/trip/sams-walk/people", post({ "p:c1": "edit" }, sam));
  assert.equal(alone.status, 400);
  assert.match(await alone.text(), /at least one Trip admin/);

  // Sam makes Mum a Trip admin; Mum can then make Sam a Collaborator, like anyone.
  await store.update("c2", { name: "Mum", email: "mum@example.com", active: true });
  await call("/trip/sams-walk/people/add", post({ email: "mum@example.com", level: "admin" }, sam));
  assert.equal((await store.grantsFor("c2"))["sams-walk"], "admin");
  await call("/trip/sams-walk/people", post({ "p:c1": "edit", "p:c2": "admin" }, mum));
  const samTrips = await (await call("/api/trips", { headers: { Cookie: sam } })).json();
  assert.equal(samTrips.find((t) => t.id === "sams-walk").manage, false);
  assert.equal(samTrips.find((t) => t.id === "sams-walk").access, "edit");

  // Mum, a Trip admin who didn't make it, can delete it; a collaborator can't.
  assert.equal((await call("/api/trips/sams-walk", { method: "DELETE", headers: { Cookie: sam } })).status, 403);

  // Taking Sam off passes the trip's record to Mum.
  await call("/trip/sams-walk/people", post({ "p:c1": "" }, mum));
  assert.equal(rec.owner, "c2");
  assert.equal((await store.grantsFor("c1"))["sams-walk"], undefined);
  assert.equal((await call("/api/trips/sams-walk", { method: "DELETE", headers: { Cookie: mum } })).status, 200);
});

test("deleting an account passes trips that have another Trip admin, and says so first", async () => {
  const { call, store, env } = setup();
  let rec = { owner: "c1", trip: { id: "sams-walk", title: "Sam's walk", stops: [] }, photos: [] };
  env.MEDIA.get = async (key) => (key === "trips/sams-walk.json" ? { json: async () => structuredClone(rec) } : null);
  env.MEDIA.list = async ({ prefix }) => ({ objects: prefix === "trips/" ? [{ key: "trips/sams-walk.json" }] : [] });
  env.MEDIA.put = async (k, body) => { if (k === "trips/sams-walk.json") rec = JSON.parse(body); };
  const deleted = [];
  env.MEDIA.delete = async (k) => { deleted.push(k); };
  await addCode(store);
  await addCode(store, { id: "c2", name: "Mum", code: "harbour-lantern-77" });
  await store.setGrant("c2", "sams-walk", "admin");
  const sam = cookieOf(await call("/", post({ code: "kiwi-otter-4821" })));
  assert.match(await (await call("/account", { headers: { ...html, Cookie: sam } })).text(), /Passed on:<\/strong> Sam&#39;s walk to Mum/);
  await call("/account/delete", post({ confirm: "Sam" }, sam));
  assert.equal(rec.owner, "c2");
  assert.deepEqual(deleted, []);
  assert.equal(await store.get("c1"), null);
});

test("a trip's admins export it as a streamed zip, with a real PDF photo book; others can't", async () => {
  const sharp = (await import("sharp")).default;
  const { unzipSync } = await import("fflate");
  const { PDFDocument } = await import("pdf-lib");
  const { readFileSync: rf } = await import("node:fs");
  const { call, store, env } = setup();
  const jpeg = new Uint8Array(await sharp({ create: { width: 64, height: 48, channels: 3, background: "#4a7" } }).jpeg().toBuffer());
  const rec = { owner: "c1", trip: { id: "sams-walk", title: "Sam's walk to Ōtaki", intro: "A short walk.", sections: [{ id: "what-we-did", title: "What we did", kind: "prose" }],
    stops: [{ id: "a", name: "Ōtaki", lat: -40.75, lng: 175.15, sections: { "what-we-did": "Walked to the beach." } }, { id: "b", name: "Waikanae", lat: -40.87, lng: 175.06, arrive: { by: "walk" } }] },
    photos: [{ src: "photos/sams-walk/a.jpg", thumb: "photos/sams-walk/a-thumb.jpg", stop: "a", rotate: 90 }, { src: "photos/sams-walk/b.jpg", stop: "b", hidden: true }], routes: [] };
  const obj = (b) => ({ body: b, httpEtag: '"e1"', writeHttpMetadata() {}, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), json: async () => structuredClone(rec) });
  env.MEDIA.get = async (key) => (key === "trips/sams-walk.json" ? obj(new Uint8Array()) : key.startsWith("photos/sams-walk/") ? obj(jpeg) : null);
  const assets = env.ASSETS.fetch;
  env.ASSETS.fetch = async (req) => { const p = new URL(req.url).pathname; return p.startsWith("/_data/fonts/") ? new Response(rf("worker/fonts/" + p.split("/").pop())) : assets(req); };
  await addCode(store);
  await addCode(store, { id: "c3", name: "Kit", code: "moss-fern-5555" });
  await store.setGrant("c3", "sams-walk", "edit");
  // Satellite imagery for the book's maps, without the network.
  const realFetch = globalThis.fetch, maps = [];
  globalThis.fetch = async (u) => { maps.push(String(u)); return new Response(jpeg, { headers: { "content-type": "image/jpeg" } }); };
  const sam = cookieOf(await call("/", post({ code: "kiwi-otter-4821" }))), kit = cookieOf(await call("/", post({ code: "moss-fern-5555" })));
  assert.equal((await call("/api/trips/sams-walk/export?want=html", { headers: { Cookie: kit } })).status, 403);
  const res = await call("/api/trips/sams-walk/export?want=html,print,md,photos,share,map,data", { headers: { Cookie: sam } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-disposition"), /sams-walk-export\.zip/);
  const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
  const names = Object.keys(files).sort();
  for (const f of ["index.html", "photo-book.pdf", "trip.md", "photos/a.jpg", "photos/a-thumb.jpg", "photos/b.jpg", "photos-for-sharing/a.jpg", "route.kml", "route.gpx", "trip.json", "README.txt"]) assert.ok(names.includes("sams-walk/" + f), f);
  const pdf = await PDFDocument.load(files["sams-walk/photo-book.pdf"]);
  assert.equal(pdf.getPageCount(), 4); // Atlas: cover, itinerary, two stops
  assert.equal(JSON.parse(new TextDecoder().decode(files["sams-walk/trip.json"])).format, "hawalius-trip");

  // Every style, on the paper and the way round asked for, with satellite maps fetched for its maps.
  try {
    for (const [book, size, orient, w, h] of [["atlas", "A3", "landscape", 1190.55, 841.89], ["journal", "A4", "portrait", 595.28, 841.89], ["gallery", "A2", "portrait", 1190.55, 1683.78]]) {
      maps.length = 0;
      const r = await call(`/api/trips/sams-walk/export?want=print&book=${book}&size=${size}&orient=${orient}`, { headers: { Cookie: sam } });
      const doc = await PDFDocument.load(unzipSync(new Uint8Array(await r.arrayBuffer()))["sams-walk/photo-book.pdf"]);
      const { width, height } = doc.getPage(0).getSize();
      assert.deepEqual([Math.round(width), Math.round(height)], [Math.round(w), Math.round(h)], book);
      assert.ok(doc.getPageCount() >= 3, book);
      assert.ok(maps.length >= 1 && maps.every((m) => m.startsWith("https://tiles.maps.eox.at/wms?")), book);
    }
  } finally { globalThis.fetch = realFetch; }
});

test("site admins see a trip only when its admins allow it: 24 hours, view only, with a reason and their code", async () => {
  const { call, store, env } = setup();
  env.MEDIA.put = async () => {};
  await addCode(store); // Sam made sams-walk
  const sam = cookieOf(await setPassword(call, cookieOf(await call("/", post({ code: "kiwi-otter-4821" })))));
  const admin = cookieOf(await call("/", post({ code: ADMIN })));
  const adminList = async () => (await (await call("/api/trips", { headers: { Cookie: admin } })).json()).map((t) => `${t.id}:${t.access}`).sort();
  assert.deepEqual(await adminList(), ["new-zealand:edit", "se-asia:edit"]);
  assert.equal((await call("/trip/sams-walk/people", { headers: { ...html, Cookie: admin } })).status, 404);
  const tripsPage = async (q = "") => (await call("/admin/trips" + q, { headers: { ...html, Cookie: admin } })).text();
  let listed = await tripsPage();
  assert.doesNotMatch(listed, /sams-walk|Sam's walk/i);
  assert.match(listed, /1 other trip is private/);

  const people = await (await call("/trip/sams-walk/people", { headers: { ...html, Cookie: sam } })).text();
  assert.match(people, /Allow site admins in for 24 hours/);
  assert.match(people, /never change, download, export or share/);
  // A reason and their own password, typed again, are both needed.
  assert.equal((await call("/trip/sams-walk/support", post({ support: "allow", reason: "", code: PW }, sam))).status, 400);
  const wrong = await call("/trip/sams-walk/support", post({ support: "allow", reason: "My route is broken", code: "kiwi-otter-4821" }, sam));
  assert.equal(wrong.status, 400);
  assert.match(await wrong.text(), /isn(&#39;|')t your password/);
  assert.deepEqual(await adminList(), ["new-zealand:edit", "se-asia:edit"]);
  assert.equal((await call("/trip/sams-walk/support", post({ support: "allow", reason: "My route is broken", code: PW }, sam))).status, 303);

  // Now the admin can view it, and nothing more.
  assert.deepEqual(await adminList(), ["new-zealand:edit", "sams-walk:view", "se-asia:edit"]);
  const put = await call("/api/trips/sams-walk", { method: "PUT", headers: { Cookie: admin, "Content-Type": "application/json" }, body: JSON.stringify({ trip: { id: "sams-walk", title: "x", stops: [] } }) });
  assert.equal(put.status, 403);
  assert.equal((await call("/api/trips/sams-walk/export", { headers: { Cookie: admin } })).status, 403);
  assert.equal((await call("/api/trips/sams-walk", { method: "DELETE", headers: { Cookie: admin } })).status, 403);
  assert.match(await (await call("/admin", { headers: { ...html, Cookie: admin } })).text(), /Open for support/);
  listed = await tripsPage("?show=support");
  assert.match(listed, /href="\/#sams-walk"/);
  assert.match(listed, /Support until/);
  assert.doesNotMatch(listed, /new-zealand/);
  assert.equal((await call("/admin/trips", { headers: { ...html, Cookie: sam } })).status, 303); // site admins only
  assert.match(await (await call("/trip/sams-walk/people", { headers: { ...html, Cookie: sam } })).text(), /Sam let them in on .*My route is broken/);

  // Sam ends it early.
  await call("/trip/sams-walk/support", post({ support: "end" }, sam));
  assert.deepEqual(await adminList(), ["new-zealand:edit", "se-asia:edit"]);
});

test("people who change trips sign in with email and password; their code was a one-time invite", async () => {
  const { call, store } = setup();
  await addCode(store); // Sam made sams-walk, so Sam needs a password
  await store.update("c1", { name: "Sam", email: "sam@example.com", active: true });
  const first = cookieOf(await call("/", post({ code: "kiwi-otter-4821" })));
  assert.equal((await call("/", { headers: { ...html, Cookie: first } })).headers.get("Location"), "/welcome");
  const page = await (await call("/welcome", { headers: { ...html, Cookie: first } })).text();
  assert.match(page, /Set a password/);
  const welcomed = await setPassword(call, first);
  assert.equal(welcomed.status, 303);
  // Setting the password ends the code's session and starts a new one.
  assert.equal((await call("/api/me", { headers: { Cookie: first } })).status, 401);
  assert.equal((await call("/", { headers: { ...html, Cookie: cookieOf(welcomed) } })).status, 200);
  assert.ok((await store.get("c1")).password_hash.startsWith("pbkdf2-sha256$"));
  assert.doesNotMatch(JSON.stringify(await store.get("c1")), /correct horse/);

  // The code no longer works; email and password do.
  assert.equal((await call("/", post({ code: "kiwi-otter-4821" }))).status, 401);
  assert.equal((await call("/", post({ email: "sam@example.com", password: "wrong password here" }))).status, 401);
  const signIn = await call("/", post({ email: "SAM@example.com", password: PW }));
  assert.equal(signIn.status, 303);
  const sam = cookieOf(signIn);
  assert.equal((await call("/", { headers: { ...html, Cookie: sam } })).status, 200);

  // Changing it needs the current one.
  assert.equal((await call("/account/password", post({ current: "nope", password: "a brand new long one", password2: "a brand new long one" }, sam))).status, 400);
  const changed = await call("/account/password", post({ current: PW, password: "a brand new long one", password2: "a brand new long one" }, sam));
  assert.equal(changed.status, 303);
  // Other sessions end with the old password; the one that changed it carries on.
  const other = cookieOf(await call("/", post({ email: "sam@example.com", password: "a brand new long one" })));
  assert.equal((await call("/api/me", { headers: { Cookie: sam } })).status, 401);
  assert.equal((await call("/api/me", { headers: { Cookie: cookieOf(changed) } })).status, 200);
  assert.equal((await call("/api/me", { headers: { Cookie: other } })).status, 200);
  assert.equal((await call("/", post({ email: "sam@example.com", password: "a brand new long one" }))).status, 303);

  // Forgotten: an admin gives them a new code, which asks for a new password.
  const boss = cookieOf(await call("/", post({ admin: "1", admin_code: ADMIN })));
  const fresh = (await (await call("/admin/c/c1/new-code", post({}, boss))).text()).match(/<p class="hw-code">([^<]+)<\/p>/)[1];
  // A new code signs them out everywhere.
  assert.equal((await call("/api/me", { headers: { Cookie: other } })).status, 401);
  const back = cookieOf(await call("/", post({ code: fresh })));
  assert.match(await (await call("/welcome", { headers: { ...html, Cookie: back } })).text(), /Set a new password/);
  await setPassword(call, back, "my third password ever");
  assert.equal((await call("/", post({ email: "sam@example.com", password: "my third password ever" }))).status, 303);
  assert.equal((await call("/", post({ code: fresh }))).status, 401);
});

test("Viewers keep codes; being made a Collaborator asks for a password", async () => {
  const { call, store } = setup();
  await addCode(store, { id: "v1", name: "Vee", code: "moss-fern-5555" });
  await store.setGrant("v1", "new-zealand", "view");
  const vee = cookieOf(await call("/", post({ code: "moss-fern-5555" })));
  assert.equal((await call("/", { headers: { ...html, Cookie: vee } })).status, 200);
  await store.setGrant("v1", "new-zealand", "edit");
  assert.equal((await call("/", { headers: { ...html, Cookie: vee } })).headers.get("Location"), "/welcome");
});

test("countries visited are each person's own, saved from the globe", async () => {
  const { call, store, env } = setup();
  const kept = new Map();
  env.MEDIA.put = async (k, v) => { kept.set(k, v); };
  const get0 = env.MEDIA.get;
  env.MEDIA.get = async (k) => (kept.has(k) ? { json: async () => JSON.parse(kept.get(k)) } : get0(k));
  await addCode(store);
  const sam = cookieOf(await setPassword(call, cookieOf(await call("/", post({ code: "kiwi-otter-4821" })))));
  const json = { "Content-Type": "application/json" };
  assert.deepEqual(await (await call("/api/me/countries", { headers: { Cookie: sam } })).json(), { add: [], remove: [] });
  const put = await call("/api/me/countries", { method: "PUT", headers: { Cookie: sam, ...json }, body: JSON.stringify({ add: ["Japan", "Japan", 5, "South Korea"], remove: ["France"], years: { Japan: 2019, "South Korea": "2019", Peru: 1066 }, extra: 1 }) });
  assert.equal(put.status, 200);
  assert.deepEqual(await (await call("/api/me/countries", { headers: { Cookie: sam } })).json(), { add: ["Japan", "South Korea"], remove: ["France"], years: { Japan: [2019] }, skip: {}, home: {}, onTrips: [] });
  // Every year a country was visited: years typed by hand, and trip years taken off (skip).
  const many = await call("/api/me/countries", { method: "PUT", headers: { Cookie: sam, ...json }, body: JSON.stringify({ add: ["Japan"], years: { Japan: [2024, 2019, 2019, "2020", 1066] }, skip: { "United States of America": [2015], Peru: [] }, home: { 2015: "United Kingdom", 2021: "Australia", 1066: "England", x: "Peru", 2022: 5 }, onTrips: ["emmas-walk", "emmas-walk", 7] }) });
  // Home by year: where you lived from that year on.
  assert.deepEqual(await many.json(), { add: ["Japan"], remove: [], years: { Japan: [2019, 2024] }, skip: { "United States of America": [2015] }, home: { 2015: "United Kingdom", 2021: "Australia" }, onTrips: ["emmas-walk"] });
  assert.ok(kept.has("people/c1/countries.json"));
  assert.equal((await call("/api/me/countries", { headers: {} })).status, 401);
});

test("a trip can't name another trip's photos, and a deleted trip's id stays its owner's", async () => {
  const objs = new Map([["trips/sams-walk.json", JSON.stringify({ owner: "c1", trip: { id: "sams-walk", title: "Sam's walk", stops: [] }, photos: [] })]]);
  const { call, store, env } = setup({ MEDIA: {
    async put(k, v) { objs.set(k, typeof v === "string" ? v : new Uint8Array(v)); },
    async get(k) { return objs.has(k) ? { json: async () => JSON.parse(objs.get(k)) } : null; },
    async delete(k) { for (const key of [].concat(k)) objs.delete(key); },
    async list({ prefix }) { return { objects: [...objs.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }; },
  } });
  await addCode(store);
  await addCode(store, { id: "c2", name: "Mo", code: "harbour-lantern-77" });
  const sam = cookieOf(await setPassword(call, cookieOf(await call("/", post({ code: "kiwi-otter-4821" })))));
  const mo = cookieOf(await call("/", post({ code: "harbour-lantern-77" })));
  const save = (c, id, photos = []) => call(`/api/trips/${id}`, { method: "PUT", headers: { Cookie: c, "Content-Type": "application/json" },
    body: JSON.stringify({ trip: { id, title: "x", stops: [{ id: "a", name: "A", lat: 1, lng: 1 }] }, photos }) });
  // Naming Sam's photo from Mo's own trip is refused; Mo's own folder is fine.
  const bad = await save(mo, "mos-trip", [{ src: "photos/sams-walk/img-0001.jpg", stop: "a" }]);
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).problems[0], /photos\/mos-trip\//);
  {
    const ok = await save(mo, "mos-trip", [{ src: "photos/mos-trip/img-0001.jpg", thumb: "photos/mos-trip/img-0001-thumb.jpg", stop: "a" }]);
    assert.equal(ok.status, 200);
  }
  // Only JPEGs go up as photos.
  const up = (body) => call("/api/photos/mos-trip/img-0002.jpg", { method: "PUT", headers: { Cookie: mo, "Content-Type": "image/jpeg" }, body });
  assert.equal((await up("<html><script>alert(1)</script>")).status, 415);
  assert.equal((await up(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]))).status, 200);

  // Sam deletes the walk: for a few days its id is still Sam's, so Mo can't take it (and its people and photos).
  assert.equal((await call("/api/trips/sams-walk", { method: "DELETE", headers: { Cookie: sam } })).status, 200);
  assert.equal((await save(mo, "sams-walk")).status, 409);
  assert.equal((await save(sam, "sams-walk")).status, 200);
});

test("login codes pause for the whole site after a flood of wrong ones, and passwords and the admin code carry on", async () => {
  const { call, store } = setup();
  await addCode(store);
  const now = Date.now();
  for (let i = 0; i < BRAKE.wrong - 1; i++) await store.logSignIn({ at: now - 1000, outcome: "wrong", net: `n${i}` });
  assert.equal(await codesPaused(store), false);
  assert.equal((await call("/", post({ code: "wrong-wrong-0000" }))).status, 401); // the 300th wrong try
  assert.equal(await codesPaused(store), true);
  const res = await call("/", post({ code: "kiwi-otter-4821" }));
  assert.equal(res.status, 429);
  assert.match(await res.text(), /login codes are paused/);
  assert.equal((await call("/", post({ admin: "1", admin_code: ADMIN }))).status, 303);
  // Old tries fall out of the window and codes work again.
  for (const e of store.events) e.at = now - (BRAKE.minutes + 1) * 60000;
  assert.equal((await call("/", post({ code: "kiwi-otter-4821" }))).status, 303);
});

test("the sign-in page says so when plain http or a proxy would stop sign-in working", async () => {
  const { env, store } = setup();
  const at = (base, path, init) => handle(new Request(base + path, init), env, { store });
  assert.match(await (await at("http://192.168.1.20:8787", "/", { headers: html })).text(), /plain http/);
  assert.doesNotMatch(await (await at("http://localhost:8787", "/", { headers: html })).text(), /plain http/);
  assert.doesNotMatch(await (await at(BASE, "/", { headers: html })).text(), /plain http/);
  const res = await at("http://trips.example.com", "/", { ...post({ admin: "1", admin_code: ADMIN }), headers: { Origin: "https://trips.example.com", "Content-Type": "application/x-www-form-urlencoded" } });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /set PUBLIC_URL/);
});

test("a photo read ahead is only sent once the checks pass, and is let go otherwise", async () => {
  const { call, store, env } = setup();
  let cancelled = 0, reads = 0;
  const rec = { owner: "c1", trip: { id: "sams-walk", title: "Sam's walk", stops: [{ id: "a", name: "A", lat: 1, lng: 2 }] }, photos: [{ src: "photos/sams-walk/a.jpg", stop: "a" }] };
  env.MEDIA.get = async (key) => {
    if (key === "trips/sams-walk.json") return { json: async () => structuredClone(rec) };
    if (key !== "photos/sams-walk/a.jpg") return null;
    reads++;
    return { httpEtag: '"e1"', writeHttpMetadata() {}, body: new ReadableStream({ start(c) { c.enqueue(new Uint8Array([0xff, 0xd8, 0xff, 0xd9])); c.close(); }, cancel() { cancelled++; } }) };
  };
  await addCode(store);
  await addCode(store, { id: "c2", name: "Mum", code: "harbour-lantern-77" });
  const sam = cookieOf(await call("/", post({ code: "kiwi-otter-4821" }))), mum = cookieOf(await call("/", post({ code: "harbour-lantern-77" })));
  assert.notEqual((await call("/photos/sams-walk/a.jpg")).status, 200); // signed out
  assert.equal((await call("/photos/sams-walk/a.jpg", { headers: { Cookie: mum } })).status, 404); // not on the trip
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(cancelled, 2);
  const ok = await call("/photos/sams-walk/a.jpg", { headers: { Cookie: sam } });
  assert.equal(ok.status, 200);
  assert.equal((await ok.arrayBuffer()).byteLength, 4);
  assert.equal(reads, 3); // one read each, never a second
});

test("Login codes, My profile and People open in the app's pop-up, never as pages of their own", async () => {
  const { call, store } = setup();
  await addCode(store);
  const sam = cookieOf(await setPassword(call, cookieOf(await call("/", post({ code: "kiwi-otter-4821" })))));
  const asPage = { Accept: "text/html", "X-Hw-Part": "0", Cookie: sam };
  // Opened as a page, it goes to the app, which opens it in the pop-up.
  const page = await call("/account", { headers: asPage });
  assert.equal(page.status, 303);
  assert.equal(page.headers.get("Location"), "/#manage=%2Faccount");
  // Asked for by the app, it is just the contents, and says where it is.
  const part = await call("/account", { headers: { Accept: "text/html", Cookie: sam } });
  assert.equal(part.status, 200);
  assert.equal(part.headers.get("X-Hw-Path"), "/account");
  const html = await part.text();
  assert.match(html, /^<main/);
  assert.doesNotMatch(html, /<html|<nav/);
});


test("photos read their trip's record once, and again only when it has changed", async () => {
  const { photoRecord } = await import("../worker/index.js");
  let etag = '"v1"', bodies = 0;
  const env = { MEDIA: { get: async (key, opts) => {
    if (opts?.onlyIf?.etagDoesNotMatch === etag) return { etag }; // unchanged: no body
    bodies++;
    return { etag, body: {}, json: async () => ({ owner: "c1", trip: { id: "perf-walk", v: etag } }) };
  } } };
  assert.equal((await photoRecord(env, "perf-walk")).trip.v, '"v1"');
  assert.equal((await photoRecord(env, "perf-walk")).trip.v, '"v1"');
  assert.equal(bodies, 1);
  etag = '"v2"';
  assert.equal((await photoRecord(env, "perf-walk")).trip.v, '"v2"');
  assert.equal(bodies, 2);
});

test("a missing image is a 404, never the app's page", async () => {
  const { env, call, store } = setup();
  env.ASSETS.fetch = async () => new Response("<!doctype html>", { headers: { "content-type": "text/html" } });
  await addCode(store);
  const c = cookieOf(await call("/", post({ code: "kiwi-otter-4821" })));
  assert.equal((await call("/assets/photos/x/a-thumb.jpg", { headers: { Cookie: c, "Sec-Fetch-Dest": "image" } })).status, 404);
  // A page still gets the app (or the gate's own answer).
  assert.notEqual((await call("/somewhere", { headers: { Cookie: c, "Sec-Fetch-Dest": "document", Accept: "text/html" } })).status, 404);
});

test("ten wrong passwords for one account pause its password for a while, whichever network they come from", async () => {
  const { PASSWORD_LOCK } = await import("../worker/gate/gate.js");
  const { call, store } = setup();
  await addCode(store);
  await store.update("c1", { name: "Sam", email: "sam@example.com", active: true });
  await setPassword(call, cookieOf(await call("/", post({ code: "kiwi-otter-4821" }))));
  const now = Date.now();
  // Wrong tries from many networks, so the per-network limit never bites.
  for (let i = 0; i < PASSWORD_LOCK.wrong - 1; i++) await store.logSignIn({ at: now - 1000, code_id: "c1", outcome: "wrong", net: `n${i}` });
  const wrong = await call("/", post({ email: "sam@example.com", password: "not the password" }));
  assert.equal(wrong.status, 401);
  assert.equal((await store.signIns(0))[0].code_id, "c1", "a wrong password is counted against the account");
  // Now even the right password waits.
  const locked = await call("/", post({ email: "sam@example.com", password: PW }));
  assert.equal(locked.status, 429);
  assert.match(await locked.text(), /Too many wrong passwords/);
  // Someone else's account is untouched, and an unknown email is counted against nobody.
  await call("/", post({ email: "nobody@example.com", password: "whatever it is" }));
  assert.equal((await store.signIns(0))[0].code_id, "");
  // Once the tries are older than the window, the password works again.
  for (const e of store.events) e.at = now - (PASSWORD_LOCK.minutes + 1) * 60000;
  assert.equal((await call("/", post({ email: "sam@example.com", password: PW }))).status, 303);
});
