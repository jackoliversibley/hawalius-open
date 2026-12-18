// Music for slideshows and walkthroughs: the tracks someone can pick (their own uploads, and the site's for a site
// admin), uploading a track, and working out a track's music map (beats, bars, phrases, loudness) in the browser the
// first time it's used (scripts/beats.mjs as window.Beats). The map is saved beside the track, so it's only done once.
// worker/shows.js serves and stores them.
{
const TM = window.TM;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
let tracks = null;
const maps = new Map();

async function list(fresh) {
  if (tracks && !fresh) return tracks;
  const r = await fetch("api/music").catch(() => null);
  tracks = r?.ok ? await r.json() : [];
  return tracks;
}
// Where a track plays from. via: { trip } or { show } when it's someone else's track in a walkthrough or show.
const url = (m, via = {}) => `api/music/${encodeURIComponent(m.owner)}/${encodeURIComponent(m.id)}${via.trip ? `?trip=${encodeURIComponent(via.trip)}` : via.show ? `?show=${encodeURIComponent(via.show)}` : ""}`;
const beatsUrl = (m, via = {}) => url(m, via).replace(/(\?|$)/, "/beats$1");

// Mono samples at about 11 kHz, which is plenty for finding beats and four times quicker than the file's own rate.
async function samplesOf(buf) {
  const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const ctx = new Ctx(1, 1, 44100);
  const audio = await new Promise((ok, no) => { const p = ctx.decodeAudioData(buf, ok, no); if (p?.then) p.then(ok, no); });
  const step = Math.max(1, Math.round(audio.sampleRate / 11025)), n = Math.floor(audio.length / step);
  const out = new Float32Array(n), chans = [...Array(audio.numberOfChannels)].map((_, c) => audio.getChannelData(c));
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (const ch of chans) for (let k = 0; k < step; k++) s += ch[i * step + k] || 0;
    out[i] = s / (chans.length * step);
  }
  return { samples: out, rate: audio.sampleRate / step };
}

// A track's music map: saved, or worked out now (and saved, when it's yours).
async function beats(m, via = {}, onStep = () => {}) {
  const k = `${m.owner}/${m.id}`;
  if (maps.has(k)) return maps.get(k);
  const r = await fetch(beatsUrl(m, via)).catch(() => null);
  if (r?.ok) { const b = await r.json(); maps.set(k, b); return b; }
  onStep("Finding the beat…");
  const a = await fetch(url(m, via));
  if (!a.ok) return null;
  const { samples, rate } = await samplesOf(await a.arrayBuffer());
  const b = window.Beats.analyse(samples, rate);
  maps.set(k, b);
  const mine = (tracks || []).some((t) => t.owner === m.owner && t.id === m.id);
  if (mine) {
    await fetch(beatsUrl(m), { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).catch(() => {});
    const t = tracks.find((x) => x.owner === m.owner && x.id === m.id);
    if (t) t.analysed = true;
  }
  return b;
}

const slug = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "track";
// Upload a track of your own (M4A or MP3, up to 25 MB).
async function upload(file, onStep = () => {}) {
  const type = /\.mp3$/i.test(file.name) ? "audio/mpeg" : /\.(m4a|aac|mp4)$/i.test(file.name) ? "audio/mp4" : file.type;
  if (!["audio/mpeg", "audio/mp4", "audio/x-m4a", "audio/aac"].includes(type)) throw new Error("Choose an M4A or MP3 file");
  if (file.size > 25 * 1024 * 1024) throw new Error("Tracks can be up to 25 MB");
  const name = file.name.replace(/\.[^.]+$/, "");
  const [artist, title] = name.includes(" - ") ? name.split(" - ", 2) : ["", name];
  const buf = await file.arrayBuffer();
  let duration = 0, map = null;
  try { onStep("Finding the beat…"); const s = await samplesOf(buf.slice(0)); map = window.Beats.analyse(s.samples, s.rate); duration = map.duration; } catch {}
  onStep("Uploading…");
  const taken = new Set((await list()).map((t) => t.id));
  let id = slug(name), n = 2;
  while (taken.has(id)) id = `${slug(name)}-${n++}`;
  const q = new URLSearchParams({ title: title.trim(), artist: artist.trim(), duration: String(Math.round(duration)) });
  const r = await fetch(`api/music/${id}?${q}`, { method: "PUT", headers: { "content-type": type }, body: buf });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(out.error || "Upload failed");
  if (map) { await fetch(`api/music/${encodeURIComponent(out.owner)}/${id}/beats`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(map) }).catch(() => {}); maps.set(`${out.owner}/${id}`, map); }
  await list(true);
  return { owner: out.owner, id };
}

const mins = (s) => (s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}` : "");
// A track picker: None, then each track (artist, title, length), and Upload a track. onPick({ owner, id } | null).
// o.auto adds "Choose for me" (onPick("auto")), a track that suits the mood, picked when it plays. o.multi picks
// several songs to play one after another (onPick([{ owner, id }, ...]), in the order they were picked).
function picker(host, chosen, onPick, o = {}) {
  const draw = (msg = "") => {
    const ts = tracks || [];
    const list = Array.isArray(chosen) ? chosen : chosen && chosen !== "auto" ? [chosen] : [];
    const at = (t) => list.findIndex((m) => t.owner === m.owner && t.id === m.id);
    const on = (t) => at(t) >= 0;
    const total = list.reduce((n, m) => n + (ts.find((t) => t.owner === m.owner && t.id === m.id)?.duration || 0), 0);
    host.innerHTML = `${o.multi ? `<p class="ui-footnote ui-secondary">${list.length > 1 ? `${list.length} songs, ${mins(total)} in all, played in the order picked.` : "Pick more than one to play them one after another."}</p>` : ""}<div class="ui-group tm-music-list" role="listbox" aria-label="Music">
      ${o.auto ? `<button class="ui-row tm-music-row" role="option" aria-selected="${chosen === "auto"}" data-track="auto"><span class="ui-row-main"><span class="ui-row-title">Choose for me</span><span class="ui-row-meta ui-secondary">A track that suits it</span></span></button>` : ""}
      <button class="ui-row tm-music-row" role="option" aria-selected="${!chosen}" data-track=""><span class="ui-row-main"><span class="ui-row-title">No music</span></span></button>
      ${ts.map((t) => `<button class="ui-row tm-music-row" role="option" aria-selected="${on(t)}" data-track="${esc(t.owner)}/${esc(t.id)}"><span class="ui-row-main"><span class="ui-row-title">${esc(t.title)}</span>${t.library || t.artist ? `<span class="ui-row-meta ui-secondary">${esc(t.library ? ["Built in", ...(t.moods || []).slice(0, 2)].join(" · ") : t.artist)}</span>` : ""}</span><span class="ui-row-trail ui-secondary ui-num">${o.multi && list.length > 1 && on(t) ? `<span class="ui-chip">${at(t) + 1}</span> ` : ""}${esc(mins(t.duration))}</span></button>`).join("")}
    </div>
    <label class="ui-button tm-pill tm-music-up"><input type="file" accept=".m4a,.mp3,.aac,audio/mp4,audio/mpeg" hidden>Upload a track</label>
    <p class="ui-footnote ui-secondary tm-music-msg" aria-live="polite">${esc(msg || (ts.length ? "Your tracks are private: others only hear one in a show or walkthrough you put it in." : "No tracks yet. Upload an M4A or MP3 of your own."))}</p>`;
  };
  host.onclick = (e) => {
    const b = e.target.closest("[data-track]");
    if (!b) return;
    const [owner, id] = b.dataset.track ? b.dataset.track.split("/") : [];
    if (o.multi && owner) {
      const now = Array.isArray(chosen) ? chosen : chosen && chosen !== "auto" ? [chosen] : [];
      const k = now.findIndex((m) => m.owner === owner && m.id === id);
      const next = k >= 0 ? now.filter((_, j) => j !== k) : [...now, { owner, id }].slice(0, 8);
      chosen = next.length > 1 ? next : next[0] || null;
    } else chosen = b.dataset.track === "auto" ? "auto" : owner ? { owner, id } : null;
    draw();
    onPick(chosen);
  };
  host.onchange = async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try { chosen = await upload(f, (m) => draw(m)); draw("Uploaded."); onPick(chosen); }
    catch (err) { draw(err.message); }
  };
  draw("Loading…");
  list().then(() => draw());
}

TM.music = { list, url, beats, upload, picker, mins };
}
