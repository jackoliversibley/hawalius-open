// Edit trip: for whoever may edit the open trip (its Trip admins, its collaborators, or a site admin).
// Rename the trip; rename, reorder or remove stops; change how each stop was reached; edit stories and memories;
// confirm, show or hide side trips and say how you went; move photos between stops; pick a hero photo; choose the
// vehicles and their colours; delete the trip. Saving sends the whole trip back to the site (PUT /api/trips/<id>),
// which checks it and keeps the routes of every leg that didn't change.
{
const TM = window.TM;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const BY = [["flight", "Flight"], ["campervan", "Campervan"], ["car", "Car"], ["ev", "Electric car"], ["bus", "Bus"], ["train", "Train"], ["ferry", "Ferry"], ["boat", "Boat"], ["walk", "Walk"], ["other", "Other"]];
const NAME = Object.fromEntries(BY);
const copy = (x) => JSON.parse(JSON.stringify(x));
const text = (x) => (typeof x === "string" ? x : x.text);

let e = null; // { trip, photos, open, sure, busy, msg, dirty }

function start(o) {
  const { trip, idx } = TM.current();
  if (!trip || trip.access !== "edit") return;
  const { photos = [], routes, owner, access, manage, ...t } = copy(trip);
  // An older trip's stories and memories become two list sections, so everything is edited the same way.
  if (!Array.isArray(t.sections)) {
    t.sections = copy(LEGACY_SECTIONS);
    for (const s of t.stops) {
      const v = {};
      if (s.stories?.length) v.stories = s.stories;
      if (s.memories?.length) v.memories = s.memories;
      delete s.stories; delete s.memories;
      if (Object.keys(v).length) s.sections = v;
    }
  }
  e = { trip: t, photos, owner, manage: !!manage, open: idx >= 0 ? idx : -1, sure: false, busy: "", msg: "", dirty: false, ...(o?.view === "photos" ? { view: "photos" } : {}) };
  $("editor").hidden = false;
  mapPreview(true);
  render();
  if (e.manage && TM.me?.()) loadSignals(e);
  const ed = e;
  TM.loadCleanupSite().then(() => { if (e === ed) { rebest(); if (!document.activeElement?.closest?.("#editor-body")) render(); } });
}

// ---------- Best photos: what makes a photo the best, for the trip's admins (trip.bestOf) ----------
// The signals (Apple Photos' score, an image model's, who is in each photo, favourites) come from a Mac
// (scripts/tag-photos.py) and only trip admins get them (worker/signals.js). Changing a weight re-ranks the photos
// here at once; saving the trip keeps the weights, and the site works out every photo's "best" from them.
async function loadSignals(ed) {
  const r = await fetch(`api/trips/${encodeURIComponent(ed.trip.id)}/signals`).catch(() => null);
  const sig = r?.ok ? await r.json().catch(() => null) : null;
  if (e !== ed || !sig) return;
  ed.signals = sig;
  rebest();
  if (e.view !== "photos") render();
}
function rebest() { if (e?.signals) Likeness.applyBest(e.trip, e.photos, e.signals, Cleanup.bestSet(e.trip, TM.cleanupSite())); }
// The trip's clean-up settings (scripts/cleanup.mjs): its own, or the site-wide ones it follows.
const cleanupSet = () => Cleanup.settingsOf(e.trip, TM.cleanupSite());

// ---------- People: who is in which photo ----------
// A Mac finds faces and groups them into people (scripts/tag-photos.py); here a trip admin names them, looks through
// each person's photos, says where a match is wrong, merges two people who are the same, and tags someone the Mac
// missed. Fixes are kept apart from the trip, on top of what the Mac found (scripts/faces.mjs), and saved at once.
const peopleOf = () => e.signals?.people || [];
const personById = (id) => peopleOf().find((x) => x.id === id);
const peopleIn = (p) => e.signals?.photos?.[p.src]?.people || [];
const dismissedIn = (p) => e.signals?.photos?.[p.src]?.dismissed || [];
// Starts at the trip's clean-up setting (Tag people); the In at least slider changes it only while you look.
const minPhotos = () => e.peopleMin ?? cleanupSet().people;
// Who to show: people who are named or were added by hand, and suggestions found in at least minPhotos() photos.
const confirmed = (x) => !x.dismissed && (x.name || e.signals?.edits?.made?.includes(x.id));
const suggested = (x) => !x.dismissed && !confirmed(x) && x.photos >= minPhotos();
const shownPeople = () => peopleOf().filter((x) => confirmed(x) || suggested(x));
const personName = (x) => x?.name || "Unnamed";
const initials = (x) => (x?.name || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";
const avatar = (x) => x?.cover ? TM.coverImg(x.cover) : x?.face
  ? `<img src="api/trips/${encodeURIComponent(e.trip.id)}/signals/people/${encodeURIComponent(x.face)}.jpg" alt="" loading="lazy">`
  : `<span class="tm-initials" aria-hidden="true">${esc(initials(x))}</span>`;
function nextPersonId() {
  const used = new Set([...(e.signals?.edits?.made || []), ...peopleOf().map((x) => x.id)]);
  let n = 1;
  while (used.has(`n${n}`)) n++;
  return `n${n}`;
}
// Changes the fixes, saves them, and takes the trip's people and best photos from the answer.
async function faceEdit(fn, done) {
  const ed = e, cur = ed.signals?.edits || {};
  const edits = { names: { ...cur.names }, merged: { ...cur.merged }, not: structuredClone(cur.not || {}), add: structuredClone(cur.add || {}), made: [...(cur.made || [])], dismissed: [...(cur.dismissed || [])], ...(cur.min ? { min: cur.min } : {}), ...(cur.cover ? { cover: structuredClone(cur.cover) } : {}), ...(cur.born ? { born: { ...cur.born } } : {}) };
  fn(edits);
  ed.facesBusy = true;
  const r = await fetch(`api/trips/${encodeURIComponent(ed.trip.id)}/signals/edits`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(edits) }).catch(() => null);
  ed.facesBusy = false;
  if (e !== ed) return;
  const got = r?.ok ? await r.json().catch(() => null) : null;
  if (!got) { ed.msg = "Couldn't save that change to people. Try again."; return render(); }
  ed.signals = got;
  rebest();
  done?.();
  render();
}
// Tag or untag someone in some photos.
function tagPeople(photos, id, on) {
  return faceEdit((x) => {
    if (on) x.dismissed = x.dismissed.filter((d) => d !== id);
    for (const p of photos) {
      const add = new Set(x.add[p.src] || []), not = new Set(x.not[p.src] || []);
      if (on) { not.delete(id); if (!peopleIn(p).includes(id)) add.add(id); } else { add.delete(id); not.add(id); }
      add.size ? (x.add[p.src] = [...add]) : delete x.add[p.src];
      not.size ? (x.not[p.src] = [...not]) : delete x.not[p.src];
    }
  });
}
function peopleView() {
  const all = peopleOf(), min = minPhotos();
  const named = all.filter(confirmed), ideas = all.filter(suggested), gone = all.filter((x) => x.dismissed);
  const fewer = all.filter((x) => !x.dismissed && !confirmed(x) && x.photos < min).length;
  const n = (k) => `${k} ${k === 1 ? "photo" : "photos"}`;
  const card = (x, act) => `<div class="tm-person"><button class="tm-person-open" data-person="${esc(x.id)}"><span class="tm-face">${avatar(x)}</span><span class="tm-person-name">${esc(personName(x))}</span><span class="ui-secondary">${n(x.photos)}</span></button>${act || ""}</div>`;
  const add = `<div class="tm-person"><button class="tm-person-open tm-person-add" data-person-add><span class="tm-face"><span class="tm-initials" aria-hidden="true">+</span></span><span class="tm-person-name">Add a person</span><span class="ui-secondary">and tag their photos</span></button></div>`;
  return `<p class="tm-hint">${all.length ? "Open someone to name them, look through their photos, take out a wrong match or merge them with someone else." : e.signals?.made ? "Nobody turns up often enough in this trip's photos to count as a person yet." : "Nobody has been found in this trip's photos yet. Find faces in the Photo manager (Tag people), or add people yourself and tag their photos."} To tag someone who was missed, tick their photos anywhere in Photos and choose them under Tag person.</p>
    <h4 class="tm-sub">People <span class="ui-secondary">named or added by you</span></h4>
    <div class="tm-people">${named.map((x) => card(x)).join("")}${add}</div>
    ${all.length ? `<h4 class="tm-sub">Suggestions <span class="ui-secondary">${ideas.length ? "name them, or dismiss anyone you don't want to tag" : "none at this setting"}</span></h4>
    <label class="tm-sim-level tm-people-min"><span>In at least</span><input type="range" min="1" max="20" step="1" value="${Math.min(min, 20)}" data-people-min aria-describedby="people-min-sum"><output>${n(min)}</output></label>
    <p class="tm-hint" id="people-min-sum">${fewer ? `${fewer} more ${fewer === 1 ? "person is" : "people are"} in fewer photos.` : ""}</p>
    <div class="tm-people">${ideas.map((x) => card(x, `<button class="ui-button ui-button--text tm-person-act" data-person-dismiss="${esc(x.id)}">Dismiss</button>`)).join("")}</div>` : ""}
    ${gone.length ? `<details class="tm-people-gone"${e.showDismissed ? " open" : ""}><summary class="tm-sub">Dismissed (${gone.length})</summary>
      <p class="tm-hint">Not suggested and not counted towards the best photos. Bring someone back to tag them after all.</p>
      <div class="tm-people">${gone.map((x) => card(x, `<button class="ui-button ui-button--text tm-person-act" data-person-back="${esc(x.id)}">Bring back</button>`)).join("")}</div></details>` : ""}`;
}
// The same name as someone else asks whether it's the same person (merge) or another one.
function clashNote(x) {
  const c = e.clash, y = c && c.id === x.id ? personById(c.other) : null;
  if (!y) return "";
  if (c.apart) return `<p class="tm-warn" role="status">Two people can't share a name, or they'd become one person across your trips. Give this ${esc(y.name)} a name of their own, such as ${esc(y.name)} and a surname or initial. <button class="ui-button ui-button--text" data-person="${esc(y.id)}">Rename the other ${esc(y.name)}</button></p>`;
  return `<div class="tm-warn tm-clash" role="alertdialog" aria-label="Same name"><span class="tm-face">${avatar(y)}</span><span>There's already a ${esc(y.name)}, in ${y.photos} ${y.photos === 1 ? "photo" : "photos"}. Is this the same ${esc(y.name)}?</span>
    <button class="ui-button ui-button--primary" data-clash="same">Yes, the same person</button><button class="ui-button ui-button--text" data-clash="apart">No, someone else</button><button class="ui-button ui-button--text" data-clash="cancel">Cancel</button></div>`;
}
function personHead(x, n) {
  const others = peopleOf().filter((y) => y.id !== x.id && !y.dismissed);
  return `<div class="tm-person-head">
    <button class="ui-button ui-button--text" data-b-filter="people">All people</button>
    <span class="tm-face tm-face-big">${avatar(x)}</span>
    <label class="tm-field tm-person-field"><span>Name</span><span class="tm-enter-wrap"><input data-person-name="${esc(x.id)}" value="${esc(x.name || "")}" data-was="${esc(x.name || "")}" placeholder="Who is this?" maxlength="60" autocomplete="off" enterkeyhint="done"><button type="button" class="tm-enter" data-enter hidden aria-label="Save the name" title="Save (Enter)">↵</button></span></label>
    ${others.length ? `<select class="tm-select" data-person-merge="${esc(x.id)}" aria-label="Merge with someone else">${options([["", "Same person as…"], ...others.map((y) => [y.id, `${personName(y)} (${y.photos})`])], "")}</select>` : ""}
    </div>
    ${clashNote(x)}
    ${x.dismissed ? `<p class="tm-warn" role="status">Dismissed: not suggested and not counted. <button class="ui-button ui-button--text" data-person-back="${esc(x.id)}">Bring back</button></p>` : ""}
    <p class="tm-hint">${n ? `${esc(personName(x))} is in ${n} ${n === 1 ? "photo" : "photos"}. Tick any that aren't them and press Not them. ` : "No photos yet. "}To add photos, tick them in All or a stop and choose ${esc(personName(x))} under Tag person.</p>`;
}
function bestTop(n = 12) {
  const out = [];
  for (const p of all().filter((x) => !x.hidden).sort((a, b) => Likeness.leadRank(b) - Likeness.leadRank(a))) {
    // One of each near-identical burst
    if (p.hash && out.some((q) => q.hash && Likeness.hashBits(p.hash, q.hash) <= 10)) continue;
    out.push(p);
    if (out.length === n) break;
  }
  return out;
}
const bestStrip = () => `<div class="tm-hero-row" id="best-preview" aria-label="The best photos with these settings">${bestTop().map((p) => `<img src="${esc(p.thumb || p.src)}" alt="" loading="lazy" title="Best-of score ${esc(p.best ?? p.score)}">`).join("")}</div>`;
function bestSection(t) {
  const sig = e.signals;
  if (!sig || (!sig.made && !sig.people?.length)) return `<section class="ui-section"><h3 class="ui-section-label">Best photos</h3><p class="tm-hint">The lead photos are picked by photo quality. To pick by Apple Photos' rating, who is in each photo and your favourites too, run scripts/tag-photos.py for this trip on a Mac with its photos in Apple Photos.</p></section>`;
  const set = Cleanup.bestSet(t, TM.cleanupSite());
  const people = (sig.people || []).filter((x) => !x.dismissed).slice(0, 24);
  return `<section class="ui-section"><h3 class="ui-section-label">Best photos</h3>
    <p class="tm-hint">The best photo leads the trip, each stop and each place when you haven't chosen one. How much each measure counts is under Automatic clean-up.</p>
    ${people.length ? `<h4 class="tm-sub">Whose photos get the bonus <span class="ui-secondary">${set.who.length ? `only the ${set.who.length} ticked` : "anyone found in your photos; tick people to count only them"}</span></h4>
    <div class="tm-best-people" role="group" aria-label="Whose photos get the bonus">${people.map((x) => `<button class="tm-best-person" data-best-who="${esc(x.id)}" aria-pressed="${set.who.includes(x.id) || Object.entries(sig.merged || {}).some(([a, b]) => b === x.id && set.who.includes(a))}" title="${esc(personName(x))}, in ${esc(x.photos)} photos">${avatar(x)}</button>`).join("")}</div>` : ""}
    <h4 class="tm-sub">The best of the trip <span class="ui-secondary">with these settings</span></h4>${bestStrip()}</section>`;
}
// Who counts is the trip's own (trip.bestOf.who); the weights are in its clean-up settings.
function bestChange(fn) {
  const t = e.trip, set = Cleanup.bestSet(t, TM.cleanupSite());
  fn(set);
  if (set.who.length) t.bestOf = { ...(t.bestOf || {}), who: set.who }; else if (t.bestOf) { delete t.bestOf.who; if (!Object.keys(t.bestOf).length) delete t.bestOf; }
  rebest(); changed();
}
// Automatic clean-up for this trip: the site-wide defaults (set in the Photo manager), or the trip's own after
// "Change from site-wide defaults". Saved with the trip.
function cleanupSection(t) {
  const own = Cleanup.ownSettings(t);
  return `<section class="ui-section"><h3 class="ui-section-label">Automatic clean-up</h3>
    ${own ? `<p class="tm-hint">This trip has its own settings, which apply only to it. <button class="ui-button ui-button--text" data-cu-own="0">Back to site-wide defaults</button></p>` : ""}
    ${TM.cleanupForm(cleanupSet(), own, "ed-cu", `<span>This trip uses the site-wide defaults from the Photo manager, so these can't be changed here.</span><button class="ui-button ui-button--primary" data-cu-own="1">Change for this trip only</button>`)}</section>`;
}
function cleanupEdit(el) {
  const set = TM.cleanupChange(cleanupSet(), el);
  if (!set) return false;
  e.trip.cleanup = set;
  if (el.dataset.cuKeep !== undefined) el.closest(".ui-segmented").querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === el)));
  e.peopleMin = undefined; e.simMin = undefined;
  rebest(); changed();
  $("best-preview")?.replaceWith(Object.assign(document.createElement("div"), { innerHTML: bestStrip() }).firstElementChild);
  return true;
}

// Edit trip fills the screen; the trip's own map shrinks to a small preview in the corner, which can be hidden
// (remembered on this device). Opening a stop moves the preview to it.
const mapOff = () => localStorage.getItem("tm-editor-map") === "off" || (localStorage.getItem("tm-editor-map") !== "on" && innerWidth < 900);
function mapPreview(on) {
  document.body.classList.toggle("tm-editing", on);
  document.body.classList.toggle("tm-editing-nomap", on && mapOff());
  const b = $("editor-map");
  b.textContent = mapOff() ? "Show map" : "Hide map";
  b.setAttribute("aria-pressed", String(!mapOff()));
  // Once the map has its new size, frame what's being edited again: the open stop, or the whole trip.
  requestAnimationFrame(() => { TM.map.invalidateSize(); if (on && e) TM.go?.(e.open, true); });
}
$("editor-map").addEventListener("click", () => { localStorage.setItem("tm-editor-map", mapOff() ? "on" : "off"); mapPreview(true); });
function close() {
  if (e?.dirty && !e.leaving) { e.leaving = true; e.msg = "You have changes that aren't saved. Press Cancel again to throw them away."; return render(); }
  stopPicking();
  $("editor").hidden = true;
  TM.guideLayer.clearLayers();
  mapPreview(false);
  e = null;
}

const photosOf = (s) => [...(s.photos || []).map((p, n) => ({ p, own: n })), ...e.photos.filter((p) => p.stop === s.id).map((p) => ({ p }))];
const all = () => [...e.trip.stops.flatMap((s) => s.photos || []), ...e.photos];
const options = (pairs, v) => pairs.map(([k, l]) => `<option value="${esc(k)}"${k === v ? " selected" : ""}>${esc(l)}</option>`).join("");
const field = (label, key, value, extra = "") => `<label class="tm-field"><span>${label}</span><input data-k="${key}" value="${esc(value)}" autocomplete="off"${extra}></label>`;

// Modes the trip uses, so the vehicle choices only show what will be seen.
function modesUsed() {
  const m = new Set();
  for (const s of e.trip.stops) {
    for (const l of s.arrive?.legs || (s.arrive ? [s.arrive] : [])) m.add(l.by || "other");
    for (const x of s.sideTrips || []) if (!x.hidden) m.add(x.by || "campervan");
  }
  if (m.has("road")) m.add("car");
  if (m.has("boat")) m.add("ferry");
  return ["campervan", "car", "ev", "bus", "train", "ferry", "flight"].filter((k) => m.has(k));
}

// Each place, side trip and waypoint can have its own hero: its photos are the ones pinned there ("at"), or taken
// within 3 km with no nearer place. Without a choice, the best-scoring one leads.
function spotPhotos(s, spot, spots) {
  const d = (p, q) => Math.hypot(p.lat - q.lat, (p.lng - q.lng) * Math.cos((q.lat * Math.PI) / 180)) * 111;
  return photosOf(s).map(({ p }) => p).filter((p) => p.at ? p.at === spot.id : p.lat != null && d(p, spot) <= 3 && spots.every((q) => d(p, q) >= d(p, spot)));
}
function heroRows(s, spots) {
  const rows = spots.map((spot) => ({ spot, ph: spotPhotos(s, spot, spots) })).filter((x) => x.ph.length > 1);
  if (!rows.length) return "";
  return `<h4 class="tm-sub">Hero photos for places</h4><ul class="ui-group">${rows.map(({ spot, ph }) => `<li class="tm-hero-place"><span class="ui-row-title">${esc(spot.name)} <span class="ui-secondary">${spot.hero ? "chosen" : "best photo"}</span></span>
    <div class="tm-hero-row">${ph.slice(0, 30).map((p) => `<button class="tm-hero-pick${spot.hero === p.src ? " on" : ""}" data-spot-hero="${esc(spot.id)}" data-src="${esc(p.src)}" aria-pressed="${spot.hero === p.src}" aria-label="Make this the hero for ${esc(spot.name)}"><img src="${esc(p.thumb || p.src)}" alt="" loading="lazy"></button>`).join("")}</div></li>`).join("")}</ul>`;
}

function stopEditor(s, i) {
  const legs = s.arrive?.legs || (s.arrive ? [s.arrive] : []);
  const from = i ? e.trip.stops[i - 1].short || e.trip.stops[i - 1].name : e.trip.start?.name;
  const places = [...(s.places || []), ...(s.arrive?.waypoints || [])];
  const wps = s.arrive?.waypoints || [];
  const line = (sec) => sectionText(s, sec).map((x, n) => `<li class="tm-line"><input data-item="${esc(sec.id)}:${n}" value="${esc(text(x))}" aria-label="${esc(sec.title)} ${n + 1}">${typeof x === "object" && x.at ? `<span class="ui-secondary">${esc(places.find((p) => p.id === x.at)?.name || "")}</span>` : ""}<button class="ui-button ui-button--icon tm-x" data-del-item="${esc(sec.id)}:${n}" aria-label="Remove">×</button></li>`).join("");
  const written = e.trip.sections.map((sec) => sec.kind === "prose"
    ? `<h4 class="tm-sub">${esc(sec.title)}</h4><div class="ui-group"><textarea class="tm-prose-input" data-prose="${esc(sec.id)}" rows="4" placeholder="Write as much or as little as you like" aria-label="${esc(sec.title)}">${esc(sectionText(s, sec))}</textarea></div>`
    : `<h4 class="tm-sub">${esc(sec.title)}</h4><ul class="ui-group tm-lines">${line(sec)}<li class="tm-add-li"><button class="tm-add-pill" data-add-item="${esc(sec.id)}">+ Add a line</button></li></ul>`).join("");
  // Guessed side trips (not in the write-up) are only suggested here; they reach the map once confirmed.
  const likely = (s.sideTrips || []).map((x, n) => ({ x, n })).filter(({ x }) => x.guess).map(({ x, n }) => {
    const p = places.find((q) => q.id === x.to);
    return `<li class="ui-row tm-side"><span class="ui-row-main"><span class="ui-row-title">${esc(p?.name || x.to)}</span><span class="ui-row-meta">Likely from the route, not in the write-up</span></span>
      <button class="ui-button ui-button--text" data-side-confirm="${n}">Confirm</button><button class="ui-button ui-button--text ui-button--destructive" data-del-side="${n}">Remove</button></li>`;
  }).join("");
  const sides = (s.sideTrips || []).map((x, n) => {
    if (x.guess) return "";
    const p = places.find((q) => q.id === x.to);
    return `<li class="ui-row tm-side"><span class="ui-row-main"><span class="ui-row-title">${esc(p?.name || x.to)}</span>
      <span class="tm-checks"><label><input type="checkbox" data-side-show="${n}"${x.hidden ? "" : " checked"}> Show the side trip</label></span></span>
      <select class="tm-select" data-side-by="${n}" aria-label="How you went to ${esc(p?.name || x.to)} and back">${options(BY.filter(([k]) => k !== "flight"), x.by || "campervan")}</select>
      <button class="ui-button ui-button--icon tm-x" data-del-side="${n}" aria-label="Remove side trip">×</button></li>`;
  }).join("");
  const free = places.filter((p) => !(s.sideTrips || []).some((x) => x.to === p.id));
  const ph = photosOf(s);
  return `<li class="tm-edit" data-drop="${esc(s.id)}">
    <div class="tm-edit-head"><span class="tm-edit-kicker">Editing stop ${i + 1} of ${e.trip.stops.length}</span><h3 class="ui-title">${esc(s.name)}</h3><button class="ui-button ui-button--text" data-close-stop aria-expanded="true">Done</button></div>
    <div class="tm-fields">${field("Name", `name:${i}`, s.name)}${field("Short name", `short:${i}`, s.short || "", ' placeholder="For the timeline"')}</div>
    <ul class="ui-group"><li class="ui-row"><span class="ui-row-main"><label class="ui-row-title tm-layover"><input type="checkbox" data-layover${s.layover ? " checked" : ""}> Airport layover only</label><span class="ui-row-meta">You didn't leave the airport, so its country doesn't count as visited</span></span></li></ul>
    ${legs.length ? `<h4 class="tm-sub">Getting here${from ? ` from ${esc(from)}` : ""}</h4><ul class="ui-group">${legs.map((l, n) => `<li class="ui-row"><span class="ui-row-main"><span class="ui-row-title">${legs.length > 1 ? `Part ${n + 1}` : "Travelled by"}</span></span><select class="tm-select" data-by="${n}" aria-label="How you travelled">${options(BY, l.by || "other")}</select></li>`).join("")}</ul>` : ""}
    ${s.arrive ? `<h4 class="tm-sub">On the way <span class="ui-secondary">up to two stops between, such as lunch by a river</span></h4><ul class="ui-group">${wps.map((x, n) => `<li class="ui-row tm-loc"><span class="ui-row-main"><span class="ui-row-title">${esc(x.name)}</span></span>
      <span class="ui-segmented tm-kind" role="group" aria-label="On the route or a side trip"><button data-wp-side="${n}:0" aria-pressed="${!x.side}">On the way</button><button data-wp-side="${n}:1" aria-pressed="${!!x.side}">Side trip</button></span>
      <button class="ui-button ui-button--icon tm-x" data-wp-del="${n}" aria-label="Remove ${esc(x.name)}">×</button></li>`).join("")}
      ${wps.length < 2 ? `<li class="tm-search-row"><input class="tm-search" data-search="wp" placeholder="Add a waypoint: search, or paste coordinates" autocomplete="off" aria-label="Add a waypoint">${pickButton("wp")}<div class="ui-menu tm-results" data-results="wp" hidden></div></li>${namingRow("wp")}` : ""}</ul>` : ""}
    <h4 class="tm-sub">Places <span class="ui-secondary">spots within this stop, pinned on the map</span></h4><ul class="ui-group">${places.filter((p) => !(s.arrive?.waypoints || []).includes(p)).map((p) => `<li class="ui-row"><span class="ui-row-main"><span class="ui-row-title">${esc(p.name)}</span><span class="ui-row-meta">${(+p.lat).toFixed(4)}, ${(+p.lng).toFixed(4)}</span></span></li>`).join("")}
      <li class="tm-search-row"><input class="tm-search" data-search="place" placeholder="Add a place: search, or paste coordinates" autocomplete="off" aria-label="Add a place">${pickButton("place")}<div class="ui-menu tm-results" data-results="place" hidden></div></li>${namingRow("place")}</ul>
    ${heroRows(s, places)}
    ${written}
    ${likely ? `<h4 class="tm-sub">Likely side trips</h4><ul class="ui-group">${likely}</ul>` : ""}
    ${places.length ? `<h4 class="tm-sub">Side trips</h4><ul class="ui-group">${sides}${free.length ? `<li class="ui-row"><span class="ui-row-main"><span class="ui-row-title">Add a side trip to</span></span><select class="tm-select" data-add-side aria-label="Add a side trip"><option value="">Choose a place</option>${options(free.map((p) => [p.id, p.name]), "")}</select></li>` : ""}</ul>` : ""}
    ${ph.length ? `<h4 class="tm-sub">Photos <span class="ui-secondary">tap one to make it the stop's hero</span></h4><div class="tm-pick-grid">${ph.map(({ p, own }, n) =>
      `<figure><button class="tm-hero-pick${s.hero === p.src ? " on" : ""}" data-hero="${esc(p.src)}" aria-pressed="${s.hero === p.src}" aria-label="Make this the hero photo"><img src="${esc(p.thumb || p.src)}" alt="${esc(p.alt || "")}" loading="lazy"></button>
        <select class="tm-select" data-move="${n}" aria-label="Move to stop">${options(e.trip.stops.map((x, j) => [x.id, `${j + 1}. ${x.short || x.name}`]), s.id)}</select>
        ${places.length ? `<select class="tm-select" data-pin="${n}" aria-label="Pin to a place or side trip">${options([["", p.lat != null ? "Place: nearest" : "Place: none"], ...places.map((q) => [q.id, q.name])], p.at || "")}</select>` : ""}</figure>`).join("")}</div>` : ""}
    <div class="tm-edit-actions"><button class="ui-button ui-button--text" data-up${i ? "" : " hidden"}>Move earlier</button><button class="ui-button ui-button--text" data-down${i < e.trip.stops.length - 1 ? "" : " hidden"}>Move later</button><button class="ui-button ui-button--text" data-pick="move">${e.picking === "move" ? "Click the map…" : "Move its pin"}</button><button class="ui-button ui-button--text ui-button--destructive" data-remove${e.trip.stops.length > 1 ? "" : " hidden"}>Remove stop</button></div>
  </li>`;
}

function vehicleRow(mode) {
  const cur = vehicleFor(mode, e.trip.vehicles?.[mode]);
  return `<li class="tm-vpick"><div class="tm-vpick-head"><span class="ui-row-title">${NAME[mode] || mode}</span>${e.trip.vehicles?.[mode] ? `<button class="ui-button ui-button--text" data-v-reset="${mode}">Reset</button>` : ""}</div>
    <div class="tm-vgrid">${VEHICLES[mode].map((d) => { const v = vehicleFor(mode, { design: d.id, colours: d.id === cur.id ? cur.colours : null });
      return `<button class="tm-vopt${d.id === cur.id ? " on" : ""}" data-v-mode="${mode}" data-v-design="${d.id}" aria-pressed="${d.id === cur.id}" title="${esc(d.name)}"><span class="tm-veh${mode === "flight" ? " air" : ""}" style="${v.style}">${d.svg}</span><span>${esc(d.name)}</span></button>`; }).join("")}</div>
    <div class="tm-colours">${cur.colours.map((c, n) => `<label><input type="color" value="${c}" data-v-colour="${mode}:${n}"> ${["Main", "Accent", "Trim"][n]}</label>`).join("")}</div></li>`;
}

// The trip's sections: rename, prose or list, reorder, remove, add. Shared with the New trip guide (TM.sectionsEditor).
function sectionsEditor(list) {
  return `<ul class="ui-group tm-sections">${list.map((sec, n) => `<li class="tm-section-row">
      <span class="tm-sec-n" aria-hidden="true">${n + 1}</span><input data-sec-title="${n}" value="${esc(sec.title)}" aria-label="Section ${n + 1} name">
      <span class="ui-segmented tm-kind" role="group" aria-label="Prose or list"><button data-sec-kind="${n}:prose" aria-pressed="${sec.kind === "prose"}">Prose</button><button data-sec-kind="${n}:list" aria-pressed="${sec.kind === "list"}">List</button></span>
      <button class="ui-button ui-button--icon tm-x" data-sec-up="${n}" aria-label="Move up"${n ? "" : " disabled"}>↑</button>
      <button class="ui-button ui-button--icon tm-x" data-sec-del="${n}" aria-label="Remove section">×</button></li>`).join("")}
    <li class="tm-add-li"><button class="tm-add-pill" data-sec-add>+ Add a section</button></li></ul>`;
}
const slugOf = (s) => String(s).toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "section";
// Applies a click or input on the sections editor to a list of sections; returns true if it changed anything.
// Removing a section keeps its words in the stops until saved without it, so an undo by re-adding is possible.
function sectionsChange(list, d, value) {
  if (d.secTitle !== undefined) { list[+d.secTitle].title = value; return true; }
  if (d.secKind) { const [n, k] = d.secKind.split(":"); list[+n].kind = k; return true; }
  if (d.secUp) { const n = +d.secUp; [list[n - 1], list[n]] = [list[n], list[n - 1]]; return true; }
  if (d.secDel) { list.splice(+d.secDel, 1); return true; }
  if ("secAdd" in d) { let id = "new-section", k = 2; while (list.some((x) => x.id === id)) id = `new-section-${k++}`; list.push({ id, title: "New section", kind: "prose" }); return true; }
  return false;
}
// How precisely photo locations are kept (scripts/location.mjs). Shared with the New trip guide.
const LOCATION_NAMES = [["exact", "Exact"], ["50m", "About 50 m"], ["none", "Hidden"]];
function locationPicker(value) {
  return `<div class="ui-row tm-loc"><span class="ui-segmented tm-kind" role="group" aria-label="How precisely to keep where photos were taken">${LOCATION_NAMES.map(([v, l]) => `<button data-photo-location="${v}" aria-pressed="${value === v}">${l}</button>`).join("")}</span></div>`;
}
const LOCATION_HINT = "How precisely viewers see where photos were taken, on the map and in the photo files. About 50 m is near enough for the map without pointing at a doorstep. Hidden shows no location; photos still sit in their stop and place. You and collaborators always see exact locations.";
TM.locationPicker = locationPicker;
TM.LOCATION_HINT = LOCATION_HINT;
TM.sectionsEditor = sectionsEditor;
TM.sectionsChange = sectionsChange;
TM.sectionId = slugOf;

// Where the trip begins and ends: a departure or arrival point that isn't a stop (trip.start, trip.end), or simply the
// first or last stop. A place search fills the point in.
function endsRows() {
  const t = e.trip;
  const row = (which, point, labels) => `<li class="ui-row tm-loc"><span class="ui-row-main"><span class="ui-row-title">${which === "start" ? "Starts at" : "Ends at"}</span></span>
    <span class="ui-segmented tm-kind" role="group" aria-label="${which === "start" ? "Where the trip starts" : "Where the trip ends"}"><button data-end-kind="${which}:point" aria-pressed="${!!point || e.pending === which}">${labels[0]}</button><button data-end-kind="${which}:stop" aria-pressed="${!point && e.pending !== which}">${labels[1]}</button></span></li>
    ${point || e.pending === which ? `<li class="tm-search-row"><input class="tm-search" data-search="${which}" value="${esc(point?.name || "")}" placeholder="Search, or paste coordinates" autocomplete="off" aria-label="${which === "start" ? "Departure point" : "Arrival point"}">${pickButton(which)}<div class="ui-menu tm-results" data-results="${which}" hidden></div></li>${namingRow(which)}` : ""}
    ${which === "end" && point ? `<li class="ui-row"><span class="ui-row-main"><span class="ui-row-title">Getting there</span></span><select class="tm-select" data-end-by aria-label="How you got to the end">${options(BY, point.arrive?.by || "flight")}</select></li>` : ""}`;
  return `<ul class="ui-group">${row("start", t.start, ["Departure point", "First stop"])}${row("end", t.end, ["Arrival point", "Last stop"])}</ul>`;
}

// Adding a stop: search for the place, and it goes after the chosen stop (or first).
function addStopRow() {
  const t = e.trip, after = e.after ?? (e.open >= 0 ? e.open : t.stops.length - 1);
  return `<li class="tm-search-row tm-add-stop"><input class="tm-search" data-search="stop" placeholder="Search for a place, or paste coordinates" autocomplete="off" aria-label="Add a stop">
    <select class="tm-select" data-after aria-label="Where the new stop goes">${options([["-1", "At the start"], ...t.stops.map((s, i) => [String(i), `After ${s.short || s.name}`])], String(after))}</select>
    ${pickButton("stop")}<div class="ui-menu tm-results" data-results="stop" hidden></div></li>${namingRow("stop")}`;
}
function addStop(r) {
  const t = e.trip, at = Math.min(t.stops.length, (e.after ?? (e.open >= 0 ? e.open : t.stops.length - 1)) + 1);
  let id = slugOf(r.name), k = 2;
  while (t.stops.some((s) => s.id === id)) id = `${slugOf(r.name)}-${k++}`;
  const prev = at ? t.stops[at - 1] : t.start, by = t.stops[at]?.arrive?.by || t.stops[at - 1]?.arrive?.by || "campervan";
  t.stops.splice(at, 0, { id, name: r.name, lat: +r.lat.toFixed(4), lng: +r.lng.toFixed(4), ...(prev ? { arrive: { by } } : {}) });
  e.open = at; e.after = undefined;
}

// Reordering stops: drag a row, or its ↑ ↓ buttons. The first stop's "arrive" only means something with a start
// point, so a stop moved to the front keeps it and the one moved off the front gets one (the next leg's way, or a drive).
function moveStop(from, to) {
  const t = e.trip;
  if (to < 0 || to >= t.stops.length || from === to) return;
  const [s] = t.stops.splice(from, 1);
  t.stops.splice(to, 0, s);
  for (const [k, x] of t.stops.entries()) if (!x.arrive && (k > 0 || t.start)) x.arrive = { by: t.stops[k + 1]?.arrive?.by || "campervan" };
  changed(); render();
}

// Photos that belong to no stop yet: assign each to a stop (and a place), or drag it onto a stop.
const unfiled = () => e.photos.filter((p) => !p.stop || !e.trip.stops.some((s) => s.id === p.stop));
// ---------- Photos: every photo in the trip, to look through and link to a stop and a place ----------
// A photo either sits in the trip's photo list with a "stop" (most do), or was placed by hand inside a stop's own
// "photos". Linking moves it between the two as needed.
function entries() {
  return [...e.trip.stops.flatMap((s) => (s.photos || []).map((p) => ({ p, s, own: true }))),
    ...e.photos.map((p) => ({ p, s: e.trip.stops.find((x) => x.id === p.stop) || null, own: false }))];
}
const spotsOf = (s) => [...(s?.places || []), ...(s?.arrive?.waypoints || [])];
// The Photos tab: a clean grid, each photo with small chips for its stop and place (and a star if it leads one).
// Tap a photo to look at it; tick photos (shift-click for a range) to tag them together from the bar at the bottom.
// In one stop's view, drag photos to reorder them; they start grouped by place.
const PIN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.5"/></svg>';
function photosView() {
  const all = entries(), f = e.filter ?? (all.some((x) => !x.s) ? "unfiled" : "all");
  const who = f.startsWith("person:") ? personById(f.slice(7)) || { id: f.slice(7) } : null;
  let shown = who ? all.filter((x) => peopleIn(x.p).includes(who.id) || dismissedIn(x.p).includes(who.id)) : all.filter((x) => f === "all" || (f === "unfiled" ? !x.s : f === "noloc" ? x.p.lat == null : f === "hidden" ? x.p.hidden : x.s?.id === f));
  const stop = e.trip.stops.find((x) => x.id === f);
  if (stop) shown = orderedIn(stop, shown);
  const sim = f === "similar" ? similarGroups(all) : null;
  if (sim) shown = sim.flat();
  e.shown = shown;
  twinsOf(all);
  e.sel = new Set([...(e.sel || [])].filter((p) => shown.some((x) => x.p === p)));
  const sel = e.sel;
  const chip = (id, label, n, tip) => `<button class="tm-chip" data-b-filter="${esc(id)}" aria-pressed="${f === id}"${tip ? ` title="${esc(tip)}"` : ""}>${esc(label)} <span class="tm-chip-n">${n}</span></button>`;
  const num = (s) => e.trip.stops.indexOf(s) + 1;
  // Which stop and places each photo leads: the chosen hero, or else the best-scoring photo, as the map shows them.
  const best = (list) => list.reduce((a, x) => (Likeness.leadRank(x.p) > Likeness.leadRank(a?.p) ? x : a), null)?.p.src;
  const leads = new Map();
  const lead = (src, label) => src && leads.set(src, [...(leads.get(src) || []), label]);
  for (const s of new Set(shown.map((x) => x.s).filter(Boolean))) {
    const mine = all.filter((x) => x.s === s);
    lead(s.hero && mine.some((x) => x.p.src === s.hero) ? s.hero : best(mine), "Stop");
    for (const q of spotsOf(s)) { const at = mine.filter((x) => x.p.at === q.id); if (at.length) lead(q.hero && at.some((x) => x.p.src === q.hero) ? q.hero : best(at), q.name); }
  }
  const heroOf = (p) => leads.get(p.src) || [];
  const card = ({ p, s }, k, best) => {
    const spot = spotsOf(s).find((q) => q.id === p.at), stars = heroOf(p, s);
    return `<figure class="tm-browse-card${sel.has(p) ? " on" : ""}${p.hidden ? " tm-hidden" : ""}"${stop ? ` draggable="true" data-b-drag="${k}"` : ""}>
      <button class="tm-ph tm-browse-img" data-b-open="${k}" aria-label="Look at this photo" style="${rotStyle(p)}"${p.rotate ? " data-rot" : ""}><img src="${esc(p.thumb || p.src)}" alt="${esc(p.alt || "")}" loading="lazy" draggable="false"></button>
      <button class="tm-tick" data-b-sel="${k}" role="checkbox" aria-checked="${sel.has(p)}" aria-label="Select this photo"></button>
      ${stars.length ? `<span class="tm-star" title="Leads ${esc(stars.join(", "))}">★ ${esc(stars.join(" · "))}</span>` : ""}
      <figcaption>${best ? `<span class="tm-tag tm-tag-place" title="Score ${esc(p.score)}: sharpness ${esc(p.quality?.sharpness)}, exposure ${esc(p.quality?.exposure)}">Best</span>` : ""}${p.hidden ? `<span class="tm-tag tm-tag-warn">Hidden</span>` : ""}${p.lat != null ? `<span class="tm-tag tm-tag-loc" title="Has a location: ${(+p.lat).toFixed(3)}, ${(+p.lng).toFixed(3)}" role="img" aria-label="Has a location">${PIN}</span>` : ""}${s && (stop || best !== undefined) ? "" : s ? `<span class="tm-tag">${num(s)}. ${esc(s.short || s.name)}</span>` : `<span class="tm-tag tm-tag-warn">Unfiled</span>`}${spot ? `<span class="tm-tag tm-tag-place">${esc(spot.name)}</span>` : ""}${twinTag(p, k)}</figcaption></figure>`;
  };
  const chips = `<div class="tm-chips tm-browse-filter" role="group" aria-label="Show">${chip("all", "All", all.length)}${chip("unfiled", "Unfiled", all.filter((x) => !x.s).length)}${chip("noloc", "No location", all.filter((x) => x.p.lat == null).length, "Photos with no GPS position of their own. On the map they show at their place or stop.")}${all.some((x) => x.p.hidden) ? chip("hidden", "Hidden", all.filter((x) => x.p.hidden).length) : ""}${all.length > 1 ? `<button class="tm-chip" data-b-filter="similar" aria-pressed="${f === "similar"}" title="Groups of nearly the same photo, best first">Similar</button>` : ""}${e.manage && e.signals ? `<button class="tm-chip" data-b-filter="people" aria-pressed="${f === "people" || !!who}" title="Who is in these photos">People <span class="tm-chip-n">${shownPeople().length}</span></button>` : ""}${e.trip.stops.map((x, i) => { const n = all.filter((y) => y.s === x).length; return n ? chip(x.id, `${i + 1}. ${x.short || x.name}`, n) : ""; }).join("")}</div>`;
  if (sim) return chips + similarView(all, sim, card) + (sel.size ? bulkBar() : "");
  if (f === "people") return chips + peopleView();
  const across = `<p class="tm-hint tm-pm-from-editor">Looking for one photo? The Photo manager filters by person, stop and date, and shows your other trips beside this one. <button class="ui-button ui-button--text" data-to-photos>Open in Photo manager</button></p>`;
  return `${chips}${who ? personHead(who, shown.length) : across}
    ${shown.length ? `<div class="tm-browse-head"><span class="ui-secondary">${shown.length} ${shown.length === 1 ? "photo" : "photos"} from ${esc(stop ? `${stop.short || stop.name}, ${tripName(e.trip)}` : tripName(e.trip))}${f === "unfiled" ? ", not on a stop" : f === "noloc" ? ", with no location of their own" : f === "hidden" ? ", hidden from viewers" : ""}${stop ? " · drag to reorder" : ""}</span>
      <button class="ui-button ui-button--text" data-b-all>${sel.size === shown.length ? "Select none" : "Select all"}</button></div>
      ${stop && e.reorderWarn ? `<p class="tm-warn" role="status">${esc(e.reorderWarn)} <button class="ui-button ui-button--text" data-b-undo>Undo</button><button class="ui-button ui-button--text" data-b-keep>Keep it</button></p>` : ""}
      <div class="tm-browse${sel.size ? " selecting" : ""}">${shown.slice(0, 400).map((x, k) => card(x, k)).join("")}</div>
      ${shown.length > 400 ? `<p class="tm-hint">Showing the first 400.</p>` : ""}` : `<p class="tm-hint">No photos here.</p>`}
    ${sel.size ? bulkBar() : ""}`;
}

// ---------- Similar: groups of nearly the same photo (scripts/likeness.mjs), best first ----------
// A slider sets how alike photos must be to group (every photo in a group at least that similar to every other, at
// the same stop), remembered on this device. Each group shows its best photo first, by its score, with a hero always
// counting as best; Keep best hides the others from viewers. Hidden photos stay in the group, so what was hidden can
// be seen and shown again.
// Starts at the trip's clean-up setting; moving the slider here changes it only while you look.
const simMin = () => e.simMin ?? cleanupSet().similar;
function heroSet() {
  return new Set([e.trip.hero, ...e.trip.stops.flatMap((s) => [s.hero, ...spotsOf(s).map((q) => q.hero)])].filter(Boolean));
}
function similarGroups(all) {
  fingerprintMissing(all);
  const heroes = heroSet();
  const gs = Likeness.groups(all.map((x) => ({ ...x, stop: x.s?.id ?? null, hero: heroes.has(x.p.src) })), simMin() / 100);
  // How alike each photo is to its group's best, for the lightbox's details line.
  e.alike = new Map(gs.flatMap((g) => g.map((x) => [x.p, Math.round(Likeness.similarity(x.p, g[0].p) * 100)])));
  return gs;
}
// What Keep best would hide in a group: all but its best `keep` photos that still show.
const simHides = (g, keep = 1) => Likeness.keepBest(g.filter((x) => !x.p.hidden), keep).hide;
function similarView(all, sim, card) {
  const min = simMin(), busy = e.printing, missing = all.filter((x) => !Likeness.hasFingerprint(x.p)).length;
  const hides = sim.reduce((n, g) => n + simHides(g).length, 0);
  const num = (st) => e.trip.stops.indexOf(st) + 1;
  const when = (g) => { const t = g.map((x) => x.p.taken).filter(Boolean).sort()[0]; return t ? new Date(t.length <= 10 ? t + "T12:00" : t).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : ""; };
  let k = 0;
  const groupsHtml = sim.map((g, n) => {
    const shows = g.filter((x) => !x.p.hidden), best = new Set(Likeness.keepBest(shows, 1).keep.map((x) => x.p));
    const st = g[0].s, label = [`${g.length} alike`, st ? `${num(st)}. ${st.short || st.name}` : "Unfiled", when(g)].filter(Boolean).join(" · ");
    const acts = shows.length > 1
      ? `<span class="tm-sim-acts"><button class="ui-button ui-button--text" data-sim-keep="${n}:1">Keep best</button>${shows.length > 2 ? `<button class="ui-button ui-button--text" data-sim-keep="${n}:2">Keep 2</button>` : ""}</span>`
      : `<span class="ui-secondary">${shows.length ? "Best kept" : "All hidden"}</span>`;
    return `<section class="tm-sim" aria-label="${esc(label)}"><div class="tm-browse-head"><span class="ui-secondary">${esc(label)}</span>${acts}</div>
      <div class="tm-browse">${g.map((x) => card(x, k++, best.has(x.p))).join("")}</div></section>`;
  }).join("");
  return `<div class="tm-sim-top">
      <label class="tm-sim-level"><span>Alike at least</span><input type="range" min="50" max="99" step="1" value="${min}" data-sim-min aria-describedby="sim-sum"><output>${min}%</output></label>
    </div>
    ${busy ? `<div id="sim-busy"><p class="tm-note">Scoring photos… ${busy.done} of ${busy.of}</p><div class="tm-progress" style="--done:${Math.round((busy.done / busy.of) * 1000) / 10}%"></div></div>` : ""}
    <div id="sim-body">
    ${e.simUndo ? `<p class="tm-hint tm-msg" role="status">${esc(e.simUndo.text)} <button class="ui-button ui-button--text" data-sim-undo>Undo</button></p>` : ""}
    <div class="tm-sim-sum"><p class="tm-hint" id="sim-sum">${sim.length ? `${sim.length} ${sim.length === 1 ? "group" : "groups"} of photos at least ${min}% alike, best first.${hides ? ` Keeping the best of each hides ${hides} from viewers; nothing is deleted.` : ""}` : busy ? "" : `No photos ${min}% alike${missing ? " yet" : ""}.`}${!busy && missing ? ` ${missing} ${missing === 1 ? "photo" : "photos"} couldn't be scored.` : ""}</p>
      ${hides ? `<button class="ui-button ui-button--text" data-sim-all>Keep the best of each</button>` : ""}</div>
    ${groupsHtml}</div>`;
}
// Hides all but the best of some groups, with an Undo.
function keepBestOf(list, keep) {
  const hid = list.flatMap((g) => simHides(g, keep)).map((x) => x.p);
  if (!hid.length) return;
  for (const p of hid) p.hidden = true;
  e.simUndo = { hid, text: `${hid.length} ${hid.length === 1 ? "photo" : "photos"} hidden from viewers. Save to keep it.` };
  changed(); render();
}
// Photos without a score and fingerprint (older ones, before the site worked them out) get them here, from their
// thumbnails, a few at a time. They are kept when the trip is saved; the site also fills them in every 5 minutes.
async function fingerprintMissing(all) {
  if (!e || e.printing) return;
  const ed = e, todo = all.filter((x) => !Likeness.hasFingerprint(x.p) && !(ed.unreadable ||= new Set()).has(x.p));
  if (!todo.length) return;
  ed.printing = { done: 0, of: todo.length };
  const one = async ({ p }) => {
    try {
      const bmp = await createImageBitmap(await (await fetch(p.thumb || p.src)).blob());
      const k = Math.min(1, 400 / Math.max(bmp.width, bmp.height));
      const c = new OffscreenCanvas(Math.max(1, Math.round(bmp.width * k)), Math.max(1, Math.round(bmp.height * k)));
      const ctx = c.getContext("2d");
      ctx.drawImage(bmp, 0, 0, c.width, c.height);
      const had = p.score;
      Object.assign(p, Likeness.fingerprintPixels(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height, 4, p.w && p.h ? [p.w, p.h] : null));
      if (typeof had === "number") p.score = had; // a score it had stays, so the lead photos don't change
      if (!p.w || !p.h) { p.w = bmp.width; p.h = bmp.height; }
      bmp.close();
    } catch { ed.unreadable.add(p); }
    ed.printing.done++;
    const el = $("sim-busy");
    if (el && e === ed) { el.querySelector(".tm-note").textContent = `Scoring photos… ${ed.printing.done} of ${ed.printing.of}`; el.querySelector(".tm-progress").style.setProperty("--done", `${Math.round((ed.printing.done / ed.printing.of) * 1000) / 10}%`); }
  };
  const queue = todo.slice();
  await Promise.all([1, 2, 3, 4].map(async () => { while (queue.length && e === ed) await one(queue.shift()); }));
  ed.printing = null;
  if (e === ed && e.view === "photos" && e.filter === "similar") render();
}

// The bar for the ticked photos: file them to a stop and place, turn them, or make one the hero.
function bulkBar() {
  const picked = e.shown.filter((x) => e.sel.has(x.p));
  const stops = new Set(picked.map((x) => x.s));
  const one = stops.size === 1 ? [...stops][0] : null;
  const stopOpts = [["", "Move to stop…"], ...e.trip.stops.map((x, i) => [x.id, `${i + 1}. ${x.short || x.name}`]), ["-", "No stop (unfiled)"]];
  const solo = picked.length === 1 ? picked[0] : null;
  const spot = solo && spotsOf(solo.s).find((q) => q.id === solo.p.at);
  return `<div class="tm-bulk" role="toolbar" aria-label="Selected photos">
    <span class="tm-bulk-n">${picked.length} selected</span>
    <select class="tm-select tm-bulk-sel" data-bulk-stop aria-label="Move to a stop">${options(stopOpts, "")}</select>
    ${one && spotsOf(one).length ? `<select class="tm-select tm-bulk-sel" data-bulk-at aria-label="Pin to a place">${options([["", "Pin to place…"], ...spotsOf(one).map((q) => [q.id, q.name]), ["-", "Whole stop"]], "")}</select>` : ""}
    ${e.manage && e.signals ? `<select class="tm-select tm-bulk-sel" data-bulk-person aria-label="Tag a person in these photos">${options([["", "Tag person…"], ...peopleOf().filter((y) => !y.dismissed && (confirmed(y) || suggested(y))).map((y) => [y.id, personName(y)]), ["+", "New person"]], "")}</select>` : ""}
    ${e.filter?.startsWith("person:") ? `<button class="ui-button tm-pill" data-bulk-not>Not them</button>` : ""}
    <button class="ui-button tm-pill" data-bulk-rotate>Rotate ↻</button>
    ${picked.every((x) => x.p.hidden) ? `<button class="ui-button tm-pill" data-bulk-hide="0">Unhide</button>` : `<button class="ui-button tm-pill" data-bulk-hide="1">Hide</button>`}
    <button class="ui-button tm-pill" data-pick="photos" aria-pressed="${e.picking === "photos"}">${e.picking === "photos" ? "Click the map…" : "Pin location"}</button>
    ${solo?.s && !solo.p.hidden ? `<button class="ui-button tm-pill" data-bulk-hero="stop">★ Stop hero</button>` : ""}
    ${spot && !solo.p.hidden ? `<button class="ui-button tm-pill" data-bulk-hero="spot">★ ${esc(spot.name)} hero</button>` : ""}
    <button class="ui-button ui-button--text" data-bulk-clear aria-label="Clear the selection">Done</button></div>`;
}

// A stop's photos in order: the order saved by dragging ("photoOrder"), or else grouped by place, in the order
// the places are listed, with the rest after, each group by date.
function orderedIn(s, list) {
  if (s.photoOrder?.length) {
    const at = new Map(s.photoOrder.map((src, n) => [src, n]));
    return list.slice().sort((a, b) => (at.get(a.p.src) ?? 1e6) - (at.get(b.p.src) ?? 1e6) || String(a.p.taken || "").localeCompare(String(b.p.taken || "")));
  }
  const rank = new Map(spotsOf(s).map((q, n) => [q.id, n]));
  return list.slice().sort((a, b) => (rank.get(a.p.at) ?? 1e3) - (rank.get(b.p.at) ?? 1e3) || String(a.p.taken || "").localeCompare(String(b.p.taken || "")));
}
// True when some place's photos no longer sit together.
function splitGroups(list) {
  const seen = new Set();
  let last = null;
  for (const { p } of list) {
    const g = p.at || null;
    if (g !== last) { if (g && seen.has(g)) return spotsOf(e.trip.stops.find((x) => x.id === e.filter)).find((q) => q.id === g)?.name || g; if (g) seen.add(g); last = g; }
  }
  return null;
}
function reorder(from, to) {
  const s = e.trip.stops.find((x) => x.id === e.filter);
  if (!s || from === to) return;
  const list = e.shown.slice(), before = s.photoOrder;
  const [x] = list.splice(from, 1);
  list.splice(to, 0, x);
  s.photoOrder = list.map((y) => y.p.src);
  const split = splitGroups(list);
  e.reorderWarn = split ? `That splits up the photos from ${split}. They usually sit together.` : "";
  e.undoOrder = split ? { s, before } : null;
  changed(); render();
}
// Looking at a photo full size, with its stop and place pickers under it, so it can be filed there.
function openPhoto(k) {
  const list = e.shown.map((x) => x.p);
  TM.lightbox(list, k, (p, n) => {
    const s = e.shown[n]?.s;
    return `${photoDetails(p)}<button class="ui-button tm-pill" data-lb-rotate="${n}" aria-label="Turn this photo a quarter clockwise">Rotate ↻</button><button class="ui-button tm-pill" data-lb-hide="${n}" aria-pressed="${!!p.hidden}">${p.hidden ? "Unhide" : "Hide"}</button><select class="tm-select" data-lb-stop="${n}" aria-label="Stop">${options([["", "No stop"], ...e.trip.stops.map((x, j) => [x.id, `${j + 1}. ${x.short || x.name}`])], s?.id || "")}</select>
      ${spotsOf(s).length ? `<select class="tm-select" data-lb-at="${n}" aria-label="Place">${options([["", "Whole stop"], ...spotsOf(s).map((q) => [q.id, q.name])], p.at || "")}</select>` : ""}`;
  });
}
// ---------- Copies: a photo that is (nearly) the same as another one already in the trip ----------
// Chat apps and edits make second copies, often without a location. Each photo's closest look-alike in the trip
// (Likeness.twins, by its fingerprint) is worked out once per change of photos. A copy (95% alike or more) is always
// marked; a look-alike (85% or more) is marked on a photo with no location, since its twin may have one. Tapping the
// mark shows the two together, with Use its location and Hide this copy.
const COPY = 0.95, ALIKE = 0.85;
function twinsOf(all) {
  const key = `${all.length}:${all.filter((x) => x.p.hash).length}`;
  if (e.twinKey !== key) { e.twins = Likeness.twins(all.map((x) => x.p), ALIKE); e.twinKey = key; }
  return e.twins;
}
const twinOf = (p) => { const t = e.twins?.get(p); return t && (t.similarity >= COPY || p.lat == null) ? t : null; };
function twinTag(p, k) {
  const t = twinOf(p);
  if (!t) return "";
  const kind = t.similarity >= COPY ? "Copy" : "Look-alike";
  const label = t.p.lat != null && p.lat == null ? `${kind} with location` : `${kind} in this trip`;
  return `<button class="tm-tag tm-tag-twin" data-b-twin="${k}" title="${Math.round(t.similarity * 100)}% alike. Tap to compare">${esc(label)}</button>`;
}
function openTwin(k) {
  const x = e.shown[k], t = x && twinOf(x.p);
  if (!t) return;
  const twinEntry = entries().find((y) => y.p === t.p), name = (st) => (st ? `${e.trip.stops.indexOf(st) + 1}. ${st.short || st.name}` : "no stop");
  TM.lightbox([x.p, t.p], 0, (p, n) => {
    const mine = n === 0;
    const head = `<p class="tm-lb-meta">${mine ? `This photo (${esc(name(x.s))}${p.lat == null ? ", no location" : ""})` : `Its ${t.similarity >= COPY ? "copy" : "look-alike"}, ${Math.round(t.similarity * 100)}% alike (${esc(name(twinEntry?.s))}${p.lat != null ? ", has a location" : ""})`}. ${mine ? "Next" : "Back"} to compare.</p>`;
    if (!mine) return head;
    return head + (t.p.lat != null && x.p.lat == null ? `<button class="ui-button tm-pill" data-twin-use="${k}">Use its location${twinEntry?.s && twinEntry.s !== x.s ? " and stop" : ""}</button>` : "")
      + `<button class="ui-button tm-pill" data-twin-hide="${k}" aria-pressed="${!!x.p.hidden}">${x.p.hidden ? "Unhide this copy" : "Hide this copy"}</button>`;
  });
}

// What the site worked out about a photo (scripts/likeness.mjs), on one line under it in the lightbox.
function photoDetails(p) {
  const q = p.quality || {}, alike = e.filter === "similar" ? e.alike?.get(p) : null;
  const bits = [p.best != null ? `Best-of ${p.best}` : null, p.score != null ? `Score ${p.score}` : null,
    q.sharpness != null ? `sharpness ${q.sharpness}` : null, q.exposure != null ? `exposure ${q.exposure}` : null,
    q.contrast != null ? `contrast ${q.contrast}` : null, q.colour != null ? `colour ${q.colour}` : null,
    alike != null && alike < 100 ? `${alike}% alike to its group's best` : alike === 100 ? "best of its group" : null,
    ].filter(Boolean);
  const who = e.manage && e.signals ? peopleIn(p).map((id) => personName(personById(id))) : [];
  return (bits.length ? `<p class="tm-lb-meta">${esc(bits.join(" · "))}</p>` : `<p class="tm-lb-meta">Not scored yet</p>`)
    + (who.length ? `<p class="tm-lb-meta">In it: ${esc(who.join(", "))}</p>` : "");
}
// Hidden photos (photos[].hidden) stay in Edit trip for collaborators and trip admins; nobody else gets them.
// Shown or hidden by hand: the automatic clean-up leaves the photo as it is from now on.
function hide(p, on) { if (on) p.hidden = true; else delete p.hidden; p.manual = [...new Set([...(p.manual || []), "hidden"])]; changed(); }
function turn(p) { p.rotate = ((p.rotate || 0) + 90) % 360; if (!p.rotate) delete p.rotate; changed(); }
$("lb-tools").addEventListener("click", (ev) => {
  const u = ev.target.closest("[data-twin-use]"), th = ev.target.closest("[data-twin-hide]");
  if ((u || th) && e) {
    const k = +(u || th).dataset[u ? "twinUse" : "twinHide"], x = e.shown[k], t = x && twinOf(x.p);
    if (!t) return;
    if (th) { hide(x.p, !x.p.hidden); e.msg = x.p.hidden ? "Copy hidden from viewers. Save to keep it." : "Copy shown again."; }
    else {
      // Where the twin was taken, and its stop if it is in another one, set by hand so a re-run keeps them.
      const to = entries().find((y) => y.p === t.p)?.s;
      if (to && to !== x.s) { linkPhoto(k, to.id); entriesRefresh(); }
      const p = entries().find((y) => y.p.src === x.p.src)?.p || x.p;
      p.lat = t.p.lat; p.lng = t.p.lng;
      changed();
      e.msg = `Location copied from its twin${to && to !== x.s ? `, and moved to ${to.short || to.name}` : ""}. Save to keep it.`;
    }
    document.getElementById("lb-close").click();
    render();
    return;
  }
  const h = ev.target.closest("[data-lb-hide]");
  if (h && e) { const n = +h.dataset.lbHide; hide(e.shown[n].p, !e.shown[n].p.hidden); render(); openPhoto(n); return; }
  const b = ev.target.closest("[data-lb-rotate]");
  if (!b || !e) return;
  const n = +b.dataset.lbRotate;
  turn(e.shown[n].p); render(); openPhoto(n);
});
$("lb-tools").addEventListener("change", (ev) => {
  const el = ev.target;
  if (!e) return;
  if (el.dataset.lbStop !== undefined) {
    const n = +el.dataset.lbStop;
    linkPhoto(n, el.value);
    changed(); render();
    // Filing from Unfiled takes the photo out of the list, so the next one is shown; otherwise it stays.
    if (e.shown?.length) openPhoto(Math.min(n, e.shown.length - 1)); else document.getElementById("lb-close").click();
  } else if (el.dataset.lbAt !== undefined) { const { p } = e.shown[+el.dataset.lbAt]; el.value ? (p.at = el.value) : delete p.at; changed(); }
});
const entriesRefresh = () => { e.shown = e.shown.map((x) => entries().find((y) => y.p.src === x.p.src) || x); };
function linkPhoto(k, stopId) {
  const x = e.shown[k];
  if (!x) return;
  const { p, s, own } = x;
  if (s?.hero === p.src) delete s.hero;
  if (own) { s.photos.splice(s.photos.indexOf(p), 1); if (!s.photos.length) delete s.photos; }
  const { at, ...rest } = p;
  if (own) e.photos.push(rest);
  const q = own ? rest : p;
  delete q.at;
  stopId ? (q.stop = stopId) : delete q.stop;
  byHand(q);
}
// A photo filed by hand keeps its stop: automatic filing (nearest stop, scripts/filing.mjs) never moves it.
function byHand(p) { p.manual = [...new Set([...(p.manual || []), "stop"])]; }

function fileTo(n, stopId) { const p = e.photos[n]; if (!p || !stopId) return; p.stop = stopId; byHand(p); delete p.at; changed(); render(); }

let searchTimer;
function searchPlaces(input) {
  const which = input.dataset.search, box = $("editor-body").querySelector(`[data-results="${which}"]`);
  clearTimeout(searchTimer);
  const q = input.value.trim();
  if (q.length < 3) { box.hidden = true; return; }
  const xy = coords(q);
  searchTimer = setTimeout(async () => {
    let list = [];
    if (!xy) try { list = await TM.searchPlaces(q); } catch { box.hidden = false; box.innerHTML = '<p class="tm-hint">Place search isn\'t available right now.</p>'; return; }
    if (xy) list = [{ ...xy, name: "", sub: "Use these coordinates, then name the point", xy: true }];
    box.hidden = !list.length;
    box.innerHTML = list.map((r, i) => `<button data-i="${i}"><span>${esc(r.xy ? `${r.lat.toFixed(5)}, ${r.lng.toFixed(5)}` : r.name)}</span><span class="ui-secondary">${esc(r.sub)}</span></button>`).join("");
    box.onclick = (ev) => {
      const b = ev.target.closest("button"); if (!b) return;
      const r = list[+b.dataset.i];
      if (r.xy) { nameIt(which, r.lat, r.lng); return; }
      usePoint(which, r);
    };
  }, xy ? 0 : 300);
}

// Coordinates in most forms people paste: "-33.8568, 151.2153", "33.8568° S, 151.2153° E", or a map link with
// "@lat,lng" or "q=lat,lng" in it. Returns { lat, lng } or null.
function coords(text) {
  const s = String(text).trim();
  const link = s.match(/[@=](-?\d{1,2}(?:\.\d+)?),\s*(-?\d{1,3}(?:\.\d+)?)/);
  const m = link || s.match(/^(-?\d{1,2}(?:\.\d+)?)\s*°?\s*([NS])?\s*[,\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*°?\s*([EW])?$/i);
  if (!m) return null;
  let lat = +m[1], lng = link ? +m[2] : +m[3];
  if (!link && /s/i.test(m[2] || "")) lat = -Math.abs(lat);
  if (!link && /w/i.test(m[4] || "")) lng = -Math.abs(lng);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

// A point picked on the map or typed as coordinates gets a name (or a short description) before it is used.
function nameIt(which, lat, lng) {
  stopPicking();
  e.naming = { which, lat: +lat.toFixed(5), lng: +lng.toFixed(5) };
  e.msg = "";
  render();
  setTimeout(() => $("editor-body").querySelector("[data-naming]")?.focus(), 30);
  showPin(lat, lng);
}
function namingRow(which) {
  if (e.naming?.which !== which) return "";
  return `<li class="tm-naming"><span class="tm-naming-at">📍 ${e.naming.lat.toFixed(4)}, ${e.naming.lng.toFixed(4)}</span>
    <input class="tm-search" data-naming placeholder="Name it, or describe it: lunch by the river" aria-label="Name for this point">
    <button class="ui-button ui-button--primary tm-pill-btn" data-name-ok>Add</button><button class="ui-button ui-button--text" data-name-cancel>Cancel</button></li>`;
}
function pickButton(which) {
  return `<button class="tm-add-pill tm-pick" data-pick="${which}" aria-pressed="${e.picking === which}">${e.picking === which ? "Click the map…" : "Pick on map"}</button>`;
}

// Pick on map: the preview map grows, the cursor becomes a crosshair, and one click drops the pin.
let pickHandler = null;
function startPicking(which) {
  stopPicking();
  e.picking = which;
  document.body.classList.add("tm-picking");
  document.body.classList.remove("tm-editing-nomap");
  setTimeout(() => TM.map.invalidateSize(), 320);
  pickHandler = (ev) => { const w = e.picking; if (w === "move") { moveOpenStop(ev.latlng); return; } if (w === "photos") { pinPhotos(ev.latlng); return; } nameIt(w, ev.latlng.lat, ev.latlng.lng); };
  TM.map.once("click", pickHandler);
  e.msg = which === "move" ? "Click the map where this stop really is." : which === "photos" ? "Click the map where these photos were taken." : "Click the map to drop a pin, then name it.";
  render();
}
function stopPicking() {
  if (pickHandler) TM.map.off("click", pickHandler);
  pickHandler = null;
  if (!e?.picking) return;
  e.picking = null;
  document.body.classList.remove("tm-picking");
  setTimeout(() => TM.map.invalidateSize(), 320);
}
// Pins the ticked photos where the map was clicked, exactly: viewers get them rounded by the trip's setting.
function pinPhotos(ll) {
  stopPicking();
  const dp = 5;
  for (const p of e.sel || []) { p.lat = +ll.lat.toFixed(dp); p.lng = +ll.lng.toFixed(dp); }
  e.msg = `${e.sel.size} ${e.sel.size === 1 ? "photo" : "photos"} pinned. They show on the map where you clicked.`;
  showPin(ll.lat, ll.lng);
  changed(); render();
}
function moveOpenStop(ll) {
  stopPicking();
  const s = e.trip.stops[e.open];
  if (!s) return;
  s.lat = +ll.lat.toFixed(4); s.lng = +ll.lng.toFixed(4);
  e.msg = `${s.name} moved. Its routes are worked out again when you save.`;
  changed(); render();
}
function showPin(lat, lng) {
  setTimeout(() => {
    const L = window.L;
    L.marker([lat, lng], { icon: L.divIcon({ className: "", html: '<div class="tm-place-mark tm-new-pin"></div>', iconSize: [16, 16], iconAnchor: [8, 8] }), interactive: false }).addTo(TM.guideLayer);
    TM.map.panTo([lat, lng], { animate: true });
  }, 60);
}

// Uses a place from the search, or a named pin, for whichever field asked for it.
function usePoint(which, r) {
  const t = e.trip;
  e.pending = null; e.msg = ""; e.naming = null;
  setTimeout(() => TM.map.flyTo([r.lat, r.lng], Math.min(Math.max(TM.map.getZoom(), 5), 10), { duration: 0.8 }), 50);
  {
      if (which === "stop") addStop(r);
      else if (which === "wp") {
        const s = t.stops[e.open], taken = new Set([...(s.places || []), ...(s.arrive.waypoints || [])].map((q) => q.id));
        let id = slugOf(r.name), k = 2; while (taken.has(id)) id = `${slugOf(r.name)}-${k++}`;
        (s.arrive.waypoints ||= []).push({ id, name: r.name, lat: +r.lat.toFixed(4), lng: +r.lng.toFixed(4) });
      }
      else if (which === "place") {
        const s = t.stops[e.open], taken = new Set([...(s.places || []), ...(s.arrive?.waypoints || [])].map((q) => q.id));
        let id = slugOf(r.name), k = 2; while (taken.has(id)) id = `${slugOf(r.name)}-${k++}`;
        (s.places ||= []).push({ id, name: r.name, lat: +r.lat.toFixed(4), lng: +r.lng.toFixed(4) });
      }
      else { const point = { name: r.name, lat: +r.lat.toFixed(4), lng: +r.lng.toFixed(4) }; t[which] = which === "end" ? { ...point, arrive: t.end?.arrive || { by: "flight" } } : point; if (which === "start" && t.stops[0] && !t.stops[0].arrive) t.stops[0].arrive = { by: "flight" }; }
      changed(); render();
  }
}

// The preview map shows what isn't saved yet: the start and end points (dashed to the first and last stop), stops
// added here, and waypoints. The rest of the map is the saved trip.
function drawPreview() {
  const L = window.L, layer = TM.guideLayer, t = e.trip;
  layer.clearLayers();
  const accent = getComputedStyle(document.documentElement).getPropertyValue("--ui-accent").trim();
  const mark = (p, cls, label) => L.marker([p.lat, p.lng], { icon: L.divIcon({ className: "", html: cls, iconSize: [16, 16], iconAnchor: [8, 8] }) }).bindTooltip(esc(label), { className: "tm-tip", direction: "top", offset: [0, -8], permanent: true }).addTo(layer);
  const dash = (a, b) => L.polyline([[a.lat, a.lng], [b.lat, b.lng]], { color: accent, weight: 2.5, opacity: 0.8, dashArray: "2 8", interactive: false }).addTo(layer);
  if (t.start) { mark(t.start, '<div class="tm-start-mark"></div>', `Start: ${t.start.name}`); if (t.stops[0]) dash(t.start, t.stops[0]); }
  if (t.end) { mark(t.end, '<div class="tm-start-mark"></div>', `End: ${t.end.name}`); if (t.stops.length) dash(t.stops[t.stops.length - 1], t.end); }
  const saved = new Set((TM.current().trip?.stops || []).map((s) => s.id));
  t.stops.forEach((s, i) => { if (!saved.has(s.id)) mark(s, '<div class="tm-place-mark"></div>', `New stop ${i + 1}: ${s.name}`); });
  for (const w of t.stops[e.open]?.arrive?.waypoints || []) mark(w, '<div class="tm-place-mark"></div>', w.name);
}

// The stops list. The stop being edited comes out of the list as its own card, with a large title, so it's plain
// which one is open; the rows before and after it stay as two quiet groups. Rows hold no buttons
// (TASTE.md): drag a row by its handle to reorder, or use Move earlier and later on the open stop.
function stopsList() {
  const t = e.trip;
  const row = (s, i) => `<li class="tm-stop-row" draggable="true" data-stop-drag="${i}" data-drop="${esc(s.id)}"><span class="tm-handle" aria-hidden="true" title="Drag to reorder">⋮⋮</span><button class="ui-row" data-open="${i}"><span class="ui-row-main"><span class="ui-row-title">${i + 1}. ${esc(s.name)}</span><span class="ui-row-meta">${[...new Set((s.arrive?.legs || (s.arrive ? [s.arrive] : [])).map((l) => NAME[l.by] || "Other"))].join(" and ")}</span></span><span class="tm-pill">Edit</span></button></li>`;
  const group = (from, to) => (to > from ? `<ul class="ui-group">${t.stops.slice(from, to).map((s, k) => row(s, from + k)).join("")}</ul>` : "");
  if (e.open < 0) return group(0, t.stops.length);
  return `${group(0, e.open)}<ul class="ui-group tm-open-stop">${stopEditor(t.stops[e.open], e.open)}</ul>${group(e.open + 1, t.stops.length)}`;
}

function render() {
  if (!e) return;
  requestAnimationFrame(() => e && drawPreview());
  $("editor-cancel").textContent = e.dirty ? "Cancel" : "Done";
  const t = e.trip, mine = e.manage; // any Trip admin (whoever made it counts as one) may delete the trip
  // The trip hero choices: the chosen one first, then the best-scoring photos (scripts/score.mjs), not the trip's order.
  const heroes = all().slice().sort((a, b) => (b.src === t.hero) - (a.src === t.hero) || Likeness.leadRank(b) - Likeness.leadRank(a));
  const nPhotos = entries().length;
  const tabs = `<div class="ui-segmented tm-editor-tabs" role="tablist"><button role="tab" data-view="trip" aria-selected="${e.view !== "photos"}" aria-pressed="${e.view !== "photos"}">Trip</button><button role="tab" data-view="photos" aria-selected="${e.view === "photos"}" aria-pressed="${e.view === "photos"}">Photos <span class="tm-chip-n">${nPhotos}</span></button></div>`;
  if (e.view === "photos") { $("editor-body").innerHTML = `${tabs}${e.msg ? `<p class="tm-hint tm-msg" role="status">${esc(e.msg)}</p>` : ""}${photosView()}`; return; }
  $("editor-body").innerHTML = `
    ${tabs}
    ${e.msg ? `<p class="tm-hint tm-msg" role="status">${esc(e.msg)}</p>` : ""}
    ${e.busy ? `<p class="tm-hint" role="status">${esc(e.busy)}</p><progress class="tm-busy"></progress>` : ""}
    <section class="ui-section"><h3 class="ui-section-label">Trip</h3><div class="ui-group tm-fields">
      ${field("Title", "title", t.title)}${field("Short name", "tshort", t.short || "", ' placeholder="For the trip switcher"')}${field("Subtitle", "subtitle", t.subtitle || "")}</div>
      ${/\b(?:19|20)\d{2}\b/.test(t.title || "") ? `<p class="tm-hint">The trip's year is shown before its name, as ${esc(tripName(t))}, so the title doesn't need it.</p>` : ""}
      <h4 class="tm-sub">Introduction <span class="ui-secondary">shown on the trip's overview</span></h4><div class="ui-group"><textarea class="tm-prose-input" data-k="intro" rows="3" placeholder="A sentence or two about the trip" aria-label="Introduction">${esc(t.intro || "")}</textarea></div>
      ${overviewEditor(t)}
      ${heroes.length ? `<p class="tm-hint">The trip's hero photo (${t.hero ? "chosen" : "picked automatically"}), shown on its overview. Best photos first. Each stop has its own, chosen in the stop below.</p>
      <div class="tm-hero-row">${heroes.slice(0, 60).map((p) => `<button class="tm-hero-pick${t.hero === p.src ? " on" : ""}" data-trip-hero="${esc(p.src)}" aria-pressed="${t.hero === p.src}" aria-label="Make this the trip's hero photo"><img src="${esc(p.thumb || p.src)}" alt="" loading="lazy"></button>`).join("")}</div>` : ""}
    </section>
    <section class="ui-section"><h3 class="ui-section-label">Start and end</h3>${endsRows()}</section>
    <section class="ui-section"><h3 class="ui-section-label">Add a stop</h3><ul class="ui-group tm-add-group">${addStopRow()}</ul><p class="tm-hint">Search for the place, choose where it goes in the trip, then pick it from the list.</p></section>
    <section class="ui-section"><h3 class="ui-section-label">Stops, in order</h3>${stopsList()}
      </section>
    ${unfiled().length ? `<section class="ui-section"><div class="ui-group"><button class="ui-row" data-view="photos" data-filter-unfiled><span class="ui-row-main"><span class="ui-row-title">${unfiled().length} unfiled ${unfiled().length === 1 ? "photo" : "photos"}</span><span class="ui-row-meta">Link them to stops and places in Photos</span></span><span class="ui-row-trail">Open</span></button></div></section>` : ""}
    ${e.manage ? `<section class="ui-section"><h3 class="ui-section-label">People</h3><div class="ui-group"><a class="ui-row" href="trip/${encodeURIComponent(t.id)}/people"><span class="ui-row-main"><span class="ui-row-title">Viewers, collaborators and trip admins</span><span class="ui-row-meta">Choose who can see and edit this trip</span></span><span class="tm-pill">Open</span></a></div></section>` : ""}
    ${e.manage ? cleanupSection(t) : ""}
    ${e.manage ? bestSection(t) : ""}
    ${e.manage ? `<section class="ui-section"><h3 class="ui-section-label">Photo locations</h3><div class="ui-group">${locationPicker(photoLocationOf(t))}</div><p class="tm-hint">${LOCATION_HINT}</p></section>` : ""}
    <section class="ui-section"><h3 class="ui-section-label">Sections each stop is written under</h3>${sectionsEditor(t.sections)}</section>
    <section class="ui-section"><h3 class="ui-section-label">Route lines</h3><div class="ui-group">
      <div class="ui-row tm-loc"><span class="ui-segmented tm-kind" role="group" aria-label="How roads and rail are drawn">${[["solid", "Solid"], ["dashed", "Dashed"], ["dotted", "Dotted"]].map(([v, l]) => `<button data-line-style="${v}" aria-pressed="${(t.lines?.style || "solid") === v}">${l}</button>`).join("")}</span></div>
      <div class="ui-row"><span class="tm-colours"><label><input type="color" data-line-colour="travelled" value="${esc(t.lines?.travelled || getComputedStyle(document.documentElement).getPropertyValue("--ui-accent").trim())}"> Travelled so far</label><label><input type="color" data-line-colour="ahead" value="${esc(t.lines?.ahead || "#8e8e93")}"> Still to come</label>${t.lines ? `<button class="ui-button ui-button--text" data-line-reset>Reset</button>` : ""}</span></div></div>
      <p class="tm-hint">Flights, ferries and boats always show as dots.</p></section>
    ${modesUsed().length ? `<section class="ui-section"><h3 class="ui-section-label">Vehicles</h3><ul class="ui-group">${modesUsed().map(vehicleRow).join("")}</ul></section>` : ""}
    ${mine ? exportSection() : ""}
    ${mine ? dangerZone(t) : ""}`;
}

function changed() { e.dirty = true; e.leaving = false; $("editor-cancel").textContent = "Cancel"; }

$("editor-body").addEventListener("input", (ev) => {
  // The similarity slider regroups as it moves, without redrawing the slider itself.
  if (ev.target.dataset?.simMin !== undefined) {
    e.simMin = +ev.target.value; e.simUndo = null;
    ev.target.nextElementSibling.textContent = `${e.simMin}%`;
    const tmp = document.createElement("div");
    tmp.innerHTML = photosView();
    const body = tmp.querySelector("#sim-body");
    if (body) $("sim-body")?.replaceWith(body);
    return;
  }
  if (ev.target.dataset?.peopleMin !== undefined) { const k = +ev.target.value; ev.target.nextElementSibling.textContent = `${k} ${k === 1 ? "photo" : "photos"}`; return; }
  if (ev.target.dataset?.deleteName !== undefined) { const b = $("editor-body").querySelector(".tm-danger-confirm [data-delete]"); if (b) b.disabled = ev.target.value.trim() !== e.trip.title.trim(); return; }
  const el = ev.target, t = e.trip, s = t.stops[e.open];
  const k = el.dataset.k;
  if (el.dataset.search) return searchPlaces(el);
  if (k === "title") t.title = el.value;
  else if (k === "tshort") el.value ? (t.short = el.value) : delete t.short;
  else if (k === "subtitle") t.subtitle = el.value;
  else if (k === "intro") el.value.trim() ? (t.intro = el.value) : delete t.intro;
  else if (el.dataset.ovTitle !== undefined) t.overview[+el.dataset.ovTitle].title = el.value;
  else if (el.dataset.ovText !== undefined) t.overview[+el.dataset.ovText].text = el.value;
  else if (el.dataset.ovItem !== undefined) { const [n, k] = el.dataset.ovItem.split(":").map(Number); t.overview[n].items[k] = el.value; }
  else if (k?.startsWith("name:")) s.name = el.value;
  else if (k?.startsWith("short:")) el.value ? (s.short = el.value) : delete s.short;
  else if (el.dataset.item) { const [id, n] = el.dataset.item.split(":"), list = s.sections[id], x = list[+n]; list[+n] = typeof x === "object" ? { ...x, text: el.value } : el.value; }
  else if (el.dataset.prose) { s.sections = { ...s.sections, [el.dataset.prose]: el.value }; if (!el.value.trim()) delete s.sections[el.dataset.prose]; }
  else if (el.dataset.secTitle !== undefined) { sectionsChange(t.sections, el.dataset, el.value); }
  else if (el.dataset.lineColour) { t.lines = { ...t.lines, [el.dataset.lineColour]: el.value }; }
  else if (el.dataset.vColour) {
    const [mode, n] = el.dataset.vColour.split(":"), cur = vehicleFor(mode, t.vehicles?.[mode]);
    const colours = [...cur.colours]; colours[+n] = el.value;
    t.vehicles = { ...t.vehicles, [mode]: { design: cur.id, colours } };
    el.closest(".tm-vpick").querySelector(".tm-vopt.on .tm-veh").style.setProperty(`--c${+n + 1}`, el.value);
  } else return;
  changed();
});

$("editor-body").addEventListener("change", (ev) => {
  if (ev.target.dataset?.exportOpt && e) { const id = ev.target.dataset.exportOpt; ev.target.checked ? e.want.add(id) : e.want.delete(id); render(); return; }
  if (ev.target.dataset?.cu !== undefined && e) { cleanupEdit(ev.target); return; }
  const el = ev.target, s = e.trip.stops[e.open];
  if (el.dataset.file !== undefined) return fileTo(+el.dataset.file, el.value);
  if ("bulkStop" in el.dataset && el.value) {
    const picked = e.shown.filter((x) => e.sel.has(x.p)).map((x) => x.p);
    for (const p of picked) { const k = e.shown.findIndex((x) => x.p === p); if (k >= 0) { linkPhoto(k, el.value === "-" ? "" : el.value); entriesRefresh(); } }
    e.msg = `${picked.length} ${picked.length === 1 ? "photo" : "photos"} moved.`; e.sel = new Set(); changed(); return render();
  }
  if (el.dataset.peopleMin !== undefined) { e.peopleMin = +el.value; render(); return; }
  if (el.dataset.personName !== undefined) {
    const id = el.dataset.personName, name = el.value.trim().slice(0, 60);
    // A name someone else here already has: the same person, or someone else who needs a name of their own.
    const same = (a) => !!a && a.trim().toLocaleLowerCase() === name.toLocaleLowerCase();
    const other = name && peopleOf().find((y) => y.id !== id && !y.dismissed && same(y.name));
    if (other) { e.clash = { id, name, shown: other.name, other: other.id, apart: e.clash?.id === id && e.clash.apart }; render(); return; }
    e.clash = null;
    faceEdit((x) => { if (name) { x.names[id] = name; x.dismissed = x.dismissed.filter((y) => y !== id); } else delete x.names[id]; });
    return;
  }
  if (el.dataset.personMerge && el.value) {
    const from = el.dataset.personMerge, into = el.value, a = personName(personById(from)), b = personName(personById(into));
    faceEdit((x) => {
      x.merged[from] = into;
      // The name they were given carries over when the other person has none.
      if (x.names[from] && !x.names[into] && !personById(into)?.name) x.names[into] = x.names[from];
    }, () => { e.filter = `person:${into}`; e.msg = `${a} and ${b} are now one person.`; });
    return;
  }
  if ("bulkPerson" in el.dataset && el.value) {
    const picked = e.shown.filter((x) => e.sel.has(x.p)).map((x) => x.p), n = picked.length;
    const id = el.value === "+" ? nextPersonId() : el.value;
    e.sel = new Set();
    if (el.value === "+") {
      faceEdit((x) => { x.made.push(id); for (const p of picked) x.add[p.src] = [...new Set([...(x.add[p.src] || []), id])]; }, () => { e.filter = `person:${id}`; });
      setTimeout(() => $("editor-body").querySelector(`[data-person-name="${id}"]`)?.focus(), 400);
    } else tagPeople(picked, id, true).then(() => { e.msg = `${personName(personById(id))} tagged in ${n} ${n === 1 ? "photo" : "photos"}.`; render(); });
    return;
  }
  if ("bulkAt" in el.dataset && el.value) {
    for (const x of e.shown) if (e.sel.has(x.p)) el.value === "-" ? delete x.p.at : (x.p.at = el.value);
    changed(); return render();
  }
  if ("after" in el.dataset) { e.after = +el.value; return; }
  if ("endBy" in el.dataset) { e.trip.end.arrive = { by: el.value }; changed(); return; }
  if (el.dataset.by) {
    if (s.arrive.legs) s.arrive.legs[+el.dataset.by].by = el.value; else s.arrive.by = el.value;
  } else if (el.dataset.sideBy) s.sideTrips[+el.dataset.sideBy].by = el.value;
  else if (el.dataset.sideOk) { const x = s.sideTrips[+el.dataset.sideOk]; el.checked ? delete x.guess : (x.guess = true); }
  else if ("layover" in el.dataset) el.checked ? (s.layover = true) : delete s.layover;
  else if (el.dataset.sideShow) { const x = s.sideTrips[+el.dataset.sideShow]; el.checked ? delete x.hidden : (x.hidden = true); }
  else if (el.dataset.pin) { const { p } = photosOf(s)[+el.dataset.pin]; el.value ? (p.at = el.value) : delete p.at; }
  else if ("addSide" in el.dataset && el.value) (s.sideTrips ||= []).push({ to: el.value, by: "campervan" });
  else if (el.dataset.move) {
    const { p, own } = photosOf(s)[+el.dataset.move];
    if (own !== undefined) { s.photos.splice(own, 1); if (!s.photos.length) delete s.photos; const to = e.trip.stops.find((x) => x.id === el.value); const { at, ...rest } = p; (to.photos ||= []).push(rest); }
    else { p.stop = el.value; byHand(p); delete p.at; }
    if (s.hero === p.src) delete s.hero;
  } else return;
  changed();
  render();
});

$("editor-body").addEventListener("keydown", (ev) => {
  if (ev.target.dataset?.naming !== undefined && ev.key === "Enter") { ev.preventDefault(); $("editor-body").querySelector("[data-name-ok]")?.click(); }
  else if (ev.key === "Escape" && (e?.picking || e?.naming)) { ev.preventDefault(); stopPicking(); e.naming = null; e.msg = ""; render(); }
});
$("editor-body").addEventListener("click", async (ev) => {
  const b = ev.target.closest("button");
  if (!b) return;
  const d = b.dataset, t = e.trip, i = e.open, s = t.stops[i];
  if ("toPhotos" in d) return toPhotos();
  if ("closeStop" in d) { e.open = -1; render(); return; }
  if (d.bestWho) { bestChange((set) => { set.who = set.who.includes(d.bestWho) ? set.who.filter((x) => x !== d.bestWho) : [...set.who, d.bestWho]; }); render(); return; }
  if ("cuKeep" in d) { cleanupEdit(b); return; }
  if ("cuOwn" in d) { d.cuOwn === "1" ? Cleanup.useOwn(t, TM.cleanupSite()) : Cleanup.useSite(t); e.peopleMin = e.simMin = undefined; rebest(); changed(); render(); return; }
  if ("enter" in d) { b.previousElementSibling?.blur(); return; }
  if ("deleteCancel" in d) { e.sure = false; render(); return; }
  if (d.pick) { if (e.picking === d.pick) { stopPicking(); e.msg = ""; render(); } else startPicking(d.pick); return; }
  if ("nameOk" in d) { const n = $("editor-body").querySelector("[data-naming]")?.value.trim(); if (!n) { $("editor-body").querySelector("[data-naming]")?.focus(); return; } usePoint(e.naming.which, { name: n, lat: e.naming.lat, lng: e.naming.lng }); return; }
  if ("nameCancel" in d) { e.naming = null; render(); return; }
  if (d.ovAddItem !== undefined) { const sec = t.overview[+d.ovAddItem]; (sec.items ||= []).push(""); changed(); render(); $("editor-body").querySelector(`[data-ov-item="${d.ovAddItem}:${sec.items.length - 1}"]`)?.focus(); return; }
  if (d.ovDelItem !== undefined) { const [n, k] = d.ovDelItem.split(":").map(Number); t.overview[n].items.splice(k, 1); changed(); render(); return; }
  if (d.ovKind) { const [n, kind] = d.ovKind.split(":"), sec = t.overview[+n]; if (sec.kind !== kind) { if (kind === "prose") { sec.text = (sec.items || []).filter(Boolean).join("\n\n"); delete sec.items; } else { sec.items = (sec.text || "").split(/\n\s*\n|\n/).map((x) => x.trim()).filter(Boolean); delete sec.text; } sec.kind = kind; changed(); render(); } return; }
  if (d.ovUp !== undefined) { const n = +d.ovUp; [t.overview[n - 1], t.overview[n]] = [t.overview[n], t.overview[n - 1]]; changed(); render(); return; }
  if (d.ovDel !== undefined) { t.overview.splice(+d.ovDel, 1); changed(); render(); return; }
  if ("ovAdd" in d) { t.overview.push({ id: "", title: "New section", kind: "list", items: [] }); changed(); render(); const ins = $("editor-body").querySelectorAll("[data-ov-title]"); ins[ins.length - 1]?.select(); return; }
  if (d.shift) { const [n, dir] = d.shift.split(":").map(Number); e.open = -1; moveStop(n, n + dir); return; }
  if (d.view) { e.view = d.view; if ("filterUnfiled" in d) e.filter = "unfiled"; render(); $("editor-body").scrollTop = 0; return; }
  if (d.personDismiss) { const id = d.personDismiss; faceEdit((x) => { x.dismissed = [...new Set([...x.dismissed, id])]; }); return; }
  if (d.personBack) { const id = d.personBack; e.showDismissed = true; faceEdit((x) => { x.dismissed = x.dismissed.filter((y) => y !== id); }); return; }
  if (d.clash && e.clash) {
    const c = e.clash;
    if (d.clash === "cancel") { e.clash = null; render(); return; }
    if (d.clash === "same") {
      const a = personName(personById(c.id));
      e.clash = null;
      faceEdit((x) => { x.merged[c.id] = c.other; delete x.names[c.id]; }, () => { e.filter = `person:${c.other}`; e.msg = `${a} and ${c.name} are now one person.`; });
      return;
    }
    c.apart = true; render();
    const box = $("editor-body").querySelector(`[data-person-name="${CSS.escape(c.id)}"]`);
    if (box) { box.value = `${c.shown || c.name} `; box.focus(); box.setSelectionRange(box.value.length, box.value.length); box.dispatchEvent(new Event("input", { bubbles: true })); }
    return;
  }
  if (d.person) { e.clash = null; e.filter = `person:${d.person}`; e.sel = new Set(); render(); $("editor-body").scrollTop = 0; return; }
  if ("personAdd" in d) {
    const id = nextPersonId();
    faceEdit((x) => { x.made.push(id); }, () => { e.filter = `person:${id}`; e.sel = new Set(); });
    setTimeout(() => $("editor-body").querySelector(`[data-person-name="${id}"]`)?.focus(), 400);
    return;
  }
  if ("bulkNot" in d) {
    const id = e.filter.slice(7), picked = [...e.sel], n = picked.length;
    e.sel = new Set();
    tagPeople(picked, id, false).then(() => { e.msg = `${personName(personById(id))} taken out of ${n} ${n === 1 ? "photo" : "photos"}.`; render(); });
    return;
  }
  if (d.bFilter) { e.filter = d.bFilter; e.sel = new Set(); e.reorderWarn = ""; e.simUndo = null; render(); return; }
  if (d.simKeep) { const [n, keep] = d.simKeep.split(":").map(Number); keepBestOf([similarGroups(entries())[n]].filter(Boolean), keep); return; }
  if ("simAll" in d) { keepBestOf(similarGroups(entries()), 1); return; }
  if ("simUndo" in d) { for (const p of e.simUndo?.hid || []) delete p.hidden; e.simUndo = null; changed(); render(); return; }
  if (d.bSel !== undefined) {
    const k = +d.bSel, p = e.shown[k].p;
    if (ev.shiftKey && e.lastSel != null) { const [a, z] = [Math.min(e.lastSel, k), Math.max(e.lastSel, k)]; for (let n = a; n <= z; n++) e.sel.add(e.shown[n].p); }
    else e.sel.has(p) ? e.sel.delete(p) : e.sel.add(p);
    e.lastSel = k; render(); return;
  }
  // While some photos are ticked, a tap on a photo ticks it too (shift for a range), rather than opening it.
  if (d.bTwin !== undefined) { openTwin(+d.bTwin); return; }
  if (d.bOpen !== undefined) { if (e.sel?.size) { const t = $("editor-body").querySelector(`[data-b-sel="${d.bOpen}"]`); t?.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: ev.shiftKey })); return; } openPhoto(+d.bOpen); return; }
  if ("bAll" in d) { e.sel = e.sel.size === e.shown.length ? new Set() : new Set(e.shown.map((x) => x.p)); render(); return; }
  if ("bUndo" in d) { const u = e.undoOrder; if (u) { u.before ? (u.s.photoOrder = u.before) : delete u.s.photoOrder; } e.reorderWarn = ""; e.undoOrder = null; render(); return; }
  if ("bKeep" in d) { e.reorderWarn = ""; e.undoOrder = null; render(); return; }
  if (d.book) { const [k, v] = d.book.split(":"); e.book[k] = v; localStorage.setItem("tm-book", JSON.stringify(e.book)); render(); return; }
  if ("bulkClear" in d) { e.sel = new Set(); render(); return; }
  if ("bulkRotate" in d) { for (const p of e.sel) turn(p); render(); return; }
  if ("bulkHide" in d) {
    const n = e.sel.size;
    for (const p of e.sel) hide(p, d.bulkHide === "1");
    e.msg = d.bulkHide === "1" ? `${n} ${n === 1 ? "photo" : "photos"} hidden from viewers and shared links. Collaborators and trip admins still see ${n === 1 ? "it" : "them"} here.` : `${n} ${n === 1 ? "photo" : "photos"} shown again.`;
    render(); return;
  }
  if (d.bulkHero) {
    const [x] = e.shown.filter((y) => e.sel.has(y.p));
    if (x?.s) { if (d.bulkHero === "stop") x.s.hero = x.p.src; else { const q = spotsOf(x.s).find((y) => y.id === x.p.at); if (q) q.hero = x.p.src; } changed(); render(); }
    return;
  }
  if (d.open) { e.open = +d.open; render(); $("editor-body").querySelector(".tm-edit")?.scrollIntoView({ block: "start" }); TM.go?.(+d.open); return; }
  if (d.addItem) { s.sections = { ...s.sections }; (s.sections[d.addItem] = Array.isArray(s.sections[d.addItem]) ? s.sections[d.addItem] : []).push(""); }
  else if (d.delItem) { const [id, n] = d.delItem.split(":"); s.sections[id].splice(+n, 1); if (!s.sections[id].length) delete s.sections[id]; }
  else if (d.photoLocation) t.photoLocation = d.photoLocation;
  else if (d.wpSide) { const [n, v] = d.wpSide.split(":"); const x = s.arrive.waypoints[+n]; v === "1" ? (x.side = true) : delete x.side; }
  else if (d.wpDel) { const id = s.arrive.waypoints[+d.wpDel].id; s.arrive.waypoints.splice(+d.wpDel, 1); if (!s.arrive.waypoints.length) delete s.arrive.waypoints; for (const p of all()) if (p.at === id) delete p.at; }
  else if (d.spotHero) { const spot = [...(s.places || []), ...(s.arrive?.waypoints || [])].find((q) => q.id === d.spotHero); if (spot) spot.hero === d.src ? delete spot.hero : (spot.hero = d.src); }
  else if (d.lineStyle) t.lines = { ...t.lines, style: d.lineStyle };
  else if ("lineReset" in d) delete t.lines;
  else if (d.endKind) {
    const [which, kind] = d.endKind.split(":");
    if (kind === "stop") { if (e.pending === which) e.pending = null; delete t[which]; if (which === "start" && t.stops[0]) delete t.stops[0].arrive; }
    else if (!t[which]) { e.msg = `Search for the ${which === "start" ? "departure" : "arrival"} point below.`; e.pending = which; render(); $("editor-body").querySelector(`[data-search="${which}"]`)?.focus(); return; }
  }
  else if (sectionsChange(t.sections, d)) {
    // A section that changed between prose and list carries its words across in the new shape.
    if (d.secKind) { const sec = t.sections[+d.secKind.split(":")[0]]; for (const x of t.stops) if (x.sections?.[sec.id] !== undefined) x.sections[sec.id] = sectionText(x, sec); }
  }
  else if (d.sideConfirm) { const x = s.sideTrips[+d.sideConfirm]; delete x.guess; const p = (s.places || []).find((q) => q.id === x.to); if (p) delete p.guess; }
  else if (d.delSide) { s.sideTrips.splice(+d.delSide, 1); if (!s.sideTrips.length) delete s.sideTrips; }
  else if (d.hero) s.hero === d.hero ? delete s.hero : (s.hero = d.hero);
  else if (d.tripHero) t.hero === d.tripHero ? delete t.hero : (t.hero = d.tripHero);
  else if ("up" in d || "down" in d) { const j = i + ("up" in d ? -1 : 1); [t.stops[i], t.stops[j]] = [t.stops[j], t.stops[i]]; e.open = j; }
  else if ("remove" in d) {
    // The stop's photos stay with the trip, waiting to be placed again.
    for (const p of e.photos) if (p.stop === s.id) delete p.stop;
    for (const p of s.photos || []) { const { at, ...rest } = p; e.photos.push(rest); }
    t.stops.splice(i, 1); e.open = -1;
  }
  else if (d.vDesign) { const cur = t.vehicles?.[d.vMode]; t.vehicles = { ...t.vehicles, [d.vMode]: { design: d.vDesign } }; if (cur?.design === d.vDesign) t.vehicles[d.vMode] = cur; }
  else if (d.vReset) { delete t.vehicles[d.vReset]; if (!Object.keys(t.vehicles).length) delete t.vehicles; }
  else if ("export" in d) {
    // On the site the zip streams from it as an ordinary download (worker/export.js): the browser's downloads list
    // has it, so leaving the page doesn't stop it. It's made from the saved trip.
    if (TM.me()) {
      const a = Object.assign(document.createElement("a"), { href: `api/trips/${encodeURIComponent(t.id)}/export?want=${[...e.want].join(",")}${e.want.has("print") ? `&book=${e.book.style}&size=${e.book.size}&orient=${e.book.orient}` : ""}` });
      document.body.append(a); a.click(); a.remove();
      e.msg = `Your export is downloading; your browser's downloads list shows how it's going, and you can leave this page.${e.dirty ? " It has the trip as last saved: save and export again to include your latest changes." : ""}`;
      return render();
    }
    // Without the site (the static preview) the zip is made in this page, so leaving it stops the export: the
    // browser asks first. Closing Edit trip or switching tabs is fine.
    const mine = e;
    const stay = (ev) => { ev.preventDefault(); ev.returnValue = ""; };
    addEventListener("beforeunload", stay);
    const step = (msg) => { mine.busy = msg; if (e === mine) render(); };
    try {
      const r = await TM.exportHere({ ...TM.current().trip, ...mine.trip }, mine.photos, mine.want, step);
      mine.busy = ""; mine.msg = `Export downloaded${r.photos ? ` with ${r.photos} photo files` : ""}.${r.missed ? ` ${r.missed} couldn't be fetched; the README in the zip lists them.` : ""}`;
    } catch { mine.busy = ""; mine.msg = "Couldn't make the export. Try again, or tick fewer things."; }
    removeEventListener("beforeunload", stay);
    if (e === mine) render();
    return;
  }
  else if ("delete" in d) {
    // Deleting a trip happens only here, in the danger zone, after typing its name (big deletes are
    // never offered to MCP clients).
    if (!e.sure) { e.sure = true; render(); $("editor-body").querySelector("[data-delete-name]")?.focus(); return; }
    if (($("editor-body").querySelector("[data-delete-name]")?.value || "").trim() !== t.title.trim()) return;
    e.busy = "Deleting…"; render();
    const r = await fetch(`api/trips/${t.id}`, { method: "DELETE" }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    if (!r?.ok) { e.busy = ""; e.sure = false; e.msg = `Couldn't delete: ${j.error || "the site didn't answer"}.`; return render(); }
    e.dirty = false; close(); TM.removeTrip?.(t.id);
    return;
  } else return;
  changed();
  render();
});

// Before saving: a new section takes an id from its name; a stop's words follow a section's kind (prose joins a
// list into paragraphs, a list splits prose into lines); words in removed sections and empty lines are dropped.
// The trip's overview sections. Older trips' topics become the first
// section when the editor opens. On save, empty sections are dropped and new ones get ids from their titles.
function overviewEditor(t) {
  if (!Array.isArray(t.overview)) { t.overview = overviewOf(t).map((x) => ({ ...x })); delete t.topics; if (!t.overview.length) t.overview = [{ id: "running-jokes", title: "Running jokes", kind: "list", items: [] }]; }
  const n = t.overview.length;
  return `<h4 class="tm-sub">Sections <span class="ui-secondary">shown under the introduction: running jokes, the crew, lessons learned, anything</span></h4>
    <div class="tm-ov">${t.overview.map((sec, i) => `<div class="tm-ov-sec">
      <div class="tm-section-row"><span class="tm-sec-n" aria-hidden="true">${i + 1}</span><input data-ov-title="${i}" value="${esc(sec.title)}" aria-label="Section ${i + 1} name">
        <span class="ui-segmented tm-kind" role="group" aria-label="Prose or list"><button data-ov-kind="${i}:prose" aria-pressed="${sec.kind === "prose"}">Prose</button><button data-ov-kind="${i}:list" aria-pressed="${sec.kind === "list"}">List</button></span>
        <button class="ui-button ui-button--icon tm-x" data-ov-up="${i}" aria-label="Move up"${i ? "" : " disabled"}>↑</button>
        <button class="ui-button ui-button--icon tm-x" data-ov-del="${i}" aria-label="Remove section">×</button></div>
      ${sec.kind === "prose" ? `<div class="ui-group"><textarea class="tm-prose-input" data-ov-text="${i}" rows="3" placeholder="Write as much or as little as you like" aria-label="${esc(sec.title)}">${esc(sec.text || "")}</textarea></div>`
        : `<ul class="ui-group tm-lines">${(sec.items || []).map((x, k) => `<li class="tm-line"><input data-ov-item="${i}:${k}" value="${esc(x)}" aria-label="${esc(sec.title)} ${k + 1}"><button class="ui-button ui-button--icon tm-x" data-ov-del-item="${i}:${k}" aria-label="Remove">×</button></li>`).join("")}<li class="tm-add-li"><button class="tm-add-pill" data-ov-add-item="${i}">+ Add a line</button></li></ul>`}
    </div>`).join("")}</div>
    <button class="tm-add-pill tm-ov-add" data-ov-add>+ Add a section</button>${n ? "" : ""}`;
}
function tidyOverview(t) {
  if (!Array.isArray(t.overview)) return;
  const ids = new Set();
  t.overview = t.overview.map((x) => (x.kind === "list" ? { ...x, items: (x.items || []).map((i) => i.trim()).filter(Boolean) } : { ...x, text: (x.text || "").trim() }))
    .filter((x) => (x.kind === "list" ? x.items.length : x.text));
  for (const x of t.overview) { let id = x.id || slugOf(x.title), k = 2; const base = id; while (ids.has(id)) id = `${base}-${k++}`; x.id = id; ids.add(id); }
  if (!t.overview.length) delete t.overview;
  delete t.topics;
}
// The danger zone: the trip's only delete, set apart at the bottom. Deleting asks for the trip's name first.
// Export: tick what you want and it downloads as one zip (scripts/export-files.mjs). The web page and the full
// backup are ticked to begin with.
function exportSection() {
  e.want ||= new Set(TM.EXPORTS.filter((x) => x[3]).map(([id]) => id));
  if (!e.book) { let saved = {}; try { saved = JSON.parse(localStorage.getItem("tm-book") || "{}"); } catch {} e.book = { style: "atlas", size: "A4", orient: "portrait", ...saved }; }
  return `<section class="ui-section"><h3 class="ui-section-label">Export</h3><div class="ui-group tm-export">
    ${TM.EXPORTS.map(([id, label, what]) => `<label class="ui-row tm-export-row"><input type="checkbox" data-export-opt="${id}"${e.want.has(id) ? " checked" : ""}>
      <span class="ui-row-main"><span class="ui-row-title">${esc(label)}</span><span class="ui-row-meta">${esc(what)}</span></span></label>`).join("")}
    </div>${e.want.has("print") && TM.me() ? bookOptions() : ""}<div class="tm-export-go"><button class="ui-button tm-pill" data-export${e.want.size && !e.busy ? "" : " disabled"}>Download export</button>
    <span class="tm-hint">${exportHint()}</span></div></section>`;
}
// The photo book's style, paper and orientation (worker/pdf.js), remembered on this device.
function bookOptions() {
  const b = e.book, seg = (k, opts, label) => `<span class="ui-segmented tm-kind" role="group" aria-label="${label}">${opts.map(([v, l]) => `<button data-book="${k}:${v}" aria-pressed="${b[k] === v}">${l}</button>`).join("")}</span>`;
  const style = TM.BOOK_STYLES.find(([id]) => id === b.style) || TM.BOOK_STYLES[0];
  return `<div class="ui-group tm-book"><div class="ui-row tm-book-row"><span class="ui-row-main"><span class="ui-row-title">Photo book style</span><span class="ui-row-meta">${esc(style[2])}</span></span></div>
    <div class="ui-row tm-book-row">${seg("style", TM.BOOK_STYLES.map(([id, l]) => [id, l]), "Photo book style")}</div>
    <div class="ui-row tm-book-row">${seg("size", [["A4", "A4"], ["A3", "A3"], ["A2", "A2"]], "Paper size")}${seg("orient", [["portrait", "Portrait"], ["landscape", "Landscape"]], "Orientation")}</div></div>`;
}
// The size, and how long it should take on a typical connection (about 2 MB a second), so a big one is no surprise.
function exportHint() {
  const mb = TM.exportSize(e.trip, e.photos, e.want);
  const size = mb < 1 ? "under 1 MB" : mb < 1000 ? `about ${Math.round(mb)} MB` : `about ${(mb / 1000).toFixed(1)} GB`;
  const secs = mb / 2;
  const time = secs < 20 ? "" : ` and takes about ${secs < 90 ? "a minute" : `${Math.round(secs / 60)} minutes`}${TM.me() ? "; it carries on in your downloads if you leave" : "; leaving the page stops it, but you can close Edit trip or switch tabs"}`;
  return `One zip, ${size}${time}. It works with no internet${e.want.has("photos") ? " and keeps exact photo locations, so share it with care" : ""}.${mb > 1500 && !TM.me() ? " That's large for a browser: untick one of the photo options, or do photos on a computer." : ""}`;
}
function dangerZone(t) {
  return `<section class="ui-section tm-danger"><h3 class="ui-section-label">Danger zone</h3><div class="ui-group tm-danger-card">
    <div class="tm-danger-row"><span class="ui-row-main"><span class="ui-row-title">Delete this trip</span>
      <span class="ui-row-meta">Removes the trip, its stops and stories for everyone it's shared with. Its photos are deleted after 3 days; until then a site admin can bring it back. Export it first if you want a copy.</span></span>
      ${e.sure ? "" : `<button class="ui-button tm-pill tm-danger-btn" data-delete>Delete trip…</button>`}</div>
    ${e.sure ? `<div class="tm-danger-confirm"><label for="tm-del-name">Type <strong>${esc(t.title)}</strong> to confirm</label>
      <input id="tm-del-name" class="tm-search" data-delete-name autocomplete="off" spellcheck="false">
      <span class="tm-danger-actions"><button class="ui-button ui-button--text" data-delete-cancel>Keep it</button><button class="ui-button tm-pill tm-danger-btn" data-delete disabled>Delete for good</button></span></div>` : ""}
  </div></section>`;
}
function tidySections(t) {
  const ids = new Set();
  for (const sec of t.sections) {
    const was = sec.id;
    if (/^new-section/.test(was)) { let id = slugOf(sec.title), k = 2; while (ids.has(id) || t.sections.some((x) => x !== sec && x.id === id)) id = `${slugOf(sec.title)}-${k++}`; sec.id = id; for (const s of t.stops) if (s.sections?.[was] !== undefined) { s.sections[id] = s.sections[was]; delete s.sections[was]; } }
    ids.add(sec.id);
  }
  for (const s of t.stops) {
    if (!s.sections) continue;
    const out = {};
    for (const sec of t.sections) {
      const v = sectionText(s, sec);
      if (sec.kind === "prose" ? v.trim() : v.some((x) => (typeof x === "string" ? x : x.text).trim())) out[sec.id] = sec.kind === "prose" ? v : v.filter((x) => (typeof x === "string" ? x : x.text).trim());
    }
    if (Object.keys(out).length) s.sections = out; else delete s.sections;
  }
}

async function save(andClose) {
  if (!e || e.busy) return;
  const t = e.trip;
  // The first stop starts where the trip starts, so a stop moved to the front keeps its arrival only if there is a start.
  tidySections(t);
  tidyOverview(t);
  e.busy = "Saving…"; e.msg = ""; render();
  const r = await fetch(`api/trips/${t.id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ trip: t, photos: e.photos }) }).catch(() => null);
  const j = r ? await r.json().catch(() => ({})) : {};
  e.busy = "";
  if (!r?.ok) { e.msg = `Couldn't save: ${j.error || "the site didn't answer"}.${j.problems ? " " + j.problems.join(" ") : ""}`; return render(); }
  // Saving keeps you in Edit trip; the map behind reloads with the saved trip and its new routes.
  const id = t.id, at = e.open;
  e.dirty = false; e.leaving = false; e.msg = "Saved.";
  await TM.reload(id, at);
  if (andClose === true) { close(); return; }
  mapPreview(true);
  render();
  setTimeout(() => { if (e?.msg === "Saved.") { e.msg = ""; render(); } }, 2500);
}

$("editor-cancel").addEventListener("click", close);
// Dragging an unfiled photo onto a stop files it there.
$("editor-body").addEventListener("dragstart", (ev) => {
  const f = ev.target.closest?.("[data-drag]"), r = ev.target.closest?.("[data-stop-drag]");
  if (f) { ev.dataTransfer.setData("text/x-photo", f.dataset.drag); ev.dataTransfer.effectAllowed = "move"; }
  else if (r) { ev.dataTransfer.setData("text/x-stop", r.dataset.stopDrag); ev.dataTransfer.effectAllowed = "move"; r.classList.add("tm-dragging"); }
});
$("editor-body").addEventListener("dragend", (ev) => ev.target.closest?.("[data-stop-drag]")?.classList.remove("tm-dragging"));
$("editor-body").addEventListener("dragover", (ev) => { const t = ev.target.closest?.("[data-drop]"); if (t && (ev.dataTransfer.types.includes("text/x-photo") || ev.dataTransfer.types.includes("text/x-stop"))) { ev.preventDefault(); t.classList.add("tm-drop-on"); } });
$("editor-body").addEventListener("dragleave", (ev) => ev.target.closest?.("[data-drop]")?.classList.remove("tm-drop-on"));
$("editor-body").addEventListener("drop", (ev) => {
  const t = ev.target.closest?.("[data-drop]");
  if (!t) return;
  t.classList.remove("tm-drop-on");
  const n = ev.dataTransfer.getData("text/x-photo"), from = ev.dataTransfer.getData("text/x-stop");
  if (from !== "") { ev.preventDefault(); e.open = -1; return moveStop(+from, e.trip.stops.findIndex((s) => s.id === t.dataset.drop)); }
  if (n !== "") { ev.preventDefault(); fileTo(+n, t.dataset.drop); }
});
// Reordering photos within a stop, in the Photos tab: drag one onto another to put it there.
$("editor-body").addEventListener("dragstart", (ev) => { const c = ev.target.closest?.("[data-b-drag]"); if (c) { ev.dataTransfer.setData("text/x-shot", c.dataset.bDrag); ev.dataTransfer.effectAllowed = "move"; c.classList.add("tm-dragging"); } });
$("editor-body").addEventListener("dragend", (ev) => ev.target.closest?.("[data-b-drag]")?.classList.remove("tm-dragging"));
$("editor-body").addEventListener("dragover", (ev) => { const c = ev.target.closest?.("[data-b-drag]"); if (c && ev.dataTransfer.types.includes("text/x-shot")) { ev.preventDefault(); $("editor-body").querySelectorAll(".tm-drop-before").forEach((x) => x !== c && x.classList.remove("tm-drop-before")); c.classList.add("tm-drop-before"); } });
$("editor-body").addEventListener("drop", (ev) => {
  const c = ev.target.closest?.("[data-b-drag]");
  if (!c || !ev.dataTransfer.types.includes("text/x-shot")) return;
  ev.preventDefault();
  const from = +ev.dataTransfer.getData("text/x-shot"), to = +c.dataset.bDrag;
  reorder(from, from < to ? to : to);
});
$("editor-save").addEventListener("click", () => save(false));
// The Photo manager (src/photos.js) on this trip, saving first; its Edit trip button comes back here.
async function toPhotos() {
  if (!e || e.busy) return;
  const id = e.trip.id;
  if (e.dirty) { await save(false); if (!e || e.dirty) return; }
  e.dirty = false;
  close();
  TM.openPhotos?.({ trips: [id], back: { from: "editor", trip: id, idx: -1 } });
}
$("editor-photos").addEventListener("click", toPhotos);
$("editor-save-close").addEventListener("click", () => save(true));
TM.openEditor = (o) => start(o);
}
