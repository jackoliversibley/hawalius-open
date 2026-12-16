// GET /api/trips/<id>/export?want=html,photos,...: the trip's export (scripts/export-files.mjs) streamed as a zip,
// so the browser's own downloads list owns it: it carries on if the page is left, and nothing waits on the server.
// Files go in as they are read from R2, stored rather than compressed (photos are compressed already), so the
// Worker does little but copy. For the trip's admins (site admins, its Trip admins).
import { Zip, ZipPassThrough } from "fflate";
import { EXPORTS, exportEntries } from "../scripts/export-files.mjs";
import { photoBook, BOOK_FONTS, BOOK_SIZES } from "./pdf.js";

const IDS = new Set(EXPORTS.map(([id]) => id));

// Satellite maps for the photo book: Sentinel-2 cloudless 2016 by EOX (CC BY 4.0, credited in the book). One WMS
// image per map; if that fails, a few of the same imagery's tiles, coarser.
const WMS = "https://tiles.maps.eox.at/wms?service=WMS&request=GetMap&version=1.1.1&layers=s2cloudless&styles=&srs=EPSG:3857&format=image/jpeg";
const TILES = "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg";
const WORLD = 40075016.68557849;
const jpeg = async (url) => {
  const r = await fetch(url, { headers: { "user-agent": "Hawalius photo book" }, cf: { cacheTtl: 86400 * 30, cacheEverything: true } });
  if (!r.ok) return null;
  const b = new Uint8Array(await r.arrayBuffer());
  return b[0] === 0xff && b[1] === 0xd8 ? b : null;
};
export async function satellite(v, w, h) {
  const bbox = [(v.x0 - 0.5) * WORLD, (0.5 - v.y1) * WORLD, (v.x1 - 0.5) * WORLD, (0.5 - v.y0) * WORLD].map((n) => n.toFixed(1)).join(",");
  const one = await jpeg(`${WMS}&bbox=${bbox}&width=${w}&height=${h}`).catch(() => null);
  if (one) return [{ ...v, bytes: one }];
  // Tiles: the finest zoom that needs at most 12.
  let z = 14;
  const span = (z) => (Math.floor(v.x1 * 2 ** z) - Math.floor(v.x0 * 2 ** z) + 1) * (Math.floor(v.y1 * 2 ** z) - Math.floor(v.y0 * 2 ** z) + 1);
  while (z > 1 && span(z) > 12) z--;
  const n = 2 ** z, out = [];
  for (let x = Math.floor(v.x0 * n); x <= Math.floor(v.x1 * n); x++) for (let y = Math.floor(v.y0 * n); y <= Math.floor(v.y1 * n); y++) {
    const bytes = await jpeg(TILES.replace("{z}", z).replace("{x}", ((x % n) + n) % n).replace("{y}", y)).catch(() => null);
    if (bytes) out.push({ x0: x / n, x1: (x + 1) / n, y0: y / n, y1: (y + 1) / n, bytes });
  }
  return out;
}

export function exportResponse(request, env, trip, url) {
  const want = new Set((url.searchParams.get("want") || "html,data").split(",").filter((x) => IDS.has(x)));
  if (!want.size) return new Response(JSON.stringify({ error: "Choose something to export" }), { status: 400, headers: { "content-type": "application/json" } });
  const photos = trip.photos || [];
  const plain = { ...trip, photos: undefined };

  // A photo from R2, or from the files shipped with the site for a built-in trip.
  const getPhoto = async (src) => {
    if (!/^photos\/[\w./-]+$/.test(src) || src.includes("..")) return null;
    const o = await env.MEDIA.get(src);
    if (o) return new Uint8Array(await o.arrayBuffer());
    const r = await env.ASSETS.fetch(new Request(new URL("/" + src, url)));
    return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
  };
  const font = async (f) => { try { const r = await env.ASSETS.fetch(new Request(new URL(`/_data/fonts/${f}`, url))); return r.ok ? new Uint8Array(await r.arrayBuffer()) : null; } catch { return null; } };
  const q = (k) => url.searchParams.get(k);
  const style = BOOK_FONTS[q("book")] ? q("book") : "atlas";
  const book = { style, size: BOOK_SIZES[q("size")] ? q("size") : "A4", orient: q("orient") === "landscape" ? "landscape" : "portrait" };
  const pdf = async (t, ps, get) => {
    const fonts = {};
    for (const [role, file] of Object.entries(BOOK_FONTS[style])) fonts[role] = await font(file);
    return photoBook(t, ps, get, { ...book, fonts, getMap: env.NO_MAPS ? null : satellite });
  };

  const { readable, writable } = new TransformStream();
  const out = writable.getWriter();
  const zip = new Zip((err, chunk, final) => {
    if (err) { out.abort(err).catch(() => {}); return; }
    out.write(chunk).catch(() => {});
    if (final) out.close().catch(() => {});
  });
  (async () => {
    try {
      for await (const [path, bytes] of exportEntries(plain, photos, want, getPhoto, () => {}, { pdf })) {
        await out.ready;
        const f = new ZipPassThrough(path);
        zip.add(f);
        f.push(bytes, true);
      }
      zip.end();
    } catch (e) { out.abort(e).catch(() => {}); }
  })();
  return new Response(readable, {
    headers: {
      "content-type": "application/zip",
      "content-disposition": `attachment; filename="${trip.id}-export.zip"`,
      "cache-control": "no-store",
    },
  });
}
