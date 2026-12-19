// Finding and telling apart faces in the browser (src/faces.js), with the same two open models as
// scripts/tag-photos.py: OpenCV's YuNet (MIT) finds faces and their five landmarks, SFace (Apache 2.0) turns each into
// 128 numbers, close together for the same person. This file is the arithmetic around them, with no DOM and no model,
// so the tests can run it: the detector's input and output, lining a face up for SFace, and grouping faces into
// people. Plain ES module with no dependencies.

export const MODEL = "sface-2021dec-int8"; // what goes in the signals' "model" (tag-photos.py writes sface-2021dec)
export const SCORE = 0.8;      // how sure YuNet must be (as tag-photos.py)
export const NMS = 0.3;        // overlap above which the less sure of two boxes goes
export const MIN_FACE = 32;    // pixels across in the web copy: smaller faces are too blurry to tell apart
// Cosine distance under which two faces are one person. Measured on 144 hand-named faces: 0.6 ran
// different people together; 0.5 keeps them apart, and matching each face to a person's AVERAGE
// face within 0.5 got 97% right (as tag-photos.py).
export const SAME_PERSON = 0.5;
export const LEARN = 8;        // photos of each known person to learn their average face from
export const MIN_FACES = 3;    // faces before a group becomes a person
export const SIDE = 640;       // the detector looks at the photo this size, letterboxed

// RGBA pixels (w by h, any size) to the detector's input: SIDE by SIDE, blue-green-red, 0 to 255, channels first.
// The photo is drawn at `scale` from the top left (the caller resizes it), the rest left black.
export function detectorInput(rgba, w, h) {
  const out = new Float32Array(3 * SIDE * SIDE), plane = SIDE * SIDE;
  for (let y = 0; y < Math.min(h, SIDE); y++) for (let x = 0; x < Math.min(w, SIDE); x++) {
    const i = (y * w + x) * 4, o = y * SIDE + x;
    out[o] = rgba[i + 2]; out[plane + o] = rgba[i + 1]; out[2 * plane + o] = rgba[i];
  }
  return out;
}

// The detector's outputs (cls_8, obj_8, bbox_8, kps_8 and the same for 16 and 32, as flat arrays) to faces:
// [{ x, y, w, h, score, marks: [[x, y] x 5] }] in input pixels: right eye, left eye, nose, mouth right, mouth left.
export function decode(out, side = SIDE, score = SCORE, nms = NMS) {
  const faces = [];
  for (const s of [8, 16, 32]) {
    const cols = side / s, rows = side / s;
    const cls = out[`cls_${s}`], obj = out[`obj_${s}`], box = out[`bbox_${s}`], kps = out[`kps_${s}`];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const sc = Math.sqrt(Math.min(1, Math.max(0, cls[i])) * Math.min(1, Math.max(0, obj[i])));
      if (sc < score) continue;
      const cx = (c + box[i * 4]) * s, cy = (r + box[i * 4 + 1]) * s, w = Math.exp(box[i * 4 + 2]) * s, h = Math.exp(box[i * 4 + 3]) * s;
      const marks = [];
      for (let k = 0; k < 5; k++) marks.push([(kps[i * 10 + 2 * k] + c) * s, (kps[i * 10 + 2 * k + 1] + r) * s]);
      faces.push({ x: cx - w / 2, y: cy - h / 2, w, h, score: sc, marks });
    }
  }
  faces.sort((a, b) => b.score - a.score);
  const keep = [];
  for (const f of faces) if (keep.every((k) => overlap(f, k) <= nms)) keep.push(f);
  return keep;
}
function overlap(a, b) {
  const x = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)), y = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const inter = x * y;
  return inter / (a.w * a.h + b.w * b.h - inter || 1);
}

// Where SFace expects the five landmarks in its 112 by 112 face (OpenCV's alignCrop).
export const TEMPLATE = [[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]];

// The turn, scale and shift that best moves points `from` onto points `to` (Umeyama's method, no reflection).
// Returns [a, b, c, d, e, f] for x' = a x + c y + e, y' = b x + d y + f (the order canvas setTransform takes).
export function similarity(from, to) {
  const n = from.length;
  let mx = 0, my = 0, nx = 0, ny = 0;
  for (let i = 0; i < n; i++) { mx += from[i][0]; my += from[i][1]; nx += to[i][0]; ny += to[i][1]; }
  mx /= n; my /= n; nx /= n; ny /= n;
  let sxx = 0, sxy = 0, syx = 0, syy = 0, varFrom = 0;
  for (let i = 0; i < n; i++) {
    const ax = from[i][0] - mx, ay = from[i][1] - my, bx = to[i][0] - nx, by = to[i][1] - ny;
    sxx += bx * ax; sxy += bx * ay; syx += by * ax; syy += by * ay;
    varFrom += ax * ax + ay * ay;
  }
  // For 2D, the best rotation comes straight from the cross-covariance.
  const p = sxx + syy, q = syx - sxy, norm = Math.hypot(p, q) || 1;
  const cos = p / norm, sin = q / norm, scale = norm / (varFrom || 1);
  const a = scale * cos, b = scale * sin;
  return [a, b, -b, a, nx - (a * mx - b * my), ny - (b * mx + a * my)];
}

// A 112 by 112 RGBA face (from the canvas) to SFace's input: red-green-blue, 0 to 255, channels first.
export function recogniserInput(rgba) {
  const plane = 112 * 112, out = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) { out[i] = rgba[i * 4]; out[plane + i] = rgba[i * 4 + 1]; out[2 * plane + i] = rgba[i * 4 + 2]; }
  return out;
}

export function unit(v) {
  let s = 0;
  for (const x of v) s += x * x;
  s = Math.sqrt(s) || 1;
  return Float32Array.from(v, (x) => x / s);
}
export const distance = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return 1 - s; };

// Who each face is. known: [{ id, emb }] (several faces a person may have), faces: [emb]. A face goes to the person
// with the closest face within SAME_PERSON; the rest group together (each face within SAME_PERSON of MIN_FACES - 1
// others, as DBSCAN), and each group of at least MIN_FACES becomes a new person, named from nextId on.
// Returns { ids: [id or ""], made: [new ids] }.
export function assign(known, faces, nextId) {
  const ids = faces.map((f) => {
    let best = "", d = SAME_PERSON;
    for (const k of known) { const x = distance(f, k.emb); if (x < d) { d = x; best = k.id; } }
    return best;
  });
  const rest = faces.map((_, i) => i).filter((i) => !ids[i]);
  const near = rest.map((i) => rest.filter((j) => j !== i && distance(faces[i], faces[j]) < SAME_PERSON));
  const label = new Map(), made = [];
  let n = nextId;
  rest.forEach((i, k) => {
    if (label.has(i) || near[k].length < MIN_FACES - 1) return;
    const id = `p${n++}`, queue = [k];
    label.set(i, id);
    while (queue.length) {
      const at = queue.pop();
      if (near[at].length < MIN_FACES - 1) continue; // only a core face spreads the group
      for (const j of near[at]) if (!label.has(j)) { label.set(j, id); queue.push(rest.indexOf(j)); }
    }
    made.push(id);
  });
  for (const [i, id] of label) ids[i] = id;
  return { ids, made };
}

// The average of several faces of one person, as one face.
export function average(embs) {
  if (!embs.length) return null;
  const out = new Float32Array(embs[0].length);
  for (const e of embs) for (let i = 0; i < out.length; i++) out[i] += e[i];
  return unit(out);
}

// Photos the site says show exactly one person, after the fixes (merged, not, add, dismissed), as { <person>: [src] },
// the biggest faces first, at most `max` each: what to learn each known person's face from. sig is what GET
// /api/trips/<id>/signals answers (with edits).
export function solo(sig, max = LEARN) {
  const ed = sig?.edits || {}, merged = { ...(sig?.merged || {}), ...(ed.merged || {}) };
  const into = (id) => { let x = id; for (let n = 0; merged[x] && n < 20; n++) x = merged[x]; return x; };
  const gone = new Set((ed.dismissed || []).map(into)), out = {};
  const srcs = new Set([...Object.keys(sig?.photos || {}), ...Object.keys(ed.add || {})]);
  const size = (src) => sig?.photos?.[src]?.face || 0;
  for (const src of [...srcs].sort((a, b) => size(b) - size(a))) {
    const not = new Set((ed.not?.[src] || []).map(into));
    const who = [...new Set([...(sig?.photos?.[src]?.people || []), ...(ed.add?.[src] || [])].map(into))].filter((p) => !not.has(p));
    if (who.length !== 1 || gone.has(who[0])) continue;
    const list = (out[who[0]] ||= []);
    if (list.length < max) list.push(src);
  }
  return out;
}

// The next free person number, above every p-id in use on any trip.
export const nextNumber = (ids) => 1 + Math.max(0, ...[...ids].map((x) => (/^p(\d+)$/.exec(x) || [])[1]).filter(Boolean).map(Number));
