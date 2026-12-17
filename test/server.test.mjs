// The plain-server adapters (server/): SQLite as D1, a folder or S3 as R2, and the whole app running on them.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteD1 } from "../server/sqlite.mjs";
import { FsBucket } from "../server/bucket-fs.mjs";
import { S3Bucket } from "../server/bucket-s3.mjs";
import http from "node:http";
import { privateAddress, safeFetch, fetchAt, MAX_BYTES } from "../server/safe-fetch.mjs";
import { bodyLimit, devAllowed } from "../server/node.mjs";
import { RateLimiter } from "../server/ratelimit.mjs";
import { D1Store } from "../worker/gate/store.js";
import { D1OAuthStore } from "../worker/oauth/store.js";
import { handle } from "../worker/index.js";

const tmp = () => mkdtempSync(join(tmpdir(), "hw-"));

test("SQLite runs every migration and answers like D1", async () => {
  const db = new SqliteD1(":memory:");
  assert.ok(db.migrate("migrations").length >= 1);
  assert.deepEqual(db.migrate("migrations"), []); // once each
  const store = new D1Store(db);
  await store.insert({ id: "p1", name: "", email: "a@example.com", role: "user", note: "", code_hash: "h1", created_at: 1 });
  assert.equal((await store.byEmail("A@example.com")).id, "p1");
  await store.setGrant("p1", "trip-a", "edit");
  assert.deepEqual(await store.grantsFor("p1"), { "trip-a": "edit" });
  await store.forgetTrip("trip-a");
  assert.deepEqual(await store.grantsFor("p1"), {});
  const oauth = new D1OAuthStore(db);
  await oauth.putGrant({ hash: "g", kind: "code", client_id: "c", who: "p1", code_hash: "h1", expires_at: Date.now() + 1e5 });
  assert.equal((await oauth.takeGrant("g", "code")).who, "p1");
  assert.equal(await oauth.takeGrant("g", "code"), null); // used once
  await store.remove("p1");
  assert.equal(await store.get("p1"), null);
});

test("the folder bucket stores, lists, answers 304s and never leaves its folder", async () => {
  const dir = tmp();
  const b = new FsBucket(dir);
  await b.put("trips/a.json", JSON.stringify({ x: 1 }), { httpMetadata: { contentType: "application/json" } });
  await b.put("photos/a/1.jpg", new Uint8Array([0xff, 0xd8, 0xff]));
  await b.put("photos/a/2.jpg", new Uint8Array([0xff, 0xd8, 0xff, 1]));
  assert.deepEqual(await (await b.get("trips/a.json")).json(), { x: 1 });
  assert.deepEqual((await b.list({ prefix: "photos/a/" })).objects.map((o) => o.key), ["photos/a/1.jpg", "photos/a/2.jpg"]);
  const page = await b.list({ prefix: "photos/", limit: 1 });
  assert.equal(page.truncated, true);
  assert.deepEqual((await b.list({ prefix: "photos/", cursor: page.cursor })).objects.map((o) => o.key), ["photos/a/2.jpg"]);
  const o = await b.get("photos/a/1.jpg");
  assert.ok("body" in o);
  assert.ok(!("body" in (await b.get("photos/a/1.jpg", { onlyIf: new Headers({ "if-none-match": o.httpEtag }) }))));
  await b.delete(["photos/a/1.jpg"]);
  assert.equal(await b.get("photos/a/1.jpg"), null);
  await assert.rejects(() => b.get("../outside"));
  await assert.rejects(() => b.put("photos/../../x", "no"));
  rmSync(dir, { recursive: true });
});

test("the folder bucket writes only if unchanged when asked, as R2 does", async () => {
  const b = new FsBucket(mkdtempSync(join(tmpdir(), "hw-etag-")));
  const first = await b.put("trips/t.json", "one");
  assert.equal(await b.put("trips/t.json", "two", { onlyIf: { etagMatches: "nope" } }), null);
  assert.equal(await (await b.get("trips/t.json")).text(), "one");
  assert.ok(await b.put("trips/t.json", "two", { onlyIf: { etagMatches: first.etag } }));
  assert.equal(await (await b.get("trips/t.json")).text(), "two");
  // Two writers that read the same version: only the first gets through.
  const both = await Promise.all([b.put("trips/t.json", "a", { onlyIf: { etagMatches: (await b.head("trips/t.json")).etag } }), b.put("trips/t.json", "b", { onlyIf: { etagMatches: (await b.head("trips/t.json")).etag } })]);
  assert.equal(both.filter(Boolean).length, 1);
});

test("the S3 bucket reads S3's list answers", async () => {
  const b = new S3Bucket({ bucket: "trips", endpoint: "https://s3.example.com", accessKeyId: "k", secretAccessKey: "s" });
  const seen = [];
  b.aws = { fetch: async (url, init = {}) => {
    seen.push(`${init.method || "GET"} ${url}`);
    if (String(url).includes("list-type=2")) return new Response(`<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>t&amp;2</NextContinuationToken>
      <Contents><Key>trips/a&amp;b.json</Key><Size>3</Size><ETag>"e1"</ETag><LastModified>2026-01-01T00:00:00Z</LastModified></Contents></ListBucketResult>`);
    if ((init.method || "GET") === "GET") return new Response('{"ok":1}', { headers: { etag: '"e1"', "content-type": "application/json" } });
    return new Response(null, { status: 200, headers: { etag: '"e2"' } });
  } };
  const page = await b.list({ prefix: "trips/" });
  assert.deepEqual(page.objects.map((o) => o.key), ["trips/a&b.json"]);
  assert.equal(page.cursor, "t&2");
  assert.deepEqual(await (await b.get("trips/x y.json")).json(), { ok: 1 });
  assert.match(seen[1], /trips\/trips\/x%20y\.json$/);
  await b.put("photos/a/1.jpg", new Uint8Array([1]), { httpMetadata: { contentType: "image/jpeg" } });
  assert.match(seen[2], /^PUT /);
});

test("links given to Claude can't reach private addresses", async () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "::1", "::", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "100.64.0.1", "192.0.0.8",
    // IPv4 addresses in IPv6 clothing, as a link's host comes out of new URL(): [::ffff:127.0.0.1] is ::ffff:7f00:1.
    "::ffff:7f00:1", "::ffff:a9fe:a9fe", "::7f00:1", "64:ff9b::7f00:1", "2002:7f00:1::", "not-an-address"]) assert.ok(privateAddress(ip), ip);
  for (const ip of ["8.8.8.8", "2606:4700::1111", "172.32.0.1", "::ffff:8.8.8.8", "64:ff9b::808:808"]) assert.ok(!privateAddress(ip), ip);
  assert.equal(new URL("https://[::ffff:127.0.0.1]/").hostname, "[::ffff:7f00:1]");
  await assert.rejects(safeFetch("https://[::ffff:127.0.0.1]/"), /public internet/);
  await assert.rejects(safeFetch("http://127.0.0.1:1/"), /public internet/);
});

test("a link is fetched from the address that was checked, and a huge answer is dropped", async () => {
  const server = http.createServer((req, res) => {
    if (req.url === "/big") { res.writeHead(200); const chunk = Buffer.alloc(1024 * 1024); const more = () => { while (res.write(chunk)); res.once("drain", more); }; res.on("error", () => {}); return more(); }
    res.writeHead(200, { "content-type": "image/jpeg" }); res.end(`hello ${req.headers.host}`);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port, here = { address: "127.0.0.1", family: 4 };
  // The name doesn't exist: only the address given is used.
  const res = await fetchAt(new URL(`http://photos.example.invalid:${port}/a.jpg`), here);
  assert.equal(await res.text(), `hello photos.example.invalid:${port}`);
  assert.ok(MAX_BYTES < 64 * 1024 * 1024);
  await assert.rejects(fetchAt(new URL(`http://photos.example.invalid:${port}/big`), here), /Too large/);
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});

test("uploads are capped, tightly before sign-in, and DEV_USER is off on a server set up for real use", () => {
  assert.equal(bodyLimit("/"), 1024 * 1024);
  assert.equal(bodyLimit("/oauth/register"), 1024 * 1024);
  assert.ok(bodyLimit("/api/photos/a/b.jpg") >= 12 * 1024 * 1024);
  assert.ok(bodyLimit("/mcp") >= 12 * 1024 * 1024);
  assert.equal(devAllowed({ DEV_USER: "dev" }), true);
  assert.equal(devAllowed({ DEV_USER: "dev", NODE_ENV: "production" }), false);
  assert.equal(devAllowed({ DEV_USER: "dev", TRUST_PROXY: "1" }), false);
  assert.equal(devAllowed({ DEV_USER: "dev", PUBLIC_URL: "https://trips.example.com" }), false);
  assert.equal(devAllowed({}), false);
});

test("the rate limiter allows ten a minute per network", async () => {
  const r = new RateLimiter({ limit: 10, period: 60 });
  for (let i = 0; i < 10; i++) assert.ok((await r.limit({ key: "a" })).success);
  assert.equal((await r.limit({ key: "a" })).success, false);
  assert.ok((await r.limit({ key: "b" })).success);
});

test("the whole app runs on SQLite and a folder", async () => {
  const dir = tmp();
  const db = new SqliteD1(join(dir, "db.sqlite"));
  db.migrate("migrations");
  const env = { DB: db, MEDIA: new FsBucket(join(dir, "media")), SESSION_SECRET: "s".repeat(40), ADMIN_CODE: "Admin Code 12345",
    ASSETS: { fetch: async (req) => (new URL(req.url).pathname === "/_data/trips.json" ? Response.json([]) : new Response("app", { headers: { "content-type": "text/html" } })) } };
  const B = "https://trips.example.com";
  const call = (path, init = {}) => handle(new Request(B + path, init), env);
  const login = await call("/", { method: "POST", headers: { Origin: B, "content-type": "application/x-www-form-urlencoded" }, body: "admin=1&admin_code=Admin+Code+12345" });
  assert.equal(login.status, 303);
  const H = { Cookie: login.headers.get("set-cookie").split(";")[0] };
  const trip = { id: "walk", title: "A walk", stops: [{ id: "a", name: "A", lat: 51.5, lng: -0.1 }] };
  assert.equal((await call("/api/trips/walk", { method: "PUT", headers: { ...H, "content-type": "application/json" }, body: JSON.stringify({ trip }) })).status, 200);
  assert.deepEqual((await (await call("/api/trips", { headers: H })).json()).map((t) => t.id), ["walk"]);
  assert.equal((await call("/api/photos/walk/a.jpg", { method: "PUT", headers: { ...H, "content-type": "image/jpeg" }, body: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]) })).status, 200);
  assert.equal((await call("/photos/walk/a.jpg", { headers: H })).status, 200);
  assert.equal((await call("/photos/walk/a.jpg")).status, 401);
  rmSync(dir, { recursive: true });
});
