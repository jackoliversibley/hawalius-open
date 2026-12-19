import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { validate } from "../scripts/validate.mjs";

const dir = new URL("../trips/", import.meta.url);
for (const f of readdirSync(dir).filter((f) => f.endsWith(".json") && !f.endsWith(".photos.json"))) {
  test(`trips/${f} is valid`, () => {
    const t = JSON.parse(readFileSync(new URL(f, dir), "utf8"));
    assert.deepEqual(validate(t), []);
  });
}

test("validate catches a story pointing at a missing place", () => {
  const t = { id: "x", title: "X", stops: [{ id: "a", name: "A", lat: 1, lng: 2, stories: [{ text: "s", at: "nope" }] }] };
  assert.equal(validate(t).length, 1);
});

test("the example trip in docs is valid", () => {
  const t = JSON.parse(readFileSync(new URL("../docs/example-trip.json", import.meta.url), "utf8"));
  assert.deepEqual(validate(t), []);
});

test("validate checks sections: known ids, prose is text, list items pin to real places", () => {
  const base = () => ({ id: "x", title: "X", sections: [{ id: "did", title: "What we did", kind: "prose" }, { id: "best", title: "Best bits", kind: "list" }],
    stops: [{ id: "a", name: "A", lat: 1, lng: 2, places: [{ id: "p", name: "P", lat: 1, lng: 2 }], sections: { did: "Words", best: ["x", { text: "y", at: "p" }] } }] });
  assert.deepEqual(validate(base()), []);
  const unknown = base(); unknown.stops[0].sections.nope = "z";
  assert.equal(validate(unknown).length, 1);
  const pin = base(); pin.stops[0].sections.best[1].at = "gone";
  assert.equal(validate(pin).length, 1);
  const kind = base(); kind.sections[0].kind = "essay";
  assert.ok(validate(kind).length >= 1);
  const dup = base(); dup.sections[1].id = "did";
  assert.ok(validate(dup).length >= 1);
});

test("photoLocation must be exact, 50m or none", () => {
  assert.deepEqual(validate({ id: "x", title: "X", photoLocation: "50m", stops: [{ id: "a", name: "A", lat: 1, lng: 2 }] }), []);
  assert.equal(validate({ id: "x", title: "X", photoLocation: "street", stops: [{ id: "a", name: "A", lat: 1, lng: 2 }] }).length, 1);
});

test("an end point adds the way home as one more leg", async () => {
  const { legsOf, legCount } = await import("../scripts/geometry.mjs");
  const t = { id: "x", title: "X", stops: [{ id: "a", name: "A", lat: 1, lng: 2 }], end: { name: "Home", lat: 3, lng: 4 } };
  assert.deepEqual(validate(t), []);
  assert.equal(legCount(t), 2);
  assert.deepEqual(legsOf(t, 1), [{ by: "flight", stops: [[1, 2], [3, 4]] }]);
  assert.equal(validate({ ...t, end: { name: "Home" } }).length, 1);
});

test("waypoints: at most two, the route passes through those on the way, photos pin to them", async () => {
  const { legsOf } = await import("../scripts/geometry.mjs");
  const t = { id: "x", title: "X", stops: [{ id: "a", name: "A", lat: 0, lng: 0 }, { id: "b", name: "B", lat: 2, lng: 2,
    arrive: { by: "car", waypoints: [{ id: "lunch", name: "Lunch", lat: 1, lng: 1 }, { id: "view", name: "View", lat: 1.5, lng: 0.5, side: true }] } }],
    photos: [{ src: "photos/x/a.jpg", stop: "b", at: "lunch" }] };
  assert.deepEqual(validate(t), []);
  assert.deepEqual(legsOf(t, 1)[0].stops, [[0, 0], [1, 1], [2, 2]]);
  t.stops[1].arrive.waypoints.push({ id: "c", name: "C", lat: 1, lng: 1 });
  assert.equal(validate(t).length, 1);
  assert.equal(validate({ id: "y", title: "Y", stops: [t.stops[0]], lines: { style: "wiggly" } }).length, 1);
});

test("rotate is a quarter turn", () => {
  const t = (r) => ({ id: "x", title: "X", stops: [{ id: "a", name: "A", lat: 1, lng: 2 }], photos: [{ src: "photos/x/a.jpg", stop: "a", rotate: r }] });
  assert.deepEqual(validate(t(90)), []);
  assert.equal(validate(t(45)).length, 1);
});

test("a stop's layover is true or left out", () => {
  const trip = (layover) => ({ id: "x", title: "X", stops: [{ id: "a", name: "A", lat: 1, lng: 2, layover }] });
  assert.deepEqual(validate(trip(true)), []);
  assert.deepEqual(validate(trip(undefined)), []);
  assert.equal(validate(trip("yes")).length, 1);
});
