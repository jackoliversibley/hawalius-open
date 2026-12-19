// Screenshots come into a trip hidden: the New trip guide and npm run photos find them by these rules. Plain ES module with no dependencies, so the browser, Node and the Worker share it.

// File names phones and computers give screenshots, in the languages we are likely to meet.
const NAME = /screen ?shot|screen ?recording|bildschirmfoto|capture d.?(?:é|e)cran|schermafbeelding|captura de pantalla|istantanea|スクリーンショット|스크린샷|截屏|屏幕截图/i;

const text = (v) => (typeof v === "string" ? v : v instanceof Uint8Array || Array.isArray(v) ? String.fromCharCode(...v).replace(/\0/g, "") : "");

// Why a file being imported is a screenshot, or "" when it isn't. `meta` is what exifr read from it (Make, Model,
// UserComment, Software, latitude), or null when it had nothing.
//   name  the file is called something like "Screenshot 2024-08-23 at 14.08.14.png"
//   tag   iPhones write "Screenshot" into a screenshot's Exif UserComment, whatever the file is called
//   png   a PNG with no camera: cameras and phones save photos as JPEG or HEIC, screens as PNG
export function screenshotReason({ name = "", type = "", meta = null } = {}) {
  if (NAME.test(name)) return "name";
  if (/screenshot/i.test(text(meta?.UserComment))) return "tag";
  const png = /png/i.test(type) || /\.png$/i.test(name);
  if (png && !meta?.Make && !meta?.Model) return "png";
  return "";
}
export const isScreenshot = (file) => !!screenshotReason(file);

// Shapes of phone screens, short side over long side: 19.5 by 9 (iPhone X and later), 20 by 9 and 19 by 9 (most
// Android phones). No camera takes a photo this shape, and a panorama is much longer.
const SCREENS = [9 / 19.5, 9 / 20, 9 / 19, 1080 / 2400, 1179 / 2556, 1290 / 2796, 828 / 1792];

// For a photo already in a trip, whose file no longer has its Exif: a screenshot if it is the shape of a phone
// screen and has no location (a screenshot never has one). Not proof, so show these to a person to check before
// anything happens to them.
export function looksLikeScreenshot(p) {
  if (!p || !(p.w > 0) || !(p.h > 0) || Number.isFinite(p.lat)) return false;
  if (NAME.test(p.file || "") || /\.png$/i.test(p.file || "")) return true;
  const r = Math.min(p.w, p.h) / Math.max(p.w, p.h);
  return SCREENS.some((s) => Math.abs(r - s) < 0.004);
}

// A blank photo: one colour all over, such as a photo taken in a pocket or with the lens covered, all black or all
// white. Read from a photo's fingerprint (scripts/likeness.mjs): its 4 by 4 tone grid and its
// contrast. Flat: the grid's brightest and darkest squares are within 16 levels of each other and the photo has
// almost no contrast. Dark: nearly black and not much contrast, as a pocket is. A night shot has lights in it, so
// it has the contrast to stay. Featureless: no edges at all and little contrast, even with a vignette's bright
// middle (a finger over the lens, 18 Dec: sharpness 9, contrast 17); nothing else of 4,696 live photos is that soft.
export function isBlank(p) {
  const v = typeof p?.tone === "string" && /^[0-9a-f]{96}$/i.test(p.tone) ? p.tone.match(/../g).map((c) => parseInt(c, 16)) : null;
  const contrast = p?.quality?.contrast;
  if (!v || !Number.isFinite(contrast)) return false;
  const lum = [];
  for (let i = 0; i < 48; i += 3) lum.push(0.299 * v[i] + 0.587 * v[i + 1] + 0.114 * v[i + 2]);
  const mean = lum.reduce((a, b) => a + b, 0) / 16, spread = Math.max(...lum) - Math.min(...lum);
  const sharp = p?.quality?.sharpness;
  return (spread <= 16 && contrast <= 12) || (mean < 20 && contrast <= 15) || (Number.isFinite(sharp) && sharp <= 12 && contrast <= 25);
}

// A finger over part of the lens: at least FINGER_MIN % of the photo is a soft, skin-coloured patch at its edge
// (photo.finger, from scripts/likeness.mjs fingerArea). A finger over all of it is blank (isBlank). On the live
// trips (18 Dec) the real fingers scored 7 and 33 and nothing else above 1. Only a finger measured by the current
// rule counts (FINGER_RULE, the same as scripts/likeness.mjs FINGER.rule): the first rule's numbers hid sunsets.
export const FINGER_MIN = 4;
export const FINGER_RULE = 2;
export const isFinger = (p) => Number.isFinite(p?.finger) && p.fingerRule === FINGER_RULE && p.finger >= FINGER_MIN;

// More than `over` numbers (digits) read in the photo: a sign, a receipt, a ticket (photo.digits, from Read numbers).
export const hasNumbers = (p, over) => over > 0 && Number.isFinite(p?.digits) && p.digits > over;

// Takes a photo's src out of everything in the trip that points at it.
export function unlink(trip, src) {
  if (trip.hero === src) delete trip.hero;
  for (const s of trip.stops || []) {
    if (s.hero === src) delete s.hero;
    for (const p of s.places || []) if (p.hero === src) delete p.hero;
    for (const w of s.arrive?.waypoints || []) if (w.hero === src) delete w.hero;
    if (s.photoOrder) { s.photoOrder = s.photoOrder.filter((x) => x !== src); if (!s.photoOrder.length) delete s.photoOrder; }
  }
}
