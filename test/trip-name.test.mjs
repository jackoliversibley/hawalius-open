import { test } from "node:test";
import assert from "node:assert/strict";
import { tripBareName, tripName, tripStartYear, tripYearTag } from "../scripts/trip-name.mjs";

test("years come out of trip titles", () => {
  for (const [from, to] of [
    ["Summer 2026", "Summer"], ["Canada and the US 2024", "Canada and the US"], ["Belgium (2023)", "Belgium"],
    ["2019 Korea", "Korea"], ["Ski 2024-25", "Ski"], ["Japan '19", "Japan"], ["Christmas in 2019", "Christmas"],
    ["New Zealand", "New Zealand"], ["2020", "2020"], ["Route 66", "Route 66"],
  ]) assert.equal(tripBareName(from), to, from);
});

test("the year goes before the name, short", () => {
  assert.equal(tripYearTag(2024), "’24");
  assert.equal(tripYearTag(2006), "’06");
  assert.equal(tripName({ title: "Summer 2026", stops: [{ date: "2026-07-02" }, { date: "2026-06-28" }] }), "’26 Summer");
  assert.equal(tripName({ title: "New Zealand", year: 2014, stops: [] }), "’14 New Zealand");
  assert.equal(tripName({ title: "Belgium", stops: [{ photos: [{ taken: "2023-04-02T10:00" }] }] }), "’23 Belgium");
  assert.equal(tripName({ title: "Somewhere", stops: [] }), "Somewhere");
  assert.equal(tripName({ title: "Summer 2022", short: "Summer", stops: [] }, { short: true }), "’22 Summer");
});

test("the stops' dates win over a year in the title", () => {
  assert.equal(tripStartYear({ title: "New Year 2025", stops: [{ date: "2024-12-30" }] }), 2024);
});
