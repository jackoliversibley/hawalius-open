// The photo book as a real PDF (Export > Photo book), in one of three styles, on A4, A3 or A2, portrait or landscape:
//   Atlas    clean and orderly: a photo cover, an itinerary with days and coordinates, each stop with a small map, set in
//            Inter with coordinates in DM Mono.
//   Journal  a travel journal on warm paper: Fraunces italic headings, Lora text, a drop cap, photos as tilted
//            prints with handwritten captions (Kalam), and a postage-stamp map on each stop.
//   Gallery  photo-led and dark: each stop opens on its best photo full bleed, Fraunces Light titles, photos in
//            justified rows.
// Fonts are OFL (worker/fonts/, copied by the build to _data/fonts); without them, Helvetica, with accents it can't
// show dropped. Maps come from getMap(view, wPx, hPx), which gives JPEG pieces with their Web Mercator bounds
// (worker/export.js fetches Sentinel-2 cloudless); without it, the route is drawn on a plain ground.
import { PDFDocument, StandardFonts, rgb, pushGraphicsState, popGraphicsState, rectangle, clip, endPath, translate, rotateDegrees } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { zlibSync } from "fflate";
import { subline, day, BOOK_STYLES } from "../scripts/export-files.mjs";
export { BOOK_STYLES };
import { sectionsOf, sectionText, overviewOf } from "../src/sections.js";

export const BOOK_SIZES = { A4: [595.28, 841.89], A3: [841.89, 1190.55], A2: [1190.55, 1683.78] };
// The font files each style uses, by role.
export const BOOK_FONTS = {
  atlas: { sans: "Inter-Regular.ttf", bold: "Inter-Bold.ttf", mono: "DMMono-Regular.ttf" },
  journal: { serif: "Lora-Regular.ttf", italic: "Lora-Italic.ttf", display: "Fraunces-SemiBoldItalic.ttf", hand: "Kalam-Regular.ttf" },
  gallery: { display: "Fraunces-Light.ttf", displayItalic: "Fraunces-LightItalic.ttf", sans: "Inter-Regular.ttf", bold: "Inter-Bold.ttf" },
};
// Fonts that come out right only when subset (the rest only whole): checked by eye in every style.
const SUBSET = /^(Fraunces|Lora|DMMono)-/;
export const MAP_CREDIT = "Imagery: Sentinel-2 cloudless 2016 by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2016), CC BY 4.0";

const hex = (h) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
const CLAY = hex("#B4441C"), CLAY_LIGHT = hex("#F2A07B"), WHITE = rgb(1, 1, 1), BLACK = rgb(0, 0, 0), NIGHT = hex("#101214");
const THEMES = {
  atlas: { paper: hex("#FBFAF7"), ink: hex("#16181B"), soft: hex("#62666C"), rule: hex("#DEDAD2"), ground: hex("#2B3A3F"), max: 9 },
  journal: { paper: hex("#F4EEE2"), ink: hex("#2A2420"), soft: hex("#7A6E64"), rule: hex("#BFAF96"), ground: hex("#E4DAC6"), max: 6 },
  gallery: { paper: hex("#121212"), ink: hex("#F2EFEA"), soft: hex("#9A958E"), rule: hex("#2E2E2E"), ground: hex("#1E2528"), max: 10 },
};

// Web Mercator in units of the world (0..1 across, 0..1 down).
export const mx = (lng) => (lng + 180) / 360;
export const my = (lat) => { const r = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180; return (1 - Math.log(Math.tan(Math.PI / 4 + r / 2)) / Math.PI) / 2; };
const kmPerUnit = (lat) => 40075 * Math.cos((lat * Math.PI) / 180);
const haversine = (a, b) => {
  const R = 6371, r = Math.PI / 180, dLat = (b[0] - a[0]) * r, dLng = (b[1] - a[1]) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

// A view (x0,y0,x1,y1 in world units) around points, padded, at least minKm across, with the box's shape.
export function fitView(pts, aspect, { pad = 0.12, minKm = 30 } = {}) {
  const ok = pts.filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
  if (!ok.length) return null;
  const xs = ok.map((p) => mx(p[1])), ys = ok.map((p) => my(p[0]));
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const lat = ok.reduce((s, p) => s + p[0], 0) / ok.length, min = minKm / kmPerUnit(lat);
  let w = Math.max(x1 - x0, min) * (1 + 2 * pad), h = Math.max(y1 - y0, min) * (1 + 2 * pad);
  if (w / h < aspect) w = h * aspect; else h = w / aspect;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  return { x0: cx - w / 2, x1: cx + w / 2, y0: cy - h / 2, y1: cy + h / 2 };
}

// A 1 x 256 PNG, black, clear at the top and darkest at the foot: a smooth shade under white type on photos.
function shadePng(max = 0.68) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const chunk = (type, data) => { const t = [...type].map((c) => c.charCodeAt(0)); return [...u32(data.length), ...t, ...data, ...u32(crc([...t, ...data]))]; };
  const H = 256, raw = [];
  for (let r = 0; r < H; r++) raw.push(0, 0, Math.round(255 * max * (r / (H - 1)) ** 1.6));
  const ihdr = [...u32(1), ...u32(H), 8, 4, 0, 0, 0];
  return new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, ...chunk("IHDR", ihdr), ...chunk("IDAT", [...zlibSync(new Uint8Array(raw))]), ...chunk("IEND", [])]);
}

// opts: { style, size: "A4"|"A3"|"A2", orient: "portrait"|"landscape", fonts: { role: bytes }, getMap }
export async function photoBook(trip, photos, getPhoto, opts = {}) {
  // Older callers pass the Inter fonts directly.
  if (opts?.regular) opts = { fonts: { sans: opts.regular, bold: opts.bold } };
  opts = opts || {};
  const style = BOOK_STYLES.some(([id]) => id === opts.style) ? opts.style : "atlas";
  const base = BOOK_SIZES[opts.size] || BOOK_SIZES.A4;
  const landscape = opts.orient === "landscape";
  const PW = landscape ? base[1] : base[0], PH = landscape ? base[0] : base[1];
  const u = Math.min(PW, PH) / 595.28;
  const T = THEMES[style];
  const getMap = opts.getMap || null;

  const doc = await PDFDocument.create();
  doc.setTitle(trip.title);
  doc.setCreator("Hawalius");

  // Fonts by role; any missing means Helvetica for all, with text it can't show made safe.
  const want = BOOK_FONTS[style], files = opts.fonts || {};
  const F = {};
  let safe = (s) => String(s ?? "");
  if (Object.keys(want).every((k) => files[k])) {
    doc.registerFontkit(fontkit);
    // pdf-lib (fontkit) mis-sets some fonts one way or the other: each is embedded the way that was checked to work.
    for (const k of Object.keys(want)) F[k] = await doc.embedFont(files[k], { subset: SUBSET.test(want[k]) });
  } else {
    const reg = await doc.embedFont(StandardFonts.Helvetica), b = await doc.embedFont(StandardFonts.HelveticaBold), it = await doc.embedFont(StandardFonts.HelveticaOblique);
    for (const k of Object.keys(want)) F[k] = k === "bold" ? b : /italic|display|hand/i.test(k) ? it : reg;
    safe = (s) => [...String(s ?? "").normalize("NFC")].map((c) => { try { reg.encodeText(c); return c; } catch { const d = c.normalize("NFD").replace(/[̀-ͯ]/g, ""); try { reg.encodeText(d); return d; } catch { return ""; } } }).join("");
  }
  const body = F.sans || F.serif;

  // ---- Drawing helpers --------------------------------------------------------------------------------------
  let page;
  const pages = []; // full-bleed pages (covers, openers) get no footer
  const addPage = (bare = false) => {
    page = doc.addPage([PW, PH]);
    page.drawRectangle({ x: 0, y: 0, width: PW, height: PH, color: T.paper });
    pages.push({ page, bare });
    return page;
  };
  const withClip = (box, draw) => {
    page.pushOperators(pushGraphicsState(), rectangle(box.x, box.y, box.w, box.h), clip(), endPath());
    draw();
    page.pushOperators(popGraphicsState());
  };
  // Draw with the origin moved to (x, y) and turned by deg (anticlockwise).
  const turned = (x, y, deg, draw) => {
    page.pushOperators(pushGraphicsState(), translate(x, y), rotateDegrees(deg));
    draw();
    page.pushOperators(popGraphicsState());
  };
  const width = (s, f, size) => f.widthOfTextAtSize(safe(s), size);
  const say = (s, x, y, f, size, color = T.ink) => page.drawText(safe(s), { x, y, size, font: f, color });
  // Capitals set with a little air between letters.
  const track = (s, x, y, f, size, color = T.ink, t = 0.14) => { for (const c of safe(s)) { page.drawText(c, { x, y, size, font: f, color }); x += f.widthOfTextAtSize(c, size) + t * size; } };
  const wrap = (text, f, size, w, firstIndent = 0, firstLines = 0) => {
    const out = [];
    for (const para of safe(text).split(/\n/)) {
      let line = "";
      for (const word of para.split(/\s+/).filter(Boolean)) {
        const lim = w - (out.length < firstLines ? firstIndent : 0);
        const next = line ? line + " " + word : word;
        if (f.widthOfTextAtSize(next, size) <= lim || !line) line = next;
        else { out.push(line); line = word; }
      }
      out.push(line);
    }
    return out;
  };
  // A photo's width over height as shown.
  const aspectOf = ([img, p]) => (p.rotate === 90 || p.rotate === 270 ? img.height / img.width : img.width / img.height);
  // An image filling a box (cropped to it), turned if the photo was turned by hand.
  const photoIn = ([img, p], box) => {
    const r = [90, 180, 270].includes(p.rotate) ? p.rotate : 0;
    const a = aspectOf([img, p]);
    let w = box.w, h = box.w / a;
    if (h < box.h) { h = box.h; w = h * a; }
    const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
    const dw = r % 180 ? h : w, dh = r % 180 ? w : h;
    withClip(box, () => turned(cx, cy, -r, () => page.drawImage(img, { x: -dw / 2, y: -dh / 2, width: dw, height: dh })));
  };

  // ---- Photos ------------------------------------------------------------------------------------------------
  const listOf = (s) => {
    const list = [...(s.photos || []), ...photos.filter((p) => p.stop === s.id)].filter((p) => !p.hidden);
    const lead = list.find((p) => p.src === s.hero);
    return lead ? [lead, ...list.filter((p) => p !== lead)] : list;
  };
  const cache = new Map();
  const load = async (p) => {
    if (cache.has(p.src)) return cache.get(p.src);
    let out = null;
    try {
      const bytes = await getPhoto(p.src);
      if (bytes && bytes[0] === 0xff && bytes[1] === 0xd8) out = [await doc.embedJpg(bytes), p];
    } catch {}
    cache.set(p.src, out);
    return out;
  };
  const imagesOf = async (s, max) => {
    const out = [];
    for (const p of listOf(s)) { if (out.length >= max) break; const x = await load(p); if (x) out.push(x); }
    return out;
  };
  const tripHero = async () => {
    const all = [...trip.stops.flatMap(listOf), ...photos.filter((p) => !p.hidden && !p.stop)];
    const wide = all.filter((p) => !p.w || p.w >= p.h).sort((a, b) => (b.best ?? b.score ?? 0) - (a.best ?? a.score ?? 0));
    const pick = all.find((p) => p.src === trip.hero) || wide[0] || all[0];
    return pick ? load(pick) : null;
  };

  // ---- Maps --------------------------------------------------------------------------------------------------
  const lines = [];
  (trip.routes || []).forEach((r) => {
    for (const l of r?.legs || []) if (l.path?.length > 1) lines.push({ by: l.by, path: l.path });
    for (const x of Object.values(r?.side || {})) if (x?.path?.length > 1) lines.push({ by: x.by, path: x.path, side: true });
  });
  const ground = lines.filter((l) => l.by !== "flight");
  const DASHED = new Set(["flight", "ferry", "boat", "other"]);
  const roadKm = Math.round(ground.filter((l) => !l.side).reduce((s, l) => s + l.path.slice(1).reduce((t, p, i) => t + haversine(l.path[i], p), 0), 0));
  const stopPts = trip.stops.map((s) => [s.lat, s.lng]);
  let maps = 0;

  // A map filling box: imagery (or plain ground), the route, the stops; `here` marks one stop.
  const drawMap = async (box, view, { fade = 0, here = -1, numbers = true, line = 1 } = {}) => {
    if (!view) return;
    const sx = box.w / (view.x1 - view.x0), sy = box.h / (view.y1 - view.y0);
    const at = (lat, lng) => [box.x + (mx(lng) - view.x0) * sx, box.y + box.h - (my(lat) - view.y0) * sy];
    let pieces = [];
    if (getMap && maps < 40) {
      maps++;
      try {
        for (const piece of (await getMap(view, Math.min(2400, Math.round(box.w * 2.1)), Math.min(2400, Math.round(box.h * 2.1)))) || []) {
          try { pieces.push({ ...piece, img: await doc.embedJpg(piece.bytes) }); } catch {}
        }
      } catch {}
    }
    withClip(box, () => {
      page.drawRectangle({ x: box.x, y: box.y, width: box.w, height: box.h, color: T.ground });
      for (const p of pieces) page.drawImage(p.img, { x: box.x + (p.x0 - view.x0) * sx, y: box.y + box.h - (p.y1 - view.y0) * sy, width: (p.x1 - p.x0) * sx, height: (p.y1 - p.y0) * sy });
      if (fade) page.drawRectangle({ x: box.x, y: box.y, width: box.w, height: box.h, color: T.paper, opacity: fade });
      const pad = 40 * u;
      for (const l of lines) {
        let d = "", last = null;
        for (const [lat, lng] of l.path) {
          const [x, y] = at(lat, lng);
          if (last && Math.hypot(x - last[0], y - last[1]) < 0.7) continue;
          const out = x < box.x - pad || x > box.x + box.w + pad || y < box.y - pad || y > box.y + box.h + pad;
          if (out && last?.[2]) { last = [x, y, out]; d += "M" + (x - box.x).toFixed(1) + " " + (box.y + box.h - y).toFixed(1); continue; }
          d += (d ? "L" : "M") + (x - box.x).toFixed(1) + " " + (box.y + box.h - y).toFixed(1);
          last = [x, y, out];
        }
        if (!d.includes("L")) continue;
        const dash = DASHED.has(l.by) ? [2.5 * u * line, 4 * u * line] : undefined;
        const wdt = (l.side ? 1.1 : 1.8) * u * line;
        page.drawSvgPath(d, { x: box.x, y: box.y + box.h, borderColor: WHITE, borderWidth: wdt + 2 * u * line, borderOpacity: 0.7, borderDashArray: dash, borderLineCap: 1 });
        page.drawSvgPath(d, { x: box.x, y: box.y + box.h, borderColor: CLAY, borderWidth: wdt, borderOpacity: l.side ? 0.75 : 1, borderDashArray: dash, borderLineCap: 1 });
      }
      stopPts.forEach(([lat, lng], i) => {
        const [x, y] = at(lat, lng);
        if (x < box.x || x > box.x + box.w || y < box.y || y > box.y + box.h) return;
        const big = i === here, r = (big ? 9 : numbers ? 7 : 3.2) * u * Math.max(line, 0.6);
        if (big) page.drawCircle({ x, y, size: r + 6 * u * line, color: CLAY, opacity: 0.3 });
        page.drawCircle({ x, y, size: r, color: big ? CLAY : WHITE, borderColor: CLAY, borderWidth: 1.4 * u * Math.max(line, 0.6) });
        if (numbers || big) {
          const n = String(i + 1), f = F.bold || F.display || body, sz = r * 0.95;
          say(n, x - f.widthOfTextAtSize(n, sz) / 2, y - sz * 0.36, f, sz, big ? WHITE : hex("#16181B"));
        }
      });
    });
  };
  // The whole trip, framed on the ground it covered (long flights out would shrink it to a dot).
  // reserve: { right, bottom } in points of a w x h box that the route should keep clear of (a panel or a band).
  const tripView = (w, h, pad = 0.1, reserve = {}) => {
    const r = reserve.right || 0, b = reserve.bottom || 0;
    const v = fitView(ground.length ? ground.flatMap((l) => l.path) : stopPts, (w - r) / (h - b), { pad, minKm: 60 });
    if (!v) return v;
    const kx = (v.x1 - v.x0) / (w - r), ky = (v.y1 - v.y0) / (h - b);
    return { ...v, x1: v.x1 + r * kx, y1: v.y1 + b * ky };
  };
  // A small map in a frame (white, or the page's rule colour), for a corner: never the main thing on a page.
  const inset = async (box, view, opts = {}, frame = WHITE) => {
    const b = 4 * u;
    page.drawRectangle({ x: box.x + 1.5 * u, y: box.y - 2 * u, width: box.w, height: box.h, color: BLACK, opacity: 0.08 });
    page.drawRectangle({ x: box.x, y: box.y, width: box.w, height: box.h, color: frame });
    await drawMap({ x: box.x + b, y: box.y + b, w: box.w - 2 * b, h: box.h - 2 * b }, view, { line: 0.6, numbers: false, ...opts });
  };
  const stopView = (s, aspect, km = 30) => fitView([[s.lat, s.lng], ...(s.places || []).filter((q) => q.lat != null).map((q) => [q.lat, q.lng])], aspect, { pad: 0.18, minKm: km });

  // ---- Text flow ---------------------------------------------------------------------------------------------
  const M = (style === "gallery" ? 54 : 48) * u;
  let y = 0, X = M, W = PW - 2 * M;
  const bottom = M + 22 * u;
  let onNew = () => { addPage(); y = PH - M; };
  const need = (h) => { if (y - h < bottom) onNew(); };
  const text = (s, { f = body, size = 10.5, color = T.ink, gap = 5, lead = 1.5, w = W, drop = null } = {}) => {
    size *= u;
    let lines, indent = 0, dropLines = 0;
    if (drop && safe(s).trim()) {
      // A drop cap: the first letter large, the first three lines set beside it.
      const str = safe(s).trim(), first = [...str][0], rest = str.slice(first.length);
      const ds = size * lead * 2.6, dw = drop.f.widthOfTextAtSize(first, ds) + 6 * u;
      lines = wrap(rest, f, size, w, dw, 3);
      need(size * lead * 3);
      say(first, X, y - size * lead * 2 - size * 0.9, drop.f, ds, drop.color);
      indent = dw; dropLines = 3;
    } else lines = wrap(s, f, size, w);
    lines.forEach((line, i) => {
      need(size * lead);
      say(line, X + (i < dropLines ? indent : 0), y - size, f, size, color);
      y -= size * lead;
    });
    y -= gap * u;
  };
  const sectionBlocks = (s) => sectionsOf(trip).map((sec) => {
    const v = sectionText(s, sec);
    const items = sec.kind === "prose" ? String(v || "").split(/\n\s*\n/).filter((x) => x.trim()) : (v || []).map((x) => (typeof x === "string" ? x : x?.text)).filter(Boolean);
    return { sec, items };
  }).filter((b) => b.items.length);
  const overviewItems = (sec) => (sec.kind === "prose" ? String(sec.text || "").split(/\n\s*\n/).filter((x) => x.trim()) : (sec.items || []).map((x) => (typeof x === "string" ? x : x?.text)).filter(Boolean));

  // Photos in justified rows across W, about rowH tall; the last row keeps its height.
  const photoRows = (imgs, { rowH = 170, g = 8 } = {}) => {
    rowH *= u; g *= u;
    const rows = [];
    let row = [];
    for (const it of imgs) {
      row.push(it);
      const sum = row.reduce((s, x) => s + aspectOf(x), 0);
      if (sum * rowH + g * (row.length - 1) >= W) { rows.push({ row, h: (W - g * (row.length - 1)) / sum }); row = []; }
    }
    if (row.length) rows.push({ row, h: rowH });
    for (const { row: r, h: full } of rows) {
      // A row that nearly fits is made a little smaller (and centred) rather than leave the rest of the page empty.
      let h = full;
      const room = y - bottom;
      if (h > room && room >= full * 0.6) h = room;
      need(h);
      const rowW = r.reduce((t, it) => t + aspectOf(it) * h, 0) + g * (r.length - 1);
      let cx = X + (h < full ? (W - rowW) / 2 : 0);
      for (const it of r) { const pw = aspectOf(it) * h; photoIn(it, { x: cx, y: y - h, w: pw, h }); cx += pw + g; }
      y -= h + g;
    }
  };

  const coord = (lat, lng) => `${Math.abs(lat).toFixed(2)}° ${lat < 0 ? "S" : "N"}  ${Math.abs(lng).toFixed(2)}° ${lng < 0 ? "W" : "E"}`;
  const BY = { campervan: "by campervan", car: "by car", ev: "by electric car", drive: "by car", bus: "by bus", train: "by train", ferry: "by ferry", boat: "by boat", flight: "by air", plane: "by air", bike: "by bike", run: "on foot", walk: "on foot" };
  const whenOf = (s) => s.date || listOf(s).map((p) => p.taken).filter(Boolean).sort()[0];
  const firstDay = trip.stops.map(whenOf).filter(Boolean).sort()[0];
  const dayNo = (w) => (firstDay && w ? Math.floor((Date.parse(w.slice(0, 10)) - Date.parse(firstDay.slice(0, 10))) / 864e5) + 1 : null);
  const sub = subline(trip);
  const fit = (t, f, max, w) => Math.min(max, (w / Math.max(1, f.widthOfTextAtSize(safe(t), max))) * max);
  const intro = trip.intro ? String(trip.intro).split(/\n\s*\n/).filter((p) => p.trim()) : [];

  // The road trip map: the one page where the map is the feature. Full bleed, numbered stops, the stops listed in a
  // panel the route keeps clear of.
  const routePage = async ({ panel, ink, soft, nameFont, numFont, label }) => {
    addPage(true);
    const colW = 200 * u, rowH = 15.5 * u, listH = trip.stops.length * rowH + 54 * u;
    await drawMap({ x: 0, y: 0, w: PW, h: PH }, tripView(PW, PH, 0.08, { right: colW + M * 0.6 }), { line: 1.3 });
    const box = { x: PW - colW - M * 0.6, y: PH - M * 0.6 - listH, w: colW, h: listH };
    page.drawRectangle({ x: box.x, y: box.y, width: box.w, height: box.h, color: panel, opacity: 0.9 });
    label(box.x + 14 * u, box.y + box.h - 24 * u);
    trip.stops.forEach((s, i) => {
      const yy = box.y + box.h - 46 * u - i * rowH;
      say(String(i + 1), box.x + 14 * u, yy, numFont, 8 * u, CLAY);
      say(wrap(s.name, nameFont, 8.5 * u, colW - 50 * u)[0], box.x + 34 * u, yy, nameFont, 8.5 * u, ink);
    });
    say(MAP_CREDIT, M * 0.6, M * 0.5, nameFont, 5 * u, soft);
  };
  // Whether a new stop starts on a fresh page: only when less than `part` of the page is left.
  const startStop = (i, part = 0.22) => {
    if (i === 0 || y - bottom < PH * part) { onNew(); return true; }
    y -= 26 * u;
    return false;
  };

  // ---- Atlas -------------------------------------------------------------------------------------------------
  if (style === "atlas") {
    const { mono, bold, sans } = F;
    // Cover: the trip's best photo, a dark band with the title, and the route small in the top corner.
    addPage(true);
    const bandH = (landscape ? 0.32 : 0.25) * PH;
    const hero = await tripHero();
    if (hero) photoIn(hero, { x: 0, y: bandH, w: PW, h: PH - bandH });
    page.drawRectangle({ x: 0, y: 0, width: PW, height: bandH, color: NIGHT });
    { const w = 120 * u, h = 150 * u; await inset({ x: PW - M * 0.7 - w, y: PH - M * 0.7 - h, w, h }, tripView(w - 8 * u, h - 8 * u, 0.08)); }
    page.drawRectangle({ x: M, y: bandH - 3 * u, width: 56 * u, height: 3 * u, color: CLAY_LIGHT });
    const ts = fit(trip.title, bold, 50 * u, PW - 2 * M);
    say(trip.title, M, bandH - 34 * u - ts * 0.75, bold, ts, WHITE);
    if (sub) say(sub, M, bandH - 34 * u - ts * 0.75 - 26 * u, sans, 13 * u, hex("#D9D6D0"));
    const facts = [`${trip.stops.length} STOPS`, roadKm ? `${roadKm.toLocaleString("en-GB")} KM OVERLAND` : "", firstDay ? day(firstDay).toUpperCase() : ""].filter(Boolean).join("   ·   ");
    say(facts, M, M * 0.8 + 12 * u, mono, 8.5 * u, CLAY_LIGHT);
    say(MAP_CREDIT, M, M * 0.8, mono, 5 * u, hex("#8E8A84"));
    await routePage({ panel: NIGHT, ink: WHITE, soft: hex("#B8B3AC"), nameFont: sans, numFont: mono, label: (x, yy) => say("THE ROUTE", x, yy, mono, 8 * u, CLAY_LIGHT) });

    // Itinerary: the introduction, then every stop with its day and coordinates.
    onNew = () => { addPage(); X = M; W = PW - 2 * M; y = PH - M; };
    onNew();
    say("ITINERARY", X, y - 9 * u, mono, 9 * u, CLAY);
    y -= 30 * u;
    for (const p of intro) text(p, { size: 12, gap: 8, lead: 1.55, w: Math.min(W, 470 * u) });
    for (const sec of overviewOf(trip)) {
      text(sec.title, { f: bold, size: 11, gap: 2 });
      for (const it of overviewItems(sec)) text(sec.kind === "prose" ? it : "–  " + it, { gap: 2 });
    }
    y -= 12 * u;
    trip.stops.forEach((s, i) => {
      need(30 * u);
      page.drawLine({ start: { x: X, y }, end: { x: X + W, y }, thickness: 0.5 * u, color: T.rule });
      const dn = dayNo(whenOf(s));
      say(String(i + 1).padStart(2, "0"), X, y - 18 * u, mono, 10 * u, CLAY);
      const right = [dn ? `DAY ${dn}` : "", coord(s.lat, s.lng)].filter(Boolean).join("    ");
      const rw = width(right, mono, 8 * u);
      say(wrap(s.name, bold, 12 * u, W - rw - 50 * u)[0], X + 34 * u, y - 18 * u, bold, 12 * u);
      say(right, X + W - rw, y - 17 * u, mono, 8 * u, T.soft);
      y -= 28 * u;
    });

    // Each stop: its number and name, a small map in the top corner, then words and photos.
    onNew = () => { addPage(); X = M; W = PW - 2 * M; y = PH - M; };
    for (const [i, s] of trip.stops.entries()) {
      if (!startStop(i)) { page.drawLine({ start: { x: X, y }, end: { x: X + W, y }, thickness: 1.2 * u, color: T.ink }); y -= 22 * u; }
      const top = y;
      const mw = 118 * u, mh = 96 * u;
      await inset({ x: PW - M - mw, y: top - mh, w: mw, h: mh }, stopView(s, (mw - 8 * u) / (mh - 8 * u), 120), { here: i }, T.rule);
      const head = W - mw - 18 * u;
      const w = whenOf(s), dn = dayNo(w);
      say(["STOP " + String(i + 1).padStart(2, "0"), dn ? `DAY ${dn}` : ""].filter(Boolean).join("   ·   "), X, y - 9 * u, mono, 9 * u, CLAY);
      y -= 22 * u;
      for (const line of wrap(s.name, bold, 28 * u, head)) { say(line, X, y - 24 * u, bold, 28 * u); y -= 33 * u; }
      const meta = [w ? day(w).toUpperCase() : "", coord(s.lat, s.lng), BY[s.arrive?.by] ? `ARRIVED ${BY[s.arrive.by].toUpperCase()}` : ""].filter(Boolean).join("   ·   ");
      for (const line of wrap(meta, mono, 7.5 * u, head)) { say(line, X, y - 8 * u, mono, 7.5 * u, T.soft); y -= 12 * u; }
      y -= 6 * u;
      const places = (s.places || []).map((q) => q.name).filter(Boolean);
      if (places.length) text(places.join("  ·  "), { f: bold, size: 9.5, color: CLAY, gap: 6, w: head });
      y = Math.min(y, top - mh - 12 * u);
      page.drawLine({ start: { x: X, y }, end: { x: X + W, y }, thickness: 0.6 * u, color: T.rule });
      y -= 18 * u;
      for (const { sec, items } of sectionBlocks(s)) {
        need(40 * u);
        y -= 4 * u;
        say(sec.title.toUpperCase(), X, y - 8 * u, mono, 8 * u, CLAY);
        y -= 18 * u;
        for (const it of items) text(sec.kind === "prose" ? it : "–  " + it, { gap: sec.kind === "prose" ? 6 : 2 });
      }
      const imgs = await imagesOf(s, T.max);
      if (imgs.length) { y -= 6 * u; photoRows(imgs, { rowH: landscape ? 150 : 165, g: 6 }); }
      X = M; W = PW - 2 * M;
    }
  }

  // ---- Journal -----------------------------------------------------------------------------------------------
  if (style === "journal") {
    const { serif, italic, display: disp, hand } = F;
    // Cover: a handwritten line, the title large in italic, and the route on a postcard.
    addPage(true);
    const top = PH - (landscape ? 70 : 110) * u;
    say("A travel journal", PW / 2 - width("A travel journal", hand, 22 * u) / 2, top, hand, 22 * u, CLAY);
    const ts = fit(trip.title, disp, 58 * u, PW - 2 * M);
    say(trip.title, PW / 2 - width(trip.title, disp, ts) / 2, top - 22 * u - ts * 0.8, disp, ts);
    const subY = top - 22 * u - ts * 0.8 - 30 * u;
    if (sub) say(sub, PW / 2 - width(sub, italic, 13 * u) / 2, subY, italic, 13 * u, T.soft);
    const room = subY - 40 * u - 70 * u;
    const hero = await tripHero();
    let cardH = room, cardW = Math.min(PW - 2 * M - 30 * u, cardH * 1.3);
    if (!landscape) cardH = Math.min(room, cardW * 0.95);
    const card = { x: PW / 2 - cardW / 2, y: 70 * u + (room - cardH) / 2, w: cardW, h: cardH };
    // The trip's best photo as a big print, turned a little.
    turned(card.x + card.w / 2, card.y + card.h / 2, -1.2, () => {
      const bd = 12 * u;
      page.drawRectangle({ x: -card.w / 2 + 3 * u, y: -card.h / 2 - 4 * u, width: card.w, height: card.h, color: BLACK, opacity: 0.12 });
      page.drawRectangle({ x: -card.w / 2, y: -card.h / 2, width: card.w, height: card.h, color: WHITE });
      if (hero) photoIn(hero, { x: -card.w / 2 + bd, y: -card.h / 2 + bd * 3, w: card.w - 2 * bd, h: card.h - bd * 4 });
    });
    // The route as a postage stamp stuck on its corner.
    {
      const st = { w: 96 * u, h: 116 * u };
      st.x = card.x + card.w - st.w * 0.7; st.y = card.y + card.h - st.h * 0.75;
      turned(st.x + st.w / 2, st.y + st.h / 2, 4, () => {
        page.drawRectangle({ x: -st.w / 2 + 2 * u, y: -st.h / 2 - 3 * u, width: st.w, height: st.h, color: BLACK, opacity: 0.12 });
        page.drawRectangle({ x: -st.w / 2, y: -st.h / 2, width: st.w, height: st.h, color: WHITE, borderColor: T.rule, borderWidth: 1.2 * u, borderDashArray: [1.4 * u, 2 * u] });
      });
      const sm = { x: st.x + 8 * u, y: st.y + 8 * u, w: st.w - 16 * u, h: st.h - 16 * u };
      await drawMap(sm, tripView(sm.w, sm.h, 0.06), { numbers: false, line: 0.5, fade: 0.06 });
    }
    say(MAP_CREDIT, PW / 2 - width(MAP_CREDIT, italic, 5.5 * u) / 2, 40 * u, italic, 5.5 * u, T.soft);

    await routePage({ panel: T.paper, ink: T.ink, soft: hex("#E6E1DA"), nameFont: serif, numFont: italic, label: (x, yy) => say("The route", x, yy - 4 * u, hand, 16 * u, CLAY) });

    // The introduction, as a letter.
    const measure = Math.min(PW - 2 * M - 40 * u, 460 * u);
    onNew = () => { addPage(); W = measure; X = (PW - W) / 2; y = PH - M - 20 * u; };
    if (intro.length || overviewOf(trip).length) {
      onNew();
      say("Before we begin", X, y - 26 * u, disp, 26 * u);
      y -= 52 * u;
      intro.forEach((p, k) => text(p, { f: serif, size: 11.5, gap: 9, lead: 1.65, drop: k === 0 ? { f: disp, color: CLAY } : null }));
      for (const sec of overviewOf(trip)) {
        y -= 6 * u;
        text(sec.title, { f: disp, size: 15, gap: 4 });
        for (const it of overviewItems(sec)) text(sec.kind === "prose" ? it : "~  " + it, { f: serif, gap: 3 });
      }
    }

    // A print: white border, deeper at the foot for a handwritten caption, turned a little.
    const print = (it, box, k) => {
      const tilt = [-2.2, 1.6, -1.1, 2.4, -1.8, 1.2][k % 6];
      const bd = 8 * u, foot = 28 * u;
      turned(box.x + box.w / 2, box.y + box.h / 2, tilt, () => {
        page.drawRectangle({ x: -box.w / 2 + 2.5 * u, y: -box.h / 2 - 3.5 * u, width: box.w, height: box.h, color: BLACK, opacity: 0.13 });
        page.drawRectangle({ x: -box.w / 2, y: -box.h / 2, width: box.w, height: box.h, color: WHITE });
        photoIn(it, { x: -box.w / 2 + bd, y: -box.h / 2 + foot, w: box.w - 2 * bd, h: box.h - bd - foot });
        const p = it[1], cap = p.caption || (p.taken ? day(p.taken) : "");
        if (cap) {
          let cs = 14 * u;
          while (cs > 8 * u && width(cap, hand, cs) > box.w - 2 * bd) cs -= 0.5 * u;
          say(cap, -box.w / 2 + bd + 2 * u, -box.h / 2 + foot / 2 - cs * 0.3, hand, cs, T.ink);
        }
      });
    };

    for (const [i, s] of trip.stops.entries()) {
      startStop(i);
      const head = y;
      say(`No. ${i + 1}`, X, y - 20 * u, hand, 22 * u, CLAY);
      y -= 34 * u;
      // A postage stamp with the stop on a wider map, top right.
      const st = { w: 96 * u, h: 116 * u };
      st.x = Math.min(PW - M - st.w + 10 * u, X + W - st.w + 24 * u); st.y = head - st.h + 8 * u;
      turned(st.x + st.w / 2, st.y + st.h / 2, 3, () => {
        page.drawRectangle({ x: -st.w / 2 + 2 * u, y: -st.h / 2 - 3 * u, width: st.w, height: st.h, color: BLACK, opacity: 0.1 });
        page.drawRectangle({ x: -st.w / 2, y: -st.h / 2, width: st.w, height: st.h, color: WHITE, borderColor: T.rule, borderWidth: 1.2 * u, borderDashArray: [1.4 * u, 2 * u] });
      });
      const sm = { x: st.x + 8 * u, y: st.y + 20 * u, w: st.w - 16 * u, h: st.h - 28 * u };
      await drawMap(sm, stopView(s, sm.w / sm.h, 300), { here: i, numbers: false, fade: 0.08, line: 0.55 });
      say(coord(s.lat, s.lng), st.x + 8 * u, st.y + 8 * u, italic, 5.5 * u, T.soft);
      const nameW = W - st.w - 16 * u;
      for (const line of wrap(s.name, disp, 32 * u, nameW)) { say(line, X, y - 28 * u, disp, 32 * u); y -= 38 * u; }
      const w = whenOf(s);
      const meta = [w ? day(w) : "", (s.places || []).map((q) => q.name).filter(Boolean).join(", ")].filter(Boolean).join("  ·  ");
      if (meta) for (const line of wrap(meta, italic, 11 * u, nameW)) { say(line, X, y - 11 * u, italic, 11 * u, T.soft); y -= 16 * u; }
      y = Math.min(y, st.y - 8 * u) - 10 * u;
      page.drawLine({ start: { x: X, y }, end: { x: X + 60 * u, y }, thickness: 1 * u, color: CLAY });
      y -= 20 * u;
      let first = true;
      for (const { sec, items } of sectionBlocks(s)) {
        need(40 * u);
        text(sec.title, { f: disp, size: 14, gap: 5 });
        for (const it of items) {
          text(sec.kind === "prose" ? it : "~  " + it, { f: serif, size: 11, gap: sec.kind === "prose" ? 7 : 3, lead: 1.6, drop: first && sec.kind === "prose" ? { f: disp, color: CLAY } : null });
          first = false;
        }
        y -= 4 * u;
      }
      const imgs = await imagesOf(s, T.max);
      if (imgs.length) {
        const per = landscape ? 3 : 2, g = 24 * u, full = PW - 2 * M - 20 * u;
        const pw = (full - g * (per - 1)) / per, ph = pw * 0.9;
        y -= 12 * u;
        for (let k = 0; k < imgs.length; k += per) {
          // A row that nearly fits is printed a little smaller rather than leave the rest of the page empty.
          const room = y - bottom - 8 * u, sc = ph > room && room >= ph * 0.65 ? room / ph : 1;
          need(ph * sc + 8 * u);
          const rw = per * pw * sc + g * (per - 1), x0 = M + 10 * u + (full - rw) / 2;
          imgs.slice(k, k + per).forEach((it, n) => print(it, { x: x0 + n * (pw * sc + g), y: y - ph * sc, w: pw * sc, h: ph * sc }, i + k + n));
          y -= ph * sc + g;
        }
      }
    }
  }

  // ---- Gallery -----------------------------------------------------------------------------------------------
  if (style === "gallery") {
    const { display: disp, displayItalic, sans, bold } = F;
    const quiet = hex("#CFCAC3");
    // A shade rising from the foot of a full-bleed page, so white type reads over a photo.
    const shadeImg = await doc.embedPng(shadePng());
    const shade = (h) => page.drawImage(shadeImg, { x: 0, y: 0, width: PW, height: h });
    const caps = (s, x, yy, size, color = WHITE) => track(String(s).toUpperCase(), x, yy, bold, size, color);

    // Cover: the trip's best photo, full bleed, the title over it.
    addPage(true);
    const hero = await tripHero();
    if (hero) photoIn(hero, { x: 0, y: 0, w: PW, h: PH });
    shade(PH * 0.55);
    const ts = Math.min(66 * u, fit(trip.title, disp, 66 * u, (PW - 2 * M) * 1.6));
    if (sub) caps(sub, M, M + 6 * u, 8.5 * u, hex("#E6E1DA"));
    wrap(trip.title, disp, ts, PW - 2 * M).reverse().forEach((line, k) => say(line, M, M + 34 * u + k * ts * 1.05, disp, ts, WHITE));

    await routePage({ panel: hex("#121212"), ink: WHITE, soft: hex("#B8B3AC"), nameFont: sans, numFont: bold, label: (x, yy) => caps("The route", x, yy, 7.5 * u, CLAY_LIGHT) });

    // The introduction, set large.
    const measure = Math.min(PW - 2 * M, 460 * u);
    onNew = () => { addPage(); X = M; W = measure; y = PH - M * 1.6; };
    if (intro.length) {
      onNew();
      intro.forEach((p, k) => text(p, { f: k === 0 ? displayItalic : sans, size: k === 0 ? 20 : 11, lead: k === 0 ? 1.35 : 1.65, gap: k === 0 ? 18 : 9, color: k === 0 ? T.ink : quiet }));
      for (const sec of overviewOf(trip)) {
        y -= 8 * u; need(40 * u);
        caps(sec.title, X, y - 8 * u, 7.5 * u, CLAY_LIGHT); y -= 22 * u;
        for (const it of overviewItems(sec)) text(sec.kind === "prose" ? it : "·  " + it, { f: sans, color: quiet, gap: 3 });
      }
    }

    onNew = () => { addPage(); X = M; W = PW - 2 * M; y = PH - M; };
    for (const [i, s] of trip.stops.entries()) {
      const imgs = await imagesOf(s, T.max);
      // Opener: the stop's lead photo across the top of a new page (or most of the space left), its name over it and
      // a small map in its corner. Then the words and the rest of the photos run on beneath.
      // A stop with no photos opens with just its name, map and date, and runs on.
      const room = y - bottom, lead = imgs[0];
      const fresh = i === 0 || (lead ? room < PH * 0.32 : room < PH * 0.16);
      if (fresh) { addPage(); y = lead ? PH : PH - M; } else y -= 26 * u;
      const oh = lead ? (fresh ? 0.56 * PH : Math.min(0.44 * PH, y - bottom - 110 * u)) : 118 * u;
      const ob = fresh && lead ? { x: 0, y: PH - oh, w: PW, h: oh } : { x: M, y: y - oh, w: PW - 2 * M, h: oh };
      if (lead) { photoIn(lead, ob); page.drawImage(shadeImg, { x: ob.x, y: ob.y, width: ob.w, height: ob.h * 0.7 }); }
      else page.drawRectangle({ x: ob.x, y: ob.y, width: ob.w, height: ob.h, color: hex("#1C1C1C") });
      const pad = fresh && lead ? M : 22 * u;
      caps(`${String(i + 1).padStart(2, "0")}  /  ${String(trip.stops.length).padStart(2, "0")}`, ob.x + pad, ob.y + ob.h - pad, 8 * u, WHITE);
      { const mw = 96 * u, mh = 78 * u; await inset({ x: ob.x + ob.w - pad - mw + (lead ? 0 : 10 * u), y: lead ? ob.y + ob.h - pad - mh + 8 * u : ob.y + (ob.h - mh) / 2, w: mw, h: mh }, stopView(s, (mw - 8 * u) / (mh - 8 * u), 120), { here: i }, hex("#2A2A2A")); }
      const ns = fit(s.name, disp, lead ? 50 * u : 30 * u, ob.w - 2 * pad - (lead ? 0 : 110 * u));
      say(s.name, ob.x + pad, ob.y + pad + (lead ? 22 : 18) * u, disp, ns, WHITE);
      const w = whenOf(s);
      const meta = [w ? day(w) : "", (s.places || []).map((q) => q.name).filter(Boolean).join(" · ")].filter(Boolean).join("   ·   ");
      if (meta) caps(wrap(meta, bold, 7.5 * u, (ob.w - 2 * pad - (lead ? 0 : 110 * u)) / 1.25)[0], ob.x + pad, ob.y + pad, 7.5 * u, hex("#E6E1DA"));
      y = ob.y - 26 * u;

      const blocks = sectionBlocks(s), rest = imgs.slice(1);
      const col = Math.min(W, 460 * u);
      for (const { sec, items } of blocks) {
        need(40 * u);
        caps(sec.title, X, y - 8 * u, 7.5 * u, CLAY_LIGHT); y -= 22 * u;
        items.forEach((it, k) => {
          const lead = k === 0 && sec.kind === "prose";
          text(sec.kind === "prose" ? it : "·  " + it, { f: lead ? displayItalic : sans, size: lead ? 15 : 10.5, lead: lead ? 1.4 : 1.65, color: lead ? T.ink : quiet, gap: sec.kind === "prose" ? 8 : 3, w: col });
        });
        y -= 8 * u;
      }
      if (rest.length) { y -= 6 * u; photoRows(rest, { rowH: landscape ? 190 : 200, g: 4 }); }
    }
  }

  // Footers: the trip's title and the page number on every page that isn't full bleed.
  const foot = F.mono || F.italic || F.sans, fs = 7.5 * u;
  pages.forEach(({ page: p, bare }, k) => {
    if (bare) return;
    const n = String(k + 1), t = safe(trip.title);
    p.drawText(n, { x: PW - M - foot.widthOfTextAtSize(n, fs), y: M * 0.55, size: fs, font: foot, color: T.soft });
    p.drawText(t, { x: M, y: M * 0.55, size: fs, font: foot, color: T.soft });
  });
  return doc.save();
}
