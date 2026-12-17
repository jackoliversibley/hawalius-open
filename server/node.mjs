#!/usr/bin/env node
// Hawalius on any server: the same code as the Cloudflare Worker (worker/index.js), with SQLite for the database and
// a folder or any S3-compatible store for photos and trips. `npm run build && npm start`, or the Docker image.
// Settings are environment variables (or a .env file next to package.json); see .env.example.
import http from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { handle } from "../worker/index.js";
import { cleanUp } from "../worker/cleanup.js";
import { backfill } from "../worker/likeness.js";
import { SqliteD1 } from "./sqlite.mjs";
import { FsBucket } from "./bucket-fs.mjs";
import { S3Bucket } from "./bucket-s3.mjs";
import { Assets } from "./assets.mjs";
import { RateLimiter } from "./ratelimit.mjs";
import { safeFetch } from "./safe-fetch.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// .env (KEY=value per line) for anything not already set.
const dotenv = join(root, ".env");
if (existsSync(dotenv)) {
  for (const line of readFileSync(dotenv, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
}
const E = process.env;

export function makeEnv(e = E) {
  const data = e.DATA_DIR || join(root, "data");
  const db = new SqliteD1(e.DATABASE_FILE || join(data, "hawalius.db"));
  const applied = db.migrate(join(root, "migrations"));
  if (applied.length) console.log(`Database: applied ${applied.join(", ")}`);
  const MEDIA = e.STORAGE === "s3"
    ? new S3Bucket({ bucket: e.S3_BUCKET, region: e.S3_REGION || "auto", endpoint: e.S3_ENDPOINT, accessKeyId: e.S3_ACCESS_KEY_ID, secretAccessKey: e.S3_SECRET_ACCESS_KEY, pathStyle: e.S3_PATH_STYLE !== "false" })
    : new FsBucket(e.MEDIA_DIR || join(data, "media"));
  const dist = join(root, "dist");
  if (!existsSync(join(dist, "index.html"))) console.warn("dist/ is missing: run npm run build first.");
  return {
    DB: db, MEDIA, ASSETS: new Assets(dist),
    LOGIN_LIMIT: new RateLimiter({ limit: 10, period: 60 }),
    SAFE_FETCH: safeFetch,
    SESSION_SECRET: e.SESSION_SECRET, ADMIN_CODE: e.ADMIN_CODE, DEV_USER: e.DEV_USER,
    SOURCE_URL: e.SOURCE_URL, SITE_OPERATOR: e.SITE_OPERATOR, SITE_CONTACT: e.SITE_CONTACT, SITE_LAW: e.SITE_LAW, SITE_HOSTING: e.SITE_HOSTING,
    VALHALLA_URL: e.VALHALLA_URL, OVERPASS_URL: e.OVERPASS_URL, NO_MAPS: e.NO_MAPS,
  };
}

// Who is asking: the socket's address, or the first address a proxy you trust put in front of it. Headers that
// claim an address are dropped unless TRUST_PROXY says they come from your own proxy, so nobody can dodge the
// sign-in rate limit by sending one.
function clientIp(req) {
  const direct = req.socket.remoteAddress || "unknown";
  if (E.TRUST_PROXY === "cloudflare" && req.headers["cf-connecting-ip"]) return String(req.headers["cf-connecting-ip"]);
  if (E.TRUST_PROXY === "1" || E.TRUST_PROXY === "true") {
    const xff = String(req.headers["x-forwarded-for"] || "").split(",").map((s) => s.trim()).filter(Boolean);
    if (xff.length) return xff[xff.length - 1];
  }
  return direct.replace(/^::ffff:/, "");
}

function toRequest(req) {
  const proto = E.TRUST_PROXY && req.headers["x-forwarded-proto"] ? String(req.headers["x-forwarded-proto"]).split(",")[0] : req.socket.encrypted ? "https" : "http";
  const base = E.PUBLIC_URL ? new URL(E.PUBLIC_URL) : new URL(`${proto}://${req.headers.host || "localhost"}`);
  const url = new URL(req.url, base.origin);
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (["cf-connecting-ip", "x-forwarded-for", "x-real-ip", "true-client-ip", "cf-ipcountry"].includes(k)) continue;
    for (const one of [].concat(v)) headers.append(k, one);
  }
  headers.set("CF-Connecting-IP", clientIp(req));
  if (E.TRUST_PROXY === "cloudflare" && req.headers["cf-ipcountry"]) headers.set("CF-IPCountry", String(req.headers["cf-ipcountry"]));
  const body = req.method === "GET" || req.method === "HEAD" ? undefined : req;
  return new Request(url, { method: req.method, headers, body, duplex: "half" });
}

async function send(res, response) {
  const headers = {};
  for (const [k, v] of response.headers) {
    if (k === "set-cookie") continue;
    headers[k] = v;
  }
  const cookies = response.headers.getSetCookie?.() || [];
  if (cookies.length) headers["set-cookie"] = cookies;
  // Session cookies are Secure: browsers keep them on https, and on http://localhost for trying it out.
  res.writeHead(response.status, headers);
  if (!response.body) return res.end();
  for await (const chunk of response.body) if (!res.write(chunk)) await new Promise((r) => res.once("drain", r));
  res.end();
}

export function serve(env = makeEnv(), port = +(E.PORT || 8787), host = E.HOST || "0.0.0.0") {
  const server = http.createServer(async (req, res) => {
    try { await send(res, await handle(toRequest(req), env)); }
    catch (e) { console.error(e); if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain" }); res.end("Something went wrong"); }
  });
  server.listen(port, host, () => console.log(`Hawalius on http://${host === "0.0.0.0" ? "localhost" : host}:${port}`));
  if (String(env.SESSION_SECRET || "").length < 32 || String(env.ADMIN_CODE || "").length < 12)
    console.warn("Not set up yet: set SESSION_SECRET (32+ characters, openssl rand -base64 32) and ADMIN_CODE (12+) in .env. Until then every page says so.");
  // The daily clean-up (deleted trips' photos after 3 days, old sign-in records), as the Worker's cron does.
  const daily = () => cleanUp(env).then((d) => d.trips.length && console.log(`Clean-up: removed ${d.trips.join(", ")}`)).catch((e) => console.error("Clean-up failed", e));
  setTimeout(daily, 60_000);
  setInterval(daily, 864e5).unref();
  // Every 5 minutes, scores and similarity fingerprints for photos that have none (worker/likeness.js), as the
  // Worker's second cron does.
  const fill = () => backfill(env).catch((e) => console.error("Photo scores failed", e));
  setInterval(fill, 5 * 60_000).unref();
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) serve();
