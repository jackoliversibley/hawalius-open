#!/usr/bin/env node
// Bakes satellite imagery for every trip into imagery/, for previews and offline use where live tiles can't load.
// Usage: npm run imagery            (source and zoom from imagery in src/config.js)
//        npm run imagery -- --url "http://localhost:9000/{z}/{x}/{y}.jpg"   (any XYZ tile source)
// For each trip it writes one overview image, one per stop and a sharper one per named place, each a mosaic of
// Web Mercator tiles saved as JPEG, plus imagery/<trip-id>.json listing their bounds. Tiles are cached in .cache/.
// Commit imagery/ so previews can be rebuilt anywhere without re-downloading: run this, then npm run build:preview.
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import sharp from "sharp";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const sandbox = { window: {} };
vm.runInNewContext(readFileSync(join(root, "src/config.js"), "utf8"), sandbox);
const cfg = sandbox.window.TRAVEL_CONFIG.imagery;
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const URL_T = arg("--url") || cfg.url;
const MAXZ = +(arg("--max-zoom") || cfg.maxZoom || 14);
const T = 256;

// Web Mercator helpers
const lng2x = (lng, z) => ((lng + 180) / 360) * 2 ** z;
const lat2y = (lat, z) => { const r = (lat * Math.PI) / 180; return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z; };
const x2lng = (x, z) => (x / 2 ** z) * 360 - 180;
const y2lat = (y, z) => { const n = Math.PI - (2 * Math.PI * y) / 2 ** z; return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))); };

async function tile(z, x, y) {
  const file = join(root, ".cache", "tiles", String(z), String(x), `${y}.img`);
  if (existsSync(file)) return readFileSync(file);
  const url = URL_T.replace("{z}", z).replace("{x}", x).replace("{y}", y).replace("{s}", "a");
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": "hawalius imagery baker" } });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`${res.status} for ${url}`);
      const buf = Buffer.from(await res.arrayBuffer());
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, buf);
      return buf;
    } catch (e) {
      if (attempt === 2) throw e;
      await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    }
  }
}

// The highest zoom (up to MAXZ) at which the box fits within maxPx on its longer side.
function zoomFor([s, w, n, e], maxPx) {
  for (let z = MAXZ; z > 1; z--) {
    const wdt = (lng2x(e, z) - lng2x(w, z)) * T, h = (lat2y(s, z) - lat2y(n, z)) * T;
    if (Math.max(wdt, h) <= maxPx) return z;
  }
  return 2;
}

async function mosaic(box, maxPx, out) {
  const z = zoomFor(box, maxPx);
  const [s, w, n, e] = box;
  const x0 = Math.floor(lng2x(w, z)), x1 = Math.floor(lng2x(e, z)), y0 = Math.floor(lat2y(n, z)), y1 = Math.floor(lat2y(s, z));
  const jobs = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) jobs.push([x, y]);
  const parts = [];
  for (let i = 0; i < jobs.length; i += 8) {
    const got = await Promise.all(jobs.slice(i, i + 8).map(async ([x, y]) => ({ x, y, buf: await tile(z, x, y) })));
    for (const g of got) if (g.buf) parts.push({ input: await sharp(g.buf).resize(T, T).toBuffer(), left: (g.x - x0) * T, top: (g.y - y0) * T });
  }
  const width = (x1 - x0 + 1) * T, height = (y1 - y0 + 1) * T;
  await sharp({ create: { width, height, channels: 3, background: "#1C2A33" } }).composite(parts).jpeg({ quality: 74, mozjpeg: true }).toFile(out);
  return { z, bounds: [[+y2lat(y1 + 1, z).toFixed(6), +x2lng(x0, z).toFixed(6)], [+y2lat(y0, z).toFixed(6), +x2lng(x1 + 1, z).toFixed(6)]], tiles: jobs.length };
}

const pad = (box, f, min) => {
  let [s, w, n, e] = box;
  const dl = Math.max((n - s) * f, (min - (n - s)) / 2, 0), dg = Math.max((e - w) * f, (min - (e - w)) / 2, 0);
  return [s - dl, w - dg, n + dl, e + dg];
};
const boxOf = (pts) => [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];

mkdirSync(join(root, "imagery"), { recursive: true });
for (const f of readdirSync(join(root, "trips")).filter((f) => f.endsWith(".json") && !f.endsWith(".photos.json"))) {
  const trip = JSON.parse(readFileSync(join(root, "trips", f), "utf8"));
  const dir = join(root, "imagery", trip.id);
  mkdirSync(dir, { recursive: true });
  const list = [];
  const add = async (name, box, px, level, stop) => {
    const r = await mosaic(box, px, join(dir, name + ".jpg"));
    list.push({ src: `imagery/${trip.id}/${name}.jpg`, bounds: r.bounds, level, zoom: r.z, ...(stop && { stop }) });
    console.log(`${trip.id}/${name}: zoom ${r.z}, ${r.tiles} tiles`);
  };
  // Overview: the main cluster of stops, as the app frames it.
  const lat = trip.stops.map((s) => s.lat).sort((a, b) => a - b), lng = trip.stops.map((s) => s.lng).sort((a, b) => a - b);
  const mid = [lat[lat.length >> 1], lng[lng.length >> 1]];
  const near = trip.stops.filter((s) => Math.hypot(s.lat - mid[0], s.lng - mid[1]) < 25);
  await add("overview", pad(boxOf(near.map((s) => [s.lat, s.lng])), 0.35, 4), 4096, 0);
  for (const s of trip.stops) {
    const pts = [[s.lat, s.lng], ...(s.places || []).map((p) => [p.lat, p.lng])];
    await add(s.id, pad(boxOf(pts), 0.3, 0.5), 2560, 1, s.id);
    for (const p of s.places || []) await add(`${s.id}--${p.id}`, pad(boxOf([[p.lat, p.lng]]), 0, 0.12), 1536, 2, s.id);
  }
  writeFileSync(join(root, "imagery", trip.id + ".json"), JSON.stringify({ attribution: cfg.attribution, images: list }, null, 2) + "\n");
}
