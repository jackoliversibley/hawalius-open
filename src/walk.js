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
const LENGTHS = [["", "As long as it takes"], ["music", "As long as the music"], ["60", "1 minute"], ["120", "2 minutes"], ["180", "3 minutes"], ["300", "5 minutes"], ["600", "10 minutes"]];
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
  const t = w.trip, list = [...saved(t)].sort((a, b) => !!b.default - !!a.default); // the default first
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
    <p class="ui-footnote ui-secondary tm-walk-est" aria-live="polite"></p>
    ${f.pace === "seconds" && !f.length ? `<label>Seconds a photo<input class="ui-input" type="number" min="1.5" max="20" step="0.5" data-f="seconds" value="${f.seconds || 3}"></label>` : ""}
    <label>Layouts<select class="tm-select" data-f="layouts">${options([["auto", "Mixed: one, two, grids"], ["one", "One photo at a time"]], f.layouts || "auto")}</select></label>
    <div><span class="ui-section-label">Music</span><div data-music></div></div>
    <fieldset class="tm-walk-form tm-walk-set"><legend class="ui-section-label">Show</legend>${SHOWS.map(([k, l]) => `<label class="tm-walk-check"><input type="checkbox" class="ui-check" data-show="${k}"${f.show?.[k] ? " checked" : ""}> ${esc(l)}</label>`).join("")}</fieldset>
    ${names.length ? `<label>Only photos with<select class="tm-select" data-f="people"><option value="">Anyone</option>${options(names.map((n) => [n, n]), f.people?.[0] || "")}</select></label>` : ""}
    <details><summary class="ui-secondary">Stops (${f.stops ? f.stops.length : t.stops.length} of ${t.stops.length})</summary>${t.stops.map((s, i) => `<label class="tm-walk-check"><input type="checkbox" class="ui-check" data-stop="${esc(s.id)}"${!f.stops || f.stops.includes(s.id) ? " checked" : ""}> ${i + 1}. ${esc(s.short || s.name)}</label>`).join("")}</details>
    <label class="tm-walk-check"><input type="checkbox" class="ui-check" data-f="default"${f.default ? " checked" : ""}> Make this the trip's default walkthrough <span class="ui-footnote ui-secondary">(first in the Walkthrough list, for everyone)</span></label>
    <div class="tm-walk-actions"><button class="ui-button ui-button--primary" data-act="save">Save</button><button class="ui-button tm-pill" data-act="try">Try it</button>${f.saved ? '<button class="ui-button ui-button--destructive" data-act="remove">Delete</button>' : ""}<button class="ui-button ui-button--text" data-act="list">Back</button></div>
    <p class="ui-footnote ui-secondary" aria-live="polite">${esc(w.msg)}</p>
  </div>`;
  TM.music.picker(panel().querySelector("[data-music]"), f.music, (m) => { f.music = m; estimate(); }, { auto: true, multi: true });
  estimate();
}
// The estimate under How long: how long it runs with these settings, against the music's length.
async function estimate() {
  const host = panel().querySelector(".tm-walk-est");
  if (!host || !w?.form) return;
  const f = w.form, x = clean(f);
  const free = await planWalk(w.trip, { ...x, length: null }, w.signals, { quick: true });
  const plan = f.length ? await planWalk(w.trip, x, w.signals, { quick: true }) : free;
  if (!host.isConnected) return;
  const m = TM.music.mins, song = plan.songLength;
  const music = song ? `the music is ${m(song)}${plan.songs > 1 ? ` (${plan.songs} songs)` : ""}` : "";
  // As long as it takes: just the estimate.
  if (!f.length) {
    host.innerHTML = esc([`About ${m(free.length)} with these settings`, `${free.photos} photos`, music ? music + (free.length > song + 5 ? ", so it would loop" : "") : ""].filter(Boolean).join(" · ") + ".");
    f.lengthOk = true;
    return;
  }
  // A set length (or the music's): say what has to change to fit, and ask first.
  const want = plan.length, off = Math.abs(free.length - want) / Math.max(1, want);
  if (off < 0.1) { f.lengthOk = true; host.innerHTML = esc(`About ${m(want)}, which these settings already fit · ${free.photos} photos${music ? " · " + music : ""}.`); return; }
  const change = plan.photos < free.photos ? `show ${plan.photos} of the ${free.photos} photos (the best at each stop)` : `keep each photo up about ${Math.round(plan.fit.stretch * 10) / 10} times longer`;
  const ok = f.lengthOk === want;
  host.innerHTML = `${esc(`These settings run about ${m(free.length)}. To make it ${m(want)} long, we'll ${change}.`)} ${ok ? "<strong>OK, done.</strong>" : `<button class="ui-button tm-pill" data-act="fit">Yes, make it ${esc(m(want))}</button>`}`;
  f.lengthOk = ok ? want : false;
  f.lengthWant = want;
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
  if (a === "fit") { w.form.lengthOk = w.form.lengthWant; return estimate(); }
  // A set length changes other settings: those changes need a yes first.
  if ((a === "try" || a === "save") && w.form.length && w.form.lengthOk === false) { w.msg = "Say yes to the changes under How long first."; panel().querySelector('[aria-live="polite"]:last-child').textContent = w.msg; return; }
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
    return estimate();
  }
  const k = el.dataset.f;
  if (!k) return;
  if (k === "kind") { const keep = { id: f.id, name: f.name, music: f.music, saved: f.saved, default: f.default }; w.form = { ...S().walkthrough(el.value), ...keep }; return render(); }
  f[k] = el.type === "checkbox" ? el.checked : el.type === "range" || el.type === "number" || (k === "length" && el.value !== "music") ? +el.value : el.value;
  if (k === "length" && !f.length) delete f.length;
  if (k === "people") f.people = el.value ? [el.value] : [];
  if (["photos", "pace", "top", "length"].includes(k)) render(); else estimate();
}
const slug = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "walkthrough";
function clean(f) {
  const { saved: _, lengthOk: _o, lengthWant: _w, ...x } = structuredClone(f);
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
// Everything a walkthrough needs before it plays: the photos at each stop (fitted to How long), the photos taken on the
// way to each stop, the music (one song or several, as one beat map) and how long it will run. quick: for the estimate
// in Create walkthrough, without loading the music.
async function planWalk(t, x, signals = null, o = {}) {
  const stops = t.stops.map((s, i) => [s, i]).filter(([s]) => !x.stops || x.stops.includes(s.id));
  const tracks = await TM.music.list();
  // Music: the one or ones chosen, or with "auto" one that suits the kind (the built-in library's, else one of yours).
  const chosen = x.music === "auto" ? S().trackFor(tracks, x.mood || S().WALK_KINDS[x.kind]?.mood) : x.music || null;
  const songs = !chosen ? [] : Array.isArray(chosen) ? chosen : [chosen];
  const durs = songs.map((m) => tracks.find((y) => y.owner === m.owner && y.id === m.id)?.duration || 0);
  const maps = !o.quick && songs.length && x.pace === "beat" ? await Promise.all(songs.map((m) => TM.music.beats(m, { trip: t.id }).catch(() => null))) : [];
  const beats = maps.some(Boolean) ? (songs.length > 1 ? S().joinBeats(maps, durs) : maps[0]) : null;
  const songLength = beats ? beats.end || beats.duration : durs.reduce((n, d) => n + d, 0);
  const tempo = beats?.tempo || (songs.length && x.pace === "beat" ? 110 : 0);
  const bar = tempo ? 240 / tempo : 0;
  const slot = bar ? (bar < 1.6 ? 2 : bar > 3.2 ? 1 : 1.5) * bar : x.pace === "seconds" ? x.seconds || 3 : 3.5;
  const stopCost = x.show?.writing ? 5.5 : 3;
  // Photos on the way to a stop play while the vehicle travels there, and not again at the stop.
  const along = new Map();
  let lists = stops.map(([s, i]) => {
    let list = S().walkPhotos(x, t, s, TM.stopPhotos(s), signals);
    const prev = t.stops[i - 1];
    if (prev && x.journey !== "cut") {
      const way = window.PhotoFilter.onTheWay([...TM.stopPhotos(s), ...TM.stopPhotos(prev)], prev, s).sort((a, b) => String(a.taken || "").localeCompare(String(b.taken || ""))).slice(0, 4);
      if (way.length) { along.set(s.id, way); const gone = new Set(way.map((p) => p.src)); list = list.filter((p) => !gone.has(p.src)); }
    }
    return list;
  });
  // How long: a set time, as long as the music, or as long as it takes.
  const length = x.length === "music" ? songLength || null : x.length || null;
  const fit = S().fitWalk(lists, { length, slot, stopCost });
  lists = fit.lists;
  const runs = length || S().walkLength(lists, { slot, stopCost, stretch: fit.stretch });
  const photos = lists.reduce((n, l) => n + l.length, 0);
  return { stops, lists, along, beats, songLength, slot, fit, length: runs, photos, songs: songs.length, chosen: songs };
}

async function play(t, x, signals = null) {
  if (player) player.close();
  if (TM.current().trip !== t) await TM.openTrip(t.id, -1);
  if (x.people?.length && !signals && t.manage) signals = await fetch(`api/trips/${encodeURIComponent(t.id)}/signals`).then((r) => (r.ok ? r.json() : null)).then((s) => (s ? { [t.id]: s } : null)).catch(() => null);
  const born = signals && x.show?.ages ? S().birthdays(signals) : {};
  const plan = await planWalk(t, x, signals);
  const { stops, lists, along, beats, songLength, slot, fit } = plan;
  // Music shorter than the walkthrough loops, and the photos keep time by the clock instead of the beat.
  const loop = !!(plan.length && songLength && songLength < plan.length - 5);
  const labelOf = (p, s) => {
    const place = [...(s.places || []), ...(s.arrive?.waypoints || [])].find((q) => q.id === p.at);
    const ages = x.show?.ages ? (x.people || Object.keys(born)).map((n) => (born[n] ? S().ageText(n, S().ageOn(born[n], p.taken)) : "")).filter(Boolean).slice(0, 2).join(", ") : "";
    return [x.show?.captions && p.caption, x.show?.places && (place?.name || s.name), x.show?.dates && when(p), ages].filter(Boolean).join(" · ");
  };
  const items = [];
  let turn = 0;
  for (const [n, [s, i]] of stops.entries()) {
    const list = lists[n];
    // A stop with nothing to show is still travelled through when the journey is drawn, so the route is whole from
    // the trip's start (the flight from home) to the end; otherwise it's skipped.
    if (!list.length && x.photos !== "hero" && !along.has(s.id)) { if (x.journey === "draw") items.push({ map: i }); continue; }
    // Beside the map, stops take turns: photos on the right, then the left.
    const side = turn++ % 2 ? "left" : "right";
    // The corner the journey leaves free: a route running up to the right leaves the top left, else the top right.
    const prev = t.stops[i - 1], up = prev ? (s.lat - prev.lat) * (s.lng - prev.lng) > 0 : true;
    items.push({ map: i, side, along: (along.get(s.id) || []).map((p) => ({ src: p.src, thumb: p.thumb, label: labelOf(p, s) })), corner: up ? "tl" : "tr" });
    if (x.show?.writing) {
      const text = (typeof sectionsOf === "function" ? sectionsOf(t) : []).map((sec) => { const v = typeof sectionText === "function" ? sectionText(s, sec) : ""; return Array.isArray(v) ? v.map((y) => (typeof y === "string" ? y : y.text)).join(" ") : v; }).find((v) => v && v.trim()) || "";
      items.push({ side, card: { title: s.name, ...(text ? { sub: text.length > 120 ? text.slice(0, 117).trim() + "…" : text } : {}) } });
    }
    // Two photos on one slide: photos taken close together come next to each other, so a pair is
    // usually one spot the map closes in on; a pair taken further apart makes the map pull out to ring both.
    const near = (p) => (p.lat != null ? `${Math.round(p.lat * 200)},${Math.round(p.lng * 200)}` : p.at ? `at:${p.at}` : `one:${p.src}`);
    // Same-spot photos next to each other, in the order their spots first come.
    const order = [...new Set(list.map(near))];
    const sorted = order.flatMap((k) => list.filter((p) => near(p) === k));
    for (const p of sorted) items.push({ src: p.src, thumb: p.thumb, w: p.w, h: p.h, taken: p.taken, stop: s.id, label: labelOf(p, s), hero: p.src === s.hero, side });
  }
  if (!items.length) return;
  // Always from the start, whichever stop is on screen: it opens on the whole trip, then travels to
  // the first stop.
  items.unshift({ map: -1 });
  close();
  // Fetch the map for every view it will show first: the whole
  // trip, each journey and stop, and where each photo was taken, close up.
  const views = [{ overview: true }], seenSpot = new Set();
  for (const it of items) {
    if (it.map >= 0) views.push({ legs: it.map }, { stop: it.map });
    else if (it.src) { const ph = TM.stopPhotos(t.stops.find((s) => s.id === it.stop) || {}).find((q) => q.src === it.src), at = ph && TM.spotOf(ph); if (at) { const k = `${at[0].toFixed(3)},${at[1].toFixed(3)}`; if (!seenSpot.has(k)) { seenSpot.add(k); views.push({ bounds: [at], zoom: 16 }); } } }
  }
  const note = document.createElement("div");
  note.className = "tm-walk-loading tm-loading ui-footnote";
  note.setAttribute("role", "status");
  note.textContent = "Getting the map ready…";
  document.body.append(note);
  await TM.preloadViews(views, (n, all) => { note.textContent = `Getting the map ready… ${Math.round((n / all) * 100)}%`; });
  note.remove();
  document.documentElement.classList.add("tm-walking");
  const from = TM.current().idx;
  let at = -1;
  const srcs = plan.chosen.map((m) => TM.music.url(m, { trip: t.id }));
  player = window.ShowPlayer.play({
    title: x.name, items, music: srcs.length ? { src: srcs[0], srcs, starts: beats?.starts, beats: loop ? null : beats } : null, loop,
    pace: x.pace === "beat" && (!beats || loop) ? "seconds" : x.pace, seconds: loop || (x.pace === "beat" && !beats) ? slot : x.seconds || 3, stretch: fit.stretch, place: x.place || "right", layouts: x.layouts || "auto",
    onMap: (i, _d, s) => {
      if (s?.side) document.documentElement.dataset.walkSide = s.side;
      const draw = x.journey === "draw" && i === at + 1;
      at = i;
      return TM.go(i, !draw);
    },
    // After the vehicle arrives the map still glides in to frame the stop: photos wait for that too.
    mapSettle: 1300,
    // Pause stops the vehicle too.
    onPause: (v) => TM.holdJourney?.(v),
    // The ending: the map pulls back to the whole journey while the music fades.
    onEnding: () => TM.go(-1, true),
    // Where the photos on screen were taken, ringed on the map.
    onPhotos: (srcs, o) => TM.markPhotos?.(srcs, o),
    // Photos float in and away; at the end it closes and the map goes back to where you were.
    transition: "float", endCard: false,
    onClose: () => { player = null; delete document.documentElement.dataset.walkSide; TM.holdJourney?.(false); TM.markPhotos?.([]); document.documentElement.classList.remove("tm-walking"); if (TM.current().trip === t) TM.go(from, true); },
  });
}

TM.openWalk = open;
TM.playWalk = play;
addEventListener("keydown", (e) => { if (e.key === "Escape" && w && !panel().hidden && !document.querySelector(".tm-show")) close(); });
document.addEventListener("pointerdown", (e) => { if (w && !panel().hidden && !e.target.closest("#walk, #walk-open")) close(); });
}
