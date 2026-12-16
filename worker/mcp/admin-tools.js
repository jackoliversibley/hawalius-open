// Admin tools for the MCP server: the people who have login codes, their codes, and which trips they may view or
// edit. The same things as /admin (worker/gate/gate.js), for admins only. A code is only ever stored as an HMAC, so
// it can't be read back: a new one is shown once, when it is made, as on /admin. Nothing here deletes a person or a
// trip: large deletes are only in the app's danger zone. Turning a code off (update_person) is the way
// to stop someone from here.
import { generateCode, hashCode, newId } from "../gate/codes.js";
import { codeProblem, EMAIL, storeOf } from "../gate/gate.js";
import { allTrips, setTripLevel, tripRoles } from "../gate/access.js";
import { ToolError } from "./tools.js";

const fail = (msg) => { throw new ToolError(msg); };
const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

function admin(c) {
  if (!c.user.admin) fail("Only admins can manage people and codes.");
  const store = storeOf(c.env, c.deps);
  if (!store) fail("The login codes database isn't set up.");
  return store;
}
const personOf = async (store, id) => (id && (await store.get(String(id)))) || fail(`No person "${id}". list_people shows everyone.`);
const out = (p, grants) => ({
  id: p.id, name: p.name || null, signed_up: !!p.name, email: p.email || null, role: p.role || "user", active: !!p.active, note: p.note || null,
  last_used: p.last_used_at ? new Date(p.last_used_at).toISOString() : null, sign_ins: p.uses || 0, trips: Object.keys(grants).length, // how many, not which: trips are private, even from site admins
});
// Shown as Viewer and Collaborator; stored as "view" and "edit" in trip_access.
const NAMES = { view: "viewer", edit: "collaborator", admin: "trip_admin" };
const LEVEL = { viewer: "view", collaborator: "edit", trip_admin: "admin", view: "view", edit: "edit", admin: "admin" };
const named = (grants) => Object.fromEntries(Object.entries(grants).map(([t, l]) => [t, NAMES[l] || l]));
const PERSON = { person_id: { type: "string", description: "From list_people" } };

export const ADMIN_TOOLS = [
  {
    name: "list_people",
    title: "List people",
    description: "Admins only. Everyone with a login code: email, the name they chose (none until they first sign in), role (user or admin), whether their code works, when they last signed in, and the trips they are a viewer or collaborator on (they can always edit trips they made). Codes themselves can't be shown: only a new one, when it's made.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true, openWorldHint: false },
    async run(c) {
      const store = admin(c);
      const people = await store.list();
      return { people: await Promise.all(people.map(async (p) => out(p, await store.grantsFor(p.id)))) };
    },
  },
  {
    name: "add_person",
    title: "Add a person",
    description: "Admins only. Adds someone by their email and makes them a login code. They choose their own name when they first sign in. Shows the code once: pass it on to them privately, and don't repeat it later. Leave code out to get an easy one such as harbour-lantern-0417.",
    inputSchema: {
      type: "object",
      properties: {
        email: { type: "string" }, role: { type: "string", enum: ["user", "admin"], default: "user" },
        note: { type: "string", description: "Only admins see it" }, code: { type: "string", description: "Optional: their own code, 8+ letters or numbers" },
      },
      required: ["email"],
    },
    annotations: write,
    async run(c, a) {
      const store = admin(c);
      // Admins add an email only; the person picks their name when they first sign in.
      const name = "";
      const email = String(a.email || "").trim().toLowerCase().slice(0, 254);
      if (!email || !EMAIL.test(email)) fail("Give their email address");
      if (email && (await store.byEmail(email))) fail("Someone already has that email");
      const code = a.code ? String(a.code).trim() : generateCode();
      const problem = codeProblem(c.env, code);
      if (problem) fail(problem);
      const row = { id: newId(), name, email, role: a.role === "admin" ? "admin" : "user", note: String(a.note || "").trim().slice(0, 200), code_hash: await hashCode(c.env.SESSION_SECRET, code), created_at: Date.now() };
      try { await store.insert(row); } catch { fail("That code is already in use. Pick another."); }
      return { person_id: row.id, email, code, shown_once: true, sign_in_at: c.origin };
    },
  },
  {
    name: "update_person",
    title: "Change a person",
    description: "Admins only. Changes someone's email, role (user or admin) or note, or turns their code off (active: false signs them out at once) or back on. Names are theirs to set.",
    inputSchema: {
      type: "object",
      properties: { ...PERSON, email: { type: "string" }, role: { type: "string", enum: ["user", "admin"] }, note: { type: "string" }, active: { type: "boolean" } },
      required: ["person_id"],
    },
    annotations: write,
    async run(c, a) {
      const store = admin(c);
      const p = await personOf(store, a.person_id);
      const f = { name: p.name, email: p.email || "", role: p.role || "user", note: p.note || "", active: !!p.active };
      if (a.email !== undefined) {
        f.email = String(a.email).trim().toLowerCase().slice(0, 254);
        if (f.email && !EMAIL.test(f.email)) fail("That email doesn't look right");
        const other = f.email && (await store.byEmail(f.email));
        if (other && other.id !== p.id) fail("Someone else already has that email");
      }
      if (a.role !== undefined) f.role = a.role === "admin" ? "admin" : "user";
      if (a.note !== undefined) f.note = String(a.note).trim().slice(0, 200);
      if (a.active !== undefined) f.active = !!a.active;
      await store.update(p.id, f);
      return { ok: true, person: out(await store.get(p.id), await store.grantsFor(p.id)) };
    },
  },
  {
    name: "new_code",
    title: "Give someone a new code",
    description: "Admins only. Replaces someone's login code: the old one stops working at once, and anything connected with it is signed out. Shows the new code once: pass it on privately.",
    inputSchema: { type: "object", properties: { ...PERSON, code: { type: "string", description: "Optional: the new code; otherwise one is made up" } }, required: ["person_id"] },
    annotations: { ...write, destructiveHint: true },
    async run(c, a) {
      const store = admin(c);
      const p = await personOf(store, a.person_id);
      const code = a.code ? String(a.code).trim() : generateCode();
      const problem = codeProblem(c.env, code);
      if (problem) fail(problem);
      const hash = await hashCode(c.env.SESSION_SECRET, code);
      const clash = await store.byHash(hash);
      if (clash && clash.id !== p.id) fail("That code is already in use. Pick another.");
      await store.setHash(p.id, hash);
      return { person_id: p.id, email: p.email || null, code, shown_once: true, old_code_works: false };
    },
  },
];

// A trip's people, for anyone who is an admin of that trip (site admins, its owner and its trip admins), as on
// /trip/<id>/people. Listed for everyone: the check is per trip.
async function tripAdmin(c, tripId) {
  const store = storeOf(c.env, c.deps) || fail("The login codes database isn't set up.");
  const trip = (await allTrips(c.env, c.request)).find((t) => t.id === tripId) || fail(`No trip "${tripId}"`);
  const role = (await tripRoles(c.env, c.user, c.deps))(trip.id, trip.owner);
  if (role !== "admin") fail(`Only the trip's owner, its trip admins and site admins can choose who is on "${trip.title}".`);
  return { store, trip };
}

export const TRIP_PEOPLE_TOOLS = [
  {
    name: "list_trip_people",
    title: "Who is on a trip",
    description: "For a trip's admins (its owner, trip admins and site admins): who else is on the trip, as viewer (can open it), collaborator (can also change it) or trip_admin (can also choose who is on it).",
    inputSchema: { type: "object", properties: { trip_id: { type: "string" } }, required: ["trip_id"] },
    annotations: { readOnlyHint: true, openWorldHint: false },
    async run(c, a) {
      const { store, trip } = await tripAdmin(c, a.trip_id);
      const people = [];
      const on = await store.peopleOn(trip.id);
      if (trip.owner && trip.owner !== "admin" && !on.some((p) => p.id === trip.owner)) on.push({ id: trip.owner, level: "admin" });
      for (const { id, level } of on) {
        const p = await store.get(id);
        if (p) people.push({ person_id: c.user.admin ? p.id : undefined, email: p.email || null, name: p.name || null, role: NAMES[level] || level, made_trip: id === trip.owner, active: !!p.active });
      }
      return { trip: trip.title, people };
    },
  },
  {
    name: "set_trip_access",
    title: "Choose who is on a trip",
    description: "For a trip's admins. Makes someone a viewer (can open it), collaborator (can also change it, and use it through MCP) or trip_admin (can also choose who is on it), or takes them off the trip (none). Give their email; someone new to Hawalius gets a login code, shown once, to pass on privately. Site admins may give person_id instead.",
    inputSchema: {
      type: "object",
      properties: { trip_id: { type: "string" }, email: { type: "string" }, person_id: { type: "string" }, role: { type: "string", enum: ["viewer", "collaborator", "trip_admin", "none"] } },
      required: ["trip_id", "role"],
    },
    annotations: write,
    async run(c, a) {
      const { store, trip } = await tripAdmin(c, a.trip_id);
      const level = LEVEL[a.role ?? a.level] || "";
      let p = null, revealed = null;
      if (a.person_id) {
        if (!c.user.admin) fail("Give their email instead");
        p = await personOf(store, a.person_id);
      } else {
        const email = String(a.email || "").trim().toLowerCase().slice(0, 254);
        if (!EMAIL.test(email)) fail("Give their email address");
        p = await store.byEmail(email);
        if (!p) {
          if (!level) fail(`${email} isn't on Hawalius`);
          const code = generateCode();
          p = { id: newId(), name: "", email, role: "user", note: `Added to ${trip.title} by ${c.user.name}`, code_hash: await hashCode(c.env.SESSION_SECRET, code), created_at: Date.now() };
          await store.insert(p);
          revealed = code;
        }
      }
      // Whoever made the trip is a Trip admin like any other, so they can be changed too.
      const problem = await setTripLevel(c.env, store, trip, p.id, level);
      if (problem) fail(problem);
      return { ok: true, trip: trip.title, person: p.name || p.email, role: level ? NAMES[level] : "none", ...(revealed ? { new_login_code: revealed, shown_once: true } : {}) };
    },
  },
];
