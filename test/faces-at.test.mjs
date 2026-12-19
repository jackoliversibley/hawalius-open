import { test } from "node:test";
import assert from "node:assert/strict";
import { withEdits } from "../scripts/faces.mjs";
import { checkFaces, mergeFaces } from "../worker/signals.js";

test("face positions are kept, checked and follow merges", () => {
  const srcs = new Set(["a.jpg"]);
  assert.deepEqual(checkFaces({ model: "m", photos: { "a.jpg": { f: 1, people: ["p1"], face: 0.1, at: { p1: [10, 20, 5, 6] } } } }, srcs), []);
  assert.equal(checkFaces({ model: "m", photos: { "a.jpg": { f: 1, people: ["p1"], at: { p2: [10, 20, 5, 6] } } } }, srcs).length, 1);
  assert.equal(checkFaces({ model: "m", photos: { "a.jpg": { f: 1, people: ["p1"], at: { p1: [10, 200, 5, 6] } } } }, srcs).length, 1);
  const sig = mergeFaces(null, { model: "m", photos: { "a.jpg": { f: 2, people: ["p1", "p2"], face: 0.1, at: { p1: [1, 2, 3, 4], p2: [5, 6, 7, 8] } } } });
  assert.deepEqual(sig.photos["a.jpg"].at, { p1: [1, 2, 3, 4], p2: [5, 6, 7, 8] });
  const out = withEdits(sig, { merged: { p2: "p3" }, not: { "a.jpg": ["p1"] } });
  assert.deepEqual(out.photos["a.jpg"].at, { p3: [5, 6, 7, 8] });
});
