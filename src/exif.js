// Where and when a photo was taken, written back into a web copy. Redrawing a photo in the browser drops all of its
// metadata, so this adds a small Exif block with only the GPS position and the date taken (imported
// photos keep their GPS). No orientation tag: the redrawn pixels are already the right way up.
// Used by the New trip guide in the browser; plain ES module with no dependencies, so the Worker can use it too.

const enc = (s) => [...s].map((c) => c.charCodeAt(0));

// Degrees as three rationals: degrees, minutes, and seconds to a thousandth.
function dms(x) {
  x = Math.abs(x);
  const d = Math.floor(x), m = Math.floor((x - d) * 60), s = Math.round(((x - d) * 60 - m) * 60 * 1000);
  return [[d, 1], [m, 1], [s, 1000]];
}

// A big-endian TIFF block holding IFD0, an Exif IFD (date) and a GPS IFD (position).
function tiff({ lat, lng, taken }) {
  const hasGps = Number.isFinite(lat) && Number.isFinite(lng);
  const date = typeof taken === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(taken)
    ? taken.slice(0, 10).replace(/-/g, ":") + " " + (taken.slice(11, 19) + ":00").slice(0, 8) : null;
  // Each entry: [tag, type, count, value], value being bytes (BYTE/ASCII), longs, or rationals. Types: 1 BYTE,
  // 2 ASCII, 4 LONG, 5 RATIONAL.
  const exifIfd = date ? [[0x9003, 2, 20, enc(date + "\0")]] : [];
  const gpsIfd = hasGps ? [
    [0x0000, 1, 4, [2, 3, 0, 0]],
    [0x0001, 2, 2, enc((lat < 0 ? "S" : "N") + "\0")],
    [0x0002, 5, 3, dms(lat)],
    [0x0003, 2, 2, enc((lng < 0 ? "W" : "E") + "\0")],
    [0x0004, 5, 3, dms(lng)],
  ] : [];
  const ifd0 = [];
  if (exifIfd.length) ifd0.push([0x8769, 4, 1, [0]]);
  if (gpsIfd.length) ifd0.push([0x8825, 4, 1, [0]]);
  if (!ifd0.length) return null;

  const size = (e) => (e[1] === 5 ? 8 * e[2] : e[1] === 4 ? 4 * e[2] : e[2]);
  const ifdLen = (list) => 2 + list.length * 12 + 4;
  const dataLen = (list) => list.reduce((n, e) => n + (size(e) > 4 ? size(e) + (size(e) & 1) : 0), 0);
  const at0 = 8, atExif = at0 + ifdLen(ifd0) + dataLen(ifd0);
  const atGps = atExif + (exifIfd.length ? ifdLen(exifIfd) + dataLen(exifIfd) : 0);
  const total = atGps + (gpsIfd.length ? ifdLen(gpsIfd) + dataLen(gpsIfd) : 0);
  for (const e of ifd0) e[3] = [e[0] === 0x8769 ? atExif : atGps];

  const b = new Uint8Array(total), v = new DataView(b.buffer);
  b.set(enc("MM"), 0); v.setUint16(2, 42); v.setUint32(4, at0);
  const write = (list, at) => {
    v.setUint16(at, list.length);
    let data = at + ifdLen(list);
    list.forEach(([tag, type, count, val], i) => {
      const p = at + 2 + i * 12, n = size([tag, type, count]);
      v.setUint16(p, tag); v.setUint16(p + 2, type); v.setUint32(p + 4, count);
      const to = n > 4 ? data : p + 8;
      if (n > 4) { v.setUint32(p + 8, data); data += n + (n & 1); }
      if (type === 5) val.forEach(([num, den], k) => { v.setUint32(to + 8 * k, num); v.setUint32(to + 8 * k + 4, den); });
      else if (type === 4) val.forEach((x, k) => v.setUint32(to + 4 * k, x));
      else b.set(val, to);
    });
    v.setUint32(at + ifdLen(list) - 4, 0);
  };
  write(ifd0, at0);
  if (exifIfd.length) write(exifIfd, atExif);
  if (gpsIfd.length) write(gpsIfd, atGps);
  return b;
}

// The JPEG with an Exif segment added after its JFIF header (or straight after the start marker if it has none).
// Returns the JPEG unchanged when there's nothing to add or it isn't a JPEG.
export function withGps(jpeg, where) {
  const t = tiff(where || {});
  if (!t || jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return jpeg;
  let at = 2;
  if (jpeg[2] === 0xff && jpeg[3] === 0xe0) at = 4 + ((jpeg[4] << 8) | jpeg[5]);
  const len = 2 + 6 + t.length;
  const seg = new Uint8Array(2 + len);
  seg.set([0xff, 0xe1, len >> 8, len & 0xff], 0);
  seg.set(enc("Exif\0\0"), 4);
  seg.set(t, 10);
  const out = new Uint8Array(jpeg.length + seg.length);
  out.set(jpeg.subarray(0, at), 0); out.set(seg, at); out.set(jpeg.subarray(at), at + seg.length);
  return out;
}
