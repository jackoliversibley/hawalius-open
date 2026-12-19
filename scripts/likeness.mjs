// How good each photo is and which photos are nearly the same, worked out the same way everywhere (no AI, no
// randomness), so picking "the best one or two of each burst" gives the same answer every time.
// Runs in Node (npm run score, from sharp's pixels), in the browser (the New trip guide and Edit trip, from a
// canvas) and in the Worker (worker/likeness.js, from jpeg-js). It needs only the pixels of a small copy, such as
// the 400 px thumbnail, and imports nothing, so the browser build can include it as it is.
//
// For each photo it keeps:
//   score    0 to 100, the hero score (sharpness, exposure, contrast, colour, shape); higher is better
//   quality  { sharpness, exposure, contrast, colour }, each 0 to 100, so a pick can be explained
//   hash     a 64-bit difference hash (16 hex digits): the picture's shape in light and dark
//   tone     a 4 by 4 grid of average colours (96 hex digits): what is where, in colour
//   finger   how much of the photo, in %, looks like a finger over part of the lens (see fingerArea)
// Two photos are compared by how many hash bits differ, how far apart their tones are and how far apart in time
// they were taken (similarity, below), and grouped stop by stop (groups, below).

const clamp = (x) => Math.max(0, Math.min(1, x));

// Shrinks RGB(A) pixels to w by h by averaging each target pixel's area, so the result doesn't depend on the decoder's
// own resizing. channels is 3 (RGB) or 4 (RGBA, as a canvas gives).
function shrink(px, W, H, channels, w, h) {
  const out = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor((y * H) / h), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * H) / h));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * W) / w), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * W) / w));
      let r = 0, g = 0, b = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) {
        const i = (yy * W + xx) * channels;
        r += px[i]; g += px[i + 1]; b += px[i + 2]; n++;
      }
      const o = (y * w + x) * 3;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n;
    }
  }
  return out;
}
const hex = (n, digits) => n.toString(16).padStart(digits, "0");

// The measurements of one photo from its pixels. Width and height are the pixels' own; pass the original size as
// size: [w, h] when it is known (a larger original scores a little higher).
export function measurePixels(px, W, H, channels = 4, size = null) {
  const k = Math.min(1, 256 / Math.max(W, H));
  const w = Math.max(1, Math.round(W * k)), h = Math.max(1, Math.round(H * k)), n = w * h;
  const rgb = k < 1 ? shrink(px, W, H, channels, w, h) : shrink(px, W, H, channels, W, H);
  const grey = new Float32Array(n);
  let sum = 0, sq = 0, dark = 0, bright = 0, white = 0, rg = 0, rg2 = 0, yb = 0, yb2 = 0;
  for (let i = 0; i < n; i++) {
    const r = rgb[i * 3], g = rgb[i * 3 + 1], b = rgb[i * 3 + 2];
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    grey[i] = y; sum += y; sq += y * y;
    if (y < 8) dark++;
    if (y > 247) bright++;
    if (r > 225 && g > 225 && b > 225) white++;
    const a = r - g, c = 0.5 * (r + g) - b;
    rg += a; rg2 += a * a; yb += c; yb2 += c * c;
  }
  const mean = sum / n, sd = Math.sqrt(Math.max(0, sq / n - mean * mean));
  let lap = 0, lap2 = 0, m = 0;
  const edge = new Float32Array(n);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, v = 4 * grey[i] - grey[i - 1] - grey[i + 1] - grey[i - w] - grey[i + w];
    lap += v; lap2 += v * v; m++; edge[i] = v * v;
  }
  const sharp = m ? lap2 / m - (lap / m) ** 2 : 0;
  const sdRg = Math.sqrt(Math.max(0, rg2 / n - (rg / n) ** 2)), sdYb = Math.sqrt(Math.max(0, yb2 / n - (yb / n) ** 2));
  const colour = Math.sqrt(sdRg ** 2 + sdYb ** 2) + 0.3 * Math.sqrt((rg / n) ** 2 + (yb / n) ** 2);
  // The difference hash: a 9 by 8 grey copy, each bit whether a pixel is brighter than the one to its right.
  const small = shrink(px, W, H, channels, 9, 8);
  const g9 = (x, y) => { const o = (y * 9 + x) * 3; return 0.299 * small[o] + 0.587 * small[o + 1] + 0.114 * small[o + 2]; };
  let hash = "";
  for (let y = 0; y < 8; y++) {
    let byte = 0;
    for (let x = 0; x < 8; x++) byte = (byte << 1) | (g9(x, y) > g9(x + 1, y) + 2 ? 1 : 0); // + 2: flat sky reads as 0, not noise
    hash += hex(byte, 2);
  }
  // The tone: a 4 by 4 grid of average colours.
  const grid = shrink(px, W, H, channels, 4, 4);
  let tone = "";
  for (const v of grid) tone += hex(Math.round(Math.max(0, Math.min(255, v))), 2);
  const [ow, oh] = size || [W, H];
  return { w: ow, h: oh, known: !!size, mean, sd, sharp, colour, clipped: (dark + bright) / n, white: white / n, hash, tone, finger: fingerArea(rgb, edge, w, h) };
}

// A finger over part of the lens: a patch at the edge of the photo with no detail at all, in skin
// colours, while the rest of the photo has detail. The photo is cut into squares of about 8 pixels (of the 256 px
// copy); the soft, skin-coloured squares joined to the edge make the patch. Tuned on the live trips (18 Dec):
//   - A finger on the lens is lit from behind or in shadow, so it is red rather than orange or beige: green is
//     no more than hue x (red - blue) above blue. Sunset skies, lit walls, sand and in-focus faces are oranger.
//   - It is darker than what is around it (at most shade x the brightness of the squares just outside the patch),
//     and not black (at least dark). A glowing sky or a lit wall is brighter than its surroundings.
//   - A sky or a blurred table runs along a whole side, so a patch that covers more than 70% of any one side
//     doesn't count.
// Returns the patch's share of the photo in % (0 when there is none). rule numbers this version of the rule: a photo
// measured by an older one (fingerRule missing or lower) is measured again (worker/likeness.js) and isn't hidden
// for it until then (scripts/screenshots.mjs isFinger).
export const FINGER = { rule: 2, cell: 8, soft: 6, detail: 60, warm: 14, hue: 0.4, dark: 20, shade: 0.75, side: 0.7 };
export function fingerArea(rgb, edge, w, h) {
  const C = FINGER.cell, cw = Math.floor(w / C), ch = Math.floor(h / C);
  if (cw < 4 || ch < 4) return 0;
  const soft = new Uint8Array(cw * ch), bright = new Float32Array(cw * ch), energy = [];
  for (let cy = 0; cy < ch; cy++) for (let cx = 0; cx < cw; cx++) {
    let e = 0, r = 0, g = 0, b = 0, k = 0;
    for (let y = cy * C; y < (cy + 1) * C; y++) for (let x = cx * C; x < (cx + 1) * C; x++) {
      const i = y * w + x;
      if (x > 0 && y > 0 && x < w - 1 && y < h - 1) e += edge[i];
      r += rgb[i * 3]; g += rgb[i * 3 + 1]; b += rgb[i * 3 + 2]; k++;
    }
    e /= k; r /= k; g /= k; b /= k;
    const c = cy * cw + cx, y = 0.299 * r + 0.587 * g + 0.114 * b;
    energy.push(e);
    bright[c] = y;
    soft[c] = e < FINGER.soft && r >= g && r - b >= FINGER.warm && g - b <= FINGER.hue * (r - b) && y >= FINGER.dark ? 1 : 0;
  }
  // The rest of the photo must have detail: a photo soft all over is blank (isBlank) or just out of focus.
  const sorted = energy.slice().sort((a, b) => a - b);
  if (sorted[Math.floor(sorted.length * 0.75)] < FINGER.detail) return 0;
  // Soft, warm squares joined to the edge, one patch at a time; the biggest that passes counts.
  const seen = new Uint8Array(cw * ch);
  let best = 0;
  for (let start = 0; start < cw * ch; start++) {
    const sx = start % cw, sy = Math.floor(start / cw);
    if (seen[start] || !soft[start] || (sx > 0 && sy > 0 && sx < cw - 1 && sy < ch - 1)) continue;
    const queue = [start], cells = [];
    seen[start] = 1;
    while (queue.length) {
      const c = queue.pop(), x = c % cw, y = Math.floor(c / cw);
      cells.push(c);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy, j = ny * cw + nx;
        if (nx < 0 || ny < 0 || nx >= cw || ny >= ch || seen[j] || !soft[j]) continue;
        seen[j] = 1; queue.push(j);
      }
    }
    const top = cells.filter((c) => c < cw).length / cw, bottom = cells.filter((c) => c >= (ch - 1) * cw).length / cw;
    const left = cells.filter((c) => c % cw === 0).length / ch, right = cells.filter((c) => c % cw === cw - 1).length / ch;
    if (Math.max(top, bottom, left, right) > FINGER.side) continue;
    // Darker than the squares just outside it.
    const inside = new Set(cells), ring = new Set();
    for (const c of cells) {
      const x = c % cw, y = Math.floor(c / cw);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy, j = ny * cw + nx;
        if (nx >= 0 && ny >= 0 && nx < cw && ny < ch && !inside.has(j)) ring.add(j);
      }
    }
    const mean = (set) => { let t = 0; for (const c of set) t += bright[c]; return t / Math.max(1, set.size); };
    if (!ring.size || mean(inside) > FINGER.shade * mean(ring)) continue;
    best = Math.max(best, cells.length / (cw * ch));
  }
  return Math.round(best * 100);
}

// The parts of the score, each 0 to 1.
function parts(s) {
  return {
    sharpness: clamp(Math.log10(1 + s.sharp) / 3), // about 1000 is crisp
    exposure: clamp(1 - Math.abs(s.mean - 118) / 118) * clamp(1 - s.clipped * 3),
    contrast: clamp(s.sd / 64),
    colour: clamp(s.colour / 80),
  };
}

// The hero score, 0 to 100 (the same weights npm run score has always used).
export function score(s) {
  const q = parts(s);
  const shape = s.w >= s.h ? 1 : 0.6;
  const size = s.known === false ? 0.5 : clamp(Math.log2(Math.max(1, (s.w * s.h) / 1e6)) / 3 + 0.5);
  let total = 0.34 * q.sharpness + 0.22 * q.exposure + 0.14 * q.contrast + 0.18 * q.colour + 0.07 * shape + 0.05 * size;
  // Screenshots, notes and documents: lots of flat white and almost no colour.
  if (s.white > 0.4 && s.colour < 12) total *= 0.3;
  return Math.round(total * 100);
}

// What a photo keeps in the trip: { score, quality, hash, tone, finger, fingerRule }.
export function fingerprint(s) {
  const q = parts(s);
  return {
    score: score(s),
    quality: { sharpness: Math.round(q.sharpness * 100), exposure: Math.round(q.exposure * 100), contrast: Math.round(q.contrast * 100), colour: Math.round(q.colour * 100) },
    hash: s.hash, tone: s.tone, finger: s.finger ?? 0, fingerRule: FINGER.rule,
  };
}
// The same straight from pixels.
export const fingerprintPixels = (px, w, h, channels, size) => fingerprint(measurePixels(px, w, h, channels, size));
export const HASH = /^[0-9a-f]{16}$/;
export const TONE = /^[0-9a-f]{96}$/;
export const hasFingerprint = (p) => HASH.test(p?.hash || "") && TONE.test(p?.tone || "") && typeof p?.score === "number";

// How many of the two hashes' 64 bits differ.
export function hashBits(a, b) {
  let c = 0;
  for (let i = 0; i < 16; i++) { let x = parseInt(a[i], 16) ^ parseInt(b[i], 16); while (x) { c += x & 1; x >>= 1; } }
  return c;
}
// How far apart two tones are: 0 the same, 1 as different as can be. Each tone is measured from its own average
// colour, so the same view a little lighter or darker (a burst's exposure wobbles) still matches.
export function toneGap(a, b) {
  const va = [], vb = [];
  for (let i = 0; i < 96; i += 2) { va.push(parseInt(a.slice(i, i + 2), 16)); vb.push(parseInt(b.slice(i, i + 2), 16)); }
  const mean = (v, c) => { let t = 0; for (let i = c; i < 48; i += 3) t += v[i]; return t / 16; };
  const ma = [0, 1, 2].map((c) => mean(va, c)), mb = [0, 1, 2].map((c) => mean(vb, c));
  let d = 0;
  for (let i = 0; i < 48; i++) d += Math.abs(va[i] - ma[i % 3] - (vb[i] - mb[i % 3]));
  // Half weight on how far the averages themselves are apart: a day and a night shot of one view aren't the same.
  for (let c = 0; c < 3; c++) d += 0.5 * 16 * Math.abs(ma[c] - mb[c]) / 4;
  return d / (48 * 255);
}
// Seconds between two photos' "taken" times, or null when either doesn't say.
export function secondsApart(a, b) {
  const t = (p) => (p?.taken ? Date.parse(p.taken.length <= 10 ? p.taken + "T12:00" : p.taken) : NaN);
  const x = t(a), y = t(b);
  return Number.isFinite(x) && Number.isFinite(y) ? Math.abs(x - y) / 1000 : null;
}

// How alike two photos look, 0 to 1: mostly the hash (the shapes), partly the tone (the colours and where they are).
export function similarity(a, b) {
  const shapes = clamp(1 - hashBits(a.hash, b.hash) / 32);
  const colours = clamp(1 - toneGap(a.tone, b.tone) * 4);
  return Math.round((0.6 * shapes + 0.4 * colours) * 100) / 100;
}

// Two strengths of "similar":
//   near   near-identical: a burst, or the same shot taken twice. At most 10 hash bits apart (16 if taken within 2
//          minutes of each other), with much the same colours where they are.
//   scene  the same scene from a slightly different angle or moment: similarity 0.7 or more, within 30 minutes.
// A group only grows while every photo in it stays fairly close to every other (the floor), so a long walk with a
// photo every minute doesn't chain into one group.
export const MODES = {
  near: {
    link: (a, b, gap) => { const d = hashBits(a.hash, b.hash); return (d <= 10 || (d <= 16 && gap != null && gap <= 120)) && toneGap(a.tone, b.tone) <= 0.1; },
    floor: (a, b) => hashBits(a.hash, b.hash) <= 20 && toneGap(a.tone, b.tone) <= 0.12,
  },
  scene: {
    link: (a, b, gap) => similarity(a, b) >= 0.7 && (gap == null || gap <= 1800),
    floor: (a, b, gap) => similarity(a, b) >= 0.6 && (gap == null || gap <= 3600),
  },
};

// Or a level of your own, 0 to 1: every photo in a group is at least that similar to every other in it (see
// similarity). 0.85 is about a burst; 0.7 takes in the same scene from another angle.
export const atLeast = (min) => ({ link: (a, b) => similarity(a, b) >= min, floor: (a, b) => similarity(a, b) >= min });
export const MIN_SIMILARITY = 0.5;

// Groups of similar photos. items: [{ p, stop }] where p has hash and tone (others are left out). Only photos at the
// same stop (or both with none) are compared. mode is "near", "scene" or a similarity level from 0.5 to 1. Returns
// groups of two or more, each sorted best first: by score, then sharpness, then src, so the order never depends on
// the order the photos came in.
export function groups(items, mode = "near") {
  const rule = typeof mode === "number" ? atLeast(Math.max(MIN_SIMILARITY, Math.min(1, mode))) : MODES[mode] || MODES.near;
  const byStop = new Map();
  for (const x of items) {
    if (!HASH.test(x.p?.hash || "") || !TONE.test(x.p?.tone || "")) continue;
    const k = x.stop ?? null;
    if (!byStop.has(k)) byStop.set(k, []);
    byStop.get(k).push(x);
  }
  const out = [];
  for (const list of byStop.values()) {
    list.sort((a, b) => String(a.p.src).localeCompare(String(b.p.src)));
    // Every linked pair, closest first, then merged where the floor allows.
    const pairs = [];
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i].p, b = list[j].p, gap = secondsApart(a, b);
      if (rule.link(a, b, gap)) pairs.push([i, j, similarity(a, b), hashBits(a.hash, b.hash)]);
    }
    pairs.sort((x, y) => y[2] - x[2] || x[3] - y[3] || x[0] - y[0] || x[1] - y[1]);
    const of = list.map((_, i) => i), members = list.map((_, i) => [i]);
    for (const [i, j] of pairs) {
      const gi = of[i], gj = of[j];
      if (gi === gj) continue;
      const ok = members[gi].every((u) => members[gj].every((v) => rule.floor(list[u].p, list[v].p, secondsApart(list[u].p, list[v].p))));
      if (!ok) continue;
      for (const v of members[gj]) { of[v] = gi; members[gi].push(v); }
      members[gj] = [];
    }
    for (const m of members) if (m.length > 1) out.push(m.map((i) => list[i]).sort(better));
  }
  // Groups in the order they were taken.
  const first = (g) => g.reduce((t, x) => (x.p.taken && (!t || x.p.taken < t) ? x.p.taken : t), "");
  return out.sort((a, b) => first(a).localeCompare(first(b)) || String(a[0].p.src).localeCompare(String(b[0].p.src)));
}
// Best first: a hero the person chose wins, then the score, then sharpness, then the src.
export const better = (a, b) => (b.hero ? 1 : 0) - (a.hero ? 1 : 0) || rank(b.p) - rank(a.p)
  || (b.p.quality?.sharpness ?? -1) - (a.p.quality?.sharpness ?? -1) || String(a.p.src).localeCompare(String(b.p.src));

// Which photos of a group to keep and which to hide, keeping the best `keep` (at least 1). Heroes are always kept.
export function keepBest(group, keep = 1) {
  const n = Math.max(1, Math.floor(keep));
  const sorted = group.slice().sort(better);
  const kept = sorted.filter((x, i) => i < n || x.hero);
  return { keep: kept, hide: sorted.filter((x) => !kept.includes(x)) };
}

// ---------- Best of the best ----------
// A photo's best-of score: what picks the lead photo of the trip, a stop or a place when nobody chose one. It mixes
// how good the photo looks by three measures, then adds bonuses:
//   quality    this file's own score above (sharpness, exposure, colour): every photo has it
//   apple      Apple Photos' own aesthetic score for the photo, 0 to 100 within the trip
//   aesthetic  an image model's "is this a great photo", 0 to 100 within the trip
//   people     points when someone who counts is in the photo, more the bigger their face
//   favourite  points when the photo is a favourite in Apple Photos
//   group      points for each person tagged in it, up to 4
// Documents and screenshots drop to a third. apple, aesthetic, people, favourite and doc are a photo's "signals",
// worked out on a Mac by scripts/tag-photos.py and kept apart from the trip (signals/<trip id>.json in R2), so
// faces never travel with the trip. Without signals the best-of score is the quality score.
// trip.bestOf holds a trip admin's own weights (Edit trip > Best photos); BEST_DEFAULTS fills in the rest.
export const BEST_DEFAULTS = { quality: 25, apple: 40, aesthetic: 35, people: 15, favourite: 20, group: 25, docs: true, who: [] };
export const BEST_MIX = ["quality", "apple", "aesthetic"];
export const BEST_BONUS = ["people", "favourite", "group"];
export const GROUP_FULL = 4; // people tagged in a photo for the whole group bonus
const weight = (v, d) => (Number.isFinite(v) ? Math.max(0, Math.min(100, Math.round(v))) : d);
// A trip's settings, complete: { quality, apple, aesthetic, people, favourite (0 to 100), docs, who: [person ids] }.
export function bestOf(trip) {
  const b = trip?.bestOf && typeof trip.bestOf === "object" ? trip.bestOf : {};
  const out = {};
  for (const k of [...BEST_MIX, ...BEST_BONUS]) out[k] = weight(b[k], BEST_DEFAULTS[k]);
  out.docs = typeof b.docs === "boolean" ? b.docs : BEST_DEFAULTS.docs;
  out.who = Array.isArray(b.who) ? b.who.filter((x) => typeof x === "string") : [];
  return out;
}
// The best-of score, 0 to 100, of photo p with its signals sig (or none), by settings from bestOf(trip).
// who empty: anyone the signals list for the photo counts (scripts/tag-photos.py only lists people who recur).
export function bestScore(p, sig, set = BEST_DEFAULTS) {
  const parts = { quality: p?.score, apple: sig?.apple, aesthetic: sig?.aesthetic };
  let sum = 0, of = 0;
  for (const k of BEST_MIX) if (Number.isFinite(parts[k]) && set[k] > 0) { sum += set[k] * parts[k]; of += set[k]; }
  if (!of) {
    if (!Number.isFinite(p?.score)) return null;
    sum = p.score; of = 1;
  }
  let total = sum / of;
  const people = Array.isArray(sig?.people) ? sig.people : [];
  if (people.length && set.people > 0 && (!set.who?.length || people.some((x) => set.who.includes(x))))
    total += set.people * Math.min(1, Math.max(0, (+sig.face || 0) * 25));
  if (sig?.favourite && set.favourite > 0) total += set.favourite;
  // Everyone tagged counts (or only the people chosen in who), a quarter of the bonus each, up to GROUP_FULL.
  const tagged = set.who?.length ? people.filter((x) => set.who.includes(x)) : people;
  if (tagged.length && set.group > 0) total += (set.group * Math.min(GROUP_FULL, new Set(tagged).size)) / GROUP_FULL;
  if (sig?.doc && set.docs) total *= 0.3;
  return Math.round(Math.max(0, Math.min(100, total)));
}
// What ranks a photo: its best-of score when the site worked one out (p.best), else its quality score.
export const rank = (p) => p?.best ?? p?.score ?? -1;
// A panorama: at least PANORAMA times as wide as it is tall (or tall as wide). Never the lead photo
// of a trip, stop, place, side trip or waypoint unless chosen by hand. The site marks them (p.pano, markPanoramas)
// while the clean-up's "Never lead with a panorama" is on; leadRank puts them below every other photo with a score,
// but above one with none, so a stop of only panoramas still has a lead.
export const PANORAMA = 2.2;
export const isPanorama = (p) => p?.w > 0 && p?.h > 0 && Math.max(p.w / p.h, p.h / p.w) >= PANORAMA;
export const leadRank = (p) => (p?.pano ? -0.5 : rank(p));
// Marks the trip's panoramas (p.pano) when on, and takes the mark off every photo when not. Returns how many.
export function markPanoramas(trip, photos, on) {
  let n = 0;
  for (const p of [...(photos || []), ...(trip?.stops || []).flatMap((s) => s.photos || [])]) {
    if (!p?.src) continue;
    if (on && isPanorama(p)) { p.pano = true; n++; } else delete p.pano;
  }
  return n;
}
// Sets p.best on every photo of the trip from its signals ({ photos: { <src>: signals } }); photos with no score
// and no signals are left alone. Returns the trip. set: the settings to use (scripts/cleanup.mjs bestSet, which
// follows the site-wide clean-up settings); the trip's own bestOf when left out.
export function applyBest(trip, photos, signals, set = bestOf(trip)) {
  if (!signals?.photos) return trip;
  set = { ...set, who: [...(set.who || [])] };
  // Someone chosen before they were merged into another person (scripts/faces.mjs) still counts, as that person.
  if (signals.merged && set.who.length) set.who = [...new Set(set.who.map((x) => signals.merged[x] || x))];
  for (const p of [...(photos || []), ...(trip?.stops || []).flatMap((s) => s.photos || [])]) {
    if (!p?.src) continue;
    const b = bestScore(p, signals.photos[p.src], set);
    if (b == null) delete p.best; else p.best = b;
  }
  return trip;
}

// Each photo's closest look-alike among the others (another copy of it, say one saved from a chat app, or an edited
// one), at least min similar. Returns Map(p => { p: match, similarity }). Among equally close matches, one with a
// location wins, then the earlier src, so it is the same every time. Parsed fingerprints are kept, so a trip of a
// few hundred photos takes a moment.
const parsed = new Map();
function parse(p) {
  const key = p.hash + p.tone;
  let x = parsed.get(key);
  if (!x) {
    const h = Uint8Array.from(p.hash, (c) => parseInt(c, 16));
    const v = new Float32Array(48), m = [0, 0, 0];
    for (let i = 0; i < 48; i++) { v[i] = parseInt(p.tone.slice(i * 2, i * 2 + 2), 16); m[i % 3] += v[i] / 16; }
    x = { h, v, m };
    if (parsed.size > 20000) parsed.clear();
    parsed.set(key, x);
  }
  return x;
}
function quickSimilarity(a, b) {
  let bits = 0;
  for (let i = 0; i < 16; i++) { let x = a.h[i] ^ b.h[i]; while (x) { bits += x & 1; x >>= 1; } }
  let d = 0;
  for (let i = 0; i < 48; i++) d += Math.abs(a.v[i] - a.m[i % 3] - (b.v[i] - b.m[i % 3]));
  for (let c = 0; c < 3; c++) d += 0.5 * 16 * Math.abs(a.m[c] - b.m[c]) / 4;
  const shapes = clamp(1 - bits / 32), colours = clamp(1 - (d / (48 * 255)) * 4);
  return Math.round((0.6 * shapes + 0.4 * colours) * 100) / 100;
}
export function twins(photos, min = 0.85) {
  const list = photos.filter((p) => HASH.test(p?.hash || "") && TONE.test(p?.tone || "")).sort((a, b) => String(a.src).localeCompare(String(b.src)));
  const f = list.map(parse), out = new Map();
  const wins = (cand, cur) => !cur || cand.similarity > cur.similarity || (cand.similarity === cur.similarity && cand.p.lat != null && cur.p.lat == null);
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const s = quickSimilarity(f[i], f[j]);
    if (s < min) continue;
    const a = list[i], b = list[j];
    if (wins({ p: b, similarity: s }, out.get(a))) out.set(a, { p: b, similarity: s });
    if (wins({ p: a, similarity: s }, out.get(b))) out.set(b, { p: a, similarity: s });
  }
  return out;
}
