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
  const items = o.items.map((it) => (it.card ? { card: it.card, side: it.side } : it.map != null ? { map: it.map, side: it.side, along: it.along, corner: it.corner } : { photo: it, group: it.group ?? it.stop ?? it.trip, hero: it.hero, layout: it.layout, transition: it.transition, side: it.side }));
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

// Several songs as one: an Audio-like object (currentTime, paused, play, pause, volume, muted, loop) that plays them
// one after another, its time counted from the start of the first.
function playlist(srcs, starts = []) {
  const els = srcs.map((src) => Object.assign(new Audio(src), { preload: "auto" }));
  let i = 0, vol = 1, muted = false;
  const off = (k) => starts[k] ?? els.slice(0, k).reduce((n, a) => n + (a.duration || 0), 0);
  const me = {
    loop: false,
    get paused() { return els[i].paused; },
    get currentTime() { return off(i) + els[i].currentTime; },
    set currentTime(t) {
      let k = els.length - 1;
      while (k > 0 && off(k) > t) k--;
      if (k !== i) { els[i].pause(); i = k; }
      try { els[i].currentTime = Math.max(0, t - off(i)); } catch {}
    },
    play() { return els[i].play(); },
    pause() { els[i].pause(); },
    get volume() { return vol; }, set volume(v) { vol = v; els.forEach((a) => (a.volume = v)); },
    get muted() { return muted; }, set muted(v) { muted = v; els.forEach((a) => (a.muted = v)); },
  };
  els.forEach((a, k) => a.addEventListener("ended", () => {
    if (k !== i) return;
    if (k + 1 < els.length) { i = k + 1; els[i].currentTime = 0; els[i].play().catch(() => {}); }
    else if (me.loop) { i = 0; els[0].currentTime = 0; els[0].play().catch(() => {}); }
  }));
  return me;
}

function play(o) {
  const root = document.createElement("div");
  root.className = `tm-show tm-show-${o.place || "full"}`;
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-label", o.title || "Slideshow");
  root.innerHTML = `<div class="tm-show-stage" aria-live="off"></div>
    <div class="tm-show-bar" role="toolbar" aria-label="Show controls">
      <button class="ui-button ui-button--icon" data-k="close" aria-label="${o.endCard === false ? "Stop" : "Close"} (Esc)" title="${o.endCard === false ? "Stop" : "Close"}  Esc">${icon("close")}</button>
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
  const srcs = o.music?.srcs?.length ? o.music.srcs : o.music?.src ? [o.music.src] : [];
  const audio = srcs.length > 1 ? playlist(srcs, o.music.starts) : srcs.length ? Object.assign(new Audio(srcs[0]), { preload: "auto" }) : null;
  let shown = -1, paused = false, raf = 0, startAt = performance.now(), pausedAt = 0, closed = false, mapWait = null, mapDone = true, holding = false;
  const clickPace = o.pace === "click";
  // Clicking through yourself: the music is a soundtrack that loops on.
  if (audio && (clickPace || o.loop)) audio.loop = true;
  // The show's clock: the music's own time while it plays (unless it loops), else the wall clock, kept in step.
  // If the music stalls (still loading, say, while the map pulls in tiles) the show goes on by the wall clock rather
  // than freezing on one photo, and the music carries on as a soundtrack.
  let wall = false, lastAT = -1, lastATat = 0;
  const now = () => (audio && !wall && !audio.paused && !audio.loop ? audio.currentTime : (paused ? pausedAt : (performance.now() - startAt) / 1000));
  const bar = o.music?.beats?.tempo && o.pace === "beat" ? 240 / o.music.beats.tempo : 0;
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
    // Anything still on its way out goes now, so photos never pile up as ghosts.
    stage.querySelectorAll(".tm-slide.off").forEach((x) => x.remove());
    // Floating: the last photos float away first, then these float in (they never cross over).
    const wait = t === "float" && prev && prev.querySelector(".tm-slide-ph") ? TRANS.float * 550 : 0;
    requestAnimationFrame(() => {
      if (prev) { prev.classList.remove("on"); prev.classList.add("off", `tm-t-${t}`); setTimeout(() => prev.remove(), (TRANS[t] || 0.1) * 1000 + 300); }
      setTimeout(() => el.classList.add("on"), wait);
    });
    root.classList.toggle("tm-show-mapping", s.layout === "map");
    // Beside the map, the photos can move from one side to the other (a walkthrough's stops take turns).
    // Only when photos come in, never on a map moment, so the last photos don't jump sides as they float away.
    if (s.side && o.place === "right" && s.layout !== "map") { root.classList.toggle("tm-show-left", s.side === "left"); root.classList.toggle("tm-show-right", s.side !== "left"); }
    shown = k;
    count();
    // Warm the next few photos.
    for (const n of slides.slice(k + 1, k + 4)) for (const p of n.photos || []) { const i = new Image(); i.decoding = "async"; i.src = p.src; }
    // A map moment (a walkthrough's journey to the next stop) holds the show until the map has arrived and settled,
    // so photos never cover the route, the vehicle or the stop.
    mapDone = true;
    along(s, k);
    o.onPhotos?.((s.photos || []).map((p) => p.src), { move: true });
    if (s.layout === "map" && o.onMap) {
      mapDone = false;
      setTimeout(() => { if (shown === k) mapDone = true; }, 12000);
      mapWait = Promise.resolve(o.onMap(s.map, s.dur || 3, s)).catch(() => {}).then(() => new Promise((r) => setTimeout(r, o.mapSettle ?? 0))).then(() => { if (shown === k) mapDone = true; });
    }
  }

  // Photos taken on the way (a walkthrough's journey): small, one after another, in the corner the route leaves free.
  let alongEl = null, alongT = 0;
  function along(s, k) {
    clearInterval(alongT);
    if (alongEl) { const x = alongEl; x.classList.remove("on"); setTimeout(() => x.remove(), 600); alongEl = null; }
    if (s.layout !== "map" || !s.along?.length || reduced()) return;
    alongEl = document.createElement("div");
    alongEl.className = `tm-show-along tm-along-${s.corner || "tl"}`;
    root.append(alongEl);
    let n = 0;
    const next = () => {
      if (shown !== k || !alongEl) return clearInterval(alongT);
      const p = s.along[n++ % s.along.length];
      const f = document.createElement("figure");
      f.className = "tm-along-ph";
      f.innerHTML = `<img src="${esc(p.thumb || p.src)}" alt="" decoding="async">${p.label ? `<figcaption class="ui-footnote">${esc(p.label)}</figcaption>` : ""}`;
      alongEl.querySelectorAll(".tm-along-ph").forEach((x) => { x.classList.remove("on"); setTimeout(() => x.remove(), 600); });
      alongEl.append(f);
      o.onPhotos?.([p.src]);
      requestAnimationFrame(() => requestAnimationFrame(() => f.classList.add("on")));
      if (n >= s.along.length) clearInterval(alongT);
    };
    requestAnimationFrame(() => alongEl?.classList.add("on"));
    setTimeout(next, 700);
    alongT = setInterval(next, Math.max(1600, ((s.dur || 3) * 1000) / s.along.length));
  }

  function tick() {
    if (closed) return;
    raf = requestAnimationFrame(tick);
    if (paused || clickPace) return;
    const t = now();
    if (audio && !wall && !audio.paused && !audio.loop) {
      const at = audio.currentTime;
      if (at !== lastAT) { lastAT = at; lastATat = performance.now(); }
      else if (performance.now() - lastATat > 2000) wall = true;
      startAt = performance.now() - t * 1000;
    }
    const nx = slides[shown + 1];
    if (!mapDone && nx && t >= nx.at - 0.3) { holding = true; return; }
    if (holding && mapDone && nx) {
      // Everything after waits as long as the map took, in whole bars when it's to the beat.
      holding = false;
      let delta = Math.max(0, t - nx.at + 0.15);
      if (bar) delta = Math.ceil(delta / bar) * bar;
      for (let j = shown + 1; j < slides.length; j++) slides[j] = { ...slides[j], at: slides[j].at + delta };
    }
    let k = shown;
    while (k + 1 < slides.length && t >= slides[k + 1].at - (TRANS[slides[k + 1].transition] || 0) * 0.5) k++;
    if (k !== shown) show(k);
    const last = slides.at(-1);
    if (last && t >= last.at + last.dur + 0.3 && (!audio?.loop || o.endCard === false)) end();
  }
  function end() {
    if (closed || root.classList.contains("tm-show-ended")) return;
    root.classList.add("tm-show-ended");
    // No end card (a walkthrough): the last photos float away, the music fades out over a few seconds,
    // the map pulls back to the whole journey, and then you're back where you were.
    if (o.endCard === false) {
      stage.querySelectorAll(".tm-slide.on").forEach((x) => { x.classList.remove("on"); x.classList.add("off"); });
      clearInterval(alongT); alongEl?.remove(); o.onPhotos?.([]);
      if (audio) { audio.loop = false; const fade = setInterval(() => { audio.volume = Math.max(0, audio.volume - 0.04); if (audio.volume <= 0.01) { clearInterval(fade); audio.pause(); } }, 100); }
      o.onEnding?.();
      setTimeout(close, reduced() ? 600 : 3200);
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
    holding = false;
    root.classList.remove("tm-show-ended");
    stage.querySelectorAll(".tm-slide").forEach((x) => { if (!x.classList.contains("on")) x.remove(); });
    const t = slides[k].at;
    if (audio && !clickPace) { try { audio.currentTime = t; } catch {} if (!paused) audio.play().catch(() => {}); }
    startAt = performance.now() - t * 1000; pausedAt = t;
    show(k, true);
  }
  function setPaused(v) {
    paused = v;
    o.onPause?.(v);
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
    clearInterval(alongT);
    if (o.endCard === false) window.removeEventListener("pointermove", wake);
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
    // Next on the last slide ends it (clicking through has no clock to end it).
    if (k === "next") return shown >= slides.length - 1 ? end() : seek(shown + 1);
    if (k === "back") return seek(shown - 1);
    if (k === "play") return setPaused(!paused);
    if (k === "mute" && audio) { audio.muted = !audio.muted; root.querySelector('[data-k="mute"]').innerHTML = icon(audio.muted ? "mute" : "sound"); }
  }
  root.addEventListener("click", (e) => { const b = e.target.closest("[data-k]"); if (b) act(b.dataset.k); });
  addEventListener("keydown", key, true);
  // The controls fade when the pointer rests.
  let idle = 0;
  const wake = () => { root.classList.remove("tm-show-idle"); clearTimeout(idle); idle = setTimeout(() => root.classList.add("tm-show-idle"), 2200); };
  // Over the map (a walkthrough) the show only covers its photos, so moving anywhere wakes the controls.
  const wakeOn = o.endCard === false ? window : root;
  wakeOn.addEventListener("pointermove", wake);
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
