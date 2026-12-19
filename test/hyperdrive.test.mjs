// Hyperdrive's loop and its systems (src/hyperdrive.js): the parts that need no canvas.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const box = {};
vm.runInNewContext(readFileSync(new URL("../src/hyperdrive.js", import.meta.url), "utf8"), { window: box, performance: { now: () => 0 } });
const HY = box.TMHyperdrive, { HD, HD_CYCLE, SYSTEMS } = HY;

test("17 systems, each with a name, a note from Earth and a sky of its own", () => {
  assert.equal(SYSTEMS.length, 17);
  assert.equal(new Set(SYSTEMS.map((s) => s.name)).size, 17);
  assert.equal(new Set(SYSTEMS.map((s) => JSON.stringify(s.sky))).size, 17);
  for (const s of SYSTEMS) {
    assert.ok(s.note && !s.note.includes("\u2014"), s.name);
    assert.ok(s.planets.length && s.planets.filter((p) => p.hero).length === 1, s.name);
  }
});

test("some systems have two or more suns, some have ships, one has a great galaxy", () => {
  assert.ok(SYSTEMS.some((s) => s.suns.length === 2));
  assert.ok(SYSTEMS.some((s) => s.suns.length === 3));
  assert.ok(SYSTEMS.filter((s) => s.ships).length >= 4);
  assert.ok(SYSTEMS.some((s) => s.andromeda));
  assert.ok(SYSTEMS.some((s) => s.suns.some((x) => x.kind === "hole")));
});

test("the loop cruises, counts, jumps and arrives in the next system", () => {
  assert.equal(HY.stateAt(0, 3, 17).phase, "cruise");
  assert.equal(HY.stateAt(0, 3, 17).first, true);
  assert.equal(HY.stateAt(HD.cruise + 1, 3, 17).phase, "count");
  assert.equal(HY.stateAt(HD.cruise + HD.count + 1, 3, 17).phase, "jump");
  const next = HY.stateAt(HD_CYCLE + 1, 16, 17);
  assert.deepEqual([next.i, next.phase, next.first], [0, "cruise", false]);
});

test("the world only ever travels forwards through a system, and arrives from far behind it", () => {
  let last = -Infinity;
  for (let t = HD_CYCLE; t < HD_CYCLE * 2; t += 50) {
    const d = HY.travel(HY.stateAt(t, 0, 17));
    assert.ok(d >= last, `went backwards at ${t}`);
    last = d;
  }
  assert.ok(HY.travel(HY.stateAt(HD_CYCLE, 0, 17)) < -10);
  assert.ok(last > 5, "it has passed everything by the end of the jump"); // the sun is the farthest thing, at 3.6
});

test("held for the tour, it stays cruising until it is told to jump, then arrives in the next system", () => {
  const h = HY.create();
  h.seek(0, 4, 5000);
  h.hold(true);
  for (let t = 0; t < HD_CYCLE * 3; t += 500) { const s = h.state(t); assert.deepEqual([s.i, s.phase], [4, "cruise"]); }
  const at = HD_CYCLE * 3;
  h.jump(at);
  assert.equal(h.state(at + 10).phase, "jump");
  const s = h.state(at + HD.jump + 10);
  assert.deepEqual([s.i, s.phase, s.first], [5, "cruise", false]);
  for (let t = at + HD.jump; t < at + HD_CYCLE * 3; t += 500) assert.deepEqual([h.state(t).i, h.state(t).phase], [5, "cruise"]);
  h.hold(false);
});
