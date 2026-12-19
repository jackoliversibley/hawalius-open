// New trip guide: drop in a trip's photos, and it suggests the stops from where and when they were taken, then asks
// how you travelled between each. Everything happens in the browser; nothing is uploaded. At the end you preview the
// trip on the map and download it as a zip laid out like this repository (trips/, public/photos/<trip id>/).
{
const TM = window.TM;
const CFG = window.TRAVEL_CONFIG || {};
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const BY = [["flight", "Flight"], ["campervan", "Campervan"], ["car", "Car"], ["ev", "Electric car"], ["bus", "Bus"], ["train", "Train"], ["ferry", "Ferry"], ["boat", "Boat"], ["walk", "Walk"], ["other", "Other"]];
const NEW_STOP_KM = 30; // moving further than this from where the photos were starts a new stop
const STEPS = ["Photos", "Stops", "Travel", "Unplaced photos", "Finish"];

const rad = (d) => (d * Math.PI) / 180;
const km = (a, b) => {
  const h = Math.sin(rad(b[0] - a[0]) / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(rad(b[1] - a[1]) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
};
const slug = (s) => String(s).toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "stop";
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
const day = (t) => { const [y, m, d] = t.slice(0, 10).split("-").map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };

let g = null; // the guide's state
const fresh = () => ({ step: 0, title: "", year: null, start: null, photos: [], cameras: {}, stops: [], editing: -1, busy: "", sections: DEFAULT_SECTIONS.map((x) => ({ ...x })) });

// ---------- Reading photos ----------
async function read(files) {
  const list = [...files].filter((f) => /^image\//.test(f.type) || /\.(jpe?g|heic|png)$/i.test(f.name));
  // Google Takeout and other exports keep where and when beside each photo, in a .json file (scripts/sidecars.mjs).
  const jsons = [...files].filter((f) => /\.json$/i.test(f.name) && f.size < 1e6);
  const sidecars = matchSidecars(list.map((f) => f.name), await Promise.all(jsons.map(async (f) => ({ name: f.name, data: readSidecar(await f.text().catch(() => "")) }))));
  g.busy = `Reading ${list.length} photos…`;
  render();
  let n = 0;
  for (const f of list) {
    let m = null;
    try { m = await exifr.parse(f, { tiff: true, exif: true, gps: true }); } catch {}
    // Screenshots come in hidden (scripts/screenshots.mjs).
    const shot = Screenshots.isScreenshot({ name: f.name, type: f.type, meta: m });
    let taken = m?.DateTimeOriginal || m?.CreateDate || null;
    // Some cameras write the date without seconds, which exifr leaves as text.
    if (typeof taken === "string") { const x = taken.match(/(\d{4})\D(\d\d)\D(\d\d)\D(\d\d)\D(\d\d)/); taken = x ? new Date(+x[1], x[2] - 1, +x[3], +x[4], +x[5]) : null; }
    let lat = Number.isFinite(m?.latitude) ? m.latitude : null, lng = Number.isFinite(m?.longitude) ? m.longitude : null;
    // What the photo doesn't say itself, its sidecar may.
    const side = sidecars.get(f.name);
    if (side && lat == null && side.lat != null) { lat = side.lat; lng = side.lng; }
    if (side && !(taken instanceof Date && !isNaN(taken)) && side.taken) taken = clockTime(side.taken, lng);
    const p = { file: f, name: f.name, url: URL.createObjectURL(f), model: m?.Model || "Unknown camera",
      lat, lng, raw: taken instanceof Date && !isNaN(taken) ? taken : null, stop: null, manual: false, ...(shot ? { screenshot: true } : {}) };
    g.photos.push(p);
    ++n; progress(`Reading photos… ${n} of ${list.length}`, n / list.length);
  }
  for (const p of g.photos) g.cameras[p.model] ||= { shift: 0 };
  datePhotos();
  g.busy = "";
  suggestStops();
}

// A camera whose clock was wrong is fixed by saying when its first photo was really taken.
function datePhotos() {
  for (const p of g.photos) p.taken = p.raw ? iso(new Date(p.raw.getTime() + (g.cameras[p.model]?.shift || 0))) : null;
  const years = g.photos.map((p) => p.taken?.slice(0, 4)).filter(Boolean).sort();
  if (years.length) g.year = +years[years.length >> 1];
}

// ---------- Suggesting stops ----------
function suggestStops() {
  const located = g.photos.filter((p) => p.lat != null && p.taken).sort((a, b) => a.taken.localeCompare(b.taken));
  const groups = [];
  for (const p of located) {
    const cur = groups[groups.length - 1];
    if (cur && km(cur.centre, [p.lat, p.lng]) < NEW_STOP_KM) {
      cur.photos.push(p);
      cur.centre = [cur.centre[0] + (p.lat - cur.centre[0]) / cur.photos.length, cur.centre[1] + (p.lng - cur.centre[1]) / cur.photos.length];
    } else groups.push({ centre: [p.lat, p.lng], photos: [p] });
  }
  // A photo or two taken on the way somewhere joins the stop it's closest to rather than becoming a stop of its own.
  for (let i = groups.length - 1; i >= 0; i--) {
    const grp = groups[i];
    if (grp.photos.length > 1 || groups.length < 2) continue;
    const near = [groups[i - 1], groups[i + 1]].filter(Boolean).sort((a, b) => km(a.centre, grp.centre) - km(b.centre, grp.centre))[0];
    if (near && km(near.centre, grp.centre) < 120) { near.photos.push(...grp.photos); groups.splice(i, 1); }
  }
  g.stops = groups.map((grp, i) => ({ id: "", name: `Stop ${i + 1}`, lat: +grp.centre[0].toFixed(4), lng: +grp.centre[1].toFixed(4), by: null, named: false }));
  groups.forEach((grp, i) => grp.photos.forEach((p) => { p.stop = g.stops[i]; }));
  placeByPlace();
  placeByTime();
  defaultTravel();
  render();
  nameStops();
}

// Photos with a location go to the nearest stop as the crow flies, among the stops that cover the day they were
// taken: a stop runs on to the day you reach the next, so on a travel day each photo goes to whichever end it was
// nearer (scripts/filing.mjs).
const guideDays = () => stopDays(g.stops, (s) => g.photos.filter((p) => p.stop === s));
function placeByPlace() {
  const days = guideDays();
  for (const p of g.photos) {
    if (p.lat == null || p.manual) continue;
    const near = nearestStop(g.stops, days, [p.lat, p.lng], (p.taken || "").slice(0, 10));
    if (near) p.stop = near.stop;
  }
}

// Photos with a date but no location go to the stop whose photos are nearest in time.
function placeByTime() {
  const timed = g.photos.filter((p) => p.lat != null && p.taken && p.stop);
  for (const p of g.photos) {
    if (p.lat != null || p.manual || !p.taken || !timed.length) continue;
    let best = null, bd = Infinity;
    for (const q of timed) { const d = Math.abs(Date.parse(q.taken) - Date.parse(p.taken)); if (d < bd) { bd = d; best = q; } }
    p.stop = bd < 36 * 3600e3 ? best.stop : null;
  }
}

async function nameStops() {
  const base = CFG.geocoder || "https://photon.komoot.io";
  for (const s of g.stops) {
    if (s.named || !g) continue;
    try {
      const r = await fetch(`${base}/reverse?lat=${s.lat}&lon=${s.lng}&lang=en`);
      const f = (await r.json()).features?.[0]?.properties;
      const name = f && (f.city || f.town || f.village || f.locality || f.county || f.name || f.state);
      if (name && !s.named) { s.name = name; s.named = true; render(); }
    } catch { return; } // offline or blocked: the stops keep their numbers until renamed
    await new Promise((r) => setTimeout(r, 350));
  }
}

async function search(q) {
  const base = CFG.geocoder || "https://photon.komoot.io";
  const r = await fetch(`${base}/api/?q=${encodeURIComponent(q)}&limit=5&lang=en`);
  return ((await r.json()).features || []).map((f) => {
    const p = f.properties;
    return { name: p.name, sub: [p.city !== p.name && p.city, p.state, p.country].filter(Boolean).join(", "), lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0] };
  });
}

// ---------- Travel ----------
// Mostly over sea: a ferry if it's short, otherwise a flight. Far apart: a flight. Anything else: the campervan
// (change it per leg; the last choice made becomes the default for new legs).
let landCache = null;
function onLand(p) {
  const fs = (landCache ||= TM.world()?.features || []);
  if (!fs.length) return true;
  const [y, x] = p;
  const inRing = (r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; };
  return fs.some((f) => { const g2 = f.geometry; const polys = g2?.type === "Polygon" ? [g2.coordinates] : g2?.type === "MultiPolygon" ? g2.coordinates : []; return polys.some((poly) => inRing(poly[0])); });
}
function guessBy(a, b) {
  const d = km(a, b);
  if (d > 700) return "flight";
  let sea = 0;
  for (let k = 1; k < 10; k++) if (!onLand([a[0] + ((b[0] - a[0]) * k) / 10, a[1] + ((b[1] - a[1]) * k) / 10])) sea++;
  if (sea >= 4) return d < 300 ? "ferry" : "flight";
  return g.road || "campervan";
}
function defaultTravel() {
  g.stops.forEach((s, i) => {
    const from = i === 0 ? g.start : g.stops[i - 1];
    if (!s.by && from) s.by = guessBy([from.lat, from.lng], [s.lat, s.lng]);
  });
}

// ---------- The trip it makes ----------
function build() {
  const id = slug(g.title || "my-trip") + (g.year ? "-" + g.year : "");
  const used = new Set();
  g.stops.forEach((s) => { let k = slug(s.name), n = 2; while (used.has(k)) k = slug(s.name) + "-" + n++; used.add(k); s.id = k; });
  const trip = { id, title: g.title || "My trip", short: g.title || "My trip", year: g.year || undefined, subtitle: g.year ? `Trip, ${g.year}` : "",
    ...(g.start ? { start: { name: g.start.name, lat: g.start.lat, lng: g.start.lng } } : {}),
    sections: guideSections(),
    ...(g.photoLocation ? { photoLocation: g.photoLocation } : {}),
    stops: g.stops.map((s, i) => ({ id: s.id, name: s.name, lat: s.lat, lng: s.lng, ...((i > 0 || g.start) && s.by ? { arrive: { by: s.by } } : {}) })) };
  // Screenshots and one-colour photos come in hidden, as the site-wide clean-up settings say (scripts/cleanup.mjs).
  const set = TM.cleanupSite();
  const names = new Set();
  const photos = g.photos.filter((p) => p.taken || p.stop).sort((a, b) => (a.taken || "9").localeCompare(b.taken || "9")).map((p) => {
    let base = slug(p.name.replace(/\.[^.]+$/, "")), n = 2;
    while (names.has(base)) base = slug(p.name.replace(/\.[^.]+$/, "")) + "-" + n++;
    names.add(base);
    return { p, entry: { file: p.name, src: `photos/${id}/${base}.jpg`, thumb: `photos/${id}/${base}-thumb.jpg`,
      ...(p.lat != null ? placePhoto({ lat: p.lat, lng: p.lng }, "exact") : {}), ...(p.taken ? { taken: p.taken } : {}),
      ...(p.stop ? { stop: p.stop.id } : {}), ...(p.manual || (p.stop && p.lat == null) ? { manual: ["stop"] } : {}),
      ...((set.screenshots && p.screenshot) || (set.blank && Screenshots.isBlank(p.print)) || (set.finger && Screenshots.isFinger(p.print)) ? { hidden: true } : {}), ...(g.cameras[p.model]?.shift ? { manual: [...new Set([...(p.manual ? ["stop"] : []), "taken"])] } : {}), ...(p.print || {}) } };
  });
  const list = photos.map((x) => x.entry);
  // Keep only the best of each group of similar photos, when the settings say so.
  if (set.keep > 0) Cleanup.apply(Cleanup.plan(trip, list, set, { what: ["similar"] }));
  return { trip, photos };
}

// The sections as the trip file keeps them: ids from their names, unique, untitled ones left out.
function guideSections() {
  const used = new Set();
  return g.sections.filter((x) => x.title.trim()).map((x) => {
    let id = TM.sectionId(x.title), k = 2;
    while (used.has(id)) id = `${TM.sectionId(x.title)}-${k++}`;
    used.add(id);
    return { id, title: x.title.trim(), kind: x.kind };
  });
}

// Straight lines and arcs for the preview; the repository's build swaps road legs for real roads.
function previewRoutes(trip) {
  return trip.stops.map((s, i) => {
    const from = i === 0 ? trip.start : trip.stops[i - 1];
    if (!from || !s.arrive) return { legs: [], side: {} };
    const a = [from.lat, from.lng], b = [s.lat, s.lng];
    let path = [a, b];
    if (s.arrive.by === "flight") {
      const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], dx = b[1] - a[1], dy = b[0] - a[0];
      const c = [mid[0] + dx * 0.18, mid[1] - dy * 0.18];
      path = Array.from({ length: 41 }, (_, k) => { const t = k / 40; return [(1 - t) ** 2 * a[0] + 2 * (1 - t) * t * c[0] + t ** 2 * b[0], (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * c[1] + t ** 2 * b[1]]; });
    }
    return { legs: [{ by: s.arrive.by, path }], side: {} };
  });
}

function preview() {
  const { trip, photos } = build();
  trip.id = "new-trip-preview";
  trip.routes = previewRoutes(trip);
  trip.photos = photos.map(({ p, entry }) => ({ ...entry, src: p.url, thumb: p.url }));
  TM.addTrip(trip);
  close();
  TM.openTrip(trip.id, -1);
}

// The web copy keeps where and when the photo was taken, using the trip's corrected date.
// The thumbnail also gives the photo its score and similarity fingerprint (scripts/likeness.mjs), kept on p.print.
async function resize(p, max) {
  return withGps(await redraw(p.file, max, max <= 400 ? (px, w, h, size) => { try { p.print = { ...Likeness.fingerprintPixels(px, w, h, 4, size), w: size[0], h: size[1] }; } catch {} } : null), { lat: p.lat, lng: p.lng, taken: p.taken });
}

async function redraw(file, max, pixels) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = new OffscreenCanvas(Math.round(bmp.width * k), Math.round(bmp.height * k));
  const ctx = c.getContext("2d");
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  if (pixels) pixels(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height, [bmp.width, bmp.height]);
  bmp.close();
  return new Uint8Array(await (await c.convertToBlob({ type: "image/jpeg", quality: 0.82 })).arrayBuffer());
}

async function download() {
  const { trip, photos } = build();
  const enc = new TextEncoder(), files = {};
  files[`trips/${trip.id}.json`] = enc.encode(JSON.stringify(trip, null, 2) + "\n");
  let n = 0, skipped = 0;
  for (const { p, entry } of photos) {
    ++n; progress(`Making web copies… ${n} of ${photos.length}`, n / photos.length);
    render();
    try {
      files["public/" + entry.src] = [await resize(p, 1600), { level: 0 }];
      files["public/" + entry.thumb] = [await resize(p, 400), { level: 0 }];
    } catch { skipped++; }
  }
  // Written after the thumbnails, which give each photo its score and fingerprint.
  files[`trips/${trip.id}.photos.json`] = enc.encode(JSON.stringify(build().photos.map((x) => x.entry), null, 2) + "\n");
  const zip = fflate.zipSync(files);
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([zip], { type: "application/zip" })), download: `${trip.id}.zip` });
  document.body.append(a); a.click(); a.remove();
  g.busy = "";
  g.done = `Downloaded ${trip.id}.zip with ${photos.length - skipped} photos.${skipped ? ` ${skipped} couldn't be read in this browser (often HEIC); add them with npm run photos.` : ""}`;
  render();
}

// Progress while reading or uploading: the bar and its words are updated where they are, so the rest of the guide
// (the starting point, its place search, the stops) stays usable and keeps what you're typing.
function progress(text, frac) {
  if (!g) return;
  const was = g.busy;
  g.busy = text; g.frac = frac; g.fracFor = text;
  const el = $("g-busy"), bar = el?.querySelector(".tm-progress");
  if (!was || !bar) return render();
  el.querySelector(".tm-note").textContent = text;
  bar.style.setProperty("--done", `${Math.round(Math.max(0, Math.min(1, frac)) * 1000) / 10}%`);
}

// Saving into the hosted site: the trip first (the site checks it and works out the roads), then each photo's web
// copy and thumbnail, made here so the originals never leave the computer.
async function save() {
  const { trip, photos } = build();
  g.busy = "Saving the trip…"; g.done = ""; render();
  const put = (url, body, type) => fetch(url, { method: "PUT", headers: { "content-type": type }, body });
  const body = () => JSON.stringify({ trip: build().trip, photos: photos.map((x) => x.entry) });
  let sent = body();
  let r = await put(`api/trips/${trip.id}`, sent, "application/json").catch(() => null);
  if (!r?.ok) {
    const e = r ? await r.json().catch(() => ({})) : {};
    g.busy = ""; g.done = `Couldn't save: ${e.error || "the site didn't answer"}.${e.problems ? " " + e.problems.join(" ") : ""}`; render();
    return;
  }
  let n = 0, failed = 0;
  for (const { p, entry } of photos) {
    ++n; progress(`Uploading photos… ${n} of ${photos.length}`, (n - 1) / photos.length);
    try {
      for (const [src, max] of [[entry.src, 1600], [entry.thumb, 400]]) {
        const res = await put("api/" + src, await resize(p, max), "image/jpeg");
        if (!res.ok) throw new Error(res.status);
      }
    } catch { failed++; }
  }
  // Anything changed while the photos went up (the starting point, the name, a stop) is saved now too.
  if (g && body() !== sent) await put(`api/trips/${trip.id}`, body(), "application/json").catch(() => null);
  if (!g) return;
  g.busy = "";
  if (failed) { g.done = `Saved, but ${failed} of ${photos.length} photos didn't upload (often HEIC files this browser can't read). Save again to retry them.`; render(); return; }
  const id = trip.id;
  close();
  TM.reload(id);
}

// ---------- Screen ----------
let canSave = null;
async function open() {
  g = fresh();
  if (canSave === null) canSave = await fetch("api/me").then(async (r) => r.ok && !(await r.json()).shared).catch(() => false); // a shared code only views
  $("guide").hidden = false;
  TM.dimTrip(true);
  render();
  setTimeout(() => $("guide").querySelector("input")?.focus(), 50);
}
// A full backup from Export (trip.json, or the export zip with photos/ beside it) made into a trip again, under
// this login. If the trip's id is taken it gets a new one, and its photo paths follow.
async function importBackup(file) {
  const say = (m) => { g.busy = ""; g.importMsg = m; render(); };
  g.busy = "Reading the backup…"; g.importMsg = ""; render();
  let json, files = {};
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
      files = fflate.unzipSync(bytes);
      const k = Object.keys(files).find((x) => /(^|\/)trip\.json$/.test(x));
      if (!k) return say("That zip has no trip.json. Tick Full backup when you export.");
      json = JSON.parse(new TextDecoder().decode(files[k]));
    } else json = JSON.parse(await file.text());
  } catch { return say("That file couldn't be read as a Hawalius backup."); }
  if (json?.format !== "hawalius-trip" || !json.trip?.id) return say("That file isn't a Hawalius trip backup.");
  const taken = new Set();
  try { const r = await fetch("api/trips"); if (r.ok) for (const t of await r.json()) taken.add(t.id); } catch {}
  const old = json.trip.id;
  let id = old, n = 2;
  while (taken.has(id)) id = `${old}-${n++}`;
  const moved = id === old ? json : JSON.parse(JSON.stringify(json).split(`photos/${old}/`).join(`photos/${id}/`));
  moved.trip.id = id;
  g.busy = "Saving the trip…"; render();
  const r = await fetch(`api/trips/${id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ trip: moved.trip, photos: moved.photos || [] }) }).catch(() => null);
  if (!r?.ok) { const e = r ? await r.json().catch(() => ({})) : {}; return say(`Couldn't import: ${e.error || "the site didn't answer"}.${e.problems ? " " + e.problems.join(" ") : ""}`); }
  const inZip = new Map(Object.entries(files).filter(([k]) => /(^|\/)photos\/[^/]+$/.test(k)).map(([k, v]) => [k.split("/").pop(), v]));
  const all = [...(moved.photos || []), ...moved.trip.stops.flatMap((s) => s.photos || [])];
  const srcs = [...new Set(all.flatMap((p) => [p.src, p.thumb]).filter((x) => x && x.startsWith(`photos/${id}/`)))];
  let sent = 0, missing = 0;
  for (const src of srcs) {
    const body = inZip.get(src.split("/").pop());
    if (!body) { missing++; continue; }
    ++sent; progress(`Uploading photos… ${sent} of ${srcs.length}`, (sent - 1) / srcs.length);
    const res = await fetch("api/" + src, { method: "PUT", headers: { "content-type": "image/jpeg" }, body }).catch(() => null);
    if (!res?.ok) missing++;
  }
  await TM.reload(id, -1);
  // With nothing to report the guide closes onto the trip; otherwise it says what's missing first.
  if (missing || id !== old) return say(`Imported ${moved.trip.title}${id !== old ? ` as a new trip, ${id}, because that id was taken` : ""}.${missing ? ` ${missing} photo files weren't in the backup or didn't upload; export with Photos, exact ticked to bring them.` : ""} Close this to see it.`);
  g.busy = "";
  close();
}

function close() {
  $("guide").hidden = true;
  TM.guideLayer.clearLayers();
  TM.dimTrip(false);
  g = null;
}

function stopRows() {
  const days = guideDays();
  return g.stops.map((s, i) => {
    const ph = g.photos.filter((p) => p.stop === s), r = days[i];
    const when = r ? (r.from === r.to ? day(r.from) : `${day(r.from).replace(/ \d{4}$/, "")} – ${day(r.to)}`) : "";
    if (g.editing === i) return `<li class="tm-edit">
      <label class="tm-field"><span>Name</span><input data-name="${i}" value="${esc(s.name)}" autocomplete="off"></label>
      <div class="tm-edit-actions">${i > 0 ? `<button class="ui-button ui-button--text" data-merge="${i}">Merge into ${esc(g.stops[i - 1].name)}</button>` : ""}<button class="ui-button ui-button--text" data-up="${i}"${i ? "" : " hidden"}>Move up</button><button class="ui-button ui-button--text ui-button--destructive" data-remove="${i}">Remove</button></div></li>`;
    return `<li><button class="ui-row" data-edit="${i}"><span class="ui-row-main"><span class="ui-row-title">${i + 1}. ${esc(s.name)}</span><span class="ui-row-meta">${esc([when, ph.length && `${ph.length} ${ph.length === 1 ? "photo" : "photos"}`].filter(Boolean).join(" · ") || "Added by hand")}</span></span></button></li>`;
  }).join("");
}

function render() {
  if (!g) return;
  const body = $("guide-body");
  const last = g.step === STEPS.length - 1;
  $("guide-next").textContent = last ? "Preview" : "Next";
  // Photos that know where they were taken wait for a choice of how precisely to keep that.
  $("guide-next").hidden = g.step === 0 && ((!g.photos.length && !g.stops.length && !g.skip) || (!g.photoLocation && g.photos.some((p) => p.lat != null)));
  $("guide-back").textContent = g.step ? "Back" : "Cancel";
  const where = `<p class="ui-summary">Step ${g.step + 1} of ${STEPS.length} · ${STEPS[g.step]}</p>`;
  const pct = g.frac == null || g.fracFor !== g.busy ? null : Math.round(Math.max(0, Math.min(1, g.frac)) * 1000) / 10;
  const busy = g.busy ? `<div class="ui-group" id="g-busy" role="status">${pct == null ? '<div class="ui-skeleton tm-busy"></div>' : `<div class="tm-progress" style="--done:${pct}%"></div>`}<p class="tm-note">${esc(g.busy)}</p></div>` : "";
  const located = g.photos.filter((p) => p.lat != null).length;
  const unplaced = g.photos.filter((p) => !p.stop);
  const shots = g.photos.filter((p) => p.screenshot).length;
  let html = "";
  if (g.step === 0) {
    const t = g.photos.map((p) => p.taken).filter(Boolean).sort();
    html = `${where}<h2 class="ui-title">Start with your photos</h2>
      <p>Choose every photo from the trip. Where and when each one was taken suggests the stops, in order. Nothing leaves this computer.</p>
      <div class="ui-group tm-fields">
        <label class="tm-field"><span>Trip name</span><input id="g-title" value="${esc(g.title)}" placeholder="New Zealand" autocomplete="off"></label>
        <label class="tm-field"><span>Started from</span><input id="g-start" value="${esc(g.start?.name || "")}" placeholder="Optional, e.g. London Heathrow" autocomplete="off"></label>
        <div class="ui-menu tm-results" id="g-start-results" hidden></div>
      </div>
      ${busy}
      ${g.photos.length && !g.busy ? `<section class="ui-section"><h3 class="ui-section-label">${g.photos.length} photos</h3><div class="ui-group"><p class="tm-note">${located} with a location${t.length ? ` · ${day(t[0])} to ${day(t[t.length - 1])}` : ""}${g.photos.length - located ? `. ${g.photos.length - located} without one are placed by time where they can be.` : ""}${shots ? `. ${shots} ${shots === 1 ? "screenshot is" : "screenshots are"} hidden from viewers; show them in Edit trip if you want them.` : ""}</p></div></section>
        <section class="ui-section"><h3 class="ui-section-label">Camera clocks</h3><ul class="ui-group">${Object.entries(g.cameras).map(([m, c]) => {
          const first = g.photos.filter((p) => p.model === m && p.raw).map((p) => p.raw).sort((a, b) => a - b)[0];
          return `<li class="ui-row"><span class="ui-row-main"><span class="ui-row-title">${esc(m)}</span><span class="ui-row-meta">${first ? "First photo taken on" : "No dates"}</span></span>${first ? `<input type="date" class="tm-date" data-camera="${esc(m)}" value="${iso(new Date(first.getTime() + c.shift)).slice(0, 10)}" aria-label="Date of the first photo from ${esc(m)}">` : ""}</li>`;
        }).join("")}</ul><p class="tm-hint">If a camera's clock was wrong, set the real date of its first photo and the rest move with it.</p></section>
        ${located ? `<section class="ui-section"><h3 class="ui-section-label">Photo locations</h3><div class="ui-group">${TM.locationPicker(g.photoLocation)}</div><p class="tm-hint">${g.photoLocation ? "" : "Choose one to carry on. "}${TM.LOCATION_HINT} You can change it later in Edit trip.</p></section>` : ""}` : ""}
      ${g.busy ? "" : `<div class="tm-actions"><button class="ui-button ui-button--primary" id="g-pick">${g.photos.length ? "Add more photos" : "Choose photos"}</button>${g.photos.length ? "" : `<button class="ui-button ui-button--text" id="g-skip">Add stops by hand instead</button><button class="ui-button ui-button--text" id="g-import">Import a backup</button>`}</div>`}
      ${g.importMsg ? `<p class="tm-hint" role="status">${esc(g.importMsg)}</p>` : ""}
      <input type="file" id="g-files" accept="image/*,.heic,.json" multiple hidden>
      <input type="file" id="g-backup" accept=".zip,.json,application/zip,application/json" hidden>`;
  } else if (g.step === 1) {
    html = `${where}<h2 class="ui-title">Check the stops</h2>
      <p>${g.stops.length ? "Suggested from your photos, in the order you got there. Tap a stop to rename, merge or remove it." : "Search for each place you stayed, in order."}</p>
      <div class="ui-group tm-fields"><label class="tm-field"><span>Add a stop</span><input id="g-add" placeholder="Search for a place" autocomplete="off"></label><div class="ui-menu tm-results" id="g-add-results" hidden></div></div>
      ${g.stops.length ? `<ul class="ui-group">${stopRows()}</ul>` : ""}${busy}`;
  } else if (g.step === 2) {
    html = `${where}<h2 class="ui-title">How did you get there?</h2>
      <p>A guess for each leg from how far it is and whether it crosses the sea. Driving legs follow real roads once the trip is in the repository.</p>
      <ul class="ui-group">${g.stops.map((s, i) => {
        const from = i === 0 ? g.start : g.stops[i - 1];
        if (!from) return "";
        return `<li class="ui-row"><span class="ui-row-main"><span class="ui-row-title">${esc(from.name)} to ${esc(s.name)}</span><span class="ui-row-meta">${Math.round(km([from.lat, from.lng], [s.lat, s.lng]))} km</span></span><select class="tm-select" data-by="${i}" aria-label="How you got from ${esc(from.name)} to ${esc(s.name)}">${BY.map(([v, l]) => `<option value="${v}"${s.by === v ? " selected" : ""}>${l}</option>`).join("")}</select></li>`;
      }).join("")}</ul>`;
  } else if (g.step === 3) {
    html = `${where}<h2 class="ui-title">${unplaced.length ? `${unplaced.length} ${unplaced.length === 1 ? "photo" : "photos"} without a place` : "Every photo has a place"}</h2>
      <p>${unplaced.length ? "These have no location and no date close to a stop. Pick a stop for any you can, or leave them; they'll sit in the trip's overview." : "Each photo went to a stop by where or when it was taken."}</p>
      ${unplaced.length ? `<div class="tm-pick-grid">${unplaced.slice(0, 120).map((p) => `<figure><img src="${p.url}" alt="" loading="lazy"><select class="tm-select" data-photo="${g.photos.indexOf(p)}" aria-label="Stop for ${esc(p.name)}"><option value="">No stop</option>${g.stops.map((s, i) => `<option value="${i}">${esc(s.name)}</option>`).join("")}</select></figure>`).join("")}</div>${unplaced.length > 120 ? `<p class="tm-hint">Showing the first 120.</p>` : ""}` : ""}`;
  } else {
    const placed = g.photos.filter((p) => p.stop).length;
    html = `${where}<h2 class="ui-title">${esc(g.title || "Your trip")} is ready</h2>
      <p class="ui-summary">${g.stops.length} stops · ${placed} photos placed${g.photos.length - placed ? ` · ${g.photos.length - placed} unplaced` : ""}</p>
      <p>${canSave ? "Save it to the site to see it on the map with real roads, then add stories to each stop. Only you (and the admin) can see it." : "Preview it on the map, then download it. The zip is laid out like this repository: copy it in, add stories to the trip file, and run <code>npm run routes</code> and <code>npm run build</code>."}</p>
      <section class="ui-section"><h3 class="ui-section-label">What you'll write for each stop</h3>${TM.sectionsEditor(g.sections)}<p class="tm-hint">Rename these, make each one prose (paragraphs) or a list (one line per item), reorder or add your own. You can change them later in Edit trip.</p></section>
      ${busy}${g.done ? `<div class="ui-group"><p class="tm-note">${esc(g.done)}</p></div>` : ""}
      ${g.busy ? "" : `<div class="tm-actions">${canSave ? `<button class="ui-button ui-button--primary" id="g-save">Save trip</button><button class="ui-button ui-button--text" id="g-download">Download instead</button>` : `<button class="ui-button ui-button--primary" id="g-download">Download trip</button>`}</div>`}`;
  }
  if (g.step === 2 || g.step === 3) html += busy;
  body.innerHTML = html;
  drawMap();
}

function drawMap() {
  const L = window.L, layer = TM.guideLayer;
  layer.clearLayers();
  const pts = [];
  const all = [...(g.start ? [g.start] : []), ...g.stops];
  all.forEach((s, i) => {
    pts.push([s.lat, s.lng]);
    if (i) L.polyline([[all[i - 1].lat, all[i - 1].lng], [s.lat, s.lng]], { color: getComputedStyle(document.documentElement).getPropertyValue("--ui-accent").trim(), weight: 3, opacity: 0.8, dashArray: ["flight", "ferry", "boat"].includes(s.by) ? "2 8" : null, interactive: false }).addTo(layer);
    const n = g.start ? i : i + 1;
    L.marker([s.lat, s.lng], { icon: L.divIcon({ className: "", html: n ? `<div class="tm-stop-mark past">${n}</div>` : '<div class="tm-start-mark"></div>', iconSize: [26, 26], iconAnchor: [13, 13] }) })
      .bindTooltip(esc(s.name), { className: "tm-tip", direction: "top", offset: [0, -14] }).addTo(layer);
  });
  for (const p of g.photos) if (p.lat != null) L.circleMarker([p.lat, p.lng], { radius: 3, weight: 0, fillOpacity: 0.5, fillColor: "#ffffff", interactive: false }).addTo(layer);
  if (pts.length && !g.framed) { g.framed = true; TM.fit(pts); }
}

// ---------- Wiring ----------
function results(box, list, pick, q = "") {
  box.hidden = !list.length && !q;
  box.innerHTML = list.length ? list.map((r, i) => `<button data-i="${i}"><span>${esc(r.name)}</span><span class="ui-secondary">${esc(r.sub)}</span></button>`).join("")
    : q ? `<p class="tm-hint">No places match "${esc(q)}". Try a town or an airport.</p>` : "";
  box.onclick = (e) => { const b = e.target.closest("button"); if (b) pick(list[+b.dataset.i]); };
  box.first = list.length ? () => pick(list[0]) : null;
}
let searchTimer;
function searchInto(input, box, pick) {
  clearTimeout(searchTimer);
  const q = input.value.trim();
  if (q.length < 3) return results(box, [], pick);
  box.hidden = false; box.first = null;
  box.innerHTML = '<p class="tm-hint">Searching…</p>';
  searchTimer = setTimeout(async () => {
    try { if (input.value.trim() === q) results(box, await search(q), pick, q); } catch { box.hidden = false; box.innerHTML = '<p class="tm-hint">Place search isn\'t available right now.</p>'; }
  }, 300);
}

document.addEventListener("input", (e) => {
  if (!g) return;
  const t = e.target;
  if (t.id === "g-title") g.title = t.value;
  else if (t.id === "g-start") searchInto(t, $("g-start-results"), (r) => { g.start = r; g.framed = false; defaultTravel(); render(); });
  else if (t.id === "g-add") searchInto(t, $("g-add-results"), (r) => {
    // A stop added by hand goes where it fits in time if it can't be told otherwise: at the end.
    g.stops.push({ id: "", name: r.name, lat: r.lat, lng: r.lng, by: null, named: true });
    g.framed = false; defaultTravel(); render(); $("g-add")?.focus();
  });
  else if (t.dataset.name) g.stops[+t.dataset.name].name = t.value;
  else if (t.dataset.secTitle !== undefined && t.closest("#guide")) TM.sectionsChange(g.sections, t.dataset, t.value);
});
document.addEventListener("change", (e) => {
  if (!g) return;
  const t = e.target;
  if (t.id === "g-files") read(t.files);
  if (t.id === "g-backup" && t.files[0]) importBackup(t.files[0]);
  else if (t.dataset.camera) {
    const m = t.dataset.camera, first = g.photos.filter((p) => p.model === m && p.raw).map((p) => p.raw).sort((a, b) => a - b)[0];
    const [y, mo, d] = t.value.split("-").map(Number);
    if (first && y) {
      const want = new Date(first); want.setFullYear(y, mo - 1, d);
      g.cameras[m].shift = want - first;
      datePhotos(); placeByPlace(); placeByTime(); render();
    }
  } else if (t.dataset.by) { const s = g.stops[+t.dataset.by]; s.by = t.value; if (!["flight", "ferry", "boat"].includes(t.value)) g.road = t.value; drawMap(); }
  else if (t.dataset.photo) { const p = g.photos[+t.dataset.photo]; p.stop = t.value === "" ? null : g.stops[+t.value]; p.manual = true; }
});
document.addEventListener("click", (e) => {
  if (!g || !e.target.closest("#guide")) return;
  const b = e.target.closest("button");
  if (!b) return;
  if (b.id === "guide-back") { if (g.step) { g.step--; render(); } else close(); }
  else if (b.id === "guide-next") { if (g.step === STEPS.length - 1) preview(); else { g.editing = -1; g.step++; render(); } }
  else if (b.id === "g-pick") $("g-files").click();
  else if (b.id === "g-import") $("g-backup").click();
  else if (b.id === "g-skip") { g.skip = true; g.step = 1; render(); }
  else if (b.id === "g-download") download();
  else if (b.id === "g-save") save();
  else if (b.dataset.photoLocation) { g.photoLocation = b.dataset.photoLocation; render(); }
  else if (TM.sectionsChange(g.sections, b.dataset)) render();
  else if (b.dataset.edit) { g.editing = +b.dataset.edit; render(); $("guide").querySelector(`[data-name="${g.editing}"]`)?.focus(); }
  else if (b.dataset.merge) {
    const i = +b.dataset.merge, into = g.stops[i - 1];
    for (const p of g.photos) if (p.stop === g.stops[i]) p.stop = into;
    g.stops.splice(i, 1); g.editing = -1; render();
  } else if (b.dataset.up) { const i = +b.dataset.up; [g.stops[i - 1], g.stops[i]] = [g.stops[i], g.stops[i - 1]]; g.stops[i].by = g.stops[i - 1].by = null; defaultTravel(); g.editing = i - 1; render(); }
  else if (b.dataset.remove) {
    const i = +b.dataset.remove;
    for (const p of g.photos) if (p.stop === g.stops[i]) p.stop = null;
    g.stops.splice(i, 1); g.editing = -1; defaultTravel(); render();
  }
});
document.addEventListener("keydown", (e) => {
  if (!g) return;
  if (e.key === "Escape") { e.preventDefault(); if (g.editing >= 0) { g.editing = -1; render(); } else close(); }
  else if (e.key === "Enter" && e.target.dataset?.name) { g.editing = -1; render(); }
  // Enter in a place search takes the top match.
  else if (e.key === "Enter" && (e.target.id === "g-start" || e.target.id === "g-add")) { e.preventDefault(); $(`${e.target.id}-results`)?.first?.(); }
});
// Photos can also be dropped anywhere while the guide is open.
addEventListener("dragover", (e) => { if (g) e.preventDefault(); });
addEventListener("drop", (e) => { if (!g) return; e.preventDefault(); if (e.dataTransfer?.files?.length) { g.step = 0; read(e.dataTransfer.files); } });

TM.openGuide = open;
TM.searchPlaces = search;
$("guide-open")?.addEventListener("click", open);
}
