// All trips on a globe, and the countries you've
// been to, shaded on it when you want. Loaded only when first opened (assets/globe.js, with d3-geo). It reaches the
// app through window.TM.globeKit (trips, me, trip, openTrip, loadGeo, allPhotos, heroOf, esc, css, store, stored).
//
// Countries visited are worked out from where your own trips' photos and stops are (trips you're a Trip admin or
// Collaborator on), then you can add or take away countries by hand. Your changes are saved with your account
// (GET/PUT api/me/countries), or on this device when you're not signed in or use a shared code.
//
// Each country keeps every year you went, not just the first: the
// years your trips were there, plus any you type, less any you take off. Saved as { add, remove, years, skip }, where
// years holds the years typed by hand and skip the trip years taken off (an older save's single year still reads).
(function () {
  const $ = (id) => document.getElementById(id);
  const d3 = window.d3;
  const K = window.TM.globeKit;
  const { trips, openTrip, loadGeo, allPhotos, heroOf, esc, css, store, stored } = K;
  const TAU = Math.PI * 2;
  let world = null, names = [], canvas, ctx, W = 0, H = 0, dpr = 1;
  let rot = [0, -20], scale = 1, spin = true, still = 0, raf = 0, lastT = 0, drag = null, hover = -1, shade = stored("tm-globe-shade") !== "off";
  let pins = [], auto = new Set(), autoYears = new Map(), saved = { add: [], remove: [], years: {}, skip: {}, home: {}, onTrips: [] }, editing = false;
  let fromList = false; // pointing at a trip in the list lights its pin without the tip, which would cover the list
  let tl = null; // the tour, while it's on: { year, from, to, scenes, i, playing, next, ... }
  // Where the globe is easing to: its zoom (null once you zoom it yourself) and how far it moves aside for a photo (0 to 1).
  let zoomTo = 1, shift = 0, shiftTo = 0;
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  // A trip's middle, for its pin: the middle of its stops, by the median so a long flight out doesn't drag it.
  const middle = (t) => {
    const s = t.stops.filter((x) => Number.isFinite(x.lat) && Number.isFinite(x.lng));
    if (!s.length) return null;
    const med = (a) => { const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; };
    return [med(s.map((x) => x.lng)), med(s.map((x) => x.lat))];
  };
  const mine = (t) => t.manage || t.access === "edit";
  // My trips and Shared with me: your globe is your own travels, so someone else's trip shared with
  // you stays off it unless you say you were on it ("I was on this trip", kept with your countries as onTrips; a
  // viewer can say so too). The switch over the trip list shows one globe or the other.
  const own = (t) => t.manage || !t.owner || (saved.onTrips || []).includes(t.id);
  const hasOwn = () => trips.some(own), hasShared = () => trips.some((t) => !own(t));
  let scope = stored("tm-globe-scope") === "shared" ? "shared" : "mine";
  const scopeNow = () => (scope === "shared" && hasShared()) || !hasOwn() && hasShared() ? "shared" : "mine";
  const inScope = (t) => (scopeNow() === "mine" ? own(t) : !own(t));
  // Whether this globe is your own travels, with trips on it: only then are there stats, a tour and countries.
  const travels = () => scopeNow() === "mine" && pins.length > 0;
  const when = (t) => [...t.stops.map((s) => s.date), ...allPhotos(t).map((p) => p.taken)].filter(Boolean).sort()[0] || (t.year ? String(t.year) : "");
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const monthYear = (w) => (w.length >= 7 ? `${MONTHS[+w.slice(5, 7) - 1]} ${w.slice(0, 4)}` : w);

  function visited() {
    const out = new Set([...auto].filter((n) => !saved.remove.includes(n)));
    for (const n of saved.add) out.add(n);
    // On the timeline, only the countries you'd been to by that year (a country with no year stays off it).
    if (tl) for (const n of [...out]) { const y = yearOf(n); if (!y || y > tl.year) out.delete(n); }
    return out;
  }
  // Every year you went: the years of your photos and stops there, less any you took off, plus any you typed.
  const yearList = (v) => (Array.isArray(v) ? v : Number.isInteger(v) ? [v] : []);
  function yearsOf(n) {
    const skip = yearList(saved.skip?.[n]);
    const out = new Set([...(autoYears.get(n) || [])].filter((y) => !skip.includes(y)));
    for (const y of yearList(saved.years?.[n])) out.add(y);
    return [...out].sort((a, b) => a - b);
  }
  // The year you first went.
  const yearOf = (n) => yearsOf(n)[0] || null;
  const tripYear = (t) => +String(when(t)).slice(0, 4) || null;

  async function loadSaved() {
    const local = () => { try { return JSON.parse(stored("tm-countries") || "null"); } catch { return null; } };
    if (K.me && !K.me.shared) {
      try { const r = await fetch("api/me/countries"); if (r.ok) { saved = { add: [], remove: [], years: {}, skip: {}, home: {}, ...(await r.json()) }; return; } } catch {}
    }
    saved = { add: [], remove: [], years: {}, skip: {}, home: {}, ...(local() || {}) };
  }
  let saveTimer = 0;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      if (K.me && !K.me.shared) {
        try { const r = await fetch("api/me/countries", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(saved) }); if (r.ok) return; } catch {}
      }
      store("tm-countries", JSON.stringify(saved));
    }, 400);
  }

  // The country a point is in. The world's outlines are simplified, so a photo on the coast (Manhattan, a harbour)
  // can land just out at sea: then try a ring of points about 20 km round it, and take the first country hit.
  const inside = (pt) => {
    for (const f of world.features) {
      const [[x0, y0], [x1, y1]] = f.bbox;
      if (pt[1] < y0 || pt[1] > y1) continue;
      // A box that crosses the date line runs from x0 east round to x1 (the USA's, with Alaska's islands, runs
      // from 172.7 to -67.0), so a point is in it when it's east of x0 or west of x1.
      if (x0 <= x1 ? pt[0] < x0 || pt[0] > x1 : pt[0] < x0 && pt[0] > x1) continue;
      if (d3.geoContains(f, pt)) return f.properties.NAME;
    }
    return null;
  };
  const near = (pt) => {
    const k = 0.18, c = Math.cos((pt[1] * Math.PI) / 180) || 1;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU, n = inside([pt[0] + (k * Math.cos(a)) / c, pt[1] + k * Math.sin(a)]);
      if (n) return n;
    }
    return null;
  };
  const countryAt = (pt) => inside(pt) || near(pt);

  // Which countries your own trips touched: every stop and every photo with a location, tested against each
  // country's shape (bounding boxes first, so it stays quick with thousands of photos). Each country gets every
  // year a trip was there.
  //
  // An airport layover is a
  // stop with layover: true. Its country is left out for that trip, photos there included, unless another stop of the
  // same trip is in that country too.
  function workOutAuto() {
    auto = new Set(); autoYears = new Map(); autoPts = new Map(); partsCache.clear();
    facts = null;
    const yr = (d, t) => +String(d || "").slice(0, 4) || tripYear(t) || 0;
    const seen = new Set();
    for (const t of trips.filter(own)) {
      const pts = [];
      for (const s of t.stops) if (Number.isFinite(s.lat)) pts.push([s.lng, s.lat, yr(s.date, t)]);
      for (const p of allPhotos(t)) if (Number.isFinite(p.lat) && Number.isFinite(p.lng)) pts.push([p.lng, p.lat, yr(p.taken, t)]);
      const skip = layoverOnly(t);
      for (const pt of pts) {
        const key = pt[0].toFixed(2) + "," + pt[1].toFixed(2) + "," + pt[2];
        // A point another trip already counted needn't be tested again, but one a layover skipped may count elsewhere.
        if (seen.has(key)) continue;
        const n = countryAt(pt);
        if (!n || skip.has(n)) continue;
        seen.add(key);
        auto.add(n);
        if (!autoPts.has(n)) autoPts.set(n, []);
        autoPts.get(n).push([pt[0], pt[1]]);
        if (pt[2]) { if (!autoYears.has(n)) autoYears.set(n, new Set()); autoYears.get(n).add(pt[2]); }
      }
    }
  }
  // The countries a trip only passed through on airport layovers.
  function layoverOnly(t) {
    const at = (s) => (Number.isFinite(s.lat) && Number.isFinite(s.lng) ? countryAt([s.lng, s.lat]) : null);
    const lay = new Set(t.stops.filter((s) => s.layover).map(at).filter(Boolean));
    for (const s of t.stops) if (!s.layover) lay.delete(at(s));
    return lay;
  }

  // Only the part of a country you went to lights up. A country's land is split into its separate pieces. The biggest piece always lights, and so does
  // any piece with one of your stops or photos in it. Islands close to a lit piece (within about 400 km, chained, so
  // the Philippines or Indonesia stay whole) light with it. Far-off pieces stay dark unless you went there.
  let autoPts = new Map();
  const partsCache = new Map(), NEAR = 400 / 6371;
  function sample(poly) {
    const ring = poly[0], step = Math.max(1, Math.floor(ring.length / 60));
    return ring.filter((_, i) => i % step === 0);
  }
  function nearPart(a, b) {
    // Quick bounding-box check (about 4 degrees is 400 km of latitude) before measuring point to point.
    const [[a0, a1], [a2, a3]] = a.box, [[b0, b1], [b2, b3]] = b.box, lat = Math.max(Math.abs(a1), Math.abs(a3), 1), k = 4.5 / Math.max(0.15, Math.cos((lat * Math.PI) / 180));
    if (b1 - a3 > 4.5 || a1 - b3 > 4.5) return false;
    if (a0 <= a2 && b0 <= b2 && (b0 - a2 > k || a0 - b2 > k)) return false;
    for (const p of a.pts) for (const q of b.pts) if (d3.geoDistance(p, q) < NEAR) return true;
    return false;
  }
  function splitParts(f) {
    const key = f.properties.NAME;
    if (partsCache.has(key)) return partsCache.get(key);
    let out = { lit: f, rest: null };
    if (f.geometry.type === "MultiPolygon" && f.geometry.coordinates.length > 1) {
      const polys = f.geometry.coordinates.map((c) => { const g = { type: "Polygon", coordinates: c }; const a = d3.geoArea(g); return { c, g, area: Math.min(a, 2 * TAU - a), pts: sample(c), box: d3.geoBounds(g) }; });
      const big = polys.reduce((a, b) => (b.area > a.area ? b : a));
      const keep = new Set([big]);
      for (const pt of autoPts.get(key) || []) for (const p of polys) if (!keep.has(p) && d3.geoContains(p.g, pt)) keep.add(p);
      // Chain in the islands near what's lit, with a cheap bounding check first.
      let grew = true;
      while (grew) {
        grew = false;
        for (const p of polys) if (!keep.has(p) && [...keep].some((k) => nearPart(p, k))) { keep.add(p); grew = true; }
      }
      if (keep.size < polys.length) {
        const pick = (want) => ({ ...f, geometry: { type: "MultiPolygon", coordinates: polys.filter((p) => keep.has(p) === want).map((p) => p.c) } });
        out = { lit: pick(true), rest: pick(false) };
      }
    }
    partsCache.set(key, out);
    return out;
  }
  const litPart = (f) => splitParts(f).lit;

  // ---- A country you've been to, in numbers. Worked out once, from the same trips as the countries visited.
  // A day counts when at least one photo with a location was taken in the country that day (by its date as taken).
  // The distance is along the trips' drawn routes on the ground (roads, rail, ferries, walks, side trips there and
  // back): each piece of a route counts for the country its start is in, and flights are left out.
  let facts = null;
  const placeCache = new Map();
  const placeOf = (lng, lat) => {
    const key = lng.toFixed(2) + "," + lat.toFixed(2);
    if (!placeCache.has(key)) placeCache.set(key, countryAt([lng, lat]));
    return placeCache.get(key);
  };
  function countryFacts() {
    if (facts) return facts;
    facts = new Map();
    const of = (n) => { if (!facts.has(n)) facts.set(n, { days: new Set(), trips: new Set(), photos: 0, km: 0 }); return facts.get(n); };
    for (const t of trips.filter(mine)) {
      const skip = layoverOnly(t), here = (lng, lat) => { const n = placeOf(lng, lat); return n && !skip.has(n) ? n : null; };
      for (const s of t.stops) if (Number.isFinite(s.lat) && Number.isFinite(s.lng) && !s.layover) { const n = here(s.lng, s.lat); if (n) of(n).trips.add(t); }
      for (const ph of allPhotos(t)) {
        if (!Number.isFinite(ph.lat) || !Number.isFinite(ph.lng)) continue;
        const n = here(ph.lng, ph.lat);
        if (!n) continue;
        const f = of(n), day = String(ph.taken || "").slice(0, 10);
        f.trips.add(t); f.photos++;
        if (/^\d{4}-\d{2}-\d{2}$/.test(day)) f.days.add(day);
      }
      const along = (path, by, times = 1) => {
        if (by === "flight" || !path || path.length < 2) return;
        for (let k = 1; k < path.length; k++) {
          const [a0, b0] = path[k - 1], [a1, b1] = path[k];
          if (![a0, b0, a1, b1].every(Number.isFinite)) continue;
          const n = here(b0, a0);
          if (n) of(n).km += d3.geoDistance([b0, a0], [b1, a1]) * 6371 * times;
        }
      };
      (t.routes || []).forEach((r, i) => {
        for (const l of r?.legs || []) along(l.path, l.by);
        const s = t.stops[i];
        for (const [to, x] of Object.entries(r?.side || {})) if (!(s?.sideTrips || []).find((y) => y.to === to)?.hidden) along(x.path, x.by || "campervan", 2);
      });
    }
    return facts;
  }
  const listYears = (ys) => (ys.length < 2 ? ys.join("") : ys.length > 6 ? `${ys.length} years, ${ys[0]} to ${ys[ys.length - 1]}` : `${ys.slice(0, -1).join(", ")} and ${ys[ys.length - 1]}`);
  // The country under a point on screen, if it's one you've been to and Countries visited is showing.
  function countryUnder(x, y) {
    if (!shade || editing || tl || !world) return null;
    const [cx, cy] = centre();
    if (Math.hypot(x - cx, y - cy) > radius()) return null;
    const pt = projection().invert([x, y]);
    if (!pt || !Number.isFinite(pt[0])) return null;
    const n = inside(pt);
    if (!n || !visited().has(n)) return null;
    // Only over the lit part: a far-off island that stays dark doesn't bring up the card.
    return world.features.some((f) => f.properties.NAME === n && d3.geoContains(litPart(f), pt)) ? n : null;
  }
  function countryCard(n) {
    const f = countryFacts().get(n), ys = yearsOf(n), lines = [];
    if (ys.length) lines.push(`Went in ${listYears(ys)}`);
    const bits = [];
    if (f?.days.size) bits.push(`${f.days.size.toLocaleString("en-GB")} ${f.days.size === 1 ? "day" : "days"}`);
    if (f?.photos) bits.push(`${f.photos.toLocaleString("en-GB")} ${f.photos === 1 ? "photo" : "photos"}`);
    if (f?.km >= 1) bits.push(`${kmText(f.km)} travelled`);
    if (bits.length) lines.push(bits.join(" · "));
    const ts = f ? [...f.trips].sort((a, b) => when(a).localeCompare(when(b))) : [];
    if (ts.length) lines.push(ts.length > 3 ? `${ts.slice(0, 2).map(tripName).join(", ")} and ${ts.length - 2} more trips` : ts.map(tripName).join(", "));
    else if (saved.add.includes(n)) lines.push("Added by hand");
    return `<span><strong>${esc(n)}</strong>${lines.map((l) => `<small>${esc(l)}</small>`).join("")}</span>`;
  }

  function layout() {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(2, devicePixelRatio || 1);
    W = r.width; H = r.height;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  }
  const radius = () => Math.min(W, H) * 0.4 * scale * hdK;
  // The globe's middle on screen. On the tour it moves aside for the photos: right of them on a wide screen, below
  // them on a phone.
  const wide = () => W >= 760;
  const centre = () => [W / 2 + (wide() ? shift * W * 0.15 : 0), H / 2 + 20 + (wide() ? 0 : shift * H * 0.13)];
  const projection = () => d3.geoOrthographic().scale(radius()).translate(centre()).rotate(rot).clipAngle(90).precision(0.4);

  // Deep space. Always dark, whatever the app's theme: it's space.
  const stars = Array.from({ length: 700 }, (_, i) => {
    const r = (n) => { const x = Math.sin(i * 12.9898 + n * 78.233) * 43758.5453; return x - Math.floor(x); };
    return { x: r(1), y: r(2), z: 0.25 + r(3) * 0.75, s: r(4) < 0.04 ? 1.6 : r(4) < 0.25 ? 1.1 : 0.7, tw: r(5) * TAU, hue: r(6) };
  });
  // Where the sun is overhead right now, so the night side is the real one.
  function sun(now = new Date()) {
    const day = (Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - Date.UTC(now.getUTCFullYear(), 0, 0)) / 864e5;
    const hours = now.getUTCHours() + now.getUTCMinutes() / 60;
    return [-(hours - 12) * 15, 23.44 * Math.sin((TAU * (day - 81)) / 365)];
  }
  // The night side as a small picture, worked out per point on the ball from where the sun is, then scaled up:
  // smooth twilight, and no seams where shapes are cut at the edge of the world.
  const SH = 160, shadeCanvas = document.createElement("canvas"), shadeImg = new ImageData(SH, SH);
  shadeCanvas.width = shadeCanvas.height = SH;
  function shadeOf(sunAt) {
    const [l, f] = d3.geoRotation(rot)(sunAt).map((d) => (d * Math.PI) / 180);
    const sx = Math.cos(f) * Math.sin(l), sy = -Math.sin(f), sz = Math.cos(f) * Math.cos(l);
    const px = shadeImg.data;
    for (let j = 0; j < SH; j++) for (let i = 0; i < SH; i++) {
      const x = (i + 0.5) / SH * 2 - 1, y = (j + 0.5) / SH * 2 - 1, rr = x * x + y * y, k = (j * SH + i) * 4;
      if (rr > 1) { px[k + 3] = 0; continue; }
      const z = Math.sqrt(1 - rr), lit = x * sx + y * sy + z * sz;
      const t = Math.min(1, Math.max(0, (0.12 - lit) / 0.3)); // twilight from just past sunset to full night
      px[k] = 2; px[k + 1] = 6; px[k + 2] = 20; px[k + 3] = Math.round(150 * t * t * (3 - 2 * t));
    }
    shadeCanvas.getContext("2d").putImageData(shadeImg, 0, 0);
    return shadeCanvas;
  }
  const anti = ([lng, lat]) => [lng > 0 ? lng - 180 : lng + 180, -lat];

  // ---- How the world looks. Real Earth is NASA's Blue Marble lit by the real sun, with its
  // city lights on the night side, drifting clouds and the sun glinting off the sea; City lights is the whole world
  // at night; Dots is the land in points of light; Illustrated is the first, flat globe. The pictures are NASA's
  // (public domain, public/globe/README.md). The ball is drawn by WebGL 2 on a canvas of its own and laid into the
  // picture, so the countries, routes and pins still draw over it as before; without WebGL 2, or until the pictures
  // are in, it is Illustrated.
  const LOOKS = {
    real: { name: "Real Earth", hint: "NASA imagery, real sunlight and clouds", land: "#5E7F45", water: "#0E3C6E" },
    // Real Earth with the sun always behind you, so whichever side faces you is in daylight.
    day: { name: "Real Earth, daytime", hint: "NASA imagery, always in daylight", land: "#5E7F45", water: "#0E3C6E" },
    lights: { name: "City lights", hint: "The whole world at night", land: "#E9B45A", water: "#060B1E" },
    dots: { name: "Dots", hint: "The land in points of light", land: "#6FD6FF", water: "#071526" },
    drawn: { name: "Illustrated", hint: "Flat colours, the first globe", land: "#557A63", water: "#2A6B9C" },
  };
  let look = LOOKS[stored("tm-globe-look")] ? stored("tm-globe-look") : "real";
  // How the trips show (Routes, Arcs, Pins only, or Off for just the Earth) and how the countries you've been to are
  // marked (Fill, Outline, Glow, Raised), from the same menu.
  const TRIPS = { routes: ["Routes", "Lines of light along the way you went"], arcs: ["Arcs", "Each journey leaps across the globe"], pins: ["Pins only", "A pin for each trip"], off: ["Off", "Just the Earth"] };
  const COUNTRIES = { fill: ["Fill", "Shaded, with a glowing edge"], outline: ["Outline", "A bright edge, the land showing through"], glow: ["Glow", "A soft warm light"], raised: ["Raised", "Lifted off the globe"], off: ["Off", "Not marked"] };
  let tripsLook = TRIPS[stored("tm-globe-trips")] ? stored("tm-globe-trips") : "routes";
  // Each world has the way of marking countries that suits it best: an outline on Real Earth so the imagery shows through, a warm glow among the city
  // lights and behind the dots, and the flat fill on the illustrated globe. Picking another is remembered for that world.
  const BEST = { real: "outline", day: "outline", lights: "glow", dots: "glow", drawn: "fill" };
  let countryBy = (() => { try { return JSON.parse(stored("tm-globe-countries-by") || "{}") || {}; } catch { return {}; } })();
  // One accent colour for the trips, the countries and the Go buttons. Soft, a little dusty, so they sit well on the real
  // Earth, the city lights and the illustrated globe alike. Each has a deeper and a lighter shade, worked out.
  const hexRgb = (h) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(h || "").trim()); return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) : null; };
  const shades = (base) => ({ base, deep: base.map((v) => Math.round(v * 0.62)), light: base.map((v) => Math.round(v + (255 - v) * 0.5)), mid: base.map((v) => Math.round(v * 0.81)) });
  const PALS = {
    clay: { name: "Clay", ...shades([242, 160, 123]) },
    sand: { name: "Sand", ...shades([226, 196, 140]) },
    sage: { name: "Sage", ...shades([164, 196, 158]) },
    sea: { name: "Sea", ...shades([128, 182, 204]) },
    heather: { name: "Heather", ...shades([184, 164, 212]) },
    pearl: { name: "Pearl", ...shades([228, 226, 220]) },
  };
  const rgba = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
  const muted = (c) => c.map((v) => Math.round(v * 0.6 + 110 * 0.4)); // the years before, on the tour
  let accentKey = stored("tm-globe-accent") || "clay";
  const accent = () => PALS[accentKey] || (hexRgb(accentKey) ? { name: accentKey, ...shades(hexRgb(accentKey)) } : PALS.clay);
  const countryStyle = () => (COUNTRIES[countryBy[look]] && countryBy[look] !== "off" ? countryBy[look] : BEST[look] || "fill");
  const earth = (() => {
    let gl = null, cv = null, prog = null, u = {}, ready = false, failed = false, loading = null;
    const VS = `#version 300 es
in vec2 a; void main() { gl_Position = vec4(a, 0.0, 1.0); }`;
    const FS = `#version 300 es
precision highp float;
uniform sampler2D uDay, uLights, uClouds, uLand;
uniform vec2 uRot, uCentre;
uniform vec3 uSun;
uniform float uR, uLook, uDrift, uGlint;
out vec4 o;
const float PI = 3.14159265;
// A picture of the whole world (plate carree) at a point, with its mipmap level from the unwrapped longitude so there
// is no seam where it wraps.
vec4 tex(sampler2D t, vec2 uv) {
  vec2 a = vec2(fract(uv.x), uv.y), b = vec2(fract(uv.x + 0.5) - 0.5, uv.y);
  vec2 ax = dFdx(a), ay = dFdy(a), bx = dFdx(b), by = dFdy(b);
  if (abs(bx.x) + abs(by.x) < abs(ax.x) + abs(ay.x)) { ax = bx; ay = by; }
  return textureGrad(t, a, ax, ay);
}
vec3 lin(vec3 c) { return c * c; }
void main() {
  vec2 p = (gl_FragCoord.xy - uCentre) / uR;
  float r = length(p), px = 1.0 / uR;
  vec3 sun = normalize(uSun);
  // The air round the world: blue, brightest on the sun's side, warm where day meets night.
  float lr = dot(vec3(p / max(r, 1e-4), 0.0), sun);
  vec3 airDay = vec3(0.35, 0.62, 1.0), airDusk = vec3(1.0, 0.55, 0.3);
  if (r > 1.0) {
    float h = r - 1.0;
    float g;
    vec3 c;
    if (uLook < 0.5) {
      float lit = smoothstep(-0.3, 0.5, lr);
      g = exp(-h * 22.0) * (0.1 + 1.0 * lit) + exp(-h * 6.0) * 0.12 * lit;
      c = mix(mix(vec3(0.25, 0.4, 0.9), airDay, lit), airDusk, exp(-pow(lr / 0.22, 2.0)) * 0.7);
    } else if (uLook < 1.5) { g = exp(-h * 26.0) * 0.55 + exp(-h * 7.0) * 0.08; c = vec3(0.3, 0.5, 1.0); }
    else { g = exp(-h * 30.0) * 0.7 + exp(-h * 6.0) * 0.1; c = vec3(0.3, 0.85, 1.0); }
    g *= smoothstep(1.0, 1.0 + 2.0 * px, r);
    o = vec4(c * g, g * 0.85);
    return;
  }
  float z = sqrt(max(0.0, 1.0 - r * r));
  vec3 n = vec3(p, z);
  // Back to longitude and latitude, the way d3's orthographic projection turns the world.
  float cp = cos(uRot.y), sp = sin(uRot.y);
  vec3 v = vec3(z, p.x, p.y);
  float wx = v.x * cp + v.z * sp, wz = -v.x * sp + v.z * cp, wy = v.y;
  float lon = atan(wy, wx) - uRot.x, lat = asin(clamp(wz, -1.0, 1.0));
  vec2 uv = vec2((lon + PI) / (2.0 * PI), (PI / 2.0 - lat) / PI);
  float l = dot(n, sun);
  float edge = clamp((1.0 - r) / (1.5 * px), 0.0, 1.0);
  float fres = pow(1.0 - z, 3.0);
  vec3 col;
  if (uLook < 1.5) {
    vec3 day = lin(tex(uDay, uv).rgb);
    vec3 lights = lin(max(tex(uLights, uv).rgb - 0.12, 0.0) / 0.88); // less the picture's faint purple ground
    float land = tex(uLand, uv).r;
    float cl = 0.88 * smoothstep(0.22, 0.95, tex(uClouds, uv + vec2(uDrift, 0.0)).r);
    if (uLook < 0.5) {
      float dayside = smoothstep(-0.12, 0.2, l);
      float diff = smoothstep(-0.12, 0.6, l) * 0.85 + max(l, 0.0) * 0.4;
      vec3 ground = day * diff * (1.0 - 0.35 * cl);
      // The sun glinting off the sea.
      vec3 h = normalize(sun + vec3(0.0, 0.0, 1.0));
      float sh = max(dot(n, h), 0.0);
      float glint = (pow(sh, 140.0) * 0.6 + pow(sh, 20.0) * 0.006) * (1.0 - land) * (1.0 - cl) * step(0.0, l);
      ground += vec3(1.0, 0.92, 0.8) * glint * uGlint;
      vec3 sky = vec3(0.95) * diff * cl;
      col = mix(ground, sky, cl * 0.92);
      // City lights where it's dark, warm, dimmed under cloud.
      col += lights * vec3(1.0, 0.72, 0.42) * 2.6 * (1.0 - dayside) * (1.0 - 0.75 * cl);
      col += day * 0.012 * (1.0 - dayside);
      // The air: a blue haze at the rim on the day side, warm at dusk.
      float dusk = exp(-pow(l / 0.18, 2.0));
      col += mix(airDay, airDusk, dusk * 0.8) * fres * 1.1 * smoothstep(-0.3, 0.3, l);
      col += airDusk * dusk * 0.05 * (1.0 - cl * 0.5);
    } else {
      col = day * vec3(0.03, 0.05, 0.12) * 0.55;
      col += lights * vec3(1.0, 0.74, 0.42) * 5.0 * (1.0 - 0.6 * cl);
      col += vec3(0.08, 0.1, 0.16) * cl * 0.25;
      col += vec3(0.25, 0.45, 1.0) * fres * 0.35;
    }
    col = sqrt(max(col, 0.0));
  } else {
    // Dots: a dot every degree, fewer towards the poles so they keep their spacing, lit where there is land.
    float d = 1.0, latd = degrees(lat), lond = degrees(lon);
    float row = floor((latd + 90.0) / d), latc = -90.0 + (row + 0.5) * d;
    float cols = max(1.0, floor(360.0 * cos(radians(latc)) / d)), w = 360.0 / cols;
    float lonw = mod(lond + 180.0, 360.0);
    float lonc = (floor(lonw / w) + 0.5) * w;
    vec2 cuv = vec2(lonc / 360.0, (90.0 - latc) / 180.0);
    float land = texture(uLand, cuv).r;
    vec2 dd = vec2((lonw - lonc) * cos(radians(latd)), latd - latc);
    float rad = 0.3 * d, aa = degrees(px) * 1.2 / max(z, 0.15);
    float dot1 = (1.0 - smoothstep(rad - aa, rad + aa, length(dd))) * step(0.5, land);
    float lit = 0.55 + 0.45 * smoothstep(-0.2, 0.4, l);
    vec3 sea = mix(vec3(0.02, 0.05, 0.1), vec3(0.03, 0.1, 0.17), z);
    col = sea + vec3(0.42, 0.86, 1.0) * dot1 * lit * (0.55 + 0.45 * z);
    col += vec3(0.3, 0.8, 1.0) * fres * 0.45;
  }
  o = vec4(col * edge, edge);
}`;
    function setup() {
      cv = document.createElement("canvas");
      gl = cv.getContext("webgl2", { premultipliedAlpha: true, antialias: false });
      if (!gl) return false;
      const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
      prog = gl.createProgram();
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
      gl.useProgram(prog);
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const at = gl.getAttribLocation(prog, "a");
      gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
      for (const k of ["uDay", "uLights", "uClouds", "uLand", "uRot", "uCentre", "uSun", "uR", "uLook", "uDrift", "uGlint"]) u[k] = gl.getUniformLocation(prog, k);
      return true;
    }
    function texture(unit, img, name) {
      const t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.uniform1i(u[name], unit);
    }
    // Where there is land, from the countries' own shapes, so the sea can shine and Dots knows where to put them.
    function landMask() {
      const c = document.createElement("canvas");
      c.width = 2048; c.height = 1024;
      const x = c.getContext("2d");
      x.fillStyle = "#000"; x.fillRect(0, 0, 2048, 1024);
      const path = d3.geoPath(d3.geoEquirectangular().scale(2048 / TAU).translate([1024, 512]).precision(0.2), x);
      x.fillStyle = "#fff"; x.beginPath(); for (const f of world.features) path(f); x.fill();
      return c;
    }
    const img = (src) => new Promise((ok, no) => { const i = new Image(); i.decoding = "async"; i.onload = () => ok(i); i.onerror = no; i.src = src; });
    function load() {
      if (loading || failed) return loading;
      loading = (async () => {
        try {
          if (!setup()) throw new Error("No WebGL 2");
          const [day, lights, clouds] = await Promise.all(["day", "lights", "clouds"].map((n) => img(`globe/earth-${n}.jpg`)));
          texture(0, day, "uDay"); texture(1, lights, "uLights"); texture(2, clouds, "uClouds"); texture(3, landMask(), "uLand");
          ready = true;
        } catch (err) { failed = true; console.warn("Globe imagery unavailable, so the illustrated globe:", err?.message || err); }
      })();
      return loading;
    }
    // Draws the ball (and the air round it) for the canvas's size, and hands back the canvas to lay into the picture.
    function render({ w, h, dpr, centre: [cx, cy], R, rot: [l0, p0], sunCam, which, drift }) {
      if (!ready) return null;
      const W2 = Math.round(w * dpr), H2 = Math.round(h * dpr);
      if (cv.width !== W2 || cv.height !== H2) { cv.width = W2; cv.height = H2; }
      gl.viewport(0, 0, W2, H2);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(u.uRot, (l0 * Math.PI) / 180, (p0 * Math.PI) / 180);
      gl.uniform2f(u.uCentre, cx * dpr, H2 - cy * dpr);
      gl.uniform1f(u.uR, R * dpr);
      gl.uniform3f(u.uSun, ...sunCam);
      gl.uniform1f(u.uLook, { real: 0, day: 0, lights: 1, dots: 2 }[which]);
      // In daytime the sun is behind you, so its glint would sit in the middle of the globe: keep it faint.
      gl.uniform1f(u.uGlint, which === "day" ? 0.12 : 1);
      gl.uniform1f(u.uDrift, drift);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      return cv;
    }
    return { load, render, get ready() { return ready; }, get failed() { return failed; } };
  })();
  // Daytime: the sun just over your left shoulder, so the side facing you is lit, with a soft edge round the rim.
  const DAY_SUN = (() => { const v = [-0.3, 0.35, 0.89], n = Math.hypot(...v); return v.map((x) => x / n); })();
  // The sun as seen from in front of the globe: x right, y up, z towards you.
  function sunCam() {
    if (look === "day") return DAY_SUN;
    const [l, f] = d3.geoRotation(rot)(sun()).map((d) => (d * Math.PI) / 180);
    return [Math.cos(f) * Math.sin(l), Math.sin(f), Math.cos(f) * Math.cos(l)];
  }
  const showing = () => (look !== "drawn" && earth.ready ? look : "drawn");
  // ---- Space round the globe: Plain, Stars, Milky Way, or Warp,
  // where the stars stream past as the world flies through space and little ships cross the sky, one of them in orbit.
  // Auto-rotate speed, in degrees a millisecond. Slow is the old default.
  const SPINS = { none: ["None", "Stays still"], slow: ["Slow", "About 100 seconds a turn"], medium: ["Medium", "About 50 seconds a turn"], fast: ["Fast", "About 20 seconds a turn"] };
  const SPIN_RATE = { none: 0, slow: 0.0035, medium: 0.007, fast: 0.018 };
  let spinSpeed = SPINS[stored("tm-globe-spin")] ? stored("tm-globe-spin") : "slow";
  // The view it opens on, so "Back to the main axis" knows where to go.
  let homeTilt = -15, resetting = false, resetShown = null;
  const SPACES = { plain: ["Plain", "Just the dark"], stars: ["Stars", "A calm field of stars"], milky: ["Milky Way", "Stars and our galaxy"], warp: ["Warp", "Flying through space, with ships"], hyper: ["Hyperdrive", "Jumping between star systems"] };
  let space = SPACES[stored("tm-globe-space")] ? stored("tm-globe-space") : "milky";
  const rand = (() => { let s = 11; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();
  const streaks = Array.from({ length: 420 }, () => ({ x: rand() * 2 - 1, y: rand() * 2 - 1, z: rand() }));
  const ships = [];
  function newShip(now) {
    // In from one side, across in a gentle curve, out of the other; a few sizes, so some are far away.
    const left = rand() < 0.5, y0 = 0.1 + rand() * 0.8, y1 = 0.1 + rand() * 0.8, far = rand();
    return { t0: now + rand() * 4000, long: 7000 + rand() * 9000, a: [left ? -0.08 : 1.08, y0], b: [0.5, (y0 + y1) / 2 + (rand() - 0.5) * 0.5], c: [left ? 1.08 : -0.08, y1],
      size: 12 + far * 16, tint: rand() < 0.3 ? "255,170,120" : "130,220,255", kind: ["shuttle", "shuttle", "freighter", "explorer", "saucer"][Math.floor(rand() * 5)], seed: rand() };
  }
  // The ships themselves are drawn by src/hyperdrive.js, which Hyperdrive shares: shuttles, freighters, survey ships and saucers, seen from the side.
  const HY = window.TMHyperdrive, hyp = HY.create();
  window.TM.hyperdrive = hyp; // so one moment of it can be looked at: TM.hyperdrive.seek(performance.now(), system, ms, arrived)
  const drawShip = (kind, x, y, ang, size, tint, alpha, now, seed) => HY.drawShip(ctx, kind, x, y, ang, size, tint, alpha, now, seed);
  let warpT = 0;
  function drawWarp(cx, cy, now) {
    const dt = warpT ? Math.min(64, now - warpT) : 16; warpT = now;
    const move = reduced() ? 0 : dt * 0.00022, F = Math.max(W, H) * 0.5;
    ctx.save(); ctx.lineCap = "round";
    for (const s of streaks) {
      const z0 = s.z; s.z -= move;
      if (s.z <= 0.03) { s.x = rand() * 2 - 1; s.y = rand() * 2 - 1; s.z = 1; continue; }
      const x0 = cx + (s.x / z0) * F * 0.35, y0 = cy + (s.y / z0) * F * 0.35, x1 = cx + (s.x / s.z) * F * 0.35, y1 = cy + (s.y / s.z) * F * 0.35;
      if (x1 < -50 || x1 > W + 50 || y1 < -50 || y1 > H + 50) { s.x = rand() * 2 - 1; s.y = rand() * 2 - 1; s.z = 1; continue; }
      const a = Math.min(1, (1 - s.z) * 1.4);
      ctx.strokeStyle = `rgba(210,225,255,${a})`; ctx.lineWidth = 0.5 + (1 - s.z) * 1.6;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1 + (x1 - x0) * 0.01, y1 + (y1 - y0) * 0.01); ctx.stroke();
    }
    ctx.restore();
    while (ships.length < 4) ships.push(newShip(now));
    for (let i = ships.length - 1; i >= 0; i--) {
      const sh = ships[i], t = (now - sh.t0) / sh.long;
      if (t < 0) continue;
      if (t > 1) { ships.splice(i, 1); continue; }
      const q = (k) => { const u = 1 - k; return [u * u * sh.a[0] + 2 * u * k * sh.b[0] + k * k * sh.c[0], u * u * sh.a[1] + 2 * u * k * sh.b[1] + k * k * sh.c[1]]; };
      const [x, y] = q(t), [x2, y2] = q(Math.min(1, t + 0.01));
      drawShip(sh.kind, x * W, y * H, Math.atan2((y2 - y) * H, (x2 - x) * W), sh.size, sh.tint, 1, now, sh.seed);
    }
  }
  // ---- Hyperdrive is src/hyperdrive.js: the systems, their planets and ships, the jump and the words. Here it
  // is only told where the world is, and what else is on the screen.
  let hdK = 1; // how big the world is drawn: it pulls back a little as it jumps
  // On Your travels by year the tour drives the jumps: the
  // world waits in a system for as long as a year takes, and jumps to the next when the year changes.
  let hdYear = null;
  function drawHyper(cx, cy, now) {
    const year = tl ? tl.year : null;
    hyp.hold(!!tl);
    if (tl && hdYear !== null && year !== hdYear && !reduced()) hyp.jump(now);
    hdYear = year;
    hdK = hyp.draw(ctx, W, H, dpr, cx, cy, now, reduced());
  }
  // The words go bottom left. Whatever else is sitting there is cleared: they are lifted over a panel docked at the
  // foot (the phone's trip list and stats, the tour's bar), and set to the right of a trip list long enough to reach it.
  // On the tour on a wide screen the world is zoomed right in and the year sits at the foot, so they go top left, where
  // the trip list was.
  function drawHyperText(now) {
    const st = getComputedStyle(document.documentElement), box = canvas.getBoundingClientRect();
    let inset = 0, left = 0;
    for (const id of ["globe-trips", "globe-stats", "globe-time"]) {
      const el = $(id), cs = el && !el.hidden ? getComputedStyle(el) : null;
      if (!cs || cs.display === "none" || cs.visibility === "hidden") continue;
      const r = el.getBoundingClientRect(), x0 = r.left - box.left, y0 = r.top - box.top;
      if (!r.width || x0 > Math.min(W * 0.6, 520) || r.bottom - box.top < H - 150) continue; // not in that corner
      if (y0 > H * 0.45) inset = Math.max(inset, H - y0 + 12); else left = Math.max(left, r.right - box.left + 4);
    }
    hyp.text(ctx, W, H, now, reduced(), inset, { sans: getComputedStyle(document.body).fontFamily, mono: st.getPropertyValue("--ui-font-mono") || "ui-monospace, Menlo, monospace", left, top: tl && wide() ? 84 : 0 }, tl ? String(tl.year) : "");
  }
  // The ship in orbit: round the world on a tilted ring, drawn behind it or in front of it as it goes round.
  function orbiter(cx, cy, R, front, now) {
    const a = (now * 0.00011) % TAU, z = Math.sin(a);
    if ((z > 0) !== front) return;
    const x = cx + Math.cos(a) * R * 1.32, y = cy + Math.cos(a) * R * 0.28 - z * R * 0.18;
    const dx = -Math.sin(a) * R * 1.32, dy = -Math.sin(a) * R * 0.28 - Math.cos(a) * R * 0.18;
    drawShip("shuttle", x, y, Math.atan2(dy, dx), 16 + z * 5, "130,220,255", front ? 1 : 0.75, now, 0.3);
  }


  // The Milky Way: a faint band of light with dark lanes and a crowd of small stars, made once, drifting with the world.
  const galaxy = (() => {
    const c = document.createElement("canvas"), w = 2048, h = 1024;
    c.width = w; c.height = h;
    const x = c.getContext("2d");
    const rnd = (() => { let s = 7; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();
    const band = (t) => h * 0.5 + Math.sin(t * TAU) * h * 0.16; // the band's middle at a point along it
    x.globalCompositeOperation = "lighter";
    for (let i = 0; i < 900; i++) {
      const t = rnd(), y = band(t) + (rnd() - 0.5) * h * 0.16 * (0.4 + rnd()), xx = t * w, r = 20 + rnd() * 90;
      const g = x.createRadialGradient(xx, y, 0, xx, y, r), hue = rnd();
      const col = hue < 0.2 ? "255,210,170" : hue > 0.75 ? "170,190,255" : "215,205,240";
      g.addColorStop(0, `rgba(${col},${0.018 + rnd() * 0.03})`); g.addColorStop(1, `rgba(${col},0)`);
      x.fillStyle = g;
      for (const k of [-w, 0, w]) { x.save(); x.translate(k, 0); x.fillRect(xx - r, y - r, r * 2, r * 2); x.restore(); }
    }
    x.globalCompositeOperation = "destination-out";
    for (let i = 0; i < 260; i++) {
      const t = rnd(), y = band(t) + (rnd() - 0.5) * h * 0.05, xx = t * w, r = 8 + rnd() * 40;
      const g = x.createRadialGradient(xx, y, 0, xx, y, r);
      g.addColorStop(0, `rgba(0,0,0,${0.15 + rnd() * 0.25})`); g.addColorStop(1, "rgba(0,0,0,0)");
      x.fillStyle = g;
      for (const k of [-w, 0, w]) { x.save(); x.translate(k, 0); x.fillRect(xx - r, y - r, r * 2, r * 2); x.restore(); }
    }
    x.globalCompositeOperation = "lighter";
    for (let i = 0; i < 9000; i++) {
      const t = rnd(), y = band(t) + (rnd() - 0.5) * h * 0.22 * rnd(), a = 0.1 + rnd() * 0.45;
      x.fillStyle = `rgba(235,235,255,${a})`; x.fillRect(t * w, y, rnd() < 0.1 ? 1.4 : 0.8, rnd() < 0.1 ? 1.4 : 0.8);
    }
    return c;
  })();
  let clock = 0;

  function draw() {
    const p = projection(), path = d3.geoPath(p, ctx), R = radius(), [cx, cy] = centre();
    const T = accent();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // Space: a deep blue-black with a faint nebula, and stars that drift as the world turns.
    const bg = ctx.createRadialGradient(cx, cy, R * 0.6, cx, cy, Math.max(W, H));
    bg.addColorStop(0, "#0B1530"); bg.addColorStop(0.5, "#060B1C"); bg.addColorStop(1, "#02040B");
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    if (space === "milky") {
    const neb = ctx.createRadialGradient(W * 0.82, H * 0.2, 0, W * 0.82, H * 0.2, Math.max(W, H) * 0.55);
    neb.addColorStop(0, "rgba(120,80,170,0.16)"); neb.addColorStop(1, "rgba(120,80,170,0)");
    ctx.fillStyle = neb; ctx.fillRect(0, 0, W, H);
    const neb2 = ctx.createRadialGradient(W * 0.12, H * 0.85, 0, W * 0.12, H * 0.85, Math.max(W, H) * 0.5);
    neb2.addColorStop(0, "rgba(40,110,160,0.14)"); neb2.addColorStop(1, "rgba(40,110,160,0)");
    ctx.fillStyle = neb2; ctx.fillRect(0, 0, W, H);
    // The Milky Way across the sky, tilted, drifting slowly as the world turns.
    {
      const gw = Math.max(W, H) * 1.6, gh = gw / 2, off = ((((rot[0] * gw) / 720) % gw) + gw) % gw;
      ctx.save(); ctx.globalAlpha = 0.9; ctx.translate(W / 2, H / 2); ctx.rotate(-0.42); ctx.translate(-gw / 2, -gh / 2 - rot[1] * 1.2);
      ctx.drawImage(galaxy, off - gw, 0, gw, gh); ctx.drawImage(galaxy, off, 0, gw, gh);
      ctx.restore();
    }
    }
    if (space === "warp") { drawWarp(cx, cy, clock || performance.now()); orbiter(cx, cy, R, false, clock); }
    if (space === "hyper") drawHyper(cx, cy, performance.now()); else hdK = 1;
    if (space === "stars" || space === "milky") for (const st of stars) {
      const x = (((st.x * W + rot[0] * 2.2 * st.z) % W) + W) % W, y = (((st.y * H - rot[1] * 1.6 * st.z) % H) + H) % H;
      const a = 0.35 + 0.65 * st.z * (0.75 + 0.25 * Math.sin(clock * 0.0015 + st.tw));
      ctx.fillStyle = st.hue < 0.15 ? `rgba(255,214,180,${a})` : st.hue > 0.85 ? `rgba(180,205,255,${a})` : `rgba(255,255,255,${a})`;
      ctx.fillRect(x, y, st.s, st.s);
    }
    const vis = shade ? visited() : new Set();
    const which = showing();
    // In daytime the night side is always the far side of the world, away from you.
    const night = look === "day" ? [180 - rot[0], rot[1]] : anti(sun());
    if (which !== "drawn") {
      // The ball from WebGL (Real Earth, City lights or Dots), then the countries you've been to over it.
      const ball = earth.render({ w: W, h: H, dpr, centre: [cx, cy], R, rot, sunCam: sunCam(), which, drift: reduced() ? 0 : clock * 0.0000015 });
      if (ball) ctx.drawImage(ball, 0, 0, W, H);
      if (which !== "dots") {
        ctx.beginPath();
        for (const f of world.features) if (!vis.has(f.properties.NAME)) path(f); else if (splitParts(f).rest) path(splitParts(f).rest);
        ctx.strokeStyle = which === "lights" ? "rgba(170,190,255,0.07)" : "rgba(255,255,255,0.13)"; ctx.lineWidth = 0.5; ctx.stroke();
      }
      drawVisited(path, vis, which, R, cx, cy);
      drawPointed(path);
    } else {
      // The atmosphere: a blue glow round the world.
      const halo = ctx.createRadialGradient(cx, cy, R * 0.96, cx, cy, R * 1.22);
      halo.addColorStop(0, "rgba(110,180,255,0.55)"); halo.addColorStop(0.25, "rgba(80,150,255,0.22)"); halo.addColorStop(1, "rgba(60,120,255,0)");
      ctx.beginPath(); ctx.arc(cx, cy, R * 1.22, 0, TAU); ctx.fillStyle = halo; ctx.fill();
      // The sea, the land, and the countries you've been to, glowing.
      const sea = ctx.createRadialGradient(cx - R * 0.35, cy - R * 0.4, R * 0.05, cx, cy, R);
      sea.addColorStop(0, "#2A6B9C"); sea.addColorStop(0.6, "#123E63"); sea.addColorStop(1, "#071D33");
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.fillStyle = sea; ctx.fill();
      ctx.beginPath(); path(d3.geoGraticule10()); ctx.strokeStyle = "rgba(160,210,255,0.07)"; ctx.lineWidth = 0.6; ctx.stroke();
      ctx.beginPath(); for (const f of world.features) path(f);
      ctx.fillStyle = "#557A63"; ctx.fill();
      ctx.strokeStyle = "rgba(200,230,210,0.14)"; ctx.lineWidth = 0.5; ctx.stroke();
      drawVisited(path, vis, which, R, cx, cy);
      drawPointed(path);
      // Night: the real night side, with a soft twilight edge.
      ctx.drawImage(shadeOf(sun()), cx - R, cy - R, R * 2, R * 2);
      // Light from the sun's side and shade round the edge, so it reads as a ball.
      const g = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.35, R * 0.1, cx, cy, R);
      g.addColorStop(0, "rgba(255,255,255,0.10)"); g.addColorStop(0.65, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,4,16,0.55)");
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.fillStyle = g; ctx.fill();
      const rim = ctx.createRadialGradient(cx, cy, R * 0.9, cx, cy, R);
      rim.addColorStop(0, "rgba(120,190,255,0)"); rim.addColorStop(1, "rgba(120,190,255,0.35)");
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.fillStyle = rim; ctx.fill();
    }
    const middle = [-rot[0], -rot[1]];
    const seen = (pt) => d3.geoDistance(pt, middle) < Math.PI / 2 - 0.01;
    const how = tripsShown();
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.save(); ctx.globalCompositeOperation = "lighter";
    for (const pin of pins) {
      if (pin.line.length < 2 || !pinOn(pin) || how === "pins") continue;
      if (how === "arcs") drawArcs(pin, p, seen);
      else {
        // Each trip's route as a line of light, with sparks flowing along it in the direction you travelled.
        ctx.beginPath(); path({ type: "LineString", coordinates: pin.line });
        ctx.strokeStyle = rgba(T.base, 0.2); ctx.lineWidth = 5; ctx.stroke();
        ctx.strokeStyle = rgba(T.light, 0.7); ctx.lineWidth = 1.2; ctx.stroke();
        const along = pin.along;
        for (let k = 0; k < pin.sparks; k++) {
          const d = ((clock * 0.00004 * Math.PI + pin.phase + (k / pin.sparks) * along.total) % along.total + along.total) % along.total;
          const pt = along.at(d);
          if (!pt || !seen(pt)) continue;
          const [x, y] = p(pt);
          spark(x, y, 7);
        }
      }
      // Every stop is a small warm light, brightest on the night side.
      for (const st of pin.stops) {
        if (!seen(st)) continue;
        const [x, y] = p(st), dark = d3.geoDistance(st, night) < Math.PI / 2 ? 1 : 0.55;
        const glow = ctx.createRadialGradient(x, y, 0, x, y, 5);
        glow.addColorStop(0, rgba(T.light, 0.9 * dark)); glow.addColorStop(1, rgba(T.base, 0));
        ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(x, y, 5, 0, TAU); ctx.fill();
      }
    }
    ctx.restore();
    // The pins: a beacon that breathes.
    pins.forEach((pin, i) => {
      pin.xy = null;
      if (!pinOn(pin)) return;
      if (d3.geoDistance(pin.at, middle) > Math.PI / 2 - 0.02) return;
      const [x, y] = p(pin.at);
      pin.xy = [x, y];
      const big = i === hover || (tl ? pin.t === tl.trip : pin.t === K.trip), r = big ? 7 : 5;
      const pulse = (clock * 0.0006 + pin.phase) % 1;
      ctx.beginPath(); ctx.arc(x, y, r + 4 + pulse * 18, 0, TAU); ctx.strokeStyle = rgba(T.base, 0.6 * (1 - pulse)); ctx.lineWidth = 1.5; ctx.stroke();
      ctx.save(); ctx.shadowColor = rgba(T.base); ctx.shadowBlur = 18;
      ctx.beginPath(); ctx.arc(x, y, r + 2, 0, TAU); ctx.fillStyle = "#fff"; ctx.fill(); ctx.restore();
      ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fillStyle = rgba(T.deep); ctx.fill();
    });
    if (space === "warp") orbiter(cx, cy, R, true, clock);
    if (space === "hyper") drawHyperText(performance.now());
  }

  // Trips hidden from the globe, kept on this device.
  let hiddenTrips = (() => { try { return new Set(JSON.parse(stored("tm-globe-hidden") || "[]")); } catch { return new Set(); } })();
  const pinOn = (pin) => !hiddenTrips.has(pin.t.id) && (tl ? (tripYear(pin.t) || 0) <= tl.year : tripsLook !== "off");
  // The tour is about the trips, so it shows them even when they're off (as routes when they're off).
  const tripsShown = () => (tripsLook === "off" ? "routes" : tripsLook);

  function spark(x, y, r) {
    const glow = ctx.createRadialGradient(x, y, 0, x, y, r);
    const T = accent(), hot = T.light.map((v) => Math.round(v * 0.5 + 255 * 0.5));
    glow.addColorStop(0, rgba(hot, 0.95)); glow.addColorStop(0.3, rgba(T.base, 0.5)); glow.addColorStop(1, rgba(T.deep, 0));
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
  }
  // A point lifted h (in globe radii) above the ground, on screen: where it is and whether the world hides it.
  function lifted(pt, h) {
    const [l, f] = d3.geoRotation(rot)(pt).map((d) => (d * Math.PI) / 180);
    const k = 1 + h, X = Math.cos(f) * Math.sin(l) * k, Y = Math.sin(f) * k, Z = Math.cos(f) * Math.cos(l) * k;
    const [cx, cy] = centre(), R = radius();
    return { x: cx + X * R, y: cy - Y * R, on: Z > 0 || X * X + Y * Y > 1 };
  }
  // Arcs: each leg leaps up off the globe, higher the further it
  // goes, with a spark flying along it; short hops stay close to the ground.
  function drawArcs(pin, p, seen) {
    const line = pin.line;
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i], d = d3.geoDistance(a, b);
      if (d < 1e-4) continue;
      const top = Math.min(0.32, 0.02 + d * 0.32), n = Math.max(6, Math.ceil(d * 60)), f = d3.geoInterpolate(a, b);
      const pts = Array.from({ length: n + 1 }, (_, j) => lifted(f(j / n), top * Math.sin((Math.PI * j) / n)));
      for (const [w, c] of [[4.5, rgba(accent().base, 0.16)], [1.2, rgba(accent().light, 0.75)]]) {
        ctx.beginPath();
        let down = false;
        for (const q of pts) { if (!q.on) { down = false; continue; } if (down) ctx.lineTo(q.x, q.y); else { ctx.moveTo(q.x, q.y); down = true; } }
        ctx.strokeStyle = c; ctx.lineWidth = w; ctx.stroke();
      }
      const t = (((clock * 0.00012) / Math.max(0.15, d) + pin.phase + i * 0.37) % 1 + 1) % 1;
      const q = lifted(f(t), top * Math.sin(Math.PI * t));
      if (q.on) spark(q.x, q.y, 6);
    }
  }
  // Raised: every country lifted by the same amount, as one plateau. All the shadows go down first, then all the tops, lit by
  // one light across the globe, so neighbours join with only a thin seam.
  function drawRaised(path, vis, R, cx, cy, P) {
    const went = world.features.filter((f) => vis.has(f.properties.NAME)).map(litPart);
    const isLit = (f) => !tl?.went || tl.went.has(f.properties.NAME);
    const lift = (lit) => [0, -R * (lit ? 0.014 : 0.006)];
    ctx.save();
    ctx.beginPath(); for (const f of went) path(f);
    ctx.fillStyle = "rgba(0,0,0,0.42)"; ctx.shadowColor = "rgba(0,0,0,0.55)"; ctx.shadowBlur = 12; ctx.shadowOffsetY = R * 0.006; ctx.fill();
    ctx.restore();
    for (const lit of [false, true]) {
      const set = went.filter((f) => isLit(f) === lit);
      if (!set.length) continue;
      const base = lit ? P.base : muted(P.base), deep = lit ? P.deep : muted(P.deep), light = lit ? P.light : muted(P.light);
      const gr = ctx.createLinearGradient(cx, cy - R, cx, cy + R);
      gr.addColorStop(0, rgba(light)); gr.addColorStop(0.45, rgba(base)); gr.addColorStop(1, rgba(deep));
      ctx.save(); ctx.translate(...lift(lit));
      // Sides: the same shape a little lower, darker, so the plateau has an edge all round.
      ctx.save(); ctx.translate(0, R * 0.007); ctx.beginPath(); for (const f of set) path(f); ctx.fillStyle = rgba(deep); ctx.fill(); ctx.restore();
      ctx.beginPath(); for (const f of set) path(f); ctx.fillStyle = gr; ctx.fill();
      // A thin, light seam between neighbours, and a bright rim on the outer edge.
      ctx.strokeStyle = rgba(light, lit ? 0.35 : 0.2); ctx.lineWidth = 0.6;
      for (const f of set) { ctx.beginPath(); path(f); ctx.stroke(); }
      ctx.restore();
    }
  }
  // The countries you've been to, in the chosen way.
  // On the tour, the years before are muted.
  function drawVisited(path, vis, which, R, cx, cy) {
    const P = accent(), flat = which === "drawn";
    if (countryStyle() === "raised") { drawRaised(path, vis, R, cx, cy, P); return; }
    for (const whole of world.features) {
      if (!vis.has(whole.properties.NAME)) continue;
      const f = litPart(whole);
      const lit = !tl?.went || tl.went.has(f.properties.NAME);
      const base = lit ? P.base : muted(P.base), deep = lit ? P.deep : muted(P.deep), light = lit ? P.light : muted(P.light), mid = lit ? P.mid : muted(P.mid);
      ctx.save();
      const countryLook = countryStyle();
      if (countryLook === "outline") {
        ctx.beginPath(); path(f);
        if (lit) { ctx.shadowColor = rgba(base); ctx.shadowBlur = 16; ctx.strokeStyle = rgba(light); ctx.lineWidth = 1.6; ctx.stroke(); ctx.shadowBlur = 0; ctx.strokeStyle = rgba(base); ctx.lineWidth = 1; ctx.stroke(); }
        else { ctx.strokeStyle = rgba(base, 0.5); ctx.lineWidth = 0.8; ctx.stroke(); }
      } else if (countryLook === "glow") {
        ctx.beginPath(); path(f);
        ctx.globalCompositeOperation = "lighter";
        ctx.shadowColor = rgba(base, lit ? 0.9 : 0.4); ctx.shadowBlur = lit ? 26 : 12;
        ctx.fillStyle = rgba(base, lit ? 0.34 : 0.16); ctx.fill();
        ctx.shadowBlur = 0; ctx.fillStyle = rgba(light, lit ? 0.16 : 0); ctx.fill();
      } else if (countryLook === "raised") {
        // Lifted off the globe towards you: a soft shadow where it was, the country above it, lit along its top.
        const [mx, my] = path.centroid(f);
        if (!Number.isFinite(mx)) { ctx.restore(); continue; }
        const k = lit ? 0.028 : 0.012, dx = (mx - cx) * k, dy = (my - cy) * k - (lit ? R * 0.006 : 0);
        ctx.beginPath(); path(f);
        ctx.fillStyle = "rgba(0,0,0,0.45)"; ctx.shadowColor = "rgba(0,0,0,0.6)"; ctx.shadowBlur = 10; ctx.fill();
        ctx.shadowBlur = 0; ctx.translate(dx, dy);
        ctx.beginPath(); path(f);
        const g = ctx.createLinearGradient(mx, my - 40, mx, my + 40);
        g.addColorStop(0, rgba(base)); g.addColorStop(1, rgba(deep));
        ctx.fillStyle = g; ctx.fill();
        ctx.strokeStyle = rgba(light, lit ? 0.9 : 0.3); ctx.lineWidth = 0.8; ctx.stroke();
      } else {
        ctx.beginPath(); path(f);
        // Strong enough to read over the imagery and over the bright city lights; the years before on the tour are a quieter clay, still clearly marked.
        const dark = which === "lights" || which === "dots";
        ctx.fillStyle = flat ? rgba(deep) : rgba(mid, lit ? (dark ? 0.72 : 0.62) : dark ? 0.5 : 0.45);
        ctx.fill();
        if (lit) { ctx.shadowColor = rgba(base); ctx.shadowBlur = 14; ctx.strokeStyle = rgba(light); ctx.lineWidth = 1.3; ctx.stroke(); }
        else { ctx.strokeStyle = rgba(base, 0.6); ctx.lineWidth = 0.8; ctx.stroke(); }
      }
      ctx.restore();
    }
  }

  // The country you're pointing at, picked out with a fine white edge.
  function drawPointed(path) {
    if (!overCountry) return;
    ctx.save(); ctx.beginPath();
    // The same part that's lit (the mainland and the pieces you went to), not every island the country has.
    for (const f of world.features) if (f.properties.NAME === overCountry.name) path(litPart(f));
    ctx.strokeStyle = "rgba(255,255,255,0.9)"; ctx.lineWidth = 1.4; ctx.stroke();
    ctx.restore();
  }

  // A route measured along the globe, so sparks move at a steady speed whatever the leg's length.
  function measure(line) {
    const legs = [];
    let total = 0;
    for (let i = 1; i < line.length; i++) {
      const d = d3.geoDistance(line[i - 1], line[i]);
      if (d > 0) { legs.push({ from: total, d, f: d3.geoInterpolate(line[i - 1], line[i]) }); total += d; }
    }
    return { total: total || 1, at: (x) => { const l = legs.find((g) => x >= g.from && x <= g.from + g.d) || legs[legs.length - 1]; return l ? l.f((x - l.from) / l.d) : null; } };
  }

  function frame(t) {
    const dt = lastT ? Math.min(64, t - lastT) : 16;
    lastT = t;
    if (!reduced()) clock = t;
    if (tl?.target && !drag) {
      // Fly towards the countries new this year, the short way round.
      const dl = ((tl.target[0] - rot[0] + 540) % 360) - 180, dp = tl.target[1] - rot[1];
      const k = reduced() ? 1 : Math.min(1, dt * (tl.trip ? 0.0022 : 0.003)); // slower, so you see it travel
      rot = [rot[0] + dl * k, rot[1] + dp * k];
      if (Math.abs(dl) < 0.05 && Math.abs(dp) < 0.05) tl.target = null;
    } else {
      // It turns slowly by itself, and starts
      // again a few seconds after you let go of it.
      if (!spin && !drag && !tl && t - still > 4000) spin = true;
      if (spin && !drag && hover < 0 && !overCountry && !reduced()) rot = [rot[0] + dt * (tl ? Math.min(0.003, SPIN_RATE[spinSpeed]) : SPIN_RATE[spinSpeed]), rot[1]];
      if (resetting && !drag) {
        const dp = homeTilt - rot[1];
        rot = [rot[0], reduced() ? homeTilt : rot[1] + dp * Math.min(1, dt * 0.004)];
        if (Math.abs(dp) < 0.05) { rot[1] = homeTilt; resetting = false; }
      }
    }
    // The reset button shows only once the globe is tipped off its axis or zoomed.
    const off = !tl && (Math.abs(rot[1] - homeTilt) > 6 || Math.abs((zoomTo ?? scale) - 1) > 0.05);
    if (off !== resetShown) { resetShown = off; $("globe-reset").hidden = !off; }
    // Zoom in and out, and move aside for the photos, gently.
    const ease = reduced() ? 1 : Math.min(1, dt * 0.0022);
    if (zoomTo != null) { scale += (zoomTo - scale) * ease; if (Math.abs(zoomTo - scale) < 0.002) { scale = zoomTo; if (!tl) zoomTo = null; } }
    shift += (shiftTo - shift) * ease;
    if (tl?.playing && t >= tl.shotNext) nextShot();
    if (tl?.playing && t >= tl.next) advance();
    draw();
    raf = requestAnimationFrame(frame);
  }

  let overCountry = null; // { name, x, y }: the country you're pointing at, when no pin is
  function tip() {
    const el = $("globe-tip"), pin = pins[hover];
    el.classList.toggle("tm-globe-tip-country", !pin?.xy && !!overCountry);
    if (!pin?.xy && overCountry && !fromList) {
      el.innerHTML = countryCard(overCountry.name);
      el.hidden = false;
      // Kept on screen: beside the pointer, and below it when there's no room above.
      const w = el.offsetWidth, h = el.offsetHeight;
      el.style.left = Math.max(w / 2 + 8, Math.min(W - w / 2 - 8, overCountry.x)) + "px";
      el.style.top = (overCountry.y - h - 24 < 8 ? overCountry.y + h + 40 : overCountry.y) + "px";
      return;
    }
    if (!pin?.xy || fromList) { el.hidden = true; return; }
    const hero = heroOf(pin.t), ph = allPhotos(pin.t).find((x) => x.src === hero);
    el.innerHTML = `${ph ? `<img src="${esc(ph.thumb || ph.src)}" alt="">` : ""}<span><strong>${esc(tripName(pin.t))}</strong><small>${esc([monthYear(when(pin.t)), `${pin.t.stops.length} ${pin.t.stops.length === 1 ? "stop" : "stops"}`].filter(Boolean).join(" · "))}</small></span>`;
    el.hidden = false;
    el.style.left = pin.xy[0] + "px"; el.style.top = pin.xy[1] + "px";
  }
  const nearest = (x, y) => {
    let best = -1, bd = 16;
    pins.forEach((pin, i) => { if (!pin.xy) return; const d = Math.hypot(pin.xy[0] - x, pin.xy[1] - y); if (d < bd) { bd = d; best = i; } });
    return best;
  };

  // A floating list of every trip on the left, newest first, each with Go to trip, and Edit where you
  // may edit it. Pointing at one lights its pin. The Photo manager comes back here.
  // It scrolls when it's longer than the screen, and you can pin trips to the top (kept on this device).
  const PIN_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17v5"/><path d="M9 3h6l-1 6 4 4v2H6v-2l4-4-1-6Z"/></svg>';
  const HIDE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M6 18 18 6"/></svg>';
  const pinned = () => { try { return JSON.parse(stored("tm-globe-pinned") || "[]"); } catch { return []; } };
  function renderTrips() {
    const top = pinned();
    const list = trips.filter(inScope).sort((a, b) => (top.includes(b.id) - top.includes(a.id)) || (top.includes(a.id) && top.indexOf(a.id) - top.indexOf(b.id)) || when(b).localeCompare(when(a)));
    $("globe-saved").hidden = !K.me;
    $("globe-trips").style.setProperty("--gt-c", rgba(accent().base));
    $("globe-trips").style.setProperty("--ui-accent", rgba(accent().base)); // the Go buttons, pins and hides too
    $("globe-trips").innerHTML = `<div class="tm-globe-trips-head">${hasShared() ? `<div class="ui-segmented tm-globe-scope" role="tablist" aria-label="Whose trips">${[["mine", "My trips"], ["shared", "Shared with me"]].map(([k, l]) => `<button type="button" role="tab" data-gt-scope="${k}" aria-selected="${scopeNow() === k}">${l}</button>`).join("")}</div>` : `<h2 class="ui-headline">Your trips</h2>`}${K.me ? `<button class="ui-button tm-pill tm-pill-quiet tm-globe-new-trip" data-gt-new title="New trip  N"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg><span>New trip</span></button><button class="ui-button tm-pill tm-pill-quiet" data-gt-saved title="Saved  W"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12v18l-6-4.5L6 21z"/></svg><span>Saved</span></button>` : ""}</div><ul>${list.map((t) => {
      const src = heroOf(t), ph = src && allPhotos(t).find((p) => p.src === src), hero = ph?.thumb || src, n = t.stops.length;
      const off = hiddenTrips.has(t.id);
      const pinnedOn = top.includes(t.id);
      return `<li class="tm-globe-trip${off ? " is-hidden" : ""}${pinnedOn ? " is-pinned" : ""}" data-gt="${esc(t.id)}" title="${esc([tripName(t), monthYear(when(t)), `${n} ${n === 1 ? "stop" : "stops"}`].filter(Boolean).join(" · "))}">
        <button class="tm-globe-trip-thumb" data-gt-pin="${esc(t.id)}" aria-pressed="${pinnedOn}" aria-label="${pinnedOn ? "Unpin" : "Pin"} ${esc(t.title)}" title="${pinnedOn ? "Unpin from the top" : "Pin to the top"}">${hero ? `<img src="${esc(hero)}" alt="" loading="lazy">` : `<span class="tm-globe-trip-ph" aria-hidden="true"></span>`}<span class="tm-globe-trip-pinmark" aria-hidden="true">${PIN_ICON}</span></button>
        <span class="tm-globe-trip-name">${!t.manage && t.owner && t.ownerName ? `<span class="tm-globe-trip-who">${esc(t.ownerName)}'s trip</span>` : ""}<strong>${tripYearTag(tripStartYear(t)) ? `<span class="tm-trip-year">${esc(tripYearTag(tripStartYear(t)))}</span> ` : ""}${esc(tripBareName(t.title))}</strong><small>${esc([monthYear(when(t)), `${n} ${n === 1 ? "stop" : "stops"}`].filter(Boolean).join(" · "))}</small></span>
        <button class="tm-globe-trip-pin tm-globe-trip-hide" data-gt-hide="${esc(t.id)}" aria-pressed="${off}" aria-label="${off ? "Show" : "Hide"} ${esc(t.title)} on the globe" title="${off ? "Show on the globe" : "Hide from the globe"}">${HIDE_ICON}</button>
        ${!own(t) ? `<button class="ui-button tm-pill tm-pill-quiet tm-globe-was" data-gt-on="${esc(t.id)}" title="Put it on your own globe: its countries count as yours">I was on this trip</button>` : !t.manage && t.owner ? `<button class="ui-button tm-pill tm-pill-quiet tm-globe-was" data-gt-off="${esc(t.id)}" title="Take it off your globe, back to Shared with me">Not my trip</button>` : ""}
        <span class="tm-globe-trip-go">${t.access === "edit" ? `<button class="ui-button tm-pill tm-pill-quiet" data-gt-edit="${esc(t.id)}" aria-label="Edit ${esc(t.title)}">Edit</button>` : ""}<button class="ui-button tm-pill" data-gt-go="${esc(t.id)}" aria-label="Go to ${esc(t.title)}">Go</button></span>
      </li>`;
    }).join("")}</ul>${list.length ? "" : `<p class="tm-globe-trips-empty">${scopeNow() === "shared" ? "Nobody has shared a trip with you yet." : "No trips of your own yet."}</p>`}`;
  }
  function summary() {
    const n = visited().size, t = (tl ? pins.filter(pinOn) : pins).length; // Trips off still counts them
    $("globe-count").textContent = scopeNow() === "shared" ? `${t} ${t === 1 ? "trip" : "trips"} shared with you`
      : [tl ? `By ${tl.year}` : "", `${t} ${t === 1 ? "trip" : "trips"}`, n ? `${n} ${n === 1 ? "country" : "countries"}` : ""].filter(Boolean).join(" · ");
    $("globe-edit").hidden = !shade || !travels();
    // Someone who only views other people's trips has no travels of their own here: no stats box and
    // no Your travels by year, so a viewer's home page doesn't say "0 countries".
    $("globe-play").hidden = !travels();
    renderStats();
  }

  // ---- Your travel stats: countries against the UN's 193, how much of the world's land they cover,
  // continents, and how far your trips went. A floating box at the bottom right that floats up while Countries visited
  // is on and back down when it's off. On the tour it counts up year by year: the totals by the end of that year,
  // with what the year added.
  const F = window.TM_WORLD || { UN: new Set(), continentOf: {}, continents: [] };
  let areaOf = new Map(), centreOf = new Map(), totalLand = 1, shown = null, tween = 0;
  // Land areas from the world's shapes (as a share of all land, so the units don't matter; the shapes are simplified,
  // so it's close rather than exact).
  function measureLand() {
    areaOf = new Map(); totalLand = 0;
    for (const f of world.features) { const a = d3.geoArea(f); areaOf.set(f.properties.NAME, (areaOf.get(f.properties.NAME) || 0) + a); totalLand += a; }
    totalLand = totalLand || 1;
    // Each country's middle, for the distance from home: the middle of its biggest piece of land, so France is
    // measured from France and not from somewhere between it and French Guiana.
    centreOf = new Map();
    for (const f of world.features) {
      const g = f.geometry || {}, parts = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
      let best = null, ba = -1;
      for (const c of parts) {
        // A piece wound the other way round reads as the rest of the world: turn it round.
        let poly = { type: "Polygon", coordinates: c }, a = d3.geoArea(poly);
        if (a > TAU) { poly = { type: "Polygon", coordinates: c.map((ring) => [...ring].reverse()) }; a = d3.geoArea(poly); }
        if (a > ba) { ba = a; best = poly; }
      }
      const n = f.properties.NAME, was = centreOf.get(n);
      if (best && (!was || ba > was.a)) centreOf.set(n, { a: ba, at: d3.geoCentroid(best) });
    }
  }

  // ---- Home, by year. Saved with your
  // countries as home: { "2015": "United Kingdom", "2021": "Australia" }, each the place you lived from that year on.
  // A country you ticked by hand, in a year none of your trips went there, counts as one trip there and back from
  // where you lived that year: by car when it's under CAR_KM away (middle to middle), flying when it's further.
  const CAR_KM = 1000;
  const homeList = () => Object.entries(saved.home || {}).map(([y, n]) => [+y, n]).filter(([y, n]) => y && n).sort((a, b) => a[0] - b[0]);
  // Where you lived in a year: the last move on or before it; before your first, the first (you had to live
  // somewhere); with no year, where you live now.
  function homeIn(year) {
    const l = homeList();
    if (!l.length) return null;
    if (year == null) return l[l.length - 1][1];
    let h = l[0][1];
    for (const [y, n] of l) if (y <= year) h = n;
    return h;
  }
  // The guessed trips by the end of a year (or all of them): { n, y, home, by, km, co2 }, km there and back.
  function guessed(year) {
    const out = [];
    if (!homeList().length) return out;
    for (const n of allVisited()) {
      // Typed years are the years no trip of yours went there; a country ticked by hand with no year at all counts
      // once, in the totals only.
      const typed = yearList(saved.years?.[n]).filter((y) => !autoYears.get(n)?.has(y));
      const ys = typed.length ? typed : autoYears.get(n)?.size ? [] : [null];
      for (const y of ys) {
        if (year != null && (y == null || y > year)) continue;
        const home = homeIn(y), a = centreOf.get(home)?.at, b = centreOf.get(n)?.at;
        if (!home || home === n || !a || !b) continue;
        const one = d3.geoDistance(a, b) * 6371, by = one < CAR_KM ? "car" : "flight";
        out.push({ n, y, home, by, km: 2 * one, co2: 2 * one * (by === "flight" ? (F.flightCo2?.(one) ?? 0) : (F.co2?.car ?? 0)) });
      }
    }
    return out.sort((p, q) => (q.y || 9999) - (p.y || 9999) || p.n.localeCompare(q.n));
  }
  // How far a trip went by each way of travelling, and roughly what that put out in CO2: along its drawn routes (the
  // roads, railways and flight arcs, journey home and side trips there and back included), or stop to stop in a
  // straight line where a trip has no routes.
  const MODE_OF = { road: "car", boat: "ferry" };
  function travelOf(t) {
    const modes = {};
    let co2 = 0;
    const add = (by, km) => {
      if (!(km > 0)) return;
      const m = MODE_OF[by] || by || "other";
      modes[m] = (modes[m] || 0) + km;
      co2 += km * (m === "flight" ? (F.flightCo2?.(km) ?? 0) : (F.co2?.[m] ?? 0));
    };
    const len = (path) => (path || []).reduce((a, p, k) => a + (k ? d3.geoDistance([path[k - 1][1], path[k - 1][0]], [p[1], p[0]]) * 6371 : 0), 0);
    if (t.routes?.length) {
      t.routes.forEach((r, i) => {
        for (const l of r?.legs || []) add(l.by, len(l.path));
        const s = t.stops[i];
        for (const [to, x] of Object.entries(r?.side || {})) if (!(s?.sideTrips || []).find((y) => y.to === to)?.hidden) add(x.by || "campervan", 2 * len(x.path));
      });
    } else {
      let prev = t.start;
      for (const s of t.stops) {
        if (prev && s.arrive && Number.isFinite(prev.lat) && Number.isFinite(s.lat)) add(s.arrive.legs?.[0]?.by || s.arrive.by, len([[prev.lat, prev.lng], [s.lat, s.lng]]));
        if (Number.isFinite(s.lat)) prev = s;
      }
    }
    return { modes, co2, km: Object.values(modes).reduce((a, k) => a + k, 0) };
  }
  // The stats by the end of a year (or all of them, with no year).
  function statsBy(year) {
    let v = allVisited();
    if (year != null) v = new Set([...v].filter((n) => { const y = yearOf(n); return y && y <= year; }));
    // Pins are already only your own globe's trips (My trips or Shared with me).
    const from = pins.filter((p) => year == null || (tripYear(p.t) || 0) <= year);
    const modes = {}, guess = guessed(year);
    for (const p of from) for (const [m, k] of Object.entries(p.modes)) modes[m] = (modes[m] || 0) + k;
    for (const g of guess) modes[g.by] = (modes[g.by] || 0) + g.km;
    return {
      people: Math.min(1, [...v].reduce((a, n) => a + (F.people?.[n] || 0), 0) / (F.worldPeople || 1)),
      co2: from.reduce((a, p) => a + p.co2, 0) + guess.reduce((a, g) => a + g.co2, 0),
      guess,
      modes,
      un: [...v].filter((n) => F.UN.has(n)).length,
      land: [...v].reduce((a, n) => a + (areaOf.get(n) || 0), 0) / totalLand,
      cont: new Set([...v].map((n) => F.continentOf[n]).filter(Boolean)).size,
      km: from.reduce((a, p) => a + p.km, 0) + guess.reduce((a, g) => a + g.km, 0),
      all: v.size,
    };
  }
  const pct = (x) => { const p = x * 100; return p > 0 && p < 1 ? p.toFixed(1) + "%" : Math.round(p) + "%"; };
  const co2Text = (kg) => (kg >= 1000 ? `${(kg / 1000).toFixed(kg >= 100000 ? 0 : 1)} t` : `${Math.round(kg / 10) * 10} kg`);
  const MODE_NAME = { flight: "Flying", campervan: "Campervan", car: "Car", ev: "Electric car", bus: "Bus", train: "Train", ferry: "Ferry", walk: "Walking", other: "Other" };
  // How far by each way of travelling: a thin bar with a key, biggest first.
  const modesHtml = (s) => {
    const list = Object.entries(s.modes).filter(([, k]) => k >= 1).sort((a, b) => b[1] - a[1]), total = s.km || 1;
    if (!list.length) return "";
    return `<div class="tm-globe-modes"><div class="tm-globe-modes-bar">${list.map(([m, k]) => `<span class="by-${m}" style="flex-grow:${(k / total).toFixed(4)}"></span>`).join("")}</div>
      <ul>${list.map(([m, k]) => `<li><i class="by-${m}"></i>${esc(MODE_NAME[m] || m)} <span>${kmText(k)}</span></li>`).join("")}</ul></div>`;
  };
  const kmText = (k) => (k >= 10000 ? Math.round(k / 1000).toLocaleString("en-GB") + ",000" : Math.round(k).toLocaleString("en-GB")) + " km";
  function renderStats() {
    const box = $("globe-stats");
    if (!box || !world) return;
    // No trips of your own: the box asks you to start some instead, or, on a shared code (which only
    // views), says how to get your own account.
    const cta = !hasOwn() && !!K.me && !tl && !editing;
    box.classList.toggle("cta", cta);
    if (cta) {
      box.classList.add("on");
      shown = null;
      $("globe-stats-head").textContent = "Your own travels";
      $("globe-stats-body").innerHTML = K.me.shared
        ? `<div class="tm-globe-cta"><p>This code is shared, so it can only view these trips. To make your own, ask whoever shared it to add you by email. You'll get your own account.</p></div>`
        : `<div class="tm-globe-cta"><p>Make a trip from your photos, and your globe fills in the countries you've been to and how far you've travelled.</p><button class="ui-button ui-button--primary tm-globe-cta-go" data-gt-new><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Make your first trip</button></div>`;
      $("globe-stats-modes").innerHTML = "";
      return;
    }
    const on = travels() && (!!tl || (shade && !editing && allVisited().size > 0));
    box.classList.toggle("on", on);
    box.classList.toggle("touring", !!tl);
    if (!on) { shown = null; if (!$("globe-home").hidden) closeHome(); return; }
    const now = statsBy(tl ? tl.year : null), was = tl && tl.scenes[tl.i]?.kind !== "end" ? statsBy(tl.year - 1) : null; // the ending shows the totals alone
    const from = shown || (was || now), to = now;
    shown = to;
    $("globe-stats-head").textContent = tl && tl.scenes[tl.i]?.kind !== "end" ? `By the end of ${tl.year}` : "Your travels on Earth - so far";
    // The change on the year before; "no change" when it rounds to nothing.
    const plus = (a, b, f) => {
      if (!was) return "";
      const d = a > b ? f(a - b) : "";
      return /[1-9]/.test(String(d)) ? `<span class="tm-globe-stat-up">+${d}</span>` : `<span class="tm-globe-stat-same">no change</span>`;
    };
    // Your first country: the country with the earliest
    // year, leaving out where you lived then (Home country) so it's the first time away. Two in one year are both named.
    const first = firstCountry(tl ? tl.year : null);
    const firstRow = first ? [[String(first.year), `first country: ${esc(first.names.join(" and "))}`, `first: ${esc(first.names[0])}${first.names.length > 1 ? " +" + (first.names.length - 1) : ""}`, ""]] : [];
    const rows = (s) => [
      ...firstRow,
      // Each with a long label, and a short one for a phone.
      [`${pct(s.un / 193)}`, `of the UN's 193 countries <small>(${s.un})</small>`, "UN countries", plus(to.un, was?.un, (d) => d)],
      [pct(s.land), "of the world's land", "of the land", plus(to.land, was?.land, (d) => pct(d))],
      [pct(s.people), "of the world's people", "of people", plus(to.people, was?.people, (d) => pct(d))],
      [`${s.cont} of 7`, "continents", "continents", plus(to.cont, was?.cont, (d) => d)],
      [kmText(s.km), "travelled", "travelled", plus(to.km, was?.km, (d) => kmText(d))],
      // Pointing at it (or K) opens your home country, which the rough CO2 of countries ticked by hand comes from.
      [co2Text(s.co2), "CO<sub>2</sub>e, roughly", "CO<sub>2</sub>e", plus(to.co2, was?.co2, (d) => co2Text(d)), " tm-globe-stat-co2"],
    ].map(([v, l, sh, up, cls = ""]) => `<div class="tm-globe-stat${cls}"${cls ? ` title="Your home country, and how this is worked out  K"` : ""}><strong>${v}</strong><span class="tm-globe-stat-l">${l}</span><span class="tm-globe-stat-s">${sh}</span>${up || "<span></span>"}</div>`).join("");
    // Count up from what was showing to the new totals.
    cancelAnimationFrame(tween);
    const t0 = performance.now(), long = reduced() || !tl ? 0 : 1200;
    const mix = (k) => ({ un: Math.round(from.un + (to.un - from.un) * k), land: from.land + (to.land - from.land) * k, people: from.people + (to.people - from.people) * k,
      cont: Math.round(from.cont + (to.cont - from.cont) * k), km: from.km + (to.km - from.km) * k, co2: from.co2 + (to.co2 - from.co2) * k, modes: to.modes });
    const tick = (t) => {
      const k = long ? Math.min(1, (t - t0) / long) : 1, e = 1 - Math.pow(1 - k, 3);
      const s = mix(e);
      $("globe-stats-body").innerHTML = rows(s);
      $("globe-stats-modes").innerHTML = modesHtml(s);
      if (k < 1) tween = requestAnimationFrame(tick);
    };
    tick(t0);
    $("globe").style.setProperty("--tm-stats-h", box.offsetHeight + "px");
    if (!$("globe-home").hidden) renderHome();
  }

  // The earliest year any country was visited, by the end of a year (or ever), not counting home then: { year, names }.
  function firstCountry(byYear) {
    let year = Infinity, names = [];
    for (const n of allVisited()) {
      for (const y of yearsOf(n)) {
        if (byYear != null && y > byYear) break;
        if (n === homeIn(y)) continue;
        if (y < year) { year = y; names = [n]; } else if (y === year && !names.includes(n)) names.push(n);
        break;
      }
    }
    return names.length ? { year, names: names.sort() } : null;
  }

  // Your home country, by year: a small panel over the travel stats. Pointing at the CO2 opens it and leaving closes
  // it again; K, a tap or ⌘K keeps it open until Done.
  let homeHeld = false, homeTimer = 0;
  function renderHome() {
    const l = homeList(), now = new Date().getFullYear(), first = Math.min(now, ...[...allVisited()].flatMap(yearsOf));
    const opts = (sel) => `<option value="">${sel ? "No home (take this off)" : "Choose a country"}</option>` + names.map((n) => `<option${n === sel ? " selected" : ""}>${esc(n)}</option>`).join("");
    const rows = (l.length ? l : [[first, ""]]).map(([y, n], i) =>
      `<div class="tm-home-row"><label>From <input class="tm-globe-ysel" type="number" inputmode="numeric" min="1900" max="${now}" value="${y}" data-home-year="${i}" aria-label="Lived there from"></label><select class="tm-home-pick" data-home-country="${i}" aria-label="Home country from ${y}">${opts(n)}</select></div>`).join("");
    const g = guessed(tl ? tl.year : null);
    const sum = (by) => g.filter((x) => x.by === by).reduce((a, x) => a + x.km, 0);
    const parts = [sum("car") && `${kmText(sum("car"))} by car`, sum("flight") && `${kmText(sum("flight"))} flying`].filter(Boolean);
    const list = g.length ? `<p class="tm-home-sum">${g.length} ${g.length === 1 ? "trip" : "trips"} from home added: ${parts.join(" and ")}, about ${co2Text(g.reduce((a, x) => a + x.co2, 0))} CO<sub>2</sub>e.</p>
      <ul class="tm-home-guess">${g.map((x) => `<li><span>${esc(x.n)}${x.y ? ` <small>${x.y}</small>` : ""}</span><span>${x.by === "car" ? "Car" : "Flight"} ${kmText(x.km)}</span></li>`).join("")}</ul>`
      : `<p class="tm-home-sum">${l.length ? "Every country you ticked by hand is already counted by a trip." : "Set where you lived to count the countries you ticked by hand."}</p>`;
    $("globe-home").innerHTML = `<div class="tm-globe-sheet-head"><span class="ui-headline">Home country</span><button class="ui-button ui-button--text" data-home-done>Done</button></div>
      <p class="ui-footnote ui-secondary">Where you lived, and from which year. A country you ticked by hand, in a year none of your trips went there, counts as a trip there and back from home: by car if it's under ${kmText(CAR_KM)} away, flying if it's further.</p>
      ${rows}${l.length ? `<button class="ui-button ui-button--text tm-home-add" data-home-add>Add a move</button>` : ""}${list}`;
  }
  function openHome(held) {
    clearTimeout(homeTimer);
    if (held) homeHeld = true;
    if (!$("globe-home").hidden) return;
    renderHome();
    $("globe-home").hidden = false;
    if (held) $("globe-home").querySelector("select")?.focus({ preventScroll: true });
  }
  function closeHome() { clearTimeout(homeTimer); homeHeld = false; $("globe-home").hidden = true; }
  // A year or country changed: rebuild home from the rows as they stand.
  function readHome(extra) {
    const home = {};
    for (const sel of $("globe-home").querySelectorAll("[data-home-country]")) {
      const y = parseInt($("globe-home").querySelector(`[data-home-year="${sel.dataset.homeCountry}"]`)?.value, 10);
      if (sel.value && y >= 1900 && y <= 2100) home[y] = sel.value;
    }
    if (extra) home[extra[0]] = home[extra[0]] || extra[1];
    saved = { ...saved, home };
    save(); renderStats(); renderHome();
  }

  // Edit countries works two ways round: by country (tick it, then its years) or by year (pick a
  // year, then tick the countries you went to that year).
  let mode = "country", pickYear = new Date().getFullYear();
  const HELP = {
    country: "Ticked from where your photos were taken. Tick any others you've been to, or untick one to leave it out. Under each, the years you went: your trips fill them in, and you can add or take off years to change your timeline.",
    year: "Pick a year, then tick every country you went to that year. Your trips tick them for you; untick one to take that year off it.",
  };
  function renderCountries() {
    $("globe-help").textContent = HELP[mode];
    $("globe-yearpick").hidden = mode !== "year";
    for (const b of $("globe-mode").children) b.setAttribute("aria-selected", String(b.dataset.mode === mode));
    if (mode === "year") return renderYear();
    const q = $("globe-q").value.toLowerCase().trim(), vis = visited();
    const list = names.filter((n) => !q || n.toLowerCase().includes(q));
    // Ticked ones first, so you see what's counted; then the rest, A to Z.
    list.sort((a, b) => (vis.has(b) - vis.has(a)) || a.localeCompare(b));
    $("globe-list").innerHTML = list.map((n) => {
      // Ticked: every year you went, under the name, to change as text ("2014, 2019, 2024").
      const on = vis.has(n);
      const years = on ? `<input class="tm-country-years" type="text" autocomplete="off" spellcheck="false" data-year="${esc(n)}" value="${esc(yearsOf(n).join(", "))}" placeholder="Years you went, like 2019, 2024" aria-label="Years you went to ${esc(n)}">` : "";
      return `<div class="tm-country-row"><label class="tm-country"><input type="checkbox" data-country="${esc(n)}"${on ? " checked" : ""}><span>${esc(n)}</span>${auto.has(n) ? "<small>From your photos</small>" : ""}</label>${years}</div>`;
    }).join("") || '<p class="tm-note">No country by that name.</p>';
  }

  // One year: every country, those you went to that year ticked first, each with the other years you went.
  function renderYear() {
    const now = new Date().getFullYear(), y = pickYear;
    $("globe-ysel").max = now; $("globe-ysel").value = y;
    $("globe-yprev").disabled = y <= 1900; $("globe-ynext").disabled = y >= now;
    const q = $("globe-q").value.toLowerCase().trim(), vis = visited();
    const went = (n) => vis.has(n) && yearsOf(n).includes(y);
    const list = names.filter((n) => !q || n.toLowerCase().includes(q));
    list.sort((a, b) => (went(b) - went(a)) || a.localeCompare(b));
    $("globe-list").innerHTML = list.map((n) => {
      const other = vis.has(n) ? yearsOf(n).filter((v) => v !== y) : [];
      return `<div class="tm-country-row"><label class="tm-country"><input type="checkbox" data-went="${esc(n)}"${went(n) ? " checked" : ""}><span>${esc(n)}</span>${other.length ? `<small>${esc(other.join(", "))}</small>` : ""}</label></div>`;
    }).join("") || '<p class="tm-note">No country by that name.</p>';
  }
  function setVisited(n, on) {
    const add = new Set(saved.add), remove = new Set(saved.remove);
    if (on) { remove.delete(n); if (!auto.has(n)) add.add(n); }
    else { add.delete(n); if (auto.has(n)) remove.add(n); }
    saved = { ...saved, add: [...add].sort(), remove: [...remove].sort() };
  }
  // Ticking a country for a year counts the country as visited and adds the year; unticking takes just that year off
  // (a trip's year is skipped, a typed one dropped), and the country stays ticked.
  function setWent(n, y, on) {
    const years = { ...(saved.years || {}) }, skip = { ...(saved.skip || {}) };
    const typed = new Set(yearList(years[n])), off = new Set(yearList(skip[n])), fromTrips = autoYears.get(n)?.has(y);
    if (on) { if (!allVisited().has(n)) setVisited(n, true); if (fromTrips) off.delete(y); else typed.add(y); }
    else if (fromTrips) off.add(y); else typed.delete(y);
    const put = (m, set) => { if (set.size) m[n] = [...set].sort((a, b) => a - b); else delete m[n]; };
    put(years, typed); put(skip, off);
    saved = { ...saved, years, skip };
  }

  async function open() {
    const el = $("globe");
    el.hidden = false;
    canvas = $("globe-canvas"); ctx = canvas.getContext("2d");
    layout();
    if (!world) {
      world = await loadGeo("world");
      // d3 reads ring order the other way round from most GeoJSON: a country that comes out bigger than half the
      // world is wound backwards, so turn its rings round (on a copy; the flat map uses the original).
      world = { ...world, features: world.features.map((f) => {
        const g = structuredClone(f);
        if (d3.geoArea(g) > TAU) {
          const flip = (poly) => poly.map((ring) => [...ring].reverse());
          g.geometry.coordinates = g.geometry.type === "Polygon" ? flip(g.geometry.coordinates) : g.geometry.coordinates.map(flip);
        }
        return g;
      }) };
      for (const f of world.features) f.bbox = d3.geoBounds(f);
      names = [...new Set(world.features.map((f) => f.properties.NAME))].sort((a, b) => a.localeCompare(b));
      measureLand();
    }
    if (look !== "drawn") earth.load();
    lookButton();
    await loadSaved();
    build();
    const here = pins.find((x) => x.t === K.trip) || pins[0];
    // Upright, a little north of the equator, turned to the trip. The reset button brings it back here.
    homeTilt = -15; resetting = false;
    rot = [here ? -here.at[0] : 0, homeTilt];
    scale = 1; zoomTo = null; shift = shiftTo = 0; spin = true; hover = -1; lastT = 0;
    cancelAnimationFrame(raf); raf = requestAnimationFrame(frame);
    // The globe is the home page, so it has no Close: focus starts on the trip list.
    $("globe-trips").querySelector("button, a")?.focus({ preventScroll: true });
  }
  // The pins for the globe shown (My trips or Shared with me), your countries, the count and the list.
  function build() {
    pins = trips.filter(inScope).map((t, i) => {
      const line = t.stops.filter((s) => Number.isFinite(s.lat)).map((s) => [s.lng, s.lat]);
      const along = measure(line);
      return { t, at: middle(t), line, stops: line, along, ...travelOf(t), sparks: Math.max(1, Math.min(6, Math.round(along.total * 4))), phase: (i * 0.618) % 1 };
    }).filter((x) => x.at);
    workOutAuto();
    hover = -1;
    summary();
    renderTrips();
  }
  function close() {
    $("globe").hidden = true; cancelAnimationFrame(raf); setEditing(false); stopTimeline();
  }

  // ---- Your travels by year. The years run from your
  // first country to this year; each year lights up every country you went to that year, says which were your first time, and flies the globe to them. The countries
  // you'd been to before stay shaded, without the glow. Countries with no year aren't on it.
  //
  // The tour takes each trip of a year in turn, slowly, with hero photos fading in and out beside the globe. So it is a list of scenes, not years: each year opens with its countries,
  // then each of its trips in turn (the globe zooms to the trip and its best photos fade in and out on the side), and in
  // a year with no trip it runs quickly through the countries and lingers on the ones you went to for the first time.
  const PAUSE = '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>';
  const PLAY = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>';
  // How long each kind of scene stays, in ms.
  const LONG = { empty: 600, year: 3600, quiet: 2600, country: 3600, photo: 3400, tripMin: 9000, tripMax: 20000, tripBare: 6000, end: 10000 };
  const SHOTS = 6; // photos per trip at most
  function allVisited() { const keep = tl; tl = null; const v = visited(); tl = keep; return v; }

  // A trip's best photos for the tour: its hero first, then the best of each stop in the order you went, so the photos
  // walk through the trip. Each with the stop's name for a caption.
  function tourShots(t) {
    const rank = (p) => p?.best ?? p?.score ?? -1, lead = (p) => (p?.pano ? -0.5 : rank(p));
    const hero = heroOf(t), out = [], used = new Set();
    const add = (p, where) => { if (p && !used.has(p.src)) { used.add(p.src); out.push({ p, where }); } };
    const stopOf = (p) => t.stops.find((s) => (s.photos || []).includes(p));
    const all = allPhotos(t), h = all.find((p) => p.src === hero);
    if (h) add(h, stopOf(h)?.name || "");
    const per = t.stops.map((s) => ({ s, p: (s.photos || []).filter((p) => !p.hidden).reduce((a, p) => (lead(p) > lead(a) ? p : a), null) })).filter((x) => x.p);
    // More stops than room: keep the best-scoring stops' photos, still in the order you went.
    const room = SHOTS - out.length;
    const keep = per.length > room ? new Set([...per].sort((a, b) => rank(b.p) - rank(a.p)).slice(0, room)) : new Set(per);
    for (const x of per) if (keep.has(x)) add(x.p, x.s.name || "");
    return out;
  }
  // The countries a trip's stops are in.
  function tripCountries(t) {
    const out = new Set();
    for (const s of t.stops) if (!s.layover && Number.isFinite(s.lat) && Number.isFinite(s.lng)) { const n = countryAt([s.lng, s.lat]); if (n) out.add(n); }
    return [...out];
  }
  // How far in to zoom so a spread of this many radians fills the middle of the screen.
  const zoomFor = (spread) => Math.max(1, Math.min(3.2, 0.62 / Math.max(0.05, Math.sin(Math.min(1.2, spread + 0.06)))));

  // Every scene of the tour, in order.
  function buildScenes(from, to) {
    const all = allVisited(), out = [];
    for (let y = from; y <= to; y++) {
      const went = [...all].filter((n) => yearsOf(n).includes(y)).sort((a, b) => a.localeCompare(b));
      const fresh = went.filter((n) => yearOf(n) === y);
      const ts = pins.filter((p) => tripYear(p.t) === y).sort((a, b) => String(when(a.t)).localeCompare(String(when(b.t))));
      // A year with nothing but one first time goes straight to that country; otherwise the year opens with its countries.
      if (ts.length || went.length !== 1 || fresh.length !== 1) out.push({ kind: "year", year: y, went, fresh, trips: ts });
      ts.forEach((pin, i) => {
        const shots = tourShots(pin.t), where = tripCountries(pin.t);
        // Zoom to where most of the trip was, so a long flight out (one far stop) doesn't keep it zoomed out.
        const ds = pin.stops.map((s) => d3.geoDistance(pin.at, s)).sort((a, b) => a - b), spread = ds[Math.floor(ds.length * 0.75)] || 0;
        out.push({ kind: "trip", year: y, pin, shots, where, fresh: where.filter((n) => fresh.includes(n)), n: i + 1, of: ts.length, zoom: zoomFor(spread),
          long: shots.length ? Math.max(LONG.tripMin, Math.min(LONG.tripMax, 2200 + shots.length * LONG.photo)) : LONG.tripBare });
      });
      // A first time that none of the year's trips covers (a country ticked by hand) gets its own moment.
      const covered = new Set(out.filter((s) => s.kind === "trip" && s.year === y).flatMap((s) => s.where));
      for (const n of fresh) if (!covered.has(n)) out.push({ kind: "country", year: y, name: n, went });
    }
    // The ending: the whole world turning, every country you've been
    // to lit, the totals, and then back to the globe as it was.
    out.push({ kind: "end", year: to });
    return out;
  }

  const tourYears = () => [...allVisited()].flatMap(yearsOf).concat(pins.map((p) => tripYear(p.t))).filter(Boolean);
  function startTimeline(start) {
    const ys = tourYears();
    if (!ys.length) { $("globe-new").textContent = ""; return; }
    setEditing(false);
    if (!shade) { shade = true; summary(); }
    const to = Math.max(new Date().getFullYear(), ...ys), from = Math.max(Math.min(...ys), Math.min(to, start || -Infinity));
    tl = { from, to, year: from, scenes: buildScenes(from, to), i: -1, playing: true, next: 0, left: 0, target: null, went: null, trip: null, shots: [], shot: 0, shotNext: 0 };
    const r = $("globe-range");
    r.min = from; r.max = to; r.step = 1;
    $("globe-time").hidden = false;
    $("globe").classList.add("touring"); // the trip list fades away while the tour plays
    $("globe-play").setAttribute("aria-pressed", "true");
    spin = true;
    go(0);
  }
  function stopTimeline() {
    tl = null;
    zoomTo = 1;
    showShot(null);
    $("globe-time").hidden = true;
    $("globe").classList.remove("touring");
    $("globe-play").setAttribute("aria-pressed", "false");
    if (canvas && !$("globe").hidden) summary();
  }
  // Show scene i.
  function go(i) {
    if (!tl) return;
    i = Math.max(0, Math.min(tl.scenes.length - 1, i));
    const sc = tl.scenes[i], now = performance.now();
    tl.i = i; tl.year = sc.year; tl.trip = null; tl.shots = [];
    $("globe-year").textContent = sc.year;
    $("globe-range").value = sc.year;
    const cap = $("globe-new");
    let at = null, zoom = 1, long = LONG.empty;
    if (sc.kind === "year") {
      tl.went = new Set(sc.went);
      const names = sc.went.map((n) => (sc.fresh.includes(n) ? `<b>${esc(n)}</b>` : esc(n))).join(", ");
      const trips = sc.trips.length ? `${sc.trips.length} ${sc.trips.length === 1 ? "trip" : "trips"}` : "";
      cap.innerHTML = sc.went.length || trips
        ? `<span>${names || esc(sc.trips.map((p) => tripName(p.t)).join(" · "))}</span>${trips ? `<small>${trips}</small>` : ""}`
        : "";
      const shapes = world.features.filter((f) => tl.went.has(f.properties.NAME));
      at = shapes.length ? d3.geoCentroid({ type: "FeatureCollection", features: shapes }) : sc.trips[0]?.at;
      long = sc.went.length || sc.trips.length ? (sc.trips.length ? LONG.year : LONG.quiet) : LONG.empty;
      showShot(null);
    } else if (sc.kind === "trip") {
      const t = sc.pin.t;
      tl.trip = t; tl.went = new Set(sc.where);
      // First times are picked out in the list of countries.
      const where = sc.where.map((n) => (sc.fresh.includes(n) ? `<b>${esc(n)}</b>` : esc(n))).join(", ");
      const bits = [sc.of > 1 ? `Trip ${sc.n} of ${sc.of}` : "", monthYear(when(t)), `${t.stops.length} ${t.stops.length === 1 ? "stop" : "stops"}`].filter(Boolean).map(esc);
      cap.innerHTML = `<strong>${esc(tripName(t))}</strong><small>${[...bits, where].filter(Boolean).join(" · ")}</small>`;
      at = sc.pin.at; zoom = sc.zoom; long = sc.long;
      tl.shots = sc.shots; tl.shot = 0;
      showShot(sc.shots[0]);
      tl.shotNext = now + LONG.photo + 800;
      for (const s of sc.shots.slice(1, 3)) new Image().src = s.p.src;
    } else if (sc.kind === "end") {
      tl.went = null;
      $("globe-year").textContent = tl.from === tl.to ? String(tl.to) : `${tl.from} to ${tl.to}`;
      const n = allVisited().size, t = pins.length;
      cap.innerHTML = `<strong>Your travels so far</strong><small>${[n ? `${n} ${n === 1 ? "country" : "countries"}` : "", `${t} ${t === 1 ? "trip" : "trips"}`].filter(Boolean).join(" · ")}</small>`;
      zoom = 0.92; long = LONG.end;
      tl.target = null; spin = true;
      showShot(null);
    } else {
      tl.went = new Set([sc.name]);
      cap.innerHTML = `<strong>${esc(sc.name)}</strong>`;
      const f = world.features.filter((x) => x.properties.NAME === sc.name);
      if (f.length) {
        const fc = { type: "FeatureCollection", features: f };
        at = d3.geoCentroid(fc);
        const [[x0, y0], [x1, y1]] = d3.geoBounds(fc);
        zoom = Math.min(2.4, zoomFor(Math.min(1, d3.geoDistance([x0, y0], [x1, y1]) / 2))); // a small country, with its neighbours round it
      }
      long = LONG.country;
      showShot(null);
    }
    if (at) tl.target = [-at[0], -Math.max(-45, Math.min(45, at[1]))];
    zoomTo = zoom;
    $("globe").style.setProperty("--tm-time-h", $("globe-time").offsetHeight + "px"); // the phone's stats sit above it
    tl.next = now + long;
    tl.left = long;
    summary();
  }
  // The scene after this one, or the end of the tour.
  function advance() {
    if (!tl) return;
    if (tl.i >= tl.scenes.length - 1) { stopTimeline(); return; }
    go(tl.i + 1);
  }
  // Back and Next skip a whole scene; Back from part way through a scene starts it again.
  function skip(by) {
    if (!tl) return;
    go(tl.i + by);
    if (!tl.playing) tl.left = tl.next - performance.now();
  }
  // Jump to a year: its first scene.
  function tourYear(y) { if (tl) go(tl.scenes.findIndex((s) => s.year === y)); }
  function setPlaying(on) {
    if (!tl) return;
    const now = performance.now();
    if (on && !tl.playing) {
      if (tl.i >= tl.scenes.length - 1 && now >= tl.next) { go(0); }
      else { tl.next = now + Math.max(400, tl.left); tl.shotNext = now + LONG.photo; }
    }
    if (!on && tl.playing) tl.left = tl.next - now;
    tl.playing = on;
    $("globe-pause").innerHTML = on ? PAUSE : PLAY;
    $("globe-pause").setAttribute("aria-label", on ? "Pause" : "Play");
  }
  // A photo beside the globe, at its own shape, fading in over the last one as it fades out.
  function showShot(s) {
    const box = $("globe-shots");
    for (const old of box.children) {
      if (old.classList.contains("out")) continue;
      old.classList.add("out"); old.classList.remove("on");
      setTimeout(() => old.remove(), 1400);
    }
    box.classList.toggle("on", !!s);
    shiftTo = s ? 1 : 0;
    if (!s) return;
    const { p, where } = s, turned = p.rotate === 90 || p.rotate === 270;
    const f = document.createElement("figure");
    f.className = "tm-globe-shot";
    const rot = typeof rotStyle === "function" ? rotStyle(p) : "";
    const shape = p.w && p.h ? `aspect-ratio:${turned ? `${p.h}/${p.w}` : `${p.w}/${p.h}`};` : "";
    f.innerHTML = `<span class="tm-globe-shot-img" style="${shape}${rot}"${rot ? " data-rot" : ""}><img alt="${esc(p.alt || "")}"></span>${where ? `<figcaption>${esc(where)}</figcaption>` : ""}`;
    const img = f.querySelector("img");
    if (p.w && p.h) f.classList.add(turned ? (p.w >= p.h ? "tall" : "wide") : p.w >= p.h ? "wide" : "tall");
    box.append(f);
    const show = () => requestAnimationFrame(() => { if (f.isConnected && !f.classList.contains("out")) f.classList.add("on"); });
    img.addEventListener("load", show, { once: true });
    img.addEventListener("error", show, { once: true });
    img.src = p.src;
  }
  // The next photo of this trip, round again if the trip outlasts its photos.
  function nextShot() {
    if (!tl?.shots.length) return;
    if (tl.shots.length < 2) { tl.shotNext = Infinity; return; }
    tl.shot = (tl.shot + 1) % tl.shots.length;
    showShot(tl.shots[tl.shot]);
    const after = tl.shots[(tl.shot + 1) % tl.shots.length];
    if (after) new Image().src = after.p.src;
    tl.shotNext = performance.now() + LONG.photo;
  }
  function setEditing(on) {
    editing = on;
    $("globe-sheet").hidden = !on;
    renderStats();
    if (on) { $("globe-q").value = ""; renderCountries(); $("globe-q").focus(); }
  }

  window.TM = window.TM || {};
  window.TM.openGlobe = open;
  // ⌘K's Home country: the globe, with the panel held open.
  window.TM.openHome = async () => { if ($("globe").hidden) await open(); stopTimeline(); if (!shade) { shade = true; store("tm-globe-shade", "on"); summary(); } openHome(true); };
  window.TM.closeGlobe = close;

  addEventListener("resize", () => { if (!$("globe").hidden) layout(); });
  $("globe-stats").addEventListener("click", (e) => { if (e.target.closest("[data-gt-new]")) { close(); window.TM.openGuide?.(); } });
  // Saved sits above the trip list on a computer, not in it.
  $("globe-saved").addEventListener("click", () => { close(); window.TM.openShows?.({ all: true }); });
  $("globe-trips").addEventListener("click", (e) => {
    const go = e.target.closest("[data-gt-go]"), ed = e.target.closest("[data-gt-edit]");
    const hide = e.target.closest("[data-gt-hide]");
    if (hide) {
      const id = hide.dataset.gtHide;
      hiddenTrips.has(id) ? hiddenTrips.delete(id) : hiddenTrips.add(id);
      store("tm-globe-hidden", JSON.stringify([...hiddenTrips]));
      hover = -1; tip(); renderTrips(); summary(); return;
    }
    const pin = e.target.closest("[data-gt-pin]");
    const sc = e.target.closest("[data-gt-scope]");
    if (sc) {
      scope = sc.dataset.gtScope; store("tm-globe-scope", scope); stopTimeline(); setEditing(false); build();
      if (pins[0]) { rot = [-pins[0].at[0], -Math.max(-40, Math.min(40, pins[0].at[1]))]; spin = true; }
      return $("globe-trips").querySelector(`[data-gt-scope="${scopeNow()}"]`)?.focus({ preventScroll: true });
    }
    const was = e.target.closest("[data-gt-on], [data-gt-off]");
    if (was) {
      const id = was.dataset.gtOn || was.dataset.gtOff, on = new Set(saved.onTrips || []);
      if (was.dataset.gtOn) on.add(id); else on.delete(id);
      saved.onTrips = [...on]; save(); build();
      return;
    }
    if (pin) { const id = pin.dataset.gtPin, top = pinned(); store("tm-globe-pinned", JSON.stringify(top.includes(id) ? top.filter((x) => x !== id) : [...top, id])); renderTrips(); return; }
    if (e.target.closest("[data-gt-new]")) { close(); return window.TM.openGuide?.(); }
    if (e.target.closest("[data-gt-saved]")) { close(); return window.TM.openShows?.({ all: true }); }
    if (go) { close(); openTrip(go.dataset.gtGo, -1); }
    else if (ed) { close(); openTrip(ed.dataset.gtEdit, -1); setTimeout(() => window.TM.openEditor?.(), 0); }
  });
  $("globe-trips").addEventListener("pointerover", (e) => {
    const row = e.target.closest("[data-gt]");
    const i = row ? pins.findIndex((x) => x.t.id === row.dataset.gt) : -1;
    fromList = true;
    if (i !== hover) { hover = i; tip(); }
  });
  $("globe-trips").addEventListener("pointerleave", () => { fromList = false; hover = -1; tip(); });
  // Every photo of every trip, in the Photo manager (src/photos.js); its Globe button comes back here.
  $("globe-photos").addEventListener("click", () => { close(); window.TM.openPhotos?.({ trips: null, back: { from: "globe", trip: K.trip?.id, idx: -1 } }); });
  $("globe").addEventListener("keydown", (e) => {
    // On the tour: arrows step through it, space pauses (not while typing or on a button, which space presses).
    if (tl && !editing && !/INPUT|BUTTON/.test(e.target.tagName)) {
      if (e.key === "ArrowRight") { e.preventDefault(); skip(1); return; }
      if (e.key === "ArrowLeft") { e.preventDefault(); skip(-1); return; }
      if (e.key === " ") { e.preventDefault(); setPlaying(!tl.playing); return; }
    }
    // K: your home country, for the CO2 of countries ticked by hand.
    if (e.key === "k" && !e.metaKey && !e.ctrlKey && !e.altKey && !editing && !/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) { e.preventDefault(); if ($("globe-home").hidden || !homeHeld) openHome(true); else closeHome(); return; }
    // Esc steps out of the home panel, editing or the tour, but never leaves the globe: it's home, and a trip is opened from it.
    if (e.key === "Escape") { e.stopPropagation(); if (!$("globe-home").hidden) closeHome(); else if (editing) setEditing(false); else if (tl) stopTimeline(); } });
  // Pointing at the CO2 opens Home country; moving away closes it again, unless it was opened to stay.
  $("globe").addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") return;
    const over = e.target.closest?.(".tm-globe-stat-co2, #globe-home");
    if (over) { clearTimeout(homeTimer); if ($("globe-home").hidden) homeTimer = setTimeout(() => openHome(false), 250); }
    else if (!homeHeld) { clearTimeout(homeTimer); if (!$("globe-home").hidden) homeTimer = setTimeout(closeHome, 450); }
  });
  $("globe-stats").addEventListener("click", (e) => { if (e.target.closest(".tm-globe-stat-co2")) { if (homeHeld) closeHome(); else openHome(true); } });
  $("globe-home").addEventListener("click", (e) => {
    homeHeld = true;
    if (e.target.closest("[data-home-done]")) return closeHome();
    if (e.target.closest("[data-home-add]")) {
      const l = homeList(), last = l[l.length - 1];
      readHome([Math.min(new Date().getFullYear(), (last?.[0] || new Date().getFullYear()) + 1), last?.[1] || ""]);
      [...$("globe-home").querySelectorAll("[data-home-year]")].pop()?.focus();
    }
  });
  $("globe-home").addEventListener("focusin", () => { homeHeld = true; clearTimeout(homeTimer); });
  $("globe-home").addEventListener("change", (e) => { if (e.target.matches("[data-home-year], [data-home-country]")) readHome(); });
  $("globe-edit").addEventListener("click", () => { stopTimeline(); setEditing(!editing); });
  // Which year to start from: the years with trips or countries, each with
  // how many trips it had. While the tour plays, the button stops it.
  function yearsMenu(open) {
    const menu = $("globe-years");
    if (open) {
      const ys = [...new Set(tourYears())].sort((a, b) => a - b);
      if (!ys.length) { startTimeline(); return; }
      const trips = (y) => pins.filter((p) => tripYear(p.t) === y).length, label = (n) => n ? `${n} ${n === 1 ? "trip" : "trips"}` : "countries";
      menu.innerHTML = `<p class="tm-globe-menu-head" role="presentation">Start from</p>`
        + `<button class="tm-globe-yr-all" role="menuitem" data-tour-from="${ys[0]}"><span>The beginning</span><small>${ys[0]}</small></button>`
        + `<div class="tm-globe-years-grid" role="group" aria-label="Years">${ys.map((y) => `<button class="tm-globe-yr" role="menuitem" data-tour-from="${y}" title="Start in ${y}">${y}<small>${label(trips(y))}</small></button>`).join("")}</div>`;
    }
    menu.hidden = !open;
    $("globe-play").setAttribute("aria-expanded", open);
    if (open) menu.querySelector("button").focus({ preventScroll: true });
  }
  $("globe-play").addEventListener("click", () => { if (tl) stopTimeline(); else yearsMenu($("globe-years").hidden); });
  $("globe-years").addEventListener("click", (e) => {
    const b = e.target.closest("[data-tour-from]");
    if (!b) return;
    yearsMenu(false); startTimeline(Number(b.dataset.tourFrom)); setPlaying(true);
  });
  $("globe-years").addEventListener("keydown", (e) => {
    const items = [...$("globe-years").querySelectorAll("button")], n = items.indexOf(document.activeElement);
    if (["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft"].includes(e.key)) { e.preventDefault(); const f = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : items.length - 1; items[(n + f) % items.length].focus(); }
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); yearsMenu(false); $("globe-play").focus({ preventScroll: true }); }
  });
  document.addEventListener("pointerdown", (e) => { if (!$("globe-years").hidden && !e.target.closest("#globe-years, #globe-play")) yearsMenu(false); });
  $("globe-pause").addEventListener("click", () => setPlaying(!tl?.playing));
  $("globe-range").addEventListener("input", (e) => { setPlaying(false); tourYear(+e.target.value); tl && (tl.left = LONG.year); });
  $("globe-back").addEventListener("click", () => skip(-1));
  $("globe-next").addEventListener("click", () => skip(1));
  $("globe-done").addEventListener("click", () => setEditing(false));
  $("globe-q").addEventListener("input", renderCountries);
  $("globe-mode").addEventListener("click", (e) => {
    const m = e.target.closest("[data-mode]")?.dataset.mode;
    if (!m || m === mode) return;
    mode = m;
    // Start on the latest year you went anywhere, or this year.
    if (mode === "year") pickYear = Math.max(0, ...[...allVisited()].flatMap(yearsOf)) || new Date().getFullYear();
    renderCountries();
  });
  const toYear = (y) => { const now = new Date().getFullYear(); if (y >= 1900 && y <= now) { pickYear = y; renderCountries(); } };
  $("globe-yprev").addEventListener("click", () => toYear(pickYear - 1));
  $("globe-ynext").addEventListener("click", () => toYear(pickYear + 1));
  $("globe-ysel").addEventListener("change", (e) => { toYear(parseInt(e.target.value, 10)); e.target.value = pickYear; });
  $("globe-list").addEventListener("change", (e) => {
    const y = e.target.dataset.year;
    if (y) {
      // The years as typed, any order or separator: the trips' years you left out are taken off, new ones added.
      const now = new Date().getFullYear(), from = [...(autoYears.get(y) || [])];
      const typed = [...new Set((e.target.value.match(/\d{4}/g) || []).map(Number).filter((v) => v >= 1900 && v <= now))];
      const years = { ...(saved.years || {}) }, skip = { ...(saved.skip || {}) };
      const add = typed.filter((v) => !from.includes(v)).sort(), off = from.filter((v) => !typed.includes(v)).sort();
      if (add.length) years[y] = add; else delete years[y];
      if (off.length) skip[y] = off; else delete skip[y];
      saved = { ...saved, years, skip };
      e.target.value = yearsOf(y).join(", ");
      save(); return;
    }
    const w = e.target.dataset.went;
    if (w) { setWent(w, pickYear, e.target.checked); save(); summary(); return; }
    const n = e.target.dataset.country;
    if (!n) return;
    setVisited(n, e.target.checked);
    save(); summary();
    // Ticked by hand: ask for the year straight away, so it can go on the timeline.
    if (e.target.checked && !auto.has(n)) {
      renderCountries();
      const box = [...$("globe-list").querySelectorAll("[data-year]")].find((x) => x.dataset.year === n);
      box?.focus();
    }
  });

  // The world's look, from the World menu (like the map's style menu), kept on this device.
  function lookButton() {
    // A fixed name; the world chosen is in the tooltip.
    $("globe-look").setAttribute("aria-label", `Globe editor: ${LOOKS[look].name}`);
    for (const b of $("globe-looks").querySelectorAll("[data-look]")) b.setAttribute("aria-checked", b.dataset.look === look);
    for (const b of $("globe-looks").querySelectorAll("[data-space]")) b.setAttribute("aria-checked", b.dataset.space === space);
    for (const b of $("globe-looks").querySelectorAll("[data-accent]")) b.setAttribute("aria-checked", b.dataset.accent === accentKey);
    const custom = !PALS[accentKey] && hexRgb(accentKey);
    if (document.activeElement !== $("globe-hex")) $("globe-hex").value = custom ? "#" + accentKey.replace("#", "").toUpperCase() : "";
    $("globe-hex-box").classList.toggle("is-on", Boolean(custom));
    $("globe-hex-box").style.setProperty("--c", custom ? rgba(custom) : "transparent");
    for (const b of $("globe-looks").querySelectorAll("[data-spin]")) b.setAttribute("aria-checked", b.dataset.spin === spinSpeed);
    for (const b of $("globe-looks").querySelectorAll("[data-trips]")) b.setAttribute("aria-checked", b.dataset.trips === tripsLook);
    for (const b of $("globe-looks").querySelectorAll("[data-countries]")) b.setAttribute("aria-checked", b.dataset.countries === (shade ? countryStyle() : "off"));
    $("globe").classList.toggle("no-trips", tripsLook === "off");
  }
  function lookMenu(open) {
    const menu = $("globe-looks");
    menu.hidden = !open;
    $("globe-look").setAttribute("aria-expanded", open);
    if (open) (menu.querySelector('[aria-checked="true"]') || menu.querySelector("button")).focus({ preventScroll: true });
  }
  function pickLook(id) {
    look = id; store("tm-globe-look", id);
    if (id !== "drawn") earth.load();
    lookButton();
  }
  const colours = () => `<div class="tm-globe-colours" role="group" aria-label="Colour">${Object.entries(PALS).map(([id, x]) => `<button class="tm-globe-colour" role="menuitemradio" data-accent="${id}" aria-checked="false" aria-label="Colour: ${x.name}" title="${x.name}" style="--c:${rgba(x.base)};--d:${rgba(x.deep)}"></button>`).join("")}`
    + `<label class="tm-globe-hex" id="globe-hex-box" title="Your own colour, as a hex code"><i aria-hidden="true"></i><input id="globe-hex" type="text" inputmode="text" maxlength="7" placeholder="#hex" spellcheck="false" autocomplete="off" aria-label="Colour as a hex code"></label></div>`;
  const small = (key, list) => Object.entries(list).map(([id, [name, hint]]) => `<button class="tm-globe-opt" role="menuitemradio" data-${key}="${id}" aria-checked="false" title="${esc(hint)}"><i class="tm-globe-opt-icon tm-globe-opt--${key}-${id}" aria-hidden="true"></i>${esc(name)}</button>`).join("");
  $("globe-looks").innerHTML = `<p class="tm-globe-menu-head" role="presentation">World</p>` + Object.entries(LOOKS).map(([id, x]) => `<button role="menuitemradio" data-look="${id}" aria-checked="false"><i class="tm-swatch tm-swatch--globe tm-swatch--${id}" aria-hidden="true"></i><span><b>${esc(x.name)}</b><small>${esc(x.hint)}</small></span></button>`).join("")
    + `<p class="tm-globe-menu-head" role="presentation">Space</p><div class="tm-globe-opts" role="group" aria-label="Space">${small("space", SPACES)}</div>`
    + `<p class="tm-globe-menu-head" role="presentation">Auto-rotate</p><div class="tm-globe-opts" role="group" aria-label="Auto-rotate">${small("spin", SPINS)}</div>`
    + `<p class="tm-globe-menu-head" role="presentation">Trips</p><div class="tm-globe-opts" role="group" aria-label="Trips">${small("trips", TRIPS)}</div>`
    + `<p class="tm-globe-menu-head" role="presentation">Countries visited</p><div class="tm-globe-opts" role="group" aria-label="Countries visited">${small("countries", COUNTRIES)}</div>`
    + `<p class="tm-globe-menu-head" role="presentation">Colour</p>` + colours();
  function setAccent(key) { accentKey = key; store("tm-globe-accent", key); renderTrips(); lookButton(); }
  // A hex code takes as soon as it is a whole one (#RRGGBB, with or without the #).
  $("globe-hex").addEventListener("input", (e) => { const v = e.target.value.trim(); if (hexRgb(v)) setAccent(v.replace("#", "").toLowerCase()); });
  $("globe-hex").addEventListener("keydown", (e) => { if (e.key !== "Escape") e.stopPropagation(); if (e.key === "Enter") e.target.blur(); });
  $("globe-look").addEventListener("click", () => lookMenu($("globe-looks").hidden));
  $("globe-looks").addEventListener("click", (e) => {
    const b = e.target.closest("[data-look]");
    if (b) { pickLook(b.dataset.look); return; }
    const ac = e.target.closest("[data-accent]");
    if (ac) { setAccent(ac.dataset.accent); return; }
    const sp = e.target.closest("[data-space]");
    if (sp) {
      space = sp.dataset.space; store("tm-globe-space", space); ships.length = 0;
      // Picked: a few seconds in the first system, then the first jump.
      if (space === "hyper") hyp.pick(performance.now());
      lookButton(); return;
    }
    const sv = e.target.closest("[data-spin]");
    if (sv) { spinSpeed = sv.dataset.spin; store("tm-globe-spin", spinSpeed); spin = spinSpeed !== "none"; lookButton(); return; }
    const t = e.target.closest("[data-trips]");
    if (t) { tripsLook = t.dataset.trips; store("tm-globe-trips", tripsLook); hover = -1; tip(); lookButton(); return; }
    const c = e.target.closest("[data-countries]");
    if (c) {
      // Off is the old "Countries visited" switch, so it hides the stats
      // and Edit countries too; picking a way to show them turns it back on.
      const off = c.dataset.countries === "off";
      if (!off) { countryBy = { ...countryBy, [look]: c.dataset.countries }; store("tm-globe-countries-by", JSON.stringify(countryBy)); }
      if (shade === off) { shade = !off; store("tm-globe-shade", shade ? "on" : "off"); summary(); if (!shade) setEditing(false); }
      lookButton();
    }
  });
  $("globe-looks").addEventListener("keydown", (e) => {
    const items = [...$("globe-looks").querySelectorAll("button")], n = items.indexOf(document.activeElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); items[(n + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length].focus(); }
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); lookMenu(false); $("globe-look").focus({ preventScroll: true }); }
  });
  document.addEventListener("pointerdown", (e) => { if (!$("globe-looks").hidden && !e.target.closest("#globe-looks, #globe-look")) lookMenu(false); });

  $("globe-reset").addEventListener("click", () => { resetting = true; zoomTo = 1; spin = spinSpeed !== "none"; still = 0; });
  // Drag to turn it, wheel or pinch to zoom, hover a pin to see the trip, click to open it.
  canvas = $("globe-canvas");
  canvas.addEventListener("pointerdown", (e) => { resetting = false; drag = { x: e.clientX, y: e.clientY, rot: [...rot], moved: false }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener("pointermove", (e) => {
    const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    if (drag) {
      const k = 0.25 / scale, dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.hypot(dx, dy) > 3) { drag.moved = true; if (overCountry) { overCountry = null; tip(); } }
      rot = [drag.rot[0] + dx * k, Math.max(-80, Math.min(80, drag.rot[1] - dy * k))];
      return;
    }
    hover = nearest(x, y);
    // Pointing at a country you've been to brings up its card (a pin, being smaller, wins). On a touch screen, tap it.
    if (e.pointerType !== "touch") { const n = hover < 0 ? countryUnder(x, y) : null; overCountry = n ? { name: n, x, y } : null; }
    canvas.style.cursor = hover >= 0 ? "pointer" : "grab";
    tip();
  });
  canvas.addEventListener("pointerleave", () => { if (!drag) { hover = -1; overCountry = null; tip(); } });
  canvas.addEventListener("pointerup", (e) => {
    const was = drag; drag = null;
    if (was?.moved) { spin = false; still = performance.now(); return; }
    const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, i = nearest(x, y);
    if (i >= 0) { overCountry = null; close(); openTrip(pins[i].t.id, -1); return; }
    if (e.pointerType === "touch") { const n = countryUnder(x, y); overCountry = n && n !== overCountry?.name ? { name: n, x, y } : null; hover = -1; tip(); }
  });
  canvas.addEventListener("wheel", (e) => { e.preventDefault(); zoomTo = null; spin = false; still = performance.now(); scale = Math.max(0.7, Math.min(4, scale * Math.exp(-e.deltaY * 0.0015))); }, { passive: false });
})();
