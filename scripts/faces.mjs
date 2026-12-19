// Who is in each photo: what a Mac worked out (scripts/tag-photos.py, kept as signals/<trip id>.json) with a trip
// admin's fixes on top (Edit trip > Photos > People, kept as signals/<trip id>/edits.json):
//   names   { <person>: "Mum" }                      what to call someone
//   merged  { <person>: <person> }                   two people who are the same: the first becomes the second
//   not     { <photo src>: [<person>, ...] }         a wrong match: not them in this photo
//   add     { <photo src>: [<person>, ...] }         a face that was missed: them in this photo
//   made    [<person>, ...]                          people added by hand (n1, n2, ...), who have no face picture
//   dismissed [<person>, ...]                        suggestions turned down: not shown as anyone, and not counted
//   min     3                                        suggest only people found in at least this many photos
//   born    { <person>: "2020-05-03" | "2020" }      a birthday, for ages in slideshows (scripts/shows.mjs)
//   cover   { <person>: { src, thumb, x, y } }       the photo that shows someone, chosen by hand, centred on their
//                                                    face at x, y (percent across and down the photo)
// The signals themselves are never changed, so running the script again keeps every fix. Person ids are the
// script's own (p1, p2, ...: the same person on every trip) or made here (n1, n2, ...).

export const PERSON = /^[a-z0-9-]{1,40}$/;
const BORN = /^\d{4}(-\d\d-\d\d)?$/;
const SRC = /^[\w./ -]{1,300}$/;
const MAX_NAME = 60;
export const EMPTY_EDITS = Object.freeze({ names: {}, merged: {}, not: {}, add: {}, made: [], dismissed: [] });
export const MIN_DEFAULT = 3;
export const MIN_MAX = 50;

// Where a person ends up after merges, following a chain (a into b, b into c) but never round in a circle.
export function mergedInto(merged, id) {
  let at = id;
  for (let n = 0; n < 50 && merged?.[at] && merged[at] !== id; n++) at = merged[at];
  return merged?.[at] === id ? id : at;
}

// Problems with edits sent by the app (an empty list when they are fine).
export function checkEdits(x) {
  const bad = [];
  if (!x || typeof x !== "object" || Array.isArray(x)) return ["Send { names, merged, not, add, made }"];
  const obj = (v) => v === undefined || (v && typeof v === "object" && !Array.isArray(v));
  for (const k of ["names", "merged", "not", "add"]) if (!obj(x[k])) bad.push(`${k} must be an object`);
  for (const k of ["made", "dismissed"]) if (x[k] !== undefined && (!Array.isArray(x[k]) || x[k].length > 2000 || x[k].some((p) => typeof p !== "string" || !PERSON.test(p)))) bad.push(`${k} must be a list of person ids`);
  if (x.min !== undefined && (!Number.isInteger(x.min) || x.min < 1 || x.min > MIN_MAX)) bad.push(`min must be a whole number from 1 to ${MIN_MAX}`);
  if (x.cover !== undefined && !obj(x.cover)) bad.push("cover must be an object");
  if (x.born !== undefined && !obj(x.born)) bad.push("born must be an object");
  if (bad.length) return bad;
  const pct = (v) => Number.isFinite(v) && v >= 0 && v <= 100;
  for (const [p, c] of Object.entries(x.cover || {})) {
    if (!PERSON.test(p)) bad.push(`cover: "${p}" isn't a person id`);
    else if (!c || typeof c !== "object" || !SRC.test(c.src || "") || c.src.includes("..") || (c.thumb !== undefined && (!SRC.test(c.thumb) || c.thumb.includes(".."))) || !pct(c.x) || !pct(c.y)) bad.push(`cover: ${p} needs { src, thumb, x, y } with x and y from 0 to 100`);
  }
  for (const [p, d] of Object.entries(x.born || {})) {
    if (!PERSON.test(p)) bad.push(`born: "${p}" isn't a person id`);
    else if (d !== "" && !(typeof d === "string" && BORN.test(d) && +d.slice(0, 4) >= 1880 && +d.slice(0, 4) <= 2100 && (d.length === 4 || !Number.isNaN(Date.parse(d))))) bad.push(`born: ${p}'s birthday must be YYYY-MM-DD, or just the year`);
  }
  for (const [p, name] of Object.entries(x.names || {})) {
    if (!PERSON.test(p)) bad.push(`names: "${p}" isn't a person id`);
    else if (typeof name !== "string" || name.length > MAX_NAME || /[\u0000-\u001f\u007f]/.test(name)) bad.push(`names: ${p}'s name must be text, at most ${MAX_NAME} characters`);
  }
  for (const [a, b] of Object.entries(x.merged || {})) if (!PERSON.test(a) || typeof b !== "string" || !PERSON.test(b) || a === b) bad.push(`merged: ${a} into ${b} isn't two person ids`);
  for (const k of ["not", "add"]) {
    const m = x[k] || {};
    if (Object.keys(m).length > 20000) bad.push(`${k}: too many photos`);
    for (const [src, list] of Object.entries(m)) {
      if (!SRC.test(src) || src.includes("..")) bad.push(`${k}: "${src.slice(0, 80)}" isn't a photo`);
      else if (!Array.isArray(list) || list.length > 50 || list.some((p) => typeof p !== "string" || !PERSON.test(p))) bad.push(`${k}: ${src} must list person ids`);
    }
  }
  return bad.slice(0, 20);
}

// Edits as stored: only what says something, so the file stays small.
export function tidyEdits(x) {
  const out = { names: {}, merged: {}, not: {}, add: {}, made: [...new Set(x?.made || [])], dismissed: [...new Set(x?.dismissed || [])] };
  if (Number.isInteger(x?.min) && x.min !== MIN_DEFAULT) out.min = x.min;
  for (const [p, n] of Object.entries(x?.names || {})) if (n.trim()) out.names[p] = n.trim();
  for (const [a, b] of Object.entries(x?.merged || {})) out.merged[a] = b;
  const cover = Object.entries(x?.cover || {}).map(([p, c]) => [p, { src: c.src, ...(c.thumb ? { thumb: c.thumb } : {}), x: Math.round(c.x), y: Math.round(c.y) }]);
  if (cover.length) out.cover = Object.fromEntries(cover);
  const born = Object.entries(x?.born || {}).filter(([, d]) => d);
  if (born.length) out.born = Object.fromEntries(born);
  for (const k of ["not", "add"]) for (const [src, list] of Object.entries(x?.[k] || {})) if (list.length) out[k][src] = [...new Set(list)];
  return out;
}

// The signals with the fixes on top: each photo's people, and the list of people with their names, how many photos
// they're in and which face picture shows them (face: a person id with a picture, or null). merged goes with it, so a
// person chosen in the trip's bestOf.who before a merge still counts.
export function withEdits(sig, edits) {
  const ed = edits || EMPTY_EDITS;
  const raw = sig?.people || [];
  const pictured = new Set(raw.map((x) => x.id));
  const into = (id) => mergedInto(ed.merged, id);
  const gone = new Set((ed.dismissed || []).map(into));
  const photos = {};
  const count = new Map();
  const srcs = new Set([...Object.keys(sig?.photos || {}), ...Object.keys(ed.add || {})]);
  for (const src of srcs) {
    const s = { ...(sig?.photos?.[src] || {}) };
    const not = new Set((ed.not?.[src] || []).map(into));
    const had = (s.people || []).map(into).filter((p) => !not.has(p));
    const added = (ed.add?.[src] || []).map(into).filter((p) => !not.has(p));
    const all = [...new Set([...had, ...added])];
    for (const p of all) count.set(p, (count.get(p) || 0) + 1);
    // Someone dismissed isn't anyone: not in the photo's people, so they earn it no points.
    const people = all.filter((p) => !gone.has(p)), dismissed = all.filter((p) => gone.has(p));
    if (dismissed.length) s.dismissed = dismissed; else delete s.dismissed;
    // Where each face is (at: { <person>: [x, y, w, h] }, percent of the photo), under whoever they are now.
    if (s.at) {
      const at = {};
      for (const [id, box] of Object.entries(s.at)) { const k = into(id); if (all.includes(k) && !at[k]) at[k] = box; }
      if (Object.keys(at).length) s.at = at; else delete s.at;
    }
    if (people.length) {
      s.people = people;
      // Someone tagged by hand counts as a middling face, so they still earn some of the people points.
      if (!had.length) s.face = 0.02;
    } else { delete s.people; delete s.face; }
    if (Object.keys(s).length) photos[src] = s;
  }
  const ids = new Set([...count.keys(), ...raw.map((x) => into(x.id)), ...(ed.made || []).map(into)]);
  const nameOf = new Map(raw.filter((x) => x.name).map((x) => [x.id, x.name]));
  const people = [...ids].map((id) => {
    // A face picture: their own, else one of the people merged into them.
    const face = pictured.has(id) ? id : raw.map((x) => x.id).find((r) => into(r) === id) || null;
    const name = ed.names?.[id] ?? nameOf.get(id) ?? raw.map((x) => x.id).filter((r) => into(r) === id).map((r) => ed.names?.[r] ?? nameOf.get(r)).find(Boolean);
    // A photo chosen by hand to show them: their own, else that of someone merged into them.
    const cover = ed.cover?.[id] || Object.entries(ed.cover || {}).find(([r]) => into(r) === id)?.[1];
    const born = ed.born?.[id] || Object.entries(ed.born || {}).find(([r]) => into(r) === id)?.[1];
    return { id, ...(name ? { name } : {}), ...(born ? { born } : {}), photos: count.get(id) || 0, face, ...(cover ? { cover } : {}), ...(gone.has(id) ? { dismissed: true } : {}) };
  }).filter((x) => x.photos || x.name || (ed.made || []).includes(x.id)).sort((a, b) => b.photos - a.photos || String(a.name || "~").localeCompare(String(b.name || "~")) || a.id.localeCompare(b.id));
  const merged = {};
  for (const a of Object.keys(ed.merged || {})) merged[a] = into(a);
  return { ...(sig || {}), people, photos, merged, min: Number.isInteger(ed.min) ? ed.min : MIN_DEFAULT };
}

// The next id for a person added by hand.
export function newPerson(edits, taken = []) {
  const used = new Set([...(edits?.made || []), ...taken]);
  let n = 1;
  while (used.has(`n${n}`)) n++;
  return `n${n}`;
}
