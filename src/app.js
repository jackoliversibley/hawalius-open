// Travel memories: a map you step through, one stop at a time, in the order the trip happened.
// Data comes from window.TRAVEL (built from trips/*.json by scripts/build.mjs). Plain JS, Leaflet for the map.
{
const CFG = window.TRAVEL_CONFIG || {};
const DATA = window.TRAVEL || { trips: [] };
const trips = DATA.trips;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const desktop = () => matchMedia("(min-width: 900px)").matches;
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const isDark = () => {
  const t = document.documentElement.dataset.theme;
  return t === "dark" || (t !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
};
const item = (x) => (typeof x === "string" ? { text: x } : x);
const MODES = { flight: "flew", campervan: "drove the campervan", car: "drove", ev: "drove the electric car", road: "drove", ferry: "took the ferry", train: "took the train", bus: "took the bus", walk: "walked", boat: "took a boat" };
// Legs drawn as dotted lines: there's no road to follow.
const DOTTED = new Set(["flight", "ferry", "boat", "other"]);
// The trip's route lines ("lines": { "travelled", "ahead", "style" }): colours for the part already travelled and the
// part still to come, and how land legs are drawn (solid, dashed or dotted). Flights and crossings stay dotted.
const LINE_DASH = { solid: null, dashed: "10 8", dotted: "2 8" };
function lineOf(l, done) {
  const o = trip?.lines || {};
  return { color: done ? o.travelled || css("--ui-accent") : o.ahead || css("--ui-ink-3"), dashArray: DOTTED.has(l.by) ? "2 8" : LINE_DASH[o.style] ?? null };
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const PIN = '<svg class="tm-pin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.5"/></svg>';

let trip = null, idx = -1;
// The map style: one of the designed maps (src/mapstyles.js), "satellite", or "auto" (Atlas by day, Night in dark
// mode). Remembered per browser. "map" is what earlier versions stored for the plain map: it means auto.
const LOOKS = window.MapStyles?.LOOKS || {};
const STYLES = [...Object.keys(LOOKS), "satellite"];
const STYLE_INFO = { ...LOOKS, satellite: { name: "Satellite", hint: "Photos of the ground", land: "#4f6b3a", water: "#1d3b52" } };
let mode = (() => { let m; try { m = localStorage.getItem("tm-mode"); } catch {} m = m || CFG.defaultMode || "auto"; return m === "map" ? "auto" : m; })();
const vectorOn = () => !!CFG.vector?.styles && !!window.MapStyles;
// The style on screen now.
function look() {
  if (mode === "satellite" && CFG.layers?.satellite) return "satellite";
  if (!vectorOn()) return CFG.layers?.satellite ? "satellite" : "atlas";
  return LOOKS[mode] ? mode : isDark() ? "night" : "atlas";
}
let live = { base: null, labels: null, ok: false, errors: 0 };

// ---------- Map ----------
const map = L.map("map", { zoomControl: false, worldCopyJump: false, preferCanvas: true, minZoom: 2, maxZoom: 18 });
map.attributionControl.setPrefix(false);
map.createPane("vector").style.zIndex = 150;
map.createPane("imagery").style.zIndex = 160;
map.createPane("overlay").style.zIndex = 170;
map.createPane("labels").style.zIndex = 450;
map.getPane("labels").style.pointerEvents = "none";
const vectorRenderer = L.canvas({ pane: "vector", padding: 0.5 });
const overlayRenderer = L.canvas({ pane: "overlay", padding: 0.5 });
const baseLayer = L.layerGroup().addTo(map);
const imageryLayer = L.layerGroup().addTo(map);
const labelLayer = L.layerGroup().addTo(map);
const routeLayer = L.layerGroup().addTo(map);
const markLayer = L.layerGroup().addTo(map);
const hereLayer = L.layerGroup().addTo(map); // where the photo scrolled to in the strip was taken
const detailLayer = L.layerGroup().addTo(map);
const geoCache = {};
const sat = () => look() === "satellite";

// Live tiles where they can load. Where they can't (offline, or a locked-down preview), the built-in map and any
// baked imagery (npm run imagery) stand in, so the page never shows blank tiles.
// Satellite is a Leaflet tile layer; the designed maps are MapLibre GL drawing open vector tiles under Leaflet's own
// layers (the route, stops and photos stay Leaflet), loaded the first time one is shown (assets/maplibre.js).
let gl = null, tilesTurn = 0, mlLoading = null;
const styleJson = {};
function loadMapLibre() {
  if (window.maplibregl && L.maplibreGL) return Promise.resolve();
  return (mlLoading ||= new Promise((ok, no) => document.head.append(Object.assign(document.createElement("script"), {
    src: "assets/maplibre.js", onload: ok, onerror: () => { mlLoading = null; no(new Error("MapLibre did not load")); } }))));
}
async function vectorStyle(id) {
  const url = CFG.vector.styles[LOOKS[id]?.base || "liberty"];
  styleJson[url] ||= fetch(url).then((r) => { if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.json(); }).catch((e) => { delete styleJson[url]; throw e; });
  // Satellite: the imagery with the sea painted over it in one colour, so the joins between Esri's captures (haze and
  // sun glare on the water against clear water) don't show at sea.
  if (id === "satellite") return window.MapStyles.satellite(await styleJson[url], CFG.layers.satellite, { attribution: CFG.vector.attribution });
  return window.MapStyles.build(await styleJson[url], id, { terrain: CFG.vector.terrain, attribution: CFG.vector.attribution, terrainAttribution: CFG.vector.terrainAttribution });
}
// The trip's own stops and places already carry the app's labels and pins, so the map's names for them are hidden
// rather than printed twice beside the pin.
function hideTripNames() {
  const m = gl?.getMaplibreMap();
  // Not isStyleLoaded(): that stays false until the tiles are in, and the layers are there from style.load.
  const layers = (() => { try { return m?.getStyle()?.layers; } catch { return null; } })();
  if (!layers || !trip) return;
  const names = [...new Set(trip.stops.flatMap((s) => [s.name, s.short, ...placesOf(s).map((p) => p.name)]).filter(Boolean))];
  const name = ["coalesce", ["get", "name:latin"], ["get", "name"], ""];
  for (const l of layers) {
    if (l.type !== "symbol" || !["place", "water_name"].includes(l["source-layer"])) continue;
    try { m.setPaintProperty(l.id, "text-opacity", ["case", ["in", name, ["literal", names]], 0, 1]); } catch { return; } // style still loading: style.load runs it again
  }
}
function dropVector() { if (gl) { map.removeLayer(gl); gl = null; } }
function tilesFailed() {
  for (const l of [live.base, live.labels]) if (l) map.removeLayer(l);
  live.base = live.labels = null;
  dropVector();
  live.failed = true;
  drawFallback();
}
async function showVector(id, turn) {
  try {
    await loadMapLibre();
    const style = await vectorStyle(id);
    if (turn !== tilesTurn) return;
    if (gl) { gl.getMaplibreMap().setStyle(style); live.ok = true; drawFallback(); return; }
    // The MapLibre map exists only once the layer is on the Leaflet map.
    gl = L.maplibreGL({ style, interactive: false, fadeDuration: 0 }).addTo(map);
    const m = gl.getMaplibreMap();
    m.once("load", () => { if (turn === tilesTurn && !live.ok) { live.ok = true; drawFallback(); } });
    m.on("style.load", hideTripNames);
    m.on("error", () => { if (!live.ok && ++live.errors > 8) vectorFailed(turn); });
  } catch { if (turn === tilesTurn) vectorFailed(turn); }
}
// Where MapLibre can't run (no WebGL, or the vector tiles won't load), satellite is still the plain imagery.
function vectorFailed(turn) {
  if (turn !== tilesTurn) return;
  if (sat() && CFG.layers?.satellite) { dropVector(); live = { base: null, labels: null, ok: false, errors: 0 }; satRaster(turn); }
  else tilesFailed();
}
function setTiles() {
  for (const l of [live.base, live.labels]) if (l) map.removeLayer(l);
  const turn = ++tilesTurn;
  live = { base: null, labels: null, ok: false, errors: 0 };
  if (vectorOn() && (!sat() || CFG.layers?.satellite)) { drawFallback(); return showVector(look(), turn); }
  const kept = !!gl;
  dropVector();
  if (!sat() || !CFG.layers?.satellite) return drawFallback();
  if (kept) drawFallback();
  satRaster(turn);
}
function satRaster(turn) {
  const src = CFG.layers.satellite;
  const url = typeof src.url === "string" ? src.url : src.url[isDark() ? "dark" : "light"];
  live.base = L.tileLayer(url, { attribution: src.attribution, subdomains: src.subdomains || "abc", maxZoom: 19, maxNativeZoom: src.maxNativeZoom || 19, detectRetina: false, keepBuffer: 4 });
  live.base.on("tileload", () => { if (!live.ok && turn === tilesTurn) { live.ok = true; drawFallback(); } });
  live.base.on("tileerror", () => { if (!live.ok && ++live.errors > 4) tilesFailed(); });
  live.base.addTo(map);
  if (src.labels) {
    const labels = typeof src.labels === "string" ? src.labels : src.labels[isDark() ? "dark" : "light"];
    live.labels = L.tileLayer(labels, { subdomains: src.subdomains || "abc", maxZoom: 19, maxNativeZoom: src.maxNativeZoom || 19, pane: "overlayPane", detectRetina: true });
    live.labels.addTo(map);
  }
}

async function loadGeo(id) {
  if (geoCache[id]) return geoCache[id];
  const inline = DATA.geo?.[id];
  if (inline) return (geoCache[id] = inline);
  try { const r = await fetch(`geo/${id}.json`); return (geoCache[id] = await r.json()); } catch { return (geoCache[id] = null); }
}

function baked() { return DATA.imagery?.[trip?.id]?.images || []; }

async function drawBase() {
  baseLayer.clearLayers();
  const [world, local] = await Promise.all([loadGeo("world"), loadGeo(trip.id)]);
  const c = (n) => css(n);
  const satLook = sat() && baked().length;
  const land = satLook ? c("--tm-sat-land") : c("--tm-land"), water = satLook ? c("--tm-sat-water") : c("--tm-water");
  const opts = { pane: "vector", renderer: vectorRenderer, interactive: false };
  map.getContainer().style.background = water;
  if (world) L.geoJSON(world, { ...opts, style: { stroke: false, fillColor: land, fillOpacity: 1 } }).addTo(baseLayer);
  if (!local) return drawFallback();
  L.geoJSON(local.land, { ...opts, style: { color: c("--tm-border"), weight: 1, dashArray: "4 3", fillColor: land, fillOpacity: 1 } }).addTo(baseLayer);
  if (!satLook) {
    L.geoJSON(local.urban, { ...opts, style: { stroke: false, fillColor: c("--tm-urban"), fillOpacity: 1 } }).addTo(baseLayer);
    L.geoJSON(local.lakes, { ...opts, style: { stroke: false, fillColor: water, fillOpacity: 1 } }).addTo(baseLayer);
    L.geoJSON(local.rivers, { ...opts, style: (f) => ({ color: water, weight: f.properties.scalerank <= 6 ? 2 : 1.2 }) }).addTo(baseLayer);
  }
  // Roads and rail sit above any imagery, faintly, so routes still read on the satellite view.
  const o = { ...opts, pane: "overlay", renderer: overlayRenderer };
  const w = { 1: 2.6, 2: 1.8, 3: 1 };
  if (satLook) {
    L.geoJSON(local.roads, { ...o, style: (f) => ({ color: "#FFFFFF", opacity: 0.35, weight: w[f.properties.rank] * 0.8 }) }).addTo(baseLayer);
  } else {
    L.geoJSON(local.rail, { ...o, style: { color: c("--tm-rail"), weight: 1, dashArray: "5 3" } }).addTo(baseLayer);
    L.geoJSON(local.roads, { ...o, style: (f) => ({ color: c("--tm-road-edge"), weight: w[f.properties.rank] + 1.6 }) }).addTo(baseLayer);
    L.geoJSON(local.roads, { ...o, style: (f) => ({ color: f.properties.rank === 1 ? c("--tm-road-major") : c("--tm-road"), weight: w[f.properties.rank] }) }).addTo(baseLayer);
  }
  drawFallback();
}

// Shown only while live tiles are not: baked imagery (satellite view) and the built-in labels.
function drawFallback() {
  const offline = !live.ok;
  // With no live tiles and no baked imagery, both views would look the same, so hide the switch.
  $("style-box").hidden = !!live.failed && !baked().length && !vectorOn();
  map.getPane("vector").style.display = offline ? "" : "none";
  map.getPane("overlay").style.display = offline ? "" : "none";
  imageryLayer.clearLayers();
  if (offline && sat() && trip) {
    // The overview everywhere, plus the open stop's sharper images, so a phone loads only what it shows.
    const cur = idx >= 0 ? trip.stops[idx].id : null;
    const attribution = DATA.imagery?.[trip.id]?.attribution;
    for (const im of baked().filter((m) => m.level === 0 || m.stop === cur).sort((a, b) => a.level - b.level))
      L.imageOverlay(im.src, im.bounds, { pane: "imagery", interactive: false, attribution }).addTo(imageryLayer);
  }
  drawLabels();
}

// Town and airport names for the built-in map, biggest first, skipping any that would overlap.
function drawLabels() {
  labelLayer.clearLayers();
  if (live.ok || !trip) return;
  const local = geoCache[trip.id];
  if (!local) return;
  const z = map.getZoom(), view = map.getBounds().pad(0.2), boxes = [];
  const free = (x, y, wdt, h) => {
    if (boxes.some((b) => x < b[2] && x + wdt > b[0] && y < b[3] && y + h > b[1])) return false;
    boxes.push([x, y, x + wdt, y + h]);
    return true;
  };
  for (const s of trip.stops) { const p = map.latLngToContainerPoint([s.lat, s.lng]); boxes.push([p.x - 18, p.y - 18, p.x + 18, p.y + 18]); }
  if (idx >= 0) for (const pl of placesOf(trip.stops[idx])) { const p = map.latLngToContainerPoint([pl.lat, pl.lng]); boxes.push([p.x - 8, p.y - 14, p.x + 20 + pl.name.length * 8, p.y + 14]); }
  const towns = local.towns.filter((f) => f.properties.scalerank <= z - 1).sort((a, b) => a.properties.scalerank - b.properties.scalerank || b.properties.pop - a.properties.pop);
  const cls = sat() && baked().length ? "tm-label sat" : "tm-label";
  for (const f of towns) {
    const [lng, lat] = f.geometry.coordinates;
    if (!view.contains([lat, lng])) continue;
    const big = f.properties.scalerank <= Math.max(2, z - 6);
    const p = map.latLngToContainerPoint([lat, lng]), wdt = f.properties.name.length * (big ? 8 : 7) + 8;
    if (!free(p.x - 4, p.y - 8, wdt, 16)) continue;
    L.marker([lat, lng], { pane: "labels", interactive: false, keyboard: false,
      icon: L.divIcon({ className: cls + (big ? " big" : ""), html: `<i></i>${esc(f.properties.name)}`, iconSize: null, iconAnchor: [3, 7] }) }).addTo(labelLayer);
  }
  if (z >= 8) for (const f of local.airports) {
    const [lng, lat] = f.geometry.coordinates;
    if (!view.contains([lat, lng])) continue;
    const p = map.latLngToContainerPoint([lat, lng]), name = f.properties.name + " airport";
    if (!free(p.x - 4, p.y - 8, name.length * 7 + 8, 16)) continue;
    L.marker([lat, lng], { pane: "labels", interactive: false, keyboard: false,
      icon: L.divIcon({ className: cls + " air", html: `<i></i>${esc(name)}`, iconSize: null, iconAnchor: [3, 7] }) }).addTo(labelLayer);
  }
}
map.on("zoomend moveend", drawLabels);

// Picking the style that auto shows anyway keeps it automatic, so it still follows light and dark mode.
const pickStyle = (m) => setMode(m === (isDark() ? "night" : "atlas") ? "auto" : m);
function setMode(m) {
  mode = m;
  try { localStorage.setItem("tm-mode", m); } catch {}
  const now = look();
  document.documentElement.dataset.mapMode = now === "satellite" ? "satellite" : "map";
  document.documentElement.dataset.mapStyle = now;
  const b = $("mode"), name = STYLE_INFO[now]?.name || now;
  b.setAttribute("aria-label", `Map style: ${name}. Change the map style (S)`);
  b.title = `Map style: ${name}  S`;
  for (const x of document.querySelectorAll("[data-style]")) x.setAttribute("aria-checked", x.dataset.style === now);
  setTiles();
  if (trip) { drawBase(); drawRoute(); }
}
// The style menu: each style with a swatch of its land and water. On a computer it hangs from the layers button; on
// a phone the same styles are a row of swatches in the one menu at the top.
const styleSwatch = (id) => `<i class="tm-swatch" style="--land:${STYLE_INFO[id].land};--water:${STYLE_INFO[id].water}" aria-hidden="true"></i>`;
function styleButtons(withHint) {
  return STYLES.filter((id) => id !== "satellite" || CFG.layers?.satellite).map((id) => {
    const x = STYLE_INFO[id];
    return `<button role="menuitemradio" data-style="${id}" aria-checked="false"${withHint ? "" : ` aria-label="${esc(x.name)}: ${esc(x.hint)}"`}>${styleSwatch(id)}<span><b>${esc(x.name)}</b>${withHint ? `<small>${esc(x.hint)}</small>` : ""}</span></button>`;
  }).join("");
}
function cycleStyle() {
  const list = STYLES.filter((id) => id !== "satellite" || CFG.layers?.satellite), n = list.indexOf(look());
  pickStyle(list[(n + 1) % list.length]);
}
function styleMenu(open) {
  const menu = $("style-menu");
  menu.hidden = !open;
  $("mode").setAttribute("aria-expanded", open);
  if (open) (menu.querySelector('[aria-checked="true"]') || menu.querySelector("button")).focus({ preventScroll: true });
}

// Each stop's way in, worked out at build time (scripts/routes.mjs): a list of legs, each { by, path }.
const legsTo = (i) => trip.routes?.[i]?.legs || [];
// A side trip the trip hides ("hidden": true) is neither drawn nor listed.
// A guessed side trip or place ("guess": true) stays off the map and out of the panel until it is confirmed in
// Edit trip: the editor suggests it, nothing else shows it.
const shownSide = (i, place) => { const x = (trip.stops[i].sideTrips || []).find((y) => y.to === place); return !!x && !x.hidden && !x.guess; };
// A stop's places, then the waypoints on the way there (up to two, "arrive.waypoints"): both can hold photos and
// writing, and are tapped the same way.
const placesOf = (s) => [...(s.places || []).filter((p) => !p.guess), ...(s.arrive?.waypoints || []).map((x) => ({ ...x, waypoint: true }))];
const sideTrip = (i, place) => (shownSide(i, place) ? trip.routes?.[i]?.side?.[place] : null);

function drawRoute(animating = -1) {
  routeLayer.clearLayers();
  markLayer.clearLayers();
  hideTripNames();
  const accent = css("--ui-accent"), faint = css("--ui-ink-3");
  if (trip.start) {
    L.marker([trip.start.lat, trip.start.lng], { title: trip.start.name, icon: L.divIcon({ className: "", html: '<div class="tm-start-mark"></div>', iconSize: [14, 14], iconAnchor: [7, 7] }) })
      .bindTooltip(esc(trip.start.name), { className: "tm-tip", direction: "top", offset: [0, -8] })
      .addTo(markLayer);
  }
  // The way home (trip.end), drawn once the last stop is reached.
  if (trip.end) {
    const home = trip.stops.length, done = idx === home - 1 || idx < 0;
    for (const l of legsTo(home)) L.polyline(l.path, { ...lineOf(l, done), weight: done ? 4 : 2.5, opacity: done ? 0.95 : 0.55, lineCap: "round", interactive: false }).addTo(routeLayer);
    L.marker([trip.end.lat, trip.end.lng], { title: trip.end.name, icon: L.divIcon({ className: "", html: '<div class="tm-start-mark"></div>', iconSize: [14, 14], iconAnchor: [7, 7] }) })
      .bindTooltip(esc(trip.end.name), { className: "tm-tip", direction: "top", offset: [0, -8] })
      .addTo(markLayer);
  }
  // On the overview, before Start, the whole route is drawn in the trip's colour; once you set off, the part still to come goes grey.
  trip.stops.forEach((s, i) => {
    const done = (idx >= i || idx < 0) && i !== animating;
    for (const l of legsTo(i)) {
      L.polyline(l.path, { ...lineOf(l, done), weight: done ? 4 : 2.5, opacity: done ? 0.95 : 0.55, lineCap: "round", interactive: false }).addTo(routeLayer);
    }
    if (i === idx) {
      // A waypoint off the way ("side": true) is a short dashed spur from the nearest point of the route.
      for (const w of (s.arrive?.waypoints || []).filter((x) => x.side)) {
        const path = legsTo(i).flatMap((l) => l.path);
        if (!path.length) continue;
        const near = path.reduce((a, b) => (km(b, [w.lat, w.lng]) < km(a, [w.lat, w.lng]) ? b : a));
        L.polyline([near, [w.lat, w.lng]], { color: trip.lines?.travelled || accent, weight: 2.5, opacity: 0.8, dashArray: "6 6", lineCap: "round", interactive: false }).addTo(routeLayer);
      }
      for (const [to, x] of Object.entries(trip.routes?.[i]?.side || {})) {
        if (!shownSide(i, to)) continue;
        L.polyline(x.path, { color: trip.lines?.travelled || accent, weight: 2.5, opacity: 0.8, dashArray: "6 6", lineCap: "round", interactive: false }).addTo(routeLayer);
      }
    }
    const cls = i === idx ? "current" : i < idx || idx < 0 ? "past" : "";
    const m = L.marker([s.lat, s.lng], { zIndexOffset: i === idx ? 1000 : 0, title: s.name,
      icon: L.divIcon({ className: "", html: `<div class="tm-stop-mark ${cls}">${i + 1}</div>${i === idx ? `<span class="tm-stop-name">${esc(s.short || s.name)}</span>` : ""}`, iconSize: [26, 26], iconAnchor: [13, 13] }) });
    m.on("click", () => go(i));
    m.bindTooltip(esc(s.name), { className: "tm-tip", direction: "top", offset: [0, -14] });
    m.addTo(markLayer);
  });
}

// ---------- Journeys: a vehicle travels each leg ----------
// Vehicles come from src/vehicles.js: the trip can pick a design and three colours for each way of travelling.
// Side-on vehicles face right and flip to face the way they are going; aircraft are seen from above and turn.

let journey = 0; // bumped to cancel a journey in flight
const vehicleLayer = L.layerGroup().addTo(map);
// Where the photos on screen in a walkthrough were taken: a ring on the map at each, cleared with the
// next photos. Photos without a location get none.
const photoMarkLayer = L.layerGroup().addTo(map);
function markPhotos(srcs = [], o = {}) {
  photoMarkLayer.clearLayers();
  if (!trip || !srcs.length) return;
  const want = new Set(srcs), pts = [];
  const all = [...(trip.photos || []), ...trip.stops.flatMap((s) => s.photos || [])];
  for (const p of all) {
    if (!want.has(p.src)) continue;
    const at = spot(p);
    if (!at) continue;
    want.delete(p.src);
    pts.push(at);
    L.marker(at, { icon: L.divIcon({ className: "", html: '<div class="tm-walk-mark"></div>', iconSize: [26, 26], iconAnchor: [13, 13] }), interactive: false, keyboard: false, zIndexOffset: 1500 }).addTo(photoMarkLayer);
  }
  // Close in on where they were taken, keeping clear of the photos on screen;
  // two taken far apart pull the map out far enough to show both.
  if (o.move && pts.length && !travelling()) map.flyToBounds(L.latLngBounds(pts).pad(0.2), { ...padding(), maxZoom: 16, duration: 1.1 });
}
function stopJourney() { journey++; vehicleLayer.clearLayers(); clearTrail(); map.getContainer().classList.remove("tm-travelling"); }

const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

// The trail behind the vehicle: the line it has just drawn shows brighter, holds for TRAIL_HOLD, then
// fades over TRAIL_FADE into the travelled colour underneath. Each short piece of the trail keeps its own clock, so
// the bright part follows the vehicle like a comet's tail rather than the whole leg lighting up at once.
const TRAIL_HOLD = 1600, TRAIL_FADE = 400;
map.createPane("trail").style.zIndex = 410; // above the route lines, which are redrawn on arrival, below the markers
map.getPane("trail").style.pointerEvents = "none";
const trailRenderer = L.canvas({ pane: "trail", padding: 0.5 });
const trailLayer = L.layerGroup().addTo(map);
let trail = [], trailRaf = 0;
function brighter(colour) {
  const c = document.createElement("canvas").getContext("2d");
  c.fillStyle = colour;
  const hex = c.fillStyle; // the browser normalises any CSS colour to #rrggbb (or rgba() when it has alpha)
  const m = hex.match(/^#(..)(..)(..)$/) || [];
  const rgb = m.length ? m.slice(1).map((x) => parseInt(x, 16)) : [180, 68, 28];
  return `rgb(${rgb.map((v) => Math.round(v + (255 - v) * 0.3)).join(" ")})`;
}
function trailPiece(latlngs, style) {
  trail.push({ line: L.polyline(latlngs, { ...style, pane: "trail", renderer: trailRenderer, interactive: false }).addTo(trailLayer), born: performance.now() });
  if (!trailRaf) trailRaf = requestAnimationFrame(fadeTrail);
}
function fadeTrail(now) {
  trail = trail.filter((x) => {
    const age = now - x.born;
    if (age >= TRAIL_HOLD + TRAIL_FADE) { trailLayer.removeLayer(x.line); return false; }
    if (age > TRAIL_HOLD) x.line.setStyle({ opacity: 1 - (age - TRAIL_HOLD) / TRAIL_FADE });
    return true;
  });
  trailRaf = trail.length ? requestAnimationFrame(fadeTrail) : 0;
}
function clearTrail() { cancelAnimationFrame(trailRaf); trailRaf = 0; trail = []; trailLayer.clearLayers(); }
const sleep = (ms, id) => new Promise((r) => setTimeout(() => r(id === journey), ms));
const settle = (id) => new Promise((r) => { let done = false; const end = () => { if (!done) { done = true; r(id === journey); } }; map.once("moveend", end); setTimeout(end, 2600); });

// Travel along legs [{ by, path }]: frame them all, then run a vehicle along each in turn, drawing the line behind it.
// A walkthrough paused (src/show.js): the vehicle waits where it is until it plays again.
let travelHold = false;
async function travel(legs) {
  stopJourney();
  const id = journey;
  const all = legs.flatMap((l) => l.path);
  if (all.length < 2) return true;
  const container = map.getContainer();
  container.classList.add("tm-travelling");
  map.flyToBounds(L.latLngBounds(all), { ...padding(), maxZoom: 11, duration: 1.2 });
  if (!(await settle(id))) return false;
  const accent = css("--ui-accent");
  for (const l of legs) {
    const pts = l.path.map((p) => map.latLngToLayerPoint(p));
    const cum = [0];
    for (let n = 1; n < pts.length; n++) cum.push(cum[n - 1] + pts[n].distanceTo(pts[n - 1]));
    const total = cum[cum.length - 1];
    if (total < 2) continue;
    const plane = l.by === "flight";
    const ve = vehicleFor(l.by, trip.vehicles?.[l.by]);
    const wide = l.by === "train";
    const icon = ve ? L.divIcon({ className: "", html: `<div class="tm-vehicle ${plane ? "air" : "ground"} by-${l.by} is-${ve.id}"><div class="v" style="${ve.style}">${ve.svg}</div></div>`, iconSize: plane ? [44, 44] : wide ? [72, 40] : [64, 40], iconAnchor: plane ? [22, 22] : wide ? [36, 36] : [32, 36] })
      : L.divIcon({ className: "", html: '<div class="tm-vehicle dot"></div>', iconSize: [14, 14], iconAnchor: [7, 7] });
    const v = L.marker(l.path[0], { icon, interactive: false, keyboard: false, zIndexOffset: 2000 }).addTo(vehicleLayer);
    const base = { ...lineOf(l, true), weight: 4, opacity: 0.95, lineCap: "round", interactive: false };
    const line = L.polyline([l.path[0]], base).addTo(vehicleLayer);
    const bright = { ...base, color: brighter(base.color || accent), weight: 5, opacity: 1 };
    let trailFrom = l.path[0], trailSeg = 1, trailAt = 0;
    const el = () => v.getElement()?.querySelector(".tm-vehicle");
    // Screen pixels a second: brisk, but every leg gets long enough to watch.
    const ms = Math.min(plane ? 5200 : 4200, Math.max(plane ? 2600 : 1500, total * (plane ? 6 : 5)));
    let start = performance.now(), last = start;
    let seg = 1, facing = 1;
    const ok = await new Promise((resolve) => {
      const tick = (now) => {
        if (id !== journey) return resolve(false);
        if (travelHold) start += now - last;
        last = now;
        if (travelHold) return requestAnimationFrame(tick);
        const t = Math.min(1, (now - start) / ms), d = ease(t) * total;
        while (seg < cum.length - 1 && cum[seg] < d) seg++;
        const a = pts[seg - 1], b = pts[seg], f = (d - cum[seg - 1]) / (cum[seg] - cum[seg - 1] || 1);
        const here = L.point(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f), at = map.layerPointToLatLng(here);
        v.setLatLng(at);
        line.setLatLngs([...l.path.slice(0, seg), at]);
        // A new piece of trail every 60 ms, from where the last one ended to here (through any bends between).
        if (now - trailAt > 60 || t >= 1) { trailPiece([trailFrom, ...l.path.slice(trailSeg, seg), at], bright); trailFrom = at; trailSeg = seg; trailAt = now; }
        const e = el();
        if (e) {
          // Look a little ahead for the heading, so the vehicle doesn't twitch on every bend.
          let k = seg; while (k < pts.length - 1 && cum[k] - d < 12) k++;
          const dx = pts[k].x - here.x, dy = pts[k].y - here.y;
          if (plane) {
            const lift = Math.sin(Math.PI * t);
            e.style.transform = `rotate(${(Math.atan2(dy, dx) * 180) / Math.PI + 90}deg) scale(${1 + 0.45 * lift})`;
            e.style.setProperty("--lift", lift.toFixed(3));
          } else {
            if (Math.abs(dx) > 1.5) facing = dx < 0 ? -1 : 1;
            const tilt = Math.max(-14, Math.min(14, (Math.atan2(dy, Math.abs(dx)) * 180) / Math.PI * 0.35));
            e.style.transform = `scaleX(${facing}) rotate(${tilt * facing}deg)`;
          }
        }
        if (t < 1) requestAnimationFrame(tick); else resolve(true);
      };
      requestAnimationFrame(tick);
    });
    if (!ok) return false;
    if (legs.length > 1 && !(await sleep(250, id))) return false;
    vehicleLayer.removeLayer(v);
  }
  if (!(await sleep(300, id))) return false;
  container.classList.remove("tm-travelling");
  return true;
}

// A stop's photos, its hero (chosen, or the best by its score) first.
// Sidebar photos: one big photo (the hero first), then a row of thumbnails that scrolls sideways.
// Tapping a thumbnail makes it the big photo; tapping the big photo opens it full size.
// The stop's places and side trips as chips: tap one to see just its photos (and fly there); All shows every photo.
function placeChips(s) {
  const places = placesOf(s);
  if (!places.length) return "";
  const all = stopPhotos(s), count = (id) => all.filter((p) => placeOf(p, s) === id).length;
  const side = new Set((s.sideTrips || []).filter((x) => !x.hidden && !x.guess).map((x) => x.to));
  const chip = (id, label, n) => `<button class="tm-chip" data-focus="${esc(id)}" aria-pressed="${focus === (id || null)}">${label}${n ? ` <span class="tm-chip-n">${n}</span>` : ""}</button>`;
  return `<div class="tm-chips" role="group" aria-label="Show photos from">${chip("", "All", all.length)}${places.map((p) =>
    chip(p.id, `${side.has(p.id) ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 18c4 0 4-12 8-12s4 12 8 12"/></svg>' : ""}${esc(p.name)}`, count(p.id))).join("")}</div>
    ${focus && !shownPhotos().length ? `<p class="tm-note">No photos at ${esc(places.find((p) => p.id === focus)?.name || "")} yet. Pin some to it in Edit.</p>` : ""}`;
}

function sidePhotos(list) {
  const thumbs = list.length > 1 ? `<div class="tm-photos-side" aria-label="More photos, scroll sideways">${list.map((p, k) =>
    `<button class="tm-ph" data-pick="${k}" aria-label="Show photo ${k + 1}"${k ? "" : ' aria-current="true"'}${ph(p, true, p.thumb)}><img src="${esc(p.thumb || p.src)}" alt="" loading="lazy"></button>`).join("")}</div>` : "";
  return `<section class="ui-section"><div class="tm-photos-head"><h3 class="ui-section-label">Photos</h3><button class="ui-button ui-button--text" data-photos-top>Show over the map</button></div><button class="tm-side-hero tm-ph" data-photo="0" aria-label="Open photo full size"${ph(list[0])}><img src="${esc(list[0].src)}" alt="${esc(list[0].alt || list[0].caption || "")}"></button>${thumbs}</section>`;
}

// A stop's photos: in the order set in Edit trip ("photoOrder"), or else grouped by place, then by date.
function stopPhotos(s) {
  const list = [...(s.photos || []), ...(trip.photos || []).filter((p) => p.stop === s.id)].filter(shown).map((p, n) => ({ p, n }));
  const day = (x) => String(x.p.taken || "~");
  if (s.photoOrder?.length) { const at = new Map(s.photoOrder.map((src, n) => [src, n])); list.sort((a, b) => (at.get(a.p.src) ?? 1e6) - (at.get(b.p.src) ?? 1e6) || day(a).localeCompare(day(b)) || a.n - b.n); }
  else { const rank = new Map(placesOf(s).map((q, n) => [q.id, n])); list.sort((a, b) => (rank.get(a.p.at) ?? 1e3) - (rank.get(b.p.at) ?? 1e3) || day(a).localeCompare(day(b)) || a.n - b.n); }
  return heroFirst(list.map((x) => x.p), s.hero);
}
// The chosen hero first, or else the best photo: by its best-of score when the site has one (Edit trip > Best
// photos, scripts/likeness.mjs bestScore), else its quality score (scripts/score.mjs).
function heroFirst(list, chosen) {
  const hero = list.find((p) => p.src === chosen) || best(list);
  return hero ? [hero, ...list.filter((p) => p !== hero)] : list;
}
// A place in the open stop (one of its places, which side trips also go to) whose photos are shown on their own.
// A photo belongs to a place when it is pinned there ("at"), or else when it was taken within 3 km and that place
// is the nearest of the stop's places.
let focus = null;
const km = (a, b) => {
  const r = Math.PI / 180, h = Math.sin(((b[0] - a[0]) * r) / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(((b[1] - a[1]) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
};
const PLACE_KM = 3;
// Where a photo was taken, as far as the map is concerned. A phone sometimes stamps one photo with a bad fix (for example
// one photo 10 km out to sea from the park where the photos either side of it were taken). When the
// photos taken within 15 minutes either side agree with each other and this one is over 2 km from them, it takes
// their spot. Nothing is stored; Edit trip still shows the photo's own location.
const spots = new WeakMap();
function spot(p) {
  if (p.lat == null) return null;
  if (spots.has(p)) return spots.get(p);
  const t = Date.parse(p.taken || ""), near = [];
  if (!isNaN(t)) for (const q of trip.photos || []) {
    if (q === p || q.lat == null || q.stop !== p.stop) continue;
    const dt = Math.abs(Date.parse(q.taken || "") - t);
    if (dt <= 15 * 60000) near.push([q.lat, q.lng]);
  }
  let at = [p.lat, p.lng];
  if (near.length >= 2) {
    const mid = [near.map((x) => x[0]).sort((a, b) => a - b)[near.length >> 1], near.map((x) => x[1]).sort((a, b) => a - b)[near.length >> 1]];
    if (near.every((x) => km(x, mid) < 1) && km(at, mid) > 2) at = mid;
  }
  spots.set(p, at);
  return at;
}
function placeOf(p, s) {
  if (p.at) return p.at;
  const here = spot(p);
  if (!here || !placesOf(s).length) return null;
  let bestId = null, d = PLACE_KM;
  for (const q of placesOf(s)) { const k = km(here, [q.lat, q.lng]); if (k <= d) { d = k; bestId = q.id; } }
  return bestId;
}
function shownPhotos() {
  if (idx < 0) return [];
  const s = trip.stops[idx], list = stopPhotos(s);
  // A place, side trip or waypoint has its own hero ("hero" on the place), else its best photo leads.
  return focus ? heroFirst(list.filter((p) => placeOf(p, s) === focus), placesOf(s).find((q) => q.id === focus)?.hero) : list;
}
function setFocus(id) {
  if (idx < 0 || focus === id) return;
  focus = id;
  const keep = $("panel-body").scrollTop;
  renderStrip();
  renderPanel();
  $("panel-body").scrollTop = keep;
  drawDetail();
}
// A photo a collaborator hid (photos[].hidden) shows only in Edit trip; viewers never get it from the site at all.
const shown = (p) => !p.hidden;
const rankOf = (p) => p?.best ?? p?.score ?? -1;
// Panoramas the site marked (p.pano, scripts/likeness.mjs leadRank) lead only when nothing else with a score can.
const leadOf = (p) => (p?.pano ? -0.5 : rankOf(p));
const best = (list) => list.reduce((a, p) => (leadOf(p) > leadOf(a) ? p : a), null);
// The trip's hero: chosen, or the best-scoring photo of the whole trip.
function heroOf(t) {
  const list = allPhotos(t);
  if (t.hero && list.some((p) => p.src === t.hero)) return t.hero;
  const p = best(list);
  return leadOf(p) > -1 ? p.src : null;
}
function allPhotos(t) { return [...t.stops.flatMap((s) => s.photos || []), ...(t.photos || [])].filter(shown); }
// The blurred stand-in as a CSS url() with the whole address. A relative one breaks in Safari: it reads url() in a
// custom property against the stylesheet (assets/app.css), so it asked for assets/photos/..., got the page back, and
// asked again on every repaint.
const phUrl = (src) => `url('${new URL(src, document.baseURI).href.replace(/'/g, "%27")}')`;
// Before a photo arrives, its frame already has the photo's shape (w and h from npm run score) and shows a soft,
// blurred copy of its thumbnail with a slow sheen; the photo fades in over it. No black boxes. Where the frame's own
// image is the thumbnail (shows), there is nothing to stand in for, so no blurred copy.
function ph(p, fixed, shows) {
  if (!p) return "";
  const turned = p.rotate === 90 || p.rotate === 270;
  const shape = !fixed && p.w && p.h ? `aspect-ratio:${turned ? `${p.h}/${p.w}` : `${p.w}/${p.h}`};` : "";
  const thumb = p.thumb && p.thumb !== p.src && p.thumb !== shows ? `--ph:${esc(phUrl(p.thumb))};` : "";
  const rot = rotStyle(p);
  return shape || thumb || rot ? ` style="${shape}${thumb}${rot}"${rot ? " data-rot" : ""}` : "";
}
const editBtn = () => (trip.access === "edit" ? '<button class="ui-button tm-pill" data-edit>Edit</button>' : "");
// Site admins and the trip's Trip admins ("manage" from /api/trips) choose who can see and edit it.
const peopleUrl = () => `trip/${encodeURIComponent(trip.id)}/people`;
const peopleBtn = () => (trip.manage ? `<a class="ui-button tm-pill" href="${esc(peopleUrl())}">People</a>` : "");

let placeMarks = [];
// Show place names permanently only where they have room; the rest show on hover or tap.
function declutter() {
  const shown = [];
  for (const m of placeMarks) {
    const pt = map.latLngToContainerPoint(m.getLatLng());
    const clear = shown.every((q) => Math.abs(q.x - pt.x) > 150 || Math.abs(q.y - pt.y) > 28);
    if (clear) { shown.push(pt); m.openTooltip(); } else m.closeTooltip();
  }
}
map.on("zoomend moveend", declutter);

function drawDetail() {
  detailLayer.clearLayers();
  placeMarks = [];
  if (idx < 0) return;
  const s = trip.stops[idx];
  for (const p of placesOf(s)) {
    placeMarks.push(L.marker([p.lat, p.lng], { icon: L.divIcon({ className: "", html: '<div class="tm-place-mark"></div>', iconSize: [12, 12], iconAnchor: [6, 6] }) })
      .bindTooltip(esc(p.name), { className: "tm-tip", direction: "right", offset: [8, 0], permanent: true })
      .on("click", () => showPlace(p.id))
      .addTo(detailLayer));
  }
  // Each photo with a location is a soft dot where it was taken; the focused place's dots stand out.
  for (const ph of stopPhotos(s)) {
    if (ph.lat == null) continue;
    const on = !focus || placeOf(ph, s) === focus;
    const dot = L.circleMarker(spot(ph), { pane: "markerPane", radius: on ? 5 : 4, weight: 1.5, color: "#fff", opacity: on ? 0.9 : 0.35, fillColor: css("--ui-accent"), fillOpacity: on ? 0.55 : 0.18, className: "tm-photo-dot" });
    // On a phone a tap on a dot moves the photo line to that photo, with no little preview; on a
    // computer the preview shows on hover and a click opens it full size.
    if (desktop()) dot.bindTooltip(`<img src="${esc(ph.thumb || ph.src)}" alt="">`, { className: "tm-dot-tip", direction: "top", offset: [0, -6] });
    dot.on("click", () => {
      if (!on) setFocus(null);
      const n = shownPhotos().indexOf(ph);
      if (!desktop() && photosAt === "top" && n >= 0) return pickPhoto(n);
      const list = shownPhotos(); lightbox(list, Math.max(0, list.indexOf(ph)));
    }).addTo(detailLayer);
  }
}

// What sits under the top bar (the photo strip, the map's framing) follows its bottom edge, which moves when the
// modes drop to a second row.
const barBottom = () => $("bar").getBoundingClientRect().bottom;
new ResizeObserver(() => document.documentElement.style.setProperty("--bar-b", `${Math.round(barBottom())}px`)).observe($("bar"));
function padding() {
  // A walkthrough playing: keep the stop clear of its photos (on the right, or along the top).
  const stage = document.documentElement.classList.contains("tm-walking") && document.querySelector(".tm-show-right .tm-show-stage, .tm-show-left .tm-show-stage, .tm-show-top .tm-show-stage");
  if (stage) {
    const r = stage.getBoundingClientRect(), top = stage.closest(".tm-show-top") || r.left < innerWidth * 0.3;
    if (top) return { paddingTopLeft: [40, r.bottom + 24], paddingBottomRight: [40, 110] };
    // The side the next stop's photos will take (set by src/walk.js before the map moves), else where they are now;
    // the photo area is the same size on either side.
    const left = (document.documentElement.dataset.walkSide || (stage.closest(".tm-show-left") ? "left" : "right")) === "left";
    const edge = Math.min(r.left, innerWidth - r.right), w = r.width;
    return left ? { paddingTopLeft: [edge + w + 32, 40], paddingBottomRight: [40, 110] } : { paddingTopLeft: [40, 40], paddingBottomRight: [edge + w + 32, 110] };
  }
  // The small map preview beside Edit trip has nothing over it.
  if (document.body.classList.contains("tm-editing")) return { paddingTopLeft: [24, 24], paddingBottomRight: [24, 24] };
  const st = $("strip"), top = st.hidden ? 0 : st.getBoundingClientRect().bottom + 16;
  const card = $("card"), cr = !card.hidden && card.getBoundingClientRect(), lay = layNow();
  if (desktop()) {
    const right = lay === "top" ? 0 : lay === "side" ? $("photocol").offsetWidth : document.documentElement.classList.contains("tm-panel-off") ? 0 : $("panel").offsetWidth;
    const below = lay === "side" && cr ? cr.bottom + 16 : 0;
    return { paddingTopLeft: [40, Math.max(barBottom() + 24, top, below)], paddingBottomRight: [right + 40, $("clicker").hidden ? 110 : 170] };
  }
  let sheet = $("panel").classList.contains("collapsed") ? 140 : $("panel").offsetHeight + 20;
  if (cr) sheet = Math.max(sheet, innerHeight - cr.top + 16);
  return { paddingTopLeft: [30, Math.max(barBottom() + 16, top)], paddingBottomRight: [30, sheet] };
}

// Warm the browser cache with the tiles a view will need, so they're sharp when the map gets there.
const warmed = new Set();
function prefetch(b, maxZoom, wait) {
  if (!live.base) return;
  const o = live.base.options, pad = padding();
  const z = Math.min(maxZoom, map.getBoundsZoom(b, false, L.point(pad.paddingTopLeft).add(pad.paddingBottomRight)));
  const tz = Math.min(Math.round(z) + (o.zoomOffset || 0), o.maxNativeZoom ?? 19);
  const size = map.getSize(), c = map.project(b.getCenter(), tz), t = 256;
  const min = c.subtract(size.divideBy(2)).divideBy(t).floor().subtract([1, 1]);
  const max = c.add(size.divideBy(2)).divideBy(t).floor().add([1, 1]);
  // The base tiles, and the satellite's place names on top when it has them.
  for (const layer of [live.base, live.labels].filter(Boolean)) {
    const lo = layer.options, subs = typeof lo.subdomains === "string" ? lo.subdomains.split("") : lo.subdomains;
    const r = lo.detectRetina && L.Browser.retina ? "@2x" : "";
    for (let x = min.x; x <= max.x; x++) for (let y = Math.max(0, min.y); y <= max.y; y++) {
      const url = L.Util.template(layer._url, { ...lo, s: subs[Math.abs(x + y) % subs.length], x, y, z: tz, r });
      if (warmed.has(url) || warmed.size > 6000) continue;
      warmed.add(url);
      const img = new Image();
      img.decoding = "async";
      // wait: a list that collects a promise for each tile, for a walkthrough to wait on (preloadViews).
      if (wait) wait.push(new Promise((ok) => { img.onload = img.onerror = ok; }));
      img.src = url;
    }
  }
}
// Before a walkthrough plays: fetch the tiles of every view it will show,
// a few at a time, and resolve when they're in (or after limit ms, so a slow network never blocks it). views:
// [{ bounds: [[lat, lng], ...], zoom }] or { stop: i } for a stop as it opens, or { overview: true }.
async function preloadViews(views, onStep = () => {}, limit = 8000) {
  if (!trip || !live.base) return;
  const wait = [];
  for (const v of views) {
    if (v.overview) prefetch(L.latLngBounds(overviewPoints()), 9, wait);
    else if (v.stop != null && trip.stops[v.stop]) prefetch(stopBounds(v.stop), 14, wait);
    else if (v.legs != null) { const pts = legsTo(v.legs).flatMap((l) => l.path); if (pts.length > 1) prefetch(L.latLngBounds(pts), 11, wait); }
    else if (v.bounds?.length) prefetch(L.latLngBounds(v.bounds).pad(0.2), v.zoom || 16, wait);
  }
  if (!wait.length) return;
  let done = 0;
  wait.forEach((p) => p.then(() => { done++; if (done % 20 === 0 || done === wait.length) onStep(done, wait.length); }));
  await Promise.race([Promise.all(wait), new Promise((r) => setTimeout(r, limit))]);
}

function stopBounds(i) {
  const s = trip.stops[i], dLat = (CFG.stopSpanKm || 30) / 2 / 111, dLng = dLat / Math.cos((s.lat * Math.PI) / 180);
  return L.latLngBounds([[s.lat - dLat, s.lng - dLng], [s.lat + dLat, s.lng + dLng]]);
}

function fit(points, maxZoom, duration = 1.1) {
  const b = L.latLngBounds(points);
  prefetch(b, maxZoom);
  const o = { ...padding(), maxZoom, animate: !reduced(), duration };
  if (reduced()) map.fitBounds(b, o); else map.flyToBounds(b, o);
}

function overviewPoints() {
  // The main area of the trip: leave out far-off stopovers so the overview isn't mostly ocean.
  const lat = trip.stops.map((s) => s.lat).sort((a, b) => a - b), lng = trip.stops.map((s) => s.lng).sort((a, b) => a - b);
  const mid = [lat[lat.length >> 1], lng[lng.length >> 1]];
  const near = trip.stops.filter((s) => Math.hypot(s.lat - mid[0], s.lng - mid[1]) < 25);
  return (near.length ? near : trip.stops).map((s) => [s.lat, s.lng]);
}

function frame() {
  if (idx < 0) return fit(overviewPoints(), 9);
  // Every stop opens at the same height, about 12 km across (30 km was too far out), so moving
  // between towns feels the same each time.
  // Its places and photos are a pan or a tap away (tapping a place flies to it).
  const b = stopBounds(idx);
  fit([b.getSouthWest(), b.getNorthEast()], 14);
  // Fetch the next stop's tiles quietly while this one is on screen.
  if (idx + 1 < trip.stops.length) setTimeout(() => prefetch(stopBounds(idx + 1), 14), 2500);
}

async function driveTo(id) {
  const x = sideTrip(idx, id);
  if (!x || reduced()) return showPlace(id);
  if (await travel([x])) { vehicleLayer.clearLayers(); showPlace(id); }
}

function showPlace(id) {
  const p = placesOf(trip.stops[idx]).find((x) => x.id === id);
  if (!p) return;
  setFocus(id);
  fit([[p.lat, p.lng]], Math.max(Math.round(map.getZoom()), 15)); // clear of the photo strip and the panel
  map.once("moveend", () => placeMarks.forEach((m) => { if (m.getLatLng().equals([p.lat, p.lng])) m.openTooltip(); }));
}

function showPhoto(n) { lightbox(shownPhotos(), n); }

// ---------- Photos: a strip across the top, about a third of the screen, and full size on a tap ----------
// Where the photos go is the viewer's choice, kept on this device: "top" (the strip), "side" (in the panel, under
// the stop's summary) or "min" (tucked away behind a small Photos button).
let stripList = [];
let photosAt = (() => { try { return localStorage.getItem("tm-photos") || "top"; } catch { return "top"; } })();
function setPhotosAt(where) {
  photosAt = where;
  try { localStorage.setItem("tm-photos", where); } catch {}
  renderStrip();
  renderPanel();
  frame();
}
$("strip-side").addEventListener("click", () => setPhotosAt("side"));
$("strip-top").addEventListener("click", () => setPhotosAt("top"));
$("strip-min").addEventListener("click", () => setPhotosAt("min"));
// On a phone the photos open full screen, from the one in the middle (there is no sidebar to move them to).
$("strip-full").addEventListener("click", () => { const p = curPhoto(); lightbox(stripList, Math.max(0, stripList.indexOf(p))); });
$("strip-max").addEventListener("click", () => setPhotosAt("top"));
function renderStrip() {
  stripList = shownPhotos();
  const el = $("strip"), ctl = $("strip-ctl"), has = stripList.length > 0, col = photosAt === "side" && desktop();
  el.hidden = !has || photosAt !== "top";
  ctl.hidden = !has || (photosAt === "side" && !col);
  ctl.classList.toggle("min", photosAt === "min");
  ctl.classList.toggle("side", col);
  $("strip-count").textContent = stripList.length;
  const host = has && col ? $("photocol") : has && photosAt === "top" ? el : null;
  for (const x of [el, $("photocol")]) if (x !== host && x.firstChild) { x.innerHTML = ""; x.dataset.key = ""; }
  layout(); // first, so the line is on screen before it is scrolled
  if (host) reel(host, col ? "y" : "x");
}

// ---------- Two layouts ----------
// One big photo with the rest lined up after it: down the right of the map ("side", option A) or across the top
// ("top", option B). Each Next moves the line on by one, so the next photo is always the first one waiting.
// The place and its story float in a card (top middle beside the photos on the right, bottom right under the photos
// at the top), and Back and Next sit in the bottom middle. The stories sidebar slides in from the right edge on hover.
let bigSrc = null; // in Stops mode, the photo picked to be the big one
const hiddenParts = new Set((() => { try { return localStorage.getItem("tm-hidden") || ""; } catch { return ""; } })().split(",").filter(Boolean)); // "card", "clicker"
let storiesPinned = false, storiesTimer = 0, stepDir = 0;
function curPhoto() {
  if (!stripList.length) return null;
  if (nav !== "stops") {
    // Journey and Photos go through the photos in the order they were taken, so a stop opens on its first photo,
    // not its best one: the best is often the last, which left the line scrolled past the others and said "5 of 5"
    // with only one photo in sight.
    const list = navList();
    return list[Math.max(0, pi)] || stripList[0];
  }
  return stripList.find((p) => p.src === bigSrc) || stripList[0];
}
const photoWhen = (p) => p.taken ? (() => { const [y, m, d] = p.taken.slice(0, 10).split("-").map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; })() : "";
// One line of photos, in order: down the right (A) or across the top (B). The chosen photo is the big one, at the
// start of the line, and the line scrolls: whichever photo you scroll to the start grows into the big one, and
// clicking any photo brings it to the start. The line is built once per stop and mode; choosing a
// photo only moves the "on" mark and swaps in the full-size file, so nothing reloads.
const reelOrder = () => (nav === "stops" ? stripList : navList());
let reelAuto = 0, reelTimer = 0;
// Holding an arrow key or clicking fast flies through the photos: while the steps come quicker than
// FAST ms apart, each photo jumps into place without sliding and the map waits until you stop.
const FAST = 400;
const PHOTO_ZOOM = 16;
let stepAt = 0, stepFast = false, fitTimer = 0;
function reel(host, axis) {
  const order = reelOrder(), cur = curPhoto();
  const key = [trip.id, idx, nav, axis, order.length, order[0]?.src, order[order.length - 1]?.src].join("|");
  if (host.dataset.key !== key) {
    host.dataset.key = key;
    host.dataset.axis = axis;
    hereLayer.clearLayers();
    stripHere = null;
    const n = (p) => stripList.indexOf(p);
    host.innerHTML = `<div class="tm-reel" data-axis="${axis}" aria-label="Photos from this stop">${order.map((p, k) => {
      const turned = p.rotate === 90 || p.rotate === 270, ar = p.w && p.h ? (turned ? p.h / p.w : p.w / p.h).toFixed(4) : "";
      const st = ph(p, true, p.thumb).replace(' style="', ` style="${ar ? `--ar:${ar};` : ""}`) || (ar ? ` style="--ar:${ar}"` : "");
      return `<button class="tm-ph tm-ri" data-n="${n(p)}" data-k="${k}" aria-label="Show this photo"${st}><img src="${esc(p.thumb || p.src)}" alt="${esc(p.alt || p.caption || "")}" loading="${k < 8 ? "eager" : "lazy"}" decoding="async" draggable="false"><span class="tm-cap"></span><span class="tm-grip" aria-hidden="true"></span></button>`;
    }).join("")}</div>`;
  }
  stepDir = 0;
  reelSelect(host, order.indexOf(cur), true);
  reelLens(host);
}
// Marks photo k of the line as the big one, keeps it where it was on screen while the others change size, and
// (with bring) slides it to the start of the line.
function reelSelect(host, k, bring) {
  const box = host.querySelector(".tm-reel"), items = box ? box.children : [];
  const b = items[k];
  if (!b) return;
  const y = host.dataset.axis === "y", edge = (el) => (y ? el.getBoundingClientRect().top : el.getBoundingClientRect().left);
  const old = box.querySelector(".tm-ri.on");
  if (old !== b) {
    const before = edge(b);
    if (old) { old.classList.remove("on"); old.removeAttribute("aria-current"); old.setAttribute("aria-label", "Show this photo"); }
    b.classList.add("on");
    b.setAttribute("aria-current", "true");
    b.setAttribute("aria-label", "Open this photo full size");
    box[y ? "scrollTop" : "scrollLeft"] += edge(b) - before;
  }
  const order = reelOrder(), p = order[k];
  const s = trip.stops[idx], place = p && placesOf(s).find((q) => q.id === placeOf(p, s));
  const count = nav !== "stops" && pi >= 0 ? `${pi + 1} of ${order.length}` : `${k + 1} of ${order.length}`;
  b.querySelector(".tm-cap").textContent = [p?.caption || place?.name, count].filter(Boolean).join(" · ");
  // The big one gets its full-size file once that has arrived; until then its thumbnail stands in.
  const img = b.querySelector("img");
  if (p && p.src !== p.thumb && !img.dataset.full) {
    img.dataset.full = "1";
    const full = new Image();
    full.decoding = "async";
    full.fetchPriority = "high"; // the photo being looked at comes before the ones waiting
    full.src = p.src;
    (full.decode ? full.decode() : Promise.resolve()).then(() => { img.src = p.src; }, () => { img.src = p.src; });
  }
  warmPhotos(order, k);
  if (bring) {
    // On a phone the chosen photo sits in the middle of the line, with the ones before and after either side.
    const mid = !y && !desktop();
    const start = y ? b.offsetTop - box.offsetTop : b.offsetLeft - box.offsetLeft - (mid ? (box.clientWidth - b.offsetWidth) / 2 : 0);
    reelAuto = Date.now();
    box.scrollTo({ [y ? "top" : "left"]: Math.max(0, start), behavior: reduced() || stepFast || box.dataset.ready !== "1" ? "auto" : "smooth" });
    box.dataset.ready = "1";
  }
}
// The photos grow and shrink as the line moves, on a phone and on a computer alike. Every photo is
// laid out at the big size; each is scaled by how far it is from where the big one sits (the middle of the line on a
// phone, the start of the line on a computer: the left edge across the top, the top edge down the right), and the
// others close up so the gaps stay even. Only transforms change, so nothing is laid out again while it moves.
let lensFrame = 0;
const sizeVar = (k, def) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--" + k)) || def;
function reelLens(host) {
  const box = host?.querySelector(".tm-reel");
  if (!box || !box.children.length) return;
  const y = host.dataset.axis === "y", mid = !y && !desktop();
  const len = (b) => (y ? b.offsetHeight : b.offsetWidth), pos = (b) => (y ? b.offsetTop - box.offsetTop : b.offsetLeft - box.offsetLeft);
  const scroll = y ? box.scrollTop : box.scrollLeft, view = y ? box.clientHeight : box.clientWidth;
  // The smallest a photo gets: a share of the big one (phone), the small photos' height across the top, or the small
  // photos' height down the right. The sizes are read once a frame, not once a photo.
  const sm = mid ? 0 : sizeVar(y ? "photo-sm" : "strip-sm", y ? 190 : 62);
  const small = (b) => (mid ? 0.62 : y ? Math.min(1, sm / b.offsetHeight) : Math.min(1, sm / 100));
  const items = [...box.children].map((b) => {
    const at = pos(b) - scroll, l = len(b);
    // d: how far the photo is from the big spot, measured in its own length (0 there, 1 a whole photo away).
    const d = mid ? (at + l / 2 - view / 2) / (view * 0.6) : at / Math.max(1, l);
    return { b, l, d, at, s: 1 - (1 - small(b)) * Math.min(1, Math.abs(d)) };
  });
  for (const side of [1, -1]) {
    let gone = 0;
    for (const it of side > 0 ? items.filter((x) => x.d >= 0) : items.filter((x) => x.d < 0).reverse()) {
      const shrink = (1 - it.s) * it.l;
      // On a phone each photo shrinks about its middle; on a computer about its start, the big spot's side.
      const shift = mid ? -side * (gone + shrink / 2) : side > 0 ? -gone : gone + shrink;
      // Only photos on screen or about to be are moved: restyling every photo of a long line on every frame of a
      // scroll was what made it judder (18 Dec). One further off is moved before it can come into view.
      const at = it.at + shift;
      if (at > -2 * view && at < 3 * view) {
        const t = `translate${y ? "Y" : "X"}(${shift.toFixed(1)}px) scale(${it.s.toFixed(3)})`;
        if (it.b.style.transform !== t) it.b.style.transform = t;
      }
      gone += shrink;
    }
  }
}
for (const host of [$("strip"), $("photocol")]) host.addEventListener("scroll", () => { cancelAnimationFrame(lensFrame); lensFrame = requestAnimationFrame(() => reelLens(host)); }, { passive: true, capture: true });
addEventListener("resize", () => { reelLens($("strip")); reelLens($("photocol")); });
// Choosing photo n (an index into the stop's photos), from a click or from scrolling the line.
function pickPhoto(n) {
  const p = stripList[n];
  if (!p) return;
  if (nav === "stops") {
    bigSrc = p.src;
    const host = $("photocol").dataset.key ? $("photocol") : $("strip");
    reelSelect(host, reelOrder().indexOf(p), true);
    return markHere(p);
  }
  pi = navList().indexOf(p);
  showNav();
}
for (const el of [$("strip"), $("photocol")]) {
  el.addEventListener("click", (e) => {
    const b = e.target.closest(".tm-ri");
    if (!b || e.target.closest(".tm-grip") || Date.now() - sizedAt < 300) return;
    if (b.classList.contains("on")) return lightbox(stripList, +b.dataset.n);
    pickPhoto(+b.dataset.n);
  });
  // Scrolling the line: when it settles, the photo now at the start becomes the big one.
  el.addEventListener("scroll", () => {
    clearTimeout(reelTimer);
    reelTimer = setTimeout(() => {
      if (Date.now() - reelAuto < 700) return; // our own slide, not the person's
      const box = el.querySelector(".tm-reel");
      if (!box) return;
      const y = el.dataset.axis === "y", r = box.getBoundingClientRect(), at = y ? r.top : r.left;
      const kids = [...box.children], mid = (q) => (y ? q.top + q.height / 2 : q.left + q.width / 2);
      // On a phone, the photo nearest the middle of the line; elsewhere the first photo whose middle is past the
      // start of the line. Either way it settles in place, big.
      const b = !y && !desktop()
        ? kids.reduce((best, x) => (Math.abs(mid(x.getBoundingClientRect()) - (r.left + r.width / 2)) < Math.abs(mid(best.getBoundingClientRect()) - (r.left + r.width / 2)) ? x : best), kids[0])
        : kids.find((x) => mid(x.getBoundingClientRect()) > at);
      if (!b) return;
      if (!b.classList.contains("on")) pickPhoto(+b.dataset.n);
      else reelSelect(el, +b.dataset.k, true);
    }, 140);
  }, { passive: true, capture: true });
}

// The place card: where you are, and the start of its story. In Journey and Photos it follows the photo's place.
function cardHTML() {
  const s = trip.stops[idx], cur = nav !== "stops" && pi >= 0 ? curPhoto() : null;
  const at = (cur && placeOf(cur, s)) || focus, place = at && placesOf(s).find((q) => q.id === at);
  const items = sectionsOf(trip).filter((sec) => sec.kind !== "prose").flatMap((sec) => sectionText(s, sec).map(item));
  const prose = sectionsOf(trip).filter((sec) => sec.kind === "prose").map((sec) => sectionText(s, sec).trim()).find(Boolean);
  const here = place ? items.filter((x) => x.at === place.id) : [];
  const words = here.length ? here.map((x) => x.text).join(" · ") : prose ? prose.split(/\n\s*\n/)[0] : items.map((x) => x.text).join(" · ");
  const meta = [`Stop ${idx + 1} of ${trip.stops.length}`, place?.name, dates(s)].filter(Boolean).join(" · ");
  return `<p class="tm-card-meta">${esc(meta)}</p><h2 class="tm-card-title">${esc(s.name)}</h2>${words ? `<p class="tm-card-text">${esc(words)}</p>` : ""}
    <button class="tm-card-more" data-stories>Read the stories</button>
    <button class="tm-hide" data-hide="card" aria-label="Hide this card">${EYE_OFF}<span>Hide</span></button>`;
}
const EYE_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c6 0 9.5 7 9.5 7a17 17 0 0 1-2.6 3.4M6.5 6.6A17 17 0 0 0 2.5 12S6 19 12 19a9.6 9.6 0 0 0 4.3-1"/></svg>';
const layNow = () => document.documentElement.classList.contains("tm-lay-side") ? "side" : document.documentElement.classList.contains("tm-lay-top") ? "top" : "";
function layout() {
  const root = document.documentElement, has = !!trip && idx >= 0 && stripList.length > 0;
  const lay = desktop() && has && (photosAt === "side" || photosAt === "top") ? photosAt : "";
  root.classList.toggle("tm-lay-side", lay === "side");
  root.classList.toggle("tm-lay-top", lay === "top");
  if (!lay) { storiesPinned = false; root.classList.remove("tm-stories"); }
  $("stories-tab").hidden = !lay;
  $("stories-tab").setAttribute("aria-expanded", root.classList.contains("tm-stories"));
  // The card shows beside the photos on a computer, and on a phone while the sheet is tucked away.
  const card = $("card"), collapsed = $("panel").classList.contains("collapsed");
  card.hidden = !trip || idx < 0 || hiddenParts.has("card") || !(lay || (!desktop() && collapsed));
  card.innerHTML = card.hidden ? "" : cardHTML();
  // Back and Next in the bottom middle on a computer; on a phone the bar's own buttons carry the words.
  const ck = desktop() && !!trip && !hiddenParts.has("clicker");
  $("clicker").hidden = !ck;
  root.classList.toggle("tm-has-clicker", ck);
  const shows = [...hiddenParts].filter((k) => k !== "card" || (trip && idx >= 0));
  $("shows").hidden = !trip || !shows.length;
  $("shows").innerHTML = shows.map((k) => `<button data-show="${k}">${{ card: "Show the place card", clicker: "Show Back and Next" }[k]}</button>`).join("");
  navButtons();
}
function hidePart(k, on) {
  on ? hiddenParts.add(k) : hiddenParts.delete(k);
  store("tm-hidden", [...hiddenParts].join(",") || undefined);
  layout();
}
document.addEventListener("click", (e) => {
  const h = e.target.closest("[data-hide]");
  if (h) { e.stopPropagation(); return hidePart(h.dataset.hide, true); }
  const sh = e.target.closest("#shows [data-show]");
  if (sh) return hidePart(sh.dataset.show, false);
  if (e.target.closest("#card [data-stories]")) return openStories();
});
$("card").addEventListener("click", (e) => { if (!desktop() && !e.target.closest("button") && Date.now() - cardSwiped > 400) openStories(); });
// On a phone the place card follows a swipe: left for the next stop, right for the last one, up for
// the stories. It moves with the finger, so it is clear what will happen before letting go.
let cardTouch = null, cardSwiped = 0;
$("card").addEventListener("touchstart", (e) => {
  cardTouch = !desktop() && e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, dx: 0, dy: 0 } : null;
}, { passive: true });
$("card").addEventListener("touchmove", (e) => {
  if (!cardTouch) return;
  cardTouch.dx = e.touches[0].clientX - cardTouch.x;
  cardTouch.dy = e.touches[0].clientY - cardTouch.y;
  const side = Math.abs(cardTouch.dx) > Math.abs(cardTouch.dy);
  $("card").classList.add("tm-swiping");
  $("card").style.transform = side ? `translateX(${cardTouch.dx * 0.6}px)` : `translateY(${Math.min(0, cardTouch.dy) * 0.4}px)`;
}, { passive: true });
for (const ev of ["touchend", "touchcancel"]) $("card").addEventListener(ev, () => {
  const t = cardTouch;
  cardTouch = null;
  $("card").classList.remove("tm-swiping");
  $("card").style.transform = "";
  if (!t || !trip) return;
  const side = Math.abs(t.dx) > Math.abs(t.dy);
  if (side && Math.abs(t.dx) > 50) { cardSwiped = Date.now(); go(idx + (t.dx < 0 ? 1 : -1)); }
  else if (!side && t.dy < -40) { cardSwiped = Date.now(); openStories(); }
}, { passive: true });
function openStories() {
  if (!desktop()) { setCollapsed(false); return frame(); }
  if (layNow()) stories(true, true);
  else panelOff(false);
}
// The stories sidebar beside the photos: in while the pointer is over the right edge or the sidebar, or pinned
// open by a click on its tab (or the ] key).
function stories(open, pin) {
  if (pin !== undefined) storiesPinned = pin;
  document.documentElement.classList.toggle("tm-stories", open || storiesPinned);
  $("stories-tab").setAttribute("aria-expanded", open || storiesPinned);
}
const storiesLater = () => { clearTimeout(storiesTimer); storiesTimer = setTimeout(() => stories(false), 350); };
$("stories-tab").addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") { clearTimeout(storiesTimer); stories(true); } });
$("stories-tab").addEventListener("pointerleave", storiesLater);
$("stories-tab").addEventListener("click", () => stories(true, !storiesPinned));
$("panel").addEventListener("pointerenter", () => clearTimeout(storiesTimer));
$("panel").addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && layNow()) storiesLater(); });
// On a phone, press and hold the card or the photos to show their Hide switch.
for (const el of [$("card"), $("strip")]) {
  let t = 0;
  el.addEventListener("touchstart", () => { t = setTimeout(() => { el.classList.add("tm-hold"); setTimeout(() => el.classList.remove("tm-hold"), 4000); }, 500); }, { passive: true });
  for (const ev of ["touchend", "touchmove", "touchcancel"]) el.addEventListener(ev, () => clearTimeout(t), { passive: true });
}
$("ck-prev").addEventListener("click", () => step(-1));
$("ck-next").addEventListener("click", () => step(1));
let wide = desktop();
addEventListener("resize", () => { if (desktop() !== wide) { wide = desktop(); if (trip) { renderStrip(); renderPanel(); } } });

// Photos fade in once they have arrived (see ph()).
document.addEventListener("load", (ev) => {
  const img = ev.target;
  if (img.tagName !== "IMG") return;
  img.classList.add("ld");
  // A photo without a known shape takes its own once it has arrived.
  const f = img.closest(".tm-ri");
  if (f && !f.style.getPropertyValue("--ar") && img.naturalWidth) f.style.setProperty("--ar", (img.naturalWidth / img.naturalHeight).toFixed(4));
}, true);
document.addEventListener("error", (ev) => { if (ev.target.tagName === "IMG") ev.target.classList.add("ld", "broken"); }, true);

// Sizes of the photos, set by dragging their inner edges and remembered on this device: the width of the big photo
// down the right (photo-w), the height of the small ones there (photo-sm), the height of the strip across the top
// (strip-h) and the small ones' share of it (strip-sm).
const SIZES = { "photo-w": [320, () => Math.round(innerWidth * 0.62)], "photo-sm": [90, () => 420], "strip-h": [140, () => Math.round(innerHeight * 0.7)], "strip-sm": [25, () => 95] };
let sizedAt = 0;
function setSize(k, v, save) {
  const [lo, hi] = SIZES[k], n = Math.round(Math.max(lo, Math.min(hi(), v)));
  document.documentElement.style.setProperty("--" + k, n + (k === "strip-sm" ? "%" : "px"));
  if (save) try { localStorage.setItem("tm-size-" + k, n); } catch {}
  reelLens($("strip")); reelLens($("photocol"));
}
for (const k of Object.keys(SIZES)) { let v = null; try { v = localStorage.getItem("tm-size-" + k); } catch {} if (v) setSize(k, +v); }
for (const host of [$("strip"), $("photocol")]) host.addEventListener("pointerdown", (e) => {
  const g = e.target.closest(".tm-grip");
  if (!g || e.button) return;
  e.preventDefault();
  e.stopPropagation();
  const b = g.closest(".tm-ri"), big = b.classList.contains("on"), y = host === $("photocol"), r = b.getBoundingClientRect();
  const ar = r.width / r.height, box = host.getBoundingClientRect();
  const k = y ? (big ? "photo-w" : "photo-sm") : big ? "strip-h" : "strip-sm";
  const val = (ev) => (y ? (big ? r.right - ev.clientX : (r.right - ev.clientX) / ar) : big ? ev.clientY - box.top : ((ev.clientY - r.top) / box.height) * 100);
  document.documentElement.classList.add("tm-sizing");
  g.setPointerCapture(e.pointerId);
  const move = (ev) => setSize(k, val(ev));
  const up = (ev) => {
    g.removeEventListener("pointermove", move);
    g.removeEventListener("pointerup", up);
    g.removeEventListener("pointercancel", up);
    document.documentElement.classList.remove("tm-sizing");
    setSize(k, val(ev), true);
    sizedAt = Date.now();
    const on = host.querySelector(".tm-ri.on");
    if (on) reelSelect(host, +on.dataset.k, true);
    frame();
  };
  g.addEventListener("pointermove", move);
  g.addEventListener("pointerup", up);
  g.addEventListener("pointercancel", up);
});
// Double-click an edge to go back to the usual size.
for (const host of [$("strip"), $("photocol")]) host.addEventListener("dblclick", (e) => {
  const g = e.target.closest(".tm-grip");
  if (!g) return;
  const big = g.closest(".tm-ri").classList.contains("on"), k = host === $("photocol") ? (big ? "photo-w" : "photo-sm") : big ? "strip-h" : "strip-sm";
  document.documentElement.style.removeProperty("--" + k);
  try { localStorage.removeItem("tm-size-" + k); } catch {}
  sizedAt = Date.now();
  frame();
});

// The map follows the big photo: a ring marks where it was taken, and its place's label opens. The map
// only pans when that spot is off screen, and never changes stop or zoom.
let stripHere = null;
function markHere(p) {
  if (!p || p === stripHere || idx < 0) return;
  stripHere = p;
  const s = trip.stops[idx], place = placesOf(s).find((x) => x.id === placeOf(p, s));
  const at = spot(p) || (place && [place.lat, place.lng]);
  hereLayer.clearLayers();
  placeMarks.forEach((m) => m.closeTooltip());
  if (!at) return;
  L.circleMarker(at, { radius: 11, weight: 3, color: css("--ui-accent"), fillColor: css("--ui-accent"), fillOpacity: 0.25, className: "tm-here", interactive: false }).addTo(hereLayer);
  if (place) placeMarks.forEach((m) => { if (m.getLatLng().equals([place.lat, place.lng])) m.openTooltip(); });
  map.panInside(at, { ...padding(), animate: !reduced(), duration: 0.6 });
}

let lb = { list: [], n: 0 };
// tools (optional): a function giving controls to show under the photo, as Edit trip does to file a photo.
function lightbox(list, n, tools = lb.list === list ? lb.tools : null) {
  if (!list.length) return;
  lb = { list, n: (n + list.length) % list.length, tools };
  const p = list[lb.n];
  $("lb-img").classList.remove("ld");
  $("lb-img").parentElement.style.setProperty("--ph", p.thumb ? phUrl(p.thumb) : "none");
  $("lb-img").src = p.src;
  $("lb-img").style.cssText = rotStyle(p);
  $("lb-img").toggleAttribute("data-rot", !!p.rotate);
  $("lb-img").classList.toggle("turned", p.rotate === 90 || p.rotate === 270);
  // A quarter-turned photo takes up its turned height, so the caption sits below it rather than under it.
  $("lb-img").style.margin = "0";
  $("lb-img").onload = () => { const i = $("lb-img"); if (i.classList.contains("turned")) i.style.margin = `${(i.offsetWidth - i.offsetHeight) / 2}px ${(i.offsetHeight - i.offsetWidth) / 2}px`; };
  $("lb-img").alt = p.alt || p.caption || "";
  const when = p.taken ? (() => { const [y, m, d] = p.taken.slice(0, 10).split("-").map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; })() : "";
  $("lb-cap").textContent = [p.caption, when, `${lb.n + 1} of ${list.length}`].filter(Boolean).join(" · ");
  lightboxMap(null); // tools may show it again, as the Photo manager does
  $("lb-tools").hidden = !tools;
  $("lb-tools").innerHTML = tools ? tools(p, lb.n) : "";
  if ($("lb-img").complete && $("lb-img").naturalWidth) $("lb-img").classList.add("ld");
  warmPhotos(list, lb.n);
  $("lightbox").hidden = false;
}
const closeLightbox = () => { $("lightbox").hidden = true; $("lb-img").removeAttribute("src"); lightboxMap(null); };

// A small map beside the full-screen photo, so Show on map in the Photo manager keeps you with the photo instead of
// leaving for the trip view. It shows the trip's stops and where this photo was taken: its own
// location, or else its place, or else its stop, and says which. Its own map, so the trip view underneath is untouched.
let side = null; // { map, tiles, marks, trip }
function lightboxMap(x) {
  const box = $("lb-map");
  $("lightbox").classList.toggle("tm-lb-with-map", !!x);
  box.hidden = !x;
  if (!x) return;
  const { t, p, s } = x;
  if (!side) {
    const m = L.map("lb-map-canvas", { zoomControl: false, attributionControl: true, minZoom: 2, maxZoom: 18, keyboard: false });
    m.attributionControl.setPrefix(false);
    L.control.zoom({ position: "bottomright" }).addTo(m);
    m.createPane("land").style.zIndex = 150; // under the tiles, so it only shows where they fail
    side = { map: m, land: L.layerGroup().addTo(m), marks: L.layerGroup().addTo(m), tiles: null, look: null, trip: null };
  }
  const m = side.map;
  // The same map style as the trip view; the built-in land outline sits underneath in case its tiles can't load.
  const want = look() + (isDark() ? "-dark" : "");
  if (side.look !== want) {
    side.look = want;
    if (side.tiles) side.tiles.forEach((l) => m.removeLayer(l));
    side.tiles = [];
    const src = CFG.layers?.satellite;
    if (sat() && src) side.tiles.push(L.tileLayer(src.url, { attribution: src.attribution, maxZoom: 19, maxNativeZoom: src.maxNativeZoom || 19 }).addTo(m));
    else if (vectorOn()) {
      const id = look();
      loadMapLibre().then(() => vectorStyle(id)).then((style) => { if (side.look === want) side.tiles.push(L.maplibreGL({ style, interactive: false }).addTo(m)); }).catch(() => {});
    }
    m.getContainer().style.background = css("--tm-water");
    side.land.clearLayers();
    loadGeo("world").then((w) => { if (w) L.geoJSON(w, { pane: "land", interactive: false, style: { stroke: false, fillColor: css("--tm-land"), fillOpacity: 1 } }).addTo(side.land); });
  }
  side.marks.clearLayers();
  const accent = css("--ui-accent"), stops = (t.stops || []).filter((q) => q.lat != null);
  if (stops.length > 1) L.polyline(stops.map((q) => [q.lat, q.lng]), { color: css("--ui-ink-2"), weight: 1.5, opacity: 0.5, dashArray: "4 5", interactive: false }).addTo(side.marks);
  (t.stops || []).forEach((q, i) => {
    if (q.lat == null) return;
    L.marker([q.lat, q.lng], { interactive: false, keyboard: false, zIndexOffset: q === s ? 500 : 0,
      icon: L.divIcon({ className: "", html: `<div class="tm-stop-mark${q === s ? " current" : ""}">${i + 1}</div>`, iconSize: [26, 26], iconAnchor: [13, 13] }) }).addTo(side.marks);
  });
  const place = s && p.at ? [...(s.places || []), ...(s.arrive?.waypoints || [])].find((q) => q.id === p.at && q.lat != null) : null;
  const at = p.lat != null ? [+p.lat, +p.lng] : place ? [place.lat, place.lng] : s?.lat != null ? [s.lat, s.lng] : null;
  const stopName = s ? s.short || s.name : "";
  const note = p.lat != null ? `Where it was taken${stopName ? `, at ${stopName}` : ""}.`
    : place ? `No location of its own, so it shows at its place, ${place.name}.`
    : s ? `No location of its own, so it shows at its stop, ${stopName}.`
    : "No location, and not on a stop yet.";
  $("lb-map-note").textContent = note;
  // Wait for the panel to have its size before framing, so the pin lands in the middle.
  requestAnimationFrame(() => {
    m.invalidateSize();
    const animate = side.trip === t.id && !reduced();
    side.trip = t.id;
    if (at && (p.lat != null || place)) {
      L.circleMarker(at, { radius: 9, weight: 3, color: accent, fillColor: accent, fillOpacity: 0.3, className: "tm-here", interactive: false }).addTo(side.marks);
    }
    if (at) m.setView(at, p.lat != null ? 13 : place ? 12 : 10, { animate });
    else if (stops.length) m.fitBounds(stops.map((q) => [q.lat, q.lng]), { padding: [30, 30], maxZoom: 10, animate });
    else m.setView([20, 0], 2, { animate: false });
  });
}
$("lb-close").addEventListener("click", closeLightbox);
$("lb-prev").addEventListener("click", () => lightbox(lb.list, lb.n - 1));
$("lb-next").addEventListener("click", () => lightbox(lb.list, lb.n + 1));
$("lightbox").addEventListener("click", (e) => { if (e.target === $("lightbox") || e.target.tagName === "FIGURE") closeLightbox(); });
document.addEventListener("keydown", (e) => {
  if ($("lightbox").hidden) return;
  if (e.key === "Escape") closeLightbox();
  else if (e.key === "ArrowLeft") lightbox(lb.list, lb.n - 1);
  else if (e.key === "ArrowRight") lightbox(lb.list, lb.n + 1);
  else return;
  e.preventDefault(); e.stopImmediatePropagation();
}, true);
// Swipe between photos on a phone.
let touchX = null;
// Swipe down to leave full screen and go back to the map; the photo follows the finger down.
let touchY = null;
$("lightbox").addEventListener("touchstart", (e) => { if (e.target.closest("#lb-map")) { touchX = touchY = null; return; } touchX = e.touches[0].clientX; touchY = e.touches[0].clientY; }, { passive: true });
$("lightbox").addEventListener("touchmove", (e) => {
  if (touchY == null) return;
  const dy = e.touches[0].clientY - touchY, dx = e.touches[0].clientX - touchX;
  if (dy > 0 && dy > Math.abs(dx)) { $("lb-img").style.translate = `0 ${dy}px`; $("lightbox").style.opacity = Math.max(0.4, 1 - dy / 400); }
}, { passive: true });
$("lightbox").addEventListener("touchend", (e) => {
  if (touchX == null) return;
  const dx = e.changedTouches[0].clientX - touchX, dy = e.changedTouches[0].clientY - touchY; touchX = touchY = null;
  $("lb-img").style.translate = ""; $("lightbox").style.opacity = "";
  if (dy > 80 && dy > Math.abs(dx)) return closeLightbox();
  if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) lightbox(lb.list, lb.n + (dx < 0 ? 1 : -1));
});

// ---------- Dates ----------
// A stop can carry "date" ("2014-07-03" or "2014-07-03/2014-07-05"); otherwise dates come from its photos and run on
// to the day of the next stop, so a travel day counts for both (scripts/filing.mjs).
let daysNow = null; // worked out once per render, as trips change while editing
function dates(s) {
  if (daysNow?.trip !== trip) {
    const own = (x) => [...(x.photos || []), ...(trip.photos || []).filter((p) => p.stop === x.id)].filter(shown);
    daysNow = { trip, days: fillDays(stopDays(trip.stops, own)) };
    queueMicrotask(() => { daysNow = null; });
  }
  const r = daysNow.days[trip.stops.indexOf(s)];
  if (!r) return "";
  const [a, b] = [r.from, r.to];
  const d = (x) => { const [y, m, dd] = x.slice(0, 10).split("-").map(Number); return { y, m, d: dd }; };
  const x = d(a), y = b ? d(b) : x;
  if (x.y === y.y && x.m === y.m && x.d === y.d) return `${x.d} ${MONTHS[x.m - 1]}`;
  if (x.y === y.y && x.m === y.m) return `${x.d}–${y.d} ${MONTHS[x.m - 1]}`;
  return `${x.d} ${MONTHS[x.m - 1]} – ${y.d} ${MONTHS[y.m - 1]}`;
}

// ---------- Panel ----------
function rows(list, s) {
  return list.map(item).map((x) => {
    const place = x.at && placesOf(s).find((p) => p.id === x.at);
    if (!place) return `<li class="ui-row"><span class="ui-row-main"><span class="ui-row-title">${esc(x.text)}</span></span></li>`;
    return `<li><button class="ui-row" data-place="${esc(place.id)}"><span class="ui-row-main"><span class="ui-row-title">${esc(x.text)}</span><span class="ui-row-meta">${esc(place.name)}</span></span>${PIN}</button></li>`;
  }).join("");
}

function gallery(list) {
  if (!list.length) return "";
  return `<div class="tm-gallery${list.length > 1 ? " many" : ""}">${list.map((p) =>
    `<figure><span class="tm-ph"${ph(p)}><img src="${esc(p.src)}" alt="${esc(p.alt || p.caption || "")}" loading="lazy"></span>${p.caption ? `<figcaption>${esc(p.caption)}</figcaption>` : ""}</figure>`).join("")}</div>`;
}

function renderPanel() {
  const body = $("panel-body");
  if (idx < 0) {
    const counts = trip.stops.reduce((n, s) => n + writtenCount(trip, s), 0);
    const unplaced = (trip.photos || []).filter((p) => !p.stop && shown(p));
    body.innerHTML = `
      <p class="tm-meta">${esc(trip.subtitle || "")}</p>
      ${heroOf(trip) ? `<span class="tm-hero tm-ph"${ph(allPhotos(trip).find((p) => p.src === heroOf(trip)))}><img src="${esc(heroOf(trip))}" alt=""></span>` : ""}
      <div class="tm-title-row"><h2 class="ui-title">${esc(tripName(trip))}</h2><span class="tm-title-actions">${peopleBtn()}${editBtn()}</span></div>
      <p class="ui-summary">${trip.stops.length} stops${counts ? ` · ${counts} ${counts === 1 ? "thing" : "things"} written up` : ""}</p>
      ${trip.intro ? `<p>${esc(trip.intro)}</p>` : ""}
      ${overviewOf(trip).map((sec) => sec.kind === "prose"
        ? (sec.text || "").trim() ? `<section class="ui-section"><h3 class="ui-section-label">${esc(sec.title)}</h3><div class="ui-group tm-prose">${sec.text.trim().split(/\n\s*\n/).map((para) => `<p>${esc(para).replace(/\n/g, "<br>")}</p>`).join("")}</div></section>` : ""
        : sec.items?.length ? `<section class="ui-section"><h3 class="ui-section-label">${esc(sec.title)}</h3><ul class="ui-group">${rows(sec.items, {})}</ul></section>` : "").join("")}
      <section class="ui-section"><h3 class="ui-section-label">Stops, in order</h3><ul class="ui-group">${trip.stops.map((s, i) =>
        `<li><button class="ui-row" data-stop="${i}"><span class="ui-row-main"><span class="ui-row-title">${i + 1}. ${esc(s.name)}</span></span><span class="ui-row-trail">${esc(dates(s))}</span></button></li>`).join("")}</ul></section>
      ${unplaced.length ? `<section class="ui-section"><h3 class="ui-section-label">Photos not yet placed</h3>${gallery(unplaced)}</section>` : ""}`;
  } else {
    const s = trip.stops[idx];
    const ways = [...new Set(legsTo(idx).map((l) => MODES[l.by]).filter(Boolean))];
    const how = ways.length && ways.join(" and ");
    const from = idx > 0 ? trip.stops[idx - 1].short || trip.stops[idx - 1].name : trip.start?.name;
    const meta = [`Stop ${idx + 1} of ${trip.stops.length}`, dates(s), how && from && `${how} here from ${from}`].filter(Boolean).join(" · ");
    const sides = (s.sideTrips || []).filter((x) => !x.hidden && !x.guess).map((x) => ({ x, p: (s.places || []).find((q) => q.id === x.to) })).filter((y) => y.p);
    const n = writtenCount(trip, s);
    body.innerHTML = `
      <p class="tm-meta">${esc(meta)}</p>
      <div class="tm-title-row"><h2 class="ui-title">${esc(s.name)}</h2>${editBtn()}</div>
      ${navViewer()}
      <p class="ui-summary">${n ? `${n} ${n === 1 ? "thing" : "things"} written up` : "Nothing written up yet"}${stopPhotos(s).length ? ` · ${stopPhotos(s).length} ${stopPhotos(s).length === 1 ? "photo" : "photos"}` : ""}${placesOf(s).length ? ` · ${placesOf(s).length} ${placesOf(s).length === 1 ? "place" : "places"} on the map` : ""}</p>
      ${placeChips(s)}
      ${photosAt === "side" && !desktop() && shownPhotos().length ? sidePhotos(shownPhotos()) : ""}
      ${sectionsOf(trip).map((sec) => { const v = sectionText(s, sec);
        if (sec.kind === "prose") return v.trim() ? `<section class="ui-section"><h3 class="ui-section-label">${esc(sec.title)}</h3><div class="ui-group tm-prose">${v.trim().split(/\n\s*\n/).map((para) => `<p>${esc(para).replace(/\n/g, "<br>")}</p>`).join("")}</div></section>` : "";
        return v.length ? `<section class="ui-section"><h3 class="ui-section-label">${esc(sec.title)}</h3><ul class="ui-group">${rows(v, s)}</ul></section>` : ""; }).join("")}
      ${sides.length ? `<section class="ui-section"><h3 class="ui-section-label">Side trips</h3><ul class="ui-group">${sides.map(({ x, p }) =>
        `<li><button class="ui-row" data-side="${esc(p.id)}"><span class="ui-row-main"><span class="ui-row-title">${esc(p.name)}</span><span class="ui-row-meta">${esc(MODES[x.by || "campervan"] || "went")} out from ${esc(s.short || s.name)}</span></span>${PIN}</button></li>`).join("")}</ul></section>` : ""}
      ${s.pending ? `<section class="ui-section"><h3 class="ui-section-label">Still to come</h3><div class="ui-group"><p class="tm-note">${esc(s.pending)}</p></div></section>` : ""}`;
  }
  body.scrollTop = 0;
  window.TM?.renderJournal?.(); // the private journal, for Trip admins only (src/journal.js)
}

$("panel-body").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.photo) return lightbox(shownPhotos(), +b.dataset.photo);
  if ("focus" in b.dataset) { if (b.dataset.focus) showPlace(b.dataset.focus); else { setFocus(null); frame(); } return; }
  if (b.dataset.pick) {
    const k = +b.dataset.pick, p = shownPhotos()[k], hero = $("panel-body").querySelector(".tm-side-hero");
    if (!p || !hero) return;
    hero.dataset.photo = k;
    const img = hero.querySelector("img");
    if (p.thumb) hero.style.setProperty("--ph", phUrl(p.thumb));
    // The frame takes the photo's own shape, so a portrait one shows whole.
    const turned = p.rotate === 90 || p.rotate === 270;
    if (p.w && p.h) hero.style.aspectRatio = turned ? `${p.h}/${p.w}` : `${p.w}/${p.h}`; else hero.style.removeProperty("aspect-ratio");
    img.classList.remove("ld");
    img.src = p.src;
    img.alt = p.alt || p.caption || "";
    for (const t of b.parentElement.children) t.removeAttribute("aria-current");
    b.setAttribute("aria-current", "true");
    return;
  }
  if (b.hasAttribute("data-photos-top")) return setPhotosAt("top");
  if (b.dataset.stop) go(+b.dataset.stop);
  if (b.dataset.place) showPlace(b.dataset.place);
  if (b.dataset.side) driveTo(b.dataset.side);
  if ("edit" in b.dataset) window.TM?.openEditor?.();
});

function setCollapsed(v) { $("panel").classList.toggle("collapsed", v); if (trip) layout(); }
$("panel-toggle").addEventListener("click", () => { setCollapsed(!$("panel").classList.contains("collapsed")); frame(); });
// On a phone the sheet also follows a swipe: down (from its handle, or from the top of its content) tucks it away,
// up brings it back.
let sheetY = null;
$("panel").addEventListener("touchstart", (e) => {
  const atTop = e.target.closest("#panel-toggle") || $("panel-body").scrollTop <= 0 || $("panel").classList.contains("collapsed");
  sheetY = !desktop() && atTop && e.touches.length === 1 ? e.touches[0].clientY : null;
}, { passive: true });
$("panel").addEventListener("touchend", (e) => {
  if (sheetY == null) return;
  const dy = e.changedTouches[0].clientY - sheetY, down = $("panel").classList.contains("collapsed");
  sheetY = null;
  if ((!down && dy > 60) || (down && dy < -30)) { setCollapsed(!down); frame(); }
}, { passive: true });

// On a computer the panel can be made wider or narrower by its left edge, or hidden. Remembered on this device.
const PANEL = { min: 320, def: 440, max: () => Math.min(760, Math.round(innerWidth * 0.6)) };
const store = (k, v) => { try { v === undefined ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} };
const stored = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
function panelWidth(w, save) {
  w = Math.round(Math.max(PANEL.min, Math.min(PANEL.max(), w)));
  document.documentElement.style.setProperty("--panel-w", w + "px");
  document.documentElement.style.setProperty("--col-w", w + "px"); // the photos column (option A) keeps the width
  $("panel-resize").setAttribute("aria-valuenow", w);
  if (save) store("tm-panel-w", w);
}
function panelOff(off, save = true) {
  document.documentElement.classList.toggle("tm-panel-off", off);
  $("panel-show").hidden = !off;
  if (save) store("tm-panel-off", off ? "1" : undefined);
  setTimeout(() => { map.invalidateSize(); if (trip) frame(); }, 260);
}
panelWidth(+stored("tm-panel-w") || PANEL.def);
panelOff(stored("tm-panel-off") === "1", false);
$("panel-hide").addEventListener("click", () => (layNow() ? stories(false, false) : panelOff(true)));
$("panel-show").addEventListener("click", () => panelOff(false));
{
  const h = $("panel-resize");
  let x0 = 0, w0 = 0;
  const move = (ev) => panelWidth(w0 + (x0 - ev.clientX));
  const up = () => {
    removeEventListener("pointermove", move);
    document.documentElement.classList.remove("tm-resizing");
    panelWidth(parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--panel-w")), true);
    map.invalidateSize();
  };
  h.addEventListener("pointerdown", (ev) => {
    ev.preventDefault();
    x0 = ev.clientX; w0 = $("panel").offsetWidth;
    document.documentElement.classList.add("tm-resizing");
    addEventListener("pointermove", move);
    addEventListener("pointerup", up, { once: true });
  });
  h.addEventListener("dblclick", () => { panelWidth(PANEL.def, true); map.invalidateSize(); });
  h.addEventListener("keydown", (ev) => {
    const d = { ArrowLeft: 24, ArrowRight: -24 }[ev.key];
    if (!d) return;
    ev.preventDefault();
    panelWidth($("panel").offsetWidth + d, true);
    map.invalidateSize();
  });
}

// ---------- Timeline ----------
function renderTimeline() {
  $("stops").innerHTML = `<li><button data-i="-1"${idx < 0 ? ' aria-current="true"' : ""}><span class="n">·</span>Overview</button></li>` +
    trip.stops.map((s, i) => `<li><button data-i="${i}" class="${i < idx ? "past" : ""}"${i === idx ? ' aria-current="true"' : ""}><span class="n">${i + 1}</span><span class="t">${esc(s.short || s.name)}</span>${dates(s) ? ` <span class="d">${esc(dates(s))}</span>` : ""}</button></li>`).join("");
  const cur = $("stops").querySelector('[aria-current="true"]');
  cur?.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "nearest", inline: "center" });
  navButtons();
}
$("stops").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) go(+b.dataset.i); });
$("prev").addEventListener("click", () => step(-1));
$("next").addEventListener("click", () => step(1));

// ---------- Stepping: by stop, through the photos as a journey, or through one stop's photos ----------
// "stops": next and back move between stops. "journey": they step through each stop's photos in the order taken,
// the map following each photo, and after a stop's last photo the trip travels on to the next stop (pressing next
// while it travels skips to the stop). "photos": they step through the open stop's photos and stay there.
const NAV = [
  ["stops", "Stops", "Stop to stop, travelling between them", '<path d="M12 21s-6-5.5-6-11a6 6 0 0 1 12 0c0 5.5-6 11-6 11Z"/><circle cx="12" cy="10" r="2.2"/>'],
  ["journey", "Journey", "Every photo in order, then the next stop", '<circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="6" r="2.2"/><path d="M8.2 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.8"/>'],
  ["photos", "Photos", "Just the photos, skipping the travel", '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="m21 16-5-5-9 8"/>'],
];
const navIcon = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
let nav = (() => { try { const m = localStorage.getItem("tm-nav"); return NAV.some(([k]) => k === m) ? m : "stops"; } catch { return "stops"; } })();
let pi = -1, lastStep = 0;
function navList() {
  if (idx < 0) return [];
  return shownPhotos().map((p, n) => ({ p, n })).sort((a, b) => (a.p.taken || "~").localeCompare(b.p.taken || "~") || a.n - b.n).map((x) => x.p);
}
const travelling = () => map.getContainer().classList.contains("tm-travelling");
function setNav(m) {
  nav = m; pi = -1;
  try { localStorage.setItem("tm-nav", m); } catch {}
  renderNavPick(); renderPanel(); renderStrip();
}
// The three ways to step through a trip, at the top middle: a segmented control with a tooltip on each
// on a wide screen, and on a phone one pill that opens a menu, where each mode carries its own one-line explanation.
$("steps").innerHTML = NAV.map(([k, label, tip]) => `<button data-nav="${k}" aria-describedby="steps-tip" data-tip="${esc(tip)}">${label}</button>`).join("");
$("steps-menu").innerHTML = NAV.map(([k, label, tip, icon]) => `<button role="menuitemradio" data-nav="${k}">${navIcon(icon)}<span><b>${label}</b><small>${esc(tip)}</small></span></button>`).join("")
  // On a phone the map style lives in the same menu, so the top of the screen is one row.
  + `<div class="tm-menu-styles" role="group" aria-label="Map style">${styleButtons(false)}</div>`;
$("style-menu").innerHTML = styleButtons(true);
// On a phone the mode button joins the top bar as one round button; on a computer it sits in the middle.
function placeViews() {
  const v = $("views"), home = desktop() ? $("bar").querySelector(".tm-bar-in") : $("bar").querySelector(".tm-top");
  if (v.parentElement !== home) home.insertBefore(v, desktop() ? $("style-box") : null);
}
placeViews();
addEventListener("resize", placeViews);
function renderNavPick() {
  const [, label, , icon] = NAV.find(([k]) => k === nav);
  $("steps").querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.nav === nav));
  $("steps-menu").querySelectorAll("button").forEach((b) => b.setAttribute("aria-checked", b.dataset.nav === nav));
  $("steps-pick").innerHTML = `${navIcon(icon)}<span>${label}</span><svg class="tm-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>`;
  $("steps-pick").setAttribute("aria-label", `Stepping through: ${label}. Change how next and back step (m)`);
}
renderNavPick();
$("steps").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { setNav(b.dataset.nav); tipOff(); } });
// Tooltip: shows a moment after the pointer rests on a mode, or at once for keyboard focus.
let tipTimer = 0;
function tipOn(b, wait) {
  clearTimeout(tipTimer);
  tipTimer = setTimeout(() => {
    const t = $("steps-tip"), box = $("views").getBoundingClientRect(), r = b.getBoundingClientRect();
    t.textContent = b.dataset.tip;
    t.hidden = false;
    t.style.left = `${Math.max(8 - box.left, Math.min(r.left + r.width / 2 - box.left - t.offsetWidth / 2, innerWidth - 8 - box.left - t.offsetWidth))}px`;
  }, wait);
}
function tipOff() { clearTimeout(tipTimer); $("steps-tip").hidden = true; }
$("steps").addEventListener("pointerover", (e) => { const b = e.target.closest("button"); if (b && e.pointerType === "mouse") tipOn(b, 350); });
$("steps").addEventListener("pointerleave", tipOff);
$("steps").addEventListener("focusin", (e) => { const b = e.target.closest("button"); if (b?.matches(":focus-visible")) tipOn(b, 0); });
$("steps").addEventListener("focusout", tipOff);
function navMenu(open) {
  $("steps-menu").hidden = !open;
  $("steps-pick").setAttribute("aria-expanded", open);
  if (open) ($("steps-menu").querySelector('[aria-checked="true"]') || $("steps-menu").querySelector("button")).focus({ preventScroll: true });
}
$("steps-pick").addEventListener("click", () => navMenu($("steps-menu").hidden));
$("steps-menu").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b && b.dataset.style) { pickStyle(b.dataset.style); navMenu(false); return; } if (b) { setNav(b.dataset.nav); navMenu(false); $("steps-pick").focus({ preventScroll: true }); } });
$("steps-menu").addEventListener("keydown", (e) => {
  const items = [...$("steps-menu").querySelectorAll("button")], n = items.indexOf(document.activeElement);
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); items[(n + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length].focus(); }
  if (e.key === "Escape" || e.key === "Tab") { navMenu(false); if (e.key === "Escape") $("steps-pick").focus(); }
});
document.addEventListener("pointerdown", (e) => { if (!$("steps-menu").hidden && !e.target.closest("#views")) navMenu(false); });
function navButtons() {
  if (!trip) return;
  const list = navList();
  const last = idx >= trip.stops.length - 1;
  // Photos and Journey both carry on to the next stop after its last photo; only the very end stops them.
  $("prev").disabled = idx < 0;
  $("next").disabled = nav === "stops" ? last : last && Math.max(pi, 0) >= list.length - 1 && !travelling();
  $("next").classList.toggle("tm-skip", nav === "journey" && travelling());
  $("next").setAttribute("aria-label", nav === "journey" && travelling() ? "Skip the journey" : nav === "stops" ? "Next stop (→)" : "Next photo (→)");
  $("prev").setAttribute("aria-label", nav === "stops" ? "Previous stop (←)" : "Previous photo (←)");
  $("ck-prev").disabled = $("prev").disabled;
  $("ck-next").disabled = $("next").disabled;
  // On the overview the first press begins the trip, so it says Start.
  const word = nav === "journey" && travelling() ? "Skip" : idx < 0 ? "Start" : "Next";
  $("ck-next").querySelector("span").textContent = word;
  $("next").querySelector("span").textContent = word;
  $("next").classList.toggle("tm-start", word === "Start");
  if (idx < 0) { $("next").setAttribute("aria-label", "Start the trip (→)"); $("next").title = "Start the trip  →"; } else $("next").title = nav === "stops" ? "Next stop  →" : "Next photo  →";
  $("ck-prev").setAttribute("aria-label", $("prev").getAttribute("aria-label"));
  $("ck-next").setAttribute("aria-label", $("next").getAttribute("aria-label"));
  $("ck-label").textContent = idx < 0 ? "Overview" : nav !== "stops" && pi >= 0 ? `Photo ${pi + 1} of ${list.length}` : `Stop ${idx + 1} of ${trip.stops.length}`;
}
const cycleNav = () => setNav(NAV[(NAV.findIndex(([k]) => k === nav) + 1) % NAV.length][0]);

function step(dir) {
  if (!trip) return;
  const t = performance.now();
  stepFast = t - stepAt < FAST;
  stepAt = t;
  try { stepOn(dir); } finally { stepFast = false; }
}
function stepOn(dir) {
  stepDir = dir;
  if (nav === "stops") return go(idx + dir);
  // Travelling between stops: next skips to the stop; anything else waits for the journey.
  if (travelling()) { if (dir > 0 && nav === "journey") { stopJourney(); go(idx, true); pi = -1; navButtons(); } return; }
  const now = performance.now(), list = navList();
  // Photos go as fast as you click, in Journey too. Only a step on to another stop waits a moment for the map.
  const within = idx >= 0 && (dir > 0 ? Math.max(pi, 0) < list.length - 1 : pi > 0);
  if (nav !== "photos" && !within && now - lastStep < (reduced() ? 150 : 650)) return;
  lastStep = now;
  // Photos mode steps through the photos and jumps (no journey) to the next or previous stop at either end.
  if (nav === "photos") {
    if (idx >= 0 && pi + dir >= 0 && pi + dir < list.length) { pi += dir; return showNav(); }
    const to = idx + dir;
    if (to < -1 || to >= trip.stops.length) return navButtons();
    go(to, true);
    const next = navList();
    pi = dir > 0 ? (next.length ? 0 : -1) : next.length - 1;
    return pi >= 0 ? showNav() : navButtons();
  }
  // A stop opens on its first photo already big, so the first Next goes on to the second photo, and Back from the
  // first photo goes back to the stop (otherwise a click changes nothing you can see).
  if (dir > 0) {
    if (idx >= 0 && Math.max(pi, 0) < list.length - 1) { pi = Math.max(pi, 0) + 1; return showNav(); }
    // Going fast skips the journey's animation and lands on the next stop's first photo.
    if (idx < trip.stops.length - 1) { const fast = stepFast; go(idx + 1, fast); pi = -1; navButtons(); setTimeout(navButtons, 400); }
  } else {
    if (pi > 0) { pi--; return showNav(); }
    if (idx >= 0) { go(idx - 1); pi = navList().length - 1; if (pi >= 0) showNav(); }
  }
}
// The photo being shown: large at the top of the panel, marked in the strip, and the map moves to where it was
// taken (or to its place, or stays on the stop).
function showNav() {
  const list = navList(), p = list[pi];
  renderPanel();
  $("panel-body").scrollTop = 0;
  renderStrip(); // the big photo and the line after it move on by one (and so does the card)
  if (!p) return;
  warmPhotos(list, pi);
  const s = trip.stops[idx], at = spot(p) || (() => { const q = placesOf(s).find((x) => x.id === placeOf(p, s)); return q && [q.lat, q.lng]; })();
  // The map follows each photo quickly; while you go fast it waits, then moves once to where you stopped.
  clearTimeout(fitTimer);
  // Each photo shows at street level, where you can see what's around it.
  const move = () => { if (at) fit([at], Math.max(Math.round(map.getZoom()), PHOTO_ZOOM), 0.45); else frame(); };
  if (stepFast) fitTimer = setTimeout(() => { if (list[pi] === p) move(); }, FAST); else move();
}
const warmed2 = new Set();
function warmPhotos(list, n) {
  for (const k of [n + 1, n + 2, n + 3, n - 1]) {
    const q = list[k];
    if (!q?.src || warmed2.has(q.src)) continue;
    warmed2.add(q.src);
    const img = new Image();
    img.decoding = "async";
    img.fetchPriority = "low"; // after the photo on screen and the thumbnails in view
    img.src = q.src;
  }
}
function navViewer() {
  if (nav === "stops" || pi < 0) return "";
  if (photosAt === "top" || (photosAt === "side" && desktop())) return ""; // the big photo is already on screen
  const list = navList(), p = list[pi];
  if (!p) return "";
  const s = trip.stops[idx], place = placesOf(s).find((x) => x.id === placeOf(p, s));
  const when = p.taken ? (() => { const [y, m, d] = p.taken.slice(0, 10).split("-").map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; })() : "";
  return `<figure class="tm-viewer"><button class="tm-side-hero tm-ph" data-viewer aria-label="Open photo full size"${ph(p)}><img src="${esc(p.src)}" alt="${esc(p.alt || p.caption || "")}"></button>
    <figcaption class="ui-secondary">${esc([p.caption, place?.name, when, `${pi + 1} of ${list.length}`].filter(Boolean).join(" · "))}</figcaption></figure>`;
}
$("panel-body").addEventListener("click", (e) => { if (e.target.closest("[data-viewer]")) lightbox(navList(), pi); });

// ---------- Trips ----------
function renderTrips() {
  $("trip-title").textContent = tripName(trip);
  $("trip-sub").textContent = trip.subtitle || "";
  document.title = `${tripName(trip)} · ${CFG.title || "Travel memories"}`;
  // Edit sits in the top bar too, so it's there with the panel hidden.
  $("edit-open").hidden = trip.access !== "edit";
  $("photos-open").hidden = false;
  $("walk-open").hidden = false;
  // Saved is in the top bar too, as well as the trip menu, the globe and W.
  $("shows-open").hidden = !me;
}
$("mode").addEventListener("click", () => styleMenu($("style-menu").hidden));
$("style-menu").addEventListener("click", (e) => { const b = e.target.closest("[data-style]"); if (b) { pickStyle(b.dataset.style); styleMenu(false); $("mode").focus({ preventScroll: true }); } });
$("style-menu").addEventListener("keydown", (e) => {
  const items = [...$("style-menu").querySelectorAll("button")], n = items.indexOf(document.activeElement);
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); items[(n + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length].focus(); }
  if (e.key === "Escape" || e.key === "Tab") { styleMenu(false); if (e.key === "Escape") $("mode").focus(); }
});
document.addEventListener("pointerdown", (e) => { if (!$("style-menu").hidden && !e.target.closest("#style-menu, #mode")) styleMenu(false); });
$("edit-open").addEventListener("click", () => window.TM?.openEditor?.());
// The Photo manager (src/photos.js) opens on this trip, at the stop you're on; its Map button brings you back here.
function openPhotos() {
  if (!trip) return;
  window.TM?.openPhotos?.({ trips: [trip.id], stop: idx >= 0 ? trip.stops[idx].id : "", back: { from: "map", trip: trip.id, idx } });
}
$("photos-open").addEventListener("click", openPhotos);
// Walkthroughs (src/walk.js) and the Saved page (src/shows.js).
$("walk-open").addEventListener("click", () => window.TM?.openWalk?.());
$("shows-open").addEventListener("click", () => window.TM?.openShows?.());

// ---------- Trip picker ----------
// The trip's title opens a list of every trip you can see, newest first and grouped by year, with a search over
// titles, places and stops, and Mine / Shared with me when you have both. T opens it; arrows and Enter pick.
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const tripWhen = (t) => {
  const d = [...t.stops.map((s) => s.date), ...allPhotos(t).map((p) => p.taken)].filter(Boolean).sort();
  return d[0] || (t.year ? `${t.year}-01-01` : "");
};
const tripPlaces = (t) => [...new Set(t.stops.map((s) => s.name))];
let pickSel = 0, pickShow = "all", pickRows = [];
function openPicker() {
  $("picker").hidden = false; $("trip-pick").setAttribute("aria-expanded", "true");
  $("picker-q").value = ""; pickShow = "all"; renderPicker(true); $("picker-q").focus();
}
function closePicker() { if ($("picker").hidden) return; $("picker").hidden = true; $("trip-pick").setAttribute("aria-expanded", "false"); }
function renderPicker(first) {
  const q = $("picker-q").value.toLowerCase().split(/\s+/).filter(Boolean);
  const mine = trips.filter((t) => t.manage), shared = trips.filter((t) => t.owner && !t.manage);
  const chips = me && mine.length && shared.length ? [["all", "All"], ["mine", "Mine"], ["shared", "Shared with me"]] : [];
  $("picker-chips").hidden = !chips.length;
  $("picker-chips").innerHTML = chips.map(([v, l]) => `<button data-show="${v}" aria-pressed="${pickShow === v}">${l}</button>`).join("");
  let list = trips.filter((t) => pickShow === "all" || (pickShow === "mine" ? t.manage : t.owner && !t.manage));
  // What the search matched: a stop or place name is shown on the row, so "Ghent" says where.
  list = list.map((t) => {
    if (!q.length) return { t };
    const hay = [t.title, t.subtitle || "", ...tripPlaces(t), ...t.stops.flatMap((s) => (s.places || []).map((x) => x.name))].join(" ").toLowerCase();
    if (!q.every((w) => hay.includes(w))) return null;
    const at = [...t.stops.map((s) => s.name), ...t.stops.flatMap((s) => (s.places || []).map((x) => x.name))].find((n) => q.some((w) => n.toLowerCase().includes(w)) && !t.title.toLowerCase().includes(q.join(" ")));
    return { t, at };
  }).filter(Boolean).sort((a, b) => tripWhen(b.t).localeCompare(tripWhen(a.t)));
  pickRows = list;
  if (first) pickSel = Math.max(0, list.findIndex((x) => x.t === trip));
  pickSel = Math.min(pickSel, Math.max(0, list.length - 1));
  let year = "";
  const rows = list.map(({ t, at }, n) => {
    const w = tripWhen(t), y = w.slice(0, 4);
    const head = y !== year ? `<h3 class="tm-picker-year">${esc((year = y) || "Undated")}</h3>` : "";
    const hero = heroOf(t), ph0 = allPhotos(t).find((p) => p.src === hero);
    const thumb = ph0 ? `<img src="${esc(ph0.thumb || ph0.src)}" alt="" loading="lazy">` : "";
    const month = w ? MONTH[+w.slice(5, 7) - 1] + " " + y : "";
    const meta = [at ? `Has ${at}` : "", month, `${t.stops.length} ${t.stops.length === 1 ? "stop" : "stops"}`, at ? "" : tripPlaces(t).slice(0, 3).join(", ")].filter(Boolean).join(" · ");
    return `${head}<button class="tm-trip-row" role="option" data-pick-trip="${esc(t.id)}" data-n="${n}" aria-selected="${n === pickSel}"${t === trip ? ' aria-current="true"' : ""}>
      <span class="tm-trip-thumb">${thumb}</span>
      <span class="tm-trip-main"><span class="tm-trip-title">${tripYearTag(tripStartYear(t)) ? `<span class="tm-trip-year">${esc(tripYearTag(tripStartYear(t)))}</span> ` : ""}${esc(tripBareName(t.title))}</span><span class="tm-trip-meta">${esc(meta)}</span></span></button>`;
  }).join("");
  const globe = !q.length && trips.length > 1 ? `<button class="tm-trip-row tm-trip-new" data-pick-globe><span class="tm-trip-thumb"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3Z"/></svg></span><span class="tm-trip-main"><span class="tm-trip-title">All trips on a globe</span><span class="tm-trip-meta">And the countries you've been to · G</span></span></button>` : "";
  const add = me ? `<button class="tm-trip-row tm-trip-new" data-pick-new><span class="tm-trip-thumb"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg></span><span class="tm-trip-main"><span class="tm-trip-title">New trip</span><span class="tm-trip-meta">Make one from your photos · N</span></span></button>` : "";
  // Saved: slideshows and links to ones Claude made span trips, so they live here and on the globe,
  // not in a trip's top bar.
  const saved = me && !q.length ? `<button class="tm-trip-row tm-trip-new" data-pick-saved><span class="tm-trip-thumb"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12v18l-6-4.5L6 21z"/></svg></span><span class="tm-trip-main"><span class="tm-trip-title">Saved</span><span class="tm-trip-meta">Slideshows, and ones Claude made · W</span></span></button>` : "";
  $("picker-list").innerHTML = globe + saved + add + (rows || '<p class="tm-note">No trips match that.</p>');
  $("picker-list").querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
}
$("trip-pick").addEventListener("click", (e) => { e.stopPropagation(); $("picker").hidden ? openPicker() : closePicker(); });
$("picker-q").addEventListener("input", () => { pickSel = 0; renderPicker(); });
$("picker").addEventListener("click", (e) => {
  const c = e.target.closest("[data-show]");
  if (c) { pickShow = c.dataset.show; pickSel = 0; return renderPicker(); }
  if (e.target.closest("[data-pick-new]")) { closePicker(); return window.TM?.openGuide?.(); }
  if (e.target.closest("[data-pick-globe]")) { closePicker(); return openGlobe(); }
  if (e.target.closest("[data-pick-saved]")) { closePicker(); return window.TM?.openShows?.(); }
  const r = e.target.closest("[data-pick-trip]");
  if (r) { closePicker(); openTrip(r.dataset.pickTrip, -1); }
});
$("picker").addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); pickSel = Math.max(0, Math.min(pickRows.length - 1, pickSel + (e.key === "ArrowDown" ? 1 : -1))); renderPicker(); }
  else if (e.key === "Enter" && pickRows[pickSel]) { closePicker(); openTrip(pickRows[pickSel].t.id, -1); }
  else if (e.key === "Escape") { e.stopPropagation(); closePicker(); $("trip-pick").focus(); }
});
// The globe's code (src/globe.js, with d3-geo) loads the first time it's opened, and reaches the app through this.
window.TM = window.TM || {};
window.TM.globeKit = { trips, openTrip, loadGeo, allPhotos, heroOf, esc, css, store, stored, get me() { return me; }, get trip() { return trip; } };
let globeLoading = null;
function openGlobe() {
  // Home has a plain address, so a reload or a shared link lands on the globe again.
  if (location.hash) history.replaceState(null, "", location.pathname + location.search);
  // The loading screen stays until the globe has its world and is drawing, then fades.
  if (window.TM?.openGlobe) return void Promise.resolve(window.TM.openGlobe()).finally(homeBooted);
  loadGlobe().then(() => window.TM.openGlobe()).catch(() => { globeLoading = null; }).finally(homeBooted);
}
function loadGlobe() {
  return globeLoading ||= new Promise((ok, fail) => document.head.append(Object.assign(document.createElement("script"), { src: "assets/globe.js", onload: ok, onerror: fail })));
}
// The loading screen src/boot.js puts over the map on a reload of the home page (the globe's dark space with the
// Hawalius loading mark) comes off once the globe is drawing (or the page goes somewhere else, or the globe can't load), so a
// reload never flashes the map first.
function homeBooted() { document.documentElement.classList.remove("tm-home-boot"); }
document.addEventListener("pointerdown", (e) => { if (!$("picker").hidden && !e.target.closest("#picker, #trip-pick")) closePicker(); });

async function openTrip(id, i) {
  const t = trips.find((x) => x.id === id) || trips[0];
  const changed = t !== trip;
  trip = t;
  store("tm-trip", t.id);
  if (changed) { renderTrips(); tripLoading(drawBase()); }
  go(i, true);
}
// The loading mark (public/_gate/loading.svg) over the map
// while a newly opened trip's outlines and map tiles come in. Only shown if that takes more than a moment, and never
// for more than 5 s.
let tripLoadTurn = 0;
function tripLoading(drawn) {
  const turn = ++tripLoadTurn, el = $("trip-loading");
  let over = false;
  const show = setTimeout(() => {
    if (over) return;
    // In the middle of the map you can see: beside the story panel on a computer, above the bottom sheet on a phone.
    const r = $("panel").getBoundingClientRect(), side = desktop() && r.width && r.left > innerWidth * 0.3;
    el.style.left = side ? `${r.left / 2}px` : "";
    el.style.top = !desktop() && r.height && r.top > innerHeight / 3 ? `${r.top / 2}px` : "";
    el.hidden = false;
  }, 250);
  const done = () => { if (turn !== tripLoadTurn) return; over = true; clearTimeout(show); el.hidden = true; };
  const settled = () => new Promise((ok) => {
    const t0 = Date.now();
    const busy = () => live.base?.isLoading?.() || (gl && !gl.getMaplibreMap?.()?.loaded?.());
    (function check() { if (Date.now() - t0 > 300 && !busy()) ok(); else setTimeout(check, 120); })();
  });
  Promise.race([Promise.resolve(drawn).then(settled), new Promise((ok) => setTimeout(ok, 5000))]).then(done, done);
}

function go(i, force) {
  if (!trip) return Promise.resolve(false);
  i = Math.max(-1, Math.min(trip.stops.length - 1, i));
  if (i === idx && !force) return Promise.resolve(true);
  stopJourney();
  // Stepping on to the next stop travels there; jumps, going back and reduced motion just move the map.
  const journeyTo = !force && i === idx + 1 && i >= 0 && !reduced() && legsTo(i).length ? i : -1;
  if (i !== idx) { focus = null; pi = -1; bigSrc = null; }
  idx = i;
  // On a phone a stop with photos at the top opens with its sheet tucked away, so the photo, the map and the
  // place card all show; the stories are a tap or a swipe up away.
  if (!desktop()) setCollapsed(i >= 0 && photosAt === "top" && stopPhotos(trip.stops[i]).length > 0);
  const hash = idx < 0 ? trip.id : `${trip.id}-${trip.stops[idx].id}`;
  if (location.hash.slice(1) !== hash) history.replaceState(null, "", "#" + hash);
  renderTimeline();
  renderPanel();
  renderStrip();
  drawRoute(journeyTo);
  if (journeyTo < 0) {
    drawDetail();
    if (sat() && !live.ok) drawFallback();
    frame();
    return Promise.resolve(true);
  }
  detailLayer.clearLayers();
  // A walkthrough (src/walk.js) waits for the journey to finish.
  return travel(legsTo(journeyTo)).then((arrived) => {
    if (!arrived) return;
    vehicleLayer.clearLayers();
    navButtons();
    drawRoute();
    drawDetail();
    if (sat() && !live.ok) drawFallback();
    frame();
    return true;
  });
}

function fromHash() {
  const h = decodeURIComponent(location.hash.slice(1));
  // #shows is the Shows page (src/shows.js).
  if (h === "shows") {
    if (!trip) openTrip((trips.find((x) => x.id === stored("tm-trip")) || trips[0]).id, -1);
    if (!window.TM?.showsOpen?.()) window.TM?.openShows?.();
    return;
  }
  // #photos is the Photo manager on every trip, #photos/<trip id> on one.
  if (h === "photos" || h.startsWith("photos/")) {
    const one = trips.find((x) => x.id === h.slice(7));
    if (!trip) openTrip((one || trips.find((x) => x.id === stored("tm-trip")) || trips[0]).id, -1);
    if (!window.TM?.photosOpen?.()) window.TM?.openPhotos?.({ trips: one ? [one.id] : null, back: { from: one ? "map" : "globe", trip: (one || trip).id, idx: -1 } });
    return;
  }
  const t = trips.find((x) => h === x.id || h.startsWith(x.id + "-")) || trips.find((x) => x.id === stored("tm-trip")) || trips[0];
  const sid = h.startsWith(t.id + "-") ? h.slice(t.id.length + 1) : "";
  const i = t.stops.findIndex((s) => s.id === sid);
  if (t !== trip || i !== idx) openTrip(t.id, i);
}
addEventListener("hashchange", () => { homeBooted(); fromHash(); });

// ---------- Search (⌘K) ----------
const index = trips.flatMap((t) => [
  ...t.stops.map((s, i) => ({ t, i, title: s.name, sub: `${tripName(t)} · stop ${i + 1}` })),
  ...t.stops.flatMap((s, i) => sectionsOf(t).flatMap((sec) => { const v = sectionText(s, sec); return sec.kind === "prose" ? v.split(/\n\s*\n/).filter((x) => x.trim()) : v; }).map(item).map((x) => ({ t, i, at: x.at, title: x.text, sub: `${tripName(t)} · ${s.name}` }))),
]);
let hits = [], sel = 0;
function openSearch() { $("search").hidden = false; $("search-input").value = ""; renderHits(); $("search-input").focus(); }
function closeSearch() { $("search").hidden = true; }
// Actions sit above the places and stories. Login codes only for the admin; Sign out only when signed in.
let me = null;
const actions = () => [
  { action: "trips", title: "Your trips", sub: `Switch trip · T` },
  { action: "globe", title: "All trips on a globe", sub: "And the countries you've been to · G" },
  { action: "home", title: "Home country", sub: "Where you lived each year, for the rough CO2 of countries ticked by hand · K on the globe" },
  { action: "new", title: "New trip", sub: "Make a trip from your photos · N" },
  { action: "shows", title: "Saved", sub: "Slideshows, and links to ones Claude made · W" },
  ...(trip ? [{ action: "walk", title: "Run a walkthrough", sub: `${tripName(trip)} on the map, with music · R` }] : []),
  ...(trip?.access === "edit" ? [{ action: "edit", title: "Edit this trip", sub: tripName(trip) }] : []),
  ...(trip?.manage ? [{ action: "people", title: "People", sub: `Who can see and edit ${tripName(trip)}` }] : []),
  ...(me?.admin ? [{ action: "admin", title: "Login codes", sub: "Give people access, or take it away" }] : []),
  ...(me?.admin ? [{ action: "newcode", title: "Add a user", sub: "Their email and role, and a first login code" }] : []),
  // Your account (deleting it lives there, in its danger zone); the admin code has no account of its own.
  ...(me && me.id !== "admin" ? [{ action: "account", title: "My profile", sub: "Your name, password, and deleting your account" }] : []),
  ...(me ? [{ action: "logout", title: "Sign out", sub: me.name || "" }] : []),
];
// ---------- My profile (the globe's top right) ----------
// Your initial opens a short menu of up to three groups: My profile, Access and people (the trips you choose people for), and Admin (login codes, made and
// handed out there, sign-ins and trips). Each opens a pop-up with the details. Then Sign out. The owner's admin code
// and shared codes have no profile of their own.
const ME_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>';
const CHEVRON = '<svg class="tm-me-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
const meOwn = () => me && me.id !== "admin" && !me.shared;
const meManaged = () => trips.filter((t) => t.manage);
function meGroups() {
  const n = meManaged().length;
  return [
    meOwn() && { id: "profile", title: "My profile", sub: "Your name, password and account" },
    n && { id: "access", title: "Access and people", sub: `Who can see your ${n === 1 ? "trip" : `${n} trips`}` },
    me.admin && { id: "admin", title: "Admin", sub: "Login codes, sign-ins and all trips" },
  ].filter(Boolean);
}
function renderMe() {
  $("me-box").hidden = !me;
  if (!me) return;
  $("me-initial").innerHTML = meOwn() && me.name ? esc([...me.name.trim()][0].toUpperCase()) : ME_ICON;
  const who = me.id === "admin" ? "The owner's admin code" : me.shared ? "A shared code" : me.email || "";
  const groups = meGroups();
  $("me-menu").innerHTML = [
    `<div class="tm-me-who"><b>${esc(me.id === "admin" ? "Admin" : me.name || "You")}</b>${who ? `<small>${esc(who)}</small>` : ""}</div><hr>`,
    groups.map((g) => `<button role="menuitem" data-me-pop="${g.id}"><span>${esc(g.title)}<small>${esc(g.sub)}</small></span>${CHEVRON}</button>`).join(""),
    `${groups.length ? "<hr>" : ""}<button role="menuitem" data-me="logout"><span>Sign out</span></button>`,
  ].join("");
}
// Each group's pop-up. Its links (Login codes, My profile, a trip's People) open inside the same pop-up, with Back.
function mePop(id, push = true) {
  const row = (href, title, sub) => `<li><a class="ui-row" href="${esc(href)}"><span class="ui-row-main"><span class="ui-row-title">${esc(title)}</span>${sub ? `<span class="ui-row-meta">${esc(sub)}</span>` : ""}</span>${CHEVRON}</a></li>`;
  const group = (rows) => `<ul class="ui-group">${rows.join("")}</ul>`;
  const note = (t) => `<p class="ui-footnote ui-secondary tm-me-note">${esc(t)}</p>`;
  // Connect to your harness: just the details an AI assistant (Claude, ChatGPT or any MCP client)
  // needs. It signs in itself (OAuth); shared codes can't connect, so they never see this.
  const harness = () => `<h3 class="ui-section-label tm-me-label">Connect to your harness</h3><ul class="ui-group"><li class="ui-row tm-me-mcp"><span class="ui-row-main"><span class="ui-row-meta">MCP server</span><code class="ui-row-title">${esc(location.origin)}/mcp</code></span><button type="button" class="ui-button ui-button--text" data-me-copy="${esc(location.origin)}/mcp">Copy</button></li></ul>`
    + note(me.id === "admin" ? "Sign in with the admin code when it asks." : "Sign in with your email and password when it asks. It sees the trips you own or may edit.");
  const pops = {
    profile: () => ["My profile", `<p class="tm-me-note"><b>${esc(me.name || "")}</b>${me.email ? `<br><span class="ui-secondary">${esc(me.email)}</span>` : ""}</p>`
      + group([row("/account", "Name and password", "Change what people see you as, or your password"), row("/account#danger", "Delete my account", "Your trips are passed on or deleted")])
      + note("Your email is set by an admin.") + harness()],
    access: () => ["Access and people", group(meManaged().map((t) => row(`/trip/${encodeURIComponent(t.id)}/people`, tripName(t), "People, and their login codes")))
      + note("Add people by email, choose Viewer, Collaborator or Trip admin, and hand out their login codes.")],
    admin: () => ["Admin", (meOwn() ? "" : harness()) + group([row("/admin", "Login codes", "Everyone with access, and turning codes off"), row("/admin/new", "Add a user", "Their email and role, and a first login code to hand them"), row("/admin/sign-ins", "Sign-ins", "How many, from where"), row("/admin/trips", "All trips", "Trips on the site, and any open for support")])],
  };
  const [title, body] = pops[id]();
  if (push) meStack = [`pop:${id}`];
  popOpen(title, body);
}
// ---------- Managing in the pop-up ----
// Login codes (/admin...), My profile (/account) and a trip's People (/trip/<id>/people) are answered by the gate
// (worker/gate/), as before, but asked for with X-Hw-Part: 1 they come back as just their contents, shown here. Their
// links and forms stay in the pop-up; Back steps through what you opened. Opened as a page, the Worker sends them
// here (#manage=<path>).
const MANAGED = /^\/(admin(\/.*)?|account(\/(delete|password))?|trip\/[a-z0-9-]{1,64}\/(people(\/add)?|support))$/;
const managedPath = (href) => {
  try { const u = new URL(href, location.href); return u.origin === location.origin && MANAGED.test(u.pathname) ? u.pathname + u.search + u.hash : null; } catch { return null; }
};
let meStack = [];
function popOpen(title, html) {
  $("me-pop").classList.toggle("on-globe", !$("globe").hidden);
  $("me-pop-title").textContent = title;
  $("me-pop-body").innerHTML = html;
  // Back is always there: through what you opened, then to the group, then to the profile menu.
  $("me-pop-back").hidden = meStack.length < 2 && !menuThere();
  meMenu(false);
  $("me-pop").hidden = false;
  $("me-pop-body").scrollTop = 0;
}
async function manage(path, init = {}) {
  const [where, anchor] = path.split("#");
  const body = $("me-pop-body");
  body.setAttribute("aria-busy", "true");
  let r;
  try { r = await fetch(where, { ...init, headers: { "X-Hw-Part": "1" }, credentials: "same-origin" }); }
  catch { body.removeAttribute("aria-busy"); return; }
  const at = r.headers.get("X-Hw-Path");
  // It left the managed pages (signed out, an account deleted, or sent back home): go there for real.
  if (!at) return void location.assign(r.url || "/");
  const html = await r.text();
  body.removeAttribute("aria-busy");
  // A form sent replaces its own step, so Back after making a code goes to where you were before the form.
  if (meStack[meStack.length - 1] === at || init.method === "POST") meStack[Math.max(0, meStack.length - 1)] = at; else meStack.push(at);
  const box = document.createElement("div");
  box.innerHTML = html;
  const head = box.querySelector(".ui-large-title, .ui-title");
  const title = head?.textContent.trim() || "";
  head?.remove();
  popOpen(title, box.innerHTML);
  if (anchor) body.querySelector(`#${CSS.escape(anchor)}`)?.scrollIntoView({ block: "start" });
  body.focus({ preventScroll: true });
  // A name changed in My profile shows in the menu straight away.
  if (at.startsWith("/account") && init.method === "POST") fetch("api/me").then((x) => x.json()).then((j) => { if (j.user && me) { me.name = j.name; renderMe(); } }).catch(() => {});
}
// Opened straight from somewhere else (a trip's People button, search, an old link), Back still leads to its group.
function groupOf(path) {
  if (!me) return null;
  const ids = meGroups().map((g) => g.id);
  const id = path.startsWith("/admin") ? "admin" : path.startsWith("/account") ? "profile" : path.startsWith("/trip/") ? "access" : null;
  return ids.includes(id) ? `pop:${id}` : null;
}
function openManage(path) { const g = groupOf(path); meStack = g ? [g] : []; manage(path); }
// The profile menu is there to go back to when its button is on screen (on the globe).
const menuThere = () => !!me && !$("me-box").hidden && !!$("me-open").offsetParent;
function meBack() {
  meStack.pop();
  const last = meStack[meStack.length - 1];
  if (!last) { const back = menuThere(); mePopClose(); if (back) meMenu(true); return; }
  if (last.startsWith("pop:")) return mePop(last.slice(4), false);
  meStack.pop();
  manage(last);
}
$("me-pop-back").addEventListener("click", meBack);
$("me-pop-body").addEventListener("click", (e) => {
  const b = e.target.closest("[data-me-copy]");
  if (!b) return;
  navigator.clipboard?.writeText(b.dataset.meCopy).then(() => { b.textContent = "Copied"; setTimeout(() => { b.textContent = "Copy"; }, 1500); }).catch(() => {});
});
$("me-pop-body").addEventListener("click", (e) => {
  const a = e.target.closest("a[href]");
  if (!a || a.target === "_blank") return;
  const path = managedPath(a.getAttribute("href"));
  e.preventDefault();
  if (path) return manage(path);
  location.assign(a.href); // home, or a trip
});
// A choice in a filter (All / Open for support, the sort) applies straight away, without pressing Show.
$("me-pop-body").addEventListener("change", (e) => {
  const f = e.target.form;
  if (e.target.type === "radio" && f && (f.method || "get").toLowerCase() === "get") f.requestSubmit();
});
$("me-pop-body").addEventListener("submit", (e) => {
  const form = e.target, action = new URL(form.getAttribute("action") || location.pathname, location.href);
  if (!managedPath(action.href)) return; // Sign out and anything else go as normal
  e.preventDefault();
  const data = new FormData(form, e.submitter);
  if ((form.method || "get").toLowerCase() === "get") { action.search = new URLSearchParams(data).toString(); return manage(action.pathname + action.search); }
  manage(action.pathname + action.search, { method: "POST", body: new URLSearchParams(data) });
});
// Links to them anywhere in the app (a trip's People button, Edit trip's People row) open the pop-up too.
document.addEventListener("click", (e) => {
  const a = e.target.closest("a[href]");
  if (!a || a.target === "_blank" || e.metaKey || e.ctrlKey || a.closest("#me-pop")) return;
  const path = managedPath(a.getAttribute("href"));
  if (path) { e.preventDefault(); openManage(path); }
});
function mePopClose() { $("me-pop").hidden = true; meStack = []; (!$("globe").hidden ? $("me-open") : document.body).focus?.({ preventScroll: true }); }
$("me-pop-done").addEventListener("click", mePopClose);
$("me-pop").addEventListener("click", (e) => { if (e.target === $("me-pop")) mePopClose(); });
$("me-pop").addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); mePopClose(); } });
function meMenu(open) {
  $("me-menu").hidden = !open;
  $("me-open").setAttribute("aria-expanded", open);
  if (open) $("me-menu").querySelector("a, button")?.focus({ preventScroll: true });
}
function signOut() {
  const f = Object.assign(document.createElement("form"), { method: "POST", action: "logout" });
  document.body.append(f);
  f.submit();
}
$("me-open").addEventListener("click", () => meMenu($("me-menu").hidden));
$("me-menu").addEventListener("click", (e) => {
  const pop = e.target.closest("[data-me-pop]");
  if (pop) return mePop(pop.dataset.mePop);
  if (e.target.closest('[data-me="logout"]')) signOut();
});
$("me-menu").addEventListener("keydown", (e) => {
  const items = [...$("me-menu").querySelectorAll("a, button")], n = items.indexOf(document.activeElement);
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); items[(n + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length].focus(); }
  if (e.key === "Escape" || e.key === "Tab") { e.stopPropagation(); meMenu(false); if (e.key === "Escape") $("me-open").focus(); }
});
document.addEventListener("pointerdown", (e) => { if (!$("me-menu").hidden && !e.target.closest("#me-menu, #me-open")) meMenu(false); });
function renderHits() {
  const q = $("search-input").value.toLowerCase().split(/\s+/).filter(Boolean);
  const match = (h) => q.every((w) => (h.title + " " + h.sub).toLowerCase().includes(w));
  hits = (q.length ? [...actions().filter(match), ...index.filter(match)] : [...actions(), ...index.filter((h) => !h.at && h.t === trip && h.title === h.t.stops[h.i].name)]).slice(0, 40);
  sel = 0;
  $("search-results").innerHTML = hits.length ? hits.map((h, n) => `<button role="option" data-n="${n}" aria-selected="${n === sel}"><span>${esc(h.title)}<small>${esc(h.sub)}</small></span></button>`).join("") : '<p class="empty">Nothing matches that.</p>';
}
function pick(n) {
  const h = hits[n];
  if (!h) return;
  closeSearch();
  if (h.action === "trips") return openPicker();
  if (h.action === "shows") return window.TM?.openShows?.();
  if (h.action === "walk") return window.TM?.openWalk?.();
  if (h.action === "globe") return openGlobe();
  if (h.action === "home") return window.TM?.openHome?.();
  if (h.action === "new") return window.TM?.openGuide?.();
  if (h.action === "edit") return window.TM?.openEditor?.();
  if (h.action === "admin") return openManage("/admin");
  if (h.action === "newcode") return openManage("/admin/new");
  if (h.action === "account") return openManage("/account");
  if (h.action === "people") return openManage("/" + peopleUrl());
  if (h.action === "logout") return signOut();
  if (h.t !== trip) openTrip(h.t.id, h.i); else go(h.i);
  if (h.at) setTimeout(() => showPlace(h.at), 1200);
}
$("search-input").addEventListener("input", renderHits);
$("search-results").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) pick(+b.dataset.n); });
$("search").addEventListener("click", (e) => { if (e.target === $("search")) closeSearch(); });
$("search-open").addEventListener("click", openSearch);
$("globe-open").addEventListener("click", () => openGlobe());
$("search-input").addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % Math.max(hits.length, 1);
    $("search-results").querySelectorAll("button").forEach((b, n) => b.setAttribute("aria-selected", n === sel));
    $("search-results").querySelectorAll("button")[sel]?.scrollIntoView({ block: "nearest" });
  }
  if (e.key === "Enter") pick(sel);
});

addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); $("search").hidden ? openSearch() : closeSearch(); return; }
  if (e.key === "Escape") { closeSearch(); return; }
  if (!$("search").hidden || !$("guide").hidden || !$("picker").hidden || !$("globe").hidden || !$("pm").hidden || !$("editor").hidden || window.TM?.showsOpen?.() || document.querySelector(".tm-show") || e.target.matches("input, textarea, select") || e.metaKey || e.ctrlKey || e.altKey) return;
  // The arrows step through the trip, and only that: without preventDefault Safari also scrolls whichever photo line
  // was last clicked, and that scroll then picks a photo of its own.
  if (e.key === "ArrowRight" || e.key === "j") { e.preventDefault(); step(1); }
  else if (e.key === "ArrowLeft" || e.key === "k") { e.preventDefault(); step(-1); }
  else if (e.key === "m") cycleNav();
  else if (e.key === "e" && trip?.access === "edit") window.TM?.openEditor?.();
  else if (e.key === "p") openPhotos();
  else if (e.key === "w") window.TM?.openShows?.();
  else if (e.key === "r" && trip) window.TM?.openWalk?.();
  else if (e.key === "Home" || e.key === "o") go(-1);
  else if (e.key === "/") { e.preventDefault(); openSearch(); }
  else if (e.key === "n") window.TM?.openGuide?.();
  else if (e.key === "]" && desktop()) layNow() ? stories(!storiesPinned, !storiesPinned) : panelOff(!document.documentElement.classList.contains("tm-panel-off"));
  else if (e.key === "s") cycleStyle();
  else if (e.key === "t" && trips.length) { e.preventDefault(); openPicker(); }
  else if (e.key === "g" && trips.length) openGlobe();
});

// ---------- Theme ----------
let dark = isDark();
function themeChanged() {
  if (isDark() === dark) return;
  dark = isDark();
  setMode(mode);
}
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", themeChanged);
new MutationObserver(themeChanged).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

// ---------- Start ----------
// Trips saved from the New trip guide come from the hosted site's API; built-in trips (trips/*.json) are always here.
async function start() {
  // On the home page, fetch the globe's code alongside the trips rather than after them.
  if (!location.hash.slice(1) && !window.TM?.openGlobe) loadGlobe().catch(() => { globeLoading = null; });
  try {
    // Both at once: the trips don't wait for the sign-in check to come back.
    const [m, r] = await Promise.all(["api/me", "api/trips"].map((u) => fetch(u, { signal: AbortSignal.timeout(4000) })));
    if (m.ok) { const j = await m.json(); me = j.user ? { id: j.user, name: j.name, email: j.email, admin: j.admin, shared: j.shared } : null; }
    if (r.ok) for (const t of await r.json()) if (!trips.some((x) => x.id === t.id)) trips.push(t);
  } catch {}
  renderMe();
  map.setView([0, 0], 2);
  map.attributionControl.addAttribution(CFG.offlineAttribution || "");
  // A login code page, a profile page or a trip's People opened as a page comes here, to open in the pop-up.
  const asked = decodeURIComponent(location.hash.slice(1)).match(/^manage=(.*)$/)?.[1];
  if (asked) history.replaceState(null, "", location.pathname + location.search);
  if (!trips.length) {
    $("panel-body").innerHTML = '<p class="tm-note">No trips yet. Press + to make one from your photos.</p>';
    // Signed in with no trips yet: the globe is still home, with your profile and a nudge to make your first trip.
    if (me) { openGlobe(); if (asked && managedPath(asked)) openManage(managedPath(asked)); }
    return homeBooted();
  }
  setMode(mode);
  // The globe is the home page: with no trip or stop in the address, it opens over the last trip.
  const home = !location.hash.slice(1);
  fromHash();
  if (home) openGlobe();
  if (asked && managedPath(asked)) openManage(managedPath(asked));
}
start();
addEventListener("resize", () => map.invalidateSize());
// iOS zooms the whole page on a pinch over the bars or photos, and it stays zoomed with the bars cut off. Only the
// map zooms (Leaflet reads the touches itself, so this does not stop it).
for (const ev of ["gesturestart", "gesturechange"]) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });

// For the new trip guide (guide.js).
window.TM = { ...window.TM,
  map,
  guideLayer: L.layerGroup().addTo(map),
  world: () => geoCache.world,
  fit: (pts) => fit(pts, 9),
  dimTrip(on) { for (const l of [routeLayer, markLayer, detailLayer]) on ? map.removeLayer(l) : map.addLayer(l); },
  openTrip: (id, i) => openTrip(id, i),
  reload: async (id, at = -1) => {
    const r = await fetch("api/trips");
    if (r.ok) for (const t of await r.json()) window.TM.addTrip(t);
    openTrip(id, at);
  },
  current: () => ({ trip, idx }),
  globe: () => openGlobe(),
  trips: () => trips,
  me: () => me,
  go: (i, force) => go(i, force),
  holdJourney: (v) => { travelHold = !!v; },
  markPhotos: (srcs, o) => markPhotos(srcs, o),
  preloadViews: (views, onStep, limit) => preloadViews(views, onStep, limit),
  spotOf: (p) => (trip ? spot(p) : null),
  // Each photo of this trip taken on the way to a stop: src -> that stop's id (scripts/photo-filter.mjs waysOf).
  onTheWay: () => (trip && window.PhotoFilter?.waysOf ? window.PhotoFilter.waysOf(trip, stopPhotos) : new Map()),
  stopPhotos: (s) => stopPhotos(s),
  stepping: () => nav,
  lightbox: (list, n, tools) => lightbox(list, n, tools),
  lightboxMap: (x) => lightboxMap(x),
  removeTrip(id) {
    const n = trips.findIndex((x) => x.id === id);
    if (n >= 0) trips.splice(n, 1);
    trip = null;
    if (trips.length) openTrip(trips[0].id, -1);
    else { renderTrips(); $("panel-body").innerHTML = '<p class="tm-note">No trips yet. Press + to make one from your photos.</p>'; }
  },
  addTrip(t) {
    const old = trips.findIndex((x) => x.id === t.id);
    if (old >= 0) trips.splice(old, 1, t); else trips.push(t);
    trip = null;
  },
};
loadGeo("world");
}
