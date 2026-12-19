// Who may see or edit which trip. The admin may edit everything; a trip's owner may edit it; anyone else gets what
// the admin granted them on /admin (D1 table trip_access: "view" or "edit"), or nothing.
//
//   const can = await tripAccess(env, user, deps);
//   can(tripId, ownerId)   // "edit" | "view" | null
import { storeOf } from "./gate.js";

// Trip access given to the account, plus any given to this login code itself when it is a twin (migrations/0011).
async function grantsOf(store, user) {
  if (!store) return {};
  const own = await store.grantsFor(user.id);
  return user.code && user.code !== user.id ? { ...(await store.grantsFor(user.code)), ...own } : own;
}

export const LEVELS = ["view", "edit", "admin"];
const RANK = { view: 1, edit: 2, admin: 3 };
export const atLeast = (level, need) => (RANK[level] || 0) >= RANK[need];

// The person who made a trip is simply its first Trip admin. A grant for them
// on the trip, if another trip admin set one, wins, so they can be made a Collaborator or Viewer like anyone else.
const roleFrom = (grants, me, tripId, ownerId) => grants[tripId] || (ownerId && ownerId === me ? "admin" : null);

// Everyone who is a Trip admin of a saved trip: its maker (unless a grant says otherwise) and anyone granted admin.
export async function tripAdmins(store, trip) {
  const people = await store.peopleOn(trip.id);
  const ids = new Set(people.filter((p) => p.level === "admin").map((p) => p.id));
  if (trip.owner && trip.owner !== "admin" && !people.some((p) => p.id === trip.owner)) ids.add(trip.owner);
  return [...ids];
}

// Sets one person's level on a trip ("view", "edit", "admin", or anything else for none), the same for the maker as
// for anyone. A trip always keeps at least one Trip admin. Taking the maker off the trip passes the trip's record to
// another Trip admin, so it isn't deleted with their account later. Returns an error message, or "".
export async function setTripLevel(env, store, trip, personId, level) {
  const real = ["view", "edit", "admin"].includes(level) ? level : "";
  const admins = await tripAdmins(store, trip);
  const others = admins.filter((id) => id !== personId);
  if (admins.includes(personId) && real !== "admin" && !others.length && trip.owner !== "admin") {
    return "A trip needs at least one Trip admin. Make someone else a Trip admin first.";
  }
  if (personId === trip.owner && trip.owner !== "admin") {
    if (!real) {
      const key = `trips/${trip.id}.json`;
      const rec = await (await env.MEDIA.get(key))?.json();
      if (rec) {
        rec.owner = others[0];
        await env.MEDIA.put(key, JSON.stringify(rec), { httpMetadata: { contentType: "application/json" } });
        if (others[0]) await store.setGrant(others[0], trip.id, "admin");
      }
    }
  }
  await store.setGrant(personId, trip.id, real);
  return "";
}

export const SUPPORT_HOURS = 24;

// Site admins run Hawalius (people, codes, sign-ins) but don't see people's trips. They see a trip
// like anyone else: the trips that come with the site, trips they're on, and, for support, a trip whose admins have
// let them in for 24 hours. Support access is view only: no changes, and no downloading, exporting or
// sharing, which need more than view everywhere (export needs Trip admin; MCP hides view-only trips).
async function siteAdminRole(store, user, now = Date.now()) {
  const grants = await grantsOf(store, user);
  const support = store?.supportOpen ? await store.supportOpen(now) : {};
  return (tripId, ownerId) => {
    if (ownerId === "admin") return "admin";
    const own = roleFrom(grants, user.id, tripId, ownerId);
    if (own === "admin" || own === "edit") return own;
    return own || (support[tripId] ? "view" : null);
  };
}

export async function tripAccess(env, user, deps = {}) {
  if (!user) return () => null;
  const store = storeOf(env, deps);
  if (user.admin) { const role = await siteAdminRole(store, user); return (t, o) => { const r = role(t, o); return r === "admin" ? "edit" : r; }; }
  const grants = await grantsOf(store, user);
  // A shared code only ever views.
  if (user.shared) return (tripId) => (grants[tripId] ? "view" : null);
  return (tripId, ownerId) => { const r = roleFrom(grants, user.id, tripId, ownerId); return r === "admin" ? "edit" : r; };
}

// A person's role on one trip: "admin" (site admins, the owner and trip admins), "edit", "view" or null. can() above
// folds "admin" into "edit"; this keeps it, for choosing who else is on a trip and for its settings.
export async function tripRoles(env, user, deps = {}) {
  if (!user) return () => null;
  const store = storeOf(env, deps);
  if (user.admin) return siteAdminRole(store, user);
  const grants = await grantsOf(store, user);
  if (user.shared) return (tripId) => (grants[tripId] ? "view" : null);
  return (tripId, ownerId) => roleFrom(grants, user.id, tripId, ownerId);
}

// Every trip the admin can hand out: the built-in ones (dist/_data/trips.json, written by the build) and the ones
// saved in R2 (trips/<id>.json). [{ id, title, owner }], built-in first. A saved copy of a built-in trip is one trip.
export async function allTrips(env, request) {
  const out = new Map();
  try {
    const res = await env.ASSETS.fetch(new Request(new URL("/_data/trips.json", request.url)));
    if (res.ok) for (const t of await res.json()) out.set(t.id, { id: t.id, title: t.title || t.id, owner: "admin", stops: t.stops?.length || 0, photos: t.photos?.length || 0, saved: 0 });
  } catch {}
  try {
    const list = await env.MEDIA.list({ prefix: "trips/" });
    for (const o of list.objects) {
      const rec = await (await env.MEDIA.get(o.key))?.json();
      if (rec?.trip?.id) out.set(rec.trip.id, { id: rec.trip.id, title: rec.trip.title || rec.trip.id, owner: out.get(rec.trip.id)?.owner || rec.owner,
        stops: rec.trip.stops?.length || 0, photos: rec.photos?.length || 0, saved: Date.parse(rec.saved || "") || o.uploaded?.getTime?.() || 0 });
    }
  } catch {}
  return [...out.values()];
}
