// Slideshows and walkthroughs: picking photos across trips ("Ada over the years"), laying them out as slides
// (one, two, three, a grid or a mosaic) with transitions, and timing it all to the music's beats (scripts/beats.mjs).
// No DOM and no AI, so the browser (src/show.js, src/shows.js), the MCP server and the tests share it.
//
// A photo here is a Photo manager entry (scripts/photo-filter.mjs entriesOf): { key, p, t (trip), s (stop), i }.
// signals: { [trip id]: the trip's signals with fixes, as GET /api/trips/<id>/signals answers }, for who is in what.
import { crowdOf, keysIn, namesIn } from "./photo-filter.mjs";
import { similarity, hasFingerprint } from "./likeness.mjs";
import { loudAt } from "./beats.mjs";

const rankOf = (p) => p?.best ?? p?.score ?? -1;
const day = (p) => (typeof p?.taken === "string" && /^\d{4}-\d\d-\d\d/.test(p.taken) ? p.taken.slice(0, 10) : "");
const yearOf = (p) => day(p).slice(0, 4);
const km = (a, b) => {
  const r = Math.PI / 180, dLat = (b[0] - a[0]) * r, dLng = (b[1] - a[1]) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};

// ---------- People's details ----------
// A birthday is "YYYY-MM-DD", or "YYYY" when only the year is known; kept in a trip's people fixes (born), so only
// the trip's admins see it. Ages are worked out from each photo's taken date; the date itself is never shown.
export const BORN = /^(\d{4})(?:-(\d\d)-(\d\d))?$/;
export function ageOn(born, taken) {
  const m = BORN.exec(String(born || "")), d = String(taken || "").slice(0, 10);
  if (!m || !/^\d{4}-\d\d-\d\d$/.test(d)) return null;
  const [y, mo, da] = d.split("-").map(Number);
  let age = y - +m[1];
  // With only the year known, the age they turn that year.
  if (m[2] && (mo < +m[2] || (mo === +m[2] && da < +m[3]))) age--;
  return age >= 0 && age < 130 ? age : null;
}
export const ageText = (name, age) => (age == null ? name : age === 0 ? `${name}, under 1` : `${name}, aged ${age}`);
// Days from a photo to the person's birthday that year (0 on the day), or null without a full date.
export function fromBirthday(born, taken) {
  const m = BORN.exec(String(born || "")), d = String(taken || "").slice(0, 10);
  if (!m?.[2] || !/^\d{4}-\d\d-\d\d$/.test(d)) return null;
  const t = Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
  const b = Date.UTC(+d.slice(0, 4), +m[2] - 1, +m[3]);
  return Math.round(Math.abs(t - b) / 86400000);
}
// Everyone's birthday by name, from the trips' signals (the first one set wins).
export function birthdays(signals) {
  const out = {};
  const cr = crowdOf(signals);
  for (const [trip, sig] of Object.entries(signals || {})) for (const q of sig?.people || []) {
    if (!q.born) continue;
    const k = cr.keyOf(trip, q.id);
    if (k.startsWith("@") && !out[k.slice(1)]) out[k.slice(1)] = q.born;
  }
  return out;
}

// ---------- Finding photos ----------
// What a photo can be found by, in one flat row: what the MCP's find_photos answers, and what picking works on.
export function rowOf(x, signals, cr = crowdOf(signals)) {
  const sig = signals?.[x.t.id]?.photos?.[x.p.src] || {};
  const heroes = [x.t.hero, x.s?.hero, ...(x.s?.places || []).map((q) => q.hero), ...(x.s?.arrive?.waypoints || []).map((q) => q.hero)];
  const spot = [...(x.s?.places || []), ...(x.s?.arrive?.waypoints || [])].find((q) => q.id === x.p.at);
  return {
    src: x.p.src, trip: x.t.id, trip_title: x.t.title, stop: x.s?.id || null, stop_name: x.s?.name || null, place: spot?.name || null,
    taken: x.p.taken || null, people: namesIn(x, signals), keys: keysIn(x, signals, cr), face: sig.face ?? null, favourite: !!sig.favourite || undefined,
    tags: sig.tags || undefined, score: rankOf(x.p), hero: heroes.includes(x.p.src) || undefined, caption: x.p.caption || null,
    shape: x.p.w && x.p.h ? (x.p.w / x.p.h > 1.9 ? "wide" : x.p.w >= x.p.h ? "landscape" : "portrait") : null,
    lat: x.p.lat ?? null, lng: x.p.lng ?? null,
  };
}

// f: { trips, people (names), match: "all" (default) | "any", alone, from, to, years: [y], near: { lat, lng, km },
//      tags, favourites, min_score }. Hidden photos, screenshots and documents are always left out.
export function findPhotos(entries, signals, f = {}) {
  const cr = crowdOf(signals);
  const trips = f.trips?.length ? new Set(f.trips) : null;
  const want = (f.people || []).map((n) => `@${String(n).replace(/^@/, "")}`);
  const tags = (f.tags || []).map((t) => String(t).toLowerCase());
  const years = f.years?.length ? new Set(f.years.map(String)) : null;
  const out = [];
  for (const x of entries) {
    const p = x.p, sig = signals?.[x.t.id]?.photos?.[p.src] || {};
    if (p.hidden || p.screenshot || sig.doc) continue;
    if (trips && !trips.has(x.t.id)) continue;
    if (want.length) {
      const k = keysIn(x, signals, cr).filter((w) => w.startsWith("@"));
      const ok = f.match === "any" ? want.some((w) => k.includes(w)) : want.every((w) => k.includes(w));
      if (!ok) continue;
      if (f.alone && (sig.people || []).length > want.length) continue;
    }
    const d = day(p);
    if ((f.from || f.to || years) && !d) continue;
    if (f.from && d < f.from) continue;
    if (f.to && d > f.to) continue;
    if (years && !years.has(d.slice(0, 4))) continue;
    if (f.near && (p.lat == null || km([f.near.lat, f.near.lng], [p.lat, p.lng]) > (f.near.km || 5))) continue;
    if (tags.length && !tags.some((t) => (sig.tags || []).some((g) => String(g).toLowerCase().includes(t)))) continue;
    if (f.favourites && !sig.favourite) continue;
    if (f.min_score != null && rankOf(p) < f.min_score) continue;
    out.push(x);
  }
  return out.sort((a, b) => String(a.p.taken || "9").localeCompare(String(b.p.taken || "9")) || a.key.localeCompare(b.key));
}

// How good a photo is for a show: its best-of score, plus, when it's about people, how big and clear their faces are.
export function showRank(x, signals, prefer = "score") {
  const sig = signals?.[x.t.id]?.photos?.[x.p.src] || {};
  let r = Math.max(0, rankOf(x.p));
  if (prefer === "face") r += 120 * Math.min(0.25, sig.face || 0) + (sig.people?.length === 1 ? 6 : 0);
  if (prefer === "favourite" && sig.favourite) r += 40;
  if (sig.favourite) r += 5;
  return r;
}

// The group a photo falls in: year, trip, stop, month, place (to about 2 km), age (needs born) or birthday.
function groupKey(x, by, born) {
  if (by === "year") return yearOf(x.p) || "?";
  if (by === "trip") return x.t.id;
  if (by === "stop") return `${x.t.id}|${x.s?.id || ""}`;
  if (by === "month") return day(x.p).slice(0, 7) || "?";
  if (by === "place") return x.p.lat == null ? "?" : `${Math.round(x.p.lat * 50)}|${Math.round(x.p.lng * 30)}`;
  if (by === "age") { const a = ageOn(born, x.p.taken); return a == null ? "?" : String(a).padStart(3, "0"); }
  if (by === "birthday") { const d = fromBirthday(born, x.p.taken); return d != null && d <= 3 ? yearOf(x.p) : "?"; }
  return "all";
}

// The best few of each group, skipping near-copies of photos already picked. o: { group_by, per_group, prefer
// (score | face | favourite), min_similarity (0.5 to 1, default 0.8), born (for age and birthday), limit }.
// Returns { groups: [{ key, picked: [entries], more }], picked: [entries in show order] }.
export function pickPhotos(list, signals, o = {}) {
  const by = o.group_by || "year", per = Math.max(1, Math.min(20, o.per_group || 2));
  const min = Math.max(0.5, Math.min(1, o.min_similarity ?? 0.8));
  const groups = new Map();
  for (const x of list) {
    const k = groupKey(x, by, o.born);
    if (k === "?" && (by === "age" || by === "birthday")) continue;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(x);
  }
  const out = [];
  for (const [key, xs] of [...groups].sort((a, b) => (by === "trip" || by === "stop" ? 0 : a[0].localeCompare(b[0])))) {
    const ranked = xs.slice().sort((a, b) => showRank(b, signals, o.prefer) - showRank(a, signals, o.prefer) || a.key.localeCompare(b.key));
    const picked = [];
    for (const x of ranked) {
      if (picked.length >= per) break;
      if (hasFingerprint(x.p) && picked.some((y) => hasFingerprint(y.p) && similarity(x.p, y.p) >= min)) continue;
      picked.push(x);
    }
    // In time order within the group.
    picked.sort((a, b) => String(a.p.taken || "").localeCompare(String(b.p.taken || "")));
    out.push({ key, picked, more: xs.length - picked.length });
  }
  // Trips and stops keep the order they were taken in.
  if (by === "trip" || by === "stop") out.sort((a, b) => String(a.picked[0]?.p.taken || "").localeCompare(String(b.picked[0]?.p.taken || "")));
  let picked = out.flatMap((g) => g.picked);
  if (o.limit && picked.length > o.limit) {
    // Too many: drop the weakest, but never a group's only photo.
    const keep = new Set(out.map((g) => g.picked[0]));
    const rest = picked.filter((x) => !keep.has(x)).sort((a, b) => showRank(b, signals, o.prefer) - showRank(a, signals, o.prefer));
    const room = Math.max(0, o.limit - keep.size);
    const kept = new Set([...keep, ...rest.slice(0, room)]);
    picked = picked.filter((x) => kept.has(x));
    for (const g of out) g.picked = g.picked.filter((x) => kept.has(x));
  }
  return { groups: out, picked };
}

// ---------- Ready-made ideas ----------
// What Claude (slideshow_ideas, MCP prompts) and the Shows page start from.
export const IDEAS = [
  { id: "person-years", title: "Someone over the years", ask: "person", find: { alone: true }, pick: { group_by: "year", per_group: 2, prefer: "face" }, cards: "year",
    how: "One or two photos of them a year, oldest first, their face big and clear, ideally just them. A card for each year (or their age, when their birthday is set)." },
  { id: "person-ages", title: "Someone at every age", ask: "person", find: {}, pick: { group_by: "age", per_group: 2, prefer: "face" }, cards: "age",
    how: "Needs their birthday. One or two photos at each age, with a card: \"Ada, aged 6\"." },
  { id: "birthdays", title: "Birthdays over the years", ask: "person", find: {}, pick: { group_by: "birthday", per_group: 3, prefer: "face" }, cards: "age",
    how: "Needs their birthday. Photos from within three days of each birthday, a card per year." },
  { id: "together", title: "Two people together", ask: "people", find: { match: "all" }, pick: { group_by: "trip", per_group: 2, prefer: "face" }, cards: "trip",
    how: "Photos with both of them in, two a trip, a card per trip." },
  { id: "trip-best", title: "Best of a trip", ask: "trip", find: {}, pick: { group_by: "stop", per_group: 3, prefer: "score" }, cards: "stop",
    how: "The best few photos from each stop, in trip order, heroes first." },
  { id: "year-review", title: "A year in review", ask: "year", find: {}, pick: { group_by: "trip", per_group: 6, prefer: "score" }, cards: "trip",
    how: "Every trip that year, the best half dozen from each." },
  { id: "same-place", title: "Same place, different years", ask: "place", find: {}, pick: { group_by: "year", per_group: 3, prefer: "score" }, cards: "year",
    how: "Photos within a few km of one spot, across every trip that went there, a card per year." },
  { id: "theme", title: "A theme", ask: "tags", find: {}, pick: { group_by: "trip", per_group: 3, prefer: "score" }, cards: "trip",
    how: "Photos whose scene tags match (beach, mountain, food, sunset ...), spread across trips." },
];

export const RECIPE = `How to make a slideshow on Hawalius:
1. Ask who or what it is for, roughly how long (20 to 40 photos is about 2 to 3 minutes), any music, and who will watch it.
2. For a person, list_people first and use their name exactly; if two people could be meant, ask which. Ages and birthday shows need their birthday (set_person_details, trip admins only).
3. pick_photos with the idea's settings (slideshow_ideas lists them). If a song is chosen, pass music so it asks for as many photos as the song fits.
4. Look at the picks with view_photos, ten at a time. Swap out any where the person isn't really them (face matching makes mistakes), eyes are shut, it's blurred, or it repeats one you kept: the group's "more" photos are the next best.
5. Keep them in order (by date for "over the years"). Captions are short: the place and year, or a line the person gave you. Never invent events.
6. save_slideshow (visibility "me" first), give the person its link, and ask before sharing it more widely. Layouts (one photo, two, three, a grid of four, a mosaic) and transitions are chosen automatically to the music's beats; only set them when asked.`;

// ---------- Layouts and transitions ----------
export const LAYOUTS = ["one", "two", "stack", "three", "four", "mosaic", "card", "map"];
export const TRANSITIONS = ["cut", "fade", "float", "push", "zoom", "build", "match", "fly"];
export const PACES = ["beat", "seconds", "click"];

// Turns photos (and cards) into slides. items: [{ photo: { src, w, h, taken, ... }, group?, card?, layout?,
// transition? }] in show order; a card item is { card: { title, sub } }. Photos taken within two minutes of each other
// at the same stop (group) can share a slide. o: { layouts: "auto" | "one" }. Returns [{ layout, photos, card?,
// transition? }]. The variety rule: never the same layout three times running, and a single photo at least every
// four slides.
export function layoutSlides(items, o = {}) {
  const out = [];
  const shape = (p) => (p?.w && p?.h ? (p.w / p.h > 1.9 ? "wide" : p.w >= p.h ? "landscape" : "portrait") : "landscape");
  const near = (a, b) => {
    if (!a?.photo || !b?.photo || a.group == null || a.group !== b.group) return false;
    const t = (p) => Date.parse(p.taken || "");
    const g = Math.abs(t(a.photo) - t(b.photo));
    return Number.isFinite(g) && g <= 120000;
  };
  const last = (n) => out.slice(-n).map((s) => s.layout);
  let i = 0;
  while (i < items.length) {
    const it = items[i];
    if (it.card) { out.push({ layout: "card", photos: [], card: it.card }); i++; continue; }
    if (it.map != null) { out.push({ layout: "map", photos: [], map: it.map, ...(it.side ? { side: it.side } : {}), ...(it.along?.length ? { along: it.along, corner: it.corner } : {}) }); i++; continue; }
    if (it.layout || o.layouts === "one") {
      const n = { one: 1, two: 2, three: 3, four: 4, mosaic: 6 }[it.layout || "one"] || 1;
      const ph = items.slice(i, i + n).filter((x) => x.photo);
      out.push({ layout: it.layout || "one", photos: ph.map((x) => x.photo), ...(it.transition ? { transition: it.transition } : {}), ...(it.side ? { side: it.side } : {}) });
      i += Math.max(1, ph.length);
      continue;
    }
    const sinceOne = (() => { let k = 0; for (let j = out.length - 1; j >= 0 && out[j].layout !== "one" && out[j].layout !== "card"; j--) k++; return k; })();
    const run = [it];
    for (let j = i + 1; j < items.length && run.length < 6 && !items[j].card && items[j].map == null && !items[j].layout && near(run[run.length - 1], items[j]); j++) run.push(items[j]);
    let layout = "one", take = 1;
    const twice = (l) => last(2).length === 2 && last(2).every((x) => x === l);
    if (sinceOne < 3 && !it.hero && shape(it.photo) !== "wide") {
      if (run.length >= 5 && !twice("mosaic")) { layout = "mosaic"; take = Math.min(6, run.length); }
      else if (run.length >= 4 && !twice("four")) { layout = "four"; take = 4; }
      else if (run.length === 3 && !twice("three")) { layout = "three"; take = 3; }
      else if (shape(it.photo) === "portrait" && items[i + 1]?.photo && !items[i + 1].layout && shape(items[i + 1].photo) === "portrait" && !twice("two")) { layout = "two"; take = 2; }
    }
    // Beside the map (o.column): two landscapes from the same place stack, one above the other, for a change.
    if (layout === "one" && o.column && !it.hero && shape(it.photo) === "landscape" && items[i + 1]?.photo && !items[i + 1].layout && shape(items[i + 1].photo) === "landscape" && it.group != null && it.group === items[i + 1].group && last(1)[0] !== "stack") { layout = "stack"; take = 2; }
    out.push({ layout, photos: items.slice(i, i + take).map((x) => x.photo), ...(it.transition ? { transition: it.transition } : {}), ...(it.side ? { side: it.side } : {}) });
    i += take;
  }
  return out;
}

// A transition for each slide, from the music (cuts when loud, fades when quiet) and the story (into a grid: build;
// one face year after year: match; a card: fade), never the same three times running.
export function chooseTransitions(slides, loudness = () => 0.5, o = {}) {
  const out = [];
  slides.forEach((s, n) => {
    if (s.transition) { out.push(s.transition); return; }
    const prev = slides[n - 1];
    const loud = loudness(n);
    let pick;
    if (s.layout === "map") pick = "fly";
    else if (n === 0 || prev?.layout === "map") pick = "fade";
    else if (s.layout === "card" || prev?.layout === "card") pick = "fade";
    else if (["three", "four", "mosaic"].includes(s.layout)) pick = "build";
    else if (o.match && s.layout === "one" && prev?.layout === "one") pick = "match";
    else if (o.moved?.(n)) pick = "push";
    else if (loud > 0.75) pick = "cut";
    else if (loud < 0.4) pick = "fade";
    else pick = n % 3 === 0 ? "zoom" : n % 2 ? "cut" : "fade";
    if (out.length >= 2 && out.at(-1) === pick && out.at(-2) === pick) pick = pick === "fade" ? "zoom" : "fade";
    out.push(pick);
  });
  return slides.map((s, n) => ({ ...s, transition: out[n] }));
}

// ---------- Timing ----------
// When each slide starts and how long it stays. With a music map (beats.mjs): every change lands on a downbeat, each
// slide holds a whole number of bars (1 or 2 at most tempos, so about 2 to 5 seconds), quiet parts hold longer and
// loud ones cut faster, cards land on a phrase start where one is near, and the last slide ends on the song's ending.
// Without music: o.seconds a slide (4 by default). Returns { slides: [{ ...slide, at, dur }], fits, length }, where fits
// is how many slides the song holds at a comfortable pace.
export function timeSlides(slides, music, o = {}) {
  if (!music?.downbeats?.length) {
    const per = Math.max(1.5, Math.min(30, (o.seconds || 4) * (o.stretch || 1)));
    let at = 0;
    const out = slides.map((s) => { const dur = s.layout === "map" ? Math.max(3, per) : s.layout === "card" ? Math.min(per, 2.5) : ["four", "mosaic"].includes(s.layout) ? per * 1.4 : per; const x = { ...s, at, dur }; at += dur; return x; });
    return { slides: out, fits: null, length: at };
  }
  const db = music.downbeats.filter((t) => t < (music.end || music.duration));
  const bar = db.length > 1 ? (db.at(-1) - db[0]) / (db.length - 1) : 2;
  const barsFor = (s, t) => {
    let n = bar < 1.6 ? 2 : bar > 3.2 ? 1 : (s.layout === "one" ? 2 : 1);
    if (["four", "mosaic"].includes(s.layout)) n += 1;
    if (s.layout === "card") n = bar < 1.6 ? 2 : 1;
    if (s.layout === "map") n = bar < 1.6 ? 3 : 2;
    const loud = loudAt(music, t);
    if (loud > 0.8 && n > 1 && s.layout !== "card") n -= 1;
    if (loud < 0.35) n += 1;
    return s.layout === "map" || s.layout === "card" ? n : Math.max(1, Math.round(n * (o.stretch || 1)));
  };
  const phrases = new Set((music.phrases || []).map((t) => db.findIndex((x) => Math.abs(x - t) < 0.05)).filter((k) => k >= 0));
  const endAt = music.end || music.duration;
  let k = 0;
  const out = [];
  for (let n = 0; n < slides.length; n++) {
    const s = slides[n];
    // A card waits for a phrase start if one is within two bars.
    if ((s.layout === "card" || s.layout === "map") && n > 0) for (let j = k; j <= k + 2 && j < db.length; j++) if (phrases.has(j)) { if (out.length) out.at(-1).dur += db[j] - db[k]; k = j; break; }
    if (k >= db.length - 1) break;
    const at = n === 0 ? 0 : db[k];
    const nb = barsFor(s, at);
    const next = Math.min(db.length - 1, k + nb);
    const until = n === slides.length - 1 ? endAt : db[next];
    out.push({ ...s, at, dur: Math.max(0.5, until - at) });
    k = next;
  }
  // How many slides the song holds at the usual pace (two bars at slower tempos, a bar a slide when it's quick).
  const usual = bar < 1.6 ? 2 : bar > 3.2 ? 1 : 1.5;
  const fits = Math.max(1, Math.floor((db.length - 1) / usual));
  return { slides: out, fits, length: out.length ? out.at(-1).at + out.at(-1).dur : 0, dropped: slides.length - out.length };
}

// ---------- Stored shows ----------
// A show (R2 shows/<id>.json): { format: "hawalius-show", id, owner, title, kind: "slideshow" | "link", visibility:
// "me" | "people" | "link", items: [{ src } | { card: { title, sub } }] with optional caption, layout and transition,
// music: { owner, id } | null, pace, seconds, cover (a photo src), url (for a link: a claude.ai artifact or any https
// page), ages (show ages in captions), created, saved }.
export const SHOW_ID = /^[a-z0-9-]{1,60}$/;
export const VISIBILITY = ["me", "people", "link"];
const SRC = /^photos\/[a-z0-9-]{1,80}\/[a-z0-9-]{1,120}\.jpg$/;
const TEXT = (v, max) => typeof v === "string" && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v);
export function checkShow(x) {
  const bad = [];
  if (!x || typeof x !== "object") return ["Send the show as JSON"];
  if (!TEXT(x.title, 100) || !x.title.trim()) bad.push("title must be text, at most 100 characters");
  if (!["slideshow", "link"].includes(x.kind)) bad.push('kind must be "slideshow" or "link"');
  if (x.visibility !== undefined && !VISIBILITY.includes(x.visibility)) bad.push(`visibility must be one of ${VISIBILITY.join(", ")}`);
  if (x.kind === "link") {
    let u = null;
    try { u = new URL(x.url); } catch {}
    if (!u || u.protocol !== "https:" || String(x.url).length > 500) bad.push("url must be an https address");
    if (x.trips !== undefined && (!Array.isArray(x.trips) || x.trips.length > 50 || x.trips.some((t) => !/^[a-z0-9-]{1,80}$/.test(t)))) bad.push("trips must list trip ids");
  }
  if (x.kind === "slideshow") {
    if (!Array.isArray(x.items) || !x.items.length || x.items.length > 400) bad.push("items must list 1 to 400 photos and cards");
    else x.items.forEach((it, n) => {
      if (!it || typeof it !== "object") return bad.push(`items[${n}] must be an object`);
      if (it.card) { if (!TEXT(it.card.title, 80) || (it.card.sub !== undefined && !TEXT(it.card.sub, 120))) bad.push(`items[${n}].card needs a title (80 characters) and an optional sub`); }
      else if (!SRC.test(it.src || "")) bad.push(`items[${n}].src must be a photo's src`);
      if (it.caption !== undefined && !TEXT(it.caption, 140)) bad.push(`items[${n}].caption must be at most 140 characters`);
      if (it.layout !== undefined && !LAYOUTS.includes(it.layout)) bad.push(`items[${n}].layout must be one of ${LAYOUTS.join(", ")}`);
      if (it.transition !== undefined && !TRANSITIONS.includes(it.transition)) bad.push(`items[${n}].transition must be one of ${TRANSITIONS.join(", ")}`);
    });
  }
  if (x.music != null && !(x.music && /^[a-z0-9_-]{1,80}$/i.test(x.music.owner || "") && /^[a-z0-9-]{1,120}$/.test(x.music.id || ""))) bad.push("music must be { owner, id } from list_music");
  if (x.pace !== undefined && !PACES.includes(x.pace)) bad.push(`pace must be one of ${PACES.join(", ")}`);
  if (x.seconds !== undefined && !(Number.isFinite(x.seconds) && x.seconds >= 1.5 && x.seconds <= 20)) bad.push("seconds must be from 1.5 to 20");
  if (x.cover !== undefined && x.cover !== null && !SRC.test(x.cover)) bad.push("cover must be a photo's src");
  return bad.slice(0, 20);
}
// The trips a show's photos come from.
// The trips a show is from: its photos' trips, or for a link the trips it was saved with (the Saved page's filter).
export const tripsOfShow = (x) => x?.kind === "link" ? [...new Set(Array.isArray(x.trips) ? x.trips : [])] : [...new Set((x?.items || []).filter((it) => it.src).map((it) => it.src.split("/")[1]))];

// ---------- Walkthroughs ----------
// Saved ways to play a trip on its map (trip.walkthroughs, in the trip file). Each: { id, name, kind, photos: "hero" |
// "top" | "all", top (1 to 10), stops: [stop ids] (all when missing), sideTrips, place: "right" | "top" | "full",
// journey: "draw" | "fly" | "cut", pace: "click" | "beat" | "seconds", seconds, music: { owner, id } | "auto" | null
// ("auto": a track that suits the kind's mood, chosen when it plays; null: none), length: seconds it should last (none:
// as long as its photos take), show: { captions, places, dates, ages, writing }, people: [names], layouts: "auto" |
// "one", default }.
export const WALK_KINDS = {
  highlights: { name: "Highlights", photos: "top", top: 4, place: "right", journey: "draw", pace: "beat", layouts: "auto", mood: "upbeat", show: { captions: true, places: true, dates: true, writing: false } },
  hero: { name: "One photo a stop", photos: "hero", top: 1, place: "right", journey: "draw", pace: "beat", layouts: "one", mood: "calm", show: { captions: true, places: true, dates: true, writing: false } },
  top: { name: "Top photos", photos: "top", top: 5, mood: "uplifting", place: "right", journey: "draw", pace: "beat", layouts: "auto", show: { captions: true, places: true, dates: false, writing: false } },
  everything: { name: "Everything", photos: "all", top: 10, mood: "calm", place: "right", journey: "fly", pace: "seconds", seconds: 3, layouts: "one", show: { captions: true, places: true, dates: true, writing: false } },
  story: { name: "Story", photos: "top", top: 3, mood: "nostalgic", place: "right", journey: "draw", pace: "click", layouts: "auto", show: { captions: true, places: true, dates: true, writing: true } },
  people: { name: "People", photos: "top", top: 4, mood: "playful", place: "right", journey: "draw", pace: "beat", layouts: "auto", people: [], show: { captions: true, places: true, dates: false, ages: true, writing: false } },
};
export function walkthrough(kind = "highlights", over = {}) {
  const base = WALK_KINDS[kind] || WALK_KINDS.highlights;
  return { id: over.id || kind, kind, ...structuredClone(base), music: "auto", sideTrips: false, ...over, show: { ...base.show, ...(over.show || {}) } };
}
export function checkWalkthroughs(list, trip) {
  const bad = [];
  if (list === undefined) return bad;
  if (!Array.isArray(list) || list.length > 30) return ["walkthroughs must be a list of at most 30"];
  const ids = new Set(), stops = new Set((trip?.stops || []).map((s) => s.id));
  list.forEach((w, n) => {
    const at = `walkthroughs[${n}]`;
    if (!w || typeof w !== "object") return bad.push(`${at} must be an object`);
    if (!SHOW_ID.test(w.id || "") || ids.has(w.id)) bad.push(`${at}.id must be a unique short id`);
    ids.add(w.id);
    if (!TEXT(w.name, 60) || !w.name.trim()) bad.push(`${at}.name must be text, at most 60 characters`);
    if (!WALK_KINDS[w.kind]) bad.push(`${at}.kind must be one of ${Object.keys(WALK_KINDS).join(", ")}`);
    if (!["hero", "top", "all"].includes(w.photos)) bad.push(`${at}.photos must be hero, top or all`);
    if (w.top !== undefined && !(Number.isInteger(w.top) && w.top >= 1 && w.top <= 10)) bad.push(`${at}.top must be 1 to 10`);
    if (w.stops !== undefined && (!Array.isArray(w.stops) || w.stops.some((s) => !stops.has(s)))) bad.push(`${at}.stops must list this trip's stop ids`);
    if (!["right", "top", "full"].includes(w.place)) bad.push(`${at}.place must be right, top or full`);
    if (!["draw", "fly", "cut"].includes(w.journey)) bad.push(`${at}.journey must be draw, fly or cut`);
    if (!PACES.includes(w.pace)) bad.push(`${at}.pace must be beat, seconds or click`);
    if (w.seconds !== undefined && !(Number.isFinite(w.seconds) && w.seconds >= 1.5 && w.seconds <= 20)) bad.push(`${at}.seconds must be from 1.5 to 20`);
    if (w.length !== undefined && w.length !== null && w.length !== "music" && !(Number.isFinite(w.length) && w.length >= 30 && w.length <= 3600)) bad.push(`${at}.length must be seconds (30 to 3600) or "music"`);
    if (w.mood !== undefined && !TEXT(w.mood, 30)) bad.push(`${at}.mood must be a word`);
    const track = (m) => /^[a-z0-9_-]{1,80}$/i.test(m?.owner || "") && /^[a-z0-9-]{1,120}$/.test(m?.id || "");
    if (w.music != null && w.music !== "auto" && !(Array.isArray(w.music) ? w.music.length >= 1 && w.music.length <= 8 && w.music.every(track) : track(w.music))) bad.push(`${at}.music must be { owner, id }, a list of up to 8 of them, "auto" or null`);
    if (w.layouts !== undefined && !["auto", "one"].includes(w.layouts)) bad.push(`${at}.layouts must be auto or one`);
    if (w.people !== undefined && (!Array.isArray(w.people) || w.people.some((p) => !TEXT(p, 60)))) bad.push(`${at}.people must list names`);
    if (w.show !== undefined && (typeof w.show !== "object" || Object.values(w.show).some((v) => typeof v !== "boolean"))) bad.push(`${at}.show must be on/off switches`);
  });
  if (list.filter((w) => w?.default).length > 1) bad.push("only one walkthrough can be the default");
  return bad;
}

// The photos a walkthrough shows at a stop, in order: the hero (or best) only, the top N by best-of score skipping
// near-copies, or all of them in time order. people: only photos with these names in (signals needed).
export function walkPhotos(w, t, s, photos, signals) {
  let list = photos.filter((p) => !p.hidden && !p.screenshot);
  if (w.people?.length && signals) {
    const want = w.people.map((n) => `@${n}`), cr = crowdOf(signals);
    list = list.filter((p) => { const k = keysIn({ t, p }, signals, cr); return want.every((x) => k.includes(x)); });
  }
  const byTime = (a, b) => String(a.taken || "").localeCompare(String(b.taken || "")) || String(a.src).localeCompare(String(b.src));
  if (w.photos === "all") return list.slice().sort(byTime);
  const heroes = [t.hero, s.hero, ...(s.places || []).map((q) => q.hero)].filter(Boolean);
  // Photos with their own location first, so each can be ringed on the map; ones without only when a
  // stop hasn't enough. A chosen hero still leads.
  const geo = (p) => (p.lat != null && p.lng != null ? 1 : 0);
  const ranked = list.slice().sort((a, b) => (heroes.includes(b.src) - heroes.includes(a.src)) || geo(b) - geo(a) || rankOf(b) - rankOf(a) || String(a.src).localeCompare(String(b.src)));
  const n = w.photos === "hero" ? 1 : Math.max(1, Math.min(10, w.top || 5));
  const out = [];
  const copy = (p) => hasFingerprint(p) && out.some((q) => hasFingerprint(q) && similarity(p, q) >= 0.85);
  // The best of each place in the stop first, so a few photos cover the stop rather than one spot, then the rest by score.
  if (n > 1) {
    const seen = new Set();
    for (const p of ranked) {
      if (out.length >= n) break;
      const at = p.at || "";
      if (seen.has(at) || copy(p)) continue;
      seen.add(at);
      out.push(p);
    }
  }
  for (const p of ranked) {
    if (out.length >= n) break;
    if (out.includes(p) || copy(p)) continue;
    out.push(p);
  }
  return out.sort(byTime);
}

// Fitting a walkthrough to a length: lists is each stop's photos (best first or in time order), slot the seconds one
// photo takes, stopCost the seconds each stop's map moment (and card) takes. Too many photos: each stop keeps its share
// (at least one), evenly spread through its list. Too few: stretch says how much longer each photo should stay.
export function fitWalk(lists, { length, slot = 3, stopCost = 3 } = {}) {
  const total = lists.reduce((n, l) => n + l.length, 0);
  if (!length || !total) return { lists, stretch: 1 };
  const room = Math.max(lists.length, (length - lists.length * stopCost) / slot);
  if (total <= room) return { lists, stretch: Math.max(1, Math.min(4, room / total)) };
  const share = room / total;
  const pick = (l, k) => (k >= l.length ? l : Array.from({ length: k }, (_, j) => l[Math.floor(((j + 0.5) * l.length) / k)]));
  return { lists: lists.map((l) => (l.length ? pick(l, Math.max(1, Math.round(l.length * share))) : l)), stretch: 1 };
}
// Several songs one after another as one: each beat map shifted by the songs before it. maps[] are beat maps (scripts/beats.mjs) or null for a song not analysed (then only its length
// counts, from durations[]).
export function joinBeats(maps, durations = []) {
  const out = { tempo: 0, beats: [], downbeats: [], phrases: [], loud: { step: 0.5, values: [] }, starts: [] };
  let at = 0;
  maps.forEach((m, k) => {
    const len = m?.end || m?.duration || durations[k] || 0;
    out.starts.push(at);
    if (m) {
      if (!out.tempo) out.tempo = m.tempo;
      for (const key of ["beats", "downbeats", "phrases"]) out[key].push(...(m[key] || []).filter((t) => t < len).map((t) => Math.round((t + at) * 100) / 100));
      // A new song starts a phrase.
      if (k && !out.phrases.includes(Math.round(at * 100) / 100)) out.phrases.push(Math.round(at * 100) / 100);
      const step = m.loud?.step || 0.5, vals = m.loud?.values || [];
      for (let t = 0; t < len; t += out.loud.step) out.loud.values.push(vals[Math.floor(t / step)] ?? 0.5);
    } else for (let t = 0; t < len; t += out.loud.step) out.loud.values.push(0.5);
    at += len;
  });
  out.duration = out.end = Math.round(at * 100) / 100;
  out.phrases.sort((a, b) => a - b);
  return out;
}
// Roughly how long a walkthrough runs, in seconds: a slot a photo (pairs and grids share one) and a few seconds a stop
// for the journey there. Used for the estimate in Create walkthrough.
export function walkLength(lists, { slot = 3, stopCost = 3, stretch = 1 } = {}) {
  const photos = lists.reduce((n, l) => n + l.length, 0), stops = lists.filter((l) => l.length).length;
  return Math.round(photos * slot * stretch * 0.8 + stops * stopCost);
}
// A track for a mood: the library's that suits it, else any of yours, else the library's first.
export function trackFor(tracks, mood) {
  const lib = (tracks || []).filter((t) => t.owner === "library"), own = (tracks || []).filter((t) => t.owner !== "library");
  const t = lib.find((x) => (x.moods || []).includes(mood)) || own.find((x) => (x.moods || []).includes(mood)) || own[0] || lib[0];
  return t ? { owner: t.owner, id: t.id } : null;
}
