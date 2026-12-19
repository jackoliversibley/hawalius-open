// A finger over part of the lens (scripts/likeness.mjs fingerArea) and numbers read in photos (scripts/text-math.mjs),
// and how the clean-up uses them (scripts/cleanup.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { measurePixels } from "../scripts/likeness.mjs";
import { isFinger, hasNumbers, FINGER_RULE } from "../scripts/screenshots.mjs";
import { FINGER, fingerprintPixels } from "../scripts/likeness.mjs";
import * as X from "../scripts/text-math.mjs";
import { plan, normalise, problems } from "../scripts/cleanup.mjs";

// A detailed scene (a fine checkerboard), w by h, RGBA.
function scene(W = 400, H = 300) {
  const px = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4, v = ((x >> 2) + (y >> 2)) % 2 ? 200 : 40; px[i] = v; px[i + 1] = v; px[i + 2] = v + 20; px[i + 3] = 255; }
  return px;
}
const paint = (px, W, H, inside, rgb) => { for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (inside(x, y)) { const i = (y * W + x) * 4; [px[i], px[i + 1], px[i + 2]] = rgb(x, y); } return px; };

test("a soft, red, shaded patch at a corner is a finger; a lit wall, a warm sky, a sharp photo and blue aren't", () => {
  assert.equal(measurePixels(scene(), 400, 300).finger, 0);
  const corner = (x, y) => Math.hypot(x, 300 - y) < 140, t = (x, y) => Math.hypot(x, 300 - y) / 140;
  // A finger on the lens, lit from behind: red (green close to blue), darker than the scene around it, and out of
  // focus, so its edge fades into the scene over about 30 pixels.
  const blur = (x, y, rgb) => { const a = Math.min(1, (140 - Math.hypot(x, 300 - y)) / 30); return rgb.map((v) => a * v + (1 - a) * 120); };
  const finger = paint(scene(), 400, 300, corner, (x, y) => blur(x, y, [100 - 30 * t(x, y), 38 - 10 * t(x, y), 32 - 10 * t(x, y)]));
  const f = measurePixels(finger, 400, 300).finger;
  assert.ok(f >= 8 && f <= 20, `finger ${f}`);
  assert.equal(isFinger({ finger: f, fingerRule: FINGER_RULE }), true);
  assert.equal(fingerprintPixels(finger, 400, 300, 4).fingerRule, FINGER_RULE);
  assert.equal(FINGER.rule, FINGER_RULE);
  // A number from the first rule (which hid sunsets and lit walls) doesn't count until it is measured again.
  assert.equal(isFinger({ finger: f }), false);
  assert.equal(isFinger({ finger: f, fingerRule: 1 }), false);
  // The same patch in orange or beige and brighter than the scene (a lit wall, a glowing sky, a face in focus).
  const wall = paint(scene(), 400, 300, corner, (x, y) => [230 - 20 * t(x, y), 190 - 20 * t(x, y), 150 - 20 * t(x, y)]);
  assert.equal(measurePixels(wall, 400, 300).finger, 0);
  // Red but as bright as the scene around it (a red tablecloth or guitar).
  const red = paint(scene(), 400, 300, corner, () => [230, 90, 85]);
  assert.equal(measurePixels(red, 400, 300).finger, 0);
  const sunset = paint(scene(), 400, 300, (x, y) => y < 90, (x, y) => [240, 150 - y / 3, 90]);
  assert.equal(measurePixels(sunset, 400, 300).finger, 0);
  // Blue (a sky in a corner) isn't skin.
  const blue = paint(scene(), 400, 300, corner, () => [60, 80, 140]);
  assert.equal(measurePixels(blue, 400, 300).finger, 0);
  assert.equal(isFinger({}), false);
  assert.equal(isFinger({ finger: 1, fingerRule: FINGER_RULE }), false);
});

test("numbers: the detector's size and boxes, and reading a line", () => {
  assert.deepEqual(X.detectorSize(1600, 1200), [960, 736]);
  assert.deepEqual(X.detectorSize(100, 50), [96, 64]);
  const w = 40, h = 20, prob = new Float32Array(w * h);
  for (let y = 5; y < 12; y++) for (let x = 4; x < 30; x++) prob[y * w + x] = 0.9;
  prob[0] = 0.9; // a speck: too small to be a line
  const b = X.boxes(prob, w, h);
  assert.equal(b.length, 1);
  assert.ok(b[0].x < 4 && b[0].y < 5 && b[0].x + b[0].w > 30 && b[0].score > 0.8);
  assert.deepEqual(X.lineSize(200, 40), [240, 48]);
  // Classes: 0 blank, 1 "1", 2 "2", 3 "a", 4 space. Steps: 1 1 blank 1 2 a.
  const dict = ["1", "2", "a"], C = 5, steps = [1, 1, 0, 1, 2, 3];
  const probs = new Float32Array(steps.length * C);
  steps.forEach((c, t) => { probs[t * C + c] = 0.95; });
  const line = X.readLine(probs, steps.length, C, dict);
  assert.equal(line.text, "112a");
  assert.equal(line.digits, 3);
  assert.ok(Math.abs(line.sure - 0.95) < 1e-6);
  const unsure = probs.map((v) => (v ? 0.4 : 0));
  assert.equal(X.readLine(unsure, steps.length, C, dict).digits, 0);
  assert.deepEqual(X.dictionary("1\n2\na\n"), ["1", "2", "a"]);
});

test("the clean-up hides fingers and photos full of numbers, by its settings", () => {
  const photos = [{ src: "a", finger: 12, fingerRule: FINGER_RULE }, { src: "b", digits: 9 }, { src: "c", digits: 2 }, { src: "d" }, { src: "e", finger: 12 }];
  const trip = { stops: [] };
  const on = plan(trip, photos, normalise({ finger: true, numbers: 3 }));
  assert.deepEqual(on.finger.map((p) => p.src), ["a"]);
  assert.deepEqual(on.numbers.map((p) => p.src), ["b"]);
  const off = plan(trip, photos, normalise({ finger: false }));
  assert.equal(off.finger.length + off.numbers.length, 0);
  assert.equal(normalise({}).numbers, 0);
  assert.equal(normalise({}).finger, false); // off until tuned on real photos
  assert.equal(hasNumbers({ digits: 4 }, 3), true);
  assert.equal(hasNumbers({ digits: 4 }, 0), false);
  assert.deepEqual(problems({ finger: true, numbers: 5 }), []);
  assert.equal(problems({ numbers: 99 }).length, 1);
});

test("panoramas never lead while the setting is on, but still beat a photo with no score", async () => {
  const { markPanoramas, leadRank, isPanorama } = await import("../scripts/likeness.mjs");
  const pano = { src: "p", w: 4000, h: 1500, best: 95 }, normal = { src: "n", w: 4000, h: 3000, best: 40 }, tall = { src: "t", w: 900, h: 2400 };
  assert.equal(isPanorama(pano), true);
  assert.equal(isPanorama(tall), true);
  assert.equal(isPanorama(normal), false);
  assert.equal(markPanoramas({ stops: [] }, [pano, normal, tall], true), 2);
  assert.ok(leadRank(normal) > leadRank(pano));
  assert.ok(leadRank(pano) > leadRank({ src: "x" }));
  markPanoramas({ stops: [] }, [pano, normal, tall], false);
  assert.equal(pano.pano, undefined);
  assert.ok(leadRank(pano) > leadRank(normal));
  assert.equal(normalise({}).best.panoramas, true);
  assert.deepEqual(problems({ best: { panoramas: false } }), []);
});

test("the more people tagged in a photo, the better it leads", async () => {
  const { bestScore, BEST_DEFAULTS } = await import("../scripts/likeness.mjs");
  const p = { score: 50 };
  const one = bestScore(p, { people: ["p1"] }, { ...BEST_DEFAULTS, people: 0 });
  const four = bestScore(p, { people: ["p1", "p2", "p3", "p4"] }, { ...BEST_DEFAULTS, people: 0 });
  const five = bestScore(p, { people: ["p1", "p2", "p3", "p4", "p5"] }, { ...BEST_DEFAULTS, people: 0 });
  assert.ok(four > one && one > bestScore(p, {}, BEST_DEFAULTS));
  assert.equal(five, four);
  assert.equal(bestScore(p, { people: ["p1", "p2"] }, { ...BEST_DEFAULTS, people: 0, group: 0 }), 50);
  assert.equal(normalise({}).best.group, 25);
});
