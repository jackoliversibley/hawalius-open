// The Photo manager's sums (src/photos.js): every photo of the trips you can see, filtered and grouped. No DOM here,
// so the tests can run it. A photo belongs to a stop when it sits in the stop's own photos (a built-in trip) or names
// the stop ("stop" on the trip's photos); anything else is "not on a stop".

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const rankOf = (p) => p?.best ?? p?.score ?? -1;

// One entry per photo: { key, p, t (trip), s (stop or null), i (stop number from 0, or -1) }.
export function entriesOf(trips) {
  const out = [];
  for (const t of trips) {
    const seen = new Set();
    const add = (p, s) => {
      if (!p?.src || seen.has(p.src)) return;
      seen.add(p.src);
      const i = s ? t.stops.indexOf(s) : -1;
      out.push({ key: `${t.id}|${p.src}`, p, t, s: s || null, i });
    };
    for (const s of t.stops || []) for (const p of s.photos || []) add(p, s);
    for (const p of t.photos || []) add(p, (t.stops || []).find((s) => s.id === p.stop));
  }
  return out;
}

// Who is in a photo, by name: only people a trip admin has named (Edit trip > Photos > People), so the same name
// in two trips is one person here. signals: { [trip id]: what GET /api/trips/<id>/signals answers }.
export function namesIn(x, signals) {
  const sig = signals?.[x.t.id];
  if (!sig?.photos) return [];
  const named = new Map((sig.people || []).filter((q) => q.name).map((q) => [q.id, q.name]));
  return [...new Set((sig.photos[x.p.src]?.people || []).map((id) => named.get(id)).filter(Boolean))];
}
export function peopleCounts(entries, signals) {
  const n = new Map();
  for (const x of entries) for (const name of namesIn(x, signals)) n.set(name, (n.get(name) || 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name, count]) => ({ name, count }));
}

// The pick of each stop: its heroes (the trip's, the stop's and its places'), and the top fifth of its photos by
// best-of score (or quality score), at least one. Hidden photos never count.
export function topPicks(entries) {
  const out = new Set(), by = new Map();
  for (const x of entries) {
    if (x.p.hidden) continue;
    const heroes = [x.t.hero, x.s?.hero, ...(x.s?.places || []).map((q) => q.hero), ...(x.s?.arrive?.waypoints || []).map((q) => q.hero)];
    if (heroes.includes(x.p.src)) out.add(x.key);
    const k = `${x.t.id}|${x.s?.id ?? ""}`;
    by.has(k) ? by.get(k).push(x) : by.set(k, [x]);
  }
  for (const list of by.values()) {
    const ranked = list.filter((x) => rankOf(x.p) >= 0).sort((a, b) => rankOf(b.p) - rankOf(a.p));
    for (const x of ranked.slice(0, Math.max(1, Math.ceil(ranked.length / 5)))) out.add(x.key);
  }
  return out;
}

const day = (p) => (typeof p.taken === "string" && /^\d{4}-\d\d-\d\d/.test(p.taken) ? p.taken.slice(0, 10) : "");

// f: { trips: [ids] or null for all, stop, people: [names], show: all|best|hidden|noloc|unfiled, from, to, q }.
export function filterPhotos(entries, f = {}, signals = {}) {
  const trips = f.trips?.length ? new Set(f.trips) : null;
  let list = entries.filter((x) => !trips || trips.has(x.t.id));
  if (f.stop && trips?.size === 1) list = list.filter((x) => x.s?.id === f.stop);
  if (f.show === "hidden") list = list.filter((x) => x.p.hidden);
  else if (f.show === "noloc") list = list.filter((x) => x.p.lat == null);
  else if (f.show === "unfiled") list = list.filter((x) => !x.s);
  else if (f.show === "best") { const top = topPicks(list); list = list.filter((x) => top.has(x.key)); }
  if (f.people?.length) list = list.filter((x) => { const n = namesIn(x, signals); return f.people.every((w) => n.includes(w)); });
  if (f.from) list = list.filter((x) => day(x.p) && day(x.p) >= f.from);
  if (f.to) list = list.filter((x) => day(x.p) && day(x.p) <= f.to);
  const words = String(f.q || "").toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length) {
    list = list.filter((x) => {
      const spot = [...(x.s?.places || []), ...(x.s?.arrive?.waypoints || [])].find((q) => q.id === x.p.at);
      const hay = [x.t.title, x.s?.name, x.s?.short, spot?.name, x.p.caption, x.p.alt, day(x.p), ...namesIn(x, signals)].filter(Boolean).join(" ").toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }
  return list;
}

// Oldest first within a group; trips in the order given, stops in trip order.
const byTime = (a, b) => (day(a.p) || "9").localeCompare(day(b.p) || "9") || String(a.p.taken || "").localeCompare(String(b.p.taken || ""));
const dateLabel = (d) => { const [y, m, dd] = d.split("-").map(Number); return `${dd} ${MONTHS[m - 1]} ${y}`; };

// Groups: [{ id, title, sub, trip (a trip the whole group is in, or null), stop (index or -1), items }].
export function groupPhotos(list, by = "trip", signals = {}) {
  const groups = new Map();
  const put = (id, make, x) => { if (!groups.has(id)) groups.set(id, { ...make(), id, items: [] }); groups.get(id).items.push(x); };
  for (const x of list) {
    if (by === "stop") put(`${x.t.id}|${x.s?.id ?? ""}`, () => ({ title: x.s ? x.s.name : "Not on a stop", sub: x.t.title, trip: x.t, stop: x.i }), x);
    else if (by === "month" || by === "day") {
      const d = day(x.p), k = by === "month" ? d.slice(0, 7) : d;
      put(k || "none", () => ({ title: !k ? "No date" : by === "month" ? `${["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][+k.slice(5, 7) - 1]} ${k.slice(0, 4)}` : dateLabel(k), sub: "", trip: null, stop: -1 }), x);
    } else if (by === "person") {
      const names = namesIn(x, signals);
      if (!names.length) put("~", () => ({ title: "No one named", sub: "", trip: null, stop: -1 }), x);
      for (const n of names) put(`@${n}`, () => ({ title: n, sub: "", trip: null, stop: -1 }), x);
    } else put(x.t.id, () => ({ title: x.t.title, sub: x.t.subtitle || "", trip: x.t, stop: -1 }), x);
  }
  let out = [...groups.values()];
  if (by === "month" || by === "day") out.sort((a, b) => (a.id === "none") - (b.id === "none") || a.id.localeCompare(b.id));
  if (by === "person") out.sort((a, b) => (a.id === "~") - (b.id === "~") || b.items.length - a.items.length || a.title.localeCompare(b.title));
  for (const g of out) {
    // Within a trip, photos follow its stops; elsewhere, time.
    g.items.sort((a, b) => (by === "trip" ? (a.i < 0) - (b.i < 0) || a.i - b.i : 0) || byTime(a, b));
    // A group in one trip, other than a trip group, still says which trip, so Map and Edit trip can be offered.
    if (!g.trip) { const ts = new Set(g.items.map((x) => x.t)); if (ts.size === 1) g.trip = [...ts][0]; }
    const ds = g.items.map((x) => day(x.p)).filter(Boolean).sort();
    if (by !== "day" && ds.length) g.span = ds[0] === ds.at(-1) ? dateLabel(ds[0]) : `${dateLabel(ds[0])} to ${dateLabel(ds.at(-1))}`;
  }
  return out;
}
