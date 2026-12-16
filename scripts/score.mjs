// Scores each photo so a trip and each stop can lead with a good one, without any AI: npm run score.
// Reads the web copies in public/photos/<trip id>/ and writes "score" (0 to 100) into trips/<trip id>.photos.json.
// A hero chosen by hand ("hero" in the trip file) always wins over the score.
//
// What makes a good lead photo, measured on a small grey copy:
//   sharpness     variance of the Laplacian (blurry or shaky photos score low)
//   exposure      mean brightness near the middle, few pixels clipped to black or white
//   contrast      spread of brightness
//   colour        Hasler and Suesstrunk colourfulness
//   shape and size  landscape and large originals do a bit better
// Then near-duplicates (same stop, nearly the same picture) keep only the best, and screenshots, notes and
// documents (mostly flat white with little colour) are pushed to the bottom.
import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

const root = new URL("..", import.meta.url).pathname;
const clamp = (x) => Math.max(0, Math.min(1, x));

export async function measure(file) {
  const img = sharp(file).rotate();
  const meta = await img.metadata();
  const { data, info } = await img.clone().resize(256, 256, { fit: "inside" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const w = info.width, h = info.height, n = w * h;
  const grey = new Float32Array(n);
  let sum = 0, sq = 0, dark = 0, bright = 0, white = 0, rg = 0, rg2 = 0, yb = 0, yb2 = 0;
  for (let i = 0; i < n; i++) {
    const r = data[i * 3], g = data[i * 3 + 1], b = data[i * 3 + 2];
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    grey[i] = y; sum += y; sq += y * y;
    if (y < 8) dark++;
    if (y > 247) bright++;
    if (r > 225 && g > 225 && b > 225) white++;
    const a = r - g, c = 0.5 * (r + g) - b;
    rg += a; rg2 += a * a; yb += c; yb2 += c * c;
  }
  const mean = sum / n, sd = Math.sqrt(Math.max(0, sq / n - mean * mean));
  let lap = 0, lap2 = 0, m = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, v = 4 * grey[i] - grey[i - 1] - grey[i + 1] - grey[i - w] - grey[i + w];
    lap += v; lap2 += v * v; m++;
  }
  const sharp_ = lap2 / m - (lap / m) ** 2;
  const sdRg = Math.sqrt(Math.max(0, rg2 / n - (rg / n) ** 2)), sdYb = Math.sqrt(Math.max(0, yb2 / n - (yb / n) ** 2));
  const colour = Math.sqrt(sdRg ** 2 + sdYb ** 2) + 0.3 * Math.sqrt((rg / n) ** 2 + (yb / n) ** 2);
  // A 64-bit difference hash, for spotting near-duplicates.
  const small = await sharp(file).rotate().greyscale().resize(9, 8, { fit: "fill" }).raw().toBuffer();
  let hash = 0n;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) hash = (hash << 1n) | (small[y * 9 + x] > small[y * 9 + x + 1] ? 1n : 0n);
  return { w: meta.width, h: meta.height, mean, sd, sharp: sharp_, colour, clipped: (dark + bright) / n, white: white / n, hash };
}

export function score(s) {
  const sharpness = clamp(Math.log10(1 + s.sharp) / 3);           // about 1000 is crisp
  const exposure = clamp(1 - Math.abs(s.mean - 118) / 118) * clamp(1 - s.clipped * 3);
  const contrast = clamp(s.sd / 64);
  const colour = clamp(s.colour / 80);
  const shape = s.w >= s.h ? 1 : 0.6;
  const size = clamp(Math.log2(Math.max(1, (s.w * s.h) / 1e6)) / 3 + 0.5);
  let total = 0.34 * sharpness + 0.22 * exposure + 0.14 * contrast + 0.18 * colour + 0.07 * shape + 0.05 * size;
  // Screenshots, notes and documents: lots of flat white and almost no colour.
  if (s.white > 0.4 && s.colour < 12) total *= 0.3;
  return Math.round(total * 100);
}

const bits = (a, b) => { let x = a ^ b, c = 0; while (x) { c += Number(x & 1n); x >>= 1n; } return c; };

async function run() {
  for (const f of readdirSync(join(root, "trips")).filter((f) => f.endsWith(".photos.json"))) {
    const path = join(root, "trips", f);
    const list = JSON.parse(readFileSync(path, "utf8"));
    const seen = [];
    let done = 0, missing = 0;
    for (const p of list) {
      const file = join(root, "public", p.src);
      if (!existsSync(file)) { missing++; continue; }
      const m = await measure(file);
      p.score = score(m);
      p.w = m.w; p.h = m.h;
      seen.push({ p, hash: m.hash });
      done++;
    }
    // Near-duplicates at the same stop: the best keeps its score, the others drop well below it.
    seen.sort((a, b) => b.p.score - a.p.score);
    for (let i = 0; i < seen.length; i++) for (let j = 0; j < i; j++) {
      if (seen[j].p.stop === seen[i].p.stop && !seen[j].dup && bits(seen[i].hash, seen[j].hash) <= 10) { seen[i].dup = true; seen[i].p.score = Math.round(seen[i].p.score * 0.5); break; }
    }
    writeFileSync(path, JSON.stringify(list, null, 2) + "\n");
    console.log(`${f}: scored ${done}${missing ? `, ${missing} missing here (run npm run photos first)` : ""}, ${seen.filter((x) => x.dup).length} near-duplicates`);
  }
}
if (import.meta.url === `file://${process.argv[1]}`) await run();
