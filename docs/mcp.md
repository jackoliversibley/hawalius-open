# The MCP server: how it works and how to add a tool

Every Hawalius site is also a remote [MCP](https://modelcontextprotocol.io) server at `/mcp`, so Claude and other AI
assistants can work on trips: sort and caption photos, write stops up, add places and stops, keep the journal. This
guide is for changing it. To connect to it, see [Connect Claude (MCP)](../README.md#connect-claude-mcp).

## How a request flows

```
Claude ──POST /mcp (Bearer token)──▶ worker/mcp/server.js   JSON-RPC: initialize, tools/list, tools/call
                                        │ bearerUser()       worker/oauth/oauth.js: token → person, or 401
                                        ▼
                                     a tool's run(c, args)   worker/mcp/tools.js and friends
                                        │ c.load(id)         read a trip, with the same access checks as the app
                                        │ c.save(t)          PUT /api/trips/<id>: validated and routed like the editor
                                        ▼
                                     worker/index.js api()   the app's own API and rules
```

- **Transport:** Streamable HTTP, stateless: each POST gets one JSON answer, no sessions and no server-sent events,
  so it runs the same on a Worker and on Node. Supported protocol versions are in `VERSIONS` in `server.js`.
- **Sign-in:** OAuth 2.1 with PKCE and dynamic client registration (`worker/oauth/`). The client registers itself,
  the person signs in with their email and password on `/oauth/authorize` (a login code alone is not enough; the
  owner's `ADMIN_CODE` also works), and gets an hour's access token
  and a 30-day refresh token. Only HMACs of tokens are stored. A token stops working the moment its person's code
  changes, is turned off, or their password changes.
- **Who sees what:** everyone, admins included, works only on trips where they are a Collaborator or Trip admin.
  Trips they can only view never appear, so their photos can't be read, downloaded or shared from Claude. Site admins
  also get the people tools (`admin-tools.js`); `tools/list` hides them from everyone else.
- **Instructions:** `INSTRUCTIONS` in `server.js` is what the assistant is told about Hawalius when it connects:
  what a trip is, which tools to start with, and the house rules (ask before removing things, never choose a photo
  privacy setting for someone, write in their own voice). Keep it short and change it when you add a kind of task.

## The files

| File | What's in it |
|---|---|
| `worker/mcp/server.js` | JSON-RPC handling, the tool list, `INSTRUCTIONS` |
| `worker/mcp/tools.js` | trip, stop, place and photo tools, and `context()`: the helpers every tool gets |
| `worker/mcp/admin-tools.js` | people and codes (site admins), and a trip's people (its Trip admins) |
| `worker/mcp/journal-tools.js` | the private journal, through `/api/journal` |
| `worker/mcp/show-tools.js` | slideshows, music and walkthroughs (`slideshow_ideas`, `find_photos`, `pick_photos`, `save_slideshow`, `save_walkthrough`...), and the MCP prompts |
| `worker/mcp/jpeg.js` | reading and rewriting JPEGs: GPS, dates, thumbnails for `view_photos` |
| `worker/oauth/` | registration, consent page, tokens |
| `test/mcp.test.mjs` | the whole flow, from registering a client to calling tools |

## Adding a tool

A tool is an object in one of the `TOOLS` lists. This one counts a trip's stops, places and photos:

```js
// worker/mcp/tools.js, in the TOOLS array
{
  name: "trip_stats",
  title: "Count a trip's stops, places and photos",
  description: "How many stops, places and photos a trip has, and how many photos aren't filed under a stop yet.",
  inputSchema: { type: "object", properties: { ...TRIP_ID }, required: ["trip_id"] },
  annotations: read,
  async run(c, a) {
    const t = await c.load(a.trip_id);
    const photos = allPhotos(t);
    return {
      stops: t.trip.stops.length,
      places: t.trip.stops.reduce((n, s) => n + (s.places || []).length, 0),
      photos: photos.length,
      unfiled: photos.filter((x) => !x.stop).length,
    };
  },
},
```

What each part does:

- **`name`** is what the assistant calls; `title` is shown to people. Lower case and underscores.
- **`description`** is the most important line: it is how the assistant decides when to use the tool. Say what it
  does, what it returns, and anything it must ask the person first.
- **`inputSchema`** is JSON Schema. Reuse `TRIP_ID` and `VERSION` (spread them in) so every tool names a trip the
  same way.
- **`annotations`**: `read` for a tool that changes nothing, `write` for one that does, `destructive` for one that
  removes things. Clients use them to decide when to ask the person before running a tool.
- **`run(c, args)`** returns any JSON-able object (sent as text and as `structuredContent`), or `{ content: [...] }`
  to send images or your own content blocks. Throw with `fail("message")` for anything the person should hear: it
  reaches the assistant as a tool error with that message. Any other error is logged and reported as "Something went
  wrong".

### What `c` gives you

| | |
|---|---|
| `c.user` | `{ id, name, admin }` for the signed-in person |
| `c.load(tripId, need)` | `{ trip, photos, access, owner, saved }`, or fails if they can't open it. Pass `"edit"` before changing it |
| `c.save(t, version)` | saves through `PUT /api/trips/<id>`: validation, permissions and routes, the same as the editor. Returns the new version |
| `c.call(method, path, body, headers)` | any other app API call as this person, such as `/api/journal/...` or `/api/photos/...` |
| `c.photoBytes(src)` | a photo's bytes, for tools that look at photos |
| `c.share(opts)` | a signed temporary photo link, as `share_photos` makes |
| `c.env`, `c.origin` | the bindings and the site's address |

### Rules that keep it safe

1. **Read through `c.load`, write through `c.save` or `c.call`.** Never read or write storage (`c.env.MEDIA`) or the
   database yourself for trip data: the app's API is what checks who may do what, validates the trip, keeps photo
   files inside their own trip, and works out routes. Going round it is how a tool ends up leaking another person's
   trip.
2. **Check the role a change needs.** Collaborators edit content. Settings such as `photoLocation` and who is on a
   trip need a Trip admin: use `adminOf(c, t, "what they tried")`, which fails with a clear message.
3. **No big deletes.** Deleting a trip or a person stays in the app's danger zone, behind typing its name. Tools
   remove small things (a place, a stop) and their descriptions say to ask first.
4. **Exact locations only for people who can edit.** Everyone using MCP can edit the trip, so tools see exact photo
   locations. Anything that leaves the site for someone else (like `share_photos`) must go through the viewer rules:
   no hidden photos, GPS no finer than the trip's setting.
5. **Pass `version` for long conversations.** Tools that save take an optional `version` (from `get_trip`), so a
   change made in the app meanwhile isn't overwritten.
6. **Ask for start and end points; don't guess them.** Routes follow the points a trip gives them, so a ferry leg from
   a guessed point can be routed from the wrong dock, the long way round. For best results the person sets where the
   trip began and ended (the journey home too, with stops on the way such as an airport) and where each leg started
   and ended, such as the exact ferry terminals. `create_trip` and `add_stop` say to ask, and `routeChecks` in
   `tools.js` lists what is still to confirm under `check` in their answers. A tool that sets up journeys should do
   the same.

## Testing it

**Automated:** add a test to `test/mcp.test.mjs`. `connect(call)` registers a client and signs in with a code, and
`tool(call, token, name, args)` calls a tool, all in memory, no network:

```js
test("trip_stats counts a trip", async () => {
  const { call, store } = setup();
  await addCode(store); // Sam, who made sams-walk
  const { access_token } = await connect(call);
  const r = await tool(call, access_token, "trip_stats", { trip_id: "sams-walk" });
  assert.equal(r.structuredContent.stops, 1);
});
```

Then `npm test`.

**By hand, on your computer:** `npm run build && npm start`, then run the
[MCP Inspector](https://github.com/modelcontextprotocol/inspector) with `npx @modelcontextprotocol/inspector`, choose
Streamable HTTP and `http://localhost:8787/mcp`, and connect: it opens the Hawalius sign-in page. (OAuth allows
`http://localhost` redirects, so this works without HTTPS.) In Claude Code:
`claude mcp add --transport http hawalius-dev http://localhost:8787/mcp`.

**From Claude on the web, desktop or phone:** Claude connects from the internet, so your site needs a public HTTPS
address. Deploy it, or open a tunnel to your computer for a test (for example `cloudflared tunnel --url
http://localhost:8787`), set `PUBLIC_URL` to the tunnel's address, and add `https://<that address>/mcp` as a custom
connector. Turn the tunnel off afterwards.

## Things worth adding

- **Resources and more prompts.** `resources/list` is empty. `prompts/list` has the slideshow prompts
  (`worker/mcp/show-tools.js`); one such as "write up a stop from its photos" would give people another one-click start.
- **More of the app as tools:** vehicles and colours, exporting a photo book, the globe's countries visited.
- **Bulk photo import from a link** to a shared album, where a photo service allows it.
