// Walkthroughs: a trip played on its own map, stop by stop, with its photos and music. Walkthrough
// in the top bar (or R) lists the trip's saved walkthroughs and runs one; anyone who can edit the trip can create
// their own: which photos at each stop (the hero, the top few or all), which stops, where the photos sit (right, top
// or full screen), how the journey between stops shows, the pace (to the music's beats, seconds a photo, or clicking
// through), music, and what's written under each photo. Saved in the trip (trip.walkthroughs, scripts/shows.mjs), so
// everyone who can see the trip can run them. The player is src/show.js; map moments move the map with TM.go.
{
const TM = window.TM;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const options = (list, v) => list.map(([k, l]) => `<option value="${esc(k)}"${String(k) === String(v) ? " selected" : ""}>${esc(l)}</option>`).join("");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LENGTHS = [["", "As long as it takes"], ["60", "1 minute"], ["120", "2 minutes"], ["180", "3 minutes"], ["300", "5 minutes"], ["600", "10 minutes"]];
const SHOWS = [["captions", "Captions"], ["places", "Place names"], ["dates", "Dates"], ["ages", "Ages (where a birthday is set)"], ["writing", "Each stop's writing, as a card"]];

let w = null; // { view: list | make, trip, form, msg, signals }
let player = null;

function panel() {
  let el = document.getElementById("walk");
  if (el) return el;
  el = document.createElement("div");
  el.id = "walk";
  el.className = "tm-walk";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", "Walkthrough");
  el.hidden = true;
  document.body.append(el);
  el.addEventListener("click", click);
  el.addEventListener("change", change);
  el.addEventListener("input", (e) => { if (e.target.dataset.f === "name" && w?.form) w.form.name = e.target.value; });
  return el;
}
const saved = (t) => (Array.isArray(t.walkthroughs) ? t.walkthroughs : []);
const S = () => window.Shows;

function open() {
  const { trip } = TM.current();
  if (!trip) return;
  if (w && !panel().hidden) return close();
  w = { view: "list", trip, form: null, msg: "", signals: null };
  panel().hidden = false;
  render();
  if (trip.manage) fetch(`api/trips/${encodeURIComponent(trip.id)}/signals`).then((r) => (r.ok ? r.json() : null)).then((x) => { if (w?.trip === trip && x) { w.signals = { [trip.id]: x }; if (w.view === "make") render(); } }).catch(() => {});
}
function close() { panel().hidden = true; w = null; }

function render() {
  if (!w) return;
  const t = w.trip, list = saved(t);
  if (w.view === "list") {
    const ready = list.length ? [] : Object.keys(S().WALK_KINDS).filter((k) => k !== "people").map((k) => S().walkthrough(k, { name: S().WALK_KINDS[k].name }));
    panel().innerHTML = `<h2 class="ui-headline">Walkthrough</h2>
      <ul class="tm-walk-list ui-group">${[...list, ...ready].map((x) => `<li><button class="ui-row" data-run="${esc(x.id)}"><span class="ui-row-main"><span class="ui-row-title">${esc(x.name)}${x.default ? " · default" : ""}</span><span class="ui-row-meta ui-secondary">${esc(describe(x))}</span></span></button></li>`).join("")}</ul>
      ${t.access === "edit" ? `<div class="tm-walk-actions"><button class="ui-button tm-pill" data-act="make">Create walkthrough</button>${list.length ? '<button class="ui-button ui-button--text" data-act="edit-pick">Change one</button>' : ""}</div>` : ""}
      <p class="ui-footnote ui-secondary">Space pauses, arrows step, Esc stops.</p>`;
    return;
  }
  if (w.view === "pick") {
    panel().innerHTML = `<h2 class="ui-headline">Change which?</h2><ul class="tm-walk-list ui-group">${list.map((x) => `<li><button class="ui-row" data-edit="${esc(x.id)}"><span class="ui-row-main"><span class="ui-row-title">${esc(x.name)}</span></span></button></li>`).join("")}</ul><div class="tm-walk-actions"><button class="ui-button ui-button--text" data-act="list">Back</button></div>`;
    return;
  }
  const f = w.form;
  const names = w.signals ? window.PhotoFilter.crowdOf(w.signals).list.filter((x) => x.named && !x.dismissed).map((x) => x.name) : [];
  panel().innerHTML = `<h2 class="ui-headline">${f.saved ? "Change walkthrough" : "Create walkthrough"}</h2>
  <div class="tm-walk-form">
    <label>Name<input class="ui-input" data-f="name" value="${esc(f.name)}" maxlength="60"></label>
    <label>Start from<select class="tm-select" data-f="kind">${options(Object.entries(S().WALK_KINDS).map(([k, v]) => [k, v.name]), f.kind)}</select></label>
    <label>Photos at each stop<select class="tm-select" data-f="photos">${options([["hero", "Just the best one"], ["top", "The best few"], ["all", "All of them, in order"]], f.photos)}</select></label>
    ${f.photos === "top" ? `<label>How many: ${f.top}<input type="range" min="1" max="10" data-f="top" value="${f.top}"></label>` : ""}
    <label>Photos sit<select class="tm-select" data-f="place">${options([["right", "Big, on the right"], ["top", "Along the top"], ["full", "Full screen, map between stops"]], f.place)}</select></label>
    <label>Between stops<select class="tm-select" data-f="journey">${options([["draw", "Draw the journey"], ["fly", "Fly there"], ["cut", "Jump"]], f.journey)}</select></label>
    <label>Pace<select class="tm-select" data-f="pace">${options([["beat", "To the music's beat"], ["seconds", "Seconds a photo"], ["click", "I'll click through"]], f.pace)}</select></label>
    <label>How long<select class="tm-select" data-f="length">${options(LENGTHS, String(f.length || ""))}</select></label>
    ${f.pace === "seconds" && !f.length ? `<label>Seconds a photo<input class="ui-input" type="number" min="1.5" max="20" step="0.5" data-f="seconds" value="${f.seconds || 3}"></label>` : ""}
    <label>Layouts<select class="tm-select" data-f="layouts">${options([["auto", "Mixed: one, two, grids"], ["one", "One photo at a time"]], f.layouts || "auto")}</select></label>
    <div><span class="ui-section-label">Music</span><div data-music></div></div>
    <fieldset class="tm-walk-form tm-walk-set"><legend class="ui-section-label">Show</legend>${SHOWS.map(([k, l]) => `<label class="tm-walk-check"><input type="checkbox" class="ui-check" data-show="${k}"${f.show?.[k] ? " checked" : ""}> ${esc(l)}</label>`).join("")}</fieldset>
    ${names.length ? `<label>Only photos with<select class="tm-select" data-f="people"><option value="">Anyone</option>${options(names.map((n) => [n, n]), f.people?.[0] || "")}</select></label>` : ""}
    <details><summary class="ui-secondary">Stops (${f.stops ? f.stops.length : t.stops.length} of ${t.stops.length})</summary>${t.stops.map((s, i) => `<label class="tm-walk-check"><input type="checkbox" class="ui-check" data-stop="${esc(s.id)}"${!f.stops || f.stops.includes(s.id) ? " checked" : ""}> ${i + 1}. ${esc(s.short || s.name)}</label>`).join("")}</details>
    <label class="tm-walk-check"><input type="checkbox" class="ui-check" data-f="default"${f.default ? " checked" : ""}> Play this first (the trip's default)</label>
    <div class="tm-walk-actions"><button class="ui-button ui-button--primary" data-act="save">Save</button><button class="ui-button tm-pill" data-act="try">Try it</button>${f.saved ? '<button class="ui-button ui-button--destructive" data-act="remove">Delete</button>' : ""}<button class="ui-button ui-button--text" data-act="list">Back</button></div>
    <p class="ui-footnote ui-secondary" aria-live="polite">${esc(w.msg)}</p>
  </div>`;
  TM.music.picker(panel().querySelector("[data-music]"), f.music, (m) => { f.music = m; }, { auto: true });
}
const describe = (x) => [x.photos === "hero" ? "Best photo a stop" : x.photos === "all" ? "Every photo" : `Top ${x.top || 5} a stop`, x.place === "full" ? "full screen" : `photos ${x.place === "top" ? "on top" : "on the right"}`, x.music ? "music" : x.pace === "click" ? "click through" : ""].filter(Boolean).join(" · ");

function click(e) {
  const run = e.target.closest("[data-run]")?.dataset.run;
  if (run) {
    const list = saved(w.trip);
    const x = list.find((y) => y.id === run) || S().walkthrough(run, { name: S().WALK_KINDS[run]?.name });
    const t = w.trip;
    close();
    return play(t, x);
  }
  const ed = e.target.closest("[data-edit]")?.dataset.edit;
  if (ed) { w.form = { ...structuredClone(saved(w.trip).find((x) => x.id === ed)), saved: true }; w.view = "make"; return render(); }
  const a = e.target.closest("[data-act]")?.dataset.act;
  if (a === "make") { w.form = S().walkthrough("top", { id: "", name: "My walkthrough" }); w.view = "make"; return render(); }
  if (a === "edit-pick") { w.view = "pick"; return render(); }
  if (a === "list") { w.view = "list"; w.msg = ""; return render(); }
  if (a === "try") { const t = w.trip; return play(t, clean(w.form)); }
  if (a === "save") return save();
  if (a === "remove") return save(true);
}
function change(e) {
  const f = w?.form;
  if (!f) return;
  const el = e.target;
  if (el.dataset.show) { f.show = { ...f.show, [el.dataset.show]: el.checked }; return; }
  if (el.dataset.stop) {
    const all = w.trip.stops.map((s) => s.id), on = new Set(f.stops || all);
    el.checked ? on.add(el.dataset.stop) : on.delete(el.dataset.stop);
    f.stops = on.size === all.length ? undefined : all.filter((id) => on.has(id));
    return;
  }
  const k = el.dataset.f;
  if (!k) return;
  if (k === "kind") { const keep = { id: f.id, name: f.name, music: f.music, saved: f.saved, default: f.default }; w.form = { ...S().walkthrough(el.value), ...keep }; return render(); }
  f[k] = el.type === "checkbox" ? el.checked : el.type === "range" || el.type === "number" || k === "length" ? +el.value : el.value;
  if (k === "length" && !f.length) delete f.length;
  if (k === "people") f.people = el.value ? [el.value] : [];
  if (["photos", "pace", "top", "length"].includes(k)) render();
}
const slug = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "walkthrough";
function clean(f) {
  const { saved: _, ...x } = structuredClone(f);
  if (!x.people?.length) delete x.people;
  if (x.pace !== "seconds") delete x.seconds;
  if (x.photos !== "top") x.top = x.photos === "hero" ? 1 : 10;
  return x;
}

// Saves the trip with this walkthrough added, changed or (remove) taken out, through the same PUT as Edit trip.
async function save(remove) {
  const f = w.form, t = w.trip;
  if (!f.name?.trim()) { w.msg = "Give it a name."; return render(); }
  const list = saved(t).slice();
  const x = clean(f);
  const taken = new Set(list.filter((y) => y.id !== f.id).map((y) => y.id));
  if (!x.id) { let id = slug(x.name), n = 2; while (taken.has(id)) id = `${slug(x.name)}-${n++}`; x.id = id; }
  const at = list.findIndex((y) => y.id === x.id);
  if (remove) list.splice(at, 1);
  else { if (x.default) for (const y of list) delete y.default; else delete x.default; at >= 0 ? list.splice(at, 1, x) : list.push(x); }
  const { photos = [], routes, owner, access, manage, ...trip } = JSON.parse(JSON.stringify(t));
  trip.walkthroughs = list;
  if (!list.length) delete trip.walkthroughs;
  w.msg = "Saving…"; render();
  const r = await fetch(`api/trips/${encodeURIComponent(t.id)}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ trip, photos }) }).catch(() => null);
  const j = r ? await r.json().catch(() => ({})) : {};
  if (!r?.ok) { w.msg = `Couldn't save: ${j.error || "the site didn't answer"}.${j.problems ? " " + j.problems.join(" ") : ""}`; return render(); }
  t.walkthroughs = trip.walkthroughs;
  w.form = remove ? null : { ...x, saved: true };
  w.view = remove ? "list" : "make";
  w.msg = remove ? "" : "Saved.";
  render();
}

// ---------- Playing ----------
const when = (p) => { const d = String(p.taken || ""); return /^\d{4}-\d\d-\d\d/.test(d) ? `${+d.slice(8, 10)} ${MONTHS[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}` : ""; };
async function play(t, x, signals = null) {
  if (player) player.close();
  if (TM.current().trip !== t) await TM.openTrip(t.id, -1);
  if (x.people?.length && !signals && t.manage) signals = await fetch(`api/trips/${encodeURIComponent(t.id)}/signals`).then((r) => (r.ok ? r.json() : null)).then((s) => (s ? { [t.id]: s } : null)).catch(() => null);
  const born = signals && x.show?.ages ? S().birthdays(signals) : {};
  const items = [];
  const stops = t.stops.map((s, i) => [s, i]).filter(([s]) => !x.stops || x.stops.includes(s.id));
  // Music: the one chosen, or with "auto" one that suits the kind (the built-in library's, else one of yours).
  const music = x.music === "auto" ? S().trackFor(await TM.music.list(), x.mood || S().WALK_KINDS[x.kind]?.mood) : x.music || null;
  const beats = music && x.pace === "beat" ? await TM.music.beats(music, { trip: t.id }).catch(() => null) : null;
  // How long: each stop keeps its share of photos, or they stay up longer (scripts/shows.mjs fitWalk).
  let lists = stops.map(([s]) => S().walkPhotos(x, t, s, TM.stopPhotos(s), signals));
  const bar = beats?.tempo ? 240 / beats.tempo : 0;
  const slot = bar ? (bar < 1.6 ? 2 : bar > 3.2 ? 1 : 1.5) * bar : x.pace === "seconds" ? x.seconds || 3 : 3.5;
  const songEnd = beats ? beats.end || beats.duration : 0;
  // A song shorter than the walkthrough: it loops, and the photos keep time by the clock instead of the beat.
  const loop = !!(x.length && songEnd && songEnd < x.length - 5);
  const fit = S().fitWalk(lists, { length: x.length, slot, stopCost: x.show?.writing ? 5.5 : 3 });
  lists = fit.lists;
  let turn = 0;
  for (const [n, [s, i]] of stops.entries()) {
    const list = lists[n];
    if (!list.length && x.photos !== "hero") continue;
    // Beside the map, stops take turns: photos on the right, then the left.
    const side = turn++ % 2 ? "left" : "right";
    items.push({ map: i, side });
    if (x.show?.writing) {
      const text = (typeof sectionsOf === "function" ? sectionsOf(t) : []).map((sec) => { const v = typeof sectionText === "function" ? sectionText(s, sec) : ""; return Array.isArray(v) ? v.map((y) => (typeof y === "string" ? y : y.text)).join(" ") : v; }).find((v) => v && v.trim()) || "";
      items.push({ side, card: { title: s.name, ...(text ? { sub: text.length > 120 ? text.slice(0, 117).trim() + "…" : text } : {}) } });
    }
    for (const p of list) {
      const place = [...(s.places || []), ...(s.arrive?.waypoints || [])].find((q) => q.id === p.at);
      const ages = x.show?.ages ? (x.people || Object.keys(born)).map((n) => (born[n] ? S().ageText(n, S().ageOn(born[n], p.taken)) : "")).filter(Boolean).slice(0, 2).join(", ") : "";
      const label = [x.show?.captions && p.caption, x.show?.places && (place?.name || s.name), x.show?.dates && when(p), ages].filter(Boolean).join(" · ");
      items.push({ src: p.src, thumb: p.thumb, w: p.w, h: p.h, taken: p.taken, stop: s.id, label, hero: p.src === s.hero, side });
    }
  }
  if (!items.length) return;
  close();
  document.documentElement.classList.add("tm-walking");
  let at = TM.current().idx;
  const from = at;
  player = window.ShowPlayer.play({
    title: x.name, items, music: music ? { src: TM.music.url(music, { trip: t.id }), beats: loop ? null : beats } : null, loop,
    pace: x.pace === "beat" && (!beats || loop) ? "seconds" : x.pace, seconds: loop || (x.pace === "beat" && !beats) ? slot : x.seconds || 3, stretch: fit.stretch, place: x.place || "right", layouts: x.layouts || "auto",
    onMap: (i) => {
      const draw = x.journey === "draw" && i === at + 1;
      at = i;
      return TM.go(i, !draw);
    },
    // Photos float in and away; at the end it closes and the map goes back to where you were.
    transition: "float", endCard: false,
    onClose: () => { player = null; document.documentElement.classList.remove("tm-walking"); if (TM.current().trip === t) TM.go(from, true); },
  });
}

TM.openWalk = open;
TM.playWalk = play;
addEventListener("keydown", (e) => { if (e.key === "Escape" && w && !panel().hidden && !document.querySelector(".tm-show")) close(); });
document.addEventListener("pointerdown", (e) => { if (w && !panel().hidden && !e.target.closest("#walk, #walk-open")) close(); });
}
