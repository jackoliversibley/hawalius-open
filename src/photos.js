// The Photo manager: every photo of one trip, a few trips or all the trips you can see, in one place, to find and
// tidy them. Filter by trip, stop, who is in them (people a trip admin has named), the best of each stop, hidden,
// no location, not on a stop, dates and words; group by trip, stop, month, day or person. Tick photos to hide or show
// them, tag a person, move them to a stop or make one a stop's hero, in the trips you may edit.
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

let pm = null; // { trips: [ids] | null, stop, people: [], show, by, from, to, q, sel: Set(keys), limit, back, signals, busy, msg }

function open(o = {}) {
  const keep = remembered();
  pm = { trips: o.trips?.length ? [...o.trips] : null, stop: o.stop || "", people: [], show: keep.show || "all", by: o.trips?.length === 1 ? "stop" : keep.by || "trip",
    from: "", to: "", q: "", sel: new Set(), limit: PAGE, back: o.back || null, signals: pm?.signals || {}, busy: "", msg: "" };
  $("pm").hidden = false;
  document.documentElement.classList.add("tm-pm-open");
  hash();
  render();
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
  if (pm === p && want.length) render();
}

// Back where you came from: one trip goes back to its map (at the stop you were on), several to the globe.
// pm.back: { from: "map" | "globe" | "editor", trip, idx }, where the manager was opened from.
function back() {
  const t = one(), b = pm.back || {};
  close();
  if (t) return b.from === "editor" && b.trip === t.id ? editTrip(t) : TM.openTrip(t.id, b.trip === t.id ? b.idx ?? -1 : -1);
  TM.openTrip(b.trip || tripsAll()[0].id, b.idx ?? -1);
  TM.globe?.();
}
function showOnMap(t, i) { close(); TM.openTrip(t.id, i ?? -1); }
function editTrip(t) { close(); TM.openTrip(t.id, -1); setTimeout(() => TM.openEditor?.({ view: "photos" }), 0); }

function render() {
  if (!pm) return;
  const all = PhotoFilter.entriesOf(tripsAll()), t1 = one();
  const inScope = all.filter((x) => !pm.trips || pm.trips.includes(x.t.id));
  const list = PhotoFilter.filterPhotos(all, pm, pm.signals);
  pm.list = list;
  pm.sel = new Set([...pm.sel].filter((k) => list.some((x) => x.key === k)));
  // The bar: back, the trips menu, search, and Edit trip when one trip you can edit is open.
  $("pm-back-label").textContent = t1 ? "Map" : "Globe";
  $("pm-back").title = t1 ? `Back to the map of ${t1.title}` : "Back to the globe";
  $("pm-scope").innerHTML = `<option value="">All trips</option>${pm.trips && pm.trips.length > 1 ? `<option value="~" selected>${pm.trips.length} trips</option>` : ""}${tripsAll().map((t) => `<option value="${esc(t.id)}"${t1 === t ? " selected" : ""}>${esc(t.title)}</option>`).join("")}`;
  $("pm-edit").hidden = !(t1 && t1.access === "edit");
  $("pm-rail").innerHTML = rail(all, inScope);
  const groups = PhotoFilter.groupPhotos(list, pm.by, pm.signals);
  // The photos in the order they're shown (a photo of two people shows twice when grouped by person), for the lightbox.
  pm.order = groups.flatMap((g) => g.items).slice(0, pm.limit);
  let left = pm.limit;
  const n = (k) => `${k.toLocaleString()} ${k === 1 ? "photo" : "photos"}`;
  const active = [
    ...(pm.stop && t1 ? [["stop", t1.stops.find((s) => s.id === pm.stop)?.name || "Stop"]] : []),
    ...pm.people.map((p) => [`person:${p}`, p]),
    ...(pm.show !== "all" ? [["show", SHOWS.find((s) => s[0] === pm.show)[1]]] : []),
    ...(pm.from || pm.to ? [["when", [pm.from, pm.to].filter(Boolean).join(" to ")]] : []),
    ...(pm.q ? [["q", `“${pm.q}”`]] : []),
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
    const t = g.trip, links = t ? `<span class="tm-pm-links">
        <button class="ui-button ui-button--text" data-pm-map="${esc(t.id)}" data-pm-stop="${g.stop}">Map</button>
        ${t.access === "edit" ? `<button class="ui-button ui-button--text" data-pm-editt="${esc(t.id)}">Edit trip</button>` : ""}
        ${!t1 ? `<button class="ui-button ui-button--text" data-pm-only="${esc(t.id)}">Only this trip</button>` : ""}</span>` : "";
    return `<section class="tm-pm-group"><div class="tm-pm-ghead"><h3 class="ui-headline">${esc(g.title)}</h3><span class="ui-secondary">${esc([pm.by !== "trip" && !t1 && g.sub, g.span, n(g.items.length)].filter(Boolean).join(" · "))}</span>${links}</div>
      <div class="tm-browse tm-pm-grid${pm.sel.size ? " selecting" : ""}">${items.map(card).join("")}</div></section>`;
  }).join("");
  const more = list.length > pm.limit ? `<p class="tm-pm-more"><button class="ui-button" data-pm-more>Show ${Math.min(PAGE, list.length - pm.limit).toLocaleString()} more</button> <span class="ui-secondary">of ${(list.length - pm.limit).toLocaleString()} not shown yet</span></p>` : "";
  const empty = !list.length ? `<p class="tm-hint">${inScope.length ? "No photos match. Try fewer filters." : "No photos here yet."}</p>` : "";
  $("pm-main").innerHTML = head + (pm.msg ? `<p class="tm-hint" role="status">${esc(pm.msg)}</p>` : "") + body + more + empty + (pm.sel.size ? bulkBar() : "");
}

function card(x) {
  const p = x.p, on = pm.sel.has(x.key), turned = p.rotate ? ` style="transform: rotate(${+p.rotate}deg)" data-rot` : "";
  const where = pm.by === "stop" ? "" : x.s ? `${x.i + 1}. ${x.s.short || x.s.name}` : "Not on a stop";
  return `<figure class="tm-browse-card${on ? " on" : ""}${p.hidden ? " tm-hidden" : ""}">
    <button class="tm-ph tm-browse-img" data-pm-open="${esc(x.key)}" aria-label="Look at this photo"><img src="${esc(p.thumb || p.src)}" alt="${esc(p.alt || "")}" loading="lazy" decoding="async" draggable="false"${turned}></button>
    <button class="tm-tick" data-pm-sel="${esc(x.key)}" role="checkbox" aria-checked="${on}" aria-label="Select this photo"></button>
    <figcaption>${p.hidden ? '<span class="tm-tag tm-tag-warn">Hidden</span>' : ""}${where ? `<span class="tm-tag">${esc(where)}</span>` : ""}</figcaption></figure>`;
}

function rail(all, inScope) {
  const t1 = one(), count = (id) => all.filter((x) => x.t.id === id).length;
  const trips = `<section class="tm-pm-sec"><h2 class="ui-section-label">Trips</h2>
    <button class="tm-pm-row" data-pm-trips="" aria-pressed="${!pm.trips}"><span>All trips</span><span class="ui-secondary">${all.length.toLocaleString()}</span></button>
    ${tripsAll().map((t) => `<label class="tm-pm-row tm-pm-check"><input type="checkbox" data-pm-trip="${esc(t.id)}"${!pm.trips || pm.trips.includes(t.id) ? " checked" : ""}><span>${esc(t.title)}</span><span class="ui-secondary">${count(t.id).toLocaleString()}</span></label>`).join("")}</section>`;
  const stops = t1 ? `<section class="tm-pm-sec"><h2 class="ui-section-label">Stops</h2>
    <button class="tm-pm-row" data-pm-stopf="" aria-pressed="${!pm.stop}"><span>Every stop</span></button>
    ${t1.stops.map((s, i) => { const k = inScope.filter((x) => x.s === s).length; return k ? `<button class="tm-pm-row" data-pm-stopf="${esc(s.id)}" aria-pressed="${pm.stop === s.id}"><span>${i + 1}. ${esc(s.short || s.name)}</span><span class="ui-secondary">${k}</span></button>` : ""; }).join("")}</section>` : "";
  const managed = scoped().filter((t) => t.manage);
  const people = PhotoFilter.peopleCounts(inScope, pm.signals);
  const who = managed.length ? `<section class="tm-pm-sec"><h2 class="ui-section-label">People</h2>${people.length
    ? `<div class="tm-chips">${people.map((q) => `<button class="tm-chip" data-pm-person="${esc(q.name)}" aria-pressed="${pm.people.includes(q.name)}">${esc(q.name)} <span class="tm-chip-n">${q.count}</span></button>`).join("")}</div>`
    : `<p class="tm-hint">${managed.some((t) => pm.loading?.has(t.id)) ? "Loading…" : "Name people in Edit trip, Photos, People, and they show here."}</p>`}</section>` : "";
  const show = `<section class="tm-pm-sec"><h2 class="ui-section-label">Show</h2><div class="tm-chips">${SHOWS.map(([k, l]) => `<button class="tm-chip" data-pm-show="${k}" aria-pressed="${pm.show === k}"${k === "best" ? ' title="Each stop’s heroes and the top fifth of its photos by score"' : ""}>${l}</button>`).join("")}</div></section>`;
  const when = `<section class="tm-pm-sec"><h2 class="ui-section-label">When</h2><div class="tm-pm-dates">
    <label><span class="ui-secondary">From</span><input type="date" class="ui-input" id="pm-from" value="${esc(pm.from)}"></label>
    <label><span class="ui-secondary">To</span><input type="date" class="ui-input" id="pm-to" value="${esc(pm.to)}"></label></div></section>`;
  const open = pm.filtersOpen ?? matchMedia("(min-width: 761px)").matches;
  return `<details class="tm-pm-filters"${open ? " open" : ""}><summary>Filters</summary>${trips}${stops}${who}${show}${when}</details>`;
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
    ${canTag ? `<select class="tm-select tm-bulk-sel" data-pm-tag aria-label="Tag a person in these photos">${opt("", "Tag person…")}${names.map((n) => opt(n, n)).join("")}${opt("+", "New person…")}</select>` : ""}
    ${t && t.access === "edit" ? `<select class="tm-select tm-bulk-sel" data-pm-move aria-label="Move to a stop">${opt("", "Move to stop…")}${t.stops.map((s, i) => opt(s.id, `${i + 1}. ${s.short || s.name}`)).join("")}</select>` : ""}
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
const eachPhoto = (trip, photos, fn) => { for (const s of trip.stops) for (const p of s.photos || []) fn(p, s); for (const p of photos) fn(p, null); };
async function act(label, byTrip) {
  const xs = picked();
  const groups = new Map();
  for (const x of xs) if (x.t.access === "edit") groups.set(x.t, [...(groups.get(x.t) || []), x]);
  pm.busy = label; pm.msg = ""; render();
  const failed = [];
  for (const [t, list] of groups) {
    try { await byTrip(t, list); } catch (err) { failed.push(`${t.title}: ${err.message}`); }
  }
  await reload();
  if (!pm) return;
  pm.busy = "";
  pm.msg = failed.length ? `Couldn't save ${failed.join("; ")}.` : "";
  render();
}
const hide = (on) => act(on ? "Hiding…" : "Showing…", (t, list) => {
  const srcs = new Set(list.map((x) => x.p.src));
  return saveTrip(t, (trip, photos) => eachPhoto(trip, photos, (p) => { if (srcs.has(p.src)) on ? (p.hidden = true) : delete p.hidden; }));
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

// Tags a person, by name, in each trip you manage: the trip's own person of that name, or a new one there.
async function tag(name) {
  const xs = picked().filter((x) => x.t.manage && pm.signals[x.t.id]);
  const byTrip = new Map();
  for (const x of xs) byTrip.set(x.t, [...(byTrip.get(x.t) || []), x]);
  pm.busy = "Tagging…"; render();
  const failed = [];
  for (const [t, list] of byTrip) {
    const sig = pm.signals[t.id], cur = sig.edits || {};
    const edits = { names: { ...cur.names }, merged: { ...cur.merged }, not: copy(cur.not || {}), add: copy(cur.add || {}), made: [...(cur.made || [])], dismissed: [...(cur.dismissed || [])], ...(cur.min ? { min: cur.min } : {}) };
    let id = (sig.people || []).find((q) => q.name === name)?.id;
    if (!id) {
      const used = new Set([...edits.made, ...(sig.people || []).map((q) => q.id)]);
      let k = 1;
      while (used.has(`n${k}`)) k++;
      id = `n${k}`;
      edits.made.push(id);
      edits.names[id] = name;
    }
    edits.dismissed = edits.dismissed.filter((d) => d !== id);
    for (const x of list) {
      const has = sig.photos?.[x.p.src]?.people || [];
      const add = new Set(edits.add[x.p.src] || []), not = new Set(edits.not[x.p.src] || []);
      not.delete(id);
      if (!has.includes(id)) add.add(id);
      add.size ? (edits.add[x.p.src] = [...add]) : delete edits.add[x.p.src];
      not.size ? (edits.not[x.p.src] = [...not]) : delete edits.not[x.p.src];
    }
    const r = await fetch(`api/trips/${encodeURIComponent(t.id)}/signals/edits`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(edits) }).catch(() => null);
    const got = r?.ok ? await r.json().catch(() => null) : null;
    if (got) pm.signals[t.id] = got; else failed.push(t.title);
  }
  if (!pm) return;
  pm.busy = "";
  pm.msg = failed.length ? `Couldn't tag in ${failed.join(", ")}. Try again.` : "";
  render();
}

// Clicks and changes in the manager.
$("pm").addEventListener("click", (ev) => {
  const b = ev.target.closest("button, [data-pm-open]");
  if (!b || !pm) return;
  const d = b.dataset;
  if (b.id === "pm-back") return back();
  if (b.id === "pm-edit") return editTrip(one());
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
  if ("pmPerson" in d) { const n = d.pmPerson; pm.people = pm.people.includes(n) ? pm.people.filter((x) => x !== n) : [...pm.people, n]; return render(); }
  if ("pmStopf" in d) { pm.stop = d.pmStopf; return render(); }
  if ("pmTrips" in d) { pm.trips = null; pm.stop = ""; if (pm.by === "stop") pm.by = "trip"; hash(); return render(); }
  if ("pmOnly" in d) { pm.trips = [d.pmOnly]; pm.stop = ""; pm.by = "stop"; hash(); return render(); }
  if ("pmMap" in d) return showOnMap(tripsAll().find((t) => t.id === d.pmMap), +d.pmStop);
  if ("pmEditt" in d) return editTrip(tripsAll().find((t) => t.id === d.pmEditt));
  if ("pmClear" in d) {
    const k = d.pmClear;
    if (k === "all") Object.assign(pm, { stop: "", people: [], show: "all", from: "", to: "", q: "" }), ($("pm-q").value = "");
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
  if (el.id === "pm-from" || el.id === "pm-to") { pm[el.id === "pm-from" ? "from" : "to"] = el.value; return render(); }
  if ("pmMove" in d && el.value) return move(el.value);
  if ("pmTag" in d && el.value) {
    if (el.value !== "+") return tag(el.value);
    // A new person's name, typed in place of the menu.
    el.outerHTML = `<input class="ui-input tm-bulk-sel" data-pm-newname placeholder="Their name" aria-label="The new person's name" maxlength="60">`;
    $("pm").querySelector("[data-pm-newname]")?.focus();
  }
});
$("pm").addEventListener("keydown", (ev) => {
  if (ev.target.matches("[data-pm-newname]") && ev.key === "Enter") { const n = ev.target.value.trim(); if (n) tag(n); else render(); }
  if (ev.key === "Escape" && !ev.target.matches("input")) { ev.preventDefault(); back(); }
});
$("pm-rail").addEventListener("toggle", (ev) => { if (pm && ev.target.matches(".tm-pm-filters")) pm.filtersOpen = ev.target.open; }, true);
let typing = null;
$("pm-q").addEventListener("input", () => { clearTimeout(typing); typing = setTimeout(() => { if (pm) { pm.q = $("pm-q").value.trim(); pm.limit = PAGE; render(); } }, 200); });

// The lightbox shows where a photo is, and takes you to its stop on the map or to Edit trip.
function lbTools(x) {
  pm.lbAt = x;
  if (!x) return "";
  const where = [x.t.title, x.s ? x.s.name : "not on a stop"].join(" · ");
  return `<div class="tm-pm-lb"><span>${esc(where)}</span><button class="ui-button tm-pill" data-pm-lbmap>Show on map</button>${x.t.access === "edit" ? `<button class="ui-button tm-pill" data-pm-lbedit>Edit trip</button>` : ""}</div>`;
}
$("lb-tools").addEventListener("click", (ev) => {
  if (!pm?.lb) return;
  const b = ev.target.closest("[data-pm-lbmap], [data-pm-lbedit]");
  if (!b) return;
  const x = pm.lbAt;
  $("lb-close").click();
  if (x) "pmLbmap" in b.dataset ? showOnMap(x.t, x.i) : editTrip(x.t);
});

TM.openPhotos = open;
TM.closePhotos = close;
TM.photosOpen = () => !!pm;
}
