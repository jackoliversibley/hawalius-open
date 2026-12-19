// The Photo manager: every photo of one trip, a few trips or all the trips you can see, in one place, to find and
// tidy them. Filter by trip, stop, who is in them (people a trip admin has named), the best of each stop, hidden,
// no location, not on a stop, dates and words; group by trip, stop, month, day or person. Tick photos to hide or show
// them, tag a person, move them to a stop or make one a stop's hero, in the trips you may edit. In the trips you
// manage, People names and tidies who the Mac found, across trips at once: name someone, look through their photos,
// take out wrong matches (Not them), merge two people (Same person as), dismiss or bring back a suggestion.
// You get here from the map (the button beside Edit, or P), the globe, or Edit trip; Map, Globe and Edit trip take
// you back. The sums are in scripts/photo-filter.mjs.
{
const TM = window.TM;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const copy = (x) => JSON.parse(JSON.stringify(x));
const PAGE = 600;
const SHOWS = [["all", "Everything"], ["best", "Best of each stop"], ["hidden", "Hidden"], ["noloc", "No location"], ["unfiled", "Not on a stop"]];
const GROUPS = [["trip", "Trip"], ["stop", "Stop"], ["month", "Month"], ["day", "Day"], ["person", "Person"]];
const remembered = () => { try { return JSON.parse(localStorage.getItem("tm-pm") || "{}"); } catch { return {}; } };

let pm = null; // { view: photos | people, trips: [ids] | null, stop, people: [crowd keys], show, by, from, to, q, sel: Set(keys), limit, back, signals, busy, msg }

function open(o = {}) {
  const keep = remembered();
  pm = { view: ["people", "cleanup"].includes(o.view) ? o.view : "photos", trips: o.trips?.length ? [...o.trips] : null, stop: o.stop || "", people: [], show: keep.show || "all", by: o.trips?.length === 1 ? "stop" : keep.by || "trip",
    from: "", to: "", q: "", sel: new Set(), limit: PAGE, back: o.back || null, signals: pm?.signals || {}, busy: "", msg: "" };
  $("pm").hidden = false;
  document.documentElement.classList.add("tm-pm-open");
  hash();
  render();
  TM.loadCleanupSite().then(() => { if (pm) { peopleMins(); render(); } });
  loadSignals();
  $("pm-q").value = "";
  $("pm-back").focus();
}
function close() {
  if (!pm) return;
  pm = null;
  $("pm").hidden = true;
  document.documentElement.classList.remove("tm-pm-open");
}
const tripsAll = () => TM.trips();
const scoped = () => (pm.trips ? tripsAll().filter((t) => pm.trips.includes(t.id)) : tripsAll());
const one = () => (pm.trips?.length === 1 ? tripsAll().find((t) => t.id === pm.trips[0]) : null);
function hash() {
  const h = one() ? `photos/${one().id}` : "photos";
  if (location.hash.slice(1) !== h) history.replaceState(null, "", "#" + h);
}
function save() { try { localStorage.setItem("tm-pm", JSON.stringify({ show: pm.show, by: pm.by })); } catch {} }

// Who is in which photo comes with each trip's signals, which only its admins get (worker/signals.js).
async function loadSignals() {
  const p = pm;
  const want = tripsAll().filter((t) => t.manage && !(t.id in p.signals));
  p.loading = new Set(want.map((t) => t.id));
  await Promise.all(want.map(async (t) => {
    const r = await fetch(`api/trips/${encodeURIComponent(t.id)}/signals`).catch(() => null);
    p.signals[t.id] = r?.ok ? await r.json().catch(() => null) : null;
    p.loading.delete(t.id);
  }));
  peopleMins();
  if (pm === p && want.length) render();
}
// Someone is suggested once they're in as many photos as each trip's clean-up settings say (Tag people).
function peopleMins() {
  if (!pm) return;
  for (const t of tripsAll()) if (pm.signals[t.id]) pm.signals[t.id].min = Cleanup.settingsOf(t, TM.cleanupSite()).people;
}

// pm.back: { from: "map" | "globe" | "editor", trip, idx }, where the manager was opened from.
// Back always goes to the globe, whose list of trips has Go to trip and Edit for each.
function back() {
  const b = pm.back || {}, t = one();
  close();
  TM.openTrip((t || tripsAll().find((x) => x.id === b.trip) || tripsAll()[0]).id, -1);
  TM.globe?.();
}
function showOnMap(t, i) { close(); TM.openTrip(t.id, i ?? -1); }
function editTrip(t) { close(); TM.openTrip(t.id, -1); setTimeout(() => TM.openEditor?.({ view: "photos" }), 0); }

function render() {
  if (!pm) return;
  const all = PhotoFilter.entriesOf(tripsAll()), t1 = one();
  const inScope = all.filter((x) => !pm.trips || pm.trips.includes(x.t.id));
  let list = PhotoFilter.filterPhotos(all, pm, pm.signals);
  // "See them" in Automatic clean-up: only the photos it would hide.
  if (pm.only) list = list.filter((x) => pm.only.has(x.key));
  pm.list = list;
  pm.sel = new Set([...pm.sel].filter((k) => list.some((x) => x.key === k)));
  // The bar: back, the trips menu, search, and Edit trip when one trip you can edit is open.
  $("pm-back-label").textContent = "Globe";
  $("pm-back").title = "Back to the globe, and all your trips";
  $("pm-scope").innerHTML = `<option value="">All trips</option>${pm.trips && pm.trips.length > 1 ? `<option value="~" selected>${pm.trips.length} trips</option>` : ""}${tripsAll().map((t) => `<option value="${esc(t.id)}"${t1 === t ? " selected" : ""}>${esc(tripName(t))}</option>`).join("")}`;
  $("pm-edit").hidden = !(t1 && t1.access === "edit");
  $("pm-map").hidden = !t1; // Map and Edit trip sit together at the very top
  $("pm-rail").innerHTML = rail(all, inScope);
  if (pm.view === "people") { $("pm-main").innerHTML = peopleView(inScope); return; }
  if (pm.view === "cleanup") { $("pm-main").innerHTML = cleanupView(); return; }
  { const w = pm.people.length === 1 ? crowd().get(pm.people[0]) : null; ringing = w && !w.name && !w.dismissed ? w : null; }
  const groups = PhotoFilter.groupPhotos(list, pm.by, pm.signals);
  // The photos in the order they're shown (a photo of two people shows twice when grouped by person), for the lightbox.
  pm.order = groups.flatMap((g) => g.items).slice(0, pm.limit);
  let left = pm.limit;
  const n = (k) => `${k.toLocaleString()} ${k === 1 ? "photo" : "photos"}`;
  const active = [
    ...(pm.stop && t1 ? [["stop", t1.stops.find((s) => s.id === pm.stop)?.name || "Stop"]] : []),
    ...pm.people.map((k) => [`person:${k}`, whoName(k)]),
    ...(pm.show !== "all" ? [["show", SHOWS.find((s) => s[0] === pm.show)[1]]] : []),
    ...(pm.from || pm.to ? [["when", [pm.from, pm.to].filter(Boolean).join(" to ")]] : []),
    ...(pm.q ? [["q", `“${pm.q}”`]] : []),
    ...(pm.only ? [["only", "What the clean-up would hide"]] : []),
  ];
  const head = `<div class="tm-pm-head">
    <span class="tm-pm-count">${n(list.length)}${!t1 && !pm.trips ? "" : ""}${groups.length > 1 && pm.by === "trip" ? ` in ${groups.length} trips` : ""}</span>
    ${active.map(([k, label]) => `<button class="tm-chip" data-pm-clear="${esc(k)}" aria-label="Stop filtering by ${esc(label)}">${esc(label)} <span aria-hidden="true">✕</span></button>`).join("")}
    ${active.length > 1 ? `<button class="ui-button ui-button--text" data-pm-clear="all">Clear</button>` : ""}
    <span class="tm-pm-by"><span class="ui-secondary">Group by</span><span class="ui-segmented" role="group" aria-label="Group by">${GROUPS.map(([k, l]) => `<button data-pm-by="${k}" aria-pressed="${pm.by === k}">${l}</button>`).join("")}</span></span>
    ${list.length ? `<button class="ui-button ui-button--text" data-pm-all>${pm.sel.size && pm.sel.size === Math.min(list.length, pm.limit) ? "Select none" : "Select all"}</button>` : ""}
  </div>`;
  const body = groups.map((g) => {
    if (left <= 0) return "";
    const items = g.items.slice(0, left);
    left -= items.length;
    const t = g.trip, links = t && !t1 ? `<span class="tm-pm-links"><button class="ui-button ui-button--text" data-pm-only="${esc(t.id)}">Only this trip</button></span>` : "";
    return `<section class="tm-pm-group"><div class="tm-pm-ghead"><h3 class="ui-headline">${esc(pm.by === "trip" && t ? tripName(t) : g.title)}</h3><span class="ui-secondary">${esc([pm.by !== "trip" && !t1 && (pm.by === "stop" && t ? tripName(t) : g.sub), g.span, n(g.items.length)].filter(Boolean).join(" · "))}</span>${links}</div>
      <div class="tm-browse tm-pm-grid${pm.sel.size ? " selecting" : ""}">${items.map(card).join("")}</div></section>`;
  }).join("");
  const more = list.length > pm.limit ? `<p class="tm-pm-more"><button class="ui-button" data-pm-more>Show ${Math.min(PAGE, list.length - pm.limit).toLocaleString()} more</button> <span class="ui-secondary">of ${(list.length - pm.limit).toLocaleString()} not shown yet</span></p>` : "";
  const empty = !list.length ? `<p class="tm-hint">${inScope.length ? "No photos match. Try fewer filters." : "No photos here yet."}</p>` : "";
  const who = pm.people.length === 1 ? crowd().get(pm.people[0]) : null;
  if (!who) pm.coverPick = null;
  $("pm-main").innerHTML = (who ? personHead(who, list.length) : "") + head + (pm.msg ? `<p class="tm-hint" role="status">${esc(pm.msg)}</p>` : "") + body + more + empty + (pm.sel.size ? bulkBar() : "");
  if (ringing) findRings(ringing);
}

// ---------- Rings: someone not named yet has their face ringed in each photo, so you can see who the
// suggestion means. Where the face is comes from the faces found (signals at, percent of the photo); photos looked at
// before that was kept are looked at again in this browser, once per page (src/faces.js locateFaces).
let ringing = null;
const rings = new Map(); // "<person key>|<src>" -> [x, y, w, h] or null
let locating = null;
function ringOf(x) {
  if (!ringing || x.p.rotate) return undefined;
  const at = pm.signals[x.t.id]?.photos?.[x.p.src]?.at || {};
  const id = idsIn(ringing, x.t.id).find((i) => at[i]);
  return id ? at[id] : rings.get(`${ringing.key}|${x.p.src}`);
}
// The ring over the photo's tile (4:3, the photo cropped to fill it), as a circle round the face.
function ringHtml(x, box) {
  const p = x.p, a = p.w && p.h ? p.w / p.h : 4 / 3, tile = 4 / 3;
  const sx = a > tile ? tile / a : 1, sy = a > tile ? 1 : a / tile; // how much of the photo shows, across and down
  const cx = ((box[0] + box[2] / 2) / 100 - (1 - sx) / 2) / sx, cy = ((box[1] + box[3] / 2) / 100 - (1 - sy) / 2) / sy;
  const d = (Math.max(box[2] / sx, (box[3] / sy) * 0.75) / 100) * 1.35; // diameter, as a share of the tile's width
  if (cx < 0 || cx > 1 || cy < 0 || cy > 1) return "";
  return `<span class="tm-ring" style="left:${(cx * 100).toFixed(1)}%;top:${(cy * 100).toFixed(1)}%;width:${(d * 100).toFixed(1)}%" aria-hidden="true"></span>`;
}
async function findRings(who) {
  const todo = pm.order.filter((x) => x.t.manage && ringOf(x) === undefined && !x.p.rotate).slice(0, 120);
  const m = who.face ? `api/trips/${encodeURIComponent(who.face.trip)}/signals/people/${encodeURIComponent(who.face.id)}.jpg` : null;
  if (!todo.length || !m || locating === who.key) return;
  locating = who.key;
  try {
    if (!TM.locateFaces) await new Promise((ok, no) => { const s = document.createElement("script"); s.src = "assets/faces.js"; s.onload = ok; s.onerror = no; document.head.append(s); });
    const srcs = [...new Set(todo.map((x) => x.p.src))];
    await TM.locateFaces({ face: m, photos: srcs.map((src) => ({ src })), stop: () => ringing?.key !== who.key || !pm,
      each: (src, box) => {
        rings.set(`${who.key}|${src}`, box);
        if (!box || ringing?.key !== who.key) return;
        for (const x of pm.order.filter((y) => y.p.src === src)) {
          const el = $("pm-main").querySelector(`[data-pm-open="${CSS.escape(x.key)}"]`);
          if (el && !el.querySelector(".tm-ring")) el.insertAdjacentHTML("beforeend", ringHtml(x, box));
        }
      } });
  } catch {} finally { if (locating === who.key) locating = null; }
}

function card(x) {
  const p = x.p, on = pm.sel.has(x.key), turned = p.rotate ? ` style="transform: rotate(${+p.rotate}deg)" data-rot` : "";
  const box = ringOf(x);
  const where = pm.by === "stop" ? "" : x.s ? `${x.i + 1}. ${x.s.short || x.s.name}` : "Not on a stop";
  return `<figure class="tm-browse-card${on ? " on" : ""}${p.hidden ? " tm-hidden" : ""}">
    <button class="tm-ph tm-browse-img" data-pm-open="${esc(x.key)}" aria-label="Look at this photo"><img src="${esc(p.thumb || p.src)}" alt="${esc(p.alt || "")}" loading="lazy" decoding="async" draggable="false"${turned}>${box ? ringHtml(x, box) : ""}</button>
    <button class="tm-tick" data-pm-sel="${esc(x.key)}" role="checkbox" aria-checked="${on}" aria-label="Select this photo"></button>
    <figcaption>${p.hidden ? '<span class="tm-tag tm-tag-warn">Hidden</span>' : ""}${where ? `<span class="tm-tag">${esc(where)}</span>` : ""}</figcaption></figure>`;
}

function rail(all, inScope) {
  const t1 = one(), count = (id) => all.filter((x) => x.t.id === id).length;
  const trips = `<section class="tm-pm-sec"><h2 class="ui-section-label">Trips</h2>
    <button class="tm-pm-row" data-pm-trips="" aria-pressed="${!pm.trips}"><span>All trips</span><span class="ui-secondary">${all.length.toLocaleString()}</span></button>
    ${tripsAll().map((t) => `<label class="tm-pm-row tm-pm-check"><input type="checkbox" data-pm-trip="${esc(t.id)}"${!pm.trips || pm.trips.includes(t.id) ? " checked" : ""}><span>${esc(tripName(t))}</span><span class="ui-secondary">${count(t.id).toLocaleString()}</span></label>`).join("")}</section>`;
  const stops = t1 ? `<section class="tm-pm-sec"><h2 class="ui-section-label">Stops</h2>
    <button class="tm-pm-row" data-pm-stopf="" aria-pressed="${!pm.stop}"><span>Every stop</span></button>
    ${t1.stops.map((s, i) => { const k = inScope.filter((x) => x.s === s).length; return k ? `<button class="tm-pm-row" data-pm-stopf="${esc(s.id)}" aria-pressed="${pm.stop === s.id}"><span>${i + 1}. ${esc(s.short || s.name)}</span><span class="ui-secondary">${k}</span></button>` : ""; }).join("")}</section>` : "";
  const managed = scoped().filter((t) => t.manage);
  const people = PhotoFilter.peopleCounts(inScope, pm.signals);
  const ideas = inPlay(inScope).filter((x) => x.suggested).length;
  // At the top: Tag people (in the trips you manage) and Automatic clean-up, each a page of its own.
  const tools = `<section class="tm-pm-sec tm-pm-tools"><h2 class="ui-section-label">Settings</h2>
    ${managed.length ? `<button class="tm-pm-row" data-pm-view="people" aria-pressed="${pm.view === "people"}"><span>Tag people</span><span class="ui-secondary">${ideas ? `${ideas} to name` : ""}</span></button>` : ""}
    <button class="tm-pm-row" data-pm-view="cleanup" aria-pressed="${pm.view === "cleanup"}"><span>Automatic clean-up</span></button></section>`;
  const who = managed.length ? `<section class="tm-pm-sec"><h2 class="ui-section-label">People</h2>${people.length
    ? `<div class="tm-chips">${people.map((q) => `<button class="tm-chip" data-pm-person="${esc("@" + q.name)}" aria-pressed="${pm.people.includes("@" + q.name)}">${esc(q.name)} <span class="tm-chip-n">${q.count}</span></button>`).join("")}</div>`
    : (managed.some((t) => pm.loading?.has(t.id)) ? '<p class="tm-hint tm-loading" role="status">Loading…</p>' : '<p class="tm-hint">People you name show here.</p>')}</section>` : "";
  const show = `<section class="tm-pm-sec"><h2 class="ui-section-label">Show</h2><div class="tm-chips">${SHOWS.map(([k, l]) => `<button class="tm-chip" data-pm-show="${k}" aria-pressed="${pm.show === k}"${k === "best" ? ' title="Each stop’s heroes and the top fifth of its photos by score"' : ""}>${l}</button>`).join("")}</div></section>`;
  const when = `<section class="tm-pm-sec"><h2 class="ui-section-label">When</h2><div class="tm-pm-dates">
    <label><span class="ui-secondary">From</span><input type="date" class="ui-input" id="pm-from" value="${esc(pm.from)}"></label>
    <label><span class="ui-secondary">To</span><input type="date" class="ui-input" id="pm-to" value="${esc(pm.to)}"></label></div></section>`;
  const open = pm.filtersOpen ?? matchMedia("(min-width: 761px)").matches;
  return `${tools}<details class="tm-pm-filters"${open ? " open" : ""}><summary>Filters</summary>${trips}${stops}${who}${show}${when}</details>`;
}

// What you can do with the ticked photos, in the trips you may edit (hide, move, hero) or manage (people).
function picked() { return pm.list.filter((x) => pm.sel.has(x.key)); }
function bulkBar() {
  const xs = picked(), editable = xs.filter((x) => x.t.access === "edit");
  const trips = new Set(xs.map((x) => x.t)), t = trips.size === 1 ? [...trips][0] : null;
  const anyShown = editable.some((x) => !x.p.hidden), anyHidden = editable.some((x) => x.p.hidden);
  const names = [...new Set(xs.filter((x) => x.t.manage && pm.signals[x.t.id]).flatMap((x) => (pm.signals[x.t.id].people || []).filter((q) => q.name && !q.dismissed).map((q) => q.name)))].sort();
  const canTag = xs.some((x) => x.t.manage && pm.signals[x.t.id]);
  const solo = xs.length === 1 && editable.length === 1 && xs[0].s ? xs[0] : null;
  const opt = (v, l) => `<option value="${esc(v)}">${esc(l)}</option>`;
  return `<div class="tm-bulk" role="toolbar" aria-label="Selected photos">
    <span class="tm-bulk-n">${xs.length} selected${trips.size > 1 ? ` in ${trips.size} trips` : ""}</span>
    ${pm.busy ? `<span class="ui-secondary">${esc(pm.busy)}</span>` : `
    ${anyShown ? `<button class="ui-button tm-pill" data-pm-hide="1">Hide</button>` : ""}
    ${anyHidden ? `<button class="ui-button tm-pill" data-pm-hide="0">Show again</button>` : ""}
    ${notThem(xs) ? `<button class="ui-button tm-pill" data-pm-not>Not ${esc(whoName(pm.people[0]))}</button>` : ""}
    ${canTag ? `<select class="tm-select tm-bulk-sel" data-pm-tag aria-label="Tag a person in these photos">${opt("", "Tag person…")}${names.map((n) => opt(n, n)).join("")}${opt("+", "New person…")}</select>` : ""}
    ${t && t.access === "edit" ? `<select class="tm-select tm-bulk-sel" data-pm-move aria-label="Move to a stop">${opt("", "Move to stop…")}${t.stops.map((s, i) => opt(s.id, `${i + 1}. ${s.short || s.name}`)).join("")}</select>` : ""}
    ${coverable(xs) ? `<button class="ui-button tm-pill" data-pm-cover>Use as ${esc(whoName(pm.people[0]))}${whoName(pm.people[0]) === "Unnamed" ? "" : "’s"} photo</button>` : ""}
    ${solo ? `<button class="ui-button tm-pill" data-pm-hero>Make it ${esc(solo.s.short || solo.s.name)}’s hero</button>` : ""}
    ${xs.length > editable.length ? `<span class="ui-secondary">${xs.length - editable.length} in trips you can only view</span>` : ""}`}
    <button class="ui-button ui-button--text" data-pm-none>Clear</button></div>`;
}

// Saves a trip the way Edit trip does (the whole trip, PUT /api/trips/<id>), then takes the saved trips back.
async function saveTrip(t, change) {
  const { photos = [], routes, owner, access, manage, ...trip } = copy(t);
  change(trip, photos);
  const r = await fetch(`api/trips/${encodeURIComponent(t.id)}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ trip, photos }) }).catch(() => null);
  if (!r?.ok) { const j = r ? await r.json().catch(() => ({})) : {}; throw new Error(j.error || "the site didn't answer"); }
}
async function reload() {
  const r = await fetch("api/trips").catch(() => null);
  if (r?.ok) for (const t of await r.json()) TM.addTrip(t);
}
// Shown or hidden by hand: the automatic clean-up leaves it as it is from now on.
const byHand = (p) => { p.manual = [...new Set([...(p.manual || []), "hidden"])]; };
const eachPhoto = (trip, photos, fn) => { for (const s of trip.stops) for (const p of s.photos || []) fn(p, s); for (const p of photos) fn(p, null); };
async function act(label, byTrip) {
  const xs = picked();
  const groups = new Map();
  for (const x of xs) if (x.t.access === "edit") groups.set(x.t, [...(groups.get(x.t) || []), x]);
  pm.busy = label; pm.msg = ""; render();
  const failed = [];
  for (const [t, list] of groups) {
    try { await byTrip(t, list); } catch (err) { failed.push(`${tripName(t)}: ${err.message}`); }
  }
  await reload();
  if (!pm) return;
  pm.busy = "";
  pm.msg = failed.length ? `Couldn't save ${failed.join("; ")}.` : "";
  render();
}
const hide = (on) => act(on ? "Hiding…" : "Showing…", (t, list) => {
  const srcs = new Set(list.map((x) => x.p.src));
  return saveTrip(t, (trip, photos) => eachPhoto(trip, photos, (p) => { if (srcs.has(p.src)) { on ? (p.hidden = true) : delete p.hidden; byHand(p); } }));
});
const move = (stop) => act("Moving…", (t, list) => {
  const srcs = new Set(list.map((x) => x.p.src));
  return saveTrip(t, (trip, photos) => {
    const to = trip.stops.find((s) => s.id === stop);
    // A built-in trip keeps photos in its stops; a saved one names the stop on each photo.
    for (const s of trip.stops) {
      if (!s.photos) continue;
      const out = s.photos.filter((p) => srcs.has(p.src));
      if (s !== to && out.length) { s.photos = s.photos.filter((p) => !srcs.has(p.src)); to.photos = [...(to.photos || []), ...out.map((p) => { delete p.at; return p; })]; }
    }
    for (const p of photos) if (srcs.has(p.src) && p.stop !== stop) { p.stop = stop; delete p.at; }
  });
});
const hero = () => act("Saving…", (t, [x]) => saveTrip(t, (trip) => { const s = trip.stops.find((y) => y.id === x.s.id); if (s) s.hero = x.p.src; }));

// ---------- Automatic clean-up ----------
// The site-wide settings (scripts/cleanup.mjs), which every trip follows unless its admins give it its own. With one
// trip open you see that trip's: "Change from site-wide defaults" gives it its own copy to change. Run clean-up now
// does what the settings say to the photos already in the trips in view, after showing what it would hide.
function cleanupView() {
  const t1 = one(), site = TM.cleanupSite(), admin = !!TM.me?.()?.admin;
  const own = t1 && Cleanup.ownSettings(t1);
  const set = t1 ? Cleanup.settingsOf(t1, site) : site;
  const on = t1 ? own && t1.manage : admin;
  const head = `<div class="tm-pm-head"><span class="tm-pm-count">Automatic clean-up</span><button class="ui-button ui-button--text" data-pm-view="photos">Back to photos</button></div>`;
  // Which settings these are, said at the top and changed right there.
  const label = (t) => `${tripName(t)}: ${Cleanup.ownSettings(t) ? "its own settings" : "uses the site-wide defaults"}`;
  const scope = `<div class="tm-cu-scope"><label for="pm-cu-scope">Settings for</label>
    <select class="tm-select" id="pm-cu-scope"><option value="">Every trip (the site-wide defaults)</option>${tripsAll().filter((t) => t.manage).map((t) => `<option value="${esc(t.id)}"${t1 === t ? " selected" : ""}>${esc(label(t))}</option>`).join("")}</select>
    ${t1 ? "" : `<span class="ui-secondary">${admin ? "You're changing the defaults every trip follows, unless it has its own." : "Only a site admin can change these."}</span>`}</div>`;
  let intro;
  if (t1) intro = own
    ? `<p class="tm-hint">${esc(tripName(t1))} has its own settings, which apply only to this trip.${t1.manage ? ` <button class="ui-button ui-button--text" data-pm-cu-own="0">Back to site-wide defaults</button>` : ""}</p>`
    : "";
  else {
    const mine = scoped().filter((t) => Cleanup.ownSettings(t));
    intro = `<p class="tm-hint">These are the site-wide defaults: what the site tidies up by itself in every trip. A trip uses them unless its admins give it its own settings (pick one trip at the top, then Change from site-wide defaults).${admin ? "" : " Only a site admin can change the defaults."}</p>
      ${mine.length ? `<p class="tm-hint">With their own settings: ${mine.map((t) => `<button class="ui-button ui-button--text" data-pm-cu-trip="${esc(t.id)}">${esc(tripName(t))}</button>`).join(", ")}</p>` : ""}`;
  }
  const locked = t1 && !own
    ? `<span>${esc(tripName(t1))} uses the site-wide defaults, so these can't be changed here.</span>${t1.manage ? `<button class="ui-button ui-button--primary" data-pm-cu-own="1">Change for ${esc(tripName(t1, { short: true }))} only</button>` : ""}${admin ? `<button class="ui-button ui-button--text" data-pm-cu-site>Change the site-wide defaults</button>` : ""}`
    : "";
  const editable = scoped().filter((t) => t.access === "edit");
  if (pm.cu && pm.cu.scope !== String(pm.trips)) pm.cu = null; // worked out for other trips
  const cu = pm.cu || {};
  const run = editable.length ? `<h4 class="tm-sub">Photos already here</h4>
    <p class="tm-hint">The settings above work on photos as they're added. Run clean-up does the same to the photos already in ${t1 ? "this trip" : editable.length === 1 ? esc(tripName(editable[0])) : `these ${editable.length} trips`}, each by its own settings. It shows what it would hide before hiding anything, and never hides a lead photo or one you showed or hid yourself.</p>
    <div class="tm-cu-run">${pm.busy ? `<span class="ui-secondary">${esc(pm.busy)}</span>`
      : cu.plan ? (cu.count ? `<span>Would hide ${esc(TM.cleanupSummary(cu.total))}. Nothing is deleted.</span><button class="ui-button ui-button--text" data-pm-cu-see>See them</button><button class="ui-button ui-button--primary" data-pm-cu-run>Hide ${cu.count.toLocaleString()}</button>` : `<span>Nothing to hide: the photos are already tidy by these settings.</span>`)
      : `<button class="ui-button" data-pm-cu-plan>Run clean-up now</button>`}
      ${cu.undo ? `<span>${esc(cu.undo.text)}</span><button class="ui-button ui-button--text" data-pm-cu-undo>Undo</button>` : ""}</div>` : "";
  return `${head}${pm.msg ? `<p class="tm-hint" role="status">${esc(pm.msg)}</p>` : ""}${scope}${intro}${TM.cleanupForm(set, on, "pm-cu", locked)}<h4 class="tm-sub">Numbers in photos <span class="ui-secondary">for "Photos full of numbers" above</span></h4>${numbersBar()}${run}`;
}
let cuTimer = null;
function cleanupInput(el) {
  const t1 = one(), site = TM.cleanupSite();
  const set = TM.cleanupChange(t1 ? Cleanup.settingsOf(t1, site) : site, el);
  if (!set) return;
  pm.cu = null;
  if (el.dataset.cuKeep !== undefined) el.closest(".ui-segmented").querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === el)));
  if (t1) t1.cleanup = set; // shown at once; saved in a moment
  else Object.assign(TM.cleanupSite(), set);
  clearTimeout(cuTimer);
  cuTimer = setTimeout(() => saveCleanup(t1, set), 500);
}
async function saveCleanup(t, set) {
  pm.msg = "";
  try {
    if (t) await saveTrip(t, (trip) => { trip.cleanup = set; Cleanup.useOwn(trip, TM.cleanupSite()); });
    else await TM.saveCleanupSite(set);
    // The best photos follow the new settings, so take the trips back from the site.
    await reload();
    peopleMins();
  } catch (err) { if (pm) pm.msg = `Couldn't save the settings: ${err.message}.`; }
  if (pm) render();
}
async function cleanupOwn(on) {
  const t = one();
  if (!t?.manage) return;
  pm.busy = "Saving…"; pm.cu = null; render();
  try { await saveTrip(t, (trip) => (on ? Cleanup.useOwn(trip, TM.cleanupSite()) : Cleanup.useSite(trip))); await reload(); peopleMins(); }
  catch (err) { pm.msg = `Couldn't save: ${err.message}.`; }
  pm.busy = ""; render();
}
// Works out what Run clean-up would hide in each trip you can edit, by that trip's settings.
function cleanupPlan() {
  const site = TM.cleanupSite(), by = new Map(), total = Object.fromEntries(Cleanup.RULES.map((k) => [k, []])), keys = [];
  for (const t of scoped().filter((x) => x.access === "edit")) {
    const pl = Cleanup.plan(t, t.photos || [], Cleanup.settingsOf(t, site));
    if (!Cleanup.planCount(pl)) continue;
    by.set(t.id, pl);
    for (const k of Object.keys(total)) total[k].push(...pl[k]);
    for (const p of Cleanup.planPhotos(pl)) keys.push(`${t.id}|${p.src}`);
  }
  pm.cu = { plan: by, total, count: keys.length, keys, scope: String(pm.trips) };
  render();
}
async function cleanupRun() {
  const plan = pm.cu?.plan;
  if (!plan) return;
  pm.busy = "Hiding…"; render();
  const hid = new Map(), failed = [];
  for (const [id, pl] of plan) {
    const t = tripsAll().find((x) => x.id === id), srcs = new Set(Cleanup.planPhotos(pl).map((p) => p.src));
    try { await saveTrip(t, (trip, photos) => eachPhoto(trip, photos, (p) => { if (srcs.has(p.src) && !p.hidden) p.hidden = true; })); hid.set(id, srcs); }
    catch (err) { failed.push(`${tripName(t)}: ${err.message}`); }
  }
  await reload();
  if (!pm) return;
  const n = [...hid.values()].reduce((k, v) => k + v.size, 0);
  pm.busy = "";
  pm.cu = { scope: String(pm.trips), undo: { hid, text: `${n.toLocaleString()} ${n === 1 ? "photo" : "photos"} hidden from viewers.` } };
  pm.msg = failed.length ? `Couldn't save ${failed.join("; ")}.` : "";
  render();
}
async function cleanupUndo() {
  const undo = pm.cu?.undo;
  if (!undo) return;
  pm.busy = "Showing again…"; render();
  for (const [id, srcs] of undo.hid) {
    const t = tripsAll().find((x) => x.id === id);
    try { await saveTrip(t, (trip, photos) => eachPhoto(trip, photos, (p) => { if (srcs.has(p.src)) delete p.hidden; })); } catch {}
  }
  await reload();
  if (!pm) return;
  pm.busy = ""; pm.cu = null; render();
}

// ---------- People ----------
// Each trip keeps its own fixes on top of what the Mac found (scripts/faces.mjs, PUT /api/trips/<id>/signals/edits,
// the same fixes Edit trip > Photos > People makes); here one change goes to every trip the person is in.
const crowd = () => PhotoFilter.crowdOf(pm.signals);
const whoName = (k) => crowd().get(k)?.name || (k.startsWith("@") ? k.slice(1) : "Unnamed");
const n = (k) => `${k.toLocaleString()} ${k === 1 ? "photo" : "photos"}`;
// The people in the trips in view that you manage.
function inPlay(inScope) {
  const trips = new Set(inScope.map((x) => x.t.id));
  return crowd().list.filter((x) => x.members.some((m) => trips.has(m.trip) || !pm.trips));
}
const face = (x) => x?.cover ? TM.coverImg(x.cover)
  : x?.face
  ? `<img src="api/trips/${encodeURIComponent(x.face.trip)}/signals/people/${encodeURIComponent(x.face.id)}.jpg" alt="" loading="lazy">`
  : `<span class="tm-initials" aria-hidden="true">${esc((x?.name || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?")}</span>`;
const tripsOf = (x) => { const ts = new Set(x.members.map((m) => m.trip)); return ts.size > 1 ? ` · ${ts.size} trips` : ""; };

// ---------- How long Find faces and Read numbers will take: for each trip and for all of them, before
// and while they run. The speed is this browser's own from the last run (localStorage tm-rate-faces, tm-rate-numbers,
// photos a second), else about 3 a second for faces and 2 for numbers; while running it's measured as it goes.
const RATE = { faces: 3, numbers: 2 };
const rateOf = (k) => { const v = +localStorage.getItem(`tm-rate-${k}`); return v > 0.05 && v < 50 ? v : RATE[k]; };
function took(sec) {
  if (!(sec > 0)) return "";
  if (sec < 60) return "under a minute";
  const m = Math.round(sec / 60);
  if (m < 60) return `about ${m} min`;
  const h = Math.floor(m / 60), r = Math.round((m % 60) / 5) * 5;
  return `about ${h} h${r ? ` ${r} min` : ""}`;
}
// Before a run: "About 7 min in all", with a By trip list when there's more than one.
function estimate(k, counts) {
  const all = counts.reduce((n, c) => n + c.n, 0), rate = rateOf(k);
  if (!all) return "";
  const by = counts.filter((c) => c.n);
  return ` <span class="ui-secondary">${esc(took(all / rate).replace(/^./, (c) => c.toUpperCase()))}${by.length > 1 ? " in all" : ""}.</span>${by.length > 1 ? `<details class="tm-est"><summary>By trip</summary><ul>${by.map((c) => `<li><span>${esc(c.t.title)}</span><span class="ui-secondary">${c.n.toLocaleString()} ${c.n === 1 ? "photo" : "photos"} · ${esc(took(c.n / rate))}</span></li>`).join("")}</ul></details>` : ""}`;
}
// While running: keeps count, and says how long is left on this trip and on all of them.
function pacer(k, counts) {
  const total = counts.reduce((n, c) => n + c.n, 0), doneIn = new Map();
  let first = 0;
  return (done, of, trip) => {
    if (!trip) return "";
    if (!first) first = Date.now();
    doneIn.set(trip, done);
    const did = [...doneIn.values()].reduce((n, d) => n + d, 0), secs = (Date.now() - first) / 1000;
    const rate = did >= 5 && secs > 2 ? did / secs : rateOf(k);
    if (did >= 20) localStorage.setItem(`tm-rate-${k}`, rate.toFixed(2));
    const here = took((of - done) / rate), left = took((total - did) / rate);
    return counts.filter((c) => c.n).length > 1 ? ` ${here ? `${here[0].toUpperCase()}${here.slice(1)} left on this trip, ` : ""}${left} in all.` : (left ? ` ${left[0].toUpperCase()}${left.slice(1)} left.` : "");
  };
}

// ---------- Find faces (src/faces.js, loaded the first time) ----------
// Whether a photo has been looked at for faces: by the Mac script (it gives every photo an "aesthetic") or in the
// browser ("f", how many faces it found).
const looked = (sig, src) => !!sig?.photos?.[src] && ("aesthetic" in sig.photos[src] || "f" in sig.photos[src]);
TM.facesToFind = (t, sig) => (t.photos || []).concat(...(t.stops || []).map((s) => s.photos || [])).filter((p) => p?.src && !looked(sig, p.src));
// Read numbers (src/text.js): each photo's count of numbers, for the clean-up's "Photos full of numbers". Read in
// this browser from the photo itself; only the count is kept on the photo (photo.digits).
const toRead = (t) => { const out = []; eachPhoto(t, t.photos || [], (p) => { if (p?.src && !Number.isFinite(p.digits)) out.push(p); }); return out; };
function numbersBar() {
  const trips = scoped().filter((t) => t.access === "edit");
  const counts = trips.map((t) => ({ t, n: toRead(t).length })), left = counts.reduce((n, c) => n + c.n, 0), r = pm.reading;
  if (r) return `<div class="tm-cu-run" role="status"><span class="tm-loading">${esc(r.text)}${esc(r.eta || "")}</span>${r.of > 1 ? `<div class="tm-progress" style="--done:${Math.round((r.done / r.of) * 1000) / 10}%"></div>` : ""}<button class="ui-button ui-button--text" data-pm-read-stop>${r.stop ? "Stopping…" : "Stop"}</button></div>`;
  if (!trips.length) return "";
  return `<div class="tm-cu-run">${left ? `<span>${left.toLocaleString()} ${left === 1 ? "photo hasn't" : "photos haven't"} been read for numbers yet. They're read in this browser while this page stays open; only how many numbers each has is kept.${estimate("numbers", counts)}</span><button class="ui-button" data-pm-read>Read numbers</button>`
    : `<span>Every photo here has been read for numbers.</span>`}</div>`;
}
async function readNumbers() {
  const p = pm, trips = scoped().filter((t) => t.access === "edit" && toRead(t).length);
  if (!trips.length || p.reading) return;
  p.reading = { text: "Loading the text reader…", done: 0, of: 1, stop: false };
  const pace = pacer("numbers", trips.map((t) => ({ t, n: toRead(t).length })));
  render();
  let res = null, err = null, last = 0;
  try {
    if (!TM.readNumbers) await new Promise((ok, no) => { const s = document.createElement("script"); s.src = "assets/text.js"; s.onload = ok; s.onerror = () => no(new Error("couldn't load the text reader")); document.head.append(s); });
    res = await TM.readNumbers({ trips: trips.map((t) => ({ trip: t, photos: toRead(t) })),
      say: (text, done, of, trip) => { Object.assign(p.reading, { text, done, of, eta: pace(done, of, trip) }); if (pm === p && p.view === "cleanup" && Date.now() - last > 250) { last = Date.now(); render(); } },
      stop: () => p.reading?.stop || pm !== p,
      // Kept on the photos here too, so the next save (and the slider's count) has them.
      save: async (t, got) => { eachPhoto(t, t.photos || [], (q) => { if (got.has(q.src)) q.digits = got.get(q.src); }); await saveTrip(t, (trip, photos) => eachPhoto(trip, photos, (q) => { if (got.has(q.src)) q.digits = got.get(q.src); })); } });
  } catch (e) { err = e; }
  p.reading = null;
  if (pm !== p) return;
  await reload();
  pm.cu = null;
  pm.msg = err ? `Couldn't finish reading numbers: ${err.message}.` : `Read ${res.photos.toLocaleString()} ${res.photos === 1 ? "photo" : "photos"}: ${res.signs.toLocaleString()} ${res.signs === 1 ? "has" : "have"} more than 3 numbers.${res.failed ? ` ${res.failed} couldn't be read.` : ""}`;
  render();
}
function findBar() {
  const trips = scoped().filter((t) => t.manage && !pm.loading?.has(t.id));
  const counts = trips.map((t) => ({ t, n: TM.facesToFind(t, pm.signals[t.id]).length })), left = counts.reduce((n, c) => n + c.n, 0);
  const f = pm.finding;
  if (f) return `<div class="tm-cu-run" role="status"><span class="tm-loading">${esc(f.text)}${esc(f.eta || "")}</span>${f.of > 1 ? `<div class="tm-progress" style="--done:${Math.round((f.done / f.of) * 1000) / 10}%"></div>` : ""}<button class="ui-button ui-button--text" data-pm-faces-stop>${f.stop ? "Stopping…" : "Stop"}</button></div>`;
  if (!trips.length) return "";
  return `<div class="tm-cu-run">${left ? `<span>${left.toLocaleString()} ${left === 1 ? "photo hasn't" : "photos haven't"} been looked at for faces yet. Faces are found in this browser while this page stays open; only who is in each photo is saved.${estimate("faces", counts)}</span><button class="ui-button ui-button--primary" data-pm-faces>Find faces</button>`
    : `<span>Every photo here has been looked at for faces.</span>`}</div>`;
}
async function findFaces() {
  const p = pm, trips = scoped().filter((t) => t.manage && TM.facesToFind(t, p.signals[t.id]).length);
  if (!trips.length || p.finding) return;
  p.finding = { text: "Loading the face finder…", done: 0, of: 1, stop: false };
  const pace = pacer("faces", trips.map((t) => ({ t, n: TM.facesToFind(t, p.signals[t.id]).length })));
  render();
  let res = null, err = null;
  try {
    if (!TM.findFaces) await new Promise((ok, no) => { const s = document.createElement("script"); s.src = "assets/faces.js"; s.onload = ok; s.onerror = () => no(new Error("couldn't load the face finder")); document.head.append(s); });
    // Everyone known on every trip you manage says who is who.
    const known = Object.fromEntries(tripsAll().filter((t) => t.manage && p.signals[t.id]).map((t) => [t.id, p.signals[t.id]]));
    let last = 0;
    res = await TM.findFaces({ trips: trips.map((t) => ({ trip: t, signals: p.signals[t.id] })), known,
      say: (text, done, of, trip) => { Object.assign(p.finding, { text, done, of, eta: pace(done, of, trip) }); if (pm === p && p.view === "people" && Date.now() - last > 250) { last = Date.now(); render(); } },
      stop: () => p.finding?.stop || pm !== p });
  } catch (e) { err = e; }
  // The trips' people again, from the site.
  for (const t of trips) delete p.signals[t.id];
  p.finding = null;
  if (pm !== p) return;
  await loadSignals();
  pm.msg = err ? `Couldn't finish finding faces: ${err.message}.` : `Looked at ${res.photos.toLocaleString()} ${res.photos === 1 ? "photo" : "photos"}: ${res.faces.toLocaleString()} ${res.faces === 1 ? "face" : "faces"}${res.people ? `, ${res.people} new ${res.people === 1 ? "person" : "people"}` : ""}.${res.failed ? ` ${res.failed} couldn't be read.` : ""}`;
  render();
}

function peopleView(inScope) {
  const all = inPlay(inScope);
  const named = all.filter((x) => !x.dismissed && (x.named || x.made)), ideas = all.filter((x) => x.suggested), gone = all.filter((x) => x.dismissed);
  const loading = scoped().some((t) => t.manage && pm.loading?.has(t.id));
  const card = (x, act) => `<div class="tm-person"><button class="tm-person-open" data-pm-who="${esc(x.key)}"><span class="tm-face">${face(x)}</span><span class="tm-person-name">${esc(x.name || "Unnamed")}</span><span class="ui-secondary">${n(x.photos)}${tripsOf(x)}</span></button>${act || ""}</div>`;
  const head = `<div class="tm-pm-head"><span class="tm-pm-count">Tag people</span><button class="ui-button ui-button--text" data-pm-view="photos">Back to photos</button></div>`;
  if (!all.length) return `${head}${pm.msg ? `<p class="tm-hint" role="status">${esc(pm.msg)}</p>` : ""}${loading ? "" : findBar()}<p class="tm-hint${loading ? ' tm-loading" role="status' : ""}">${loading ? "Loading…" : "Nobody has been found in these trips' photos yet. Press Find faces, or tick photos and choose New person under Tag person."}</p>`;
  return `${head}${pm.msg ? `<p class="tm-hint" role="status">${esc(pm.msg)}</p>` : ""}${loading ? "" : findBar()}
    <p class="tm-hint">Open someone to name them, look through their photos, take out a wrong match or merge them with someone else. A name and a fix go to every trip they're in. To tag someone who was missed, tick their photos and choose them under Tag person.</p>
    ${named.length ? `<h4 class="tm-sub">People <span class="ui-secondary">named or added by you</span></h4><div class="tm-people">${named.map((x) => card(x)).join("")}</div>` : ""}
    ${ideas.length ? `<h4 class="tm-sub">Suggestions <span class="ui-secondary">name them, or dismiss anyone you don't want to tag</span></h4>
    <div class="tm-people">${ideas.map((x) => card(x, `<button class="ui-button ui-button--text tm-person-act" data-pm-dismiss="${esc(x.key)}">Dismiss</button>`)).join("")}</div>` : ""}
    ${gone.length ? `<details class="tm-people-gone"><summary class="tm-sub">Dismissed (${gone.length})</summary>
      <p class="tm-hint">Not suggested and not counted towards the best photos. Bring someone back to tag them after all.</p>
      <div class="tm-people">${gone.map((x) => card(x, `<button class="ui-button ui-button--text tm-person-act" data-pm-back="${esc(x.key)}">Bring back</button>`)).join("")}</div></details>` : ""}`;
}
// The question when a name is already taken: the same person, or someone else with that name.
function clashNote(x) {
  const c = pm.clash, y = c && c.key === x.key ? crowd().get(c.other) : null;
  if (!y) return "";
  if (c.apart) return `<p class="tm-warn" role="status">Two people can't share a name, or they'd become one person. Give this ${esc(y.name)} a name of their own, such as ${esc(y.name)} and a surname or initial. <button class="ui-button ui-button--text" data-pm-who="${esc(y.key)}">Rename the other ${esc(y.name)}</button></p>`;
  return `<div class="tm-warn tm-clash" role="alertdialog" aria-label="Same name"><span class="tm-face">${face(y)}</span><span>There's already a ${esc(y.name)}, in ${n(y.photos)}${tripsOf(y)}. Is this the same ${esc(y.name)}?</span>
    <button class="ui-button ui-button--primary" data-pm-clash="same">Yes, the same person</button><button class="ui-button ui-button--text" data-pm-clash="apart">No, someone else</button><button class="ui-button ui-button--text" data-pm-clash="cancel">Cancel</button></div>`;
}
// Their birthday, or "". Blank until someone adds one: an Add birthday pill opens a small pop-up with the date
// (an open date box showed today's date in Safari, so everyone looked born today).
const born = (x) => /^\d{4}-\d\d-\d\d$/.test(x.born || "") ? x.born : "";
// Above one person's photos: their face, name, Same person as, and Dismiss or Bring back.
function personHead(x, count) {
  const others = crowd().list.filter((y) => y.key !== x.key && !y.dismissed && (y.named || y.made || y.suggested));
  const opt = (v, l) => `<option value="${esc(v)}">${esc(l)}</option>`;
  const busy = pm.busy && !pm.sel.size ? `<span class="ui-secondary">${esc(pm.busy)}</span>` : "";
  return `<div class="tm-person-head">
    <button class="ui-button ui-button--text" data-pm-view="people">All people</button>
    <span class="tm-face tm-face-big">${face(x)}</span>
    <label class="tm-field tm-person-field"><span>Name</span><span class="tm-enter-wrap"><input data-pm-name="${esc(x.key)}" value="${esc(x.name || "")}" data-was="${esc(x.name || "")}" placeholder="Who is this?" maxlength="60" autocomplete="off" enterkeyhint="done"><button type="button" class="tm-enter" data-enter hidden aria-label="Save the name" title="Save (Enter)">↵</button></span></label>
    ${x.name ? `<button class="ui-button tm-pill tm-born-pill" data-pm-born-open="${esc(x.key)}" aria-expanded="${pm.bornOpen === x.key}">${born(x) ? `Birthday ${esc(new Date(born(x) + "T12:00").toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }))}` : "Add birthday"}</button>` : ""}
    ${others.length ? `<select class="tm-select" data-pm-merge="${esc(x.key)}" aria-label="Merge with someone else">${opt("", "Same person as…")}${others.map((y) => opt(y.key, `${y.name || "Unnamed"} (${y.photos})`)).join("")}</select>` : ""}
    ${x.dismissed ? "" : `<button class="ui-button ui-button--text tm-pm-dismiss" data-pm-split-open>Two people</button><button class="ui-button ui-button--text tm-pm-dismiss" data-pm-dismiss="${esc(x.key)}">Dismiss</button>`}${busy}
    </div>
    ${clashNote(x)}
    ${pm.bornOpen === x.key && x.name ? `<div class="tm-born-pop" role="dialog" aria-label="${esc(x.name)}'s birthday"><label class="tm-field"><span>${esc(x.name)}'s birthday, for ages in slideshows</span><input type="date" data-pm-born-in value="${esc(born(x))}" max="${new Date().toISOString().slice(0, 10)}"></label>
      <button class="ui-button ui-button--primary" data-pm-born-save="${esc(x.key)}">Save</button>${born(x) ? `<button class="ui-button ui-button--text" data-pm-born-clear="${esc(x.key)}">Remove</button>` : ""}<button class="ui-button ui-button--text" data-pm-born-cancel>Cancel</button></div>` : ""}
    ${pm.split === x.key ? splitRow(x) : ""}
    ${x.dismissed ? `<p class="tm-warn" role="status">Dismissed: not suggested and not counted. <button class="ui-button ui-button--text" data-pm-back="${esc(x.key)}">Bring back</button></p>` : ""}
    ${pm.coverPick ? `<div class="tm-cover-pick"><p class="tm-hint">Tap ${esc(x.name || "their")}${x.name ? "’s" : ""} face to centre it.</p><img src="${esc(pm.coverPick.p.thumb || pm.coverPick.p.src)}" alt="" data-pm-cover-at draggable="false"><button class="ui-button ui-button--text" data-pm-cover-cancel>Cancel</button></div>` : ""}
    <p class="tm-hint">${count ? `${esc(x.name || "This person")} is in ${n(count)} here${tripsOf(x).replace(" · ", ", across ")}. Tick any that aren't them and press Not ${esc(x.name || "them")}. ` : "No photos here. "}To add photos, tick them and choose ${esc(x.name || "them")} under Tag person.</p>`;
}

// Two faces close together (a kiss, cheek to cheek) can come out as one "person". Two people names who
// is really in their photos: both are tagged in every photo of this "person", who is then dismissed.
function splitRow(x) {
  const names = [...new Set(crowd().list.filter((y) => y.name && !y.dismissed && y.key !== x.key).map((y) => y.name))].sort();
  const box = (k, label) => `<input class="ui-input tm-split-name" data-pm-split="${k}" list="pm-split-names" placeholder="${label}" aria-label="${label}" maxlength="60" autocomplete="off">`;
  return `<div class="tm-warn tm-split" role="group" aria-label="Two people"><span>These photos are of two people:</span>${box("a", "First person")}<span>and</span>${box("b", "Second person")}
    <datalist id="pm-split-names">${names.map((v) => `<option value="${esc(v)}">`).join("")}</datalist>
    <button class="ui-button ui-button--primary" data-pm-split-go>Tag them both</button><button class="ui-button ui-button--text" data-pm-split-cancel>Cancel</button></div>
    <p class="tm-hint">Type a name or pick someone you've named. Both are tagged in all ${n(x.photos)}${tripsOf(x).replace(" · ", ", across ")}, and this one is dismissed.</p>`;
}

// Changes the fixes of several trips: change(edits, sig, trip id) for each, then saves them and takes each trip's
// people back from the answer.
const editsOf = (sig) => {
  const cur = sig?.edits || {};
  return { names: { ...cur.names }, merged: { ...cur.merged }, not: copy(cur.not || {}), add: copy(cur.add || {}), made: [...(cur.made || [])], dismissed: [...(cur.dismissed || [])], ...(cur.min ? { min: cur.min } : {}), ...(cur.cover ? { cover: copy(cur.cover) } : {}), ...(cur.born ? { born: { ...cur.born } } : {}) };
};
async function faces(label, trips, change, done) {
  pm.busy = label; pm.msg = ""; render();
  const p = pm, failed = [];
  for (const id of trips) {
    const sig = p.signals[id], t = tripsAll().find((y) => y.id === id);
    if (!sig || !t?.manage) continue;
    const edits = editsOf(sig);
    change(edits, sig, id);
    const r = await fetch(`api/trips/${encodeURIComponent(id)}/signals/edits`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(edits) }).catch(() => null);
    const got = r?.ok ? await r.json().catch(() => null) : null;
    if (got) p.signals[id] = got; else failed.push(tripName(t));
  }
  if (pm !== p) return;
  pm.busy = "";
  done?.();
  pm.msg = failed.length ? `Couldn't save that in ${failed.join(", ")}. Try again.` : pm.msg;
  render();
}
const setIn = (map, src, fn) => { const v = new Set(map[src] || []); fn(v); v.size ? (map[src] = [...v]) : delete map[src]; };
const tripIds = (x) => [...new Set(x.members.map((m) => m.trip))];
const idsIn = (x, trip) => x.members.filter((m) => m.trip === trip).map((m) => m.id);
// After a change, carry on showing the same person, under whatever key they have now, but only if you're still
// looking at them: saving takes a moment, and by then you may have gone back to All people or picked someone else.
const onPerson = (key) => pm.view === "photos" && pm.people.length === 1 && pm.people[0] === key;
function follow(m, was) {
  if (!onPerson(was)) return;
  pm.people = [crowd().keyOf(m.trip, m.id)];
}

// Names someone in every trip they're in (an empty name takes it away).
// A birthday, so slideshows can say "Ada, aged 6". Kept with the people fixes of every trip they're in, so only
// those trips' admins see it; the date itself is never shown in a show.
function setBorn(key, date) {
  const x = crowd().get(key);
  if (!x || (date || "") === (x.born || "")) return render();
  faces("Saving…", tripIds(x), (ed, sig, trip) => { ed.born ||= {}; for (const id of idsIn(x, trip)) { if (date) ed.born[id] = date; else delete ed.born[id]; } }, () => { pm.msg = date ? `Saved ${x.name}'s birthday.` : ""; });
}
// Typing a name someone already has asks whether they're the same person (merge them) or a different
// one with the same name, who then needs a name of their own (same names are one person across trips).
const sameName = (a, b) => !!a && !!b && a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
function rename(key, name, force) {
  const x = crowd().get(key);
  if (!x || name === (x.name || "")) return;
  const other = !force && crowd().list.find((y) => y.key !== key && !y.dismissed && sameName(y.name, name));
  if (other) { pm.clash = { key, name, shown: other.name, other: other.key, apart: pm.clash?.key === key && pm.clash.apart }; return render(); }
  pm.clash = null;
  const m = x.members[0];
  faces("Saving…", tripIds(x), (ed, sig, trip) => { for (const id of idsIn(x, trip)) ed.names[id] = name; }, () => { follow(m, key); if (name) pm.msg = `Named ${name}.`; });
}
// Two people who are the same: a becomes b in every trip a is in. Where b isn't in a trip, a takes b's id if the Mac
// gave it (the same on every trip), or else b's name.
function merge(from, into) {
  const a = crowd().get(from), b = crowd().get(into);
  if (!a || !b) return;
  const shared = b.members.find((m) => !PhotoFilter.byHand(m.id))?.id;
  const name = b.name || a.name;
  faces("Merging…", [...new Set([...tripIds(a), ...tripIds(b)])], (ed, sig, trip) => {
    const to = idsIn(b, trip)[0] || shared;
    for (const id of idsIn(a, trip)) {
      if (to && to !== id) ed.merged[id] = to;
      else if (!to && name) ed.names[id] = name;
    }
    // The name carries over when only one of them had one.
    if (name) for (const id of [to, ...idsIn(b, trip)].filter(Boolean)) if (!ed.names[id] && !(sig.people || []).find((q) => q.id === id)?.name) ed.names[id] = name;
    // Merged into someone you kept, they're kept too.
    if (!b.dismissed) ed.dismissed = ed.dismissed.filter((d) => !idsIn(a, trip).includes(d) && d !== to);
  }, () => { follow(b.members[0], from); pm.msg = `${a.name || "They"} and ${b.name || "the other person"} are now one person.`; });
}
function dismiss(key, on) {
  const x = crowd().get(key);
  if (!x) return;
  faces(on ? "Dismissing…" : "Bringing back…", tripIds(x), (ed, sig, trip) => {
    const ids = idsIn(x, trip);
    ed.dismissed = on ? [...new Set([...ed.dismissed, ...ids])] : ed.dismissed.filter((d) => !ids.includes(d));
  }, () => { if (on && pm.view === "photos") pm.msg = `${x.name || "They"} won't be suggested or counted. Bring them back here or under Dismissed in People.`; });
}
// The photo that shows someone (instead of the face the Mac picked): tick one of their photos, Use as their photo,
// then tap their face in it. Kept with the trip's people fixes (cover in scripts/faces.mjs).
function coverable(xs) {
  const x = pm.people.length === 1 ? crowd().get(pm.people[0]) : null;
  return xs.length === 1 && x && xs[0].t.manage && idsIn(x, xs[0].t.id).length ? x : null;
}
function coverAt(ev) {
  const pick = pm.coverPick, img = ev.target, r = img.getBoundingClientRect();
  const x = crowd().get(pm.people[0]);
  if (!pick || !x) return;
  const at = { src: pick.p.src, ...(pick.p.thumb ? { thumb: pick.p.thumb } : {}), x: Math.round(((ev.clientX - r.left) / r.width) * 100), y: Math.round(((ev.clientY - r.top) / r.height) * 100) };
  const trip = pick.t.id, m = x.members[0];
  pm.coverPick = null;
  faces("Saving…", [trip], (ed) => {
    ed.cover = ed.cover || {};
    // One cover per person: any other of theirs in this trip goes.
    for (const id of idsIn(x, trip)) delete ed.cover[id];
    ed.cover[idsIn(x, trip)[0]] = at;
  }, () => { follow(m, x.key); pm.sel.clear(); pm.msg = `${x.name || "Their"}${x.name ? "’s" : ""} photo is set.`; });
}
// Not them: the ticked photos lose the person shown.
function notThem(xs) {
  const x = pm.people.length === 1 ? crowd().get(pm.people[0]) : null;
  return x && xs.some((y) => y.t.manage && idsIn(x, y.t.id).length) ? x : null;
}
function untag() {
  const xs = picked(), x = notThem(xs);
  if (!x) return;
  const mine = xs.filter((y) => y.t.manage && idsIn(x, y.t.id).length);
  faces("Saving…", [...new Set(mine.map((y) => y.t.id))], (ed, sig, trip) => {
    const ids = idsIn(x, trip);
    for (const y of mine) if (y.t.id === trip) {
      setIn(ed.add, y.p.src, (v) => ids.forEach((id) => v.delete(id)));
      setIn(ed.not, y.p.src, (v) => ids.forEach((id) => v.add(id)));
    }
  }, () => { pm.sel.clear(); pm.msg = `${x.name || "They"} taken out of ${n(mine.length)}.`; });
}

// The id of the person called `name` in one trip: that trip's person of that name, or a new one made there.
function personNamed(ed, sig, trip, name, cr) {
  let id = (sig.people || []).find((q) => cr.keyOf(trip, q.id) === `@${name}`)?.id;
  // Someone named on another trip with an id the face finder gave them (the same on every trip) keeps that id here
  if (!id) id = cr.get(`@${name}`)?.members.find((m) => !PhotoFilter.byHand(m.id))?.id;
  if (!id) {
    const used = new Set([...ed.made, ...(sig.people || []).map((q) => q.id)]);
    let k = 1;
    while (used.has(`n${k}`)) k++;
    id = `n${k}`;
    ed.made.push(id);
  }
  if (!(sig.people || []).find((q) => q.id === id)?.name) ed.names[id] = name;
  ed.dismissed = ed.dismissed.filter((d) => d !== id);
  return id;
}
const tagIn = (ed, sig, src, id) => {
  setIn(ed.not, src, (v) => v.delete(id));
  if (!(sig.photos?.[src]?.people || []).includes(id)) setIn(ed.add, src, (v) => v.add(id));
};
// Tags a person in each trip you manage: someone chosen by name gets that trip's person of that name, or a new one there.
function tag(name) {
  const xs = picked().filter((x) => x.t.manage && pm.signals[x.t.id]);
  const cr = crowd();
  faces("Tagging…", [...new Set(xs.map((x) => x.t.id))], (ed, sig, trip) => {
    const id = personNamed(ed, sig, trip, name, cr);
    for (const x of xs) if (x.t.id === trip) tagIn(ed, sig, x.p.src, id);
  }, () => { pm.msg = `${name} tagged in ${n(xs.length)}.`; });
}
// Two people in place of one (see splitRow): both tagged in each of their photos, the one shown taken out and dismissed.
function split(key) {
  const x = crowd().get(key);
  const [a, b] = ["a", "b"].map((k) => ($("pm").querySelector(`[data-pm-split="${k}"]`)?.value || "").trim().slice(0, 60));
  if (!x || !a || !b) { pm.msg = "Give both people a name."; return render(); }
  if (sameName(a, b)) { pm.msg = "Give the two people different names."; return render(); }
  const cr = crowd();
  pm.split = null;
  faces("Tagging…", tripIds(x).filter((t) => pm.signals[t] && tripsAll().find((y) => y.id === t)?.manage), (ed, sig, trip) => {
    const ids = idsIn(x, trip);
    const srcs = Object.keys(sig.photos || {}).filter((src) => (sig.photos[src].people || []).some((id) => ids.includes(id)));
    const ia = personNamed(ed, sig, trip, a, cr), ib = personNamed(ed, sig, trip, b, cr);
    for (const src of srcs) {
      tagIn(ed, sig, src, ia);
      tagIn(ed, sig, src, ib);
      setIn(ed.add, src, (v) => ids.forEach((id) => v.delete(id)));
      setIn(ed.not, src, (v) => ids.forEach((id) => v.add(id)));
    }
    ed.dismissed = [...new Set([...ed.dismissed, ...ids])];
  }, () => { pm.people = []; pm.msg = `${a} and ${b} tagged in ${n(x.photos)}.`; });
}

// To the top of the photos (on a phone the filters sit above them, so scroll the page to them, not past them).
function toTop() { const m = $("pm-main"); m.scrollTop = 0; if (m.getBoundingClientRect().top < 0) m.scrollIntoView({ block: "start" }); }

// Clicks and changes in the manager.
$("pm").addEventListener("click", (ev) => {
  if (pm && ev.target.matches("[data-pm-cover-at]")) return coverAt(ev);
  const b = ev.target.closest("button, [data-pm-open]");
  if (!b || !pm) return;
  const d = b.dataset;
  if (b.id === "pm-back") return back();
  if (b.id === "pm-edit") return editTrip(one());
  if (b.id === "pm-map") { const t = one(); return showOnMap(t, pm.stop ? t.stops.findIndex((x) => x.id === pm.stop) : -1); }
  if ("pmOpen" in d) {
    const at = [...$("pm-main").querySelectorAll("[data-pm-open]")].indexOf(b);
    pm.lb = pm.order;
    const n = at >= 0 ? at : pm.lb.findIndex((x) => x.key === d.pmOpen);
    return TM.lightbox(pm.lb.map((x) => x.p), n, (p, k) => lbTools(pm.lb[k]));
  }
  if ("pmSel" in d) { pm.sel.has(d.pmSel) ? pm.sel.delete(d.pmSel) : pm.sel.add(d.pmSel); return render(); }
  if ("pmAll" in d) { const vis = pm.list.slice(0, pm.limit).map((x) => x.key); pm.sel = pm.sel.size === vis.length ? new Set() : new Set(vis); return render(); }
  if ("pmNone" in d) { pm.sel.clear(); return render(); }
  if ("pmMore" in d) { pm.limit += PAGE; return render(); }
  if ("pmBy" in d) { pm.by = d.pmBy; save(); return render(); }
  if ("pmShow" in d) { pm.show = pm.show === d.pmShow ? "all" : d.pmShow; save(); return render(); }
  if ("pmView" in d) { pm.view = d.pmView; if (pm.view !== "photos") pm.sel.clear(); pm.msg = ""; pm.cu = null; render(); toTop(); return; }
  if ("cuKeep" in d) return cleanupInput(b);
  if ("pmCuOwn" in d) return cleanupOwn(d.pmCuOwn === "1");
  if ("pmCuPlan" in d) return cleanupPlan();
  if ("pmCuSee" in d) { Object.assign(pm, { view: "photos", only: new Set(pm.cu.keys), show: "all", limit: PAGE }); pm.sel.clear(); render(); toTop(); return; }
  if ("pmCuRun" in d) return cleanupRun();
  if ("pmCuUndo" in d) return cleanupUndo();
  if ("pmCuSite" in d) { pm.trips = null; pm.stop = ""; pm.cu = null; hash(); return render(); }
  if ("pmCuTrip" in d) { pm.trips = [d.pmCuTrip]; pm.stop = ""; pm.by = "stop"; pm.cu = null; hash(); return render(); }
  if ("pmClash" in d && pm.clash) {
    const c = pm.clash;
    if (d.pmClash === "same") { pm.clash = null; return merge(c.key, c.other); }
    if (d.pmClash === "cancel") { pm.clash = null; return render(); }
    c.apart = true; render();
    const box = $("pm").querySelector(`[data-pm-name="${CSS.escape(c.key)}"]`);
    if (box) { box.value = `${c.shown || c.name} `; box.focus(); box.setSelectionRange(box.value.length, box.value.length); box.dispatchEvent(new Event("input", { bubbles: true })); }
    return;
  }
  if ("pmBornOpen" in d) { pm.bornOpen = pm.bornOpen === d.pmBornOpen ? null : d.pmBornOpen; render(); $("pm-main").querySelector("[data-pm-born-in]")?.focus(); return; }
  if ("pmBornCancel" in d) { pm.bornOpen = null; return render(); }
  if ("pmBornSave" in d) { const v = $("pm-main").querySelector("[data-pm-born-in]")?.value || ""; pm.bornOpen = null; if (v) setBorn(d.pmBornSave, v); else render(); return; }
  if ("pmBornClear" in d) { pm.bornOpen = null; return setBorn(d.pmBornClear, ""); }
  if ("pmWho" in d) { pm.clash = null; Object.assign(pm, { view: "photos", people: [d.pmWho], show: "all", msg: "", limit: PAGE }); pm.sel.clear(); render(); toTop(); return; }
  if ("pmSplitOpen" in d) { pm.split = pm.people[0] || null; render(); $("pm").querySelector('[data-pm-split="a"]')?.focus(); return; }
  if ("pmSplitCancel" in d) { pm.split = null; return render(); }
  if ("pmSplitGo" in d) return split(pm.split);
  if ("pmDismiss" in d) return dismiss(d.pmDismiss, true);
  if ("pmBack" in d) return dismiss(d.pmBack, false);
  if ("pmNot" in d) return untag();
  if ("pmFaces" in d) return findFaces();
  if ("pmRead" in d) return readNumbers();
  if ("pmReadStop" in d) { if (pm.reading) { pm.reading.stop = true; render(); } return; }
  if ("pmFacesStop" in d) { if (pm.finding) pm.finding.stop = true; return render(); }
  if ("pmCover" in d) { const xs = picked(); if (coverable(xs)) { pm.coverPick = xs[0]; render(); toTop(); } return; }
  if ("pmCoverCancel" in d) { pm.coverPick = null; return render(); }
  if ("enter" in d) { b.previousElementSibling?.blur(); return; }
  if ("pmPerson" in d) { const n = d.pmPerson; pm.people = pm.people.includes(n) ? pm.people.filter((x) => x !== n) : [...pm.people, n]; return render(); }
  if ("pmStopf" in d) { pm.stop = d.pmStopf; return render(); }
  if ("pmTrips" in d) { pm.trips = null; pm.stop = ""; if (pm.by === "stop") pm.by = "trip"; hash(); return render(); }
  if ("pmOnly" in d) { pm.trips = [d.pmOnly]; pm.stop = ""; pm.by = "stop"; hash(); return render(); }
  if ("pmMap" in d) return showOnMap(tripsAll().find((t) => t.id === d.pmMap), +d.pmStop);
  if ("pmEditt" in d) return editTrip(tripsAll().find((t) => t.id === d.pmEditt));
  if ("pmClear" in d) {
    const k = d.pmClear;
    if (k === "all") Object.assign(pm, { stop: "", people: [], show: "all", from: "", to: "", q: "", only: null }), ($("pm-q").value = "");
    else if (k === "only") pm.only = null;
    else if (k === "stop") pm.stop = "";
    else if (k === "show") pm.show = "all";
    else if (k === "when") pm.from = pm.to = "";
    else if (k === "q") { pm.q = ""; $("pm-q").value = ""; }
    else if (k.startsWith("person:")) pm.people = pm.people.filter((x) => x !== k.slice(7));
    return render();
  }
  if ("pmHide" in d) return hide(d.pmHide === "1");
  if ("pmHero" in d) return hero();
});
$("pm").addEventListener("change", (ev) => {
  const el = ev.target, d = el.dataset;
  if (!pm) return;
  if (el.id === "pm-cu-scope") { pm.trips = el.value ? [el.value] : null; pm.stop = ""; pm.cu = null; hash(); return render(); }
  if (el.id === "pm-scope") {
    if (el.value === "~") return;
    pm.trips = el.value ? [el.value] : null; pm.stop = "";
    pm.by = el.value ? "stop" : pm.by === "stop" ? "trip" : pm.by;
    hash(); return render();
  }
  if ("pmTrip" in d) {
    const ids = tripsAll().map((t) => t.id), cur = new Set(pm.trips || ids);
    el.checked ? cur.add(d.pmTrip) : cur.delete(d.pmTrip);
    pm.trips = cur.size === ids.length || !cur.size ? null : ids.filter((id) => cur.has(id));
    if (!one()) pm.stop = "";
    hash(); return render();
  }
  if ("cu" in d) return cleanupInput(el);
  if (el.id === "pm-from" || el.id === "pm-to") { pm[el.id === "pm-from" ? "from" : "to"] = el.value; return render(); }
  if ("pmMove" in d && el.value) return move(el.value);
  if ("pmName" in d) return rename(d.pmName, el.value.trim().slice(0, 60));
  if ("pmMerge" in d && el.value) return merge(d.pmMerge, el.value);
  if ("pmTag" in d && el.value) {
    if (el.value !== "+") return tag(el.value);
    // A new person's name, typed in place of the menu.
    el.outerHTML = `<input class="ui-input tm-bulk-sel" data-pm-newname placeholder="Their name" aria-label="The new person's name" maxlength="60">`;
    $("pm").querySelector("[data-pm-newname]")?.focus();
  }
});
$("pm").addEventListener("keydown", (ev) => {
  if (ev.target.matches("[data-pm-newname]") && ev.key === "Enter") { const n = ev.target.value.trim(); if (n) tag(n); else render(); }
  if (ev.target.matches("[data-pm-name]") && ev.key === "Enter") { ev.preventDefault(); ev.target.blur(); }
  if (ev.target.matches("[data-pm-split]") && ev.key === "Enter") { ev.preventDefault(); split(pm.split); }
  if (ev.key === "Escape" && !ev.target.matches("input")) { ev.preventDefault(); if (pm.view !== "photos") { pm.view = "photos"; render(); } else back(); }
});
$("pm-rail").addEventListener("toggle", (ev) => { if (pm && ev.target.matches(".tm-pm-filters")) pm.filtersOpen = ev.target.open; }, true);
let typing = null;
$("pm-q").addEventListener("input", () => { clearTimeout(typing); typing = setTimeout(() => { if (pm) { pm.q = $("pm-q").value.trim(); pm.limit = PAGE; render(); } }, 200); });

// The lightbox shows where a photo is. Show on map opens a small map beside the photo; it stays open as you go through the photos, and is remembered on this device. The map's own link and
// Edit trip still take you there.
const sideOn = () => { try { return localStorage.getItem("tm-lb-map") === "on"; } catch { return false; } };
function lbTools(x) {
  pm.lbAt = x;
  if (!x) return "";
  const on = sideOn();
  TM.lightboxMap(on ? x : null);
  const where = [tripName(x.t), x.s ? x.s.name : "not on a stop"].join(" · ");
  return `<div class="tm-pm-lb"><span>${esc(where)}</span><button class="ui-button tm-pill" data-pm-lbmap aria-pressed="${on}">${on ? "Hide map" : "Show on map"}</button>${x.t.access === "edit" ? `<button class="ui-button tm-pill" data-pm-lbedit>Edit trip</button>` : ""}</div>`;
}
$("lb-tools").addEventListener("click", (ev) => {
  if (!pm?.lb) return;
  const b = ev.target.closest("[data-pm-lbmap], [data-pm-lbedit]");
  if (!b) return;
  const x = pm.lbAt;
  if ("pmLbmap" in b.dataset) {
    try { localStorage.setItem("tm-lb-map", sideOn() ? "off" : "on"); } catch {}
    $("lb-tools").innerHTML = lbTools(x);
    return;
  }
  $("lb-close").click();
  if (x) editTrip(x.t);
});
$("lb-map-trip").addEventListener("click", () => {
  const x = pm?.lbAt;
  if (!x) return;
  $("lb-close").click();
  showOnMap(x.t, x.i);
});

// A person shown by a photo chosen by hand: the photo, centred and zoomed on their face.
TM.coverImg = (c) => `<img src="${esc(c.thumb || c.src)}" alt="" loading="lazy" class="tm-cover" style="object-position: ${+c.x}% ${+c.y}%; transform-origin: ${+c.x}% ${+c.y}%">`;
// A name field shows a grey Enter key once its name has changed; pressing it (or Enter) saves.
document.addEventListener("input", (ev) => {
  const el = ev.target;
  if (!el.matches?.(".tm-enter-wrap input")) return;
  const b = el.nextElementSibling;
  if (b) b.hidden = el.value.trim() === (el.dataset.was || "");
});
TM.openPhotos = open;
TM.closePhotos = close;
TM.photosOpen = () => !!pm;
}
