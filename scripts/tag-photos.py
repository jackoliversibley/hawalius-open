#!/usr/bin/env python3
"""Works out the best-photo signals for saved trips, on a Mac, for free: nothing goes to an AI service.

For each photo of the trip (read from R2) it finds the same photo in Apple Photos and gets:
  apple       Apple Photos' own aesthetic score, made 0 to 100 within the trip
  favourite   whether it is a favourite in Photos
  aesthetic   an image model's "is this a great photo", 0 to 100 within the trip
  people      who is in it: faces grouped into people (p1, p2, ...) the same way across every trip
  face        how much of the photo the biggest of those faces fills (0 to 1)
  doc         a document, ticket or screenshot
  tags        what is in it (lake, cable car, old town square, dog, ...)
and stores them as signals/<trip id>.json in R2, with one face of each person (signals/<trip id>/people/<id>.jpg),
apart from the trip. The site mixes them into each photo's best-of score by the trip's own weights (Edit trip >
Best photos, scripts/likeness.mjs bestScore). Only the trip's admins ever see the signals or the faces.

The image model is SigLIP 2 (Apache 2.0), served by Immich's machine-learning server, run locally in Docker. Start it
once (it downloads about 1.5 GB):

  docker run -d --name hawalius-ml -p 127.0.0.1:3003:3003 -v hawalius-ml-cache:/cache \\
    ghcr.io/immich-app/immich-machine-learning:release

Then, on Cloudflare with your wrangler login (npx wrangler login, and CLOUDFLARE_ACCOUNT_ID if it sees several
accounts), or with --server to use your own server's storage (the folder or S3 store in .env, as npm start uses):

  python3 -m venv .venv && .venv/bin/pip install osxphotos numpy requests pillow pillow-heif scikit-learn opencv-python-headless
  .venv/bin/python scripts/tag-photos.py highlands-2024 another-trip
  .venv/bin/python scripts/tag-photos.py highlands-2024 --dry-run    # works it all out, uploads nothing

Faces are found and told apart with OpenCV's YuNet (MIT) and SFace (Apache 2.0), both free for any use, including
commercial. The two small model files (about 40 MB) are downloaded into --data the first time.

Faces are remembered in --data (default ~/.hawalius-faces, outside the repository, never committed): the face
embeddings, so the same person keeps the same id on every trip. Delete that folder to forget them. Names and fixes
made in Edit trip > Photos > People are kept on the site and survive running this again; people merged there are
merged here too, and a name given on one trip is shown on the others this run covers. The Photos library is only
read. About 7 photos a second on an M-series Mac.
"""
import argparse, io, json, os, pickle, re, subprocess, sys, tempfile, time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime

try:
    import numpy as np, requests, osxphotos, cv2
    from PIL import Image, ImageOps
    from sklearn.cluster import DBSCAN
except ImportError as e:
    sys.exit(f"Needs {e.name}: .venv/bin/pip install osxphotos numpy requests pillow pillow-heif scikit-learn opencv-python-headless")
try:
    from pillow_heif import register_heif_opener
    register_heif_opener()
except ImportError:
    pass

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CLIP = "ViT-B-16-SigLIP2__webli"
# OpenCV's face models (github.com/opencv/opencv_zoo): YuNet finds faces, SFace says whose they are.
FACE_MODELS = {
    "yunet": "https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx",
    "sface": "https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/face_recognition_sface/face_recognition_sface_2021dec.onnx",
}
FACE_MODEL = "sface-2021dec"  # stored with the remembered faces: other models' faces can't be compared with these
# Measured on 144 hand-named faces: matching a face to the average face of each known person is 97%
# right within 0.5, even for two sisters; grouping unknown faces with anything looser than 0.5 runs family together.
SAME_PERSON = 0.5   # cosine distance from a person's average face
GROUP = 0.5         # cosine distance between faces grouped into a new person
MIN_FACE = 32       # pixels across: smaller faces are too blurry to tell apart
MIN_FACES = 3       # faces before a group becomes a person, and photos before a person is sent to the site (its
                    # People slider, "In at least", then decides who is suggested)
TAGS = """beach; the sea; a lake; a river; a waterfall; a fjord; mountains; snowy mountains; a glacier; a forest; a field;
a meadow with flowers; a valley; a cliff; a desert; a sunset; a sunrise; a night sky; city lights at night; a rainbow;
a city street; an old town square; a cathedral; a church interior; a castle; a palace; a museum; a bridge;
a harbour with boats; a ferry; a train; a train station; a railway line; an aeroplane; a view from an aeroplane window;
a bus; a bicycle; a car; a campervan; a hotel room; a campsite; a market; a restaurant; a cafe; food on a plate; a drink;
ice cream; a beer; wine; a group of people; a selfie; a child; a baby; a family; a portrait of a person; people swimming;
people hiking; a swimming pool; a playground; a dog; a cat; a horse; a cow; sheep; birds; a statue; street art;
a monument; a garden; a park; a skyline; a tower; a viewpoint; a boat on water; a canal; a ski slope; a cable car;
a concert; a festival; a sign; a map; a ticket; a document; a screenshot""".replace("\n", " ")
TAGS = [t.strip() for t in TAGS.split(";") if t.strip()]
DOCS = ["a sign", "a map", "a ticket", "a document", "a screenshot"]
GOOD = ["a stunning, award-winning travel photograph", "a beautiful well composed photo"]
BAD = ["a blurry photo", "a dark underexposed photo", "a boring snapshot"]


def wrangler_cfg():
    txt = open(os.path.join(ROOT, "wrangler.jsonc")).read()
    cfg = json.loads(re.sub(r"^\s*//.*$", "", txt, flags=re.M))
    b = cfg["r2_buckets"][0]
    return b["bucket_name"], b.get("jurisdiction")


def r2(args, *rest):
    if args.server:  # your own server's storage, through scripts/media.mjs
        cmd = ["node", "--disable-warning=ExperimentalWarning", os.path.join(ROOT, "scripts", "media.mjs"), rest[0], rest[1], *rest[3:4], *rest[5:6]]
        r = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True)
        if r.returncode:
            raise RuntimeError(f"media {rest[0]} {rest[1]} failed: {(r.stderr or r.stdout).strip()[-400:]}")
        return
    bucket, jur = wrangler_cfg()
    cmd = [os.path.join(ROOT, "node_modules", ".bin", "wrangler"), "r2", "object", *rest[:1], f"{bucket}/{rest[1]}", "--remote", *rest[2:]]
    if jur:
        cmd += ["--jurisdiction", jur]
    for wait in (0, 2, 5):
        time.sleep(wait)
        r = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True)
        if not r.returncode or "does not exist" in (r.stderr + r.stdout):
            break
    if r.returncode:
        raise RuntimeError(f"wrangler r2 object {rest[0]} {rest[1]} failed: {(r.stderr or r.stdout).strip()[-400:]}")


def r2_get(args, key):
    with tempfile.NamedTemporaryFile(delete=False) as f:
        path = f.name
    try:
        r2(args, "get", key, "--file", path)
        return open(path, "rb").read()
    finally:
        os.unlink(path)


def r2_put(args, key, data, ctype):
    with tempfile.NamedTemporaryFile(delete=False) as f:
        f.write(data)
        path = f.name
    try:
        r2(args, "put", key, "--file", path, "--content-type", ctype)
    finally:
        os.unlink(path)


def unit(v):
    v = np.asarray(v, dtype=np.float32)
    return v / (np.linalg.norm(v, axis=-1, keepdims=True) + 1e-9)


def parse(x):
    return json.loads(x) if isinstance(x, str) else x


class ML:
    def __init__(self, url):
        self.url = url.rstrip("/")
        try:
            requests.get(self.url + "/ping", timeout=5).raise_for_status()
        except Exception:
            sys.exit(f"The image model isn't running at {self.url}. Start it with the docker run line at the top of this script.")

    def image(self, img):
        b = io.BytesIO()
        img.save(b, "JPEG", quality=90)
        entries = {"clip": {"visual": {"modelName": CLIP}}}
        r = requests.post(self.url + "/predict", data={"entries": json.dumps(entries)}, files={"image": ("p.jpg", b.getvalue())}, timeout=120).json()
        return parse(r["clip"])

    def text(self, s):
        r = requests.post(self.url + "/predict", data={"entries": json.dumps({"clip": {"textual": {"modelName": CLIP}}}), "text": s}, timeout=60).json()
        return parse(r["clip"])


class Faces:
    """Faces in a photo, each with its box, how sure the finder is and a 128-number fingerprint (SFace)."""

    def __init__(self, folder):
        models = os.path.join(folder, "models")
        os.makedirs(models, exist_ok=True)
        paths = {}
        for k, url in FACE_MODELS.items():
            path = paths[k] = os.path.join(models, os.path.basename(url))
            if not os.path.exists(path):
                print(f"Downloading {os.path.basename(url)}...")
                r = requests.get(url, timeout=300)
                r.raise_for_status()
                if len(r.content) < 100_000:
                    sys.exit(f"Couldn't download {url}: got {len(r.content)} bytes")
                with open(path + ".part", "wb") as fh:
                    fh.write(r.content)
                os.replace(path + ".part", path)
        self.find = cv2.FaceDetectorYN.create(paths["yunet"], "", (320, 320), 0.8, 0.3, 5000)
        self.tell = cv2.FaceRecognizerSF.create(paths["sface"], "")

    def __call__(self, img):
        bgr = cv2.cvtColor(np.asarray(img), cv2.COLOR_RGB2BGR)
        h, w = bgr.shape[:2]
        self.find.setInputSize((w, h))
        _, found = self.find.detect(bgr)
        out = []
        for f in found if found is not None else []:
            x, y, fw, fh = (float(v) for v in f[:4])
            if min(fw, fh) < MIN_FACE:
                continue
            emb = self.tell.feature(self.tell.alignCrop(bgr, f)).flatten()
            out.append(dict(box=dict(x1=max(0.0, x), y1=max(0.0, y), x2=min(float(w), x + fw), y2=min(float(h), y + fh)), score=float(f[-1]), emb=emb))
        return out


def photos_of(rec):
    out = list(rec.get("photos") or [])
    for s in rec["trip"].get("stops") or []:
        out += s.get("photos") or []
    return [p for p in out if isinstance(p, dict) and p.get("src")]


def stem_of(name):
    """IMG_0045.HEIC, img-0045.jpg, IMG_0045_edited.jpg and IMG_0045 (1).jpg are all img0045."""
    s = os.path.splitext(name or "")[0].lower()
    s = re.sub(r"\s*\(\d+\)$", "", s)
    s = re.sub(r"[-_ ]?(edited|thumb)$", "", s)
    return re.sub(r"[^a-z0-9]", "", s)


def library_index(db):
    """Photos by the stem of their original file name, and by their id (a web copy can be named after it)."""
    idx = {}
    for p in db.photos(movies=False):
        for k in {stem_of(p.original_filename), stem_of(p.uuid)}:
            if k:
                idx.setdefault(k, []).append(p)
    return idx


def match(idx, photo):
    cands = idx.get(stem_of(photo.get("file") or os.path.basename(photo["src"]))) or []
    if len(cands) <= 1:
        return cands[0] if cands else None
    taken = photo.get("taken")
    if not taken:
        return None
    try:
        t = datetime.fromisoformat(taken[:16])
    except ValueError:
        return None
    # The same file name recurs every 10,000 photos: the one taken closest to the photo's own time
    gap = lambda p: abs((p.date.replace(tzinfo=None) - t).total_seconds())
    best = min(cands, key=gap)
    return best if gap(best) < 36 * 3600 else None


def picture(args, lp, photo):
    """The photo upright, at most 1440 px: Photos' own JPEG preview when there is one, else the original, else the web copy."""
    paths = []
    if lp is not None:
        paths += sorted(lp.path_derivatives or [], key=lambda f: -os.path.getsize(f) if os.path.exists(f) else 0)
        if lp.path:
            paths.append(lp.path)
    for f in paths:
        try:
            img = ImageOps.exif_transpose(Image.open(f)).convert("RGB")
            if max(img.size) >= 600:
                img.thumbnail((1440, 1440))
                return img
        except Exception:
            pass
    img = ImageOps.exif_transpose(Image.open(io.BytesIO(r2_get(args, photo["src"])))).convert("RGB")
    img.thumbnail((1440, 1440))
    return img


def pct(values):
    """0 to 100 by rank among the photos that have a value."""
    have = [(v, i) for i, v in enumerate(values) if v is not None]
    out = [None] * len(values)
    for r, (v, i) in enumerate(sorted(have)):
        out[i] = round(100 * r / max(1, len(have) - 1))
    return out


class People:
    """Faces remembered across trips, so p1 is the same person on every trip. Kept in --data, never in git."""

    def __init__(self, folder):
        self.folder = folder
        os.makedirs(folder, exist_ok=True)
        os.chmod(folder, 0o700)
        self.file = os.path.join(folder, "people.npz")
        self.names = {}
        names = os.path.join(folder, "names.json")
        if os.path.exists(names):
            self.names = json.load(open(names))
        self.emb, self.who = np.zeros((0, 128), np.float32), []
        # After a change of face model, new people are numbered after every id the old model gave out, so a new p1
        # can never be taken for an old p1 (whose name and fixes are on the site) before it is matched up.
        self.floor = 0
        old = os.path.join(folder, "people-old-model.npz")
        if os.path.exists(old):
            self.floor = max([int(w[1:]) for w in np.load(old, allow_pickle=False)["who"] if w] + [0])
        if os.path.exists(self.file):
            z = np.load(self.file, allow_pickle=False)
            if "model" in z.files and str(z["model"]) == FACE_MODEL:
                self.emb, self.who = z["emb"], list(z["who"])
            elif len(z["who"]):
                # Faces from another model (buffalo_l before Dec 2026) can't be compared: start again, keep the old file.
                os.replace(self.file, old)
                self.floor = max([int(w[1:]) for w in z["who"] if w] + [0])
                print("Remembered faces came from an older face model: starting again (kept as people-old-model.npz).")
                print("Each trip's people are matched to its old ids, so names and fixes made on the site carry over.")

    def save(self):
        np.savez(self.file, emb=self.emb, who=np.array(self.who, dtype="U16"), model=np.array(FACE_MODEL))
        with open(os.path.join(self.folder, "names.json"), "w") as fh:
            json.dump(self.names, fh)

    def learn(self, edits):
        """A trip's fixes from the site: people merged there become one here, and names are remembered for every trip."""
        for a, b in (edits.get("merged") or {}).items():
            self.who = [b if w == a else w for w in self.who]
        for pid, name in (edits.get("names") or {}).items():
            if pid.startswith("p") and name:
                self.names[pid] = name

    def assign(self, embs):
        """Person id (or "") for each new face; new people are made from faces that group together."""
        embs = unit(embs)
        if not len(embs):
            return []
        ids = [""] * len(embs)
        # Each known person's average face: far steadier than any one face (a child at three angles in three lights)
        known = sorted({w for w in self.who if w})
        if known:
            who = np.array(self.who, dtype=object)
            ref = unit([self.emb[who == k].mean(0) for k in known])
            sims = embs @ ref.T
            for i in range(len(embs)):
                j = int(sims[i].argmax())
                if 1 - sims[i, j] < SAME_PERSON:
                    ids[i] = known[j]
        # The rest, with every face nobody has been given yet, may make new people
        loose = [i for i, w in enumerate(self.who) if not w]
        rest = [i for i in range(len(embs)) if not ids[i]]
        pool = np.concatenate([self.emb[loose], embs[rest]])
        if len(pool) >= MIN_FACES:
            labels = DBSCAN(eps=GROUP, min_samples=MIN_FACES, metric="cosine").fit(pool).labels_
            n = 1 + max([int(w[1:]) for w in self.who if w] + [self.floor])
            names = {}
            for lab in sorted(set(labels) - {-1}):
                names[lab] = f"p{n}"
                n += 1
            for k, lab in enumerate(labels[: len(loose)]):
                if lab >= 0:
                    self.who[loose[k]] = names[lab]
            for k, lab in enumerate(labels[len(loose):]):
                if lab >= 0:
                    ids[rest[k]] = names[lab]
        self.emb = np.concatenate([self.emb, embs])
        self.who += ids
        return ids

    def anchor(self, embs, pids):
        """Faces whose person the site already knows (one person tagged, one face found): they shape that person's
        average face before anything is matched to it."""
        if len(embs):
            self.emb = np.concatenate([self.emb, unit(embs)])
            self.who += list(pids)

    def rename(self, a, b):
        self.who = [b if w == a else w for w in self.who]


def carry_over(old_sigs, edits, rows, faces_ids, people):
    """Signals from an older face model name people by its own ids, and the site's names and fixes use those. Match
    each new person to an old one by the photos where each model saw just one person, and give them the old id.
    {new id: old id} for the ones matched."""
    merged = edits.get("merged") or {}

    def into(p):
        seen = {p}
        while merged.get(p) and merged[p] not in seen:
            p = merged[p]
            seen.add(p)
        return p

    votes, totals = {}, {}
    for i, r in enumerate(rows):
        new = {pid for pid in faces_ids[i] if pid}
        old = {into(p) for p in ((old_sigs.get(r["src"]) or {}).get("people") or [])}
        if len(new) == 1:
            (n,) = new
            totals[n] = totals.get(n, 0) + 1
            if len(old) == 1:
                (o,) = old
                votes[(n, o)] = votes.get((n, o), 0) + 1
    best = {}
    for (n, o), v in votes.items():
        if v > best.get(n, (0, None))[0]:
            best[n] = (v, o)
    out = {n: o for n, (v, o) in best.items() if v >= 2 and v >= 0.5 * totals[n] and n != o}
    for n, o in out.items():
        people.rename(n, o)
    return out


def run(args, trip_id, db, idx, ml, faces_in, text, people):
    t0 = time.time()
    rec = json.loads(r2_get(args, f"trips/{trip_id}.json"))
    edits = {}
    try:
        edits = json.loads(r2_get(args, f"signals/{trip_id}/edits.json"))
        people.learn(edits)
    except Exception:
        pass  # no fixes yet
    old_sigs, live = None, {}
    try:
        live = json.loads(r2_get(args, f"signals/{trip_id}.json"))
        if live.get("model") != FACE_MODEL:
            old_sigs = live.get("photos") or {}
    except Exception:
        pass  # never run on this trip
    # Photos Find faces (in the app) has already looked at keep its people: it owns f, people and face on them
    seen = {src: v for src, v in (live.get("photos") or {}).items() if isinstance(v, dict) and "f" in v}
    photos = photos_of(rec)
    print(f"{trip_id}: {len(photos)} photos", flush=True)
    # What each photo gave last time (image model, faces, small face crops), so a second run takes seconds. Private,
    # like the remembered faces: it holds face fingerprints. Delete it, or pass --fresh, to look at the photos again.
    cache_file = os.path.join(args.data, "cache", f"{trip_id}.pkl")
    cache = {}
    if os.path.exists(cache_file) and not args.fresh:
        cache = pickle.load(open(cache_file, "rb"))
        if cache.get("model") != FACE_MODEL:
            cache = {}
    cache["model"] = FACE_MODEL
    rows, crops = [], {}
    todo = [p for p in photos if p["src"] not in cache]
    if len(todo) < len(photos):
        print(f"  {len(photos) - len(todo)} photos from last time, {len(todo)} to look at", flush=True)

    def fetch(photo):
        lp = match(idx, photo)
        try:
            return lp, picture(args, lp, photo), None
        except Exception as e:
            return lp, None, e

    with ThreadPoolExecutor(4) as pool:  # web copies come from R2 one wrangler call each: fetch a few at once
        for start in range(0, len(todo), 16):
            for photo, (lp, img, err) in zip(todo[start:start + 16], pool.map(fetch, todo[start:start + 16])):
                if img is None:
                    print(f"  skipped {photo['src']}: {err}", flush=True)
                    continue
                faces = faces_in(img)
                for f in faces:  # a small crop of each face, in case it becomes the face that shows who someone is
                    b = f["box"]
                    pad = 0.3 * (b["x2"] - b["x1"])
                    c = img.crop((max(0, b["x1"] - pad), max(0, b["y1"] - pad), b["x2"] + pad, b["y2"] + pad))
                    c.thumbnail((160, 160))
                    jpg = io.BytesIO()
                    c.save(jpg, "JPEG", quality=85)
                    f["crop"] = jpg.getvalue()
                score = getattr(lp, "score", None) if lp is not None else None
                cache[photo["src"]] = dict(src=photo["src"], img_size=img.size, clip=ml.image(img), faces=faces,
                                           apple=(score.overall if score and score.overall else None), favourite=bool(lp is not None and lp.favorite),
                                           labels=list(lp.labels) if lp is not None else [])
            print(f"  {min(start + 16, len(todo))} of {len(todo)}, {time.time() - t0:.0f} s", flush=True)
    os.makedirs(os.path.dirname(cache_file), mode=0o700, exist_ok=True)
    with open(cache_file + ".part", "wb") as fh:
        pickle.dump(cache, fh)
    os.replace(cache_file + ".part", cache_file)
    for photo in photos:
        if photo["src"] in cache:
            r = cache[photo["src"]]
            rows.append({**r, "faces": [dict(f) for f in r["faces"]]})
    if not rows:
        return
    C = unit([r["clip"] for r in rows])
    S = C @ text["tags"].T
    Z = (S - S.mean(0)) / (S.std(0) + 1e-9)
    q = C @ text["quality"].T
    aesthetic = pct([float(x[: len(GOOD)].mean() - x[len(GOOD):].mean()) for x in q])
    apple = pct([r["apple"] for r in rows])
    # Faces: each a person or nobody; only people who recur in this trip count
    all_faces = [(i, f) for i, r in enumerate(rows) for f in r["faces"]]
    merged = edits.get("merged") or {}

    def into(p):
        seen_ = {p}
        while merged.get(p) and merged[p] not in seen_:
            p = merged[p]
            seen_.add(p)
        return p

    tagged = {}  # who the site says is in each photo: what was found before, with the trip admins' fixes
    for src, v in (live.get("photos") or {}).items():
        if isinstance(v, dict):
            tagged[src] = {into(p) for p in v.get("people") or []}
    for src, lst in (edits.get("add") or {}).items():
        tagged.setdefault(src, set()).update(into(p) for p in lst)
    for src, lst in (edits.get("not") or {}).items():
        tagged[src] = tagged.get(src, set()) - {into(p) for p in lst}
    gone = {into(p) for p in edits.get("dismissed") or []}
    anchors = [(r["faces"][0]["emb"], next(iter(tagged[r["src"]]))) for r in rows
               if len(r["faces"]) == 1 and len(tagged.get(r["src"], ())) == 1 and not tagged[r["src"]] & gone]
    if anchors:
        people.anchor([a for a, _ in anchors], [b for _, b in anchors])
        print(f"  {len(anchors)} faces of {len({b for _, b in anchors})} people the site already knows", flush=True)
    ids = people.assign([f["emb"] for _, f in all_faces]) if all_faces else []
    count = {}
    for (i, f), pid in zip(all_faces, ids):
        f["pid"] = pid
    if old_sigs:
        moved = carry_over(old_sigs, edits, rows, [[f.get("pid") for f in r["faces"]] for r in rows], people)
        for _, f in all_faces:
            f["pid"] = moved.get(f["pid"], f["pid"])
        if moved:
            print(f"  kept the old ids of {len(set(moved.values()))} people ({', '.join(f'{a} is {b}' for a, b in sorted(moved.items()))})")
    for i, f in all_faces:
        if f["pid"]:
            count.setdefault(f["pid"], set()).add(i)
    recur = {pid for pid, s in count.items() if len(s) >= MIN_FACES}
    out = {}
    for i, r in enumerate(rows):
        order = np.argsort(-S[i])
        tags = [TAGS[j].split(" ", 1)[1] if TAGS[j].split(" ", 1)[0] in ("a", "an", "the") else TAGS[j] for j in order[:6] if Z[i, j] > 1.0][:4]
        w, h = r["img_size"]
        mine = [f for f in r["faces"] if f.get("pid") in recur]
        # A ticket, receipt, menu or screenshot; not when someone who recurs is in it (a child holding a drawing)
        doc = not mine and (max(Z[i, TAGS.index(x)] for x in DOCS) > 2.0 or any(x in r["labels"] for x in ("Document", "Screenshot", "Receipt")))
        area = max([(f["box"]["x2"] - f["box"]["x1"]) * (f["box"]["y2"] - f["box"]["y1"]) / (w * h) for f in mine] + [0])
        sig = {"aesthetic": aesthetic[i], "f": len(r["faces"])}
        if apple[i] is not None:
            sig["apple"] = apple[i]
        if r["favourite"]:
            sig["favourite"] = True
        if r["src"] in seen:
            sig.update({k: seen[r["src"]][k] for k in ("f", "people", "face", "at") if k in seen[r["src"]]})
            mine = []
        elif mine:
            sig["people"] = sorted({f["pid"] for f in mine})
            sig["face"] = round(area, 4)
            # Where each person's (biggest) face is, in percent of the photo: x, y, width, height (as Find faces)
            at = {}
            for f in sorted(mine, key=lambda f: (f["box"]["x2"] - f["box"]["x1"]) * (f["box"]["y2"] - f["box"]["y1"])):
                b = f["box"]
                at[f["pid"]] = [round(100 * b["x1"] / w, 1), round(100 * b["y1"] / h, 1), round(100 * (b["x2"] - b["x1"]) / w, 1), round(100 * (b["y2"] - b["y1"]) / h, 1)]
            sig["at"] = at
        if doc:
            sig["doc"] = True
        if tags:
            sig["tags"] = tags
        out[r["src"]] = sig
        # The clearest, biggest face of each person, for Edit trip to show who is who
        for f in mine:
            size = (f["box"]["x2"] - f["box"]["x1"]) * f["score"]
            if size > crops.get(f["pid"], (0, None))[0]:
                crops[f["pid"]] = (size, f)
    for src, v in (live.get("photos") or {}).items():
        out.setdefault(src, v)  # photos this run couldn't read keep what they had
    people.save()
    # Who is in the trip, from the photos as they now stand; anything already said about someone (a name, a face) stays
    final = {}
    for src, sig in out.items():
        for pid in sig.get("people") or []:
            final[pid] = final.get(pid, 0) + 1
    before = {x["id"]: x for x in live.get("people") or [] if isinstance(x, dict) and x.get("id")}
    # A burst of near-identical shots (a kiss, cheek to cheek) can make a "person" of one odd face: someone new must
    # turn up at two moments at least half an hour apart.
    taken = {p["src"]: p.get("taken") or "" for p in photos}

    def moments(pid):
        ts = sorted(t for src, sig in out.items() if pid in (sig.get("people") or []) and (t := taken.get(src)))
        try:
            ts = [datetime.fromisoformat(t[:16]) for t in ts]
        except ValueError:
            return 2
        return 1 + sum((b - a).total_seconds() > 1800 for a, b in zip(ts, ts[1:])) if ts else 2

    listed = []
    for pid, n in sorted(final.items(), key=lambda x: -x[1]):
        if pid not in before and pid not in people.names and (n < MIN_FACES or moments(pid) < 2):
            continue
        x = {**before.get(pid, {}), "id": pid, "photos": n}
        if pid in people.names and "name" not in x:
            x["name"] = people.names[pid]
        listed.append(x)
    keep = {x["id"] for x in listed}
    for src, sig in out.items():
        if src not in seen and sig.get("people") and not set(sig["people"]) <= keep:
            sig["people"] = [q for q in sig["people"] if q in keep]
            if "at" in sig:
                sig["at"] = {q: v for q, v in sig["at"].items() if q in keep}
            if not sig["people"]:
                del sig["people"]
                sig.pop("face", None)
                sig.pop("at", None)
    crops = {pid: c for pid, c in crops.items() if pid not in before and pid in keep}  # never replace a face picture already chosen
    recur = {x["id"] for x in listed}
    sigs = {"format": "hawalius-signals", "model": FACE_MODEL, "made": datetime.now().astimezone().isoformat(timespec="seconds"),
            "people": listed, "photos": out}
    if live.get("faces"):
        sigs["faces"] = live["faces"]
    local = os.path.join(args.data, f"{trip_id}.signals.json")
    with open(local, "w") as fh:
        json.dump(sigs, fh)
    matched = sum(1 for r in rows if r["apple"] is not None)
    print(f"  {len(out)} photos, {matched} with Apple's score, {len(recur)} people, {sum('doc' in s for s in out.values())} documents, {time.time() - t0:.0f} s. Saved to {local}")
    if args.dry_run:
        return
    for pid, (_, f) in crops.items():
        r2_put(args, f"signals/{trip_id}/people/{pid}.jpg", f["crop"], "image/jpeg")
    r2_put(args, f"signals/{trip_id}.json", json.dumps(sigs).encode(), "application/json")
    print(f"  uploaded signals/{trip_id}.json and {len(crops)} faces")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("trips", nargs="+", help="trip ids, as in the site's addresses")
    ap.add_argument("--ml", default="http://127.0.0.1:3003", help="Immich machine-learning server (the image model)")
    ap.add_argument("--data", default=os.path.expanduser("~/.hawalius-faces"), help="where faces are remembered (private)")
    ap.add_argument("--library", help="Photos library (default: the system library)")
    ap.add_argument("--server", action="store_true", help="read and write your own server's storage (.env) instead of Cloudflare R2")
    ap.add_argument("--dry-run", action="store_true", help="work it out and save it in --data, but upload nothing")
    ap.add_argument("--fresh", action="store_true", help="look at every photo again instead of using what was found last time")
    args = ap.parse_args()
    ml = ML(args.ml)
    faces_in = Faces(args.data)
    text = {"tags": unit([ml.text(f"a photo of {t}") for t in TAGS]), "quality": unit([ml.text(x) for x in GOOD + BAD])}
    db = osxphotos.PhotosDB(dbfile=args.library) if args.library else osxphotos.PhotosDB()
    idx = library_index(db)
    people = People(args.data)
    for t in args.trips:
        if not re.fullmatch(r"[a-z0-9-]{1,80}", t):
            sys.exit(f"{t} isn't a trip id")
    # New people are numbered after every id already on the site (Find faces in the app makes them too), so pass every
    # trip that has people even when only some need doing.
    for t in args.trips:
        for key in (f"signals/{t}.json", f"signals/{t}/edits.json"):
            try:
                txt = r2_get(args, key).decode()
            except Exception:
                continue
            people.floor = max([people.floor] + [int(n) for n in re.findall(r'"p(\d+)"', txt)])
    for t in args.trips:
        run(args, t, db, idx, ml, faces_in, text, people)


if __name__ == "__main__":
    main()
