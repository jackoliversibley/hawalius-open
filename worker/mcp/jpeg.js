// Photos sent through the MCP server: read when and where a JPEG was taken, then take the location out before it is
// stored, as npm run photos does. The rest of the EXIF stays (the camera's orientation above all), but the GPS block
// is blanked and XMP, which can repeat the location, is dropped.

const isJpeg = (b) => b.length > 4 && b[0] === 0xff && b[1] === 0xd8;

// The APPn segments up to the image data: [{ marker, start, end }] where start is the 0xFF and end is past the data.
function segments(b) {
  const out = [];
  let i = 2;
  while (i + 4 <= b.length && b[i] === 0xff) {
    const marker = b[i + 1];
    if (marker === 0xda || marker === 0xd9) break; // image data starts, or the file ends
    const len = (b[i + 2] << 8) | b[i + 3];
    if (len < 2 || i + 2 + len > b.length) break;
    out.push({ marker, start: i, end: i + 2 + len });
    i += 2 + len;
  }
  return out;
}

const ascii = (b, at, n) => String.fromCharCode(...b.subarray(at, at + n));

// A TIFF block inside an APP1 Exif segment, with readers for its byte order.
function tiff(b, seg) {
  const at = seg.start + 4;
  if (ascii(b, at, 6) !== "Exif\0\0") return null;
  const base = at + 6;
  const little = ascii(b, base, 2) === "II";
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const u16 = (o) => v.getUint16(base + o, little);
  const u32 = (o) => v.getUint32(base + o, little);
  const end = seg.end - base;
  const entries = (ifd) => {
    if (!ifd || ifd + 2 > end) return [];
    const n = u16(ifd);
    const list = [];
    for (let k = 0; k < n && ifd + 2 + 12 * (k + 1) <= end; k++) {
      const e = ifd + 2 + 12 * k;
      list.push({ at: e, tag: u16(e), type: u16(e + 2), count: u32(e + 4), value: u32(e + 8) });
    }
    return list;
  };
  return { base, end, u16, u32, entries, ifd0: u32(4) };
}

const SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };

function read(b) {
  const out = {};
  for (const seg of segments(b)) {
    if (seg.marker !== 0xe1) continue;
    const t = tiff(b, seg);
    if (!t) continue;
    const ifd0 = t.entries(t.ifd0);
    const exif = ifd0.find((e) => e.tag === 0x8769);
    const gps = ifd0.find((e) => e.tag === 0x8825);
    const str = (e) => (e.count <= 4 ? "" : ascii(b, t.base + e.value, Math.min(e.count, 40)).replace(/\0.*$/, ""));
    const date = exif && t.entries(exif.value).find((e) => e.tag === 0x9003);
    const m = date && str(date).match(/^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d)/);
    if (m && m[1] !== "0000") out.taken = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}`;
    if (gps) {
      const g = Object.fromEntries(t.entries(gps.value).map((e) => [e.tag, e]));
      const dms = (e) => {
        if (!e || e.type !== 5 || e.count !== 3 || e.value + 24 > t.end) return NaN;
        const r = (k) => t.u32(e.value + 8 * k) / (t.u32(e.value + 8 * k + 4) || NaN);
        return r(0) + r(1) / 60 + r(2) / 3600;
      };
      // GPSLatitudeRef 1, GPSLatitude 2, GPSLongitudeRef 3, GPSLongitude 4. The refs are short ASCII, held in the entry.
      const refOf = (e) => (e ? String.fromCharCode(b[t.base + e.at + 8]) : "");
      let lat = dms(g[2]), lng = dms(g[4]);
      if (refOf(g[1]) === "S") lat = -lat;
      if (refOf(g[3]) === "W") lng = -lng;
      if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat || lng)) {
        out.lat = Math.round(lat * 1e5) / 1e5;
        out.lng = Math.round(lng * 1e5) / 1e5;
      }
    }
  }
  return out;
}

// A copy with no location: the GPS block's entries and their values set to zero, and XMP segments removed. With
// keep ({ lat, lng }), the position is written back at that precision and every other GPS entry is still zeroed.
function strip(b, keep = null) {
  const copy = new Uint8Array(b);
  const drop = [];
  for (const seg of segments(copy)) {
    if (seg.marker !== 0xe1) continue;
    const t = tiff(copy, seg);
    if (!t) { drop.push(seg); continue; } // XMP (or anything else that isn't Exif) in APP1
    const gps = t.entries(t.ifd0).find((e) => e.tag === 0x8825);
    if (!gps) continue;
    const little = ascii(copy, t.base, 2) === "II";
    const v = new DataView(copy.buffer, copy.byteOffset, copy.byteLength);
    for (const e of t.entries(gps.value)) {
      const n = (SIZE[e.type] || 1) * e.count;
      if (keep && e.tag === 0) continue; // GPSVersionID
      if (keep && (e.tag === 1 || e.tag === 3) && e.type === 2 && e.count <= 4) {
        const x = e.tag === 1 ? keep.lat : keep.lng;
        copy[t.base + e.at + 8] = (e.tag === 1 ? (x < 0 ? "S" : "N") : x < 0 ? "W" : "E").charCodeAt(0);
        copy.fill(0, t.base + e.at + 9, t.base + e.at + 12);
        continue;
      }
      if (keep && (e.tag === 2 || e.tag === 4) && e.type === 5 && e.count === 3 && e.value + 24 <= t.end) {
        const x = Math.abs(e.tag === 2 ? keep.lat : keep.lng);
        const d = Math.floor(x), m = Math.floor((x - d) * 60), s = Math.round(((x - d) * 60 - m) * 60 * 1000);
        [[d, 1], [m, 1], [s, 1000]].forEach(([num, den], k) => {
          v.setUint32(t.base + e.value + 8 * k, num, little);
          v.setUint32(t.base + e.value + 8 * k + 4, den, little);
        });
        continue;
      }
      if (n > 4 && e.value + n <= t.end) copy.fill(0, t.base + e.value, t.base + e.value + n);
      copy.fill(0, t.base + e.at + 4, t.base + e.at + 12); // count and value
    }
  }
  if (!drop.length) return copy;
  const parts = [];
  let from = 0;
  for (const s of drop) { parts.push(copy.subarray(from, s.start)); from = s.end; }
  parts.push(copy.subarray(from));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

// { bytes, taken?, lat?, lng? } for a JPEG, or null for anything else.
export function prepare(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (!isJpeg(b)) return null;
  let meta = {};
  try { meta = read(b); } catch { meta = {}; }
  let clean;
  try { clean = strip(b); } catch { return null; } // can't be sure the location is gone: don't keep it
  return { bytes: clean, ...meta };
}

// The copy of a stored photo that a viewer gets, following the trip's photoLocation: "exact" as stored, "50m" with
// the GPS rounded to the nearest 0.0005 degrees, "none" with it blanked. Owners, trip admins and collaborators get
// the stored file. Anything that isn't a JPEG comes back as it is (the site stores only JPEGs); null if it can't be read.
export function viewerCopy(bytes, mode) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (mode === "exact" || !isJpeg(b)) return b;
  let meta = {};
  try { meta = read(b); } catch {}
  const r = (n) => Math.round(n * 2000) / 2000;
  try { return strip(b, mode === "50m" && meta.lat != null ? { lat: r(meta.lat), lng: r(meta.lng) } : null); } catch { return null; }
}

export const _test = { read, strip, segments };
