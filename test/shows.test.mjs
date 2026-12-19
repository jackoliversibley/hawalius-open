import test from "node:test";
import assert from "node:assert/strict";
import { analyse, checkBeats, loudAt } from "../scripts/beats.mjs";
import * as S from "../scripts/shows.mjs";
import * as PF from "../scripts/photo-filter.mjs";
import { ageOn, ageText, fromBirthday, findPhotos, pickPhotos, layoutSlides, chooseTransitions, timeSlides, checkShow, checkWalkthroughs, walkthrough, walkPhotos, birthdays, fitWalk, trackFor } from "../scripts/shows.mjs";
import { entriesOf } from "../scripts/photo-filter.mjs";
import { checkEdits, tidyEdits, withEdits } from "../scripts/faces.mjs";
import { validate } from "../scripts/validate.mjs";
import { api } from "../worker/index.js";
import { MemoryStore } from "../worker/gate/store.js";

// A drum loop at 120 beats a minute: a kick on beat one of each bar, a click on the others, with quiet in between.
function loop(bpm = 120, seconds = 40, rate = 11025) {
  const out = new Float32Array(seconds * rate), beat = 60 / bpm;
  for (let b = 0; b * beat < seconds - 0.2; b++) {
    const start = Math.round(b * beat * rate), kick = b % 4 === 1;
    for (let i = 0; i < rate * 0.08; i++) {
      const t = i / rate, env = Math.exp(-t * (kick ? 30 : 60));
      out[start + i] += env * (kick ? 0.9 * Math.sin(2 * Math.PI * 60 * t) : 0.4 * Math.sin(2 * Math.PI * 2000 * t));
    }
  }
  return out;
}

test("the beat finder hears the tempo, the beats and where bars start", () => {
  const m = analyse(loop(120), 11025);
  assert.ok(Math.abs(m.tempo - 120) < 3, `tempo ${m.tempo}`);
  const gaps = m.beats.slice(1).map((t, i) => t - m.beats[i]);
  assert.ok(gaps.every((g) => Math.abs(g - 0.5) < 0.04), "beats half a second apart");
  // The kicks (beat 1 of each bar here) start the bars: 0.5 s, 2.5 s, 4.5 s ...
  assert.ok(Math.abs(((m.downbeats[0] - 0.5) % 2 + 2) % 2) < 0.05 || Math.abs(((m.downbeats[0] - 0.5) % 2 + 2) % 2 - 2) < 0.05, `downbeat ${m.downbeats[0]}`);
  assert.equal(m.phrases.length, Math.ceil(m.downbeats.length / 8));
  assert.deepEqual(checkBeats(m), []);
  assert.ok(loudAt(m, 10) > 0);
  assert.ok(m.end <= m.duration);
});

test("ages and birthdays", () => {
  assert.equal(ageOn("2020-05-03", "2026-05-02T10:00"), 5);
  assert.equal(ageOn("2020-05-03", "2026-05-03"), 6);
  assert.equal(ageOn("2020", "2026-01-01"), 6);
  assert.equal(ageOn("2020-05-03", "2019-01-01"), null);
  assert.equal(ageText("Ada", 6), "Ada, aged 6");
  assert.equal(ageText("Ada", 0), "Ada, under 1");
  assert.equal(fromBirthday("2020-05-03", "2024-05-05"), 2);
  assert.equal(fromBirthday("2020", "2024-05-05"), null);
});

test("birthdays are kept with the people fixes, and only valid ones", () => {
  assert.deepEqual(checkEdits({ born: { p6: "2020-05-03", p2: "1985" } }), []);
  assert.equal(checkEdits({ born: { p6: "3 May 2020" } }).length, 1);
  const ed = tidyEdits({ names: { p6: "Ada" }, born: { p6: "2020-05-03", p2: "" } });
  assert.deepEqual(ed.born, { p6: "2020-05-03" });
  const sig = withEdits({ people: [{ id: "p6", photos: 3 }], photos: { "photos/t/a.jpg": { people: ["p6"] } } }, ed);
  assert.equal(sig.people[0].born, "2020-05-03");
  assert.deepEqual(birthdays({ t: { ...sig, edits: ed } }), { Ada: "2020-05-03" });
});

// Three trips with Ada in them, one a year.
const H = (n) => n.toString(16).padStart(16, "0");
const TONE = "8".repeat(96);
function library() {
  const trip = (id, year, srcs) => ({ id, title: `Trip ${year}`, stops: [{ id: "s1", name: `Stop ${year}`, lat: 50, lng: 0 }],
    photos: srcs.map(([f, score, hash], k) => ({ src: `photos/${id}/${f}.jpg`, stop: "s1", taken: `${year}-07-0${k + 1}T10:00`, score, hash: H(hash), tone: TONE, w: 4000, h: 3000 })) });
  const trips = [trip("a", 2022, [["e1", 60, 1], ["e2", 70, 1], ["x", 90, 999999]]), trip("b", 2023, [["e3", 50, 77777], ["e4", 80, 0xffff0000]]), trip("c", 2024, [["e5", 40, 5]])];
  const sig = (srcs) => ({ people: [{ id: "p6", name: "Ada", photos: srcs.length, born: "2020-05-03" }], photos: Object.fromEntries(srcs.map((s) => [s, { people: ["p6"], face: 0.05 }])), edits: {} });
  const signals = { a: sig(["photos/a/e1.jpg", "photos/a/e2.jpg"]), b: sig(["photos/b/e3.jpg", "photos/b/e4.jpg"]), c: sig(["photos/c/e5.jpg"]) };
  return { trips, signals, entries: entriesOf(trips) };
}

test("pick_photos: the best of Ada each year, without near-copies", () => {
  const { signals, entries } = library();
  const list = findPhotos(entries, signals, { people: ["Ada"] });
  assert.equal(list.length, 5);
  const { groups, picked } = pickPhotos(list, signals, { group_by: "year", per_group: 2, prefer: "face" });
  assert.deepEqual(groups.map((g) => g.key), ["2022", "2023", "2024"]);
  // e1 and e2 are the same picture (same fingerprint): only the better one is kept.
  assert.deepEqual(groups[0].picked.map((x) => x.p.src), ["photos/a/e2.jpg"]);
  assert.equal(groups[1].picked.length, 2);
  assert.equal(picked.length, 4);
  const ages = pickPhotos(list, signals, { group_by: "age", born: "2020-05-03" }).groups.map((g) => +g.key);
  assert.deepEqual(ages, [2, 3, 4]);
});

test("layouts vary, pairs portraits, and grids bursts", () => {
  const p = (n, w = 4000, h = 3000, t = n) => ({ src: `photos/a/${n}.jpg`, w, h, taken: `2024-01-01T10:${String(t).padStart(2, "0")}:00` });
  const items = [{ card: { title: "2024" } }, ...[1, 2, 3, 4].map((n) => ({ photo: p(n, 4000, 3000, 0), group: "s" })), { photo: p(10, 3000, 4000, 30) }, { photo: p(11, 3000, 4000, 40) }, { photo: p(12, 4000, 3000, 50) }];
  const s = layoutSlides(items);
  assert.equal(s[0].layout, "card");
  assert.equal(s[1].layout, "four", "a burst of four becomes a grid");
  assert.ok(s.some((x) => x.layout === "two"), "two portraits side by side");
  const t = chooseTransitions(s, () => 0.9);
  assert.equal(t[0].transition, "fade");
  for (let i = 2; i < t.length; i++) assert.ok(!(t[i].transition === t[i - 1].transition && t[i].transition === t[i - 2].transition), "never three the same");
});

test("slides change on downbeats and end on the song's ending", () => {
  const beats = { tempo: 120, duration: 60, end: 56, downbeats: Array.from({ length: 30 }, (_, i) => i * 2), phrases: [0, 16, 32, 48], loud: { step: 0.5, values: Array(120).fill(0.6) } };
  const slides = Array.from({ length: 8 }, (_, i) => ({ layout: i === 3 ? "card" : "one", photos: [] }));
  const { slides: out, fits } = timeSlides(slides, beats);
  assert.equal(out.length, 8);
  for (const s of out.slice(1)) assert.ok(beats.downbeats.includes(s.at), `starts on a downbeat: ${s.at}`);
  assert.equal(out[3].at % 16, 0, "the card waits for a phrase");
  assert.ok(fits >= 10);
  const plain = timeSlides(slides, null, { seconds: 3 });
  assert.equal(plain.slides[1].at, 3);
});

test("shows and walkthroughs are checked", () => {
  assert.deepEqual(checkShow({ kind: "slideshow", title: "Ada over the years", items: [{ card: { title: "2022" } }, { src: "photos/a/e1.jpg", caption: "Bled" }], visibility: "me" }), []);
  assert.ok(checkShow({ kind: "slideshow", title: "x", items: [{ src: "../secret" }] }).length);
  assert.deepEqual(checkShow({ kind: "link", title: "Made by Claude", url: "https://claude.ai/artifact/abc" }), []);
  assert.ok(checkShow({ kind: "link", title: "x", url: "javascript:alert(1)" }).length);
  const t = { id: "a", title: "A", stops: [{ id: "s1", name: "S", lat: 0, lng: 0 }], walkthroughs: [walkthrough("top", { id: "top", name: "Top 5" }), walkthrough("highlights", { id: "hi", name: "Highlights", stops: ["s1"], music: { owner: "admin", id: "dean-town" } })] };
  assert.deepEqual(validate(t), []);
  assert.ok(checkWalkthroughs([{ ...walkthrough("top", { id: "x", name: "X" }), stops: ["nope"] }], t).length);
  assert.ok(checkWalkthroughs([walkthrough("top", { id: "x", name: "X", default: true }), walkthrough("top", { id: "y", name: "Y", default: true })], t).length);
});

test("a walkthrough picks the hero, the top few skipping copies, or everything", () => {
  const { trips } = library();
  const t = trips[0], s = t.stops[0];
  assert.deepEqual(walkPhotos(walkthrough("hero"), t, s, t.photos).map((p) => p.src), ["photos/a/x.jpg"]);
  assert.deepEqual(walkPhotos(walkthrough("top", { top: 3 }), t, s, t.photos).map((p) => p.src), ["photos/a/e2.jpg", "photos/a/x.jpg"]);
  assert.equal(walkPhotos(walkthrough("everything"), t, s, t.photos).length, 3);
  // The default plays a few a stop, with music chosen for it.
  assert.equal(walkthrough().photos, "top");
  assert.equal(walkthrough().music, "auto");
  assert.deepEqual(checkWalkthroughs([walkthrough("highlights", { id: "h", name: "H", length: 120 })], t), []);
  assert.ok(checkWalkthroughs([walkthrough("highlights", { id: "h", name: "H", length: 5 })], t).length);
});

test("a walkthrough spreads a stop's photos over its places, and fits a length", () => {
  const t = { id: "a", stops: [{ id: "s1", places: [{ id: "lake" }, { id: "town" }] }] };
  const photos = [{ src: "a", at: "lake", score: 90 }, { src: "b", at: "lake", score: 85 }, { src: "c", at: "town", score: 40 }, { src: "d", score: 60 }];
  assert.deepEqual(walkPhotos(walkthrough("top", { top: 3 }), t, t.stops[0], photos).map((p) => p.src).sort(), ["a", "c", "d"]);
  const lists = [[1, 2, 3, 4, 5, 6, 7, 8], [1, 2], [1, 2, 3, 4]];
  // 60 seconds, 3 stops at 3 s each, 3 s a photo: room for 17 photos, so all 14 stay and each stays a little longer.
  const loose = fitWalk(lists, { length: 60, slot: 3, stopCost: 3 });
  assert.equal(loose.lists, lists);
  assert.ok(loose.stretch > 1.1 && loose.stretch < 1.3);
  // 30 seconds: room for 7, shared out with at least one a stop.
  const tight = fitWalk(lists, { length: 30, slot: 3, stopCost: 3 });
  assert.deepEqual(tight.lists.map((l) => l.length), [4, 1, 2]);
  assert.equal(fitWalk(lists, {}).stretch, 1);
  // Music for a mood: the library's that suits it first.
  const tracks = [{ owner: "admin", id: "mine", moods: ["upbeat"] }, { owner: "library", id: "calm-one", moods: ["calm"] }, { owner: "library", id: "up", moods: ["upbeat"] }];
  assert.deepEqual(trackFor(tracks, "upbeat"), { owner: "library", id: "up" });
  assert.deepEqual(trackFor(tracks.slice(0, 1), "calm"), { owner: "admin", id: "mine" });
  assert.equal(trackFor([], "calm"), null);
});

// ---------- The API ----------
function bucket(seed = {}) {
  const m = new Map(Object.entries(seed).map(([k, v]) => [k, typeof v === "string" ? new TextEncoder().encode(v) : v]));
  const obj = (k) => { const b = m.get(k); return { body: b, size: b.byteLength, httpEtag: '"x"', writeHttpMetadata() {}, json: async () => JSON.parse(new TextDecoder().decode(b)), text: async () => new TextDecoder().decode(b), arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) }; };
  return { m, get: async (k) => (m.has(k) ? obj(k) : null), put: async (k, v) => { m.set(k, typeof v === "string" ? new TextEncoder().encode(v) : new Uint8Array(v)); }, delete: async (k) => { for (const x of [].concat(k)) m.delete(x); }, list: async ({ prefix }) => ({ objects: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }) };
}
function site() {
  const rec = (id, owner, year, hidden) => JSON.stringify({ owner, trip: { id, title: `Trip ${id}`, year, stops: [{ id: "s1", name: "Stop", lat: 1, lng: 1 }], ...(id === "mine" ? { walkthroughs: [walkthrough("top", { id: "top", name: "Top", music: { owner: "c1", id: "song" } })] } : {}) },
    photos: [{ src: `photos/${id}/a.jpg`, stop: "s1", taken: `${year}-01-01` }, { src: `photos/${id}/h.jpg`, stop: "s1", hidden: !!hidden }] });
  const MEDIA = bucket({ "trips/mine.json": rec("mine", "c1", 2022, true), "trips/theirs.json": rec("theirs", "c2", 2023), "music/c1/song.m4a": new Uint8Array([1, 2, 3, 4, 5, 6]), "music/c1/song.json": JSON.stringify({ format: "hawalius-track", id: "song", title: "Song One", artist: "Band", file: "song.m4a", mime: "audio/mp4" }), "music/admin/site.json": JSON.stringify({ id: "site", title: "Site song" }) });
  const store = new MemoryStore();
  const env = { MEDIA, SESSION_SECRET: "s".repeat(40), ASSETS: { fetch: async () => new Response("[]") } };
  const deps = { store };
  const call = async (user, path, init = {}) => { const req = new Request("https://trips.example.com" + path, init); const res = await api(req, env, new URL(req.url), user, deps); return { status: res.status, body: res.headers.get("content-type")?.includes("json") ? await res.json() : await res.arrayBuffer() }; };
  return { MEDIA, store, call };
}
const c1 = { id: "c1", name: "Sam" }, c2 = { id: "c2", name: "Kit" };

test("music is private to its owner, except through a walkthrough or show that uses it", async () => {
  const { call, store } = site();
  await store.setGrant("c2", "mine", "view");
  assert.deepEqual((await call(c1, "/api/music")).body.map((t) => t.id), ["song"]);
  assert.deepEqual((await call({ id: "admin", admin: true }, "/api/music")).body.map((t) => t.id), ["site"]);
  assert.equal((await call(c1, "/api/music/c1/song")).status, 200);
  assert.equal((await call(c2, "/api/music/c1/song")).status, 404);
  // Kit can see the trip whose walkthrough uses it.
  const via = await call(c2, "/api/music/c1/song?trip=mine", { headers: { range: "bytes=0-1" } });
  assert.equal(via.status, 206);
  assert.equal((await call(c2, "/api/music/c1/song?trip=theirs")).status, 404);
  // Only the owner writes the music map.
  const map = analyse(loop(120, 10), 11025);
  assert.equal((await call(c2, "/api/music/c1/song/beats", { method: "PUT", body: JSON.stringify(map) })).status, 403);
  assert.equal((await call(c1, "/api/music/c1/song/beats", { method: "PUT", body: JSON.stringify(map) })).status, 200);
  assert.equal((await call(c1, "/api/music")).body[0].analysed, true);
  // Uploading checks the type.
  assert.equal((await call(c1, "/api/music/new-one", { method: "PUT", headers: { "content-type": "text/plain" }, body: "x" })).status, 415);
  const up = await call(c1, "/api/music/new-one?title=Hi&artist=Me&duration=60", { method: "PUT", headers: { "content-type": "audio/mpeg" }, body: new Uint8Array([9, 9]) });
  assert.equal(up.status, 200);
  assert.equal(up.body.title, "Hi");
});

test("shows: the maker, the trips' people, or a link; never hidden photos or other people's trips", async () => {
  const { call, store, MEDIA } = site();
  const show = { kind: "slideshow", title: "Best", items: [{ card: { title: "2022" } }, { src: "photos/mine/a.jpg" }, { src: "photos/mine/h.jpg" }], music: { owner: "c1", id: "song" }, visibility: "me" };
  assert.equal((await call(c1, "/api/shows/best", { method: "PUT", body: JSON.stringify({ ...show, items: [{ src: "photos/theirs/a.jpg" }] }) })).status, 403);
  assert.equal((await call(c1, "/api/shows/best", { method: "PUT", body: JSON.stringify(show) })).status, 200);
  const mine = await call(c1, "/api/shows/best");
  assert.deepEqual(mine.body.items.filter((x) => x.src).map((x) => x.src), ["photos/mine/a.jpg"], "the hidden photo is left out");
  assert.equal((await call(c2, "/api/shows/best")).status, 404);
  await store.setGrant("c2", "mine", "view");
  assert.equal((await call(c2, "/api/shows/best")).status, 404, "still just the maker's");
  await call(c1, "/api/shows/best", { method: "PUT", body: JSON.stringify({ ...show, visibility: "people" }) });
  assert.equal((await call(c2, "/api/shows/best")).status, 200);
  assert.equal((await call(c2, "/api/music/c1/song?show=best")).status, 200);
  assert.equal((await call(c2, "/api/shows/best", { method: "PUT", body: JSON.stringify(show) })).status, 403);
  assert.equal((await call(c2, "/api/shows/best", { method: "DELETE" })).status, 403);
  // A link: made once, kept while it stays a link.
  const a = await call(c1, "/api/shows/best", { method: "PUT", body: JSON.stringify({ ...show, visibility: "link" }) });
  const b = await call(c1, "/api/shows/best", { method: "PUT", body: JSON.stringify({ ...show, title: "Best!", visibility: "link" }) });
  assert.match(a.body.link, /^https:\/\/trips\.example\.com\/shared\/show\/best\.[0-9a-f]{36}$/);
  assert.equal(a.body.link, b.body.link);
  const { sharedShow } = await import("../worker/shows.js");
  const env = { MEDIA, ASSETS: { fetch: async () => new Response("x", { status: 404 }) } };
  const load = async (id) => { const r = JSON.parse(new TextDecoder().decode(MEDIA.m.get(`trips/${id}.json`))); return { ...r }; };
  const data = await sharedShow(new Request(b.body.link + "/data"), env, load);
  const j = await data.json();
  assert.equal(j.items.filter((x) => x.src).length, 1);
  assert.match(j.items.find((x) => x.src).src, /\/p\/0$/);
  assert.equal((await sharedShow(new Request(b.body.link.replace(/.$/, (c) => (c === "0" ? "1" : "0")) + "/data"), env, load)).status, 404);
  const page = await sharedShow(new Request(b.body.link), env, load);
  assert.doesNotMatch(await page.text(), /<script>/, "no inline scripts");
  // Back to "me": the link stops.
  await call(c1, "/api/shows/best", { method: "PUT", body: JSON.stringify(show) });
  assert.equal((await sharedShow(new Request(b.body.link + "/data"), env, load)).status, 404);
  // A saved link to a Claude artifact.
  assert.equal((await call(c1, "/api/shows/claude", { method: "PUT", body: JSON.stringify({ kind: "link", title: "Made by Claude", url: "https://claude.ai/artifact/x" }) })).status, 200);
  assert.deepEqual((await call(c1, "/api/shows")).body.map((s) => s.id).sort(), ["best", "claude"]);
});

test("the MCP server offers the slideshow tools and prompts", async () => {
  const { SHOW_TOOLS, PROMPTS } = await import("../worker/mcp/show-tools.js");
  const names = SHOW_TOOLS.map((t) => t.name);
  for (const n of ["slideshow_ideas", "list_photo_people", "set_person_details", "find_photos", "pick_photos", "list_music", "list_shows", "save_slideshow", "save_show_link", "save_walkthrough"]) assert.ok(names.includes(n), n);
  const { ADMIN_TOOLS, TRIP_PEOPLE_TOOLS } = await import("../worker/mcp/admin-tools.js");
  const { TOOLS } = await import("../worker/mcp/tools.js");
  const all = [...TOOLS, ...TRIP_PEOPLE_TOOLS, ...ADMIN_TOOLS, ...SHOW_TOOLS].map((t) => t.name);
  assert.equal(new Set(all).size, all.length, "no two tools share a name");
  assert.match(PROMPTS[0].text({ person: "Ada" }), /Ada over the years/);
});

test("the built-in library: everyone can pick and play it, in parts, with exact music maps", async () => {
  const { readFileSync, existsSync } = await import("node:fs");
  const dir = new URL("../public/music/library/", import.meta.url);
  const index = JSON.parse(readFileSync(new URL("index.json", dir)));
  assert.ok(index.tracks.length >= 6);
  for (const t of index.tracks) {
    assert.ok(existsSync(new URL(`${t.id}.m4a`, dir)), t.id);
    const map = JSON.parse(readFileSync(new URL(`${t.id}.beats.json`, dir)));
    assert.deepEqual(checkBeats(map), [], t.id);
    assert.equal(map.tempo, t.tempo);
    assert.ok(map.end < map.duration && map.phrases.length >= 3);
  }
  const ASSETS = { fetch: async (req) => {
    const name = new URL(req.url).pathname.replace("/music/library/", "");
    const f = new URL(name, dir);
    if (!/^[\w.-]+$/.test(name) || !existsSync(f)) return new Response("Not found", { status: 404, headers: { "content-type": "text/html" } });
    return new Response(readFileSync(f), { headers: { "content-type": name.endsWith(".json") ? "application/json" : "audio/mp4", etag: '"e"' } });
  } };
  const env = { MEDIA: bucket({}), SESSION_SECRET: "s".repeat(40), ASSETS };
  const call = async (user, path, init = {}) => { const req = new Request("https://trips.example.com" + path, init); return api(req, env, new URL(req.url), user, { store: new MemoryStore() }); };
  const list = await (await call(c2, "/api/music")).json();
  assert.ok(list.some((t) => t.owner === "library" && t.id === "coastline" && t.analysed && t.moods.includes("upbeat")));
  const part = await call(c2, "/api/music/library/coastline", { headers: { range: "bytes=0-99" } });
  assert.equal(part.status, 206);
  assert.equal((await part.arrayBuffer()).byteLength, 100);
  assert.match(part.headers.get("content-range"), /^bytes 0-99\/\d+$/);
  assert.equal((await call(c2, "/api/music/library/coastline/beats")).status, 200);
  assert.equal((await call(c2, "/api/music/library/coastline/beats", { method: "PUT", body: "{}" })).status, 403);
  assert.equal((await call(c2, "/api/music/library/nope")).status, 404);
});

test("joinBeats plays songs one after another as one beat map", () => {
  const a = { tempo: 120, beats: [0, 0.5, 1], downbeats: [0, 2], phrases: [0], loud: { step: 0.5, values: [0.2, 0.4, 0.6, 0.8] }, end: 2 };
  const b = { tempo: 90, beats: [0, 1], downbeats: [0], phrases: [0], loud: { step: 0.5, values: [1, 1] }, end: 1 };
  const j = S.joinBeats([a, b]);
  assert.equal(j.duration, 3);
  assert.deepEqual(j.starts, [0, 2]);
  assert.deepEqual(j.downbeats, [0, 2]);
  assert.ok(j.phrases.includes(2));
  assert.equal(j.tempo, 120);
});

test("onTheWay keeps only photos along the journey between two stops", () => {
  const from = { lat: 48.4, lng: -123.4 }, to = { lat: 48.8, lng: -122.5 };
  const mid = { src: "a", lat: 48.6, lng: -122.95 }, atEnd = { src: "b", lat: 48.8, lng: -122.5 }, off = { src: "c", lat: 49.6, lng: -121 }, none = { src: "d" };
  assert.deepEqual(PF.onTheWay([mid, atEnd, off, none], from, to).map((p) => p.src), ["a"]);
});

test("a walkthrough can last as long as its music, with several songs", () => {
  const t = { stops: [{ id: "a" }], walkthroughs: [{ id: "w", name: "W", kind: "top", photos: "top", top: 4, place: "right", journey: "draw", pace: "beat", length: "music", music: [{ owner: "library", id: "coastline" }, { owner: "admin", id: "dean-town" }] }] };
  assert.deepEqual(S.checkWalkthroughs(t.walkthroughs, t), []);
});

test("a walkthrough's best photos prefer ones with a location, unless a stop hasn't enough", () => {
  const ph = (src, score, geo) => ({ src, score, ...(geo ? { lat: 1, lng: 1 } : {}) });
  const photos = [ph("a", 95, false), ph("b", 80, true), ph("c", 70, true), ph("d", 90, false)];
  const t = { stops: [] }, s = { id: "s" };
  assert.deepEqual(S.walkPhotos({ photos: "top", top: 2 }, t, s, photos).map((p) => p.src).sort(), ["b", "c"]);
  assert.equal(S.walkPhotos({ photos: "top", top: 3 }, t, s, photos).length, 3);
});

test("a link takes a Collaborator or Trip admin of every trip in it, and stops showing a trip they lose", async () => {
  const { call, store, MEDIA } = site();
  const show = { kind: "slideshow", title: "Theirs", items: [{ src: "photos/mine/a.jpg" }], visibility: "link" };
  // Kit only views Sam's trip: Kit can keep a show of it, or show it to the trip's people, but not publish it.
  await store.setGrant("c2", "mine", "view");
  assert.equal((await call(c2, "/api/shows/kits", { method: "PUT", body: JSON.stringify(show) })).status, 403);
  assert.equal((await call(c2, "/api/shows/kits", { method: "PUT", body: JSON.stringify({ ...show, visibility: "people" }) })).status, 200);
  // As a Collaborator, Kit can.
  await store.setGrant("c2", "mine", "edit");
  store.rows.set("c2", { id: "c2", name: "Kit", active: 1, role: "user" });
  const made = await call(c2, "/api/shows/kits", { method: "PUT", body: JSON.stringify(show) });
  assert.equal(made.status, 200);
  const { sharedShow } = await import("../worker/shows.js");
  const { tripAccess } = await import("../worker/gate/access.js");
  const env = { MEDIA, ASSETS: { fetch: async () => new Response("x", { status: 404 }) } };
  const load = async (id) => JSON.parse(new TextDecoder().decode(MEDIA.m.get(`trips/${id}.json`)));
  const makerCan = async (maker) => { const row = await store.get(maker); return row?.active ? tripAccess(env, { id: row.id }, { store }) : null; };
  const photos = async () => (await (await sharedShow(new Request(made.body.link + "/data"), env, load, makerCan)).json()).items.filter((x) => x.src).length;
  assert.equal(await photos(), 1);
  // Back to a Viewer, or taken off the trip: the link no longer shows that trip's photos.
  await store.setGrant("c2", "mine", "view");
  assert.equal(await photos(), 0);
  // Their code turned off: the link ends.
  await store.setGrant("c2", "mine", "edit");
  store.rows.set("c2", { id: "c2", name: "Kit", active: 0, role: "user" });
  assert.equal((await sharedShow(new Request(made.body.link + "/data"), env, load, makerCan)).status, 404);
});

test("a walkthrough can't name someone else's music to get hold of it", async () => {
  const { call, MEDIA, store } = site();
  const trip = (music) => ({ trip: { id: "kits", title: "Kit's", year: 2024, stops: [{ id: "s1", name: "Stop", lat: 1, lng: 1 }], walkthroughs: [walkthrough("top", { id: "top", name: "Top", music })] }, photos: [] });
  const put = (user, body) => call(user, "/api/trips/kits", { method: "PUT", body: JSON.stringify(body) });
  assert.equal((await put(c2, trip({ owner: "c1", id: "song" }))).status, 403);
  assert.equal((await put(c2, trip([{ owner: "library", id: "calm" }, { owner: "c1", id: "song" }]))).status, 403);
  assert.equal((await call(c2, "/api/music/c1/song?trip=kits")).status, 404);
  assert.equal((await put(c2, trip({ owner: "library", id: "calm" }))).status, 200);
  assert.equal((await put(c2, trip({ owner: "c2", id: "own" }))).status, 200);
  // Music a trip already has stays when someone else saves the trip.
  const rec = JSON.parse(new TextDecoder().decode(MEDIA.m.get("trips/mine.json")));
  await store.setGrant("c2", "mine", "edit");
  assert.equal((await call(c2, "/api/trips/mine", { method: "PUT", body: JSON.stringify({ trip: { ...rec.trip, title: "Renamed" }, photos: rec.photos }) })).status, 200);
});
