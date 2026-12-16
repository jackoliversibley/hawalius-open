// What goes in a trip export (Edit trip > Export): the options people tick (EXPORTS) and every file they make.
// Inside <trip id>/ that can be:
//   index.html         html: the whole trip as one page, with no internet: route map, intro, overview, every stop
//                      with its sections and photos (open a photo for the full-size copy)
//   photo-book.html    print: A4, a cover with the route and a page per stop; print it to PDF
//   trip.md            md: the words, as Markdown
//   photos/            photos: each photo and thumbnail as stored, GPS included
//   photos-for-sharing/  share: the same with GPS no finer than the trip's photoLocation
//   route.kml, route.gpx, route.svg   map
//   trip.json          data: a full backup ("format": "hawalius-trip") the New trip guide imports again
//   README.txt         what's here
// Shared by the Worker (worker/export.js streams it as a download) and the browser (src/export.js); the build
// strips the import and export keywords for the browser, where these names are globals.
import { withGps } from "../src/exif.js";
import { sectionsOf, sectionText, overviewOf } from "../src/sections.js";

// The photo book's styles (worker/pdf.js): [id, name, what it looks like].
export const BOOK_STYLES = [
  ["atlas", "Atlas", "Clean and orderly: an itinerary with days and coordinates, then each stop with its photos in neat rows."],
  ["journal", "Journal", "Warm paper and serif type, with photos as tilted prints and handwritten captions."],
  ["gallery", "Gallery", "Dark and led by photos: each stop opens on its best photo across the whole page."],
];

export const EXPORTS = [
  ["html", "Web page (HTML)", "The whole trip as one page that opens in any browser with no internet: the route, stories and photos (tick a photos option to include them).", true],
  ["print", "Photo book (PDF)", "A PDF ready to print, in the style and paper size you choose: a cover photo, then each stop with its words, its best photos and a small map.", false],
  ["md", "Text (Markdown)", "The introduction, every stop and everything written under it, as a .md file for notes apps and documents.", false],
  ["photos", "Photos, exact", "Every photo at the size the site keeps, with exactly where and when it was taken in the file.", false],
  ["share", "Photos for sharing", "The same photos with locations only as precise as viewers see them (the trip's Photo locations setting).", false],
  ["map", "Map (KML, GPX and picture)", "The route and stops for Google Earth (KML), mapping apps and Strava (GPX), plus the route as an SVG picture.", false],
  ["data", "Full backup (JSON)", "Every detail the site keeps for the trip. Import it again from the + menu to bring the trip back; tick Photos, exact too to bring its photos.", true],
];
const PHOTO_LOCATION_MODES = ["exact", "50m", "none"];
const xe = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const subline = (t) => [t.subtitle, t.subtitle && String(t.subtitle).includes(String(t.year)) ? "" : t.year].filter(Boolean).join(" · ");
const base = (src) => String(src).split("/").pop();
export const day = (iso) => (iso ? new Date(iso.slice(0, 10) + "T12:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");

// The route laid out flat, W wide: every leg and side trip, and each stop, in a plain projection that keeps shapes
// right near the trip's middle latitude. It frames the journeys on the ground; long flights to get there run off
// the edge rather than shrinking the trip to a dot. { W, H, lines: [{ by, side, pts: [[x, y]] }], stops: [[x, y]] },
// y downwards, or null with nothing to draw.
export function routeLayout(trip, W = 1000, pad = 40) {
  const lines = [];
  (trip.routes || []).forEach((r) => {
    for (const l of r?.legs || []) if (l.path?.length > 1) lines.push({ by: l.by, path: l.path });
    for (const x of Object.values(r?.side || {})) if (x?.path?.length > 1) lines.push({ by: x.by, path: x.path, side: true });
  });
  const ground = lines.filter((l) => l.by !== "flight").flatMap((l) => l.path);
  const pts = (ground.length ? ground : [...trip.stops.map((s) => [s.lat, s.lng]), ...lines.flatMap((l) => l.path)]).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
  if (!pts.length) return null;
  const lats = pts.map((p) => p[0]), lngs = pts.map((p) => p[1]);
  const k = Math.cos(((Math.min(...lats) + Math.max(...lats)) / 2) * Math.PI / 180) || 1;
  const x0 = Math.min(...lngs) * k, x1 = Math.max(...lngs) * k, y0 = -Math.max(...lats), y1 = -Math.min(...lats);
  const span = Math.max(x1 - x0, y1 - y0, 0.01), s = (W - 2 * pad) / span;
  const H = Math.max(Math.round(W * 0.24), Math.round((y1 - y0) * s + 2 * pad));
  const xy = ([lat, lng]) => [pad + (lng * k - x0) * s + ((W - 2 * pad) - (x1 - x0) * s) / 2, pad + (-lat - y0) * s];
  return { W, H, lines: lines.map((l) => ({ by: l.by, side: !!l.side, pts: l.path.map(xy) })), stops: trip.stops.map((st) => xy([st.lat, st.lng])) };
}
export const DOTTED = new Set(["flight", "ferry", "boat", "other"]);

// The route as an SVG, from routeLayout.
export function routeSvg(trip) {
  const L = routeLayout(trip);
  if (!L) return "";
  const f = ([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`;
  return `<svg class="map" viewBox="0 0 ${L.W} ${L.H}" overflow="hidden" role="img" aria-label="The route of ${xe(trip.title)}">
${L.lines.map((l) => `<polyline points="${l.pts.map(f).join(" ")}" class="leg${DOTTED.has(l.by) ? " dotted" : ""}${l.side ? " side" : ""}"/>`).join("\n")}
${L.stops.map(([cx, cy], i) => `<g class="stop"><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="10"/><text x="${cx.toFixed(1)}" y="${cy.toFixed(1)}" dy="4">${i + 1}</text></g>`).join("\n")}
</svg>`;
}


function sectionHtml(sec, v) {
  if (sec.kind === "prose") return String(v || "").trim() ? `<h3>${xe(sec.title)}</h3>${String(v).split(/\n\s*\n/).filter((p) => p.trim()).map((p) => `<p>${xe(p)}</p>`).join("")}` : "";
  const items = (v || []).map((x) => (typeof x === "string" ? x : x?.text)).filter(Boolean);
  return items.length ? `<h3>${xe(sec.title)}</h3><ul>${items.map((x) => `<li>${xe(x)}</li>`).join("")}</ul>` : "";
}

function photoHtml(p, local) {
  const full = local.get(p.src), thumb = local.get(p.thumb) || full;
  if (!full) return "";
  const rot = [90, 180, 270].includes(p.rotate) ? ` style="transform:rotate(${p.rotate}deg)"` : "";
  const meta = [p.taken ? day(p.taken) : "", p.lat != null ? `${(+p.lat).toFixed(5)}, ${(+p.lng).toFixed(5)}` : "", p.hidden ? "Hidden" : ""].filter(Boolean).join(" · ");
  return `<figure${p.hidden ? ' class="hidden"' : ""}><a href="${xe(full)}"><img src="${xe(thumb)}" alt="${xe(p.alt || p.caption || "")}" loading="lazy"${rot}></a>${p.caption || meta ? `<figcaption>${p.caption ? xe(p.caption) + "<br>" : ""}<small>${xe(meta)}</small></figcaption>` : ""}</figure>`;
}

export function page(trip, photos, local) {
  const of = (s) => [...(s.photos || []), ...photos.filter((p) => p.stop === s.id)];
  const loose = photos.filter((p) => !p.stop || !trip.stops.some((s) => s.id === p.stop));
  const dateOf = (s) => s.date || of(s).map((p) => p.taken).filter(Boolean).sort()[0] || "";
  const leg = (s) => [s.arrive?.by, ...(s.arrive?.legs || []).map((l) => l.by)].filter(Boolean).join(", then ");
  return `<!DOCTYPE html>
<html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${xe(trip.title)}</title>
<style>
:root { color-scheme: light dark; --ink: #1d1d1f; --ink2: #6e6e73; --bg: #f5f3ef; --card: #fff; --line: #e3ded6; --accent: #B4441C; }
@media (prefers-color-scheme: dark) { :root { --ink: #f5f5f7; --ink2: #a1a1a6; --bg: #141312; --card: #1f1e1c; --line: #34312d; --accent: #F2A07B; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 17px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
main { max-width: 900px; margin: 0 auto; padding: 48px 20px 80px; }
h1 { font-size: 40px; line-height: 1.1; margin: 0 0 6px; letter-spacing: -0.02em; }
h2 { font-size: 26px; margin: 0 0 4px; } h3 { font-size: 17px; margin: 22px 0 6px; }
.sub, small, .meta { color: var(--ink2); } small { font-size: 13px; }
.card { background: var(--card); border-radius: 18px; padding: 24px; margin: 20px 0; box-shadow: 0 1px 3px rgb(0 0 0 / 0.06); }
.map { width: 100%; height: auto; display: block; }
.leg { fill: none; stroke: var(--accent); stroke-width: 3; stroke-linejoin: round; stroke-linecap: round; }
.leg.dotted { stroke-dasharray: 2 7; } .leg.side { stroke-width: 2; opacity: 0.7; }
.stop circle { fill: var(--card); stroke: var(--accent); stroke-width: 3; } .stop text { fill: var(--ink); font: 600 12px sans-serif; text-anchor: middle; }
.n { display: inline-grid; place-items: center; width: 30px; height: 30px; border-radius: 50%; background: var(--accent); color: var(--card); font-weight: 700; font-size: 14px; margin-right: 8px; vertical-align: 4px; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 12px; margin-top: 16px; }
figure { margin: 0; } figure img { width: 100%; aspect-ratio: 1; object-fit: cover; border-radius: 12px; display: block; background: var(--line); }
figure.hidden img { opacity: 0.5; } figcaption { font-size: 14px; margin-top: 4px; }
footer { color: var(--ink2); font-size: 13px; margin-top: 40px; }
</style></head>
<body><main>
<header><h1>${xe(trip.title)}</h1><p class="sub">${xe(subline(trip))}</p></header>
${routeSvg(trip) ? `<div class="card">${routeSvg(trip)}</div>` : ""}
${trip.intro || overviewOf(trip).length ? `<div class="card">${trip.intro ? String(trip.intro).split(/\n\s*\n/).map((p) => `<p>${xe(p)}</p>`).join("") : ""}${overviewOf(trip).map((sec) => sectionHtml(sec, sec.kind === "prose" ? sec.text : sec.items)).join("")}</div>` : ""}
${trip.stops.map((s, i) => `<section class="card" id="${xe(s.id)}"><h2><span class="n">${i + 1}</span>${xe(s.name)}</h2>
<p class="meta">${xe([day(dateOf(s)), leg(s) ? `Arrived by ${leg(s)}` : "", `${(+s.lat).toFixed(4)}, ${(+s.lng).toFixed(4)}`].filter(Boolean).join(" · "))}</p>
${(s.places || []).length ? `<p class="meta">Places: ${s.places.map((q) => xe(q.name)).join(", ")}</p>` : ""}
${sectionsOf(trip).map((sec) => sectionHtml(sec, sectionText(s, sec))).join("")}
${of(s).length ? `<div class="grid">${of(s).map((p) => photoHtml(p, local)).join("")}</div>` : ""}</section>`).join("\n")}
${loose.length ? `<section class="card"><h2>Photos not in a stop</h2><div class="grid">${loose.map((p) => photoHtml(p, local)).join("")}</div></section>` : ""}
<footer>Exported from Hawalius on ${new Date().toLocaleString("en-GB", { dateStyle: "long", timeStyle: "short" })}. Every detail is also in trip.json.</footer>
</main></body></html>
`;
}

export function markdown(trip, photos, local) {
  const of = (s) => [...(s.photos || []), ...photos.filter((p) => p.stop === s.id)];
  const sec = (x, v) => x.kind === "prose" ? (String(v || "").trim() ? `### ${x.title}\n\n${String(v).trim()}\n` : "")
    : ((v || []).map((y) => (typeof y === "string" ? y : y?.text)).filter(Boolean).length ? `### ${x.title}\n\n${v.map((y) => `- ${typeof y === "string" ? y : y?.text}`).join("\n")}\n` : "");
  const pics = (s) => local.size ? of(s).filter((p) => local.has(p.src)).map((p) => `![${(p.caption || p.alt || "").replace(/[[\]]/g, "")}](${local.get(p.src)})`).join("\n") : "";
  return [`# ${trip.title}`, subline(trip), trip.intro || "",
    ...overviewOf(trip).map((x) => sec(x, x.kind === "prose" ? x.text : x.items).replace(/^###/, "##")),
    ...trip.stops.map((s, i) => [`## ${i + 1}. ${s.name}`, ...sectionsOf(trip).map((x) => sec(x, sectionText(s, x))), pics(s)].filter(Boolean).join("\n\n")),
  ].filter(Boolean).join("\n\n") + "\n";
}

export function gpx(trip) {
  const pt = (tag, [lat, lng], inner = "") => `<${tag} lat="${(+lat).toFixed(6)}" lon="${(+lng).toFixed(6)}">${inner}</${tag}>`;
  const tracks = [];
  (trip.routes || []).forEach((r, i) => {
    (r?.legs || []).forEach((l) => l.path?.length > 1 && tracks.push([`${i ? trip.stops[i - 1]?.name + " to " : ""}${trip.stops[i]?.name || ""} (${l.by})`, l.path]));
    for (const [to, x] of Object.entries(r?.side || {})) if (x?.path?.length > 1) tracks.push([`Side trip to ${to} (${x.by})`, x.path]);
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Hawalius" xmlns="http://www.topografix.com/GPX/1/1">
<metadata><name>${xe(trip.title)}</name></metadata>
${trip.stops.map((s, i) => pt("wpt", [s.lat, s.lng], `<name>${i + 1}. ${xe(s.name)}</name>`)).join("\n")}
${tracks.map(([name, path]) => `<trk><name>${xe(name)}</name><trkseg>${path.map((p) => pt("trkpt", p)).join("")}</trkseg></trk>`).join("\n")}
</gpx>
`;
}

export function kml(trip) {
  const c = ([lat, lng]) => `${(+lng).toFixed(6)},${(+lat).toFixed(6)}`;
  const tracks = [];
  (trip.routes || []).forEach((r, i) => {
    (r?.legs || []).forEach((l) => l.path?.length > 1 && tracks.push([`${i ? trip.stops[i - 1]?.name + " to " : ""}${trip.stops[i]?.name || ""} (${l.by})`, l.path]));
    for (const [to, x] of Object.entries(r?.side || {})) if (x?.path?.length > 1) tracks.push([`Side trip to ${to} (${x.by})`, x.path]);
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${xe(trip.title)}</name>
<Style id="route"><LineStyle><color>ff1c44b4</color><width>4</width></LineStyle></Style>
${trip.stops.map((s, i) => `<Placemark><name>${i + 1}. ${xe(s.name)}</name><Point><coordinates>${c([s.lat, s.lng])}</coordinates></Point></Placemark>`).join("\n")}
${tracks.map(([name, path]) => `<Placemark><name>${xe(name)}</name><styleUrl>#route</styleUrl><LineString><tessellate>1</tessellate><coordinates>${path.map(c).join(" ")}</coordinates></LineString></Placemark>`).join("\n")}
</Document></kml>
`;
}

// A copy of a JPEG for sharing: its Exif and XMP taken out, then only the position (as precise as viewers get it,
// or none) and the date written back.
export function forSharing(bytes, p, mode) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes;
  const keep = [bytes.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= bytes.length && bytes[i] === 0xff && bytes[i + 1] !== 0xda) {
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    if (bytes[i + 1] !== 0xe1) keep.push(bytes.subarray(i, i + 2 + len));
    i += 2 + len;
  }
  keep.push(bytes.subarray(i));
  const out = new Uint8Array(keep.reduce((n, x) => n + x.length, 0));
  let at = 0;
  for (const x of keep) { out.set(x, at); at += x.length; }
  const r = (n) => Math.round(n * 2000) / 2000;
  const where = p.lat == null || mode === "none" ? {} : mode === "exact" ? { lat: +p.lat, lng: +p.lng } : { lat: r(+p.lat), lng: r(+p.lng) };
  return withGps(out, { ...where, taken: p.taken });
}

// A print-ready photo book: a cover, then a page per stop with its words and large photos.
export function book(trip, photos, local) {
  const of = (s) => [...(s.photos || []), ...photos.filter((p) => p.stop === s.id)].filter((p) => local.has(p.src) && !p.hidden);
  return `<!DOCTYPE html>
<html lang="en-GB"><head><meta charset="utf-8"><title>${xe(trip.title)} · photo book</title>
<style>
@page { size: A4; margin: 16mm; }
body { font: 11.5pt/1.5 Georgia, "Times New Roman", serif; color: #1d1d1f; margin: 0; }
.cover { height: 250mm; display: flex; flex-direction: column; justify-content: center; text-align: center; page-break-after: always; }
.cover h1 { font-size: 40pt; margin: 0 0 8pt; } .cover p { color: #6e6e73; }
.cover svg { width: 100%; max-height: 120mm; margin-top: 16mm; }
section { page-break-before: always; }
h2 { font-size: 22pt; margin: 0 0 6pt; } h3 { font-size: 12pt; margin: 12pt 0 3pt; }
.pics { display: grid; grid-template-columns: 1fr 1fr; gap: 4mm; margin-top: 6mm; }
.pics figure { margin: 0; break-inside: avoid; } .pics img { width: 100%; height: 62mm; object-fit: cover; display: block; }
.pics figure:first-child { grid-column: 1 / -1; } .pics figure:first-child img { height: 110mm; }
figcaption { font-size: 9pt; color: #6e6e73; margin-top: 1mm; }
.leg { fill: none; stroke: #B4441C; stroke-width: 3; } .dotted { stroke-dasharray: 2 7; } .side { stroke-width: 2; opacity: .7; }
.stop circle { fill: #fff; stroke: #B4441C; stroke-width: 3; } .stop text { font: 600 12px sans-serif; text-anchor: middle; }
.tip { font: 10pt sans-serif; background: #f5f3ef; padding: 8pt 12pt; border-radius: 8pt; margin: 12pt; }
@media print { .tip { display: none; } }
@media screen { body { max-width: 190mm; margin: 0 auto; padding: 0 12mm 20mm; } }
</style></head><body>
<p class="tip">To make a PDF: choose Print (Ctrl or Cmd + P), then Save as PDF. Turn on background graphics for the map.</p>
<div class="cover"><h1>${xe(trip.title)}</h1><p>${xe(subline(trip))}</p>${routeSvg(trip)}</div>
${trip.intro || overviewOf(trip).length ? `<section>${trip.intro ? String(trip.intro).split(/\n\s*\n/).map((p) => `<p>${xe(p)}</p>`).join("") : ""}${overviewOf(trip).map((sec) => sectionHtml(sec, sec.kind === "prose" ? sec.text : sec.items)).join("")}</section>` : ""}
${trip.stops.map((s, i) => `<section><h2>${i + 1}. ${xe(s.name)}</h2>
${sectionsOf(trip).map((sec) => sectionHtml(sec, sectionText(s, sec))).join("")}
${of(s).length ? `<div class="pics">${of(s).slice(0, 7).map((p) => `<figure><img src="${xe(local.get(p.src))}" alt=""${[90, 180, 270].includes(p.rotate) ? ` style="transform:rotate(${p.rotate}deg)"` : ""}>${p.caption ? `<figcaption>${xe(p.caption)}</figcaption>` : ""}</figure>`).join("")}</div>` : ""}</section>`).join("\n")}
</body></html>
`;
}

// The files of an export, in order, as [path, bytes]: the photos first (each fetched with getPhoto(src), which
// gives bytes or null), then the pages and data that point at them. Used by the site, which streams them into a zip
// as they come (worker/export.js), and by the browser when there is no site (src/export.js).
// With pdf (async (trip, photos, getPhoto) => bytes, worker/pdf.js) the photo book is a PDF; without one (the
// browser on its own) it is a page to print to PDF.
export async function* exportEntries(trip, photos, want, getPhoto, onStep = () => {}, { pdf } = {}) {
  const enc = new TextEncoder(), dir = `${trip.id}/`, local = new Map(), taken = new Set();
  const all = [...trip.stops.flatMap((s) => s.photos || []), ...photos];
  const photoOf = new Map(all.flatMap((p) => [[p.src, p], [p.thumb, p]]).filter(([k]) => k));
  const folders = [want.has("photos") && "photos", want.has("share") && "photos-for-sharing"].filter(Boolean);
  const wanted = folders.length ? [...new Set(all.flatMap((p) => [p.src, p.thumb]).filter(Boolean))] : [];
  const mode = PHOTO_LOCATION_MODES.includes(trip.photoLocation) ? trip.photoLocation : "50m";
  const missed = [];
  let n = 0;
  for (const src of wanted) {
    let name = base(src), k = 2;
    while (taken.has(name)) name = base(src).replace(/(\.\w+)?$/, `-${k++}$1`);
    taken.add(name);
    onStep(`Collecting photos… ${++n} of ${wanted.length}`);
    let bytes = null;
    try { bytes = await getPhoto(src); } catch {}
    if (!bytes) { missed.push(src); continue; }
    if (folders.includes("photos")) yield [dir + "photos/" + name, bytes];
    if (folders.includes("photos-for-sharing")) yield [dir + "photos-for-sharing/" + name, forSharing(bytes, photoOf.get(src), mode)];
    local.set(src, folders[0] + "/" + name);
  }
  onStep("Making the files…");
  if (want.has("data")) {
    const { photos: _p, routes, access, manage, owner, ...plain } = trip;
    yield [dir + "trip.json", enc.encode(JSON.stringify({ format: "hawalius-trip", version: 1, exported: new Date().toISOString(), trip: plain, photos, routes: routes || [] }, null, 2) + "\n")];
  }
  if (want.has("print")) {
    let made = null;
    if (pdf) { onStep("Making the photo book…"); try { made = await pdf(trip, photos, getPhoto); } catch {} }
    if (made) yield [dir + "photo-book.pdf", made];
    else yield [dir + "photo-book.html", enc.encode(book(trip, photos, local))];
  }
  if (want.has("html")) yield [dir + "index.html", enc.encode(page(trip, photos, local))];
  if (want.has("md")) yield [dir + "trip.md", enc.encode(markdown(trip, photos, local))];
  if (want.has("map")) {
    yield [dir + "route.gpx", enc.encode(gpx(trip))];
    yield [dir + "route.kml", enc.encode(kml(trip))];
    const svg = routeSvg(trip).replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" ').replace("<polyline", '<style>.leg{fill:none;stroke:#B4441C;stroke-width:3;stroke-linejoin:round;stroke-linecap:round}.dotted{stroke-dasharray:2 7}.side{stroke-width:2;opacity:.7}.stop circle{fill:#fff;stroke:#B4441C;stroke-width:3}.stop text{font:600 12px sans-serif;text-anchor:middle}</style><polyline');
    if (svg) yield [dir + "route.svg", enc.encode(svg)];
  }
  yield [dir + "README.txt", enc.encode(`${trip.title}, exported from Hawalius on ${new Date().toISOString().slice(0, 10)}.

${[want.has("html") && `index.html   Open it in any browser. It needs no internet.${local.size ? " Click a photo for the full-size copy." : ""}`,
    want.has("print") && (pdf ? "photo-book.pdf   The photo book, ready to print." : "photo-book.html   Open it and choose Print, then Save as PDF, for a photo book."),
    want.has("md") && "trip.md      The words, as Markdown.",
    want.has("photos") && `photos/      ${local.size} files, as stored on the site, with exact GPS positions and dates.`,
    want.has("share") && `photos-for-sharing/   The same files with locations only as precise as the trip's viewers see them (${mode === "none" ? "none" : mode === "50m" ? "about 50 m" : "exact"}).`,
    want.has("map") && "route.kml    The route and stops for Google Earth. route.gpx is the same for mapping apps or Strava, and route.svg is a picture.",
    want.has("data") && "trip.json    A full backup: everything the site keeps for this trip. Import it from the + menu in Hawalius to bring the trip back.",
  ].filter(Boolean).join("\n")}
${missed.length ? `\n${missed.length} file(s) couldn't be fetched and are missing:\n${missed.map((x) => "  " + x).join("\n")}\n` : ""}`)];
}

// About how big the zip will be, in MB: web copies average about 180 KB and thumbnails about 15 KB.
export function exportSize(trip, photos, want) {
  const count = [...trip.stops.flatMap((s) => s.photos || []), ...photos].length;
  const each = 0.195 * ((want.has("photos") ? 1 : 0) + (want.has("share") ? 1 : 0));
  return Math.max(0.1, count * each + (want.size ? 0.2 : 0));
}
