// Journal tools for the MCP server: talk to Claude (voice mode works well) and it writes the private journal for you.
// Everything goes through /api/journal (worker/journal.js), so the same rules hold as in the app: only the trip's
// Trip admins have a journal, an entry is "me" (only its author, the default) or "admins" (the trip's Trip admins),
// and only its author changes it. There is no delete tool (deletes live in the app).
import { ToolError } from "./tools.js";
import { prepare } from "./jpeg.js";

const fail = (msg) => { throw new ToolError(msg); };
const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const MAX_PHOTO = 8 * 1024 * 1024;
const TRIP_ID = { trip_id: { type: "string", description: "The trip's id, from list_trips" } };
const VIS = { type: "string", enum: ["me", "admins"], description: '"me": only the person you are talking to ever sees it (the default; not even other Trip admins or site admins). "admins": shared with the trip\'s owner and Trip admins, like a family journal. Collaborators and Viewers never see either.' };
const WHERE = {
  stop_id: { type: "string", description: "The stop it is about, from get_trip. Leave out (with place_id and near) for the whole trip." },
  place_id: { type: "string", description: "A place, side trip or waypoint of that stop" },
  near: { type: "string", description: "Or a place name the person said (\"Lake Tekapo\"): matched to the trip's stops, places and waypoints" },
};

const words = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

// { stop, place } from stop_id/place_id, or from a spoken name. Ambiguous or unknown names fail with the choices.
export function whereOf(trip, a) {
  if (a.stop_id) return { stop: a.stop_id, ...(a.place_id ? { place: a.place_id } : {}) };
  if (!a.near) return {};
  const want = words(a.near);
  const hits = [];
  for (const s of trip.stops || []) {
    if (words(s.name).includes(want) || words(s.short).includes(want) || (want.includes(words(s.name)) && words(s.name))) hits.push({ stop: s.id, label: s.name });
    for (const p of [...(s.places || []), ...(s.arrive?.waypoints || [])]) {
      if (words(p.name).includes(want) || (want.includes(words(p.name)) && words(p.name))) hits.push({ stop: s.id, place: p.id, label: `${p.name} (${s.name})` });
    }
  }
  const exact = hits.filter((h) => words(h.label.replace(/ \(.*\)$/, "")) === want);
  const pick = exact.length === 1 ? exact : hits;
  if (pick.length === 1) return { stop: pick[0].stop, ...(pick[0].place ? { place: pick[0].place } : {}) };
  if (!pick.length) fail(`Nothing called "${a.near}" in this trip. Use get_trip to see its stops and places, then pass stop_id (and place_id).`);
  fail(`"${a.near}" could be: ${pick.slice(0, 8).map((h) => h.label).join("; ")}. Ask which, then pass stop_id (and place_id).`);
}

const tripOf = async (c, id) => (await c.load(id)).trip;
const entryOut = (c, e) => ({
  id: e.id, trip: e.trip, title: e.title || null, text: e.text, date: e.date, where: e.at, visibility: e.visibility,
  mine: e.mine, author: e.mine ? "you" : e.authorName, photos: (e.photos || []).length, created: e.created, updated: e.updated,
});
async function api(c, method, path, body, headers) {
  const r = await c.call(method, path, body === undefined ? undefined : body instanceof Uint8Array ? body : JSON.stringify(body), headers || { "content-type": "application/json" });
  if (r.status === 404) fail("No journal there for you. Only a trip's Trip admins (its owner and the people made Trip admin) keep a journal on it, and only its author sees an \"only me\" entry.");
  if (r.status >= 400) fail(r.error || `Hawalius said no (${r.status})`);
  return r;
}

export const JOURNAL_TOOLS = [
  {
    name: "add_journal_entry",
    title: "Write in the journal",
    description: "Writes a private journal entry on a trip, for a Trip admin (its owner or someone made Trip admin). Good for voice notes: tidy what the person said into their own words (first person, their voice, don't invent anything), keep the details and feelings, and pin it where it happened. Private by default: only this person ever sees it. Ask if they want to share it with the trip's other admins (visibility \"admins\"). Nobody else, not Collaborators, Viewers, shared links or site admins, ever sees a journal.",
    inputSchema: {
      type: "object",
      properties: {
        ...TRIP_ID, ...WHERE,
        text: { type: "string", description: "The entry, in the person's own words. Paragraphs separated by a blank line." },
        title: { type: "string", description: "Optional, short" },
        date: { type: "string", description: "The day it is about, YYYY-MM-DD. Today's date if they are on the trip now." },
        visibility: VIS,
      },
      required: ["trip_id", "text"],
    },
    annotations: write,
    async run(c, a) {
      const trip = await tripOf(c, a.trip_id);
      const at = whereOf(trip, a);
      const r = await api(c, "POST", `/api/journal/${a.trip_id}`, { text: a.text, title: a.title || "", date: a.date || null, at, visibility: a.visibility || "me", source: "claude" });
      return { saved: entryOut(c, r.entry), note: r.entry.visibility === "me" ? "Only they can see this entry." : "The trip's Trip admins can see this entry." };
    },
  },
  {
    name: "list_journal",
    title: "Read the journal",
    description: "The journal entries this person may read: their own, and those shared with the trip's Trip admins. Without trip_id, every trip they keep a journal on. Use it before adding to an earlier entry.",
    inputSchema: { type: "object", properties: { trip_id: { type: "string", description: "Optional: one trip" }, stop_id: { type: "string", description: "Optional: one stop of that trip" } } },
    annotations: { readOnlyHint: true, openWorldHint: false },
    async run(c, a) {
      if (!a.trip_id) {
        const r = await api(c, "GET", "/api/journal");
        return { trips: r.trips, entries: r.entries.map((e) => entryOut(c, e)) };
      }
      const r = await api(c, "GET", `/api/journal/${a.trip_id}`);
      const list = a.stop_id ? r.entries.filter((e) => e.at?.stop === a.stop_id) : r.entries;
      return { trip: a.trip_id, entries: list.map((e) => entryOut(c, e)) };
    },
  },
  {
    name: "update_journal_entry",
    title: "Change a journal entry",
    description: "Changes one of this person's own journal entries: its words (or add more with append), title, date, where it is pinned, or who sees it. Only whoever wrote an entry can change it. Deleting is done in the app.",
    inputSchema: {
      type: "object",
      properties: {
        ...TRIP_ID, entry_id: { type: "string", description: "From list_journal" }, ...WHERE,
        text: { type: "string", description: "The whole new text" },
        append: { type: "string", description: "Or words to add at the end, as a new paragraph" },
        title: { type: "string" }, date: { type: "string", description: "YYYY-MM-DD" }, visibility: VIS,
      },
      required: ["trip_id", "entry_id"],
    },
    annotations: write,
    async run(c, a) {
      const cur = (await api(c, "GET", `/api/journal/${a.trip_id}/${a.entry_id}`)).entry;
      if (!cur.mine) fail("Only whoever wrote this entry can change it.");
      const body = {};
      if (a.text != null) body.text = a.text;
      if (a.append) body.text = [body.text ?? cur.text, a.append].filter(Boolean).join("\n\n");
      for (const k of ["title", "date", "visibility"]) if (a[k] != null) body[k] = a[k];
      if (a.stop_id || a.near) body.at = whereOf(await tripOf(c, a.trip_id), a);
      const r = await api(c, "PUT", `/api/journal/${a.trip_id}/${a.entry_id}`, body);
      return { saved: entryOut(c, r.entry) };
    },
  },
  {
    name: "add_journal_photo",
    title: "Add a photo to a journal entry",
    description: "Adds one JPEG photo to one of this person's own journal entries. Journal photos are as private as the entry, and are never shown on the trip.",
    inputSchema: { type: "object", properties: { ...TRIP_ID, entry_id: { type: "string" }, data: { type: "string", description: "The JPEG, base64" } }, required: ["trip_id", "entry_id", "data"] },
    annotations: write,
    async run(c, a) {
      let raw;
      try { raw = Uint8Array.from(atob(String(a.data).replace(/^data:[^,]*,/, "").replace(/\s+/g, "")), (ch) => ch.charCodeAt(0)); } catch { fail("data must be base64"); }
      if (raw.length > MAX_PHOTO) fail("The photo is over 8 MB. Send a smaller copy (about 2000 px across is plenty).");
      if (!prepare(raw)) fail("Only JPEG photos for now. Convert HEIC or PNG to JPEG first.");
      const name = `${Date.now().toString(36)}-claude.jpg`;
      await api(c, "PUT", `/api/journal/${a.trip_id}/${a.entry_id}/photos/${name}`, raw, { "content-type": "image/jpeg", "content-length": String(raw.length) });
      return { added: name };
    },
  },
];
