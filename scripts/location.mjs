// How precisely a trip SHOWS where its photos were taken to its Viewers, set per trip by its admins as "photoLocation"
//: the trip's admins and collaborators always see and edit exact locations; viewers never get them
// finer than this. The site stores locations exactly (placePhotos(trip, photos, "exact")) and rounds for viewers when
// it sends a trip (worker/index.js).
//   "exact"  as the camera recorded it (5 decimal places, about 1 m)
//   "50m"    rounded to the nearest 0.0005 degrees, about 50 m (the default)
//   "none"   no location kept; the photo still belongs to its stop and place
// The site applies it to every photo it stores, whoever sends it, so rounding can't be skipped. Once a location has
// been rounded or dropped, choosing "exact" later can't bring the precision back.
export const PHOTO_LOCATION = ["exact", "50m", "none"];
export const photoLocationOf = (trip) => (PHOTO_LOCATION.includes(trip?.photoLocation) ? trip.photoLocation : "50m");
export function placePhoto(p, mode) {
  if (!p || p.lat == null || p.lng == null) return p;
  if (mode === "none") { const { lat, lng, ...rest } = p; return rest; }
  const r = mode === "exact" ? (n) => Math.round(n * 1e5) / 1e5 : (n) => +(Math.round(n * 2000) / 2000).toFixed(4);
  return { ...p, lat: r(+p.lat), lng: r(+p.lng) };
}
// Applies a trip's setting to its photo list and to photos placed by hand in its stops.
export function placePhotos(trip, photos = [], mode = photoLocationOf(trip)) {
  for (const s of trip.stops || []) if (Array.isArray(s.photos)) s.photos = s.photos.map((p) => placePhoto(p, mode));
  return photos.map((p) => placePhoto(p, mode));
}

// Photos a trip's collaborators or admins hid (hidden: true) are for them only. True when key (a photo's src or
// thumb) is one of them.
export function isHidden(trip, photos, key) {
  return [...(photos || []), ...(trip?.stops || []).flatMap((s) => s.photos || [])].some((p) => p.hidden && (p.src === key || p.thumb === key));
}
// A trip as a viewer gets it: no hidden photos, and no hero that is one.
export function withoutHidden(trip, photos = []) {
  const gone = new Set([...photos, ...(trip.stops || []).flatMap((s) => s.photos || [])].filter((p) => p.hidden).map((p) => p.src));
  for (const s of trip.stops || []) {
    if (Array.isArray(s.photos)) s.photos = s.photos.filter((p) => !p.hidden);
    if (gone.has(s.hero)) delete s.hero;
    if (Array.isArray(s.photoOrder)) s.photoOrder = s.photoOrder.filter((x) => !gone.has(x));
  }
  if (gone.has(trip.hero)) delete trip.hero;
  return photos.filter((p) => !p.hidden);
}
