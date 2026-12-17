// An R2-shaped bucket over a folder on disk, so the Worker's code runs unchanged on a plain server. Each object is a
// file; its content type sits beside it in <file>.meta.json. Keys never leave the folder.
import { mkdir, readFile, writeFile, rm, stat, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, join, resolve, sep, relative } from "node:path";
import { R2Object, bytesOf } from "./r2-object.mjs";

export class FsBucket {
  constructor(root) { this.root = resolve(root); }
  path(key) {
    const p = resolve(this.root, String(key));
    if (!key || p === this.root || !p.startsWith(this.root + sep) || /(^|\/)\.\.(\/|$)/.test(key) || key.endsWith(".meta.json")) throw new Error(`Bad key: ${key}`);
    return p;
  }
  async head(key) {
    const p = this.path(key);
    try {
      const s = await stat(p);
      if (!s.isFile()) return null;
      const meta = JSON.parse(await readFile(p + ".meta.json", "utf8").catch(() => "{}"));
      return new R2Object(key, { size: s.size, etag: meta.etag || `${s.size}-${s.mtimeMs}`, uploaded: s.mtime, httpMetadata: meta.httpMetadata || {} });
    } catch { return null; }
  }
  async get(key, opts = {}) {
    const h = await this.head(key);
    if (!h) return null;
    const inm = opts.onlyIf instanceof Headers ? opts.onlyIf.get("if-none-match") : opts.onlyIf?.etagDoesNotMatch;
    if (inm && inm.replace(/"/g, "") === h.etag) return h; // no body: the caller answers 304
    return h.withBody(await readFile(this.path(key)));
  }
  // onlyIf.etagMatches writes only if the file is unchanged since it was read, as R2 does (worker/likeness.js uses it
  // so a save made meanwhile is never overwritten). Writes to one key take turns, so the check and the write can't
  // be split by another write.
  put(key, value, opts = {}) {
    const turn = (this.turns ||= new Map()).get(key) || Promise.resolve();
    const run = turn.then(() => this.putNow(key, value, opts));
    const done = run.catch(() => {});
    this.turns.set(key, done);
    done.then(() => { if (this.turns.get(key) === done) this.turns.delete(key); });
    return run;
  }
  async putNow(key, value, opts) {
    const p = this.path(key);
    const bytes = await bytesOf(value);
    const want = opts.onlyIf?.etagMatches;
    if (want) {
      const meta = JSON.parse(await readFile(p + ".meta.json", "utf8").catch(() => "{}"));
      if (meta.etag !== String(want).replace(/"/g, "")) return null;
    }
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, bytes);
    const etag = createHash("md5").update(bytes).digest("hex");
    await writeFile(p + ".meta.json", JSON.stringify({ etag, httpMetadata: opts.httpMetadata || {} }));
    return new R2Object(key, { size: bytes.byteLength, etag, uploaded: new Date(), httpMetadata: opts.httpMetadata || {} });
  }
  async delete(keys) {
    for (const key of [].concat(keys)) { const p = this.path(key); await rm(p, { force: true }); await rm(p + ".meta.json", { force: true }); }
  }
  async list({ prefix = "", cursor, limit = 1000 } = {}) {
    const all = [];
    const walk = async (dir) => {
      let entries;
      try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        const full = join(dir, e.name);
        if (e.isDirectory()) await walk(full);
        else if (!e.name.endsWith(".meta.json")) {
          const key = relative(this.root, full).split(sep).join("/");
          if (key.startsWith(prefix)) all.push(key);
        }
      }
    };
    // Only walk the folder the prefix names.
    const base = prefix.includes("/") ? prefix.slice(0, prefix.lastIndexOf("/")) : "";
    await walk(base ? join(this.root, base) : this.root);
    all.sort();
    const start = cursor ? all.findIndex((k) => k > cursor) : 0;
    const page = start < 0 ? [] : all.slice(start, start + limit);
    const objects = await Promise.all(page.map((k) => this.head(k)));
    const truncated = start >= 0 && start + limit < all.length;
    return { objects: objects.filter(Boolean), truncated, cursor: truncated ? page[page.length - 1] : undefined, delimitedPrefixes: [] };
  }
}
