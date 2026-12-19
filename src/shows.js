// The Saved page (#shows): everything saved to play, across trips: slideshows, walkthroughs and saved links (such as a slideshow Claude made as an artifact on claude.ai),
// and the slideshow maker. Pick an idea ("Someone over the years", "Best of a trip" ...), who or what it's about and
// some music; the photos are picked across every trip you can see (scripts/shows.mjs, window.Shows), and you can take
// any out before saving. Shows are saved by worker/shows.js and played by src/show.js. Opened from a trip it shows
// that trip's, and you tick other trips to see theirs too; from the globe it shows every trip's.
{
const TM = window.TM;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WHO = [["me", "Just me"], ["people", "The trips' people"], ["link", "Anyone with the link"]];
const PACE = [["beat", "To the beat"], ["seconds", "Seconds a photo"], ["click", "Click through"]];
const PLAY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 4v16l13-8z"/></svg>';
const LINK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>';
const options = (list, v) => list.map(([k, l]) => `<option value="${esc(k)}"${String(k) === String(v) ? " selected" : ""}>${esc(l)}</option>`).join("");
const opts = (s) => `<option value="">Choose…</option>` + s;

let st = null; // { view: list | build | link, shows, signals, b: builder state, msg }

function page() {
  let el = $("shelf");
  if (el) return el;
  el = document.createElement("div");
  el.id = "shelf";
  el.className = "tm-shelf";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", "Saved");
  el.hidden = true;
  document.body.append(el);
  el.addEventListener("click", click);
  el.addEventListener("change", change);
  el.addEventListener("input", input);
  return el;
}

async function open(o = {}) {
  const here = o.all ? null : TM.current?.().trip;
  st = { view: "list", shows: null, signals: {}, msg: "", back: o.back || null, trips: new Set(here ? [here.id] : TM.trips().map((t) => t.id)) };
  page().hidden = false;
  document.documentElement.classList.add("tm-shelf-open");
  if (location.hash.slice(1) !== "shows") history.replaceState(null, "", "#shows");
  render();
  loadShows();
  loadSignals();
}
function close() {
  if (!st) return;
  st = null;
  $("shelf").hidden = true;
  document.documentElement.classList.remove("tm-shelf-open");
  const t = TM.current?.().trip;
  if (location.hash.slice(1) === "shows" && t) history.replaceState(null, "", "#" + t.id);
}
async function loadShows() {
  const r = await fetch("api/shows").catch(() => null);
  if (!st) return;
  st.shows = r?.ok ? await r.json() : [];
  render();
}
// Who is in which photo: the signals of the trips you manage (only their admins get them).
async function loadSignals() {
  const s = st;
  await Promise.all(TM.trips().filter((t) => t.manage).map(async (t) => {
    const r = await fetch(`api/trips/${encodeURIComponent(t.id)}/signals`).catch(() => null);
    s.signals[t.id] = r?.ok ? await r.json().catch(() => null) : null;
  }));
  for (const k of Object.keys(s.signals)) if (!s.signals[k]) delete s.signals[k];
  if (st === s) render();
}
const people = () => window.PhotoFilter.crowdOf(st.signals).list.filter((x) => x.named && !x.dismissed).map((x) => x.name);

// ---------- Rendering ----------
function render() {
  if (!st) return;
  const head = `<header class="tm-shelf-head">
    <button class="ui-button tm-pill" data-act="back"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg><span>${st.view === "list" ? "Map" : "Saved"}</span></button>
    <h1 class="ui-title">${st.view === "build" ? (st.b.id ? "Edit slideshow" : "New slideshow") : st.view === "link" ? "Save a Claude artifact" : "Saved"}</h1>
    ${st.view === "list" ? `<button class="ui-button tm-pill" data-act="link" title="Keep the link to a slideshow or page Claude made for you on claude.ai">${LINK}<span>Save a Claude artifact</span></button><button class="ui-button ui-button--primary" data-act="new">New slideshow</button>` : ""}
  </header>`;
  page().innerHTML = head + `<div class="tm-shelf-body">${st.view === "build" ? buildHTML() : st.view === "link" ? linkHTML() : listHTML()}</div>`;
  if (st.view === "build") TM.music.picker(page().querySelector("[data-music]"), st.b.music, (m) => { st.b.music = m; st.b.beats = null; fitLine(); });
}

// Walkthroughs are saved in their trips (src/walk.js); they play on the trip's map.
const walks = () => TM.trips().flatMap((t) => (Array.isArray(t.walkthroughs) ? t.walkthroughs : []).map((x) => ({ t, x })));
// Which trips to show: ticked ones. A link saved without a trip shows whatever is ticked.
const inView = (ids) => !ids?.length || ids.some((id) => st.trips.has(id));
function filterHTML() {
  const all = TM.trips();
  if (all.length < 2) return "";
  const count = (id) => (st.shows || []).filter((s) => s.trips?.includes(id)).length + walks().filter((w) => w.t.id === id).length;
  const every = all.every((t) => st.trips.has(t.id));
  return `<fieldset class="tm-saved-trips"><legend class="ui-footnote ui-secondary">Trips</legend>
    <label class="tm-walk-check"><input type="checkbox" data-trips-all${every ? " checked" : ""}> All trips</label>
    ${all.map((t) => `<label class="tm-walk-check"><input type="checkbox" data-trip="${esc(t.id)}"${st.trips.has(t.id) ? " checked" : ""}> ${esc(tripName(t))} <span class="ui-chip">${count(t.id)}</span></label>`).join("")}</fieldset>`;
}
function walksHTML() {
  const list = walks().filter((w) => st.trips.has(w.t.id));
  if (!list.length) return "";
  return `<h2 class="ui-headline tm-saved-h">Walkthroughs</h2><ul class="tm-shelf-grid">${list.map(({ t, x }) => {
    const h = t.hero || t.stops.find((s) => s.hero)?.hero;
    return `<li><button class="tm-show-tile" data-walk="${esc(t.id)}" data-walk-id="${esc(x.id)}">
    <span class="tm-show-tile-img"${h ? ` style="background-image:url('${esc(h).replace(/'/g, "%27")}')"` : ""}>${h ? "" : PLAY}</span>
    <span class="ui-headline">${esc(x.name || "Walkthrough")}</span>
    <span class="ui-footnote ui-secondary">${esc([`Walkthrough · ${tripName(t)}`, x.music ? "music" : ""].filter(Boolean).join(" · "))}</span>
  </button></li>`;
  }).join("")}</ul>`;
}
function listHTML() {
  if (!st.shows) return `<ul class="tm-shelf-grid">${[1, 2, 3].map(() => `<li><div class="tm-show-tile-img ui-skeleton"></div></li>`).join("")}</ul>`;
  if (!st.shows.length && !walks().length) return `<div class="tm-shelf-empty"><p class="ui-headline">Nothing saved yet. Three ways to make a slideshow:</p>
    <ul class="ui-secondary">
      <li><strong>New slideshow:</strong> pick an idea, such as someone over the years, and Hawalius picks the photos and times them to the music.</li>
      <li><strong>Ask Claude:</strong> with Hawalius connected to Claude (Settings, Connectors), ask for "a slideshow of the kids over the years". It saves here by itself.</li>
      <li><strong>Save a Claude artifact:</strong> if Claude made you a page on claude.ai, such as an interactive slideshow, keep its link here with the rest.</li>
    </ul></div>`;
  const shows = st.shows.filter((s) => inView(s.trips));
  return `${filterHTML()}${walksHTML()}<h2 class="ui-headline tm-saved-h">Slideshows and links</h2>
  ${shows.length ? `<p class="ui-summary ui-secondary">Slideshows play here; links open where they were made.</p>` : `<p class="ui-secondary">None from these trips. Tick more trips above, or make a new slideshow.</p>`}
  <ul class="tm-shelf-grid">${shows.map((s) => `<li><button class="tm-show-tile" data-show="${esc(s.id)}">
    <span class="tm-show-tile-img"${s.cover ? ` style="background-image:url('${esc(s.cover).replace(/'/g, "%27")}')"` : ""}>${s.cover ? "" : s.kind === "link" ? LINK : PLAY}</span>
    <span class="ui-headline">${esc(s.title)}</span>
    <span class="ui-footnote ui-secondary">${esc([s.kind === "link" ? `Link · ${hostOf(s.url)}` : `${s.count} photos${s.music ? " · music" : ""}`, s.mine ? WHO.find(([k]) => k === s.visibility)?.[1] : "Shared with you"].join(" · "))}</span>
  </button></li>`).join("")}</ul>`;
}
const hostOf = (u) => { try { return new URL(u).hostname; } catch { return ""; } };

function linkHTML() {
  const b = st.b;
  return `<div class="tm-build-form">
    <p class="ui-secondary">When Claude makes you something on claude.ai from your photos, such as an interactive slideshow (an artifact), paste its link here to keep it with your shows. Copy the link from the artifact's Share or Publish button. It opens only for people it's shared with on claude.ai; slideshows saved by Claude through Hawalius appear here by themselves.</p>
    <label>Title<input class="ui-input" data-f="title" value="${esc(b.title)}" maxlength="100"></label>
    <label>Address<input class="ui-input" data-f="url" value="${esc(b.url)}" placeholder="https://claude.ai/…" inputmode="url"></label>
    <fieldset class="tm-saved-trips"><legend class="ui-footnote ui-secondary">Trips it's from (so it shows with them)</legend>${TM.trips().map((t) => `<label class="tm-walk-check"><input type="checkbox" data-link-trip="${esc(t.id)}"${(b.trips || []).includes(t.id) ? " checked" : ""}> ${esc(tripName(t))}</label>`).join("")}</fieldset>
    <label>Cover photo (optional)<select class="tm-select" data-f="cover">${options([["", "None"], ...coverChoices()], b.cover || "")}</select></label>
    <label>Who can see it<select class="tm-select" data-f="visibility">${options(WHO.slice(0, 2), b.visibility)}</select></label>
    <div class="tm-walk-actions"><button class="ui-button ui-button--primary" data-act="save-link">Save link</button>${b.id ? '<button class="ui-button ui-button--destructive" data-act="delete">Delete</button>' : ""}</div>
    <p class="ui-footnote ui-secondary" aria-live="polite">${esc(st.msg)}</p></div>`;
}
const coverChoices = () => TM.trips().flatMap((t) => { const h = t.hero || t.stops.find((s) => s.hero)?.hero; return h ? [[h, tripName(t)]] : []; });

function buildHTML() {
  const b = st.b, idea = window.Shows.IDEAS.find((x) => x.id === b.idea) || window.Shows.IDEAS[0];
  const names = people();
  const ask = idea.ask;
  const trips = TM.trips();
  const years = [...new Set(trips.flatMap((t) => window.PhotoFilter.entriesOf([t]).map((x) => String(x.p.taken || "").slice(0, 4)).filter(Boolean)))].sort().reverse();
  const field = ask === "person" ? `<label>Who${names.length ? `<select class="tm-select" data-f="person">${opts(options(names.map((n) => [n, n]), b.person))}</select>` : `<span class="ui-secondary">Name people in the Photo manager first (Tag people). Only a trip's admins can see who is in its photos.</span>`}</label>`
    : ask === "people" ? `<label>Who<select class="tm-select" data-f="person">${opts(options(names.map((n) => [n, n]), b.person))}</select></label><label>And<select class="tm-select" data-f="person2">${opts(options(names.map((n) => [n, n]), b.person2))}</select></label>`
    : ask === "trip" ? `<label>Trip<select class="tm-select" data-f="trip">${opts(options(trips.map((t) => [t.id, tripName(t)]), b.trip))}</select></label>`
    : ask === "year" ? `<label>Year<select class="tm-select" data-f="year">${opts(options(years.map((y) => [y, y]), b.year))}</select></label>`
    : ask === "place" ? `<label>Where<select class="tm-select" data-f="place">${opts(options(trips.flatMap((t) => t.stops.map((s) => [`${s.lat},${s.lng}`, `${s.name} (${tripName(t)})`])), b.place))}</select></label>`
    : `<label>Tags<input class="ui-input" data-f="tags" value="${esc(b.tags || "")}" placeholder="beach, sunset"></label>`;
  const picks = b.items || [];
  const n = picks.filter((x) => x.src).length;
  return `<div class="tm-build">
  <div class="tm-build-form">
    <label>Idea<select class="tm-select" data-f="idea">${options(window.Shows.IDEAS.map((x) => [x.id, x.title]), b.idea)}</select></label>
    <p class="ui-footnote ui-secondary">${esc(idea.how)}</p>
    ${field}
    <label>Photos per group<input class="ui-input" type="number" min="1" max="12" data-f="per" value="${b.per}"></label>
    <label class="tm-walk-check"><input type="checkbox" class="ui-check" data-f="ages"${b.ages ? " checked" : ""}> Show ages, where a birthday is set</label>
    <div><span class="ui-section-label">Music</span><div data-music></div></div>
    <label>Pace<select class="tm-select" data-f="pace">${options(PACE, b.pace)}</select></label>
    ${b.pace === "seconds" ? `<label>Seconds a photo<input class="ui-input" type="number" min="1.5" max="20" step="0.5" data-f="seconds" value="${b.seconds}"></label>` : ""}
    <label>Title<input class="ui-input" data-f="title" value="${esc(b.title)}" maxlength="100"></label>
    <label>Who can watch<select class="tm-select" data-f="visibility">${options(WHO, b.visibility)}</select></label>
    <div class="tm-walk-actions">
      <button class="ui-button ui-button--primary" data-act="save"${n ? "" : " disabled"}>Save</button>
      <button class="ui-button tm-pill" data-act="play"${n ? "" : " disabled"}>${PLAY}<span>Play</span></button>
      ${b.id ? '<button class="ui-button ui-button--destructive" data-act="delete">Delete</button>' : ""}
    </div>
    <p class="ui-footnote ui-secondary" aria-live="polite">${esc(st.msg)}</p>
    ${b.link ? `<p class="ui-footnote">Link: <a href="${esc(b.link)}" target="_blank" rel="noopener">${esc(b.link)}</a></p>` : ""}
  </div>
  <div>
    <p class="ui-secondary tm-build-fit" aria-live="polite">${n ? `${n} photos.` : "Choose who or what it's about to pick photos."}</p>
    <ul class="tm-build-picks">${picks.map((x, k) => x.card ? `<li><div class="tm-build-card">${esc(x.card.title)}</div></li>`
      : `<li><button data-drop="${k}" aria-label="Take out this photo" title="Take out"><img src="${esc(x.thumb || x.src)}" alt="${esc(x.label || "")}" loading="lazy"></button><p>${esc(x.label || "")}</p></li>`).join("")}</ul>
  </div></div>`;
}

// How many photos the chosen song holds, beside how many are picked.
async function fitLine() {
  const b = st?.b, el = page().querySelector(".tm-build-fit");
  if (!b || !el) return;
  const n = (b.items || []).filter((x) => x.src).length;
  if (!b.music || b.pace !== "beat") { el.textContent = n ? `${n} photos.` : el.textContent; return; }
  el.textContent = "Finding the beat…";
  b.beats = await TM.music.beats(b.music).catch(() => null);
  if (st?.b !== b) return;
  const plan = b.beats ? window.ShowPlayer.plan({ items: b.items, music: { beats: b.beats }, pace: "beat" }) : null;
  el.textContent = plan ? `${n} photos. The song holds about ${plan.fits} slides at a comfortable pace${plan.dropped ? `; ${plan.dropped} won't fit, so take some out or pick a longer song` : ""}.` : `${n} photos.`;
}

// ---------- Picking ----------
function pick() {
  const b = st.b, S = window.Shows, F = window.PhotoFilter;
  const idea = S.IDEAS.find((x) => x.id === b.idea) || S.IDEAS[0];
  const entries = F.entriesOf(TM.trips());
  const f = { ...idea.find };
  if (idea.ask === "person") { if (!b.person) { b.items = []; return; } f.people = [b.person]; if (b.idea !== "person-years") delete f.alone; }
  if (idea.ask === "people") { if (!b.person || !b.person2) { b.items = []; return; } f.people = [b.person, b.person2]; }
  if (idea.ask === "trip") { if (!b.trip) { b.items = []; return; } f.trips = [b.trip]; }
  if (idea.ask === "year") { if (!b.year) { b.items = []; return; } f.years = [b.year]; }
  if (idea.ask === "place") { if (!b.place) { b.items = []; return; } const [lat, lng] = b.place.split(",").map(Number); f.near = { lat, lng, km: 5 }; }
  if (idea.ask === "tags") { const t = String(b.tags || "").split(",").map((x) => x.trim()).filter(Boolean); if (!t.length) { b.items = []; return; } f.tags = t; }
  let list = S.findPhotos(entries, st.signals, f);
  // "Alone" can be too strict for someone rarely on their own: fall back to every photo of them.
  if (f.alone && list.length < 6) list = S.findPhotos(entries, st.signals, { ...f, alone: false });
  const born = b.person ? S.birthdays(st.signals)[b.person] : null;
  const { groups } = S.pickPhotos(list, st.signals, { ...idea.pick, per_group: b.per, born, min_similarity: 0.8 });
  const items = [];
  for (const g of groups) {
    if (!g.picked.length) continue;
    const x = g.picked[0];
    const card = idea.cards === "year" ? { title: g.key, ...(b.ages && born && b.person ? { sub: S.ageText(b.person, S.ageOn(born, x.p.taken)) } : {}) }
      : idea.cards === "age" ? { title: S.ageText(b.person, +g.key), sub: g.key === "?" ? "" : String(x.p.taken || "").slice(0, 4) }
      : idea.cards === "trip" ? { title: tripBareName(x.t.title), sub: String(x.p.taken || "").slice(0, 4) }
      : idea.cards === "stop" ? { title: x.s?.name || tripBareName(x.t.title) } : null;
    if (card && groups.length > 1) items.push({ card: { title: String(card.title), ...(card.sub ? { sub: String(card.sub) } : {}) } });
    for (const y of g.picked) items.push(itemOf(y, b));
  }
  b.items = items;
  if (!b.title || b.autoTitle) { b.title = titleFor(idea, b); b.autoTitle = true; }
}
function itemOf(x, b) {
  const spot = [...(x.s?.places || []), ...(x.s?.arrive?.waypoints || [])].find((q) => q.id === x.p.at);
  const d = String(x.p.taken || "").slice(0, 10);
  const when = /^\d{4}-\d\d/.test(d) ? `${MONTHS[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}` : "";
  const label = [x.p.caption, spot?.name || x.s?.name, when].filter(Boolean).join(" · ");
  return { src: x.p.src, thumb: x.p.thumb, w: x.p.w, h: x.p.h, taken: x.p.taken, trip: x.t.id, stop: x.s?.id, label, caption: label };
}
const titleFor = (idea, b) => idea.ask === "person" ? (idea.id === "birthdays" ? `${b.person}'s birthdays` : idea.id === "person-ages" ? `${b.person}, growing up` : `${b.person} over the years`)
  : idea.ask === "people" ? `${b.person} and ${b.person2}` : idea.ask === "trip" ? `Best of ${(() => { const t = TM.trips().find((x) => x.id === b.trip); return t ? tripName(t) : "the trip"; })()}`
  : idea.ask === "year" ? `${b.year} in review` : idea.ask === "place" ? "Same place, different years" : `${b.tags}`.replace(/(^|, )(\w)/g, (m, a, c) => a + c.toUpperCase());

// ---------- Actions ----------
function newBuild(over = {}) {
  st.b = { idea: "person-years", person: "", person2: "", trip: TM.current?.().trip?.id || "", year: "", place: "", tags: "", per: 2, ages: true, music: null, pace: "beat", seconds: 4, title: "", visibility: "me", items: [], autoTitle: true, ...over };
  st.view = "build";
  st.msg = "";
}
async function edit(id) {
  const r = await fetch(`api/shows/${encodeURIComponent(id)}`).catch(() => null);
  if (!r?.ok) return;
  const s = await r.json();
  if (s.kind === "link") { st.b = { id: s.id, title: s.title, url: s.url, cover: s.cover, visibility: s.visibility, trips: s.trips || [] }; st.view = "link"; return render(); }
  newBuild({ id: s.id, title: s.title, music: s.music, pace: s.pace || "beat", seconds: s.seconds || 4, visibility: s.visibility, ages: !!s.ages, autoTitle: false, link: s.link,
    items: s.items.map((x) => (x.card ? { card: x.card } : { ...x, label: x.caption || "" })) });
  render();
  fitLine();
}
async function playShow(id) {
  const r = await fetch(`api/shows/${encodeURIComponent(id)}`).catch(() => null);
  if (!r?.ok) return;
  const s = await r.json();
  const beats = s.music ? await TM.music.beats(s.music, { show: s.id }).catch(() => null) : null;
  window.ShowPlayer.play({ title: s.title, items: s.items.map((x) => (x.card ? x : { ...x, label: x.caption || "" })), music: s.music ? { src: TM.music.url(s.music, { show: s.id }), beats } : null,
    pace: s.pace === "beat" && !beats ? "seconds" : s.pace, seconds: s.seconds, place: "full" });
}
async function preview() {
  const b = st.b;
  const beats = b.music ? b.beats || await TM.music.beats(b.music).catch(() => null) : null;
  window.ShowPlayer.play({ title: b.title, items: b.items, music: b.music ? { src: TM.music.url(b.music), beats } : null, pace: b.pace === "beat" && !beats ? "seconds" : b.pace, seconds: b.seconds, place: "full" });
}
const newId = (title) => `${String(title).toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "show"}-${Math.random().toString(36).slice(2, 7)}`;
async function save(kind) {
  const b = st.b;
  const id = b.id || newId(b.title || "show");
  const body = kind === "link" ? { kind, title: b.title, url: b.url, cover: b.cover || null, visibility: b.visibility || "me", trips: b.trips || [] }
    : { kind, title: b.title || "Slideshow", visibility: b.visibility, music: b.music || null, pace: b.pace, seconds: +b.seconds || 4, ages: !!b.ages,
      items: b.items.map((x) => (x.card ? { card: x.card } : { src: x.src, ...(x.caption ? { caption: x.caption.slice(0, 140) } : {}) })) };
  st.msg = "Saving…"; render();
  const r = await fetch(`api/shows/${encodeURIComponent(id)}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  const j = r ? await r.json().catch(() => ({})) : {};
  if (!r?.ok) { st.msg = `Couldn't save: ${j.error || "the site didn't answer"}.${j.problems ? " " + j.problems.join(" ") : ""}`; return render(); }
  b.id = id; b.link = j.link || null;
  st.msg = kind === "link" ? "Saved." : b.visibility === "link" ? "Saved. Anyone with the link below can watch it until you change who can watch." : "Saved.";
  render();
  loadShows();
}
async function remove() {
  const b = st.b;
  if (!b.id) return;
  const r = await fetch(`api/shows/${encodeURIComponent(b.id)}`, { method: "DELETE" }).catch(() => null);
  if (r?.ok) { st.view = "list"; st.msg = ""; render(); loadShows(); }
}

function click(e) {
  const a = e.target.closest("[data-act]")?.dataset.act;
  if (a === "back") { if (st.view === "list") return close(); st.view = "list"; st.msg = ""; return render(); }
  if (a === "new") { newBuild(); return render(); }
  if (a === "link") { st.b = { title: "", url: "", cover: "", visibility: "me", trips: TM.current?.().trip ? [TM.current().trip.id] : [] }; st.view = "link"; st.msg = ""; return render(); }
  if (a === "save") return save("slideshow");
  if (a === "save-link") return save("link");
  if (a === "play") return preview();
  if (a === "delete") return remove();
  const wk = e.target.closest("[data-walk]");
  if (wk) {
    const t = TM.trips().find((x) => x.id === wk.dataset.walk), x = t?.walkthroughs?.find((y) => y.id === wk.dataset.walkId);
    if (t && x) { close(); TM.playWalk(t, x); }
    return;
  }
  const show = e.target.closest("[data-show]")?.dataset.show;
  if (show) {
    const s = st.shows.find((x) => x.id === show);
    if (s?.kind === "link") return window.open(s.url, "_blank", "noopener");
    return s?.mine ? edit(show) : playShow(show);
  }
  const drop = e.target.closest("[data-drop]")?.dataset.drop;
  if (drop != null) { st.b.items.splice(+drop, 1); st.b.items = st.b.items.filter((x, k, all) => !(x.card && (!all[k + 1] || all[k + 1].card))); render(); fitLine(); }
}
function change(e) {
  if (st && "tripsAll" in e.target.dataset) { st.trips = new Set(e.target.checked ? TM.trips().map((t) => t.id) : []); return render(); }
  if (st && e.target.dataset.trip) { st.trips[e.target.checked ? "add" : "delete"](e.target.dataset.trip); return render(); }
  if (st?.b && e.target.dataset.linkTrip) { const id = e.target.dataset.linkTrip, l = new Set(st.b.trips || []); l[e.target.checked ? "add" : "delete"](id); st.b.trips = [...l]; return; }
  const f = e.target.dataset.f;
  if (!f || !st?.b) return;
  const b = st.b;
  b[f] = e.target.type === "checkbox" ? e.target.checked : e.target.type === "number" ? +e.target.value : e.target.value;
  if (f === "title") b.autoTitle = false;
  if (st.view === "build" && ["idea", "person", "person2", "trip", "year", "place", "tags", "per", "ages"].includes(f)) { pick(); render(); fitLine(); }
  else if (f === "pace") { render(); fitLine(); }
}
function input(e) { const f = e.target.dataset.f; if (st?.b && (f === "title" || f === "url")) { st.b[f] = e.target.value; if (f === "title") st.b.autoTitle = false; } }

addEventListener("keydown", (e) => { if (st && e.key === "Escape" && !document.querySelector(".tm-show")) { e.preventDefault(); if (st.view === "list") close(); else { st.view = "list"; render(); } } });
TM.openShows = open;
TM.showsOpen = () => !!st;
TM.playShow = playShow;
}
