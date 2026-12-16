import test from "node:test";
import assert from "node:assert/strict";
import { sidecarTarget, readSidecar, matchSidecars, clockTime } from "../scripts/sidecars.mjs";

const takeout = (title, lat, lng, ts) => JSON.stringify({ title, photoTakenTime: { timestamp: String(ts), formatted: "" }, geoData: { latitude: lat, longitude: lng, altitude: 0 }, geoDataExif: { latitude: 0, longitude: 0 } });

test("a Takeout sidecar's name says which photo it belongs to", () => {
  assert.equal(sidecarTarget("IMG_1234.jpg.json"), "IMG_1234.jpg");
  assert.equal(sidecarTarget("Takeout/Google Photos/Trip/IMG_1234.jpg.supplemental-metadata.json"), "IMG_1234.jpg");
  assert.equal(sidecarTarget("IMG_1234.jpg.supplemental-me.json"), "IMG_1234.jpg");
  assert.equal(sidecarTarget("IMG_1234.jpg(1).json"), "IMG_1234(1).jpg");
  assert.equal(sidecarTarget("IMG_1234.jpg.supplemental-metadata(2).json"), "IMG_1234(2).jpg");
});

test("it reads place and time, and treats 0,0 as no place", () => {
  const s = readSidecar(takeout("IMG_1.jpg", 57.41, -6.19, 1715600000));
  assert.deepEqual([s.title, s.lat, s.lng, s.taken.toISOString()], ["IMG_1.jpg", 57.41, -6.19, "2024-05-13T11:33:20.000Z"]);
  assert.equal(readSidecar(takeout("x.jpg", 0, 0, 1)).lat, null);
  assert.equal(readSidecar('{"title":"album"}'), null);
  assert.equal(readSidecar("not json"), null);
});

test("photos find their sidecars by name, by title, and edited copies use the original's", () => {
  const sidecars = [
    { name: "IMG_1.jpg.supplemental-metadata.json", data: readSidecar(takeout("IMG_1.jpg", 1, 2, 10)) },
    { name: "IMG_2.jpg(1).json", data: readSidecar(takeout("IMG_2.jpg", 3, 4, 20)) },
    { name: "renamed.json", data: readSidecar(takeout("PXL_20240513_113320.jpg", 5, 6, 30)) },
  ];
  const m = matchSidecars(["IMG_1.jpg", "IMG_1-edited.jpg", "IMG_2(1).jpg", "PXL_20240513_113320.jpg", "other.jpg"], sidecars);
  assert.equal(m.get("IMG_1.jpg").lat, 1);
  assert.equal(m.get("IMG_1-edited.jpg").lat, 1);
  assert.equal(m.get("IMG_2(1).jpg").lat, 3);
  assert.equal(m.get("PXL_20240513_113320.jpg").lat, 5);
  assert.ok(!m.has("other.jpg"));
});

test("an instant becomes the clock time where the photo was taken", () => {
  const t = clockTime(new Date("2024-05-13T23:30:00Z"), 139.7); // Tokyo, UTC+9: the 14th, 08:30
  assert.deepEqual([t.getDate(), t.getHours(), t.getMinutes()], [14, 8, 30]);
});
