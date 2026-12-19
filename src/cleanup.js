// Automatic clean-up settings, as a form: the site-wide defaults in the Photo manager (src/photos.js) and a trip's own
// in Edit trip (src/editor.js). The rules and the sums are in scripts/cleanup.mjs (window.Cleanup here).
{
const TM = window.TM;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// The site-wide settings, read once (the static preview has no site, so it gets the defaults).
let site = null, asking = null;
TM.cleanupSite = () => site || Cleanup.normalise(null);
TM.loadCleanupSite = (fresh = false) => {
  if (!fresh && (site || asking)) return asking || Promise.resolve(site);
  asking = fetch("api/settings/cleanup").then((r) => (r.ok ? r.json() : null)).catch(() => null)
    .then((j) => { site = Cleanup.normalise(j); asking = null; return site; });
  return asking;
};
if (location.protocol !== "file:") TM.loadCleanupSite();
TM.saveCleanupSite = async (set) => {
  const r = await fetch("api/settings/cleanup", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(set) }).catch(() => null);
  const j = r ? await r.json().catch(() => null) : null;
  if (!r?.ok) throw new Error(j?.error || "the site didn't answer");
  site = Cleanup.normalise(j);
  return site;
};

const WEIGHT_ROWS = [
  ["quality", "Sharp and well exposed", "The site's own check of each photo: in focus, not too dark or bright, good colour"],
  ["apple", "Apple Photos' rating", "How Apple Photos rates it (composition, lighting, focus). Only for trips run through the Mac script"],
  ["aesthetic", "Looks like a great photo", "An image model's view of how good it looks. Only for trips run through the Mac script"],
  ["people", "Photos with people in", "Extra points when someone found in your photos is in it, more the bigger their face. To count only some people, tick them in Edit trip > Best photos"],
  ["favourite", "Favourites", "Extra points for a photo you marked as a favourite in Apple Photos"],
  ["group", "More of you in it", "Extra points for each person tagged in the photo, up to four, so a photo of the whole group tends to lead. To count only some people, tick them in Edit trip > Best photos"],
];
const KEEPS = [[0, "Off"], [1, "Best 1"], [2, "Best 2"]];

// The form. set: the settings shown; on: whether they can be changed here; id: makes the labels' ids unique.
// locked: shown above the settings when they can't be changed here, saying why and how to change them.
TM.cleanupForm = (set, on, id = "cu", locked = "") => {
  const dis = on ? "" : " disabled";
  const tick = (k, title, meta, v) => `<label class="ui-row"><span class="ui-row-main"><span class="ui-row-title">${title}</span><span class="ui-row-meta">${meta}</span></span><input type="checkbox" data-cu="${k}"${v ? " checked" : ""}${dis}></label>`;
  const slide = (k, title, meta, v, lo, hi, step, out) => `<div class="ui-row tm-best-row"><span class="ui-row-main"><label class="ui-row-title" for="${id}-${k.replace(".", "-")}">${title}</label><span class="ui-row-meta">${meta}</span></span><input type="range" id="${id}-${k.replace(".", "-")}" min="${lo}" max="${hi}" step="${step}" value="${v}" data-cu="${k}"${dis}><output class="tm-best-n" for="${id}-${k.replace(".", "-")}">${out(v)}</output></div>`;
  return `${on || !locked ? "" : `<div class="tm-warn tm-cu-locked" role="note">${locked}</div>`}<div class="tm-cu${on ? "" : " tm-cu--locked"}">
    <h4 class="tm-sub">Hide automatically <span class="ui-secondary">hidden photos stay in Edit trip and the Photo manager; only viewers stop seeing them. Nothing is deleted</span></h4>
    <div class="ui-group">
      ${tick("screenshots", "Screenshots", "Pictures of a phone or computer screen are hidden as they're added", set.screenshots)}
      ${tick("blank", "One-colour photos", "Photos that are all black, all white or one colour, such as one taken in a pocket, are hidden as they're added", set.blank)}
      ${tick("finger", "A finger over the lens", "Photos with a finger over part of the lens (a soft, shaded, reddish patch at an edge) are hidden as they're added", set.finger)}
      ${slide("numbers", "Photos full of numbers", "Signs, receipts and tickets: photos with more than this many numbers in them are hidden. Off keeps them all. Needs the photos read first: Read numbers, in the Photo manager's Automatic clean-up", set.numbers, 0, Cleanup.NUMBERS_MAX, 1, (v) => (+v ? `Over ${v}` : "Off"))}
    </div>
    <h4 class="tm-sub">Similar photos <span class="ui-secondary">near-copies taken at the same stop, such as a burst of the same shot</span></h4>
    <div class="ui-group">
      ${slide("similar", "How alike to count as similar", "Higher only groups near-identical shots; lower also groups photos of the same view. Edit trip's Similar tab starts here", set.similar, 50, 99, 1, (v) => `${v}%`)}
      <div class="ui-row"><span class="ui-row-main"><span class="ui-row-title">Keep only the best automatically</span><span class="ui-row-meta">From each group of similar photos, keep the best 1 or 2 and hide the rest as new photos are added. Off keeps them all</span></span>
        <span class="ui-segmented" role="group" aria-label="Keep only the best automatically">${KEEPS.map(([k, l]) => `<button type="button" data-cu-keep="${k}" aria-pressed="${set.keep === k}"${dis}>${l}</button>`).join("")}</span></div>
    </div>
    <h4 class="tm-sub">What makes a photo the best <span class="ui-secondary">decides the photo that leads the trip, each stop and each place, and which photos "Keep only the best" keeps. The first three are mixed by how high each is set; the last two add extra points</span></h4>
    <div class="ui-group">
      ${WEIGHT_ROWS.map(([k, t, m]) => slide(`best.${k}`, t, m, set.best[k], 0, 100, 5, (v) => v)).join("")}
      ${tick("best.docs", "Push documents down", "Tickets, receipts, menus and screenshots almost never lead a stop", set.best.docs)}
      ${tick("best.panoramas", "Never lead with a panorama", "A panorama (more than twice as wide as it is tall) is never picked to lead the trip, a stop, a place, a side trip or a waypoint. Choosing one by hand still works", set.best.panoramas)}
    </div>
    <h4 class="tm-sub">Tag people</h4>
    <div class="ui-group">
      ${slide("people", "Suggest someone to name", "Someone the face finder found is suggested in Tag people once they're in at least this many photos, counted across all the trips shown in the Photo manager (in Edit trip, just that trip)", set.people, 1, 20, 1, (v) => v)}
    </div></div>`;
};

// Reads one changed control into a copy of the settings. Returns the new settings, or null when el isn't one.
TM.cleanupChange = (set, el) => {
  const k = el.dataset?.cu, keep = el.dataset?.cuKeep;
  if (k === undefined && keep === undefined) return null;
  const out = structuredClone(set);
  if (keep !== undefined) out.keep = +keep;
  else if (k.startsWith("best.")) out.best[k.slice(5)] = el.type === "checkbox" ? el.checked : +el.value;
  else out[k] = el.type === "checkbox" ? el.checked : +el.value;
  return Cleanup.normalise(out);
};

// A slider's number moves while it is dragged (the setting changes when it is let go).
document.addEventListener("input", (ev) => {
  const el = ev.target;
  if (el.type !== "range" || el.dataset?.cu === undefined || !el.nextElementSibling) return;
  const k = el.dataset.cu, v = +el.value;
  el.nextElementSibling.textContent = k === "similar" ? `${v}%` : k === "numbers" ? (+v ? `Over ${v}` : "Off") : v;
});

// One line saying what the clean-up would hide: "3 screenshots, 2 one-colour photos and 41 similar photos".
TM.cleanupSummary = (pl) => {
  const parts = [[pl.screenshots, "screenshot", "screenshots"], [pl.blank, "one-colour photo", "one-colour photos"], [pl.finger, "photo with a finger in", "photos with a finger in"], [pl.numbers, "photo full of numbers", "photos full of numbers"], [pl.similar, "similar photo", "similar photos"]].map(([x, a, b]) => [(x || []).length, a, b])
    .filter(([k]) => k).map(([k, a, b]) => `${k.toLocaleString()} ${k === 1 ? a : b}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0] || "";
};
}
