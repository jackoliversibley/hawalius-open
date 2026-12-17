// An R2-shaped bucket over any S3-compatible store (AWS S3, Backblaze B2, MinIO, Wasabi, Scaleway, R2 itself through
// its S3 API...), signed with aws4fetch. Set S3_BUCKET, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY and, for
// anything but AWS, S3_ENDPOINT (for example https://s3.eu-central-003.backblazeb2.com).
import { AwsClient } from "aws4fetch";
import { R2Object, bytesOf } from "./r2-object.mjs";

const unxml = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const tag = (xml, name) => { const m = xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`)); return m ? unxml(m[1]) : ""; };

export class S3Bucket {
  constructor({ bucket, region = "auto", endpoint, accessKeyId, secretAccessKey, pathStyle = true }) {
    if (!bucket || !accessKeyId || !secretAccessKey) throw new Error("S3 storage needs S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY");
    this.aws = new AwsClient({ accessKeyId, secretAccessKey, region, service: "s3" });
    const base = (endpoint || `https://s3.${region}.amazonaws.com`).replace(/\/$/, "");
    this.base = pathStyle ? `${base}/${bucket}` : base.replace("://", `://${bucket}.`);
  }
  url(key, query = "") { return `${this.base}/${String(key).split("/").map(encodeURIComponent).join("/")}${query}`; }
  object(key, res) {
    const meta = {};
    if (res.headers.get("content-type")) meta.contentType = res.headers.get("content-type");
    if (res.headers.get("cache-control")) meta.cacheControl = res.headers.get("cache-control");
    return new R2Object(key, { size: +res.headers.get("content-length") || 0, etag: (res.headers.get("etag") || "").replace(/"/g, ""),
      uploaded: new Date(res.headers.get("last-modified") || Date.now()), httpMetadata: meta });
  }
  async head(key) {
    const res = await this.aws.fetch(this.url(key), { method: "HEAD" });
    return res.ok ? this.object(key, res) : null;
  }
  async get(key, opts = {}) {
    const headers = {};
    const inm = opts.onlyIf instanceof Headers ? opts.onlyIf.get("if-none-match") : opts.onlyIf?.etagDoesNotMatch;
    if (inm) headers["if-none-match"] = inm;
    const res = await this.aws.fetch(this.url(key), { headers });
    if (res.status === 304) return this.head(key);
    if (!res.ok) return null;
    return this.object(key, res).withBody(new Uint8Array(await res.arrayBuffer()));
  }
  async put(key, value, opts = {}) {
    const bytes = await bytesOf(value);
    const m = opts.httpMetadata || {};
    const headers = { "content-type": m.contentType || "application/octet-stream", ...(m.cacheControl ? { "cache-control": m.cacheControl } : {}) };
    // onlyIf.etagMatches: only if unchanged since it was read (If-Match: AWS S3, R2 and most others honour it).
    if (opts.onlyIf?.etagMatches) headers["if-match"] = `"${String(opts.onlyIf.etagMatches).replace(/"/g, "")}"`;
    const res = await this.aws.fetch(this.url(key), { method: "PUT", body: bytes, headers });
    if (res.status === 412) return null;
    if (!res.ok) throw new Error(`S3 put ${key}: ${res.status} ${await res.text()}`);
    return new R2Object(key, { size: bytes.byteLength, etag: (res.headers.get("etag") || "").replace(/"/g, ""), httpMetadata: m });
  }
  async delete(keys) {
    const list = [].concat(keys);
    for (let i = 0; i < list.length; i += 16) {
      await Promise.all(list.slice(i, i + 16).map(async (k) => {
        const res = await this.aws.fetch(this.url(k), { method: "DELETE" });
        if (!res.ok && res.status !== 404) throw new Error(`S3 delete ${k}: ${res.status}`);
      }));
    }
  }
  async list({ prefix = "", cursor, limit = 1000 } = {}) {
    const q = new URLSearchParams({ "list-type": "2", prefix, "max-keys": String(limit) });
    if (cursor) q.set("continuation-token", cursor);
    const res = await this.aws.fetch(`${this.base}/?${q}`);
    if (!res.ok) throw new Error(`S3 list: ${res.status} ${await res.text()}`);
    const xml = await res.text();
    const objects = [...xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)].map(([, c]) => new R2Object(tag(c, "Key"), {
      size: +tag(c, "Size") || 0, etag: tag(c, "ETag").replace(/"/g, ""), uploaded: new Date(tag(c, "LastModified") || Date.now()) }));
    const truncated = tag(xml, "IsTruncated") === "true";
    return { objects, truncated, cursor: truncated ? tag(xml, "NextContinuationToken") : undefined, delimitedPrefixes: [] };
  }
}
