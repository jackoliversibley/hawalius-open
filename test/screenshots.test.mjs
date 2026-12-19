import { test } from "node:test";
import assert from "node:assert/strict";
import { screenshotReason, isScreenshot, looksLikeScreenshot, isBlank, unlink } from "../scripts/screenshots.mjs";


test("a file being imported is a screenshot by its name, its Exif tag or being a PNG with no camera", () => {
  assert.equal(screenshotReason({ name: "Screenshot 2024-08-23 at 14.08.14.png" }), "name");
  assert.equal(screenshotReason({ name: "Bildschirmfoto 2024-08-23.jpg", meta: { Make: "Apple" } }), "name");
  assert.equal(screenshotReason({ name: "IMG_0412.HEIC", meta: { UserComment: "Screenshot" } }), "tag");
  assert.equal(screenshotReason({ name: "IMG_0412.PNG", type: "image/png", meta: null }), "png");
  assert.equal(isScreenshot({ name: "IMG_0045.JPG", type: "image/jpeg", meta: { Make: "Apple", Model: "iPhone 13" } }), false);
  assert.equal(isScreenshot({ name: "IMG-20240801-WA0003.jpg", type: "image/jpeg", meta: null }), false);
  assert.equal(isScreenshot({ name: "pano.png", type: "image/png", meta: { Make: "Apple" } }), false);
});

test("a photo already in a trip looks like a screenshot when it is phone-screen shaped and has no location", () => {
  assert.equal(looksLikeScreenshot({ w: 739, h: 1600 }), true);
  assert.equal(looksLikeScreenshot({ w: 739, h: 1600, lat: 49.2, lng: -123.1 }), false);
  assert.equal(looksLikeScreenshot({ w: 1200, h: 1600 }), false);
  assert.equal(looksLikeScreenshot({ w: 900, h: 1600 }), false);
  assert.equal(looksLikeScreenshot({ w: 1600, h: 352 }), false);
  assert.equal(looksLikeScreenshot({ w: 1200, h: 1600, file: "Screenshot 1.jpg" }), true);
});

test("taking a photo out of a trip takes it off every hero and photo order", () => {
  const trip = { hero: "a", stops: [{ hero: "a", photoOrder: ["a", "b"], places: [{ hero: "a" }], arrive: { waypoints: [{ hero: "a" }] } }, { photoOrder: ["a"] }] };
  unlink(trip, "a");
  assert.deepEqual(trip, { stops: [{ photoOrder: ["b"], places: [{}], arrive: { waypoints: [{}] } }, {}] });
});

test("a blank photo is one colour all over: black, white, or a dark pocket shot, but not a night scene", () => {
  const tone = (rgb) => Array(16).fill(rgb).join("");
  assert.equal(isBlank({ tone: tone("000000"), quality: { contrast: 0 } }), true);
  assert.equal(isBlank({ tone: tone("ffffff"), quality: { contrast: 0 } }), true);
  assert.equal(isBlank({ tone: tone("0f140c"), quality: { contrast: 5 } }), true);
  assert.equal(isBlank({ tone: tone("0a0a0a"), quality: { contrast: 14 } }), true);
  assert.equal(isBlank({ tone: tone("0a0a0a"), quality: { contrast: 45 } }), false);
  assert.equal(isBlank({ tone: tone("8a9aa0"), quality: { contrast: 21 } }), false);
  assert.equal(isBlank({ tone: "000000".repeat(8) + "ffffff".repeat(8), quality: { contrast: 10 } }), false);
  assert.equal(isBlank({}), false);
  // A finger over the lens: dark red with a brighter middle, but no edges at all (summer-2026 img-0443).
  const finger = { tone: "241018351d2538242c2f232b2d1921452b3449333b372b3530212a4731394b363f372d382f252f3d2c363d2e372f2631", quality: { sharpness: 9, contrast: 17 } };
  assert.equal(isBlank(finger), true);
  assert.equal(isBlank({ ...finger, quality: { sharpness: 30, contrast: 17 } }), false);
  assert.equal(isBlank({ ...finger, quality: { sharpness: 9, contrast: 40 } }), false);
});
