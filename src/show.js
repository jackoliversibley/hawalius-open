// The show player: plays a slideshow (or a walkthrough's photos over the map) as slides that change on the music's
// beats. Slides are one photo, two, three, a grid of four or a mosaic, a title card, or a map moment; each comes in
// with its own transition (cut, fade, push, zoom, build, match, fly), finishing on the beat. The layouts, transitions
// and timing are worked out by scripts/shows.mjs (window.Shows) from scripts/beats.mjs's music map.
//
//   ShowPlayer.play({ title, items, music: { src, beats } | null, pace, seconds, place: "full" | "right" | "top",
//                     layouts, onMap(stop index, seconds) -> Promise, onClose })
//
// items: [{ src, thumb, w, h, taken, label } | { card: { title, sub } } | { map: stop index }]. It runs on its own
// (the shared show page, src/show-page.js) as well as in the app, so it needs nothing from the app.
window.ShowPlayer = (() => {
const S = () => window.Shows;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const TRANS = { cut: 0, fade: 0.6, float: 0.9, push: 0.55, zoom: 0.6, build: 0.45, match: 0.7, fly: 0.5 };
const ICON = {
  close: '<path d="M18 6 6 18M6 6l12 12"/>', back: '<path d="m15 18-6-6 6-6"/>', next: '<path d="m9 18 6-6-6-6"/>',
  play: '<path d="M7 4v16l13-8z"/>', pause: '<path d="M7 4h3v16H7zM14 4h3v16h-3z"/>',
  sound: '<path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 6a9 9 0 0 1 0 12"/>', mute: '<path d="M11 5 6 9H3v6h3l5 4z"/><path d="m22 9-6 6M16 9l6 6"/>',
};
const icon = (k) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;

// Plans the slides: layouts, transitions and times.
function plan(o) {
  const items = o.items.map((it) => (it.card ? { card: it.card, side: it.side } : it.map != null ? { map: it.map, side: it.side } : { photo: it, group: it.group ?? it.stop ?? it.trip, hero: it.hero, layout: it.layout, transition: it.transition, side: it.side }));
  let slides = S().layoutSlides(items, { layouts: o.layouts === "one" ? "one" : "auto", column: o.place === "right" });
  const beats = o.pace === "beat" ? o.music?.beats : null;
  const draft = S().timeSlides(slides, beats, { seconds: o.seconds, stretch: o.stretch });
  slides = S().chooseTransitions(draft.slides, (n) => window.Beats?.loudAt?.(beats, draft.slides[n]?.at || 0) ?? 0.5, { match: o.match });
  // One way in and out for every slide (a walkthrough's photos float in and float away over the map).
  if (o.transition) slides = slides.map((s) => ({ ...s, transition: o.transition }));
  return { slides, fits: draft.fits, length: draft.length, dropped: draft.dropped || 0 };
}

function slideHTML(s, o) {
  if (s.layout === "card") return `<div class="tm-slide-card"><h2 class="ui-large-title">${esc(s.card.title)}</h2>${s.card.sub ? `<p class="ui-headline ui-secondary">${esc(s.card.sub)}</p>` : ""}</div>`;
  if (s.layout === "map") return "";
  const fig = (p, k) => `<figure class="tm-slide-ph" style="--k:${k};${p.w && p.h ? `--ar:${p.w}/${p.h}` : ""}"><img src="${esc(p.src)}" alt="${esc(p.caption || p.label || "")}" decoding="async"></figure>`;
  const label = s.photos.length === 1 ? s.photos[0].label : [...new Set(s.photos.map((p) => p.label).filter(Boolean))].slice(0, 1).join("");
  return `<div class="tm-slide-grid">${s.photos.map(fig).join("")}</div>${label && o.labels !== false ? `<p class="tm-slide-label ui-footnote">${esc(label)}</p>` : ""}`;
}

function play(o) {
  const root = document.createElement("div");
  root.className = `tm-show tm-show-${o.place || "full"}`;
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-label", o.title || "Slideshow");
  root.innerHTML = `<div class="tm-show-stage" aria-live="off"></div>
    <div class="tm-show-bar" role="toolbar" aria-label="Show controls">
      <button class="ui-button ui-button--icon" data-k="close" aria-label="Close (Esc)" title="Close  Esc">${icon("close")}</button>
      <button class="ui-button ui-button--icon" data-k="back" aria-label="Back (←)" title="Back  ←">${icon("back")}</button>
      <button class="ui-button ui-button--icon" data-k="play" aria-label="Pause (Space)" title="Play or pause  Space">${icon("pause")}</button>
      <button class="ui-button ui-button--icon" data-k="next" aria-label="Next (→)" title="Next  →">${icon("next")}</button>
      ${o.music ? `<button class="ui-button ui-button--icon" data-k="mute" aria-label="Mute (M)" title="Sound on or off  M">${icon("sound")}</button>` : ""}
      <span class="ui-footnote ui-secondary tm-show-count ui-num"></span>
    </div>
    <button class="tm-show-start" hidden><span class="ui-button ui-button--primary tm-pill">Tap to play</span></button>`;
  (o.host || document.body).append(root);
  const stage = root.querySelector(".tm-show-stage");
  let { slides } = plan(o);
  const audio = o.music?.src ? Object.assign(new Audio(o.music.src), { preload: "auto" }) : null;
  let shown = -1, paused = false, raf = 0, startAt = performance.now(), pausedAt = 0, closed = false, mapWait = null;
  const clickPace = o.pace === "click";
  // Clicking through yourself: the music is a soundtrack that loops on.
  if (audio && (clickPace || o.loop)) audio.loop = true;
  const now = () => (audio && !audio.paused ? audio.currentTime : (paused ? pausedAt : (performance.now() - startAt) / 1000));
  const count = () => { const n = slides.filter((s) => s.layout !== "map" && s.layout !== "card").length; const at = slides.slice(0, shown + 1).filter((s) => s.layout !== "map" && s.layout !== "card").length; root.querySelector(".tm-show-count").textContent = n ? `${at} of ${n}` : ""; };

  function show(k, instant) {
    if (k < 0 || k >= slides.length || closed) return;
    const s = slides[k];
    const prev = stage.querySelector(".tm-slide.on");
    const el = document.createElement("div");
    const t = reduced() || instant ? "cut" : s.transition || "fade";
    el.className = `tm-slide tm-l-${s.layout} tm-t-${t}`;
    el.style.setProperty("--dur", `${Math.max(1, s.dur || 4)}s`);
    el.style.setProperty("--t", `${TRANS[t] ?? 0.5}s`);
    const beat = o.music?.beats?.tempo ? 60 / o.music.beats.tempo : 0.4;
    el.style.setProperty("--beat", `${Math.min(0.6, beat)}s`);
    el.innerHTML = slideHTML(s, o);
    stage.append(el);
    requestAnimationFrame(() => { el.classList.add("on"); if (prev) { prev.classList.remove("on"); prev.classList.add(`off`, `tm-t-${t}`); setTimeout(() => prev.remove(), (TRANS[t] || 0.1) * 1000 + 400); } });
    root.classList.toggle("tm-show-mapping", s.layout === "map");
    // Beside the map, the photos can move from one side to the other (a walkthrough's stops take turns).
    if (s.side && o.place === "right") { root.classList.toggle("tm-show-left", s.side === "left"); root.classList.toggle("tm-show-right", s.side !== "left"); }
    shown = k;
    count();
    // Warm the next few photos.
    for (const n of slides.slice(k + 1, k + 4)) for (const p of n.photos || []) { const i = new Image(); i.decoding = "async"; i.src = p.src; }
    if (s.layout === "map" && o.onMap) { mapWait = Promise.resolve(o.onMap(s.map, s.dur || 3)).catch(() => {}); }
  }

  function tick() {
    if (closed) return;
    raf = requestAnimationFrame(tick);
    if (paused || clickPace) return;
    const t = now();
    let k = shown;
    while (k + 1 < slides.length && t >= slides[k + 1].at - (TRANS[slides[k + 1].transition] || 0) * 0.5) k++;
    if (k !== shown) show(k);
    const last = slides.at(-1);
    if (last && t >= last.at + last.dur + 0.3 && !audio?.loop) end();
  }
  function end() {
    if (closed || root.classList.contains("tm-show-ended")) return;
    root.classList.add("tm-show-ended");
    // No end card (a walkthrough): the last photo floats away, the music fades, and you're back where you were.
    if (o.endCard === false) {
      stage.querySelectorAll(".tm-slide.on").forEach((x) => { x.classList.remove("on"); x.classList.add("off"); });
      if (audio) { const fade = setInterval(() => { audio.volume = Math.max(0, audio.volume - 0.1); if (audio.volume <= 0.01) clearInterval(fade); }, 80); }
      setTimeout(close, 1100);
      return;
    }
    if (audio) { const fade = setInterval(() => { audio.volume = Math.max(0, audio.volume - 0.08); if (audio.volume <= 0.01) { clearInterval(fade); audio.pause(); } }, 80); }
    const card = document.createElement("div");
    card.className = "tm-slide tm-l-card tm-t-fade";
    card.innerHTML = `<div class="tm-slide-card"><h2 class="ui-large-title">${esc(o.title || "The end")}</h2><p><button class="ui-button tm-pill" data-k="again">Play again</button></p></div>`;
    stage.append(card);
    requestAnimationFrame(() => { stage.querySelectorAll(".tm-slide.on").forEach((x) => x.classList.remove("on")); card.classList.add("on"); });
    o.onEnd?.();
  }
  function seek(k) {
    k = Math.max(0, Math.min(slides.length - 1, k));
    root.classList.remove("tm-show-ended");
    stage.querySelectorAll(".tm-slide").forEach((x) => { if (!x.classList.contains("on")) x.remove(); });
    const t = slides[k].at;
    if (audio && !clickPace) { try { audio.currentTime = t; } catch {} if (!paused) audio.play().catch(() => {}); }
    startAt = performance.now() - t * 1000; pausedAt = t;
    show(k, true);
  }
  function setPaused(v) {
    paused = v;
    if (v) { pausedAt = now(); audio?.pause(); }
    else { startAt = performance.now() - pausedAt * 1000; audio?.play().catch(() => {}); }
    const b = root.querySelector('[data-k="play"]');
    b.innerHTML = icon(v ? "play" : "pause");
    b.setAttribute("aria-label", v ? "Play (Space)" : "Pause (Space)");
  }
  function close() {
    if (closed) return;
    closed = true;
    cancelAnimationFrame(raf);
    audio?.pause();
    removeEventListener("keydown", key, true);
    root.remove();
    o.onClose?.();
  }
  function key(e) {
    if (e.metaKey || e.ctrlKey || e.altKey || e.target.closest?.("input, textarea, select")) return;
    const k = { Escape: "close", ArrowLeft: "back", ArrowRight: "next", " ": "play", m: "mute", M: "mute" }[e.key];
    if (!k) return;
    e.preventDefault(); e.stopPropagation();
    act(k);
  }
  function act(k) {
    if (k === "close") return close();
    if (k === "again") { if (audio) audio.volume = 1; return seek(0); }
    if (k === "next") return seek(shown + 1);
    if (k === "back") return seek(shown - 1);
    if (k === "play") return setPaused(!paused);
    if (k === "mute" && audio) { audio.muted = !audio.muted; root.querySelector('[data-k="mute"]').innerHTML = icon(audio.muted ? "mute" : "sound"); }
  }
  root.addEventListener("click", (e) => { const b = e.target.closest("[data-k]"); if (b) act(b.dataset.k); });
  addEventListener("keydown", key, true);
  // The controls fade when the pointer rests.
  let idle = 0;
  const wake = () => { root.classList.remove("tm-show-idle"); clearTimeout(idle); idle = setTimeout(() => root.classList.add("tm-show-idle"), 2200); };
  root.addEventListener("pointermove", wake);
  wake();
  // Swipe on a phone: left for next, right for back.
  let sx = null;
  stage.addEventListener("pointerdown", (e) => { sx = e.clientX; });
  stage.addEventListener("pointerup", (e) => { if (sx == null) return; const d = e.clientX - sx; sx = null; if (Math.abs(d) > 50) act(d < 0 ? "next" : "back"); });

  function begin() {
    startAt = performance.now();
    if (audio) audio.play().catch(() => { root.querySelector(".tm-show-start").hidden = false; setPaused(true); });
    show(0, true);
    tick();
  }
  root.querySelector(".tm-show-start").addEventListener("click", (e) => { e.currentTarget.hidden = true; setPaused(false); });
  begin();
  return { close, pause: () => setPaused(true), resume: () => setPaused(false), next: () => act("next"), get slides() { return slides; }, replan(next) { o = { ...o, ...next }; slides = plan(o).slides; } };
}

return { play, plan };
})();
