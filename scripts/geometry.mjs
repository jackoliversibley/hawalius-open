// Route geometry shared by the build (scripts/routes.mjs) and the hosted site (worker/), with no Node imports.
export const ROAD = new Set(["road", "campervan", "car", "ev", "bus"]);
const rad = (d) => (d * Math.PI) / 180;
export function km(a, b) {
  const dLat = rad(b[0] - a[0]), dLng = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// The legs of one stop's arrival: "arrive": { "by", "via" } is one leg; "arrive": { "legs": [...] } is several, each
// { "by", "via", "to" } where "to" ([lat, lng]) is where that leg ends (the last leg ends at the stop).
// One past the last stop is the way home, when the trip has an "end": { name, lat, lng, arrive } (a flight unless
// it says otherwise).
export const homeOf = (trip) => trip.end && { ...trip.end, arrive: trip.end.arrive || { by: "flight" } };
export const legCount = (trip) => trip.stops.length + (trip.end ? 1 : 0);
export function legsOf(trip, i) {
  const s = i === trip.stops.length ? homeOf(trip) : trip.stops[i];
  if (!s) return [];
  const from = i === 0 ? trip.start : trip.stops[i - 1];
  if (!from || !s.arrive) return [];
  // Waypoints "on the way" (not "side") are points the route passes through, after any via points of the last leg.
  const through = (s.arrive.waypoints || []).filter((x) => !x.side).map((x) => [x.lat, x.lng]);
  const raw = (s.arrive.legs || [{ by: s.arrive.by, via: s.arrive.via }]).map((l, n, all) => (n === all.length - 1 && through.length ? { ...l, via: [...(l.via || []), ...through] } : l));
  let at = [from.lat, from.lng];
  return raw.map((l, n) => {
    const end = n === raw.length - 1 ? [s.lat, s.lng] : l.to;
    const leg = { by: l.by || "other", stops: [at, ...(l.via || []), end] };
    at = end;
    return leg;
  });
}

// Side trips out from a stop and back: "sideTrips": [{ "to": "<place id>", "by": "campervan", "via": [...] }].
export function sideTripsOf(s) {
  return (s.sideTrips || []).map((x) => {
    const p = (s.places || []).find((q) => q.id === x.to);
    return p && { to: x.to, by: x.by || "campervan", stops: [[s.lat, s.lng], ...(x.via || []), [p.lat, p.lng]] };
  }).filter(Boolean);
}

export const keyOf = (l) => l.by + "|" + l.stops.map((p) => p.join(",")).join(";");

export function greatCircle(a, b, steps = 64) {
  const [p1, l1, p2, l2] = [rad(a[0]), rad(a[1]), rad(b[0]), rad(b[1])];
  const d = 2 * Math.asin(Math.sqrt(Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin((l2 - l1) / 2) ** 2));
  if (d < 1e-6) return [a, b];
  const out = [];
  for (let k = 0; k <= steps; k++) {
    const f = k / steps, A = Math.sin((1 - f) * d) / Math.sin(d), B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(p1) * Math.cos(l1) + B * Math.cos(p2) * Math.cos(l2);
    const y = A * Math.cos(p1) * Math.sin(l1) + B * Math.cos(p2) * Math.sin(l2);
    const z = A * Math.sin(p1) + B * Math.sin(p2);
    out.push([(Math.atan2(z, Math.hypot(x, y)) * 180) / Math.PI, (Math.atan2(y, x) * 180) / Math.PI]);
  }
  return out;
}

// Short flights look flat as a great circle, so they get a gentle arc instead.
export function arc(a, b) {
  const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const dx = b[1] - a[1], dy = b[0] - a[0];
  const ctrl = [mid[0] + dx * 0.18, mid[1] - dy * 0.18];
  const out = [];
  for (let k = 0; k <= 40; k++) { const t = k / 40; out.push([(1 - t) ** 2 * a[0] + 2 * (1 - t) * t * ctrl[0] + t ** 2 * b[0], (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * ctrl[1] + t ** 2 * b[1]]); }
  return out;
}

export const round = (p) => [Math.round(p[0] * 1e4) / 1e4, Math.round(p[1] * 1e4) / 1e4];

export function decode(str, precision = 6) {
  const f = 10 ** precision, out = [];
  let i = 0, lat = 0, lng = 0;
  while (i < str.length) {
    for (const k of [0, 1]) {
      let shift = 0, result = 0, b;
      do { b = str.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
      const d = result & 1 ? ~(result >> 1) : result >> 1;
      if (k === 0) lat += d; else lng += d;
    }
    out.push([lat / f, lng / f]);
  }
  return out;
}

// Douglas-Peucker in degrees: keeps the shape of the road at map scale without thousands of points.
export function simplify(pts, tol) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let best = -1, bd = tol;
    const [y1, x1] = pts[a], [y2, x2] = pts[b], len = Math.hypot(x2 - x1, y2 - y1) || 1e-12;
    for (let n = a + 1; n < b; n++) { const d = Math.abs((x2 - x1) * (y1 - pts[n][0]) - (x1 - pts[n][1]) * (y2 - y1)) / len; if (d > bd) { bd = d; best = n; } }
    if (best > 0) { keep[best] = 1; stack.push([a, best], [best, b]); }
  }
  return pts.filter((_, n) => keep[n]);
}

export const COSTING = { bus: "bus" };


export const flightPath = (stops) => stops.slice(1).flatMap((p, n) => { const a = stops[n]; return km(a, p) > 2500 ? greatCircle(a, p) : arc(a, p); });

// One driving route from a Valhalla server, as [lat, lng] points simplified for the map.
export async function valhalla(url, leg) {
  const body = { costing: COSTING[leg.by] || "auto", directions_type: "none",
    // "via" points only snap to main roads, so a point dropped a little off the highway never sends the route on a
    // loop through side streets.
    locations: leg.stops.map((p, n) => (n === 0 || n === leg.stops.length - 1 ? { lat: p[0], lon: p[1], type: "break" }
      : { lat: p[0], lon: p[1], type: "through", radius: 5000, search_filter: { min_road_class: "secondary" } })) };
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(res.status + " " + (await res.text()).slice(0, 160));
  const j = await res.json();
  return simplify(j.trip.legs.flatMap((x) => decode(x.shape)), 0.0004).map(round);
}

// ---------- Paths along a network of lines (roads or railways) ----------
const SNAP_KM = 30; // a point further than this from any road is joined by a straight line instead
const JOIN_KM = 3; // line ends this close to another line are treated as a junction

export function graph(lines, joinKm = JOIN_KM) {
  const nodes = [], adj = [], keyOf = new Map(), ends = [];
  const node = (p) => {
    const k = p[1].toFixed(4) + "," + p[0].toFixed(4);
    if (!keyOf.has(k)) { keyOf.set(k, nodes.length); nodes.push([p[1], p[0]]); adj.push([]); }
    return keyOf.get(k);
  };
  const edge = (a, b) => { if (a === b) return; const w = km(nodes[a], nodes[b]); adj[a].push([b, w]); adj[b].push([a, w]); };
  for (const line of lines) {
    const ids = line.map(node);
    for (let n = 1; n < ids.length; n++) edge(ids[n - 1], ids[n]);
    ends.push(ids[0], ids[ids.length - 1]);
  }
  // Simplified lines don't always share their junction points, so join each line end to the nearest point nearby.
  // OpenStreetMap ways do share them, so the railways pass 0 and skip this (it is slow on a big network).
  if (joinKm > 0) for (const e of ends) {
    let best = -1, bd = joinKm;
    for (let n = 0; n < nodes.length; n++) {
      if (n === e || adj[e].some(([m]) => m === n)) continue;
      const d = km(nodes[e], nodes[n]);
      if (d < bd) { bd = d; best = n; }
    }
    if (best >= 0) edge(e, best);
  }
  return { nodes, adj };
}

function nearest(g, p) {
  let best = -1, bd = Infinity;
  for (let n = 0; n < g.nodes.length; n++) { const d = km(p, g.nodes[n]); if (d < bd) { bd = d; best = n; } }
  return bd <= SNAP_KM ? best : -1;
}

function shortest(g, a, b) {
  const dist = new Float64Array(g.nodes.length).fill(Infinity), prev = new Int32Array(g.nodes.length).fill(-1);
  const done = new Uint8Array(g.nodes.length);
  dist[a] = 0;
  const heap = [[0, a]];
  const push = (x) => { heap.push(x); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } }
    return top;
  };
  while (heap.length) {
    const [d, u] = pop();
    if (done[u]) continue;
    done[u] = 1;
    if (u === b) break;
    for (const [v, w] of g.adj[u]) if (d + w < dist[v]) { dist[v] = d + w; prev[v] = u; push([dist[v], v]); }
  }
  if (dist[b] === Infinity) return null;
  const path = [];
  for (let u = b; u >= 0; u = prev[u]) path.push(g.nodes[u]);
  return path.reverse();
}

export function follow(g, pts) {
  const out = [pts[0]];
  for (let n = 1; n < pts.length; n++) {
    const a = nearest(g, pts[n - 1]), b = nearest(g, pts[n]);
    const path = a >= 0 && b >= 0 ? shortest(g, a, b) : null;
    // Only keep a road path that is a sensible detour; otherwise a straight line is less misleading.
    const len = path ? path.reduce((t, p, k) => t + (k ? km(path[k - 1], p) : 0), 0) : Infinity;
    if (path && len < km(pts[n - 1], pts[n]) * 3 + 40) out.push(...path);
    out.push(pts[n]);
  }
  return out;
}


// One train route along OpenStreetMap's railways (the data behind OpenRailwayMap), as [lat, lng] points simplified
// for the map. Asks an Overpass server for the passenger lines in a box round the leg, then finds the shortest way
// along them through the leg's points. Returns null when the line doesn't reach, so the caller keeps its fallback.
export async function rail(url, leg) {
  const lat = leg.stops.map((p) => p[0]), lng = leg.stops.map((p) => p[1]);
  const pad = 0.3;
  const box = [Math.min(...lat) - pad, Math.min(...lng) - pad, Math.max(...lat) + pad, Math.max(...lng) + pad];
  if ((box[2] - box[0]) * (box[3] - box[1]) > 400) return null; // a continent of railways is too much to fetch at once
  const q = `[out:json][timeout:90];way["railway"="rail"]["service"!~"."]["usage"!~"industrial|military|tourism|test"](${box.join(",")});out geom;`;
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "hawalius-routes" }, body: "data=" + encodeURIComponent(q) });
  if (!res.ok) throw new Error(res.status + " " + (await res.text()).slice(0, 160));
  const ways = (await res.json()).elements.filter((e) => e.geometry?.length > 1).map((e) => e.geometry.map((p) => [p.lon, p.lat]));
  if (!ways.length) return null;
  const g = graph(ways, 0);
  const path = follow(g, leg.stops);
  // follow() falls back to straight lines between points it can't join; only keep a result that is mostly railway.
  if (path.length <= leg.stops.length + 1) return null;
  return simplify(path, 0.0004).map(round);
}
