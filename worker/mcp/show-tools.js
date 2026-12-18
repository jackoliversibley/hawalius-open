// Slideshow and walkthrough tools for the MCP server: who is in the photos across every trip you can work on, finding
// and picking photos across trips ("Ada over the years"), birthdays for ages, music, and saving slideshows, links
// (such as an artifact Claude made) and trip walkthroughs. The picking and timing are scripts/shows.mjs, the same as
// the app's Shows page, and every save goes through the app's own API (/api/shows, /api/trips/<id>), so it is checked
// exactly as in the app. Who is in a photo comes only from trips you are a Trip admin of, as in the app.
import { ToolError } from "./tools.js";
import { entriesOf, crowdOf } from "../../scripts/photo-filter.mjs";
import { findPhotos, pickPhotos, rowOf, birthdays, ageOn, ageText, IDEAS, RECIPE, LAYOUTS, TRANSITIONS, WALK_KINDS, walkthrough, timeSlides, layoutSlides, SHOW_ID } from "../../scripts/shows.mjs";

const fail = (msg) => { throw new ToolError(msg); };
const read = { readOnlyHint: true, openWorldHint: false };
const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const slug = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

// Every trip you can work on here (Collaborator or Trip admin), and the signals of the ones you manage.
async function library(c) {
  if (c._lib) return c._lib;
  const r = await c.call("GET", "/api/trips");
  if (r.status !== 200) fail(r.error || "Couldn't read trips");
  const trips = (r.list || []).filter((t) => t.access === "edit");
  const signals = {};
  for (const t of trips.filter((x) => x.manage)) {
    const s = await c.call("GET", `/api/trips/${t.id}/signals`);
    if (s.status === 200) { const { status, ...sig } = s; signals[t.id] = sig; }
  }
  c._lib = { trips, signals, entries: entriesOf(trips) };
  return c._lib;
}
const FILTERS = {
  trips: { type: "array", items: { type: "string" }, description: "Only these trip ids (list_trips)" },
  people: { type: "array", items: { type: "string" }, description: "Names from list_photo_people" },
  match: { type: "string", enum: ["all", "any"], default: "all", description: "With people: photos with all of them, or any" },
  alone: { type: "boolean", description: "With people: only photos where nobody else was found" },
  from: { type: "string", description: "YYYY-MM-DD" }, to: { type: "string", description: "YYYY-MM-DD" },
  years: { type: "array", items: { type: "string" }, description: "Only these years, such as [\"2022\"]" },
  near: { type: "object", properties: { lat: { type: "number" }, lng: { type: "number" }, km: { type: "number", default: 5 } }, description: "Only photos taken within km of a point" },
  tags: { type: "array", items: { type: "string" }, description: "Scene tags such as beach, mountain, food, sunset (from the face and scene finder)" },
  favourites: { type: "boolean", description: "Only Apple Photos favourites" },
  min_score: { type: "number", description: "Only photos at least this good (0 to 100)" },
};
const filtersOf = (a) => Object.fromEntries(Object.keys(FILTERS).filter((k) => a[k] !== undefined).map((k) => [k, a[k]]));
const label = (x) => {
  const spot = [...(x.s?.places || []), ...(x.s?.arrive?.waypoints || [])].find((q) => q.id === x.p.at);
  const d = String(x.p.taken || "");
  return [x.p.caption, spot?.name || x.s?.name, /^\d{4}-\d\d/.test(d) ? `${MONTHS[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}` : ""].filter(Boolean).join(" · ");
};
async function beatsOf(c, m) {
  if (!m) return null;
  const r = await c.call("GET", `/api/music/${encodeURIComponent(m.owner)}/${encodeURIComponent(m.id)}/beats`);
  return r.status === 200 ? r : null;
}
const MUSIC = { type: "object", properties: { owner: { type: "string" }, id: { type: "string" } }, required: ["owner", "id"], description: "A track from list_music" };

export const SHOW_TOOLS = [
  {
    name: "slideshow_ideas",
    title: "Slideshow ideas and how to make one",
    description: "Ready-made slideshow ideas (someone over the years, at every age, birthdays, two people together, best of a trip, a year in review, same place different years, a theme), each with the settings for pick_photos, and the steps to follow. Read this before making a slideshow or walkthrough.",
    inputSchema: { type: "object", properties: {} },
    annotations: read,
    async run() {
      return { how: RECIPE, ideas: IDEAS.map(({ id, title, ask, how, find, pick, cards }) => ({ id, title, needs: ask, how, find, pick, cards })), layouts: LAYOUTS, transitions: TRANSITIONS,
        walkthroughs: Object.entries(WALK_KINDS).map(([k, v]) => ({ kind: k, name: v.name, photos: v.photos, top: v.top, place: v.place, journey: v.journey, pace: v.pace })) };
    },
  },
  {
    name: "list_photo_people",
    title: "Who is in the photos",
    description: "Everyone named in the photos of the trips you are a Trip admin of, across trips: their name, how many photos, which trips (with years) and, when set, their age on each trip. Use the names with find_photos and pick_photos. Only Trip admins see who is in a trip's photos.",
    inputSchema: { type: "object", properties: {} },
    annotations: read,
    async run(c) {
      const { trips, signals, entries } = await library(c);
      const cr = crowdOf(signals), born = birthdays(signals);
      const named = cr.list.filter((x) => x.named && !x.dismissed);
      const out = named.map((x) => {
        const mine = entries.filter((e) => (signals[e.t.id]?.photos?.[e.p.src]?.people || []).some((id) => cr.keyOf(e.t.id, id) === x.key) && !e.p.hidden);
        const byTrip = new Map();
        for (const e of mine) byTrip.set(e.t.id, (byTrip.get(e.t.id) || []).concat(e));
        return { name: x.name, photos: mine.length, birthday_set: !!born[x.name], ...(born[x.name] ? { born: born[x.name] } : {}),
          trips: [...byTrip].map(([id, es]) => { const t = trips.find((y) => y.id === id); const d = es.map((e) => e.p.taken).filter(Boolean).sort(); return { trip: id, title: t?.title, photos: es.length, year: d[0]?.slice(0, 4) || t?.year || null, ...(born[x.name] && d[0] ? { age: ageOn(born[x.name], d[0]) } : {}) }; })
            .sort((a, b) => String(a.year).localeCompare(String(b.year))) };
      }).sort((a, b) => b.photos - a.photos);
      const unnamed = cr.list.filter((x) => !x.named && x.suggested).length;
      return { people: out, unnamed_suggestions: unnamed, note: Object.keys(signals).length ? (unnamed ? `${unnamed} more people were found but not named yet: they can be named in the Photo manager (Tag people).` : undefined) : "You aren't a Trip admin of any trip here, so who is in the photos isn't available." };
    },
  },
  {
    name: "set_person_details",
    title: "Set someone's birthday",
    description: "Sets a person's birthday (YYYY-MM-DD, or just the year) in every trip they are in that you are a Trip admin of, so slideshows can say \"Ada, aged 6\" and make birthday shows. The date itself is never shown in a show. Pass an empty birthday to remove it.",
    inputSchema: { type: "object", properties: { name: { type: "string", description: "Their name, from list_photo_people" }, birthday: { type: "string", description: "YYYY-MM-DD or YYYY, or \"\" to remove" } }, required: ["name", "birthday"] },
    annotations: write,
    async run(c, a) {
      const b = String(a.birthday || "").trim();
      if (b && !/^\d{4}(-\d\d-\d\d)?$/.test(b)) fail("birthday must be YYYY-MM-DD, or just the year");
      const { signals } = await library(c);
      const cr = crowdOf(signals), x = cr.get(`@${a.name}`);
      if (!x) fail(`Nobody called "${a.name}". list_photo_people shows everyone named.`);
      const done = [];
      for (const m of x.members) {
        const sig = signals[m.trip];
        if (!sig) continue;
        const edits = structuredClone(sig.edits || {});
        edits.born ||= {};
        if (b) edits.born[m.id] = b; else delete edits.born[m.id];
        const r = await c.call("PUT", `/api/trips/${m.trip}/signals/edits`, JSON.stringify(edits), { "content-type": "application/json" });
        if (r.status !== 200) fail([r.error || `Saving failed (${r.status})`, ...(r.problems || [])].join("\n"));
        sig.edits = edits;
        done.push(m.trip);
      }
      c._lib = null;
      return { name: a.name, birthday: b || null, trips: [...new Set(done)] };
    },
  },
  {
    name: "find_photos",
    title: "Find photos across trips",
    description: "Photos across every trip you can work on, filtered by people (names from list_photo_people), dates or years, a place, scene tags, favourites or score. Hidden photos, screenshots and documents are always left out. Returns short rows (src, trip, stop, place, taken, people, face size, score); look at them with view_photos (trip_id and src). For a slideshow, pick_photos does the choosing for you.",
    inputSchema: { type: "object", properties: { ...FILTERS, offset: { type: "integer", minimum: 0, default: 0 }, limit: { type: "integer", minimum: 1, maximum: 200, default: 50 } } },
    annotations: read,
    async run(c, a) {
      const { signals, entries } = await library(c);
      if (a.people?.length && !Object.keys(signals).length) fail("Who is in the photos is only for a trip's admins, and you aren't one on any trip here.");
      const list = findPhotos(entries, signals, filtersOf(a));
      const off = a.offset || 0, lim = Math.min(a.limit || 50, 200);
      const cr = crowdOf(signals);
      return { total: list.length, offset: off, photos: list.slice(off, off + lim).map((x) => { const { keys, lat, lng, ...r } = rowOf(x, signals, cr); return r; }) };
    },
  },
  {
    name: "pick_photos",
    title: "Pick photos for a slideshow",
    description: "Finds photos (as find_photos) and picks the best few of each group (each year, trip, stop, month, place, age or birthday), skipping near-copies, so you get a slideshow's worth of candidates in order. Each group says how many more there were, for swaps. With music, says how many slides the song holds. Then look at the picks with view_photos before saving. The settings for each idea are in slideshow_ideas.",
    inputSchema: { type: "object", properties: {
      ...FILTERS,
      group_by: { type: "string", enum: ["year", "trip", "stop", "month", "place", "age", "birthday"], default: "year" },
      per_group: { type: "integer", minimum: 1, maximum: 20, default: 2 },
      prefer: { type: "string", enum: ["score", "face", "favourite"], default: "score", description: "face: their face big and clear (for people)" },
      min_similarity: { type: "number", minimum: 0.5, maximum: 1, default: 0.8, description: "Leave out a photo this alike to one already picked" },
      person: { type: "string", description: "For age and birthday groups, and age captions: whose birthday" },
      limit: { type: "integer", minimum: 1, maximum: 400, description: "At most this many photos in all" },
      music: MUSIC,
    } },
    annotations: read,
    async run(c, a) {
      const { signals, entries } = await library(c);
      if ((a.people?.length || a.person) && !Object.keys(signals).length) fail("Who is in the photos is only for a trip's admins, and you aren't one on any trip here.");
      let list = findPhotos(entries, signals, filtersOf(a));
      if (a.alone && list.length < 6) list = findPhotos(entries, signals, { ...filtersOf(a), alone: false });
      const born = a.person ? birthdays(signals)[a.person] : null;
      if (["age", "birthday"].includes(a.group_by) && !born) fail(`Grouping by ${a.group_by} needs ${a.person ? `${a.person}'s` : "the person's"} birthday: set it with set_person_details (person names whose).`);
      const { groups, picked } = pickPhotos(list, signals, { group_by: a.group_by, per_group: a.per_group, prefer: a.prefer, min_similarity: a.min_similarity, born, limit: a.limit });
      const cr = crowdOf(signals);
      const beats = await beatsOf(c, a.music);
      let fits = null;
      if (beats) { const t = timeSlides(layoutSlides(picked.map((x) => ({ photo: x.p, group: x.s?.id }))), beats); fits = { song_holds: t.fits, picked: picked.length, wont_fit: t.dropped || 0 }; }
      return {
        found: list.length, picked: picked.length, ...(fits ? { music: fits } : {}),
        groups: groups.filter((g) => g.picked.length).map((g) => ({ group: g.key, more: g.more, photos: g.picked.map((x) => {
          const r = rowOf(x, signals, cr);
          return { src: r.src, trip: r.trip, stop: r.stop_name, place: r.place, taken: r.taken, people: r.people, score: Math.round(r.score), caption: label(x), ...(born ? { age: ageOn(born, x.p.taken) } : {}) };
        }) })),
      };
    },
  },
  {
    name: "list_music",
    title: "List music",
    description: "The tracks you can put in a slideshow or walkthrough: your own uploads (and the site's for a site admin), then the built-in library (owner \"library\": original tracks made for Hawalius, free to use anywhere, with moods such as calm, upbeat, nostalgic, playful, dreamy, uplifting). Match the mood to the show. Uploads are private: others only hear one in a show or walkthrough it's in. New tracks are uploaded in the app (Shows > a slideshow > Music).",
    inputSchema: { type: "object", properties: {} },
    annotations: read,
    async run(c) {
      const r = await c.call("GET", "/api/music");
      if (r.status !== 200) fail(r.error || "Couldn't read music");
      return { tracks: (r.list || []).map((t) => ({ owner: t.owner, id: t.id, title: t.title, artist: t.artist, seconds: t.duration, moods: t.moods })) };
    },
  },
  {
    name: "list_shows",
    title: "List shows",
    description: "Slideshows and saved links on the Shows shelf that you made or can watch.",
    inputSchema: { type: "object", properties: {} },
    annotations: read,
    async run(c) {
      const r = await c.call("GET", "/api/shows");
      if (r.status !== 200) fail(r.error || "Couldn't read shows");
      return { shows: (r.list || []).map((s) => ({ id: s.id, title: s.title, kind: s.kind, visibility: s.visibility, mine: s.mine, photos: s.count, url: s.url, music: s.music, saved: s.saved })), open: `${c.origin}/#shows` };
    },
  },
  {
    name: "save_slideshow",
    title: "Save a slideshow",
    description: "Saves a slideshow on the Shows shelf (new, or changes one of yours by show_id). items in order: photos { src, caption? } and title cards { card: { title, sub? } } such as a year or \"Ada, aged 6\". Layouts (one, two, three, four, mosaic) and transitions are chosen automatically to the music's beats; set layout or transition on an item only when asked. visibility: \"me\" (default), \"people\" (anyone who can already see every trip in it) or \"link\" (anyone with the link, until it's changed back). Ask before anything other than \"me\".",
    inputSchema: { type: "object", properties: {
      show_id: { type: "string", description: "To change one of yours" },
      title: { type: "string" },
      items: { type: "array", maxItems: 400, items: { type: "object", properties: { src: { type: "string" }, caption: { type: "string" }, card: { type: "object", properties: { title: { type: "string" }, sub: { type: "string" } } }, layout: { type: "string", enum: LAYOUTS }, transition: { type: "string", enum: TRANSITIONS } } } },
      music: MUSIC,
      pace: { type: "string", enum: ["beat", "seconds", "click"], description: "beat (default with music), seconds, or click through" },
      seconds: { type: "number", minimum: 1.5, maximum: 20 },
      visibility: { type: "string", enum: ["me", "people", "link"], default: "me" },
    }, required: ["title", "items"] },
    annotations: write,
    async run(c, a) {
      const id = a.show_id || `${slug(a.title) || "show"}-${Math.random().toString(36).slice(2, 7)}`;
      if (!SHOW_ID.test(id)) fail("show_id must be from list_shows");
      const body = { kind: "slideshow", title: a.title, items: a.items, music: a.music || null, pace: a.pace || (a.music ? "beat" : "seconds"), seconds: a.seconds || 4, visibility: a.visibility || "me" };
      const r = await c.call("PUT", `/api/shows/${id}`, JSON.stringify(body), { "content-type": "application/json" });
      if (r.status !== 200) fail([r.error || `Saving failed (${r.status})`, ...(r.problems || [])].join("\n"));
      return { show_id: id, title: r.title, photos: r.count, visibility: r.visibility, open: `${c.origin}/#shows`, ...(r.link ? { link: r.link } : {}) };
    },
  },
  {
    name: "save_show_link",
    title: "Save a link on the Shows shelf",
    description: "Saves a link to a slideshow or page made elsewhere, such as an artifact you made on claude.ai, on the person's Shows shelf in Hawalius, with a title and an optional cover photo. It opens only for people it's shared with where it was made.",
    inputSchema: { type: "object", properties: { show_id: { type: "string" }, title: { type: "string" }, url: { type: "string", description: "An https address" }, cover: { type: "string", description: "A photo src for the tile" }, visibility: { type: "string", enum: ["me", "people"], default: "me" } }, required: ["title", "url"] },
    annotations: write,
    async run(c, a) {
      const id = a.show_id || `${slug(a.title) || "link"}-${Math.random().toString(36).slice(2, 7)}`;
      const r = await c.call("PUT", `/api/shows/${id}`, JSON.stringify({ kind: "link", title: a.title, url: a.url, cover: a.cover || null, visibility: a.visibility || "me" }), { "content-type": "application/json" });
      if (r.status !== 200) fail([r.error || `Saving failed (${r.status})`, ...(r.problems || [])].join("\n"));
      return { show_id: id, title: r.title, open: `${c.origin}/#shows` };
    },
  },
  {
    name: "save_walkthrough",
    title: "Save a trip walkthrough",
    description: "Saves a walkthrough on a trip: a way to play it on its map, stop by stop, with music. Start from a kind (highlights, the default: about four a stop, spread over its places; hero: the best photo a stop; top: the best few; everything: all photos in order; story: with each stop's writing; people: only photos with chosen people) and change any setting. Music is chosen to suit it unless you pass one (or null for none); length is how many seconds it should last (photos are shared out to fit). Everyone who can see the trip can run it from Walkthrough on its map. Replaces one with the same walkthrough_id.",
    inputSchema: { type: "object", properties: {
      trip_id: { type: "string" }, walkthrough_id: { type: "string" }, name: { type: "string" },
      kind: { type: "string", enum: Object.keys(WALK_KINDS), default: "highlights" },
      photos: { type: "string", enum: ["hero", "top", "all"] }, top: { type: "integer", minimum: 1, maximum: 10 },
      stops: { type: "array", items: { type: "string" }, description: "Only these stop ids (all when left out)" },
      place: { type: "string", enum: ["right", "top", "full"] }, journey: { type: "string", enum: ["draw", "fly", "cut"] },
      pace: { type: "string", enum: ["beat", "seconds", "click"] }, seconds: { type: "number", minimum: 1.5, maximum: 20 },
      layouts: { type: "string", enum: ["auto", "one"] }, music: { anyOf: [MUSIC, { type: "string", enum: ["auto"] }, { type: "null" }] },
      length: { type: "integer", minimum: 30, maximum: 3600, description: "Seconds it should last; leave out for as long as its photos take" },
      show: { type: "object", properties: { captions: { type: "boolean" }, places: { type: "boolean" }, dates: { type: "boolean" }, ages: { type: "boolean" }, writing: { type: "boolean" } } },
      people: { type: "array", items: { type: "string" } }, default: { type: "boolean", description: "Play this one first" },
    }, required: ["trip_id", "name"] },
    annotations: write,
    async run(c, a) {
      const t = await c.load(a.trip_id, "edit");
      const list = Array.isArray(t.trip.walkthroughs) ? t.trip.walkthroughs : [];
      const keys = ["photos", "top", "stops", "place", "journey", "pace", "seconds", "layouts", "music", "length", "people", "default"];
      const id = a.walkthrough_id || slug(a.name) || "walkthrough";
      const w = walkthrough(a.kind || "highlights", { id, name: a.name, ...Object.fromEntries(keys.filter((k) => a[k] !== undefined).map((k) => [k, a[k]])), ...(a.show ? { show: a.show } : {}) });
      if (!w.default) delete w.default; else for (const x of list) delete x.default;
      if (!w.people?.length) delete w.people;
      const at = list.findIndex((x) => x.id === id);
      at >= 0 ? list.splice(at, 1, w) : list.push(w);
      t.trip.walkthroughs = list;
      await c.save(t);
      return { trip: t.trip.id, walkthrough: w, run: `${c.origin}/#${t.trip.id}`, note: "Run it from Walkthrough on the trip's map (or press R)." };
    },
  },
];

// MCP prompts: ready-made starters a client can offer (where it shows them), the same ideas as slideshow_ideas.
export const PROMPTS = [
  { name: "person_over_the_years", title: "Someone over the years", description: "A slideshow of one person across every trip, a photo or two a year.", arguments: [{ name: "person", description: "Their name, as in Hawalius", required: true }, { name: "music", description: "A song, or a mood", required: false }],
    text: (a) => `Make a Hawalius slideshow of ${a.person} over the years${a.music ? `, with music: ${a.music}` : ""}. Follow slideshow_ideas (idea "person-years"): list_photo_people to check the name, pick_photos with people ["${a.person}"], alone, group_by year, prefer face, then look at every pick with view_photos and swap out wrong matches before saving it for me only.` },
  { name: "birthdays", title: "Birthdays over the years", description: "Photos from around each of someone's birthdays.", arguments: [{ name: "person", required: true }],
    text: (a) => `Make a Hawalius slideshow of ${a.person}'s birthdays over the years. Follow slideshow_ideas (idea "birthdays"); if their birthday isn't set, ask me for it and set it with set_person_details.` },
  { name: "trip_highlights", title: "Best of a trip", description: "The best few photos from each stop of a trip, with music, as a slideshow or a walkthrough on its map.", arguments: [{ name: "trip", required: true }, { name: "as", description: "slideshow or walkthrough", required: false }],
    text: (a) => `Make a ${a.as === "walkthrough" ? "walkthrough on the map" : "slideshow"} of the best of my ${a.trip} trip on Hawalius. Follow slideshow_ideas; ask me about music first (list_music).` },
  { name: "year_in_review", title: "A year in review", description: "Every trip in a year.", arguments: [{ name: "year", required: true }],
    text: (a) => `Make a Hawalius slideshow of ${a.year} in review. Follow slideshow_ideas (idea "year-review").` },
];
