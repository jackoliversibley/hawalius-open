// Find faces, in the browser. The Photo
// manager's Tag people loads this file the first time someone presses Find faces. For each trip a trip admin picks,
// it reads every photo nobody has looked at yet, finds the faces with YuNet and tells them apart with SFace
// (models/faces/, run by ONNX Runtime Web), then:
//   - a face like someone already known (from the face picture of each person, on any of your trips) is them, with
//     the same id as scripts/tag-photos.py gives them (p1, p2, ...), so names and fixes carry on;
//   - faces nobody knows that turn up at least 3 times become new people, numbered after everyone else;
//   - each photo's people and face size go to the trip's signals, with a face picture of each new person
//     (PUT /api/trips/<id>/signals/faces, worker/signals.js).
// The 128 numbers for each face are never stored or sent: they live in this page until it closes, which is why the
// face pictures are read again on each run. The arithmetic is in scripts/face-math.mjs (window.FaceMath here).
{
const TM = window.TM;
const F = window.FaceMath;
let models = null;

async function load() {
  if (models) return models;
  if (!window.ort) await new Promise((ok, no) => { const s = document.createElement("script"); s.src = "assets/ort/ort.wasm.min.js"; s.onload = ok; s.onerror = () => no(new Error("couldn't load the face finder")); document.head.append(s); });
  ort.env.wasm.wasmPaths = new URL("assets/ort/", location.href).href;
  ort.env.wasm.numThreads = 1; // threads need a cross-origin-isolated page; one is quick enough
  ort.env.logLevel = "error";
  const [det, rec] = await Promise.all(["face_detection_yunet_2023mar.onnx", "face_recognition_sface_2021dec_int8.onnx"].map((f) => ort.InferenceSession.create(`assets/models/${f}`, { logSeverityLevel: 3 })));
  models = { det, rec };
  return models;
}

const canvas = (w, h) => Object.assign(document.createElement("canvas"), { width: w, height: h });
async function bitmap(src) {
  const r = await fetch(src);
  if (!r.ok) throw new Error(`photo ${r.status}`);
  return createImageBitmap(await r.blob(), { imageOrientation: "from-image" });
}

// Every face in an image: [{ x, y, w, h, score, marks, emb, img }], in the image's own pixels.
async function facesIn(img) {
  const { det, rec } = await load();
  const scale = Math.min(1, F.SIDE / Math.max(img.width, img.height));
  const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
  const c = canvas(F.SIDE, F.SIDE), g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(img, 0, 0, w, h);
  const out = await det.run({ input: new ort.Tensor("float32", F.detectorInput(g.getImageData(0, 0, w, h).data, w, h), [1, 3, F.SIDE, F.SIDE]) });
  const flat = Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.data]));
  const found = F.decode(flat).map((f) => ({ ...f, x: f.x / scale, y: f.y / scale, w: f.w / scale, h: f.h / scale, marks: f.marks.map(([x, y]) => [x / scale, y / scale]) }));
  const faces = [];
  const fc = canvas(112, 112), fg = fc.getContext("2d", { willReadFrequently: true });
  for (const f of found) {
    fg.setTransform(1, 0, 0, 1, 0, 0);
    fg.clearRect(0, 0, 112, 112);
    fg.setTransform(...F.similarity(f.marks, F.TEMPLATE));
    fg.drawImage(img, 0, 0);
    const r = await rec.run({ data: new ort.Tensor("float32", F.recogniserInput(fg.getImageData(0, 0, 112, 112).data), [1, 3, 112, 112]) });
    faces.push({ ...f, emb: F.unit(r.fc1.data) });
  }
  return faces;
}

// A face picture for someone: the face with some room round it, at most 160 pixels, as a JPEG.
async function crop(img, f) {
  const pad = 0.3 * f.w, x = Math.max(0, f.x - pad), y = Math.max(0, f.y - pad);
  const w = Math.min(img.width - x, f.w + 2 * pad), h = Math.min(img.height - y, f.h + 2 * pad);
  const k = Math.min(1, 160 / Math.max(w, h)), c = canvas(Math.round(w * k), Math.round(h * k));
  c.getContext("2d").drawImage(img, x, y, w, h, 0, 0, c.width, c.height);
  return new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.85));
}

// Where each person's face is, as [x, y, w, h] in percent of the photo (their biggest, if twice), for Tag people's ring.
const pc = (n, of) => Math.round(Math.min(100, Math.max(0, (n / of) * 100)) * 10) / 10;
function boxes(faces, w, h) {
  const at = {};
  for (const f of [...faces].sort((a, b) => b.w * b.h - a.w * a.h)) if (f.id && !at[f.id]) at[f.id] = [pc(f.x, w), pc(f.y, h), pc(f.w, w), pc(f.h, h)];
  return at;
}

// Rings someone in photos the faces were found in before positions were kept: learns their face from their face
// picture (face: its URL), then in each photo takes the face most like it. photos: [{ src }]; each(src, box or null)
// as each is done; stop() true to stop. Nothing is saved: Tag people keeps the boxes while the page is open.
TM.locateFaces = async ({ face, photos, each, stop }) => {
  await load();
  let ref = null;
  try { const fs = await facesIn(await bitmap(face)); if (fs.length) ref = fs.sort((a, b) => b.w - a.w)[0].emb; } catch {}
  for (const { src } of photos) {
    if (stop()) return;
    let box = null;
    try {
      const img = await bitmap(src);
      const fs = (await facesIn(img)).filter((f) => Math.min(f.w, f.h) >= F.MIN_FACE);
      const best = fs.length === 1 ? fs[0] : ref ? fs.map((f) => ({ f, d: F.distance(f.emb, ref) })).sort((a, b) => a.d - b.d)[0]?.f : null;
      if (best) box = [pc(best.x, img.width), pc(best.y, img.height), pc(best.w, img.width), pc(best.h, img.height)];
      img.close?.();
    } catch {}
    each(src, box);
  }
};

// Finds faces in trips. trips: [{ trip, signals }] for the trips to look through; known: { <trip id>: signals } for
// every trip you manage, whose face pictures say who is who. say(text, done, of, trip id while looking through a trip's photos) shows progress; stop() true to
// stop (what is done so far is saved). Returns { photos, faces, people (new), failed }.
TM.findFaces = async ({ trips, known, say, stop }) => {
  say("Loading the face finder…", 0, 1);
  await load();
  // Who is known: each person's AVERAGE face, from their face picture and up to LEARN photos the site says show only
  // them (one face found). One face picture alone missed people; averages matched 97% right.
  const learnt = new Map(), ids = new Set();
  const learn = (tid, id, emb) => { const k = /^p\d+$/.test(id) ? id : `${tid}/${id}`; if (!learnt.has(k)) learnt.set(k, { id, trip: tid, embs: [] }); learnt.get(k).embs.push(emb); };
  const solos = Object.entries(known).map(([tid, sig]) => [tid, sig, F.solo(sig)]);
  const of = solos.reduce((n, [, sig, so]) => n + (sig?.people || []).length + Object.values(so).reduce((m, l) => m + l.length, 0), 0);
  let done = 0;
  for (const [tid, sig, so] of solos) {
    if (stop()) break;
    for (const q of sig?.people || []) {
      ids.add(q.id);
      say("Learning the faces of people you know…", done++, of);
      if (!q.face) continue;
      try {
        const fs = await facesIn(await bitmap(`api/trips/${encodeURIComponent(tid)}/signals/people/${encodeURIComponent(q.face)}.jpg`));
        if (fs[0]) learn(tid, q.id, fs.sort((a, b) => b.w - a.w)[0].emb);
      } catch {}
    }
    for (const m of [...Object.keys(sig?.merged || {}), ...Object.keys(sig?.edits?.merged || {}), ...(sig?.edits?.made || [])]) ids.add(m);
    for (const [id, srcs] of Object.entries(so)) for (const src of srcs) {
      if (stop()) break;
      say("Learning the faces of people you know…", done++, of);
      // Each person's photos, across trips, up to LEARN in all.
      const k = /^p\d+$/.test(id) ? id : `${tid}/${id}`;
      if ((learnt.get(k)?.embs.length || 0) > F.LEARN) break;
      try {
        const img = await bitmap(src);
        const fs = (await facesIn(img)).filter((f) => Math.min(f.w, f.h) >= F.MIN_FACE);
        img.close?.();
        if (fs.length === 1) learn(tid, id, fs[0].emb);
      } catch {}
    }
  }
  const refs = [...learnt.values()].map((x) => ({ id: x.id, trip: x.trip, emb: F.average(x.embs) }));
  const total = { photos: 0, faces: 0, people: 0, failed: 0 };
  let next = F.nextNumber(ids);
  for (const { trip, signals } of trips) {
    const todo = TM.facesToFind(trip, signals);
    const found = [], all = [];
    for (let i = 0; i < todo.length && !stop(); i++) {
      const p = todo[i];
      say(`Finding faces in ${tripName(trip)}… ${i + 1} of ${todo.length}`, i, todo.length, trip.id);
      try {
        const img = await bitmap(p.src);
        const fs = (await facesIn(img)).filter((f) => Math.min(f.w, f.h) >= F.MIN_FACE);
        // A small picture of each face now, in case it becomes the one that shows who someone is: the photo itself
        // isn't kept, so a big trip doesn't fill the memory.
        for (const f of fs) f.jpg = await crop(img, f);
        found.push({ p, w: img.width, h: img.height, faces: fs });
        for (const f of fs) all.push({ at: found.length - 1, f });
        img.close?.();
      } catch { total.failed++; }
    }
    if (!found.length) continue;
    // Known people first, then groups of strangers become new people.
    // People the site made by hand (n1...) belong to their own trip; the Mac's p-ids are the same everywhere.
    const { ids: who, made } = F.assign(refs.filter((r) => /^p\d+$/.test(r.id) || r.trip === trip.id).map((r) => ({ id: r.id, emb: r.emb })), all.map((x) => x.f.emb), next);
    next += made.length;
    all.forEach((x, k) => { x.f.id = who[k]; });
    const photos = {};
    for (const x of found) {
      const mine = x.faces.filter((f) => f.id);
      photos[x.p.src] = { f: x.faces.length, ...(mine.length ? { people: [...new Set(mine.map((f) => f.id))].sort(), face: Math.round(Math.max(...mine.map((f) => (f.w * f.h) / (x.w * x.h))) * 1e4) / 1e4, at: boxes(mine, x.w, x.h) } : {}) };
    }
    // A face picture for each new person, and for anyone in this trip who has none here yet: their clearest face.
    const pictured = new Set((signals?.people || []).filter((q) => q.face === q.id).map((q) => q.id));
    const best = new Map();
    for (const x of all) if (x.f.id && !pictured.has(x.f.id)) { const b = best.get(x.f.id); if (!b || x.f.w * x.f.score > b.f.w * b.f.score) best.set(x.f.id, x); }
    say(`Saving ${tripName(trip)}…`, 1, 1);
    for (const [id, x] of best) {
      const jpg = x.f.jpg;
      if (!jpg) continue;
      await fetch(`api/trips/${encodeURIComponent(trip.id)}/signals/people/${encodeURIComponent(id)}.jpg`, { method: "PUT", headers: { "content-type": "image/jpeg" }, body: jpg }).catch(() => null);
    }
    const r = await fetch(`api/trips/${encodeURIComponent(trip.id)}/signals/faces`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: F.MODEL, photos }) }).catch(() => null);
    if (!r?.ok) throw new Error(`couldn't save the faces for ${tripName(trip)}`);
    // New people are known from now on, for the next trip.
    for (const x of all) if (x.f.id && made.includes(x.f.id) && !refs.some((rf) => rf.id === x.f.id)) refs.push({ id: x.f.id, trip: trip.id, emb: x.f.emb });
    total.photos += found.length; total.faces += all.length; total.people += made.length;
    if (stop()) break;
  }
  return total;
};
}
