// Reading numbers in photos, in the browser (src/text.js): signs, receipts and tickets have lots of them.
// Two open models from PaddleOCR (Apache 2.0, models/text/): PP-OCRv4's detector finds lines of text,
// its recogniser reads each line. This file is the arithmetic around them, with no DOM and no model, so the tests
// can run it: the detector's input and the boxes in its output, a line's input for the recogniser, and reading its
// answer. Plain ES module with no dependencies.

export const MAX_SIDE = 960;   // the detector looks at the photo at most this big (a multiple of 32 each way)
export const LINE_H = 48;      // the recogniser reads lines this tall
export const MAX_LINE_W = 960; // and at most this wide
export const PIXEL = 0.3;      // the detector's chance above which a pixel is text
export const BOX = 0.6;        // a box's average chance above which it is a line of text
export const MIN_BOX = 4;      // pixels (in the detector's copy) a box must be across, both ways
export const SURE = 0.6;       // how sure the recogniser must be of a line, and of each number in it
export const MAX_LINES = 40;   // lines read per photo, the biggest first

// The size the detector sees a w by h photo at: at most MAX_SIDE, each side a multiple of 32.
export function detectorSize(w, h) {
  const k = Math.min(1, MAX_SIDE / Math.max(w, h));
  return [Math.max(32, Math.round((w * k) / 32) * 32), Math.max(32, Math.round((h * k) / 32) * 32)];
}

// RGBA pixels (w by h) to a model's input: blue-green-red planes, each (v / 255 - mean) / std.
function planes(rgba, w, h, mean, std) {
  const n = w * h, out = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    out[i] = (rgba[i * 4 + 2] / 255 - mean[2]) / std[2];
    out[n + i] = (rgba[i * 4 + 1] / 255 - mean[1]) / std[1];
    out[2 * n + i] = (rgba[i * 4] / 255 - mean[0]) / std[0];
  }
  return out;
}
export const detectorInput = (rgba, w, h) => planes(rgba, w, h, [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]);
export const recogniserInput = (rgba, w, h) => planes(rgba, w, h, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]);

// The lines of text in the detector's answer (a w by h map of chances): [{ x, y, w, h, score }] in the map's pixels,
// grown a little as PaddleOCR does (its boxes hug the letters too tightly to read), biggest first.
export function boxes(prob, w, h) {
  const seen = new Uint8Array(w * h), out = [];
  for (let start = 0; start < w * h; start++) {
    if (seen[start] || prob[start] <= PIXEL) continue;
    let x0 = w, y0 = h, x1 = 0, y1 = 0, sum = 0, n = 0;
    const stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const i = stack.pop(), x = i % w, y = (i - x) / w;
      sum += prob[i]; n++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
        if (j >= 0 && !seen[j] && prob[j] > PIXEL) { seen[j] = 1; stack.push(j); }
      }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (Math.min(bw, bh) < MIN_BOX || sum / n < BOX) continue;
    // PaddleOCR's unclip: grow by area * 1.5 / perimeter on every side.
    const d = (bw * bh * 1.5) / (2 * (bw + bh));
    const gx = Math.max(0, Math.floor(x0 - d)), gy = Math.max(0, Math.floor(y0 - d));
    out.push({ x: gx, y: gy, w: Math.min(w, Math.ceil(x1 + 1 + d)) - gx, h: Math.min(h, Math.ceil(y1 + 1 + d)) - gy, score: sum / n });
  }
  return out.sort((a, b) => b.w * b.h - a.w * a.h).slice(0, MAX_LINES);
}

// The size to give a line w by h for the recogniser: LINE_H tall, as wide as its shape says (at most MAX_LINE_W).
export const lineSize = (w, h) => [Math.max(8, Math.min(MAX_LINE_W, Math.ceil((LINE_H * w) / Math.max(1, h)))), LINE_H];

// The recogniser's answer for one line (steps by classes chances) to { text, sure, digits }: the best class at each
// step, repeats and blanks (class 0) dropped (CTC), each class after 0 one of the dictionary's characters and the
// last a space. digits: how many numbers (0 to 9) it read with at least SURE chance, in a line it is SURE of.
export function readLine(probs, steps, classes, dict) {
  let text = "", sum = 0, n = 0, digits = 0, last = -1;
  for (let t = 0; t < steps; t++) {
    let best = 0, p = -Infinity;
    for (let c = 0; c < classes; c++) { const v = probs[t * classes + c]; if (v > p) { p = v; best = c; } }
    if (best !== 0 && best !== last) {
      const ch = best - 1 < dict.length ? dict[best - 1] : " ";
      text += ch; sum += p; n++;
      if (ch >= "0" && ch <= "9" && p >= SURE) digits++;
    }
    last = best;
  }
  const sure = n ? sum / n : 0;
  return { text, sure, digits: sure >= SURE ? digits : 0 };
}

// The dictionary file (one character a line) as a list.
export const dictionary = (txt) => txt.replace(/\r/g, "").split("\n").filter((x, i, a) => x !== "" || i < a.length - 1);
