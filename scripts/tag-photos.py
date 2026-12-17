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

The image model and faces are Immich's machine-learning server (SigLIP 2 and InsightFace's buffalo_l), run locally
in Docker. buffalo_l is free for non-commercial use only. Start it once (it downloads about 2.6 GB of models):

  docker run -d --name hawalius-ml -p 127.0.0.1:3003:3003 -v hawalius-ml-cache:/cache \\
    ghcr.io/immich-app/immich-machine-learning:release

Then, on Cloudflare with your wrangler login (npx wrangler login, and CLOUDFLARE_ACCOUNT_ID if it sees several
accounts), or with --server to use your own server's storage (the folder or S3 store in .env, as npm start uses):

  python3 -m venv .venv && .venv/bin/pip install osxphotos numpy requests pillow pillow-heif scikit-learn
  .venv/bin/python scripts/tag-photos.py highlands-2024 another-trip
  .venv/bin/python scripts/tag-photos.py highlands-2024 --dry-run    # works it all out, uploads nothing

Faces are remembered in --data (default ~/.hawalius-faces, outside the repository, never committed): the face
embeddings, so the same person keeps the same id on every trip. Delete that folder to forget them. The Photos library
is only read. About 7 photos a second on an M-series Mac.
"""
import argparse, io, json, math, os, re, subprocess, sys, tempfile, time
from datetime import datetime

try:
    import numpy as np, requests, osxphotos
    from PIL import Image, ImageOps
    from sklearn.cluster import DBSCAN
except ImportError as e:
    sys.exit(f"Needs {e.name}: .venv/bin/pip install osxphotos numpy requests pillow pillow-heif scikit-learn")
try:
    from pillow_heif import register_heif_opener
    register_heif_opener()
except ImportError:
    pass

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CLIP = "ViT-B-16-SigLIP2__webli"
FACES = "buffalo_l"
SAME_PERSON = 0.5   # cosine distance between two faces of one person (Immich's default)
MIN_FACES = 3       # faces before a group becomes a person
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
    r = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True)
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
        entries = {"clip": {"visual": {"modelName": CLIP}}, "facial-recognition": {"detection": {"modelName": FACES, "options": {"minScore": 0.7}}, "recognition": {"modelName": FACES}}}
        r = requests.post(self.url + "/predict", data={"entries": json.dumps(entries)}, files={"image": ("p.jpg", b.getvalue())}, timeout=120).json()
        faces = [dict(box=f["boundingBox"], score=f["score"], emb=parse(f["embedding"])) for f in r.get("facial-recognition", [])]
        return parse(r["clip"]), faces

    def text(self, s):
        r = requests.post(self.url + "/predict", data={"entries": json.dumps({"clip": {"textual": {"modelName": CLIP}}}), "text": s}, timeout=60).json()
        return parse(r["clip"])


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
        if os.path.exists(self.file):
            z = np.load(self.file, allow_pickle=False)
            self.emb, self.who = z["emb"], list(z["who"])
        else:
            self.emb, self.who = np.zeros((0, 512), np.float32), []

    def save(self):
        np.savez(self.file, emb=self.emb, who=np.array(self.who, dtype="U16"))

    def assign(self, embs):
        """Person id (or "") for each new face; new people are made from faces that group together."""
        embs = unit(embs)
        if not len(embs):
            return []
        ids = [""] * len(embs)
        known = [i for i, w in enumerate(self.who) if w]
        if known:
            ref = unit(self.emb[known])
            sims = embs @ ref.T
            for i in range(len(embs)):
                j = int(sims[i].argmax())
                if 1 - sims[i, j] < SAME_PERSON:
                    ids[i] = self.who[known[j]]
        # The rest, with every face nobody has been given yet, may make new people
        loose = [i for i, w in enumerate(self.who) if not w]
        rest = [i for i in range(len(embs)) if not ids[i]]
        pool = np.concatenate([self.emb[loose], embs[rest]])
        if len(pool) >= MIN_FACES:
            labels = DBSCAN(eps=SAME_PERSON, min_samples=MIN_FACES, metric="cosine").fit(pool).labels_
            n = 1 + max([int(w[1:]) for w in self.who if w] + [0])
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


def run(args, trip_id, db, idx, ml, text, people):
    t0 = time.time()
    rec = json.loads(r2_get(args, f"trips/{trip_id}.json"))
    photos = photos_of(rec)
    print(f"{trip_id}: {len(photos)} photos")
    rows, crops = [], {}
    for n, photo in enumerate(photos):
        lp = match(idx, photo)
        try:
            img = picture(args, lp, photo)
        except Exception as e:
            print(f"  skipped {photo['src']}: {e}")
            continue
        clip, faces = ml.image(img)
        score = getattr(lp, "score", None) if lp is not None else None
        rows.append(dict(src=photo["src"], img_size=img.size, clip=clip, faces=faces,
                         apple=(score.overall if score and score.overall else None), favourite=bool(lp is not None and lp.favorite),
                         labels=list(lp.labels) if lp is not None else []))
        for f in faces:  # a small crop of each face, in case it becomes the face that shows who someone is
            b = f["box"]
            pad = 0.3 * (b["x2"] - b["x1"])
            f["crop"] = img.crop((max(0, b["x1"] - pad), max(0, b["y1"] - pad), b["x2"] + pad, b["y2"] + pad))
            f["crop"].thumbnail((160, 160))
        if (n + 1) % 100 == 0:
            print(f"  {n + 1} of {len(photos)}, {time.time() - t0:.0f} s")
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
    ids = people.assign([f["emb"] for _, f in all_faces]) if all_faces else []
    count = {}
    for (i, f), pid in zip(all_faces, ids):
        f["pid"] = pid
        if pid:
            count.setdefault(pid, set()).add(i)
    recur = {pid for pid, s in count.items() if len(s) >= max(MIN_FACES, math.ceil(0.01 * len(rows)))}
    out = {}
    for i, r in enumerate(rows):
        order = np.argsort(-S[i])
        tags = [TAGS[j].split(" ", 1)[1] if TAGS[j].split(" ", 1)[0] in ("a", "an", "the") else TAGS[j] for j in order[:6] if Z[i, j] > 1.0][:4]
        w, h = r["img_size"]
        mine = [f for f in r["faces"] if f.get("pid") in recur]
        # A ticket, receipt, menu or screenshot; not when someone who recurs is in it (a child holding a drawing)
        doc = not mine and (max(Z[i, TAGS.index(x)] for x in DOCS) > 2.0 or any(x in r["labels"] for x in ("Document", "Screenshot", "Receipt")))
        area = max([(f["box"]["x2"] - f["box"]["x1"]) * (f["box"]["y2"] - f["box"]["y1"]) / (w * h) for f in mine] + [0])
        sig = {"aesthetic": aesthetic[i]}
        if apple[i] is not None:
            sig["apple"] = apple[i]
        if r["favourite"]:
            sig["favourite"] = True
        if mine:
            sig["people"] = sorted({f["pid"] for f in mine})
            sig["face"] = round(area, 4)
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
    people.save()
    sigs = {"format": "hawalius-signals", "made": datetime.now().astimezone().isoformat(timespec="seconds"),
            "people": sorted([{"id": p, "photos": len(count[p])} for p in recur], key=lambda x: -x["photos"]), "photos": out}
    local = os.path.join(args.data, f"{trip_id}.signals.json")
    with open(local, "w") as fh:
        json.dump(sigs, fh)
    matched = sum(1 for r in rows if r["apple"] is not None)
    print(f"  {len(out)} photos, {matched} with Apple's score, {len(recur)} people, {sum('doc' in s for s in out.values())} documents, {time.time() - t0:.0f} s. Saved to {local}")
    if args.dry_run:
        return
    for pid, (_, f) in crops.items():
        jpg = io.BytesIO()
        f["crop"].save(jpg, "JPEG", quality=85)
        r2_put(args, f"signals/{trip_id}/people/{pid}.jpg", jpg.getvalue(), "image/jpeg")
    r2_put(args, f"signals/{trip_id}.json", json.dumps(sigs).encode(), "application/json")
    print(f"  uploaded signals/{trip_id}.json and {len(crops)} faces")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("trips", nargs="+", help="trip ids, as in the site's addresses")
    ap.add_argument("--ml", default="http://127.0.0.1:3003", help="Immich machine-learning server")
    ap.add_argument("--data", default=os.path.expanduser("~/.hawalius-faces"), help="where faces are remembered (private)")
    ap.add_argument("--library", help="Photos library (default: the system library)")
    ap.add_argument("--server", action="store_true", help="read and write your own server's storage (.env) instead of Cloudflare R2")
    ap.add_argument("--dry-run", action="store_true", help="work it out and save it in --data, but upload nothing")
    args = ap.parse_args()
    ml = ML(args.ml)
    text = {"tags": unit([ml.text(f"a photo of {t}") for t in TAGS]), "quality": unit([ml.text(x) for x in GOOD + BAD])}
    db = osxphotos.PhotosDB(dbfile=args.library) if args.library else osxphotos.PhotosDB()
    idx = library_index(db)
    people = People(args.data)
    for t in args.trips:
        if not re.fullmatch(r"[a-z0-9-]{1,80}", t):
            sys.exit(f"{t} isn't a trip id")
        run(args, t, db, idx, ml, text, people)


if __name__ == "__main__":
    main()
