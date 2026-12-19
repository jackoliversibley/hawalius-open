// The globe's travel stats count against src/world-facts.js: it must list the UN's 193 members, and give every country
// in the world map a continent, by the names the map uses.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const ctx = { window: {} };
vm.runInNewContext(readFileSync("src/world-facts.js", "utf8"), ctx);
const facts = ctx.window.TM_WORLD;
const names = new Set(JSON.parse(readFileSync("public/geo/world.json", "utf8")).features.map((f) => f.properties.NAME));

test("the UN list has 193 members, each a country on the map", () => {
  assert.equal(facts.UN.size, 193);
  assert.deepEqual([...facts.UN].filter((n) => !names.has(n)), []);
});

test("every country on the map has one of seven continents", () => {
  assert.deepEqual([...names].filter((n) => !facts.continentOf[n]), []);
  assert.equal(facts.continents.length, 7);
});
