#!/usr/bin/env node
// Imports photos for every trip. Usage: npm run photos
// Drop originals (JPEG, PNG, HEIC from a phone) into photos/<trip-id>/ and run this. Photos without GPS can go in a
// subfolder named after a stop, photos/<trip-id>/<stop-id>/ (or <stop-id>--<place-id>/), to file them there. For each:
// - reads where and when it was taken from the file (EXIF GPS and date);
// - files it under the nearest stop as the crow flies (or one of that stop's places), among the stops that cover the
//   day it was taken, so a travel day splits by where each photo was (scripts/filing.mjs); within 60 km, or the
//   day's nearest stop if none is that close;
// - hides screenshots (scripts/screenshots.mjs);
// - writes a 1600px web copy and a 400px thumbnail to public/photos/<trip-id>/, with all metadata stripped;
// - lists them in trips/<trip-id>.photos.json, which you can edit (caption, or set "stop" by hand for a photo
//   with no GPS). Hand edits are kept when the script runs again.
// photos/ (the originals) is git-ignored, so full-size files and their GPS data never reach the repository.
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import { join, dirname, extname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import exifr from "exifr";
import { readSidecar, matchSidecars, clockTime } from "./sidecars.mjs";
import sharp from "sharp";
import { placePhoto, photoLocationOf } from "./location.mjs";
import { stopDays, nearestStop } from "./filing.mjs";
import { screenshotReason } from "./screenshots.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const KM = 60;
const exts = new Set([".jpg", ".jpeg", ".png", ".heic", ".heif", ".webp", ".tif", ".tiff"]);

for (const f of readdirSync(join(root, "trips")).filter((f) => f.endsWith(".json") && !f.endsWith(".photos.json"))) {
  const trip = JSON.parse(readFileSync(join(root, "trips", f), "utf8"));
  const src = join(root, "photos", trip.id);
  if (!existsSync(src)) continue;
  const listFile = join(root, "trips", trip.id + ".photos.json");
  const old = existsSync(listFile) ? JSON.parse(readFileSync(listFile, "utf8")) : [];
  const byFile = new Map(old.map((p) => [p.file, p]));
  const days = stopDays(trip.stops, (s) => [...(s.photos || []), ...old.filter((p) => p.stop === s.id)]);
  const outDir = join(root, "public", "photos", trip.id);
  mkdirSync(outDir, { recursive: true });
  const list = [];
  let placed = 0;
  const shots = [];
  const files = [];
  for (const e of readdirSync(src, { withFileTypes: true })) {
    if (e.isFile() && exts.has(extname(e.name).toLowerCase())) files.push({ name: e.name, file: join(src, e.name) });
    if (e.isDirectory()) {
      const [stop, at] = e.name.split("--");
      const s = trip.stops.find((x) => x.id === stop);
      if (!s) { console.warn(`photos/${trip.id}/${e.name}/: no stop with id "${stop}", skipped`); continue; }
      for (const n of readdirSync(join(src, e.name)).filter((n) => exts.has(extname(n).toLowerCase())))
        files.push({ name: `${e.name}/${n}`, file: join(src, e.name, n), stop, at: (s.places || []).some((p) => p.id === at) ? at : undefined });
    }
  }
  files.sort((a, b) => a.name.localeCompare(b.name));
  // Sidecars from Google Takeout and other exports (scripts/sidecars.mjs), anywhere in the trip's folder.
  const jsons = [];
  const findJson = (dir, rel = "") => { for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) findJson(join(dir, e.name), `${rel}${e.name}/`);
    else if (/\.json$/i.test(e.name)) jsons.push({ name: e.name, data: readSidecar(readFileSync(join(dir, e.name), "utf8")) });
  } };
  findJson(src);
  const sidecars = matchSidecars(files.map((x) => x.name.split("/").pop()), jsons);
  for (const { name, file, stop: folderStop, at: folderAt } of files) {
    const slug = name.slice(0, -extname(name).length).toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const meta = (await exifr.parse(readFileSync(file), { gps: true, pick: ["DateTimeOriginal", "CreateDate", "latitude", "longitude", "Make", "Model", "UserComment"] }).catch(() => null)) || {};
    const side = sidecars.get(name.split("/").pop());
    if (side && meta.latitude == null && side.lat != null) Object.assign(meta, { latitude: side.lat, longitude: side.lng });
    const prev = byFile.get(name) || {};
    const photo = { file: name, src: `photos/${trip.id}/${slug}.jpg`, thumb: `photos/${trip.id}/${slug}-thumb.jpg` };
    const taken = meta.DateTimeOriginal || meta.CreateDate;
    if (taken instanceof Date && !isNaN(taken)) photo.taken = taken.toISOString().slice(0, 16);
    else if (side?.taken) {
      const c = clockTime(side.taken, meta.longitude);
      photo.taken = `${c.getFullYear()}-${String(c.getMonth() + 1).padStart(2, "0")}-${String(c.getDate()).padStart(2, "0")}T${String(c.getHours()).padStart(2, "0")}:${String(c.getMinutes()).padStart(2, "0")}`;
    }
    // The stop is found from the exact spot; only the trip's chosen precision is kept (scripts/location.mjs).
    let near = meta.latitude != null ? nearestStop(trip.stops, days, [meta.latitude, meta.longitude], photo.taken?.slice(0, 10), KM) : null;
    if (near && near.d > KM && folderStop) near = null; // further than 60 km: the folder it is in says where
    if (near) near = { stop: near.stop.id, at: near.at };
    if (meta.latitude != null) Object.assign(photo, placePhoto({ lat: meta.latitude, lng: meta.longitude }, photoLocationOf(trip)));
    if (near) { photo.stop = near.stop; if (near.at) photo.at = near.at; }
    else if (folderStop) { photo.stop = folderStop; if (folderAt) photo.at = folderAt; }
    // Hand edits win: a stop, place, caption or date (taken) set by hand is kept.
    for (const k of ["stop", "at", "caption", "alt", "taken"]) if (prev[k] !== undefined && prev.manual?.includes(k)) photo[k] = prev[k];
    if (prev.caption && photo.caption === undefined) photo.caption = prev.caption;
    if (prev.manual) photo.manual = prev.manual;
    // Screenshots come in hidden (scripts/screenshots.mjs); add "hidden" to "manual" to choose for yourself.
    if (prev.manual?.includes("hidden")) { if (prev.hidden) photo.hidden = true; }
    else if (screenshotReason({ name, meta })) { photo.hidden = true; shots.push(name); }
    if (photo.stop) placed++;
    const img = sharp(file).rotate();
    await img.clone().resize(1600, 1600, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 80, mozjpeg: true }).toFile(join(root, "public", photo.src));
    await img.clone().resize(400, 400, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 72, mozjpeg: true }).toFile(join(root, "public", photo.thumb));
    list.push(photo);
  }
  // Keep photos imported earlier on another computer: their originals aren't here, but their web copies are.
  const seen = new Set(list.map((p) => p.file));
  for (const p of old) if (!seen.has(p.file) && existsSync(join(root, "public", p.src))) { list.push(p); if (p.stop) placed++; }
  list.sort((a, b) => (a.taken || "").localeCompare(b.taken || "") || a.file.localeCompare(b.file));
  writeFileSync(listFile, JSON.stringify(list, null, 2) + "\n");
  console.log(`${trip.id}: ${list.length} photos, ${placed} filed under a stop, ${list.length - placed} not placed (set "stop" by hand and add it to "manual")`);
  if (shots.length) console.log(`${trip.id}: hid ${shots.length} ${shots.length === 1 ? "screenshot" : "screenshots"}: ${shots.join(", ")}`);
}
