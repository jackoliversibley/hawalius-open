#!/usr/bin/env node
// Builds the offline basemap for each trip from Natural Earth (public domain), so the map still draws where tile
// servers are blocked (for example a claude.ai artifact preview). Usage: npm run basemap
// Writes public/geo/world.json (coarse land for long flights) and public/geo/<trip-id>.json (detailed land, lakes,
// rivers, main roads and towns, clipped to the areas the trip visits). Downloads are cached in .cache/.
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const cache = join(root, ".cache");
const out = join(root, "public", "geo");
mkdirSync(cache, { recursive: true });
mkdirSync(out, { recursive: true });

const NE = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/";
const layers = {
  land: "ne_10m_admin_0_countries",
  lakes: "ne_10m_lakes",
  rivers: "ne_10m_rivers_lake_centerlines",
  roads: "ne_10m_roads",
  towns: "ne_10m_populated_places",
  urban: "ne_10m_urban_areas",
  rail: "ne_10m_railroads",
  airports: "ne_10m_airports",
};

async function download(name) {
  const file = join(cache, name + ".geojson");
  if (existsSync(file)) return file;
  console.log("Downloading " + name);
  const res = await fetch(NE + name + ".geojson");
  if (!res.ok) throw new Error(`Natural Earth download failed: ${name} (${res.status})`);
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  return file;
}

const bin = join(root, "node_modules", ".bin", "mapshaper");
function shape(input, cmds, precision = 0.001) {
  const tmp = join(cache, "out.json");
  try {
    rmSync(tmp, { force: true });
    execFileSync(bin, [input, ...cmds, "-o", "format=geojson", "precision=" + precision, tmp], { stdio: "ignore" });
    return JSON.parse(readFileSync(tmp, "utf8"));
  } catch {
    return { features: [] }; // nothing of this layer in the area
  }
}

// Areas a trip needs: a box around every point it visits, with overlapping boxes merged.
function regions(trip, pad = 2.5) {
  const pts = [];
  for (const s of trip.stops) {
    pts.push([s.lat, s.lng]);
    for (const p of s.places || []) pts.push([p.lat, p.lng]);
    for (const v of s.arrive?.via || []) pts.push(v);
  }
  let boxes = pts.map(([la, ln]) => [ln - pad, la - pad, ln + pad, la + pad]);
  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3]) {
        boxes[i] = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
        boxes.splice(j, 1);
        merged = true;
        break outer;
      }
    }
  }
  return boxes.map((b) => b.map((n) => +n.toFixed(2)).join(","));
}

const files = {};
for (const [k, v] of Object.entries(layers)) files[k] = await download(v);

const world = shape(files.land, ["-filter-fields", "NAME", "-simplify", "3%", "keep-shapes"], 0.01);
writeFileSync(join(out, "world.json"), JSON.stringify(world));

const tripDir = join(root, "trips");
for (const f of readdirSync(tripDir).filter((f) => f.endsWith(".json"))) {
  const trip = JSON.parse(readFileSync(join(tripDir, f), "utf8"));
  const geo = { land: [], urban: [], lakes: [], rivers: [], rail: [], roads: [], airports: [], towns: [] };
  for (const bbox of regions(trip)) {
    geo.land.push(...shape(files.land, ["-clip", "bbox=" + bbox, "-filter-fields", "NAME", "-simplify", "40%", "keep-shapes"]).features);
    geo.lakes.push(...shape(files.lakes, ["-clip", "bbox=" + bbox, "-filter-fields", "name", "-simplify", "50%"]).features);
    geo.rivers.push(...shape(files.rivers, ["-clip", "bbox=" + bbox, "-filter-fields", "name,scalerank", "-simplify", "50%"]).features);
    geo.urban.push(...shape(files.urban, ["-clip", "bbox=" + bbox, "-filter-fields", "scalerank", "-simplify", "60%", "keep-shapes"], 0.0005).features);
    geo.rail.push(...shape(files.rail, ["-clip", "bbox=" + bbox, "-filter-fields", "scalerank", "-simplify", "40%"]).features);
    geo.roads.push(...shape(files.roads, ["-clip", "bbox=" + bbox, "-filter", 'type!="Ferry Route"&&type!="Ferry, seasonal"', "-each", "rank=type==\"Major Highway\"?1:type==\"Secondary Highway\"?2:3", "-filter-fields", "rank", "-simplify", "50%"]).features);
    geo.airports.push(...shape(files.airports, ["-clip", "bbox=" + bbox, "-filter", "scalerank<=9", "-filter-fields", "name,scalerank"], 0.001).features);
    geo.towns.push(...shape(files.towns, ["-clip", "bbox=" + bbox, "-each", "name=NAME,scalerank=SCALERANK,rank=LABELRANK,pop=POP_MAX", "-filter-fields", "name,scalerank,rank,pop"], 0.001).features);
  }
  writeFileSync(join(out, trip.id + ".json"), JSON.stringify(geo));
  console.log(`Basemap for ${trip.id}: ${Object.entries(geo).map(([k, v]) => `${v.length} ${k}`).join(", ")}`);
}
