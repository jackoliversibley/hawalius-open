#!/usr/bin/env node
// Builds the site. Usage: npm run build           -> dist/ (what gets hosted)
//                         npm run build -- --single -> dist-single/index.html, one self-contained file (for previews)
// Trips come from trips/*.json (plus trips/<id>.photos.json from npm run photos), sorted by "year".
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync, cpSync, rmSync } from "node:fs";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { validate } from "./validate.mjs";
import { routeTrip } from "./routes.mjs";
import { placePhotos } from "./location.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const single = process.argv.includes("--single");
// --preview: a dist build that also carries the baked satellite imagery (npm run imagery), for previews where live
// tiles are blocked.
const preview = process.argv.includes("--preview");
const read = (p) => readFileSync(join(root, p), "utf8");

const trips = readdirSync(join(root, "trips"))
  .filter((f) => f.endsWith(".json") && !f.endsWith(".photos.json"))
  .map((f) => {
    const t = JSON.parse(read("trips/" + f));
    const ph = `trips/${t.id}.photos.json`;
    if (existsSync(join(root, ph))) t.photos = JSON.parse(read(ph)).map(({ file, manual, ...p }) => p);
    t.photos = placePhotos(t, t.photos);
    return t;
  })
  .sort((a, b) => (a.year || 0) - (b.year || 0) || a.title.localeCompare(b.title));
const problems = trips.flatMap(validate);
if (problems.length) { console.error(problems.join("\n")); process.exit(1); }
for (const t of trips) t.routes = routeTrip(root, t);
// A preview carries only the photos on this computer; the rest live in R2 and appear once the site is hosted.
if (preview || single) for (const t of trips) t.photos = (t.photos || []).filter((p) => existsSync(join(root, "public", p.src)));

const leafletCss = "node_modules/leaflet/dist/leaflet.css", leafletJs = "node_modules/leaflet/dist/leaflet.js";
// The new trip guide reads photo metadata (exifr) and writes a zip (fflate) in the browser.
// An ES module as a plain script for the browser, where what it imports is already a global from an earlier file.
const browserModule = (f) => read(f).replace(/^import .*$/gm, "").replace(/^export /gm, "");
// An ES module that imports nothing, as one global object, so its names don't clash with the app's.
// Its imports of the other namespaces (likeness.mjs, photo-filter.mjs, beats.mjs) are taken from their globals.
const GLOBALS = { likeness: "Likeness", screenshots: "Screenshots", "photo-filter": "PhotoFilter", beats: "Beats" };
const browserNamespace = (f, name) => {
  const src = read(f).replace(/^import \{([^}]+)\} from "\.\/([\w-]+)\.mjs";$/gm, (m, names, file) => {
    if (!GLOBALS[file]) throw new Error(`${f}: ${file}.mjs has no browser global`);
    return `const {${names}} = window.${GLOBALS[file]};`;
  });
  const names = [...src.matchAll(/^export (?:async )?(?:const|function|let) (\w+)/gm)].map((m) => m[1]);
  return `window.${name} = (() => {\n${src.replace(/^export /gm, "")}\nreturn { ${names.join(", ")} };\n})();`;
};
// Slideshows and walkthroughs: the beat finder, the picking and timing (scripts/beats.mjs, scripts/shows.mjs) and the
// player (src/show.js). The page a show shared by link opens on (src/show-page.js) gets them on their own.
const showJs = () => [browserNamespace("scripts/beats.mjs", "Beats"), browserNamespace("scripts/shows.mjs", "Shows"), read("src/show.js")];
const showPlayerJs = () => [browserNamespace("scripts/likeness.mjs", "Likeness"), browserNamespace("scripts/photo-filter.mjs", "PhotoFilter"), ...showJs(), read("src/show-page.js")].join("\n;\n");
// The globe (src/globe.js) with d3-geo, which it draws with; the app loads it the first time the globe opens.
const globeJs = () => [read("node_modules/d3-array/dist/d3-array.min.js"), read("node_modules/d3-geo/dist/d3-geo.min.js"), read("src/globe.js")].join("\n;\n");
const guideJs = () => [read("node_modules/exifr/dist/lite.umd.js"), read("node_modules/fflate/umd/index.js"), read("src/exif.js").replace(/^export /gm, ""), read("scripts/sidecars.mjs").replace(/^export /gm, ""), browserNamespace("scripts/likeness.mjs", "Likeness"), browserNamespace("scripts/screenshots.mjs", "Screenshots"), read("src/guide.js"), read("src/editor.js"), browserNamespace("scripts/photo-filter.mjs", "PhotoFilter"), read("src/photos.js"), ...showJs(), read("src/music.js"), read("src/shows.js"), read("src/walk.js"), browserModule("scripts/export-files.mjs"), read("src/export.js"), read("src/journal.js")].join("\n;\n");
// The one-file build carries its fonts inside it (public/_gate/fonts.css with each file as a data: address).
const fontsInline = () => read("public/_gate/fonts.css").replace(/url\("(fonts\/[\w-]+\.woff2)"\)/g, (_, f) => `url("data:font/woff2;base64,${readFileSync(join(root, "public/_gate", f)).toString("base64")}")`);
const styles = ["central-ui/fonts.css", "central-ui/central-ui.css", "central-ui/app.css", "central-ui/base.css", "src/app.css", "src/show.css"];
let html = read("src/index.html");

if (!single) {
  const out = join(root, preview ? "dist-preview" : "dist");
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  // Trip photos (public/photos/<trip-id>/) are served from R2 when hosted, so only previews carry them.
  cpSync(join(root, "public"), out, { recursive: true, filter: (src) => preview || !/[\\/]public[\\/]photos[\\/][^\\/]+[\\/]/.test(src) });
  mkdirSync(join(out, "assets"), { recursive: true });
  const css = [read(leafletCss), ...styles.map((s) => read(s).replace(/@import url\([^)]*\);?/g, ""))].join("\n");
  writeFileSync(join(out, "assets/app.css"), css);
  // The login code pages (worker/gate/) use Central UI alone, without the map's styles.
  mkdirSync(join(out, "_gate"), { recursive: true });
  writeFileSync(join(out, "_gate/ui.css"), ["central-ui/central-ui.css", "central-ui/app.css", "central-ui/base.css"].map(read).join("\n"));
  writeFileSync(join(out, "assets/leaflet.js"), read(leafletJs));
  writeFileSync(join(out, "assets/guide.js"), guideJs());
  writeFileSync(join(out, "assets/globe.js"), globeJs());
  writeFileSync(join(out, "assets/show-player.js"), showPlayerJs());
  writeFileSync(join(out, "assets/show.css"), ["central-ui/central-ui.css", "central-ui/app.css", "central-ui/base.css", "src/show.css"].map(read).join("\n"));
  const imagery = {};
  if (preview) {
    for (const t of trips) {
      const m = `imagery/${t.id}.json`;
      if (!existsSync(join(root, m))) { console.warn(`No imagery for ${t.id}: run npm run imagery first`); continue; }
      imagery[t.id] = JSON.parse(read(m));
      cpSync(join(root, "imagery", t.id), join(out, "imagery", t.id), { recursive: true });
    }
  }
  // Hosted, the built-in trips are a private file the Worker hands out per login code (GET /api/trips), so the
  // app's own script carries none. Previews have no Worker, so they carry them.
  if (!preview) {
    mkdirSync(join(out, "_data"), { recursive: true });
    writeFileSync(join(out, "_data/trips.json"), JSON.stringify(trips));
    // The fonts the Worker sets photo book PDFs in (worker/pdf.js), behind the login gate like everything else.
    cpSync(join(root, "worker/fonts"), join(out, "_data/fonts"), { recursive: true });
  }
  writeFileSync(join(out, "assets/app.js"), read("src/config.js") + "\n" + read("src/vehicles.js") + "\n" + read("src/sections.js").replace(/^export /gm, "") + "\n" + read("scripts/location.mjs").replace(/^export /gm, "") + "\n" + read("scripts/filing.mjs").replace(/^export /gm, "") + "\nwindow.TRAVEL = " + JSON.stringify({ trips: preview ? trips : [], imagery }) + ";\n" + read("src/app.js"));
  html = html
    .replace("<!--styles-->", '<link rel="stylesheet" href="_gate/fonts.css">\n<link rel="stylesheet" href="assets/app.css">')
    .replace("<!--scripts-->", '<script src="assets/leaflet.js"></script>\n<script src="assets/app.js"></script>\n<script src="assets/guide.js"></script>');
  writeFileSync(join(out, "index.html"), html);
  console.log(`Built ${preview ? "dist-preview" : "dist"}/ with ${trips.length} trips${preview ? `, imagery for ${Object.keys(imagery).length}` : ""}`);
} else {
  const mime = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };
  const inline = (src) => `data:${mime[extname(src).toLowerCase()]};base64,${readFileSync(join(root, "public", src)).toString("base64")}`;
  for (const t of trips) {
    for (const s of t.stops) for (const p of s.photos || []) p.src = inline(p.src);
    for (const p of t.photos || []) { p.src = inline(p.src); p.thumb = p.thumb && inline(p.thumb); }
  }
  const geo = { world: JSON.parse(read("public/geo/world.json")) };
  for (const t of trips) geo[t.id] = JSON.parse(read(`public/geo/${t.id}.json`));
  const css = [read(leafletCss), ...styles.map((s) => read(s).replace(/@import url\([^)]*\);?/g, ""))].join("\n");
  const safe = (s) => s.replace(/<\/script/gi, "<\\/script");
  html = html
    .replace("<!--styles-->", "<style>" + fontsInline() + css + "</style>")
    .replace("<!--scripts-->", () => "<script>" + safe(read(leafletJs)) + "</script>\n<script>" + safe(read("src/config.js") + "\n" + read("src/vehicles.js") + "\n" + read("src/sections.js").replace(/^export /gm, "") + "\n" + read("scripts/location.mjs").replace(/^export /gm, "") + "\nwindow.TRAVEL = " + JSON.stringify({ trips, geo }) + ";\n" + read("src/app.js")) + "</script>\n<script>" + safe(guideJs()) + "</script>\n<script>" + safe(globeJs()) + "</script>");
  mkdirSync(join(root, "dist-single"), { recursive: true });
  writeFileSync(join(root, "dist-single/index.html"), html);
  console.log(`Built dist-single/index.html (${(html.length / 1024 / 1024).toFixed(2)} MB) with ${trips.length} trips`);
}
