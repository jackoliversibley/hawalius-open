// Hawalius as a remote MCP server, at /mcp (Streamable HTTP, stateless: one JSON answer per POST). Connect it in
// Claude as a custom connector with the address https://<your site>/mcp; Claude registers itself and sends you to
// type your login code (worker/oauth/). The tools are in tools.js.
import { TOOLS as TRIP_TOOLS, ToolError, context } from "./tools.js";
import { ADMIN_TOOLS, TRIP_PEOPLE_TOOLS } from "./admin-tools.js";
import { JOURNAL_TOOLS } from "./journal-tools.js";
import { SHOW_TOOLS, PROMPTS } from "./show-tools.js";

const EVERYONE = [...TRIP_TOOLS, ...TRIP_PEOPLE_TOOLS, ...JOURNAL_TOOLS, ...SHOW_TOOLS];
const TOOLS = [...EVERYONE, ...ADMIN_TOOLS];
import { bearerUser, challenge, cors } from "../oauth/oauth.js";

const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const SERVER = { name: "hawalius", title: "Hawalius", version: "1.0.0" } /* as package.json; test/mcp.test.mjs checks */;

export const INSTRUCTIONS = `Hawalius keeps someone's trips as a map they step through, stop by stop, in the order the trip happened.
A trip has stops; each stop has places (points of interest, pinned on the map), side trips out to some of those places, how they travelled there, writing under the trip's sections (prose or lists of lines), and photos.
Start with list_trips, then get_trip. To sort photos: list_photos (unfiled: true for ones with no stop), look at a few with view_photos, then tag_photos to file them under a stop and pin them to a place, with captions. Write each stop up with update_stop.
Photo locations are kept exact, and you see them exact because you can edit the trip. A trip's photoLocation (exact, about 50 m, or none) is how precisely its viewers see them, and only its admins (owner, trip admins, site admins) can change it. If a trip admin adds the first photo before it is set, ask them which; never choose for them.
Ask before removing stops, places or side trips, and before replacing someone's code. Deleting a trip or a person can't be done here: point them to the danger zone in the Hawalius app. A login code is shown once when it is made: give it to the admin and don't repeat it. Write in the person's own voice, in plain language, from what they tell you and what the photos show; don't invent events.
Trip admins also keep a private journal on their trips (add_journal_entry, list_journal, update_journal_entry, add_journal_photo). When someone talks a journal entry through with you, write it up in their own voice, pin it where it happened, and keep it "only me" unless they say to share it with the trip's admins. Never put journal writing into the trip itself (update_stop and friends), which its Collaborators and Viewers can see.
Routes follow the points a trip gives them, so set start and end points by hand rather than guessing: when setting up a trip or a stop, ask where the trip began and ended (including the journey home, with stops on the way such as an airport), and where each leg between stops started and ended, such as the exact ferry terminals, stations and airports. A ferry leg from a guessed point can be sent from the wrong dock and the long way round.
Slideshows and walkthroughs: read slideshow_ideas first. It has ready-made ideas such as someone over the years, birthdays, best of a trip and a year in review, and the steps to follow. list_photo_people shows who is in the photos across trips (for Trip admins), and pick_photos picks the best of each year, trip or stop across every trip, skipping near-copies. Always look at the picks with view_photos and swap out wrong face matches before save_slideshow. Music comes from list_music, and layouts, transitions and timing to the beat are automatic. Save shows for the person only ("me") unless they say otherwise. A slideshow you build as your own artifact can be kept on their Shows shelf with save_show_link. save_walkthrough saves a way to play a trip on its map.
Pass the version from get_trip when saving after a long conversation, so a change made meanwhile in the app isn't overwritten.`;

const rpc = (id, result) => ({ jsonrpc: "2.0", id, result });
const rpcError = (id, code, message) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
const reply = (body, status = 200) => cors(new Response(body === null ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } }));

const strip = ({ run, ...t }) => t;

async function callTool(msg, c) {
  const { name, arguments: args = {} } = msg.params || {};
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return rpcError(msg.id, -32602, `Unknown tool: ${name}`);
  try {
    const out = await tool.run(c, args || {});
    if (out?.content) return rpc(msg.id, { content: out.content });
    return rpc(msg.id, { content: [{ type: "text", text: JSON.stringify(out, null, 1) }], structuredContent: out });
  } catch (e) {
    if (e instanceof ToolError) return rpc(msg.id, { content: [{ type: "text", text: e.message }], isError: true });
    console.error("mcp tool", name, e?.stack || e);
    return rpc(msg.id, { content: [{ type: "text", text: "Something went wrong on Hawalius. Try again in a moment." }], isError: true });
  }
}

async function answer(msg, c) {
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return rpcError(msg?.id, -32600, "Invalid request");
  if (msg.id === undefined) return null; // a notification (initialized, cancelled): nothing to say
  switch (msg.method) {
    case "initialize": {
      const asked = msg.params?.protocolVersion;
      return rpc(msg.id, { protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0], capabilities: { tools: { listChanged: false }, prompts: { listChanged: false } }, serverInfo: SERVER, instructions: INSTRUCTIONS });
    }
    case "ping": return rpc(msg.id, {});
    case "tools/list": return rpc(msg.id, { tools: (c.user.admin ? TOOLS : EVERYONE).map(strip) }); // people tools only for admins
    case "tools/call": return callTool(msg, c);
    case "resources/list": return rpc(msg.id, { resources: [] });
    case "prompts/list": return rpc(msg.id, { prompts: PROMPTS.map(({ text, ...p }) => p) });
    case "prompts/get": {
      const p = PROMPTS.find((x) => x.name === msg.params?.name);
      if (!p) return rpcError(msg.id, -32602, `Unknown prompt: ${msg.params?.name}`);
      const args = msg.params?.arguments || {};
      const missing = (p.arguments || []).filter((x) => x.required && !String(args[x.name] || "").trim()).map((x) => x.name);
      if (missing.length) return rpcError(msg.id, -32602, `Missing: ${missing.join(", ")}`);
      const clean = Object.fromEntries(Object.entries(args).map(([k, v]) => [k, String(v).replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 120)]));
      return rpc(msg.id, { description: p.description, messages: [{ role: "user", content: { type: "text", text: p.text(clean) } }] });
    }
    default: return rpcError(msg.id, -32601, `Method not found: ${msg.method}`);
  }
}

export async function mcp(request, env, deps, app) {
  const origin = new URL(request.url).origin;
  if (request.method === "OPTIONS") return cors(new Response(null, { status: 204 }));
  const user = await bearerUser(request, env, deps);
  if (!user) return challenge(origin);
  if (request.method === "GET" || request.method === "DELETE") return cors(new Response(null, { status: 405, headers: { Allow: "POST" } }));
  if (request.method !== "POST") return reply(rpcError(null, -32600, "Use POST"), 405);
  let msg;
  try { msg = await request.json(); } catch { return reply(rpcError(null, -32700, "Parse error"), 400); }
  const c = context({ request, env, user, deps, app });
  if (Array.isArray(msg)) { // older clients may batch
    const out = (await Promise.all(msg.map((m) => answer(m, c)))).filter(Boolean);
    return out.length ? reply(out) : reply(null, 202);
  }
  const out = await answer(msg, c);
  return out ? reply(out) : reply(null, 202);
}
