// Scores each photo so a trip and each stop can lead with a good one, and fingerprints it so near-duplicates can be
// found, without any AI: npm run score. Reads the web copies in public/photos/<trip id>/ and writes score, quality,
// hash and tone (scripts/likeness.mjs) into trips/<trip id>.photos.json. A hero chosen by hand ("hero" in the trip
// file) always wins over the score.
//
// What makes a good lead photo, measured on a small copy (scripts/likeness.mjs):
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
import { measurePixels, fingerprint, groups } from "./likeness.mjs";
import { isBlank, isFinger } from "./screenshots.mjs";
import { settingsOf, byHand } from "./cleanup.mjs";

const root = new URL("..", import.meta.url).pathname;

// The measurements of one photo file: its pixels, upright, at most 400 px across (the size of a thumbnail).
export async function measure(file) {
  const img = sharp(file).rotate();
  const meta = await img.metadata();
  const turned = (meta.orientation || 1) >= 5;
  const { data, info } = await img.clone().resize(400, 400, { fit: "inside" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return measurePixels(data, info.width, info.height, 3, turned ? [meta.height, meta.width] : [meta.width, meta.height]);
}

async function run() {
  for (const f of readdirSync(join(root, "trips")).filter((f) => f.endsWith(".photos.json"))) {
    const path = join(root, "trips", f);
    const list = JSON.parse(readFileSync(path, "utf8"));
    // The trip's own clean-up settings, if it has them (the site-wide ones live on the site, not here).
    const tripFile = join(root, "trips", f.replace(/\.photos\.json$/, ".json"));
    const set = settingsOf(existsSync(tripFile) ? JSON.parse(readFileSync(tripFile, "utf8")) : null, null);
    let done = 0, missing = 0;
    const fresh = new Set();
    for (const p of list) {
      const file = join(root, "public", p.src);
      if (!existsSync(file)) { missing++; continue; }
      const m = await measure(file);
      Object.assign(p, fingerprint(m), { w: m.w, h: m.h });
      // One colour all over (a pocket, a covered lens): hidden, unless "hidden" is in its "manual".
      if (set.blank && isBlank(p) && !byHand(p)) p.hidden = true;
      if (set.finger && isFinger(p) && !byHand(p)) p.hidden = true;
      fresh.add(p);
      done++;
    }
    // Near-duplicates at the same stop: the best keeps its score, the others drop well below it (only those scored
    // just now, so a photo that isn't on this computer isn't marked down again).
    let dups = 0;
    for (const g of groups(list.map((p) => ({ p, stop: p.stop })), "near")) for (const x of g.slice(1)) if (fresh.has(x.p)) { x.p.score = Math.round(x.p.score * 0.5); dups++; }
    writeFileSync(path, JSON.stringify(list, null, 2) + "\n");
    console.log(`${f}: scored ${done}${missing ? `, ${missing} missing here (run npm run photos first)` : ""}, ${dups} near-duplicates`);
  }
}
if (import.meta.url === `file://${process.argv[1]}`) await run();
