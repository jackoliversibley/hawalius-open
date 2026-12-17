// The Photo manager's sums (scripts/photo-filter.mjs): photos across trips, filtered and grouped.
import test from "node:test";
import assert from "node:assert/strict";
import { entriesOf, filterPhotos, groupPhotos, topPicks, peopleCounts, namesIn } from "../scripts/photo-filter.mjs";

const ph = (src, taken, more = {}) => ({ src: `photos/${src}.jpg`, taken, ...more });
const a = {
  id: "alps", title: "Alps", hero: "photos/a3.jpg",
  stops: [
    { id: "zell", name: "Zell am See", places: [{ id: "lake", name: "The lake" }], photos: [ph("a1", "2026-07-04T10:00:00", { score: 90 }), ph("a2", "2026-07-04T11:00:00", { score: 40, at: "lake" })] },
    { id: "inns", name: "Innsbruck" },
  ],
  photos: [ph("a3", "2026-07-08T09:00:00", { stop: "inns", score: 10 }), ph("a4", "2026-07-09T09:00:00", { score: 50, hidden: true }), ph("a5", null, { stop: "inns", lat: 47.2, lng: 11.4 })],
};
const b = { id: "coast", title: "Coast", stops: [{ id: "bay", name: "The bay" }], photos: [ph("b1", "2025-08-01T09:00:00", { stop: "bay", score: 70 }), ph("b2", "2025-08-02T09:00:00", { stop: "bay" })] };
const signals = {
  alps: { people: [{ id: "p1", name: "Sam" }, { id: "p2" }], photos: { "photos/a1.jpg": { people: ["p1", "p2"] }, "photos/a3.jpg": { people: ["p1"] } } },
  coast: { people: [{ id: "p7", name: "Sam" }, { id: "p8", name: "Alex" }], photos: { "photos/b1.jpg": { people: ["p7", "p8"] } } },
};

test("every photo of every trip, each once, with its trip and stop", () => {
  const all = entriesOf([a, b]);
  assert.equal(all.length, 7);
  const x = all.find((y) => y.p.src === "photos/a3.jpg");
  assert.equal(x.t, a);
  assert.equal(x.s.id, "inns");
  assert.equal(x.i, 1);
  assert.equal(all.find((y) => y.p.src === "photos/a4.jpg").s, null);
  assert.equal(new Set(all.map((y) => y.key)).size, 7);
});

test("filters by trips, stop, show, dates and words", () => {
  const all = entriesOf([a, b]);
  const srcs = (f) => filterPhotos(all, f, signals).map((x) => x.p.src.slice(7, 9)).sort();
  assert.deepEqual(srcs({ trips: ["coast"] }), ["b1", "b2"]);
  assert.deepEqual(srcs({ trips: ["alps"], stop: "inns" }), ["a3", "a5"]);
  // A stop only narrows one trip.
  assert.equal(srcs({ stop: "inns" }).length, 7);
  assert.deepEqual(srcs({ show: "hidden" }), ["a4"]);
  assert.deepEqual(srcs({ show: "unfiled" }), ["a4"]);
  assert.deepEqual(srcs({ show: "noloc" }).includes("a5"), false);
  assert.deepEqual(srcs({ from: "2026-07-05", to: "2026-07-08" }), ["a3"]);
  assert.deepEqual(srcs({ q: "lake" }), ["a2"]);
  assert.deepEqual(srcs({ q: "coast 2025-08-02" }), ["b2"]);
});

test("people are matched by name across trips, and only named people count", () => {
  const all = entriesOf([a, b]);
  assert.deepEqual(namesIn(all.find((x) => x.p.src === "photos/a1.jpg"), signals), ["Sam"]);
  assert.deepEqual(peopleCounts(all, signals), [{ name: "Sam", count: 3 }, { name: "Alex", count: 1 }]);
  const srcs = (f) => filterPhotos(all, f, signals).map((x) => x.p.src.slice(7, 9)).sort();
  assert.deepEqual(srcs({ people: ["Sam"] }), ["a1", "a3", "b1"]);
  assert.deepEqual(srcs({ people: ["Sam", "Alex"] }), ["b1"]);
  assert.deepEqual(srcs({ q: "alex" }), ["b1"]);
  // No signals (a trip you don't manage): nobody is in its photos here.
  assert.deepEqual(peopleCounts(all, {}), []);
});

test("the best of each stop: heroes, and the top fifth by score, never hidden ones", () => {
  const top = topPicks(entriesOf([a, b]));
  assert.ok(top.has("alps|photos/a1.jpg"));
  assert.ok(!top.has("alps|photos/a2.jpg"));
  assert.ok(top.has("alps|photos/a3.jpg")); // the trip's hero
  assert.ok(!top.has("alps|photos/a4.jpg")); // hidden
  assert.ok(top.has("coast|photos/b1.jpg"));
  assert.ok(!top.has("coast|photos/b2.jpg")); // no score
});

test("groups by trip, stop, month, day and person", () => {
  const all = filterPhotos(entriesOf([a, b]), {}, signals);
  const byTrip = groupPhotos(all, "trip", signals);
  assert.deepEqual(byTrip.map((g) => g.title), ["Alps", "Coast"]);
  assert.equal(byTrip[0].trip, a);
  assert.deepEqual(byTrip[0].items.map((x) => x.p.src.slice(7, 9)), ["a1", "a2", "a3", "a5", "a4"]);
  assert.equal(byTrip[1].span, "1 Aug 2025 to 2 Aug 2025");
  const byStop = groupPhotos(all, "stop", signals);
  assert.deepEqual(byStop.map((g) => `${g.title}/${g.sub}`), ["Zell am See/Alps", "Innsbruck/Alps", "Not on a stop/Alps", "The bay/Coast"]);
  assert.equal(byStop[1].stop, 1);
  const byMonth = groupPhotos(all, "month", signals);
  assert.deepEqual(byMonth.map((g) => g.title), ["August 2025", "July 2026", "No date"]);
  assert.equal(byMonth[0].trip, b); // all in one trip, so Map and Edit trip can be offered
  assert.equal(groupPhotos(all, "day", signals)[0].title, "1 Aug 2025");
  const byPerson = groupPhotos(all, "person", signals);
  assert.deepEqual(byPerson.map((g) => [g.title, g.items.length]), [["Sam", 3], ["Alex", 1], ["No one named", 4]]);
});
