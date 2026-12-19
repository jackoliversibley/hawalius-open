// Works out the path of every leg at build time, so the map can draw it and animate a vehicle along it.
// Road legs (campervan, car, electric car, bus) follow the roads in public/geo/<trip-id>.json, and train legs follow the railways,
// passing through any "via" points in order. Flights fly a great circle. Ferries and boats go straight through their
// "via" points, so put a few points at sea to steer them round headlands.
// Driving routes are better from Valhalla (real roads, from OpenStreetMap): npm run routes asks a Valhalla server for
// each road leg and side trip and keeps the answers in routes/<trip-id>.json, which is committed. The build uses that
// file where it has a leg, and falls back to the built-in roads where it doesn't, so it never needs the network.
// Train legs work the same way, from OpenStreetMap's railways (an Overpass server) instead of Valhalla.
import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { ROAD, legsOf, legCount, sideTripsOf, keyOf, flightPath, round, valhalla, rail, graph, follow } from "./geometry.mjs";
export { legsOf, sideTripsOf, ROAD } from "./geometry.mjs";

// Returns one entry per stop: { legs: [{ by, path }], side: { <place id>: { by, path } } }.
export function routeTrip(root, trip) {
  const file = join(root, "public", "geo", trip.id + ".json");
  const geo = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  const cacheFile = join(root, "routes", trip.id + ".json");
  const cache = existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, "utf8")) : {};
  const lines = (fs) => (fs || []).filter((f) => f.geometry).flatMap((f) => (f.geometry.type === "LineString" ? [f.geometry.coordinates] : f.geometry.type === "MultiLineString" ? f.geometry.coordinates : []));
  let roads, rails;
  const route = (l) => {
    let path = l.stops;
    if (l.by === "flight") path = flightPath(l.stops);
    else if (ROAD.has(l.by)) path = cache[keyOf(l)] || follow((roads ||= graph(lines(geo.roads))), l.stops);
    else if (l.by === "train") path = cache[keyOf(l)] || follow((rails ||= graph(lines(geo.rail))), l.stops);
    return { by: l.by, path: path.map(round) };
  };
  return Array.from({ length: legCount(trip) }, (_, i) => ({
    legs: legsOf(trip, i).map(route),
    side: Object.fromEntries(sideTripsOf(trip.stops[i] || {}).map((x) => [x.to, route(x)])),
  }));
}

// ---------- npm run routes: fetch driving routes from Valhalla and train routes from OpenStreetMap ----------
async function fetchRoutes(root) {
  const url = process.env.VALHALLA_URL || "https://valhalla1.openstreetmap.de/route";
  const overpass = process.env.OVERPASS_URL || "https://overpass-api.de/api/interpreter";
  const force = process.argv.includes("--force");
  mkdirSync(join(root, "routes"), { recursive: true });
  for (const f of readdirSync(join(root, "trips")).filter((f) => f.endsWith(".json") && !f.endsWith(".photos.json"))) {
    const trip = JSON.parse(readFileSync(join(root, "trips", f), "utf8"));
    const out = join(root, "routes", trip.id + ".json");
    const old = existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : {};
    const want = Array.from({ length: legCount(trip) }, (_, i) => [...legsOf(trip, i), ...sideTripsOf(trip.stops[i] || {})]).flat().filter((l) => ROAD.has(l.by) || l.by === "train");
    const next = {};
    let got = 0, failed = 0;
    for (const l of want) {
      const k = keyOf(l);
      if (old[k] && !force) { next[k] = old[k]; continue; }
      try {
        const path = l.by === "train" ? await rail(overpass, l) : await valhalla(url, l);
        if (!path) throw new Error("no railway joins these points");
        next[k] = path;
        got++;
      } catch (e) {
        failed++;
        console.warn(`${trip.id}: no route for ${k.slice(0, 80)}: ${e.message}`);
        if (old[k]) next[k] = old[k];
      }
      await new Promise((r) => setTimeout(r, l.by === "train" ? 5000 : 1100)); // stay well inside the public servers' limits
    }
    writeFileSync(out, JSON.stringify(next, null, 0).replace(/\],"/g, ']\n,"'));
    console.log(`${trip.id}: ${want.length} road and rail routes, ${got} fetched, ${failed} failed`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) fetchRoutes(join(dirname(fileURLToPath(import.meta.url)), ".."));
