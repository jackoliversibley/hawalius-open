import { problems as cleanupProblems } from "./cleanup.mjs";
import { checkWalkthroughs } from "./shows.mjs";

const BY = ["flight", "campervan", "car", "ev", "road", "bus", "train", "ferry", "boat", "walk", "other"];
const point = (p) => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === "number") && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180;

// Checks a trip file so mistakes show up at build time, not as a blank map.
export function validate(t) {
  const out = [];
  const at = (where, msg) => out.push(`${t.id || "trip"}: ${where}: ${msg}`);
  if (!/^[a-z0-9-]+$/.test(t.id || "")) at("id", 'use lower-case letters, digits and hyphens, e.g. "japan-2019"');
  if (!t.title) at("title", "missing");
  if (!Array.isArray(t.stops) || !t.stops.length) { at("stops", "add at least one stop"); return out; }
  if (t.start && (typeof t.start.lat !== "number" || typeof t.start.lng !== "number")) at("start", "needs a name, lat and lng");
  if (t.end && (typeof t.end.lat !== "number" || typeof t.end.lng !== "number")) at("end", "needs a name, lat and lng");
  if (t.end?.arrive && !BY.includes(t.end.arrive.by || (t.end.arrive.legs ? "other" : ""))) at("end.arrive", "say how you got there, as a stop's arrive does");
  const ids = new Set();
  t.stops.forEach((s, i) => {
    const w = `stop ${i + 1} (${s.name || s.id})`;
    if (!/^[a-z0-9-]+$/.test(s.id || "")) at(w, "id must be lower-case letters, digits and hyphens");
    if (ids.has(s.id)) at(w, "id is used twice"); ids.add(s.id);
    if (!s.name) at(w, "name missing");
    if (typeof s.lat !== "number" || typeof s.lng !== "number" || Math.abs(s.lat) > 90 || Math.abs(s.lng) > 180) at(w, "lat and lng must be numbers");
    // Waypoints on the way in ("arrive": { "waypoints": [...] }, at most two) count as places of the stop.
    const wps = s.arrive?.waypoints || [];
    if (!Array.isArray(wps) || wps.length > 2) at(w, "arrive.waypoints is a list of at most two");
    for (const x of Array.isArray(wps) ? wps : []) {
      if (!/^[a-z0-9-]+$/.test(x.id || "") || !x.name || !point([x.lat, x.lng])) at(w, 'a waypoint needs "id", "name", "lat" and "lng"');
      if ((s.places || []).some((p) => p.id === x.id)) at(w, `waypoint "${x.id}" has the same id as a place`);
      if ("side" in x && typeof x.side !== "boolean") at(w, 'a waypoint\'s "side" must be true or false');
    }
    const places = new Set([...(s.places || []), ...(Array.isArray(wps) ? wps : [])].map((p) => p.id));
    const listed = Object.values(s.sections && typeof s.sections === "object" ? s.sections : {}).filter(Array.isArray).flat();
    if (s.sections !== undefined && (typeof s.sections !== "object" || Array.isArray(s.sections))) at(w, 'sections must be { "<section id>": "text" or [items] }');
    for (const [k, v] of Object.entries(s.sections && typeof s.sections === "object" ? s.sections : {})) {
      if (Array.isArray(t.sections) && !t.sections.some((x) => x.id === k)) at(w, `section "${k}" is not one of the trip's sections`);
      if (typeof v !== "string" && !Array.isArray(v)) at(w, `section "${k}" must be text or a list`);
    }
    for (const x of [...(s.stories || []), ...(s.memories || []), ...listed]) if (typeof x === "object" && x.at && !places.has(x.at)) at(w, `"${x.at}" is not one of this stop's places`);
    const legs = s.arrive?.legs || (s.arrive ? [s.arrive] : []);
    legs.forEach((l, n) => {
      if (l.by && !BY.includes(l.by)) at(w, `"${l.by}" is not a way of travelling; use one of ${BY.join(", ")}`);
      if ((l.via || []).some((p) => !point(p))) at(w, "every via point must be [lat, lng]");
      if (s.arrive.legs && n < legs.length - 1 && !point(l.to)) at(w, `leg ${n + 1} needs "to": [lat, lng], where it ends`);
    });
    for (const x of s.sideTrips || []) {
      if (!places.has(x.to)) at(w, `side trip to "${x.to}" is not one of this stop's places`);
      if ("hidden" in x && typeof x.hidden !== "boolean") at(w, `side trip "hidden" must be true or false`);
      if (x.by && !BY.includes(x.by)) at(w, `side trip "${x.by}" is not a way of travelling`);
    }
    if (s.layover !== undefined && s.layover !== true) at(w, '"layover" is true, or left out for a stop you went out into');
    if (s.photoOrder !== undefined && !(Array.isArray(s.photoOrder) && s.photoOrder.every((x) => typeof x === "string"))) at(w, '"photoOrder" is a list of photo paths');
    for (const p of s.photos || []) if (p.at && !places.has(p.at)) at(w, `photo place "${p.at}" is not one of this stop's places`);
  });
  for (const p of [...(t.photos || []), ...t.stops.flatMap((s) => s.photos || [])]) if (p.rotate !== undefined && ![90, 180, 270].includes(p.rotate)) at(`photo ${p.src}`, '"rotate" is 90, 180 or 270 (clockwise)');
  for (const p of [...(t.photos || []), ...t.stops.flatMap((s) => s.photos || [])]) if (p.hidden !== undefined && p.hidden !== true) at(`photo ${p.src}`, '"hidden" is true, or left out for a photo that shows');
  // Scores and fingerprints (scripts/likeness.mjs, written by npm run score, the guide and the site).
  for (const p of [...(t.photos || []), ...t.stops.flatMap((s) => s.photos || [])]) {
    if (p.score !== undefined && !(typeof p.score === "number" && p.score >= 0 && p.score <= 100)) at(`photo ${p.src}`, '"score" is a number from 0 to 100');
    if (p.hash !== undefined && !/^[0-9a-f]{16}$/.test(p.hash)) at(`photo ${p.src}`, '"hash" is 16 hex digits (npm run score writes it)');
    if (p.tone !== undefined && !/^[0-9a-f]{96}$/.test(p.tone)) at(`photo ${p.src}`, '"tone" is 96 hex digits (npm run score writes it)');
    if (p.finger !== undefined && !(Number.isInteger(p.finger) && p.finger >= 0 && p.finger <= 100)) at(`photo ${p.src}`, '"finger" is how much of the photo looks like a finger over the lens, 0 to 100 (%)');
    if (p.fingerRule !== undefined && !(Number.isInteger(p.fingerRule) && p.fingerRule >= 1)) at(`photo ${p.src}`, '"fingerRule" is which version of the finger check measured "finger", a whole number');
    if (p.digits !== undefined && !(Number.isInteger(p.digits) && p.digits >= 0)) at(`photo ${p.src}`, '"digits" is how many numbers were read in the photo, a whole number');
    if (p.quality !== undefined && !(p.quality && typeof p.quality === "object" && Object.values(p.quality).every((v) => typeof v === "number"))) at(`photo ${p.src}`, '"quality" is { sharpness, exposure, contrast, colour }, numbers from 0 to 100');
  }
  for (const p of t.photos || []) {
    if (p.stop && !ids.has(p.stop)) at(`photo ${p.src}`, `stop "${p.stop}" does not exist`);
    const s = t.stops.find((x) => x.id === p.stop);
    if (p.at && s && ![...(s.places || []), ...(s.arrive?.waypoints || [])].some((q) => q.id === p.at)) at(`photo ${p.src}`, `place "${p.at}" is not one of ${s.id}'s places`);
  }
  if (t.overview !== undefined) {
    if (!Array.isArray(t.overview)) at("overview", 'use [{ "id": "running-jokes", "title": "Running jokes", "kind": "list", "items": [...] }, ...]');
    else for (const x of t.overview) {
      if (!/^[a-z0-9-]{1,60}$/.test(x?.id || "")) at("overview", `"${x?.id}" needs an id of lower-case letters, digits and hyphens`);
      if (!x?.title) at("overview", `"${x?.id}" needs a title`);
      if (!["prose", "list"].includes(x?.kind)) at("overview", `"${x?.id}" kind must be "prose" or "list"`);
      if (x?.kind === "list" && !(Array.isArray(x.items) && x.items.every((i) => typeof i === "string"))) at("overview", `"${x?.id}" items must be a list of text`);
      if (x?.kind === "prose" && typeof (x.text ?? "") !== "string") at("overview", `"${x?.id}" text must be text`);
    }
  }
  if (t.sections !== undefined) {
    if (!Array.isArray(t.sections)) at("sections", 'use [{ "id": "what-we-did", "title": "What we did", "kind": "prose" }, ...]');
    else {
      const seen = new Set();
      for (const x of t.sections) {
        if (!/^[a-z0-9-]{1,60}$/.test(x?.id || "")) at("sections", `"${x?.id}" needs an id of lower-case letters, digits and hyphens`);
        if (seen.has(x?.id)) at("sections", `"${x.id}" is used twice`); seen.add(x?.id);
        if (!x?.title) at("sections", `"${x?.id}" needs a title`);
        if (!["prose", "list"].includes(x?.kind)) at("sections", `"${x?.id}" kind must be "prose" or "list"`);
      }
    }
  }
  if (t.photoLocation !== undefined && !["exact", "50m", "none"].includes(t.photoLocation)) at("photoLocation", 'use "exact", "50m" or "none"');
  if (t.bestOf !== undefined) {
    const b = t.bestOf, num = (v) => v === undefined || (Number.isInteger(v) && v >= 0 && v <= 100);
    if (!b || typeof b !== "object" || Array.isArray(b) || !["quality", "apple", "aesthetic", "people", "favourite"].every((k) => num(b[k]))
      || (b.docs !== undefined && typeof b.docs !== "boolean")
      || (b.who !== undefined && (!Array.isArray(b.who) || b.who.length > 50 || b.who.some((x) => !/^[a-z0-9-]{1,40}$/.test(x)))))
      at("bestOf", 'use { "quality", "apple", "aesthetic", "people", "favourite": whole numbers 0 to 100, "docs": true or false, "who": ["<person id>", ...] }');
  }
  for (const x of cleanupProblems(t.cleanup)) at("cleanup", `${x} (see Automatic clean-up in README.md)`);
  for (const x of checkWalkthroughs(t.walkthroughs, t)) at("walkthroughs", `${x} (see Walkthroughs in docs/trip-format.md)`);
  if (t.lines !== undefined) {
    const l = t.lines;
    if (typeof l !== "object" || ["travelled", "ahead"].some((k) => l[k] !== undefined && !/^#[0-9a-f]{6}$/i.test(l[k])) || (l.style !== undefined && !["solid", "dashed", "dotted"].includes(l.style)))
      at("lines", 'use { "travelled": "#rrggbb", "ahead": "#rrggbb", "style": "solid" | "dashed" | "dotted" }');
  }
  for (const [mode, v] of Object.entries(t.vehicles || {})) {
    if (!BY.includes(mode)) at("vehicles", `"${mode}" is not a way of travelling`);
    if (typeof v !== "object" || typeof (v.design ?? "") !== "string") at(`vehicles.${mode}`, 'use { "design": "<id>", "colours": ["#rrggbb", ...] }');
    if (v?.colours && (!Array.isArray(v.colours) || v.colours.length > 3 || v.colours.some((c) => !/^#[0-9a-f]{6}$/i.test(c)))) at(`vehicles.${mode}`, "colours must be up to three #rrggbb values");
  }
  const heroes = [t.hero, ...t.stops.map((s) => s.hero)].filter((h) => h !== undefined);
  if (heroes.some((h) => typeof h !== "string" || !/^photos\/[\w./-]+$/.test(h) || h.includes(".."))) at("hero", 'a hero is a photo path, e.g. "photos/<trip id>/<file>.jpg"');
  return out;
}
