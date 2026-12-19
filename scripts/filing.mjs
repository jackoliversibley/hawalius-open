// Which days each stop covers, and which stop a photo belongs to. Shared by the app, the New trip guide, the MCP
// tools and npm run photos, so they all agree.
//
// Days: a stop runs from its first day to the day you reach the next stop, so a travel day counts for
// both. In London on the 12th, off to Birmingham on the 13th: London is 12–13 and Birmingham starts on the 13th. A
// stop's "date" sets its days exactly; without one they come from its photos, then run on to the next stop's first day.
//
// Photos: one that knows where it was taken goes to the nearest stop as the crow flies (a stop's places and waypoints
// count as part of it), choosing among the stops that cover the day it was taken, so a shared travel day splits by
// where each photo was. One with no location is filed by time instead. A photo filed by hand ("manual": ["stop"])
// keeps its stop.

const DEG = Math.PI / 180;
export const crowKm = (a, b) => {
  const h = Math.sin((b[0] - a[0]) * DEG / 2) ** 2 + Math.cos(a[0] * DEG) * Math.cos(b[0] * DEG) * Math.sin((b[1] - a[1]) * DEG / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
};
const isoDay = (x) => (x ? String(x).slice(0, 10) : "");

// [{ from, to }] (YYYY-MM-DD) or null for each stop, in order. photosOf(stop) gives the photos filed under a stop.
export function stopDays(stops, photosOf = () => []) {
  const own = stops.map((s) => {
    if (s.date) { const [a, b = a] = String(s.date).split("/"); return { from: isoDay(a), to: isoDay(b), set: true }; }
    const t = photosOf(s).map((p) => isoDay(p.taken)).filter(Boolean).sort();
    return t.length ? { from: t[0], to: t[t.length - 1], set: false } : null;
  });
  return own.map((r, i) => {
    if (!r) return null;
    const next = own.slice(i + 1).find(Boolean);
    return { from: r.from, to: !r.set && next && next.from > r.to ? next.from : r.to };
  });
}
// Every stop shows a date, so for display a stop with no date and no photos takes its days from its
// neighbours: from the day the stop before it ends to the day the stop after it starts (one day if they meet). Filing
// photos keeps using stopDays, where such a stop has no days, so nothing is filed to a guess.
export function fillDays(days) {
  return days.map((r, i) => {
    if (r) return r;
    const before = days.slice(0, i).reverse().find(Boolean), after = days.slice(i + 1).find(Boolean);
    const from = before?.to || after?.from, to = after?.from || before?.to;
    return from ? { from, to: to < from ? from : to, guess: true } : null;
  });
}

// "2026-12-12/2026-12-13", or "2026-12-12" for one day: the form a stop's "date" takes.
export const daysText = (r) => (!r ? null : r.from === r.to ? r.from : `${r.from}/${r.to}`);

const stopSpots = (s) => [s, ...(s.places || []), ...(s.arrive?.waypoints || [])].filter((p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng));
function closestStop(stops, pt) {
  let best = null;
  for (const s of stops) for (const p of stopSpots(s)) {
    const d = crowKm(pt, [p.lat, p.lng]);
    if (!best || d < best.d) best = { stop: s, at: p === s ? undefined : p.id, d };
  }
  return best;
}

// The stop a photo taken at pt ([lat, lng]) on day (YYYY-MM-DD, or "") belongs to: { stop, at, d } or null. Nearest
// among the stops that cover that day; if that is further than maxKm and another stop is within it, that one (a stop
// revisited, or dates that are off); with no stop within maxKm, the day's nearest stop still, or null if none covers it.
export function nearestStop(stops, days, pt, day, maxKm = Infinity) {
  const that = day ? stops.filter((s, i) => days[i] && day >= days[i].from && day <= days[i].to) : [];
  const onDay = closestStop(that, pt);
  if (onDay && onDay.d <= maxKm) return onDay;
  const any = closestStop(stops, pt);
  if (any && any.d <= maxKm) return any;
  return onDay;
}

// The stop for a photo with no location, from when it was taken: the stop covering that day, and on a shared day
// the one with a photo taken closest in time. Null if no stop covers the day.
export function stopByTime(stops, days, taken, photosOf = () => []) {
  const day = isoDay(taken);
  const that = day ? stops.filter((s, i) => days[i] && day >= days[i].from && day <= days[i].to) : [];
  if (that.length < 2) return that[0] || null;
  const t = Date.parse(taken);
  const gap = (s) => Math.min(Infinity, ...photosOf(s).filter((p) => p.taken).map((p) => Math.abs(Date.parse(p.taken) - t)).filter(Number.isFinite));
  return Number.isFinite(t) ? that.slice().sort((a, b) => gap(a) - gap(b))[0] : that[0];
}
