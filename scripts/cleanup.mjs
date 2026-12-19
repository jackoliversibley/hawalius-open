// Automatic clean-up: what the site hides by itself, how alike photos must be to count as
// similar, which photos count as the best and when someone is suggested as a person. One set of site-wide defaults,
// set by a site admin in the Photo manager (R2 settings/cleanup.json); every trip follows them unless its admins
// choose "Change from site-wide defaults", which gives the trip its own copy in trip.cleanup.
// Plain ES module with no dependencies of its own beyond the two below, so the browser, Node and the Worker share it.
import { groups, keepBest, BEST_DEFAULTS, BEST_MIX, BEST_BONUS } from "./likeness.mjs";
import { looksLikeScreenshot, isBlank, isFinger, hasNumbers } from "./screenshots.mjs";

//   screenshots  hide screenshots (the guide and npm run photos as they come in; Run clean-up for older ones)
//   blank        hide photos that are one colour all over, such as one taken in a pocket
//   finger       hide photos with a finger over part of the lens (isFinger)
//   numbers      hide photos with more than this many numbers in them (signs, receipts, tickets); 0 is off. Needs
//                the photo read for text (Photo manager > Read numbers, photo.digits)
//   similar      how alike photos must be to group as similar, 50 to 99 (%)
//   keep         keep only the best 1 or 2 of each group of similar photos and hide the rest; 0 leaves them all
//   people       suggest someone as a person once they are in at least this many photos of a trip
//   best         what makes a photo the best: the weights of Edit trip's Best photos, and docs (push documents down)
export const CLEANUP_DEFAULTS = Object.freeze({
  screenshots: true, blank: true, finger: false, numbers: 0, similar: 85, keep: 0, people: 3,
  best: Object.freeze({ quality: BEST_DEFAULTS.quality, apple: BEST_DEFAULTS.apple, aesthetic: BEST_DEFAULTS.aesthetic, people: BEST_DEFAULTS.people, favourite: BEST_DEFAULTS.favourite, group: BEST_DEFAULTS.group, docs: BEST_DEFAULTS.docs, panoramas: true }),
});
export const WEIGHTS = [...BEST_MIX, ...BEST_BONUS];

export const NUMBERS_MAX = 30;
const int = (v, lo, hi, d) => (Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : d);
const bool = (v, d) => (typeof v === "boolean" ? v : d);

// A complete, tidy set of settings from whatever was stored (missing or wrong values take the default).
export function normalise(x, base = CLEANUP_DEFAULTS) {
  const o = x && typeof x === "object" && !Array.isArray(x) ? x : {};
  const b = o.best && typeof o.best === "object" ? o.best : {};
  const best = {};
  for (const k of WEIGHTS) best[k] = int(b[k], 0, 100, base.best[k]);
  best.docs = bool(b.docs, base.best.docs);
  best.panoramas = bool(b.panoramas, base.best.panoramas ?? true);
  return { screenshots: bool(o.screenshots, base.screenshots), blank: bool(o.blank, base.blank), finger: bool(o.finger, base.finger),
    numbers: int(o.numbers, 0, NUMBERS_MAX, base.numbers), similar: int(o.similar, 50, 99, base.similar),
    keep: [0, 1, 2].includes(o.keep) ? o.keep : base.keep, people: int(o.people, 1, 20, base.people), best };
}

// Problems with a trip's own settings, for scripts/validate.mjs: [] when fine.
export function problems(x) {
  if (x === undefined) return [];
  if (!x || typeof x !== "object" || Array.isArray(x)) return ["should be an object"];
  const out = [];
  const known = new Set(["screenshots", "blank", "finger", "numbers", "similar", "keep", "people", "best"]);
  for (const k of Object.keys(x)) if (!known.has(k)) out.push(`unknown setting "${k}"`);
  if (x.numbers !== undefined && !(Number.isInteger(x.numbers) && x.numbers >= 0 && x.numbers <= NUMBERS_MAX)) out.push(`numbers should be a whole number from 0 (off) to ${NUMBERS_MAX}`);
  for (const k of ["screenshots", "blank", "finger"]) if (x[k] !== undefined && typeof x[k] !== "boolean") out.push(`${k} should be true or false`);
  if (x.similar !== undefined && !(Number.isInteger(x.similar) && x.similar >= 50 && x.similar <= 99)) out.push("similar should be a whole number from 50 to 99");
  if (x.keep !== undefined && ![0, 1, 2].includes(x.keep)) out.push("keep should be 0, 1 or 2");
  if (x.people !== undefined && !(Number.isInteger(x.people) && x.people >= 1 && x.people <= 20)) out.push("people should be a whole number from 1 to 20");
  if (x.best !== undefined) {
    if (!x.best || typeof x.best !== "object" || Array.isArray(x.best)) out.push("best should be an object");
    else {
      for (const k of Object.keys(x.best)) if (!WEIGHTS.includes(k) && k !== "docs" && k !== "panoramas") out.push(`unknown best setting "${k}"`);
      for (const k of WEIGHTS) if (x.best[k] !== undefined && !(Number.isInteger(x.best[k]) && x.best[k] >= 0 && x.best[k] <= 100)) out.push(`best.${k} should be a whole number from 0 to 100`);
      for (const k of ["docs", "panoramas"]) if (x.best[k] !== undefined && typeof x.best[k] !== "boolean") out.push(`best.${k} should be true or false`);
    }
  }
  return out;
}

// Before these settings, a trip admin could set Best photos weights on a trip (trip.bestOf). A trip that has them
// and no trip.cleanup keeps them: it counts as having its own settings.
const oldWeights = (trip) => !!trip?.bestOf && typeof trip.bestOf === "object" && WEIGHTS.some((k) => Number.isFinite(trip.bestOf[k]));

// Whether a trip has its own settings rather than the site-wide ones.
export const ownSettings = (trip) => !!(trip?.cleanup && typeof trip.cleanup === "object") || oldWeights(trip);

// The settings a trip goes by: its own when it has them, else the site's.
export function settingsOf(trip, site) {
  const s = normalise(site);
  if (trip?.cleanup && typeof trip.cleanup === "object") return normalise(trip.cleanup, s);
  if (oldWeights(trip)) return normalise({ ...s, best: { ...s.best, ...Object.fromEntries(WEIGHTS.filter((k) => Number.isFinite(trip.bestOf[k])).map((k) => [k, trip.bestOf[k]])), ...(typeof trip.bestOf.docs === "boolean" ? { docs: trip.bestOf.docs } : {}) } }, s);
  return s;
}

// "Change from site-wide defaults": the trip gets its own copy of what it follows now.
export function useOwn(trip, site) {
  trip.cleanup = settingsOf(trip, site);
  stripWeights(trip);
  return trip;
}
// "Back to site-wide defaults": the trip's own settings go, and so do any old weights (who counts stays).
export function useSite(trip) {
  delete trip.cleanup;
  stripWeights(trip);
  return trip;
}
function stripWeights(trip) {
  if (!trip.bestOf || typeof trip.bestOf !== "object") return;
  for (const k of [...WEIGHTS, "docs"]) delete trip.bestOf[k];
  if (!trip.bestOf.who?.length) delete trip.bestOf;
}

// The best-photo settings likeness.mjs bestScore takes: the weights from these settings, who counts from the trip.
export function bestSet(trip, site) {
  const s = settingsOf(trip, site);
  return { ...s.best, who: Array.isArray(trip?.bestOf?.who) ? trip.bestOf.who.filter((x) => typeof x === "string") : [] };
}

// Every photo of a trip with the stop it is on and whether it leads something (a hero is never hidden).
export function entries(trip, photos) {
  const heroes = new Set([trip?.hero, ...(trip?.stops || []).flatMap((s) => [s.hero, ...(s.places || []).map((q) => q.hero), ...(s.arrive?.waypoints || []).map((w) => w.hero)])].filter(Boolean));
  return [
    ...(trip?.stops || []).flatMap((s) => (s.photos || []).map((p) => ({ p, stop: s.id }))),
    ...(photos || []).map((p) => ({ p, stop: p?.stop ?? null })),
  ].filter((x) => x.p?.src).map((x) => ({ ...x, hero: heroes.has(x.p.src) }));
}

// A photo someone showed or hid by hand is theirs to decide: the clean-up never changes it.
export const byHand = (p) => Array.isArray(p?.manual) && p.manual.includes("hidden");

// The clean-up's rules, in the order they run (a photo counts under the first that hides it).
export const RULES = ["screenshots", "blank", "finger", "numbers", "similar"];
// What the clean-up would hide in a trip, by these settings: { screenshots, blank, finger, numbers, similar } (lists
// of photos).
// only: when given, a Set of photos; similar groups are only cleaned up when they hold one of them (new photos).
// what: which rules to run; all of them by default.
export function plan(trip, photos, set, { only = null, what = RULES } = {}) {
  const s = normalise(set), all = entries(trip, photos);
  const free = (x) => !x.p.hidden && !x.hero && !byHand(x.p) && (!only || only.has(x.p));
  const out = Object.fromEntries(RULES.map((k) => [k, []]));
  const taken = new Set();
  if (s.screenshots && what.includes("screenshots")) for (const x of all) if (free(x) && looksLikeScreenshot(x.p)) { out.screenshots.push(x.p); taken.add(x.p); }
  const rule = (k, on, test) => { if (on && what.includes(k)) for (const x of all) if (free(x) && !taken.has(x.p) && test(x.p)) { out[k].push(x.p); taken.add(x.p); } };
  rule("blank", s.blank, isBlank);
  rule("finger", s.finger, isFinger);
  rule("numbers", s.numbers > 0, (p) => hasNumbers(p, s.numbers));
  if (s.keep > 0 && what.includes("similar")) {
    for (const g of groups(all.filter((x) => !x.p.hidden && !taken.has(x.p)), s.similar / 100)) {
      if (only && !g.some((x) => only.has(x.p))) continue;
      for (const x of keepBest(g, s.keep).hide) if (!x.hero && !byHand(x.p)) out.similar.push(x.p);
    }
  }
  return out;
}
export const planPhotos = (pl) => RULES.flatMap((k) => pl[k] || []);
export const planCount = (pl) => planPhotos(pl).length;
// Hides what plan() found. Returns how many.
export function apply(pl) {
  const xs = planPhotos(pl);
  for (const p of xs) p.hidden = true;
  return xs.length;
}
