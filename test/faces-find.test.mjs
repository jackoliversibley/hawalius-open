// The face finder's arithmetic (scripts/face-math.mjs) and how found faces are kept (worker/signals.js). The models
// themselves are checked by hand: see models/faces/README.md.
import test from "node:test";
import assert from "node:assert/strict";
import * as F from "../scripts/face-math.mjs";
import { checkFaces, mergeFaces } from "../worker/signals.js";

test("similarity moves landmarks onto the template, whatever the turn and size", () => {
  const ang = 0.4, k = 2.5, dx = 300, dy = 120;
  const from = F.TEMPLATE.map(([x, y]) => [k * (Math.cos(ang) * x - Math.sin(ang) * y) + dx, k * (Math.sin(ang) * x + Math.cos(ang) * y) + dy]);
  const [a, b, c, d, e, f] = F.similarity(from, F.TEMPLATE);
  from.forEach(([x, y], i) => {
    assert.ok(Math.abs(a * x + c * y + e - F.TEMPLATE[i][0]) < 1e-6);
    assert.ok(Math.abs(b * x + d * y + f - F.TEMPLATE[i][1]) < 1e-6);
  });
});

test("decode turns the detector's grids into faces and drops overlapping ones", () => {
  const out = {};
  for (const s of [8, 16, 32]) {
    const n = (F.SIDE / s) ** 2;
    out[`cls_${s}`] = new Float32Array(n); out[`obj_${s}`] = new Float32Array(n);
    out[`bbox_${s}`] = new Float32Array(n * 4); out[`kps_${s}`] = new Float32Array(n * 10);
  }
  const put = (s, r, c, sc) => { const i = r * (F.SIDE / s) + c; out[`cls_${s}`][i] = sc; out[`obj_${s}`][i] = sc; out[`bbox_${s}`].set([0.5, 0.5, Math.log(64 / s), Math.log(64 / s)], i * 4); };
  put(32, 5, 5, 0.95);  // a face 64 px across centred at (176, 176)
  put(16, 11, 11, 0.9); // nearly the same box: dropped
  put(32, 15, 15, 0.5); // not sure enough: dropped
  const faces = F.decode(out);
  assert.equal(faces.length, 1);
  assert.ok(Math.abs(faces[0].x - 144) < 1e-6 && Math.abs(faces[0].w - 64) < 1e-6);
  assert.equal(faces[0].marks.length, 5);
});

test("assign matches known people, makes new people from groups of 3, and leaves lone faces", () => {
  const v = (...x) => F.unit(Float32Array.from({ length: 8 }, (_, i) => x[i] ?? 0));
  const known = [{ id: "p6", emb: v(1) }];
  const faces = [v(1, 0.1), v(0, 1), v(0, 1, 0.1), v(0, 1, -0.1), v(0, 0, 0, 1)];
  const { ids, made } = F.assign(known, faces, 8);
  assert.deepEqual(ids, ["p6", "p8", "p8", "p8", ""]);
  assert.deepEqual(made, ["p8"]);
  assert.equal(F.nextNumber(["p2", "p6", "n3", "p11"]), 12);
});

test("found faces go into the signals, keeping what the Mac found and the names", () => {
  const srcs = new Set(["photos/t/a.jpg", "photos/t/b.jpg"]);
  assert.deepEqual(checkFaces({ model: F.MODEL, photos: { "photos/t/a.jpg": { f: 1, people: ["p2"], face: 0.1 } } }, srcs), []);
  assert.ok(checkFaces({ model: F.MODEL, photos: { "photos/x/a.jpg": { f: 1 } } }, srcs).length);
  assert.ok(checkFaces({ model: F.MODEL, photos: { "photos/t/a.jpg": { f: 1, people: ["P 2"] } } }, srcs).length);
  const sig = { format: "hawalius-signals", made: "2026-12-17", people: [{ id: "p2", photos: 1, name: "Bea" }], photos: { "photos/t/a.jpg": { aesthetic: 80, people: ["p2"], face: 0.2 } } };
  const out = mergeFaces(sig, { model: F.MODEL, photos: { "photos/t/a.jpg": { f: 2, people: ["p2", "p9"], face: 0.1 }, "photos/t/b.jpg": { f: 0 } } }, "now");
  assert.deepEqual(out.photos["photos/t/a.jpg"], { aesthetic: 80, f: 2, people: ["p2", "p9"], face: 0.1 });
  assert.deepEqual(out.photos["photos/t/b.jpg"], { f: 0 });
  assert.deepEqual(out.people, [{ id: "p2", photos: 1, name: "Bea" }, { id: "p9", photos: 1 }]);
  assert.equal(out.made, "2026-12-17");
  assert.deepEqual(out.faces, { model: F.MODEL, at: "now" });
  assert.equal(mergeFaces(null, { model: F.MODEL, photos: {} }, "now").format, "hawalius-signals");
});

test("known people are learnt from photos that show only them, after the fixes", () => {
  const sig = {
    merged: { p7: "p6" },
    photos: { a: { people: ["p2"], face: 0.1 }, b: { people: ["p2", "p6"] }, c: { people: ["p7"], face: 0.3 }, d: { people: ["p5"] }, e: { people: ["p2"], face: 0.4 } },
    edits: { not: { d: ["p5"] }, add: { f: ["n1"] }, merged: {}, dismissed: ["n1"] },
  };
  assert.deepEqual(F.solo(sig), { p2: ["e", "a"], p6: ["c"] });
  assert.deepEqual(F.solo(sig, 1).p2, ["e"]);
  const avg = F.average([F.unit([1, 0]), F.unit([0, 1])]);
  assert.ok(Math.abs(avg[0] - Math.SQRT1_2) < 1e-6 && Math.abs(avg[1] - Math.SQRT1_2) < 1e-6);
  assert.equal(F.average([]), null);
});
