// Trip names: a trip's year always goes before its name, short, as '24, and never inside it, so a
// list of trips scans by year down the left: "'24 Canada and the US", "'20 Northern Ireland and Scotland". A title
// typed with its year in it ("Summer 2026") is shown without it; the stored title is left as it was typed.
// The app carries this file with its exports stripped, so these are globals there.

// The year the trip started: its first dated stop, else its "year", else its first dated photo, else a year in the title.
export function tripStartYear(t) {
  const first = (list) => list.map((d) => String(d || "").slice(0, 4)).filter((y) => /^\d{4}$/.test(y)).sort()[0];
  const stops = t.stops || [];
  return +(first(stops.map((s) => s.date))
    || (/^\d{4}$/.test(String(t.year || "")) ? String(t.year) : "")
    || first([...stops.flatMap((s) => (s.photos || []).map((p) => p.taken)), ...(t.photos || []).map((p) => p.taken)])
    || (String(t.title || "").match(/\b(?:19|20)\d{2}\b/) || [])[0]) || null;
}

// The title without any year in it: "Summer 2026" is "Summer", "Belgium (2023)" is "Belgium", "2019 Korea" is "Korea".
// A title that is only a year is kept as it is.
export function tripBareName(title) {
  const t = String(title || "").trim();
  const bare = t
    .replace(/[(\[]\s*(?:19|20)\d{2}(?:\s*[-–/]\s*(?:(?:19|20)?\d{2}))?\s*[)\]]/g, " ")
    .replace(/(?:^|\s)[’']\d{2}(?=\s|$)/g, " ")
    .replace(/\b(?:19|20)\d{2}(?:\s*[-–/]\s*(?:(?:19|20)?\d{2})\b)?/g, " ")
    .replace(/\s+([,.;:])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s,.;:·\-–]+|[\s,.;:·\-–]+$/g, "")
    .replace(/\s+(?:and|in|of|&)$/i, "");
  return bare || t;
}

// The year as it goes before the name: 2024 is "’24".
export const tripYearTag = (year) => (year ? `’${String(year).slice(-2)}` : "");

// What a trip is called on screen: "’24 Canada and the US". Pass short: true for the trip's short name when it has one.
export function tripName(t, { short = false } = {}) {
  const name = tripBareName((short && t.short) || t.title);
  const tag = tripYearTag(tripStartYear(t));
  return tag ? `${tag} ${name}` : name;
}
