import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

test("train legs follow the railway Overpass returns, or give up", async () => {
  const { rail } = await import("../scripts/geometry.mjs");
  const line = Array.from({ length: 21 }, (_, n) => ({ lat: 21 + n * 0.25, lon: 105.8 + Math.sin(n / 3) * 0.3 }));
  const real = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ elements: [{ type: "way", geometry: line.slice(0, 11) }, { type: "way", geometry: line.slice(10) }] }) });
    const path = await rail("x", { by: "train", stops: [[21, 105.8], [26, 105.8 + Math.sin(20 / 3) * 0.3]] });
    assert.ok(path.length > 10, "follows the line");
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ elements: [] }) });
    assert.equal(await rail("x", { by: "train", stops: [[21, 105.8], [26, 106]] }), null);
  } finally { globalThis.fetch = real; }
});

test("photoOrder is a list of photo paths", async () => {
  const { validate } = await import("../scripts/validate.mjs");
  const t = JSON.parse((await import("node:fs")).readFileSync("trips/highlands-2024.json", "utf8"));
  const ok = structuredClone(t); ok.stops[0].photoOrder = ["photos/a.jpg"];
  const bad = structuredClone(t); bad.stops[0].photoOrder = "photos/a.jpg";
  assert.equal(validate(ok).length, validate(t).length);
  assert.ok(validate(bad).length > validate(t).length);
});
