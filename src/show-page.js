// The page for a show shared by link (/shared/show/<id>.<token>, worker/shows.js): a title and a Play button, then
// the player (src/show.js) full screen. Loaded as a file, since the page allows no inline scripts.
(async () => {
  const root = document.getElementById("show-root");
  if (!root) return;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const r = await fetch(root.dataset.src).catch(() => null);
  if (!r?.ok) { root.innerHTML = '<main class="tm-show-cover"><h1 class="ui-title">This link has ended</h1><p class="ui-secondary">Ask whoever sent it for a new one.</p></main>'; return; }
  const s = await r.json();
  const cover = s.items.find((x) => x.src);
  const home = () => {
    root.innerHTML = `<main class="tm-show-cover">${cover ? `<img src="${esc(cover.src)}" alt="">` : ""}<h1 class="ui-large-title">${esc(s.title)}</h1>
      <p class="ui-secondary">${s.items.filter((x) => x.src).length} photos${s.music ? " · with music" : ""}</p><button class="ui-button ui-button--primary" id="show-play">Play</button></main>`;
    document.getElementById("show-play").addEventListener("click", () => {
      root.innerHTML = "";
      window.ShowPlayer.play({ title: s.title, items: s.items.map((x) => (x.card ? x : { ...x, label: x.caption || [x.place || x.stopName, x.taken ? new Date(x.taken.slice(0, 10)).toLocaleDateString("en-GB", { month: "long", year: "numeric" }) : ""].filter(Boolean).join(" · ") })),
        music: s.music, pace: s.music?.beats ? s.pace || "beat" : s.pace === "click" ? "click" : "seconds", seconds: s.seconds, place: "full", onClose: home });
    });
  };
  home();
})();
