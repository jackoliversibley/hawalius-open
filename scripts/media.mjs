// Reads or writes one file in your own server's storage (the folder or S3 store in .env, as npm start uses), for
// scripts that run outside the server, such as scripts/tag-photos.py --server:
//   node scripts/media.mjs get <key> <file>
//   node scripts/media.mjs put <key> <file> [content-type]
import { readFileSync, writeFileSync } from "node:fs";
import { makeEnv } from "../server/node.mjs";

const [cmd, key, file, type] = process.argv.slice(2);
if (!["get", "put"].includes(cmd) || !key || !file) {
  console.error("Usage: node scripts/media.mjs get <key> <file> | put <key> <file> [content-type]");
  process.exit(2);
}
const media = makeEnv().MEDIA;
if (cmd === "get") {
  const o = await media.get(key);
  if (!o) { console.error(`Not found: ${key}`); process.exit(1); }
  writeFileSync(file, new Uint8Array(await o.arrayBuffer()));
} else {
  await media.put(key, readFileSync(file), type ? { httpMetadata: { contentType: type } } : undefined);
}
