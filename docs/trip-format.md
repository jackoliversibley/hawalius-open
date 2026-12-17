# The trip file

A trip is one JSON file, `trips/<name>-<year>.json`, or a trip saved by the app in the same shape. Start from
[`example-trip.json`](example-trip.json). `npm test` and `npm run build` check every trip file
([`scripts/validate.mjs`](../scripts/validate.mjs)) and say exactly what is wrong. Paths below are from the top of
the repository.

| Field | What it is |
|---|---|
| `id` | Lower-case letters, digits and hyphens. Used in links (`#japan-2019-tokyo`) |
| `title`, `short`, `subtitle`, `year` | Name, short name for the trip switcher, one grey line, and the year (trips are sorted by it) |
| `intro`, `overview` | Shown on the trip's overview: the introduction, then the trip's own sections, each `{ id, title, kind: "prose" or "list", text or items }` (for example Running jokes). An older trip's `topics` list still shows, as "Ongoing topics of chat", and Edit trip turns it into a section |
| `start` | Optional: where the trip began, `{ "name": "London Heathrow", "lat": 51.47, "lng": -0.45 }`. The first stop's `arrive` then travels from here |
| `end` | Optional: where the trip finished if that isn't a stop, such as the flight home: `{ "name": "London Heathrow", "lat": 51.47, "lng": -0.45, "arrive": { "by": "flight" } }`. `arrive` works as a stop's does and is a flight when left out. Without `start` or `end`, the first or last stop is where the trip begins or ends |
| `stops` | In the order they happened. Each needs `id`, `name`, `lat`, `lng` |
| `stops[].date` | Optional: `"2019-04-02"` or `"2019-04-02/2019-04-05"`. Without it, dates come from the stop's photos and run on to the day you reach the next stop, so a travel day counts for both: in London on the 12th and off to Birmingham on the 13th makes London 12–13 and Birmingham from the 13th. Write a `date` the same way, with the day you left as the last day of one stop and the first of the next |
| `stops[].arrive` | How you got there: `{ "by": "flight" | "campervan" | "car" | "bus" | "train" | "ferry" | "boat" | "walk" | "other", "via": [[lat, lng], ...] }`. Road legs follow the roads through each `via` point and trains follow the railways; ferries and boats go straight through their `via` points, so add a few at sea. Several ways in one journey: `{ "legs": [{ "by": "ferry", "via": [...], "to": [lat, lng] }, { "by": "campervan" }] }`, where each leg but the last says where it ends |
| `stops[].sideTrips` | Trips out from the stop to one of its places: `[{ "to": "<place id>", "by": "campervan", "via": [...] }]`. Drawn when the stop is open, and listed in the panel to play. Add `"guess": true` (to the place too) for one you think happened but nobody wrote down, and `"hidden": true` to keep one off the map |
| `stops[].places` | Named spots within the stop, pinned on the map when the stop is open. Each can have a `hero` (a photo `src`) to lead its photos |
| `stops[].arrive.waypoints` | Up to two stops on the way there, such as lunch by a river: `[{ "id": "river-lunch", "name": "Waikato River", "lat": -37.9, "lng": 175.5, "side": true }]`. The route passes through them, or with `"side": true` takes a short spur. Photos and writing pin to them with `"at"`, like a place, and they can have a `hero` |
| `sections` | The headings each stop is written under, in order: `[{ "id": "what-we-did", "title": "What we did", "kind": "prose" }]`. `"prose"` is paragraphs, `"list"` is one line per item. New trips start with What we did, Funniest story and Most interesting person we met; rename, reorder or add your own in Edit trip |
| `stops[].sections` | The stop's words under each section: `{ "what-we-did": "Paragraphs of text", "highlights": ["A line", { "text": "...", "at": "<place id>" }] }`. Each key is a section `id`; list items can be pinned to a place |
| `stops[].stories`, `memories` | Older trips without `sections`: lines of text, or `{ "text": "...", "at": "<place id>" }`, shown as Stories and Other memories |
| `photos[].hidden`, `stops[].photos[].hidden` | Optional: `true` hides a photo. It stays in Edit trip for the trip's owner, admins and collaborators; viewers and shared links never get it, and the site refuses its file to them |
| `photos[].rotate`, `stops[].photos[].rotate` | Optional: turn a photo that came out sideways, `90`, `180` or `270` degrees clockwise. Edit trip sets it with Rotate |
| `photos[].score`, `quality`, `hash`, `tone` | Worked out, not written by hand ([`scripts/likeness.mjs`](../scripts/likeness.mjs)): the photo's score (0 to 100, which picks the lead photo when there is no `hero`), its parts (`sharpness`, `exposure`, `contrast`, `colour`, 0 to 100), and two fingerprints for finding near-duplicates: `hash` (16 hex digits, the shape in light and dark) and `tone` (96 hex digits, a 4 by 4 grid of colours). See Similar photos |
| `stops[].photos` | Hand-placed photos: `{ "src": "photos/x.jpg", "alt": "...", "caption": "...", "at": "<place id>" }` |
| `stops[].pending` | A note that a stop is still to be written up |
| `stops[].photoOrder` | Optional: the stop's photos in the order to show them, as a list of `src`. Set by dragging in Edit trip's Photos tab; without it, photos are grouped by place, then by date |
| `stops[].hero`, `hero` | Optional: the photo (its `src`) to lead a stop or the trip. Without one, the best-scoring photo leads |
| `photoLocation` | How precisely **viewers** see where photos were taken: `"exact"`, `"50m"` (the default) or `"none"`. The site stores locations exactly; the trip's owner, admins and collaborators see them exactly, and viewers get them rounded (`scripts/location.mjs`). Only the trip's admins can change it |
| `bestOf` | Optional: what makes a photo the best, for picking the lead photo of the trip, each stop and each place when no `hero` is chosen. `{ "quality": 25, "apple": 40, "aesthetic": 35, "people": 15, "favourite": 20, "docs": true, "who": [] }`: the first three mix how good a photo looks (its own `score`, Apple Photos' score and an image model's), `people` and `favourite` are bonus points for someone who counts being in it (more the bigger their face) and for a Photos favourite, `docs` drops documents and screenshots, and `who` lists the people who count (empty: anyone who recurs). Only the trip's admins can change it, in Edit trip > Best photos. See [Best photos](../README.md#best-photos) |
| `lines` | Optional: the route line colours and style, `{ "travelled": "#B4441C", "ahead": "#8E8E93", "style": "solid" | "dashed" | "dotted" }`. Flights, ferries and boats stay dotted |
| `vehicles` | Optional: the vehicle drawn for each way of travelling, `{ "campervan": { "design": "poptop", "colours": ["#F4F1E8", "#B4441C", "#B4441C"] } }`. Designs and their colour zones are in `src/vehicles.js`; the first of each is the default |
