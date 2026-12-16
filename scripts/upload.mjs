#!/usr/bin/env node
// Uploads trip photos to the R2 bucket: the web copies (public/photos/<trip-id>/, made by npm run photos) under
// photos/, which the site serves, and any originals in photos/<trip-id>/ under originals/, a private backup the site
// never serves. Usage:
//   npm run upload               to Cloudflare R2, with your own wrangler login (npx wrangler login once)
//   npm run upload -- --server   to your own server's storage (the folder or S3 store in .env, as npm start uses)
// Only new or changed files are sent: .cache/uploaded.json remembers what went up. --force sends everything.
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const cfg = JSON.parse(readFileSync(join(root, "wrangler.jsonc"), "utf8").replace(/^\s*\/\/.*$/gm, ""));
const server = process.argv.includes("--server");
const bucket = server ? { bucket_name: "this server's storage" } : cfg.r2_buckets[0];
const media = server ? (await import("../server/node.mjs")).makeEnv().MEDIA : null;
const force = process.argv.includes("--force");
const memo = join(root, ".cache", server ? "uploaded-server.json" : "uploaded.json");
mkdirSync(dirname(memo), { recursive: true });
const done = !force && existsSync(memo) ? JSON.parse(readFileSync(memo, "utf8")) : {};

const files = [];
const base = join(root, "public", "photos");
for (const trip of readdirSync(base).filter((d) => statSync(join(base, d)).isDirectory()))
  for (const f of readdirSync(join(base, trip)).filter((f) => f.endsWith(".jpg"))) files.push({ key: `photos/${trip}/${f}`, file: join(base, trip, f) });
const orig = join(root, "photos");
const walk = (dir, rel) => { for (const e of readdirSync(dir, { withFileTypes: true })) {
  if (e.isDirectory()) walk(join(dir, e.name), `${rel}/${e.name}`);
  else if (!e.name.startsWith(".")) files.push({ key: `originals${rel}/${e.name}`, file: join(dir, e.name), raw: true });
} };
if (existsSync(orig)) walk(orig, "");

const todo = files.filter(({ key, file }) => {
  const hash = createHash("sha1").update(readFileSync(file)).digest("hex");
  return done[key] !== hash && (done[key + "#"] = hash);
});
console.log(`${files.length} files, ${todo.length} to upload to ${bucket.bucket_name}`);
let n = 0;
const bin = join(root, "node_modules", ".bin", "wrangler");
async function put({ key, file, raw }) {
  if (media) {
    await media.put(key, readFileSync(file), raw ? {} : { httpMetadata: { contentType: "image/jpeg", cacheControl: "public, max-age=31536000, immutable" } });
    done[key] = done[key + "#"]; delete done[key + "#"];
    if (++n % 20 === 0) { writeFileSync(memo, JSON.stringify(done)); console.log(`${n}/${todo.length}`); }
    return;
  }
  const args = ["r2", "object", "put", `${bucket.bucket_name}/${key}`, "--file", file, "--remote"];
  if (!raw) args.push("--content-type", "image/jpeg", "--cache-control", "public, max-age=31536000, immutable");
  if (bucket.jurisdiction) args.push("--jurisdiction", bucket.jurisdiction);
  await run(existsSync(bin) ? bin : "npx", existsSync(bin) ? args : ["--yes", "wrangler", ...args]);
  done[key] = done[key + "#"]; delete done[key + "#"];
  if (++n % 20 === 0) { writeFileSync(memo, JSON.stringify(done)); console.log(`${n}/${todo.length}`); }
}
const queue = [...todo];
await Promise.all(Array.from({ length: 6 }, async () => { while (queue.length) await put(queue.shift()); }));
for (const k of Object.keys(done)) if (k.endsWith("#")) delete done[k];
writeFileSync(memo, JSON.stringify(done));
console.log(`Uploaded ${n} files`);
