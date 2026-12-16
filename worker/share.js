// Temporary links to look at some photos without a login code: /shared/<token> is a page of them, and
// /shared/<token>/<n> is one photo. The token carries which photos and when it stops working, signed with
// SESSION_SECRET, so nothing is stored and it can't be changed to show other photos. Made by the MCP server's
// share_photos tool (worker/mcp/tools.js) for someone who may see the trip. Changing SESSION_SECRET ends every link.
import { hmacHex, sameText } from "./gate/codes.js";
import { doc, esc } from "./gate/pages.js";
import { viewerCopy } from "./mcp/jpeg.js";
import { photoLocationOf, isHidden } from "../scripts/location.mjs";

export const MAX_HOURS = 168;
export const MAX_PHOTOS = 60;

const b64url = (s) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64url = (s) => decodeURIComponent(escape(atob(s.replace(/-/g, "+").replace(/_/g, "/"))));

// photos: [{ src, thumb?, caption? }]. Returns { link, expires }.
export async function makeShare(env, origin, { title = "", photos, hours = 24, now = Date.now() }) {
  const e = now + Math.min(Math.max(hours, 1), MAX_HOURS) * 3600000;
  const payload = b64url(JSON.stringify({ t: String(title).slice(0, 80), e, p: photos.slice(0, MAX_PHOTOS).map((x) => [x.src, x.thumb || "", String(x.caption || "").slice(0, 140)]) }));
  const sig = await hmacHex(env.SESSION_SECRET, `share:${payload}`);
  return { link: `${origin}/shared/${payload}.${sig}`, expires: new Date(e).toISOString() };
}

async function open(env, token, now) {
  const m = String(token).match(/^([A-Za-z0-9_-]{10,8000})\.([0-9a-f]{64})$/);
  if (!m || String(env.SESSION_SECRET || "").length < 32) return null;
  if (!sameText(m[2], await hmacHex(env.SESSION_SECRET, `share:${m[1]}`))) return null;
  let s;
  try { s = JSON.parse(unb64url(m[1])); } catch { return null; }
  return s && s.e > now && Array.isArray(s.p) ? s : null;
}

const SAFE = /^photos\/[\w./-]+\.jpg$/;
const gone = () => doc("Link ended · Hawalius", '<main class="hw-narrow"><h1 class="ui-title">This link has ended</h1><p class="ui-secondary hw-mt">Ask whoever sent it for a new one.</p></main>', 404);

// Answers /shared/...; null for anything else.
export async function shared(request, env, now = Date.now()) {
  const url = new URL(request.url);
  const m = url.pathname.match(/^\/shared\/([^/]+)(?:\/(\d{1,3})(\/thumb)?)?$/);
  if (!m) return null;
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405 });
  const s = await open(env, m[1], now);
  if (!s) return gone();
  if (m[2] === undefined) {
    const until = new Date(s.e).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
    // Leave out photos hidden since the link was made.
    const recs = new Map();
    for (const id of new Set(s.p.map(([src]) => src.split("/")).filter((x) => x.length > 2).map((x) => x[1]))) {
      const o = await env.MEDIA.get(`trips/${id}.json`);
      if (o) recs.set(id, await o.json());
    }
    const visible = ([src]) => { const r = recs.get(src.split("/")[1]); return !(r && isHidden(r.trip, r.photos, src)); };
    const kept = s.p.map((x, i) => [x, i]).filter(([x]) => visible(x));
    const items = kept.map(([[, , caption], i]) => `<li><a href="/shared/${m[1]}/${i}"><img src="/shared/${m[1]}/${i}/thumb" alt="${esc(caption)}" loading="lazy"></a>${caption ? `<p class="ui-footnote ui-secondary">${esc(caption)}</p>` : ""}</li>`).join("");
    const res = doc(`${s.t || "Photos"} · Hawalius`, `<main class="ui-page hw-page hw-shared">
<header class="ui-page-head"><h1 class="ui-large-title">${esc(s.t || "Photos")}</h1><p class="ui-summary">${kept.length} photo${kept.length === 1 ? "" : "s"} · link works until ${esc(until)} UTC</p></header>
<ul class="hw-gallery">${items}</ul>
</main>`);
    res.headers.set("X-Robots-Tag", "noindex, nofollow");
    return res;
  }
  const item = s.p[+m[2]];
  if (!item) return gone();
  const key = m[3] && item[1] ? item[1] : item[0];
  if (!SAFE.test(key) || key.includes("..")) return gone();
  // Whoever has the link is a viewer: no hidden photos, and GPS no finer than the trip's setting.
  const seg = key.split("/"), recObj = seg.length > 2 ? await env.MEDIA.get(`trips/${seg[1]}.json`) : null;
  const rec = recObj ? await recObj.json() : null;
  if (rec && isHidden(rec.trip, rec.photos, key)) return gone();
  const obj = await env.MEDIA.get(key);
  let body, type = "image/jpeg";
  if (obj) {
    body = viewerCopy(new Uint8Array(await obj.arrayBuffer()), photoLocationOf(rec?.trip));
    if (!body) return gone();
  }
  else {
    const res = await env.ASSETS.fetch(new Request(new URL(`/${key}`, url)));
    if (!res.ok) return gone();
    body = res.body;
  }
  const age = Math.max(0, Math.floor((s.e - now) / 1000));
  return new Response(request.method === "HEAD" ? null : body, { headers: { "content-type": type, "cache-control": `private, max-age=${age}`, "x-robots-tag": "noindex", "referrer-policy": "no-referrer" } });
}
