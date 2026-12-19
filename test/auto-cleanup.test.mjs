// Automatic clean-up settings (scripts/cleanup.mjs): site-wide defaults, a trip's own, what gets hidden, and the API.
import test from "node:test";
import assert from "node:assert/strict";
import { api } from "../worker/index.js";
import { MemoryStore } from "../worker/gate/store.js";
import { CLEANUP_DEFAULTS, normalise, problems, settingsOf, ownSettings, useOwn, useSite, bestSet, plan, planCount } from "../scripts/cleanup.mjs";
import { validate } from "../scripts/validate.mjs";
import { withEdits, checkEdits, tidyEdits } from "../scripts/faces.mjs";
import { crowd } from "../scripts/photo-filter.mjs";

test("normalise fills in the defaults and keeps values in range", () => {
  assert.deepEqual(normalise(null), { ...CLEANUP_DEFAULTS, best: { ...CLEANUP_DEFAULTS.best } });
  const x = normalise({ screenshots: false, similar: 120, keep: 5, people: 0, best: { apple: 7, docs: false } });
  assert.equal(x.screenshots, false);
  assert.equal(x.similar, 99);
  assert.equal(x.keep, 0);
  assert.equal(x.people, 1);
  assert.equal(x.best.apple, 7);
  assert.equal(x.best.docs, false);
  assert.equal(x.best.quality, CLEANUP_DEFAULTS.best.quality);
});

test("a trip follows the site until it has its own settings, and old Best photos weights count as its own", () => {
  const site = normalise({ similar: 90, keep: 1 });
  assert.equal(settingsOf({}, site).similar, 90);
  assert.equal(ownSettings({}), false);
  const own = { cleanup: { similar: 70 } };
  assert.equal(ownSettings(own), true);
  assert.equal(settingsOf(own, site).similar, 70);
  assert.equal(settingsOf(own, site).keep, 1); // anything it doesn't set comes from the site
  const old = { bestOf: { apple: 10, who: ["p1"] } };
  assert.equal(ownSettings(old), true);
  assert.equal(settingsOf(old, site).best.apple, 10);
  assert.deepEqual(bestSet(old, site).who, ["p1"]);
  // Change from site-wide defaults: a copy of what it follows now, and the old weights move into it.
  const t = useOwn(structuredClone(old), site);
  assert.equal(t.cleanup.best.apple, 10);
  assert.equal(t.cleanup.similar, 90);
  assert.deepEqual(t.bestOf, { who: ["p1"] });
  // Back to site-wide defaults: who counts stays.
  useSite(t);
  assert.equal(t.cleanup, undefined);
  assert.deepEqual(t.bestOf, { who: ["p1"] });
  assert.equal(ownSettings(t), false);
});

test("validate checks a trip's own clean-up settings", () => {
  const trip = { id: "x", title: "X", stops: [{ id: "a", name: "A", lat: 0, lng: 0 }] };
  assert.deepEqual(validate({ ...trip, cleanup: { screenshots: true, similar: 80, keep: 2, people: 4, best: { apple: 30, docs: false } } }), []);
  assert.ok(validate({ ...trip, cleanup: { similar: 20 } }).some((p) => p.includes("cleanup")));
  assert.ok(problems({ colour: true }).length);
  assert.ok(problems({ best: { apple: 101 } }).length);
});

const tone = (v) => v.toString(16).padStart(2, "0").repeat(48);
const photo = (src, extra = {}) => ({ src, hash: "0f0f0f0f0f0f0f0f", tone: tone(120), quality: { sharpness: 50, contrast: 40 }, score: 50, taken: "2026-08-01T10:00:00", stop: "a", lat: 1, lng: 1, ...extra });

test("plan finds screenshots, one-colour photos and all but the best of similar ones, leaving heroes and hand-made choices alone", () => {
  const trip = { id: "x", stops: [{ id: "a", hero: "photos/x/hero.jpg" }] };
  const photos = [
    photo("photos/x/a.jpg", { score: 90 }),
    photo("photos/x/b.jpg", { score: 60 }),
    photo("photos/x/c.jpg", { score: 40, manual: ["hidden"] }), // shown again by hand
    photo("photos/x/hero.jpg", { score: 10 }),
    { src: "photos/x/shot.jpg", w: 1179, h: 2556 }, // a phone screen's shape with no location
    photo("photos/x/pocket.jpg", { tone: tone(3), quality: { contrast: 2 }, hash: "ffff0000ffff0000" }),
  ];
  const off = plan(trip, photos, normalise(null));
  assert.deepEqual(off.screenshots.map((p) => p.src), ["photos/x/shot.jpg"]);
  assert.deepEqual(off.blank.map((p) => p.src), ["photos/x/pocket.jpg"]);
  assert.equal(off.similar.length, 0); // keep is off by default
  const on = plan(trip, photos, normalise({ keep: 1, screenshots: false, blank: false }));
  assert.equal(on.screenshots.length + on.blank.length, 0);
  // the hero is best of the group and kept; a hidden-by-choice photo and the hero are never hidden
  assert.deepEqual(on.similar.map((p) => p.src).sort(), ["photos/x/a.jpg", "photos/x/b.jpg"]);
  const two = plan(trip, photos, normalise({ keep: 2 }));
  assert.deepEqual(two.similar.map((p) => p.src), ["photos/x/b.jpg"]);
  // only: just the groups new photos join
  assert.equal(planCount(plan(trip, photos, normalise({ keep: 1 }), { only: new Set(), what: ["similar"] })), 0);
});

test("a person's chosen photo is kept with the people fixes and shown across trips", () => {
  assert.deepEqual(checkEdits({ cover: { p1: { src: "photos/x/a.jpg", thumb: "photos/x/a-thumb.jpg", x: 40, y: 30 } } }), []);
  assert.ok(checkEdits({ cover: { p1: { src: "../a.jpg", x: 40, y: 30 } } }).length);
  assert.ok(checkEdits({ cover: { p1: { src: "photos/x/a.jpg", x: 140, y: 30 } } }).length);
  const ed = tidyEdits({ merged: { p2: "p1" }, cover: { p2: { src: "photos/x/a.jpg", x: 40.4, y: 30 } } });
  assert.deepEqual(ed.cover, { p2: { src: "photos/x/a.jpg", x: 40, y: 30 } });
  const sig = withEdits({ people: [{ id: "p1", photos: 3 }, { id: "p2", photos: 2 }], photos: { "photos/x/a.jpg": { people: ["p2"] } } }, { ...ed, names: { p1: "Ada" } });
  assert.deepEqual(sig.people.find((q) => q.id === "p1").cover, { src: "photos/x/a.jpg", x: 40, y: 30 });
  const cr = crowd({ x: sig });
  assert.equal(cr.get("@Ada").cover.trip, "x");
});

// The API: everyone signed in reads the site-wide settings; only a site admin changes them.
function bucket() {
  const m = new Map();
  return {
    m,
    async get(k) { return m.has(k) ? { json: async () => JSON.parse(m.get(k)), text: async () => m.get(k) } : null; },
    async put(k, v) { m.set(k, typeof v === "string" ? v : String(v)); return {}; },
    async list() { return { objects: [], truncated: false }; },
    async delete(k) { m.delete(k); },
  };
}
test("site-wide settings: read by anyone signed in, changed by site admins only", async () => {
  const MEDIA = bucket();
  const env = { MEDIA, ASSETS: { fetch: async () => new Response("[]", { status: 404 }) } };
  const deps = { store: new MemoryStore() };
  const call = (user, method, body) => api(new Request("https://x/api/settings/cleanup", { method, ...(body ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } } : {}) }), env, new URL("https://x/api/settings/cleanup"), user, deps);
  const got = await (await call({ id: "u1" }, "GET")).json();
  assert.equal(got.similar, 85);
  assert.equal((await call({ id: "u1" }, "PUT", { similar: 70 })).status, 403);
  assert.equal((await call({ id: "a", admin: true }, "PUT", { similar: 20 })).status, 400);
  const put = await call({ id: "a", admin: true }, "PUT", { similar: 70, keep: 1 });
  assert.equal(put.status, 200);
  assert.equal((await (await call({ id: "u1" }, "GET")).json()).similar, 70);
});
