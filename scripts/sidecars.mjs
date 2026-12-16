// Photo-app sidecar files: where and when a photo was taken, kept beside the photo instead of inside it. Google
// Takeout writes one JSON file per photo (IMG_1234.jpg.json, or IMG_1234.jpg.supplemental-metadata.json since 2024,
// cut short when the name is long), and a photo that went through Google Photos often lost its own GPS. Used by the
// New trip guide in the browser and by npm run photos, only to fill in what the photo itself doesn't say.

// The photo name a Takeout sidecar belongs to, from the sidecar's own file name: "IMG_1234.jpg(1).json" belongs
// to "IMG_1234(1).jpg", and any cut-short ".supplemental-metadata" is dropped.
export function sidecarTarget(jsonName) {
  let n = String(jsonName).replace(/^.*[\\/]/, "").replace(/\.json$/i, "");
  n = n.replace(/\.(s|su|sup|supp|suppl|supple|supplem|suppleme|supplemen|supplement|supplementa|supplemental|supplemental-|supplemental-m|supplemental-me|supplemental-met|supplemental-meta|supplemental-metad|supplemental-metada|supplemental-metadat|supplemental-metadata)(?=$|\(\d+\)$)/i, "");
  const dup = n.match(/^(.*)(\.[^.()]+)\((\d+)\)$/);
  if (dup) n = `${dup[1]}(${dup[3]})${dup[2]}`;
  return n;
}

// Reads one Takeout sidecar: { title, lat, lng, taken } where taken is a Date (an instant), or null when it isn't one.
export function readSidecar(text) {
  let j;
  try { j = typeof text === "string" ? JSON.parse(text) : text; } catch { return null; }
  if (!j || typeof j !== "object" || !(j.photoTakenTime || j.geoData || j.geoDataExif)) return null;
  const geo = [j.geoData, j.geoDataExif].find((g) => g && Number.isFinite(+g.latitude) && Number.isFinite(+g.longitude) && !(+g.latitude === 0 && +g.longitude === 0));
  const ts = +(j.photoTakenTime?.timestamp ?? NaN);
  return { title: typeof j.title === "string" ? j.title : "", lat: geo ? +geo.latitude : null, lng: geo ? +geo.longitude : null, taken: Number.isFinite(ts) && ts > 0 ? new Date(ts * 1000) : null };
}

// Takeout gives the time a photo was taken as an instant (UTC); a camera gives the clock time where it was. With a
// place, the clock time there is about UTC plus longitude / 15 hours, which puts the photo on the right day; without
// one, the browser's or computer's own time zone is the best guess. Returns a Date whose local fields are that
// clock time, the same as a camera date read by exifr.
export function clockTime(instant, lng) {
  if (!(instant instanceof Date) || isNaN(instant)) return null;
  if (!Number.isFinite(lng)) return instant;
  const there = new Date(instant.getTime() + Math.round(lng / 15) * 3600e3);
  return new Date(there.getUTCFullYear(), there.getUTCMonth(), there.getUTCDate(), there.getUTCHours(), there.getUTCMinutes(), there.getUTCSeconds());
}

// Finds each photo's sidecar. photoNames and sidecars are lists of names; sidecars[i] goes with readSidecar(texts[i]).
// Returns a Map from photo name to its sidecar's reading. Matches by the sidecar's own name first, then by the
// title inside it, and an edited copy ("IMG_1234-edited.jpg") uses its original's.
export function matchSidecars(photoNames, sidecars) {
  const byName = new Map(), byTitle = new Map();
  for (const { name, data } of sidecars) {
    if (!data) continue;
    byName.set(sidecarTarget(name).toLowerCase(), data);
    if (data.title && !byTitle.has(data.title.toLowerCase())) byTitle.set(data.title.toLowerCase(), data);
  }
  const out = new Map();
  for (const photo of photoNames) {
    const base = String(photo).replace(/^.*[\\/]/, "").toLowerCase();
    const original = base.replace(/-(edited|bearbeitet|modifié|editado|modificato)(?=\.[^.]+$)/, "");
    const hit = byName.get(base) || byName.get(original) || byTitle.get(base) || byTitle.get(original)
      // Takeout cuts long names to 47 characters before the extension.
      || [...byName].find(([k]) => k.length >= 40 && base.startsWith(k.replace(/\.[^.]+$/, "")))?.[1];
    if (hit) out.set(photo, hit);
  }
  return out;
}
