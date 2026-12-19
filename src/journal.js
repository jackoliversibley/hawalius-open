// The private journal in the app (the server side and its rules are in worker/journal.js). Trip admins see a Journal
// section on the trip, each stop and its places, write entries with photos, and read every trip's journal on one
// page, in date order. Each entry is "Only me" (the default) or shared with the trip's Trip admins. Nobody else is
// ever sent any of it: the server answers 404, so this file simply shows nothing.
(() => {
const TM = window.TM;
if (!TM) return;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const LOCK = '<svg class="tm-lock" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
const WHO = { me: "Only me", admins: "Trip admins" };
const HINT = { me: "Nobody else ever sees this, not even the trip's other admins.", admins: "The trip's owner and Trip admins see this. Collaborators and Viewers never do." };

// Entries per trip: { entries } once loaded, "none" when this person has no journal there.
const cache = new Map();
async function load(tripId, again) {
  if (!again && cache.has(tripId)) return cache.get(tripId);
  let v = "none";
  try {
    const r = await fetch(`api/journal/${tripId}`);
    if (r.ok) v = { entries: (await r.json()).entries || [] };
  } catch {}
  cache.set(tripId, v);
  return v;
}

const fmtDate = (d) => (d ? new Date(`${d}T12:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");
function whereName(trip, at) {
  const s = at?.stop && trip.stops.find((x) => x.id === at.stop);
  if (!s) return "Whole trip";
  const p = at.place && [...(s.places || []), ...(s.arrive?.waypoints || [])].find((x) => x.id === at.place);
  return p ? `${p.name}, ${s.short || s.name}` : s.short || s.name;
}
const firstLine = (e) => e.title || (e.text || "").split("\n")[0].slice(0, 80) || "Photos";
const row = (trip, e, showWhere) => `<li><button class="ui-row" data-j-open="${esc(e.id)}" data-j-trip="${esc(e.trip)}"><span class="ui-row-main"><span class="ui-row-title">${esc(firstLine(e))}</span><span class="ui-row-meta">${[fmtDate(e.date), showWhere && trip ? whereName(trip, e.at) : "", e.photos.length ? `${e.photos.length} ${e.photos.length === 1 ? "photo" : "photos"}` : "", e.mine ? "" : e.authorName].filter(Boolean).map(esc).join(" · ")}</span></span><span class="ui-row-trail tm-j-who">${LOCK}${WHO[e.visibility]}</span></button></li>`;

// ---------- In the side panel ----------
// Called by app.js each time the panel is drawn. Only for trips this person manages, so Viewers and Collaborators
// don't even ask.
let drawn = 0;
TM.renderJournal = async () => {
  const { trip, idx } = TM.current();
  const body = $("panel-body");
  if (!trip?.manage || !body) return;
  const n = ++drawn;
  const j = await load(trip.id);
  if (n !== drawn || j === "none") return;
  const s = idx >= 0 ? trip.stops[idx] : null;
  const list = s ? j.entries.filter((e) => e.at?.stop === s.id) : j.entries;
  const sec = document.createElement("section");
  sec.className = "ui-section tm-journal";
  // With nothing written here, the journal is only a small way in, not a section of its own.
  if (!list.length && !(!s && j.entries.length)) {
    sec.classList.add("tm-journal-empty");
    sec.innerHTML = `<button class="ui-button ui-button--text" data-j-new title="Private to you${s ? " and, if you choose, this trip's admins" : ""}">${LOCK} Write in journal</button>`;
    body.querySelector(".tm-journal")?.remove();
    body.appendChild(sec);
    return;
  }
  sec.innerHTML = `<div class="tm-photos-head"><h3 class="ui-section-label">${LOCK} Journal</h3><span>${!s && j.entries.length ? '<button class="ui-button ui-button--text" data-j-all>All trips</button>' : ""}<button class="ui-button ui-button--text" data-j-new>Write</button></span></div>
    ${list.length ? `<ul class="ui-group">${(s ? list : list.slice(0, 5)).map((e) => row(trip, e, true)).join("")}</ul>${!s && list.length > 5 ? `<p class="tm-note"><button class="ui-button ui-button--text" data-j-all>See all ${list.length}</button></p>` : ""}`
      : `<p class="tm-note">Private to you${s ? ` and, if you choose, this trip's admins. Write what happened at ${esc(s.short || s.name)}` : ". Write about this trip"}, or ask Claude to add a voice note.</p>`}`;
  body.querySelector(".tm-journal")?.remove();
  body.appendChild(sec);
};

$("panel-body")?.addEventListener("click", (ev) => {
  const b = ev.target.closest("button");
  if (!b || !b.closest(".tm-journal")) return;
  ev.stopPropagation();
  const { trip, idx } = TM.current();
  if ("jNew" in b.dataset) compose(trip, { at: idx >= 0 ? { stop: trip.stops[idx].id } : {} });
  else if ("jAll" in b.dataset) openAll();
  else if (b.dataset.jOpen) read(b.dataset.jTrip, b.dataset.jOpen);
}, true);

// ---------- The sheet ----------
function sheet() {
  let el = $("journal");
  if (el) return el;
  el = document.createElement("div");
  el.id = "journal";
  el.className = "tm-guide tm-journal-sheet";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", "Journal");
  el.hidden = true;
  el.innerHTML = '<div class="ui-sheet"><div class="ui-sheet-grabber"></div><div class="ui-sheet-bar"><button class="ui-button ui-button--text" id="journal-back">Close</button><span class="ui-headline" id="journal-title">Journal</span><span class="tm-bar-end" id="journal-end"></span></div><div class="ui-sheet-body" id="journal-body"></div></div>';
  document.body.appendChild(el);
  $("journal-back").addEventListener("click", () => (view.back ? view.back() : close()));
  el.addEventListener("click", onClick);
  el.addEventListener("change", onChange);
  return el;
}
let view = {};
function show(title, html, end = "", back = null) {
  sheet().hidden = false;
  $("journal-title").textContent = title;
  $("journal-body").innerHTML = html;
  $("journal-end").innerHTML = end;
  $("journal-back").textContent = back ? "Back" : "Close";
  view.back = back;
}
function close() { if ($("journal")) $("journal").hidden = true; view = {}; }
addEventListener("keydown", (e) => {
  if (e.key === "Escape" && $("journal") && !$("journal").hidden) { e.preventDefault(); view.back ? view.back() : close(); }
  else if (e.key === "j" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.target.matches("input, textarea, select") && (!$("journal") || $("journal").hidden)) {
    const { trip } = TM.current();
    if (trip?.manage) openAll();
  }
});

const tripById = (id) => TM.trips?.().find((t) => t.id === id) || (TM.current().trip?.id === id ? TM.current().trip : null);

// Every trip's journal, newest first, grouped by trip.
async function openAll() {
  show("Journal", '<div class="ui-skeleton tm-j-skel"></div>');
  view.mode = "all";
  let data = { entries: [], trips: [] };
  try { const r = await fetch("api/journal"); if (r.ok) data = await r.json(); } catch {}
  if (view.mode !== "all") return;
  const groups = data.trips.map((t) => ({ t, list: data.entries.filter((e) => e.trip === t.id) }));
  $("journal-body").innerHTML = `<p class="ui-summary">${LOCK} Only you, and the Trip admins you share entries with, see these.</p>
    ${groups.length ? groups.map(({ t, list }) => `<section class="ui-section"><h3 class="ui-section-label">${esc(tripName(t))}</h3><ul class="ui-group">${list.map((e) => row(tripById(t.id), e, true)).join("")}</ul></section>`).join("")
      : '<p class="tm-note">Nothing written yet. Open a trip you manage and press Write, or ask Claude to add a journal entry.</p>'}`;
}

async function read(tripId, id) {
  const j = await load(tripId);
  const e = j !== "none" && j.entries.find((x) => x.id === id);
  if (!e) return;
  const trip = tripById(tripId);
  const from = view.mode === "all" ? openAll : null;
  view.mode = "read";
  show(firstLine(e), `<p class="tm-meta">${[fmtDate(e.date), trip ? whereName(trip, e.at) : "", e.mine ? "" : `by ${e.authorName}`].filter(Boolean).map(esc).join(" · ")}</p>
    <p class="ui-footnote ui-secondary tm-j-private">${LOCK} ${WHO[e.visibility]}. ${HINT[e.visibility]}</p>
    ${e.text ? `<div class="ui-group tm-prose">${e.text.split(/\n\s*\n/).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("")}</div>` : ""}
    ${e.photos.length ? `<div class="tm-j-photos">${e.photos.map((p, k) => `<button class="tm-ph" data-j-photo="${k}" aria-label="Open photo ${k + 1}"><img src="${esc(p.src)}" alt="" loading="lazy"></button>`).join("")}</div>` : ""}`,
    e.mine && trip ? '<button class="ui-button tm-pill" data-j-edit>Edit</button>' : "", from);
  view.entry = e;
  view.trip = trip;
}

// ---------- Writing ----------
function spots(trip) {
  const out = [["", "Whole trip"]];
  trip.stops.forEach((s, i) => {
    out.push([s.id, `${i + 1}. ${s.short || s.name}`]);
    for (const p of [...(s.arrive?.waypoints || []), ...(s.places || [])]) out.push([`${s.id}/${p.id}`, `      ${p.name}`]);
  });
  return out;
}
const atKey = (at) => (at?.stop ? (at.place ? `${at.stop}/${at.place}` : at.stop) : "");
const atOf = (k) => (k ? { stop: k.split("/")[0], ...(k.includes("/") ? { place: k.split("/")[1] } : {}) } : {});

function compose(trip, e) {
  const draft = { title: "", text: "", date: e.date || new Date().toISOString().slice(0, 10), visibility: "me", at: {}, photos: [], ...e, files: [], drop: new Set() };
  const back = e.id ? () => read(trip.id, e.id) : null;
  view = { mode: "write", trip, draft };
  show(e.id ? "Edit entry" : "New entry", `
    <div class="ui-group tm-fields">
      <label class="tm-field"><span>Where</span><select class="tm-select" data-j-where>${spots(trip).map(([v, l]) => `<option value="${esc(v)}"${v === atKey(draft.at) ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></label>
      <label class="tm-field"><span>Date</span><input type="date" class="tm-date" data-j-date value="${esc(draft.date || "")}"></label>
      <label class="tm-field"><span>Title</span><input data-j-title maxlength="120" placeholder="Optional" value="${esc(draft.title)}"></label>
    </div>
    <div class="ui-group tm-j-text"><textarea class="tm-prose-input" data-j-text rows="10" placeholder="What happened, how it felt, who you met" aria-label="Entry">${esc(draft.text)}</textarea></div>
    <section class="ui-section"><h3 class="ui-section-label">Who sees this</h3>
      <div class="ui-row tm-loc"><span class="ui-segmented tm-kind" role="group" aria-label="Who sees this">${Object.entries(WHO).map(([v, l]) => `<button data-j-vis="${v}" aria-pressed="${draft.visibility === v}">${l}</button>`).join("")}</span></div>
      <p class="ui-footnote ui-secondary" id="j-hint">${HINT[draft.visibility]}</p></section>
    <section class="ui-section"><h3 class="ui-section-label">Photos</h3><div class="tm-j-photos" id="j-photos"></div>
      <label class="ui-button ui-button--text tm-j-add">Add photos<input type="file" accept="image/*" multiple data-j-files hidden></label></section>
    ${e.id ? '<section class="ui-section"><button class="ui-button ui-button--text ui-button--destructive" data-j-delete>Delete entry</button></section>' : ""}
    <p class="ui-footnote" id="j-msg" role="status"></p>`,
    '<button class="ui-button ui-button--primary tm-pill-btn" data-j-save>Save</button>', back);
  drawPhotos();
  $("journal-body").querySelector("[data-j-text]").focus();
}
function drawPhotos() {
  const d = view.draft, el = $("j-photos");
  if (!el) return;
  el.innerHTML = [
    ...d.photos.filter((p) => !d.drop.has(p.name)).map((p) => `<span class="tm-ph"><img src="${esc(p.src)}" alt=""><button class="ui-button ui-button--text" data-j-unphoto="${esc(p.name)}" aria-label="Remove photo">Remove</button></span>`),
    ...d.files.map((f, k) => `<span class="tm-ph"><img src="${esc(f.url)}" alt=""><button class="ui-button ui-button--text" data-j-unfile="${k}" aria-label="Remove photo">Remove</button></span>`),
  ].join("");
}

async function redraw(file, max) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = new OffscreenCanvas(Math.round(bmp.width * k), Math.round(bmp.height * k));
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return c.convertToBlob({ type: "image/jpeg", quality: 0.85 });
}
const say = (t) => { if ($("j-msg")) $("j-msg").textContent = t; };

async function save() {
  const { trip, draft: d } = view;
  if (!d.text.trim() && !d.title.trim() && !d.files.length && !d.photos.length) return say("Write something first.");
  say("Saving…");
  const body = { title: d.title, text: d.text, date: d.date || null, visibility: d.visibility, at: d.at, withPhotos: d.files.length > 0 };
  if (d.id) body.photos = d.photos.map((p) => p.name).filter((n) => !d.drop.has(n));
  const r = await fetch(d.id ? `api/journal/${trip.id}/${d.id}` : `api/journal/${trip.id}`, { method: d.id ? "PUT" : "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  const j = r && (await r.json().catch(() => ({})));
  if (!r?.ok) return say(j?.error || "Couldn't save. Check your connection and try again.");
  const id = j.entry.id;
  let n = 0, failed = 0;
  for (const f of d.files) {
    say(`Adding photos… ${++n} of ${d.files.length}`);
    try {
      const blob = await redraw(f.file, 2000);
      const name = `${Date.now().toString(36)}-${n}.jpg`;
      const up = await fetch(`api/journal/${trip.id}/${id}/photos/${name}`, { method: "PUT", headers: { "content-type": "image/jpeg" }, body: blob });
      if (!up.ok) failed++;
    } catch { failed++; }
  }
  await load(trip.id, true);
  TM.renderJournal();
  if (failed) say(`Saved, but ${failed} ${failed === 1 ? "photo" : "photos"} couldn't be added.`);
  else read(trip.id, id);
}

async function remove() {
  const { trip, draft: d } = view;
  const b = $("journal-body").querySelector("[data-j-delete]");
  if (!b.dataset.sure) { b.dataset.sure = "1"; b.textContent = "Tap again to delete for good"; return; }
  const r = await fetch(`api/journal/${trip.id}/${d.id}`, { method: "DELETE" }).catch(() => null);
  if (!r?.ok) return say("Couldn't delete. Try again.");
  await load(trip.id, true);
  TM.renderJournal();
  close();
}

function onClick(ev) {
  const b = ev.target.closest("button");
  if (!b) return;
  const d = view.draft;
  if ("jEdit" in b.dataset) return compose(view.trip, view.entry);
  if (b.dataset.jOpen) return read(b.dataset.jTrip, b.dataset.jOpen);
  if (b.dataset.jPhoto) return TM.lightbox(view.entry.photos.map((p) => ({ src: p.src })), +b.dataset.jPhoto);
  if (b.dataset.jVis && d) {
    d.visibility = b.dataset.jVis;
    for (const x of b.parentElement.children) x.setAttribute("aria-pressed", String(x === b));
    $("j-hint").textContent = HINT[d.visibility];
    return;
  }
  if (b.dataset.jUnphoto && d) { d.drop.add(b.dataset.jUnphoto); return drawPhotos(); }
  if (b.dataset.jUnfile && d) { URL.revokeObjectURL(d.files[+b.dataset.jUnfile].url); d.files.splice(+b.dataset.jUnfile, 1); return drawPhotos(); }
  if ("jSave" in b.dataset) return save();
  if ("jDelete" in b.dataset) return remove();
}
function onChange(ev) {
  const d = view.draft, t = ev.target;
  if (!d) return;
  if ("jWhere" in t.dataset) d.at = atOf(t.value);
  else if ("jDate" in t.dataset) d.date = t.value;
  else if ("jFiles" in t.dataset) { for (const file of t.files) d.files.push({ file, url: URL.createObjectURL(file) }); t.value = ""; drawPhotos(); }
}
document.addEventListener("input", (ev) => {
  const d = view.draft, t = ev.target;
  if (!d || !t.closest?.("#journal")) return;
  if ("jTitle" in t.dataset) d.title = t.value;
  if ("jText" in t.dataset) d.text = t.value;
});
document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s" && view.mode === "write") { e.preventDefault(); e.stopPropagation(); save(); }
}, true);

TM.openJournal = openAll;
})();
