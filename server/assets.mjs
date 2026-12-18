// The built app (dist/) as the Worker's ASSETS binding: files by path, and index.html for any other page, like
// Cloudflare's "single-page-application" handling.
import { readFile, stat } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon", ".woff2": "font/woff2",
  ".m4a": "audio/mp4", ".mp3": "audio/mpeg", ".woff": "font/woff", ".ttf": "font/ttf", ".txt": "text/plain; charset=utf-8", ".webmanifest": "application/manifest+json",
};

export class Assets {
  constructor(dir) { this.dir = resolve(dir); }
  async file(path) {
    const p = resolve(this.dir, "." + decodeURIComponent(path));
    if (p !== this.dir && !p.startsWith(this.dir + sep)) return null;
    try {
      const s = await stat(p);
      if (s.isDirectory()) return this.file(path.replace(/\/?$/, "/index.html"));
      return { body: await readFile(p), type: TYPES[extname(p).toLowerCase()] || "application/octet-stream", mtime: s.mtimeMs, size: s.size };
    } catch { return null; }
  }
  async fetch(request) {
    const url = new URL(request.url);
    let f = await this.file(url.pathname);
    let status = 200;
    if (!f) {
      // A page of the app: index.html. A missing file (it has an extension): 404.
      if (extname(url.pathname)) return new Response("Not found", { status: 404 });
      f = await this.file("/index.html");
      if (!f) return new Response("Not found", { status: 404 });
    }
    const etag = `"${f.size}-${Math.floor(f.mtime)}"`;
    const headers = { "content-type": f.type, etag, "cache-control": "public, max-age=0, must-revalidate" };
    if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
    return new Response(request.method === "HEAD" ? null : f.body, { status, headers });
  }
}
