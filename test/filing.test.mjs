import { test } from "node:test";
import assert from "node:assert/strict";
import { stopDays, fillDays, daysText, nearestStop, stopByTime } from "../scripts/filing.mjs";

const london = { id: "london", lat: 51.507, lng: -0.128 };
const brum = { id: "birmingham", lat: 52.486, lng: -1.89 };
const oxford = [51.752, -1.258]; // on the way, nearer London than Birmingham as the crow flies
const photos = {
  london: [{ taken: "2026-12-12T10:00" }, { taken: "2026-12-12T18:00" }],
  birmingham: [{ taken: "2026-12-13T19:00" }, { taken: "2026-12-15T11:00" }],
};
const of = (s) => photos[s.id] || [];

test("a stop's days run on to the day the next stop starts", () => {
  const days = stopDays([london, brum], of);
  assert.deepEqual(days, [{ from: "2026-12-12", to: "2026-12-13" }, { from: "2026-12-13", to: "2026-12-15" }]);
  assert.equal(daysText(days[0]), "2026-12-12/2026-12-13");
});

test("a date set on a stop is kept as written", () => {
  const days = stopDays([{ ...london, date: "2026-12-12" }, brum], of);
  assert.deepEqual(days[0], { from: "2026-12-12", to: "2026-12-12" });
  assert.equal(daysText(days[0]), "2026-12-12");
  // and the stop before a dated stop runs on to its date
  assert.deepEqual(stopDays([london, { ...brum, date: "2026-12-14/2026-12-15" }], of)[0], { from: "2026-12-12", to: "2026-12-14" });
});

test("a stop with no date and no photos has no days, and is skipped over", () => {
  const empty = { id: "empty", lat: 52, lng: -1 };
  assert.deepEqual(stopDays([london, empty, brum], of), [{ from: "2026-12-12", to: "2026-12-13" }, null, { from: "2026-12-13", to: "2026-12-15" }]);
});

test("for display, a stop with no date and no photos takes its days from the stops either side", () => {
  const empty = { id: "empty", lat: 52, lng: -1 };
  const shown = fillDays([{ from: "2014-09-08", to: "2014-09-09" }, null, { from: "2014-09-09", to: "2014-09-11" }]);
  assert.deepEqual(shown[1], { from: "2014-09-09", to: "2014-09-09", guess: true });
  assert.deepEqual(fillDays(stopDays([london, empty], of))[1], { from: "2026-12-12", to: "2026-12-12", guess: true });
  assert.deepEqual(fillDays([null, null]), [null, null]);
});

test("on a travel day a photo goes to the nearest stop as the crow flies", () => {
  const stops = [london, brum], days = stopDays(stops, of);
  assert.equal(nearestStop(stops, days, oxford, "2026-12-13").stop.id, "london");
  assert.equal(nearestStop(stops, days, [52.45, -1.93], "2026-12-13").stop.id, "birmingham");
});

test("a revisited place goes to the visit that covers the day", () => {
  const back = { id: "london-again", lat: 51.507, lng: -0.128 };
  const stops = [london, brum, back];
  const days = stopDays(stops, (s) => (s.id === "london-again" ? [{ taken: "2026-12-16T09:00" }] : of(s)));
  assert.equal(nearestStop(stops, days, [51.5, -0.12], "2026-12-12").stop.id, "london");
  assert.equal(nearestStop(stops, days, [51.5, -0.12], "2026-12-16").stop.id, "london-again");
});

test("a stop's places count as part of it, and the place is given", () => {
  const far = { id: "far", lat: 52.2, lng: 0.12, places: [{ id: "spot", lat: 51.76, lng: -1.25 }] };
  const near = nearestStop([london, far], [null, null], oxford, "");
  assert.equal(near.stop.id, "far");
  assert.equal(near.at, "spot");
});

test("beyond the limit: another stop in reach, the day's stop, or nothing", () => {
  const stops = [london, brum], days = stopDays(stops, of);
  const paris = [48.857, 2.352];
  assert.equal(nearestStop(stops, days, paris, "2026-12-12", 60).stop.id, "london"); // a day trip: the day's stop
  assert.equal(nearestStop(stops, days, paris, "2027-01-01", 60), null);
  assert.equal(nearestStop(stops, days, [52.45, -1.93], "2026-12-12", 60).stop.id, "birmingham"); // dates off
});

test("with no location, a shared day goes to the stop with photos closest in time", () => {
  const stops = [london, brum], days = stopDays(stops, of);
  assert.equal(stopByTime(stops, days, "2026-12-13T06:00", of).id, "london");
  assert.equal(stopByTime(stops, days, "2026-12-13T21:00", of).id, "birmingham");
  assert.equal(stopByTime(stops, days, "2026-12-14T12:00", of).id, "birmingham");
  assert.equal(stopByTime(stops, days, "2027-01-01T12:00", of), null);
});
