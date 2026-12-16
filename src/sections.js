// Sections: the headings each stop is written under. A trip lists them in "sections" ([{ id, title, kind }], kind
// "prose" for paragraphs or "list" for one line per item) and each stop keeps its words in "sections" ({ id: text or
// [items] }). Older trips without sections have two lists, "stories" and "memories", read as sections of that name.
const LEGACY_SECTIONS = [{ id: "stories", title: "Stories", kind: "list" }, { id: "memories", title: "Other memories", kind: "list" }];
const DEFAULT_SECTIONS = [
  { id: "what-we-did", title: "What we did", kind: "prose" },
  { id: "funniest-story", title: "Funniest story", kind: "prose" },
  { id: "most-interesting-person", title: "Most interesting person we met", kind: "prose" },
];
export const sectionsOf = (t) => (Array.isArray(t.sections) ? t.sections : LEGACY_SECTIONS);
// The trip's own overview sections, shown under its introduction: [{ id, title, kind: "prose" | "list", text | items }].
// An older trip's "topics" list reads as one list section, "Ongoing topics of chat".
export const overviewOf = (t) => Array.isArray(t.overview) ? t.overview
  : t.topics?.length ? [{ id: "topics", title: "Ongoing topics of chat", kind: "list", items: t.topics.map((x) => (typeof x === "string" ? x : x.text)) }] : [];
export function sectionText(s, sec) {
  const v = s.sections?.[sec.id] ?? (Array.isArray(s.sections) || s.sections ? undefined : sec.id === "stories" ? s.stories : sec.id === "memories" ? s.memories : undefined);
  if (sec.kind === "prose") return typeof v === "string" ? v : Array.isArray(v) ? v.map((x) => (typeof x === "string" ? x : x.text)).join("\n\n") : "";
  return Array.isArray(v) ? v : typeof v === "string" && v.trim() ? v.split(/\n+/).filter(Boolean) : [];
}
// How much a stop has written: list items plus non-empty prose sections.
const writtenCount = (t, s) => sectionsOf(t).reduce((n, sec) => n + (sec.kind === "prose" ? (sectionText(s, sec).trim() ? 1 : 0) : sectionText(s, sec).length), 0);

// A photo turned by hand ("rotate": 90, 180 or 270, clockwise) is shown turned everywhere. In a frame cut to the
// photo's shape it is scaled to fill the frame again (--k).
function rotStyle(p) {
  const r = [90, 180, 270].includes(p?.rotate) ? p.rotate : 0;
  if (!r) return "";
  const k = r === 180 || !p.w || !p.h ? 1 : Math.max(p.w / p.h, p.h / p.w);
  return `--rot:${r}deg;--k:${k.toFixed(3)};`;
}
