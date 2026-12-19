// Read numbers, in the browser.
// The Photo manager's Automatic clean-up loads this file the first time someone presses Read numbers. For each photo
// nobody has read yet it finds the lines of text with PP-OCRv4's detector, reads each line with its recogniser
// (models/text/, run by ONNX Runtime Web) and counts the numbers it is sure of: photo.digits, which the clean-up's
// "Photos full of numbers" setting compares with its slider. Only the count is kept, never the words. The
// arithmetic is in scripts/text-math.mjs (window.TextMath here).
{
const TM = window.TM;
const X = window.TextMath;
let models = null;

async function load() {
  if (models) return models;
  if (!window.ort) await new Promise((ok, no) => { const s = document.createElement("script"); s.src = "assets/ort/ort.wasm.min.js"; s.onload = ok; s.onerror = () => no(new Error("couldn't load the text reader")); document.head.append(s); });
  ort.env.wasm.wasmPaths = new URL("assets/ort/", location.href).href;
  ort.env.wasm.numThreads = 1;
  ort.env.logLevel = "error";
  const [det, rec, dict] = await Promise.all([
    ort.InferenceSession.create("assets/models/text/ch_PP-OCRv4_det_infer.onnx", { logSeverityLevel: 3 }),
    ort.InferenceSession.create("assets/models/text/ch_PP-OCRv4_rec_infer.onnx", { logSeverityLevel: 3 }),
    fetch("assets/models/text/ppocr_keys_v1.txt").then((r) => r.text()).then(X.dictionary),
  ]);
  models = { det, rec, dict };
  return models;
}

const canvas = (w, h) => Object.assign(document.createElement("canvas"), { width: w, height: h });

// How many numbers an image has in it, with the lines read: { digits, lines: [{ text, sure, digits }] }.
async function numbersIn(img) {
  const { det, rec, dict } = await load();
  const [w, h] = X.detectorSize(img.width, img.height);
  const c = canvas(w, h), g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(img, 0, 0, w, h);
  const out = await det.run({ [det.inputNames[0]]: new ort.Tensor("float32", X.detectorInput(g.getImageData(0, 0, w, h).data, w, h), [1, 3, h, w]) });
  const map = out[det.outputNames[0]];
  const kx = img.width / w, ky = img.height / h, lines = [];
  for (const b of X.boxes(map.data, map.dims[3], map.dims[2])) {
    const sw = b.w * kx, sh = b.h * ky, [lw, lh] = X.lineSize(sw, sh);
    const lc = canvas(lw, lh), lg = lc.getContext("2d", { willReadFrequently: true });
    lg.drawImage(img, b.x * kx, b.y * ky, sw, sh, 0, 0, lw, lh);
    const r = await rec.run({ [rec.inputNames[0]]: new ort.Tensor("float32", X.recogniserInput(lg.getImageData(0, 0, lw, lh).data, lw, lh), [1, 3, lh, lw]) });
    const o = r[rec.outputNames[0]];
    lines.push(X.readLine(o.data, o.dims[1], o.dims[2], dict));
  }
  return { digits: lines.reduce((n, l) => n + l.digits, 0), lines };
}
TM.numbersIn = async (src) => {
  const r = await fetch(src);
  if (!r.ok) throw new Error(`photo ${r.status}`);
  const img = await createImageBitmap(await r.blob(), { imageOrientation: "from-image" });
  try { return await numbersIn(img); } finally { img.close?.(); }
};

// Reads the photos of trips. trips: [{ trip, photos }] with the photos to read; say(text, done, of, trip id while reading a trip's photos) shows progress;
// stop() true to stop; save(trip, Map(src => digits)) keeps what was read, every 50 photos and at the end of each
// trip. Returns { photos, signs (photos with more than 3 numbers), failed }.
TM.readNumbers = async ({ trips, say, stop, save }) => {
  say("Loading the text reader…", 0, 1);
  await load();
  const total = { photos: 0, signs: 0, failed: 0 };
  for (const { trip, photos } of trips) {
    let got = new Map();
    for (let i = 0; i < photos.length && !stop(); i++) {
      say(`Reading numbers in ${trip.title}… ${i + 1} of ${photos.length}`, i, photos.length, trip.id);
      try {
        const { digits } = await TM.numbersIn(photos[i].src);
        got.set(photos[i].src, digits);
        total.photos++;
        if (digits > 3) total.signs++;
      } catch { total.failed++; }
      if (got.size >= 50) { await save(trip, got); got = new Map(); }
    }
    if (got.size) await save(trip, got);
    if (stop()) break;
  }
  return total;
};
}
