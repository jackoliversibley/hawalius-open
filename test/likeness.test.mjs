import { test } from "node:test";
import assert from "node:assert/strict";
import jpeg from "jpeg-js";
import { measurePixels, fingerprintPixels, hashBits, similarity, groups, keepBest, hasFingerprint } from "../scripts/likeness.mjs";
import { fingerprintJpeg } from "../worker/likeness.js";

// Made-up scenes, as RGBA pixels: a sky, hills and a sun, moved, blurred or lit differently.
function scene({ w = 320, h = 240, dx = 0, light = 1, blur = 0, hue = 0, seed = 1 } = {}) {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const X = x - dx, hill = h * (0.55 + 0.12 * Math.sin((X / w) * Math.PI * 2 * seed)), sun = (X - w * 0.7) ** 2 + (y - h * 0.25) ** 2 < (h * 0.1) ** 2;
    let r, g, b;
    if (sun) [r, g, b] = [250, 220, 120];
    else if (y > hill) [r, g, b] = [40 + hue, 120 - hue / 2, 50 + ((X * 7 + y * 13) % 23)];
    else [r, g, b] = [90 + y / 3, 140 + y / 4, 220];
    // fine stripes on the hills, so sharpness has something to see
    if (y > hill && (X + y) % 6 < 2) { r += 30; g += 30; b += 30; }
    const i = (y * w + x) * 4;
    px[i] = r * light; px[i + 1] = g * light; px[i + 2] = b * light; px[i + 3] = 255;
  }
  for (let k = 0; k < blur; k++) {
    const src = px.slice();
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) for (let c = 0; c < 3; c++) {
      const i = (y * w + x) * 4 + c;
      px[i] = (src[i] * 4 + src[i - 4] + src[i + 4] + src[i - w * 4] + src[i + w * 4]) / 8;
    }
  }
  return { px, w, h };
}
const fp = (s, extra = {}) => ({ ...fingerprintPixels(s.px, s.w, s.h, 4), ...extra });

test("a moved or relit copy of a photo looks alike; another scene doesn't", () => {
  const a = fp(scene()), moved = fp(scene({ dx: 4 })), lit = fp(scene({ light: 0.85 })), other = fp(scene({ seed: 3, hue: 60, dx: 90 }));
  assert.ok(hashBits(a.hash, moved.hash) <= 10, `moved: ${hashBits(a.hash, moved.hash)} bits`);
  assert.ok(hashBits(a.hash, lit.hash) <= 6, `relit: ${hashBits(a.hash, lit.hash)} bits`);
  assert.ok(similarity(a, moved) > 0.8);
  assert.ok(similarity(a, other) < similarity(a, moved));
  assert.ok(hashBits(a.hash, other.hash) >= 12, `other: ${hashBits(a.hash, other.hash)} bits`);
  assert.ok(similarity(a, other) < 0.7, `other: ${similarity(a, other)}`);
});

test("a blurred copy scores lower than the sharp one", () => {
  const sharp = fp(scene()), soft = fp(scene({ blur: 4 }));
  assert.ok(sharp.quality.sharpness > soft.quality.sharpness);
  assert.ok(sharp.score > soft.score);
  assert.ok(hasFingerprint(sharp));
});

test("the same pixels always give the same fingerprint, however large the copy", () => {
  const s = scene();
  assert.deepEqual(fp(s), fp(s));
  const big = scene({ w: 640, h: 480 });
  assert.ok(hashBits(fp(s).hash, fp(big).hash) <= 6);
  assert.equal(measurePixels(s.px, s.w, s.h, 4, [4000, 3000]).w, 4000);
});

test("near-duplicates group by stop, best first, and keepBest hides the rest but never a hero", () => {
  const p = (src, s, stop, taken) => ({ p: { src, taken, ...fp(s) }, stop });
  const items = [
    p("photos/t/a1.jpg", scene(), "x", "2024-05-01T10:00:00"),
    p("photos/t/a2.jpg", scene({ blur: 3 }), "x", "2024-05-01T10:00:05"),
    p("photos/t/a3.jpg", scene({ dx: 3, blur: 1 }), "x", "2024-05-01T10:00:09"),
    p("photos/t/b1.jpg", scene({ seed: 3, hue: 60, dx: 90 }), "x", "2024-05-01T11:00:00"),
    p("photos/t/a4.jpg", scene(), "y", "2024-05-02T10:00:00"), // the same picture at another stop
  ];
  const gs = groups(items.slice().reverse(), "near");
  assert.equal(gs.length, 1);
  assert.deepEqual(gs[0].map((x) => x.p.src), ["photos/t/a1.jpg", "photos/t/a3.jpg", "photos/t/a2.jpg"]);
  assert.deepEqual(groups(items, "near").map((g) => g.map((x) => x.p.src)), gs.map((g) => g.map((x) => x.p.src)), "order of input doesn't matter");
  const one = keepBest(gs[0], 1);
  assert.deepEqual(one.keep.map((x) => x.p.src), ["photos/t/a1.jpg"]);
  assert.deepEqual(one.hide.map((x) => x.p.src).sort(), ["photos/t/a2.jpg", "photos/t/a3.jpg"]);
  // A hero always stays, on top of the best one.
  gs[0].find((x) => x.p.src === "photos/t/a2.jpg").hero = true;
  assert.deepEqual(keepBest(gs[0], 1).keep.map((x) => x.p.src).sort(), ["photos/t/a2.jpg"]);
  assert.deepEqual(keepBest(gs[0], 2).keep.map((x) => x.p.src), ["photos/t/a2.jpg", "photos/t/a1.jpg"]);
});

test("the Worker reads a JPEG thumbnail to the same kind of fingerprint", () => {
  const s = scene();
  const file = jpeg.encode({ data: Buffer.from(s.px), width: s.w, height: s.h }, 85).data;
  const got = fingerprintJpeg(new Uint8Array(file));
  assert.ok(hasFingerprint(got));
  assert.ok(hashBits(got.hash, fp(s).hash) <= 4);
  assert.equal(fingerprintJpeg(new Uint8Array([1, 2, 3])), null);
});

test("the regular run fingerprints saved trips' photos, and never overwrites a save made meanwhile", async () => {
  const { backfill } = await import("../worker/likeness.js");
  const s = scene();
  const thumb = new Uint8Array(jpeg.encode({ data: Buffer.from(s.px), width: s.w, height: s.h }, 85).data);
  const m = new Map(), etags = new Map();
  let n = 0, racing = false;
  const put = (k, v) => { m.set(k, typeof v === "string" ? v : v); etags.set(k, `e${++n}`); };
  const MEDIA = {
    get: async (k) => (m.has(k) ? { etag: etags.get(k), json: async () => JSON.parse(m.get(k)), arrayBuffer: async () => m.get(k).buffer } : null),
    put: async (k, v, o) => {
      // Someone saves the trip just before the first write: that write must fail, and the next try keeps their change.
      if (racing) { racing = false; const rec = JSON.parse(m.get(k)); rec.trip.title = "Renamed meanwhile"; put(k, JSON.stringify(rec)); }
      if (o?.onlyIf?.etagMatches && o.onlyIf.etagMatches !== etags.get(k)) return null;
      put(k, v); return {};
    },
    list: async ({ prefix }) => ({ objects: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }),
  };
  put("photos/t/a-thumb.jpg", thumb);
  put("trips/t.json", JSON.stringify({ owner: "u", trip: { id: "t", title: "T", stops: [{ id: "s", name: "S", lat: 0, lng: 0, photos: [{ src: "photos/t/b.jpg" }] }] }, photos: [{ src: "photos/t/a.jpg", thumb: "photos/t/a-thumb.jpg", stop: "s" }] }));
  racing = true;
  const out = await backfill({ MEDIA });
  const rec = JSON.parse(m.get("trips/t.json"));
  assert.equal(rec.trip.title, "Renamed meanwhile");
  assert.ok(hasFingerprint(rec.photos[0]));
  assert.equal(rec.trip.stops[0].photos[0].hash, undefined, "a photo with no file is left for later");
  assert.deepEqual(out, { photos: 1, trips: 1, left: 0 });
});

test("the regular run measures a finger again when the rule has changed, and doesn't hide the photo for it", async () => {
  const { backfill } = await import("../worker/likeness.js");
  const { FINGER } = await import("../scripts/likeness.mjs");
  const s = scene();
  const thumb = new Uint8Array(jpeg.encode({ data: Buffer.from(s.px), width: s.w, height: s.h }, 85).data);
  const m = new Map([["photos/t/a-thumb.jpg", thumb]]);
  const old = { src: "photos/t/a.jpg", thumb: "photos/t/a-thumb.jpg", stop: "s", ...fp(s), score: 61, finger: 30 };
  delete old.fingerRule;
  m.set("trips/t.json", JSON.stringify({ owner: "u", trip: { id: "t", title: "T", stops: [{ id: "s", name: "S", lat: 0, lng: 0 }] }, photos: [old] }));
  const MEDIA = {
    get: async (k) => (m.has(k) ? { etag: "e", json: async () => JSON.parse(m.get(k)), arrayBuffer: async () => m.get(k).buffer } : null),
    put: async (k, v) => { m.set(k, v); return {}; },
    list: async ({ prefix }) => ({ objects: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }),
  };
  await backfill({ MEDIA });
  const p = JSON.parse(m.get("trips/t.json")).photos[0];
  assert.equal(p.fingerRule, FINGER.rule);
  assert.equal(p.finger, 0);
  assert.equal(p.score, 61, "the rest of the fingerprint stays");
  assert.equal(p.hidden, undefined);
});

test("a similarity level of your own: every photo in a group is at least that alike to every other", async () => {
  const { similarity: sim } = await import("../scripts/likeness.mjs");
  const p = (src, s) => ({ p: { src, ...fp(s) }, stop: "x" });
  const items = [p("a1", scene()), p("a2", scene({ dx: 12 })), p("a3", scene({ light: 0.85 })), p("b1", scene({ seed: 3, hue: 60, dx: 90 }))];
  for (const level of [0.6, 0.8, 0.9, 0.97]) {
    for (const g of groups(items, level)) for (const x of g) for (const y of g) if (x !== y) assert.ok(sim(x.p, y.p) >= level, `${level}: ${x.p.src} ${y.p.src}`);
  }
  const loose = groups(items, 0.8).flat().length, tight = groups(items, 0.97).flat().length;
  assert.ok(loose >= tight && loose >= 3, `${loose} at 0.8, ${tight} at 0.97`);
  assert.deepEqual(groups(items, 0.2).map((g) => g.length), groups(items, 0.5).map((g) => g.length), "never looser than 0.5");
});

test("twins finds each photo's closest copy in the trip, preferring one with a location", async () => {
  const { twins, similarity: sim } = await import("../scripts/likeness.mjs");
  const a = { src: "a.jpg", ...fp(scene()) }, copy = { src: "copy.jpg", ...fp(scene({ light: 0.98 })) };
  const located = { src: "z.jpg", lat: 1, lng: 2, ...fp(scene()) }, other = { src: "o.jpg", ...fp(scene({ seed: 3, hue: 60, dx: 90 })) };
  const t = twins([other, copy, a, located], 0.85);
  assert.equal(t.get(a).p, located, "a twin with a location wins a tie");
  assert.equal(t.get(a).similarity, sim(a, located));
  assert.ok(t.has(copy));
  assert.equal(t.has(other), false);
  assert.deepEqual([...twins([a, copy], 0.85).keys()].map((p) => p.src).sort(), ["a.jpg", "copy.jpg"]);
});
