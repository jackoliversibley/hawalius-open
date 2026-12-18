import { test } from "node:test";
import assert from "node:assert/strict";
import { screenshotReason, isScreenshot, looksLikeScreenshot, unlink } from "../scripts/screenshots.mjs";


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
