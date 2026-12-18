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
const MODES = { flight: "flew", campervan: "drove the campervan", car: "drove", road: "drove", ferry: "took the ferry", train: "took the train", bus: "took the bus", walk: "walked", boat: "took a boat" };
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
// "satellite" or "map"; remembered per browser.
let mode = (() => { try { return localStorage.getItem("tm-mode") || CFG.defaultMode || "satellite"; } catch { return CFG.defaultMode || "satellite"; } })();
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
const sat = () => mode === "satellite";

// Live tiles where they can load. Where they can't (offline, or a locked-down preview), the built-in map and any
// baked imagery (npm run imagery) stand in, so the page never shows blank tiles.
function setTiles() {
  for (const l of [live.base, live.labels]) if (l) map.removeLayer(l);
  live = { base: null, labels: null, ok: false, errors: 0 };
  const src = CFG.layers?.[mode];
  if (!src) return drawFallback();
  const url = typeof src.url === "string" ? src.url : src.url[isDark() ? "dark" : "light"];
  live.base = L.tileLayer(url, { attribution: src.attribution, subdomains: src.subdomains || "abc", maxZoom: 19, maxNativeZoom: src.maxNativeZoom || 19, detectRetina: !sat(), keepBuffer: 4 });
  live.base.on("tileload", () => { if (!live.ok) { live.ok = true; drawFallback(); } });
  live.base.on("tileerror", () => {
    if (!live.ok && ++live.errors > 4) {
      for (const l of [live.base, live.labels]) if (l) map.removeLayer(l);
      live.base = live.labels = null;
      live.failed = true;
      drawFallback();
    }
  });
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
  $("mode").hidden = !!live.failed && !baked().length && !CFG.layers?.map;
  map.getPane("vector").style.display = offline ? "" : "none";
  map.getPane("overlay").style.display = offline ? "" : "none";
  imageryLayer.clearLayers();
  if (offline && sat()) {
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

function setMode(m) {
  mode = m;
  try { localStorage.setItem("tm-mode", m); } catch {}
  document.documentElement.dataset.mapMode = m;
  const b = $("mode"), on = m === "satellite";
  b.setAttribute("aria-pressed", on);
  b.setAttribute("aria-label", on ? "Satellite view, on. Switch to the map (S)" : "Map view, on. Switch to satellite (S)");
  b.title = on ? "Switch to the map  S" : "Switch to satellite  S";
  setTiles();
  if (trip) { drawBase(); drawRoute(); }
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
  const accent = css("--ui-accent"), faint = css("--ui-ink-3");
  if (trip.start) {
    L.marker([trip.start.lat, trip.start.lng], { title: trip.start.name, icon: L.divIcon({ className: "", html: '<div class="tm-start-mark"></div>', iconSize: [14, 14], iconAnchor: [7, 7] }) })
      .bindTooltip(esc(trip.start.name), { className: "tm-tip", direction: "top", offset: [0, -8] })
      .addTo(markLayer);
  }
  // The way home (trip.end), drawn once the last stop is reached.
  if (trip.end) {
    const home = trip.stops.length, done = idx === home - 1;
    for (const l of legsTo(home)) L.polyline(l.path, { ...lineOf(l, done), weight: done ? 4 : 2.5, opacity: done ? 0.95 : 0.55, lineCap: "round", interactive: false }).addTo(routeLayer);
    L.marker([trip.end.lat, trip.end.lng], { title: trip.end.name, icon: L.divIcon({ className: "", html: '<div class="tm-start-mark"></div>', iconSize: [14, 14], iconAnchor: [7, 7] }) })
      .bindTooltip(esc(trip.end.name), { className: "tm-tip", direction: "top", offset: [0, -8] })
      .addTo(markLayer);
  }
  trip.stops.forEach((s, i) => {
    const done = idx >= i && i !== animating;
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
    const cls = i === idx ? "current" : i < idx ? "past" : "";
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
// Where the photos on screen in a walkthrough were taken (Jack, 18 Dec): a ring on the map at each, cleared with the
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
  // Close in on where they were taken (Jack, 18 Dec: zoomed too far out), keeping clear of the photos on screen.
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
    `<button class="tm-ph" data-pick="${k}" aria-label="Show photo ${k + 1}"${k ? "" : ' aria-current="true"'}${ph(p, true)}><img src="${esc(p.thumb || p.src)}" alt="" loading="lazy"></button>`).join("")}</div>` : "";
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
function placeOf(p, s) {
  if (p.at) return p.at;
  if (p.lat == null || !placesOf(s).length) return null;
  let bestId = null, d = PLACE_KM;
  for (const q of placesOf(s)) { const k = km([p.lat, p.lng], [q.lat, q.lng]); if (k <= d) { d = k; bestId = q.id; } }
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
const best = (list) => list.reduce((a, p) => (rankOf(p) > rankOf(a) ? p : a), null);
// The trip's hero: chosen, or the best-scoring photo of the whole trip.
function heroOf(t) {
  const list = allPhotos(t);
  if (t.hero && list.some((p) => p.src === t.hero)) return t.hero;
  const p = best(list);
  return rankOf(p) >= 0 ? p.src : null;
}
function allPhotos(t) { return [...t.stops.flatMap((s) => s.photos || []), ...(t.photos || [])].filter(shown); }
// Before a photo arrives, its frame already has the photo's shape (w and h from npm run score) and shows a soft,
// blurred copy of its thumbnail with a slow sheen; the photo fades in over it. No black boxes.
function ph(p, fixed) {
  if (!p) return "";
  const turned = p.rotate === 90 || p.rotate === 270;
  const shape = !fixed && p.w && p.h ? `aspect-ratio:${turned ? `${p.h}/${p.w}` : `${p.w}/${p.h}`};` : "";
  const thumb = p.thumb && p.thumb !== p.src ? `--ph:url('${esc(p.thumb)}');` : "";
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
    L.circleMarker([ph.lat, ph.lng], { pane: "markerPane", radius: on ? 5 : 4, weight: 1.5, color: "#fff", opacity: on ? 0.9 : 0.35, fillColor: css("--ui-accent"), fillOpacity: on ? 0.55 : 0.18, className: "tm-photo-dot" })
      .bindTooltip(`<img src="${esc(ph.thumb || ph.src)}" alt="">`, { className: "tm-dot-tip", direction: "top", offset: [0, -6] })
      .on("click", () => { if (!on) setFocus(null); const list = shownPhotos(); lightbox(list, Math.max(0, list.indexOf(ph))); })
      .addTo(detailLayer);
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
function prefetch(b, maxZoom) {
  if (!live.base) return;
  const o = live.base.options, pad = padding();
  const z = Math.min(maxZoom, map.getBoundsZoom(b, false, L.point(pad.paddingTopLeft).add(pad.paddingBottomRight)));
  const tz = Math.min(Math.round(z) + (o.zoomOffset || 0), o.maxNativeZoom ?? 19);
  const size = map.getSize(), c = map.project(b.getCenter(), tz), t = 256;
  const min = c.subtract(size.divideBy(2)).divideBy(t).floor().subtract([1, 1]);
  const max = c.add(size.divideBy(2)).divideBy(t).floor().add([1, 1]);
  const subs = typeof o.subdomains === "string" ? o.subdomains.split("") : o.subdomains;
  const r = o.detectRetina && L.Browser.retina ? "@2x" : "";
  for (let x = min.x; x <= max.x; x++) for (let y = Math.max(0, min.y); y <= max.y; y++) {
    const url = L.Util.template(live.base._url, { ...o, s: subs[Math.abs(x + y) % subs.length], x, y, z: tz, r });
    if (warmed.has(url) || warmed.size > 4000) continue;
    warmed.add(url);
    const img = new Image();
    img.decoding = "async";
    img.src = url;
  }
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
  // Every stop opens at the same height, about 30 km across, so moving between towns feels the same each time.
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
  fit([[p.lat, p.lng]], Math.max(Math.round(map.getZoom()), 13)); // clear of the photo strip and the panel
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
  if (nav !== "stops" && pi >= 0) return navList()[pi] || stripList[0];
  return stripList.find((p) => p.src === bigSrc) || stripList[0];
}
const photoWhen = (p) => p.taken ? (() => { const [y, m, d] = p.taken.slice(0, 10).split("-").map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; })() : "";
// One line of photos, in order: down the right (A) or across the top (B). The chosen photo is the big one, at the
// start of the line, and the line scrolls: whichever photo you scroll to the start grows into the big one, and
// clicking any photo brings it to the start. The line is built once per stop and mode; choosing a
// photo only moves the "on" mark and swaps in the full-size file, so nothing reloads.
const reelOrder = () => (nav === "stops" ? stripList : navList());
let reelAuto = 0, reelTimer = 0;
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
      const st = ph(p, true).replace(' style="', ` style="${ar ? `--ar:${ar};` : ""}`) || (ar ? ` style="--ar:${ar}"` : "");
      return `<button class="tm-ph tm-ri" data-n="${n(p)}" data-k="${k}" aria-label="Show this photo"${st}><img src="${esc(p.thumb || p.src)}" alt="${esc(p.alt || p.caption || "")}" loading="${k < 8 ? "eager" : "lazy"}" decoding="async" draggable="false"><span class="tm-cap"></span><span class="tm-grip" aria-hidden="true"></span></button>`;
    }).join("")}</div>`;
  }
  stepDir = 0;
  reelSelect(host, order.indexOf(cur), true);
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
    full.src = p.src;
    (full.decode ? full.decode() : Promise.resolve()).then(() => { img.src = p.src; }, () => { img.src = p.src; });
  }
  warmPhotos(order, k);
  if (bring) {
    const start = y ? b.offsetTop - box.offsetTop : b.offsetLeft - box.offsetLeft;
    reelAuto = Date.now();
    box.scrollTo({ [y ? "top" : "left"]: Math.max(0, start), behavior: reduced() || box.dataset.ready !== "1" ? "auto" : "smooth" });
    box.dataset.ready = "1";
  }
}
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
      // The first photo whose middle is past the start of the line; it settles at the start, big.
      const b = [...box.children].find((x) => { const q = x.getBoundingClientRect(); return (y ? q.top + q.height / 2 : q.left + q.width / 2) > at; });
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
$("card").addEventListener("click", (e) => { if (!desktop() && !e.target.closest("button")) openStories(); });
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
  const at = p.lat != null ? [p.lat, p.lng] : place && [place.lat, place.lng];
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
  $("lb-img").parentElement.style.setProperty("--ph", p.thumb ? `url('${p.thumb}')` : "none");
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
  $("lb-tools").hidden = !tools;
  $("lb-tools").innerHTML = tools ? tools(p, lb.n) : "";
  if ($("lb-img").complete && $("lb-img").naturalWidth) $("lb-img").classList.add("ld");
  warmPhotos(list, lb.n);
  $("lightbox").hidden = false;
}
const closeLightbox = () => { $("lightbox").hidden = true; $("lb-img").removeAttribute("src"); };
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
$("lightbox").addEventListener("touchstart", (e) => { touchX = e.touches[0].clientX; }, { passive: true });
$("lightbox").addEventListener("touchend", (e) => {
  if (touchX == null) return;
  const dx = e.changedTouches[0].clientX - touchX; touchX = null;
  if (Math.abs(dx) > 40) lightbox(lb.list, lb.n + (dx < 0 ? 1 : -1));
});

// ---------- Dates ----------
// A stop can carry "date" ("2014-07-03" or "2014-07-03/2014-07-05"); otherwise dates come from its photos and run on
// to the day of the next stop, so a travel day counts for both (scripts/filing.mjs).
let daysNow = null; // worked out once per render, as trips change while editing
function dates(s) {
  if (daysNow?.trip !== trip) {
    const own = (x) => [...(x.photos || []), ...(trip.photos || []).filter((p) => p.stop === x.id)].filter(shown);
    daysNow = { trip, days: stopDays(trip.stops, own) };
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
      <div class="tm-title-row"><h2 class="ui-title">${esc(trip.title)}</h2><span class="tm-title-actions">${peopleBtn()}${editBtn()}</span></div>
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
    if (p.thumb) hero.style.setProperty("--ph", `url('${p.thumb}')`);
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
$("steps-menu").innerHTML = NAV.map(([k, label, tip, icon]) => `<button role="menuitemradio" data-nav="${k}">${navIcon(icon)}<span><b>${label}</b><small>${esc(tip)}</small></span></button>`).join("");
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
$("steps-menu").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { setNav(b.dataset.nav); navMenu(false); $("steps-pick").focus({ preventScroll: true }); } });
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
  $("next").disabled = nav === "stops" ? last : last && pi >= list.length - 1 && !travelling();
  $("next").classList.toggle("tm-skip", nav === "journey" && travelling());
  $("next").setAttribute("aria-label", nav === "journey" && travelling() ? "Skip the journey" : nav === "stops" ? "Next stop (→)" : "Next photo (→)");
  $("prev").setAttribute("aria-label", nav === "stops" ? "Previous stop (←)" : "Previous photo (←)");
  $("ck-prev").disabled = $("prev").disabled;
  $("ck-next").disabled = $("next").disabled;
  $("ck-next").querySelector("span").textContent = nav === "journey" && travelling() ? "Skip" : "Next";
  $("ck-prev").setAttribute("aria-label", $("prev").getAttribute("aria-label"));
  $("ck-next").setAttribute("aria-label", $("next").getAttribute("aria-label"));
  $("ck-label").textContent = idx < 0 ? "Overview" : nav !== "stops" && pi >= 0 ? `Photo ${pi + 1} of ${list.length}` : `Stop ${idx + 1} of ${trip.stops.length}`;
}
const cycleNav = () => setNav(NAV[(NAV.findIndex(([k]) => k === nav) + 1) % NAV.length][0]);

function step(dir) {
  if (!trip) return;
  stepDir = dir;
  if (nav === "stops") return go(idx + dir);
  // Travelling between stops: next skips to the stop; anything else waits for the journey.
  if (travelling()) { if (dir > 0 && nav === "journey") { stopJourney(); go(idx, true); pi = -1; navButtons(); } return; }
  const now = performance.now();
  // Photos go as fast as you click; stops still get a moment for the map.
  if (nav !== "photos" && now - lastStep < (reduced() ? 150 : 650)) return;
  lastStep = now;
  const list = navList();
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
  if (dir > 0) {
    if (idx >= 0 && pi < list.length - 1) { pi++; return showNav(); }
    if (idx < trip.stops.length - 1) { go(idx + 1); pi = -1; navButtons(); setTimeout(navButtons, 400); }
  } else {
    if (pi >= 0) { pi--; return pi < 0 ? (renderPanel(), renderStrip(), frame()) : showNav(); }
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
  const s = trip.stops[idx], at = p.lat != null ? [p.lat, p.lng] : (() => { const q = placesOf(s).find((x) => x.id === placeOf(p, s)); return q && [q.lat, q.lng]; })();
  // The map follows each photo quickly; clicking fast just pans.
  if (at) fit([at], Math.max(Math.round(map.getZoom()), 13), 0.45); else frame();
}
const warmed2 = new Set();
function warmPhotos(list, n) {
  for (const k of [n + 1, n + 2, n + 3, n - 1]) {
    const q = list[k];
    if (!q?.src || warmed2.has(q.src)) continue;
    warmed2.add(q.src);
    const img = new Image();
    img.decoding = "async";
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
  $("trip-title").textContent = trip.title;
  $("trip-sub").textContent = trip.subtitle || "";
  document.title = `${trip.title} · ${CFG.title || "Travel memories"}`;
  // Edit sits in the top bar too, so it's there with the panel hidden.
  $("edit-open").hidden = trip.access !== "edit";
  $("photos-open").hidden = false;
  $("walk-open").hidden = false;
}
$("mode").addEventListener("click", () => setMode(sat() ? "map" : "satellite"));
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
      <span class="tm-trip-main"><span class="tm-trip-title">${esc(t.title)}</span><span class="tm-trip-meta">${esc(meta)}</span></span></button>`;
  }).join("");
  const globe = !q.length && trips.length > 1 ? `<button class="tm-trip-row tm-trip-new" data-pick-globe><span class="tm-trip-thumb"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3Z"/></svg></span><span class="tm-trip-main"><span class="tm-trip-title">All trips on a globe</span><span class="tm-trip-meta">And the countries you've been to · G</span></span></button>` : "";
  const add = me ? `<button class="tm-trip-row tm-trip-new" data-pick-new><span class="tm-trip-thumb"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg></span><span class="tm-trip-main"><span class="tm-trip-title">New trip</span><span class="tm-trip-meta">Make one from your photos · N</span></span></button>` : "";
  // Saved (Jack, 18 Dec): slideshows and links to ones Claude made span trips, so they live here and on the globe,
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
  if (window.TM?.openGlobe) return window.TM.openGlobe();
  globeLoading ||= new Promise((ok, fail) => document.head.append(Object.assign(document.createElement("script"), { src: "assets/globe.js", onload: ok, onerror: fail })));
  globeLoading.then(() => window.TM.openGlobe()).catch(() => { globeLoading = null; });
}
document.addEventListener("pointerdown", (e) => { if (!$("picker").hidden && !e.target.closest("#picker, #trip-pick")) closePicker(); });

async function openTrip(id, i) {
  const t = trips.find((x) => x.id === id) || trips[0];
  const changed = t !== trip;
  trip = t;
  store("tm-trip", t.id);
  if (changed) { renderTrips(); drawBase(); }
  go(i, true);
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
addEventListener("hashchange", fromHash);

// ---------- Search (⌘K) ----------
const index = trips.flatMap((t) => [
  ...t.stops.map((s, i) => ({ t, i, title: s.name, sub: `${t.title} · stop ${i + 1}` })),
  ...t.stops.flatMap((s, i) => sectionsOf(t).flatMap((sec) => { const v = sectionText(s, sec); return sec.kind === "prose" ? v.split(/\n\s*\n/).filter((x) => x.trim()) : v; }).map(item).map((x) => ({ t, i, at: x.at, title: x.text, sub: `${t.title} · ${s.name}` }))),
]);
let hits = [], sel = 0;
function openSearch() { $("search").hidden = false; $("search-input").value = ""; renderHits(); $("search-input").focus(); }
function closeSearch() { $("search").hidden = true; }
// Actions sit above the places and stories. Login codes only for the admin; Sign out only when signed in.
let me = null;
const actions = () => [
  { action: "trips", title: "Your trips", sub: `Switch trip · T` },
  { action: "globe", title: "All trips on a globe", sub: "And the countries you've been to · G" },
  { action: "new", title: "New trip", sub: "Make a trip from your photos · N" },
  { action: "shows", title: "Saved", sub: "Slideshows, and links to ones Claude made · W" },
  ...(trip ? [{ action: "walk", title: "Run a walkthrough", sub: `${trip.title} on the map, with music · R` }] : []),
  ...(trip?.access === "edit" ? [{ action: "edit", title: "Edit this trip", sub: trip.title }] : []),
  ...(trip?.manage ? [{ action: "people", title: "People", sub: `Who can see and edit ${trip.title}` }] : []),
  ...(me?.admin ? [{ action: "admin", title: "Login codes", sub: "Give people access, or take it away" }] : []),
  // Your account (deleting it lives there, in its danger zone); the admin code has no account of its own.
  ...(me && me.id !== "admin" ? [{ action: "account", title: "Account", sub: "Your name, and deleting your account" }] : []),
  ...(me ? [{ action: "logout", title: "Sign out", sub: me.name || "" }] : []),
];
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
  if (h.action === "new") return window.TM?.openGuide?.();
  if (h.action === "edit") return window.TM?.openEditor?.();
  if (h.action === "admin") return void (location.href = "admin");
  if (h.action === "account") return void (location.href = "account");
  if (h.action === "people") return void (location.href = peopleUrl());
  if (h.action === "logout") {
    const f = Object.assign(document.createElement("form"), { method: "POST", action: "logout" });
    document.body.append(f);
    return f.submit();
  }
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
  if (e.key === "ArrowRight" || e.key === "j") step(1);
  else if (e.key === "ArrowLeft" || e.key === "k") step(-1);
  else if (e.key === "m") cycleNav();
  else if (e.key === "e" && trip?.access === "edit") window.TM?.openEditor?.();
  else if (e.key === "p") openPhotos();
  else if (e.key === "w") window.TM?.openShows?.();
  else if (e.key === "r" && trip) window.TM?.openWalk?.();
  else if (e.key === "Home" || e.key === "o") go(-1);
  else if (e.key === "/") { e.preventDefault(); openSearch(); }
  else if (e.key === "n") window.TM?.openGuide?.();
  else if (e.key === "]" && desktop()) layNow() ? stories(!storiesPinned, !storiesPinned) : panelOff(!document.documentElement.classList.contains("tm-panel-off"));
  else if (e.key === "s") setMode(sat() ? "map" : "satellite");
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
  try {
    const m = await fetch("api/me", { signal: AbortSignal.timeout(4000) });
    if (m.ok) { const j = await m.json(); me = j.user ? { id: j.user, name: j.name, admin: j.admin, shared: j.shared } : null; }
    const r = await fetch("api/trips", { signal: AbortSignal.timeout(4000) });
    if (r.ok) for (const t of await r.json()) if (!trips.some((x) => x.id === t.id)) trips.push(t);
  } catch {}
  map.setView([0, 0], 2);
  map.attributionControl.addAttribution(CFG.offlineAttribution || "");
  if (!trips.length) {
    $("panel-body").innerHTML = '<p class="tm-note">No trips yet. Press + to make one from your photos.</p>';
    return;
  }
  setMode(mode);
  fromHash();
}
start();
addEventListener("resize", () => map.invalidateSize());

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
  // Each photo of this trip taken on the way to a stop: src -> that stop's id (scripts/photo-filter.mjs waysOf).
  onTheWay: () => (trip && window.PhotoFilter?.waysOf ? window.PhotoFilter.waysOf(trip, stopPhotos) : new Map()),
  stopPhotos: (s) => stopPhotos(s),
  stepping: () => nav,
  lightbox: (list, n, tools) => lightbox(list, n, tools),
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
