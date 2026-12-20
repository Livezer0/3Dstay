"""Pick the clearest Mapillary street photos of each building, using every building outline in the model.

    export MAPILLARY_TOKEN='MLY|...'          # your Mapillary client token (never commit it)
    python3 scripts/find_street_photos.py makati                 # towers without a photo style
    python3 scripts/find_street_photos.py makati --scope towers --per 5
    python3 scripts/find_street_photos.py makati --codes T010,T044

For each building it looks at all Mapillary photos around it and keeps the ones where
  - the camera is 12 m to ~2x the building's height away (tall towers need distance to fit in the frame),
  - the building is inside the camera's view (normal photos: within 35 degrees of where the camera points;
    360 photos: any direction, cropped toward the building and tilted up),
  - the line of sight is clear: no other building at least half as tall stands between the camera and the
    building's facade (checked against every OpenStreetMap outline in public/models/<district>.buildings.json),
then keeps the best few from different drives and different sides, newest first.

Writes street_photos/<district>/T001 Name.jpg, T001b ..., _photos_report.csv (licence and author of every
photo: Mapillary, CC BY-SA 4.0) and street_photos/<district>_street_photos.zip to upload.
360 photos need Pillow (pip install pillow); without it they are skipped.
"""
import argparse
import csv
import io
import json
import math
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile

try:
    from PIL import Image
except ImportError:  # 360 photos need Pillow to crop
    Image = None

API = os.environ.get("MAPILLARY_API", "https://graph.mapillary.com/images")
LAT0, LON0 = 14.5547, 121.0244
MLAT, MLNG = 110540.0, 111320.0 * math.cos(math.radians(LAT0))
FOV = 35.0            # half the horizontal view of a dashcam / phone, degrees
CELL = 50.0           # grid size for the outline index, metres
FIELDS = ("id,thumb_1024_url,thumb_2048_url,computed_geometry,geometry,computed_compass_angle,compass_angle,"
          "captured_at,is_pano,creator,sequence,quality_score")


def get(url, token=None, tries=5):
    headers = {"User-Agent": "Manila3DStays-street-photos/1.0"}
    if token:
        headers["Authorization"] = "OAuth " + token
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=60) as r:
                return r.read()
        except urllib.error.HTTPError as ex:
            if ex.code in (401, 403):
                sys.exit("Mapillary refused the token (HTTP %d). Check MAPILLARY_TOKEN is your client token (MLY|...)." % ex.code)
            if ex.code not in (429, 500, 502, 503, 504) or i == tries - 1:
                print("   skipped (HTTP %d)" % ex.code)
                return None
        except (urllib.error.URLError, TimeoutError) as ex:
            if i == tries - 1:
                print("   skipped (%s)" % ex)
                return None
        time.sleep(5 * (i + 1))


def to_local(lat, lon):
    return ((lon - LON0) * MLNG, (lat - LAT0) * MLAT)


def to_latlon(x, y):
    return (LAT0 + y / MLAT, LON0 + x / MLNG)


def bearing(ax, ay, bx, by):
    return math.degrees(math.atan2(bx - ax, by - ay)) % 360


def ang(a, b):
    return (a - b + 180) % 360 - 180


def seg_cross(p, q, a, b):
    def orient(u, v, w):
        return (v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0])
    d1, d2, d3, d4 = orient(p, q, a), orient(p, q, b), orient(a, b, p), orient(a, b, q)
    return (d1 > 0) != (d2 > 0) and (d3 > 0) != (d4 > 0)


def seg_point_dist(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy or 1)))
    return math.hypot(px - ax - t * dx, py - ay - t * dy)


class City:
    def __init__(self, buildings):
        self.polys, self.grid = [], {}
        for b in buildings:
            p = b["p"]
            ring = [(p[i], -p[i + 1]) for i in range(0, len(p), 2)]  # model x, z -> east, north
            xs, ys = [q[0] for q in ring], [q[1] for q in ring]
            i = len(self.polys)
            self.polys.append({"id": b["id"], "h": b["h"], "ring": ring, "bb": (min(xs), min(ys), max(xs), max(ys))})
            for cx in range(int(min(xs) // CELL), int(max(xs) // CELL) + 1):
                for cy in range(int(min(ys) // CELL), int(max(ys) // CELL) + 1):
                    self.grid.setdefault((cx, cy), []).append(i)

    def blocked(self, c, p, skip, min_h):
        """True when another building at least min_h tall crosses the sight line from camera c to point p."""
        x0, x1, y0, y1 = min(c[0], p[0]), max(c[0], p[0]), min(c[1], p[1]), max(c[1], p[1])
        seen = set()
        for cx in range(int(x0 // CELL), int(x1 // CELL) + 1):
            for cy in range(int(y0 // CELL), int(y1 // CELL) + 1):
                for i in self.grid.get((cx, cy), ()):
                    if i in seen or i == skip:
                        continue
                    seen.add(i)
                    q = self.polys[i]
                    if q["h"] < min_h:
                        continue
                    bb = q["bb"]
                    if bb[2] < x0 or bb[0] > x1 or bb[3] < y0 or bb[1] > y1:
                        continue
                    r = q["ring"]
                    if any(seg_cross(c, p, r[k], r[(k + 1) % len(r)]) for k in range(len(r))):
                        return True
        return False


def facade_points(ring):
    """Corners and edge midpoints, each with the outward direction of its wall (for back-face culling)."""
    n = len(ring)
    area2 = sum(ring[k][0] * ring[(k + 1) % n][1] - ring[(k + 1) % n][0] * ring[k][1] for k in range(n))
    pts = []
    for k in range(n):
        a, b = ring[k], ring[(k + 1) % n]
        ex, ey = b[0] - a[0], b[1] - a[1]
        ln = math.hypot(ex, ey)
        if ln < 2:
            continue
        nx, ny = (ey / ln, -ex / ln) if area2 > 0 else (-ey / ln, ex / ln)  # outward normal
        for t in ((0.2, 0.5, 0.8) if ln > 25 else (0.5,)):
            pts.append((a[0] + ex * t + nx * 0.3, a[1] + ey * t + ny * 0.3, nx, ny))
    return pts


def judge(img, target, city, idx, h):
    """Score one photo for one building, or None when the building can't be seen in it."""
    g = (img.get("computed_geometry") or img.get("geometry") or {}).get("coordinates")
    heading = img.get("computed_compass_angle", img.get("compass_angle"))
    if not g or heading is None:
        return None
    c = to_local(g[1], g[0])
    ring = target["ring"]
    d = min(seg_point_dist(c[0], c[1], *ring[k], *ring[(k + 1) % len(ring)]) for k in range(len(ring)))
    far = max(120.0, min(2.2 * h, 320.0))
    if d < 12 or d > far:
        return None
    pano = bool(img.get("is_pano"))
    if pano and Image is None:
        return None
    min_h = max(4.0, 0.5 * h)  # a two-storey shop in front of a tower still leaves the tower in view
    seen = []
    for px, py, nx, ny in facade_points(ring):
        if (c[0] - px) * nx + (c[1] - py) * ny <= 0:  # wall faces away from the camera
            continue
        b = bearing(c[0], c[1], px, py)
        if not pano and abs(ang(b, heading)) > FOV:
            continue
        if not city.blocked(c, (px, py), idx, min_h):
            seen.append(b)
    if len(seen) < 2:
        return None
    mean = math.degrees(math.atan2(sum(math.sin(math.radians(b)) for b in seen), sum(math.cos(math.radians(b)) for b in seen))) % 360
    off = 0.0 if pano else abs(ang(mean, heading))
    ideal = max(30.0, min(0.7 * h, 150.0))
    age = max(0.0, (time.time() * 1000 - (img.get("captured_at") or 0)) / 3.15e10)
    score = (off * 0.8 + abs(d - ideal) / 4 + min(age, 10) * 3 - len(seen) * 4
             - (img.get("quality_score") or 0) * 10 - (8 if pano else 0))
    return {"img": img, "score": score, "d": d, "off": off, "look": mean, "pano": pano, "heading": heading,
            "seq": img.get("sequence"), "seen": len(seen)}


def pano_crop(data, look, heading):
    """Cut the part of an equirectangular 360 photo that looks toward the building, tilted up for towers."""
    im = Image.open(io.BytesIO(data)).convert("RGB")
    w, h = im.size
    cx = (0.5 + ang(look, heading) / 360.0) * w
    half = w * 50 / 360  # 100 degrees wide
    top, bottom = int(h * (0.5 - 60 / 180)), int(h * (0.5 + 15 / 180))  # 60 degrees up to 15 down
    x0, x1 = int(cx - half), int(cx + half)
    if x0 < 0 or x1 > w:  # wraps around the seam
        im2 = Image.new("RGB", (w * 2, h))
        im2.paste(im, (0, 0))
        im2.paste(im, (w, 0))
        im, x0, x1 = im2, x0 % w, x0 % w + (x1 - x0)
    out = io.BytesIO()
    im.crop((x0, top, x1, bottom)).save(out, "JPEG", quality=88)
    return out.getvalue()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("district", nargs="?", default="makati")
    ap.add_argument("--scope", choices=("need", "towers", "named"), default="need",
                    help="need: towers without a photo style (default); towers: all towers; named: every named building")
    ap.add_argument("--codes", help="comma-separated codes from the checklist, e.g. T010,T044")
    ap.add_argument("--per", type=int, default=4, help="photos per building (default 4)")
    ap.add_argument("--out", default="street_photos")
    a = ap.parse_args()
    token = os.environ.get("MAPILLARY_TOKEN", "").strip()
    if not token and "MAPILLARY_API" not in os.environ:
        sys.exit("Set your Mapillary client token first:  export MAPILLARY_TOKEN='MLY|...'")

    D = a.district
    bs = json.load(open(f"public/models/{D}.buildings.json"))["buildings"]
    city = City(bs)
    by_id = {q["id"]: i for i, q in enumerate(city.polys)}
    styled = json.load(open(f"scripts/blender/styles/{D}.json"))["buildings"] if os.path.exists(f"scripts/blender/styles/{D}.json") else {}
    rows = list(csv.DictReader(open(f"docs/buildings/{D}-all-buildings.csv", encoding="utf-8-sig")))
    if a.codes:
        want = {c.strip().upper() for c in a.codes.split(",")}
        rows = [r for r in rows if r["code"] in want]
    elif a.scope == "need":
        rows = [r for r in rows if r["code"].startswith("T") and r["osm_id"] not in styled]
    elif a.scope == "towers":
        rows = [r for r in rows if r["code"].startswith("T")]
    else:
        rows = [r for r in rows if r["code"][0] in "TL"]
    if not rows:
        sys.exit("No buildings match. Run python3 scripts/photo_checklist.py %s first if the list is old." % D)

    out_dir = os.path.join(a.out, D)
    os.makedirs(out_dir, exist_ok=True)
    report = [["Code", "Name", "OSM_id", "Slot", "Saved_File", "Photo", "Photo_Page", "License", "Author",
               "Found_by", "Note"]]
    found = 0
    print(f"{len(rows)} buildings; {'360 photos on' if Image else '360 photos off (pip install pillow to use them)'}")
    for n, r in enumerate(rows, 1):
        idx = by_id.get(r["osm_id"])
        if idx is None:
            print(f"{r['code']} {r['name']}: not in the model, skipped")
            continue
        t = city.polys[idx]
        h = float(r["height_m"] or t["h"])
        xs, ys = [q[0] for q in t["ring"]], [q[1] for q in t["ring"]]
        reach = max(120.0, min(2.2 * h, 320.0)) + 10
        s_lat, w_lon = to_latlon(min(xs) - reach, min(ys) - reach)
        n_lat, e_lon = to_latlon(max(xs) + reach, max(ys) + reach)
        q = urllib.parse.urlencode({"fields": FIELDS, "limit": 2000,
                                    "bbox": f"{w_lon:.6f},{s_lat:.6f},{e_lon:.6f},{n_lat:.6f}"})
        raw = get(f"{API}?{q}", token)
        imgs = json.loads(raw).get("data", []) if raw else []
        scored = [s for s in (judge(i, t, city, idx, h) for i in imgs) if s]
        scored.sort(key=lambda s: s["score"])
        picks, seqs, sides = [], set(), []
        for s in scored:  # one per drive, and from different sides of the building
            if s["seq"] in seqs or any(abs(ang(s["look"], x)) < 30 for x in sides):
                continue
            seqs.add(s["seq"])
            sides.append(s["look"])
            picks.append(s)
            if len(picks) >= a.per:
                break
        saved = 0
        for s in picks:
            im = s["img"]
            url = im.get("thumb_2048_url") if s["pano"] else (im.get("thumb_1024_url") or im.get("thumb_2048_url"))
            data = get(url) if url else None
            if not data:
                continue
            if s["pano"]:
                try:
                    data = pano_crop(data, s["look"], s["heading"])
                except OSError:
                    continue
            letter = "" if saved == 0 else "bcdefghijklmnopqrstuvwxyz"[saved - 1]
            name = re.sub(r'[\\/:*?"<>|]', "", r["name"])[:60]
            fn = f"{r['code']}{letter} {name}.jpg"
            with open(os.path.join(out_dir, fn), "wb") as f:
                f.write(data)
            when = time.strftime("%Y-%m-%d", time.gmtime((im.get("captured_at") or 0) / 1000))
            how = (f"Mapillary {'360, cropped' if s['pano'] else 'photo'}, {round(s['d'])} m, "
                   f"{'' if s['pano'] else str(round(s['off'])) + ' deg off-centre, '}{s['seen']} facade points in clear view, {when}")
            report.append([r["code"], r["name"], r["osm_id"], saved + 1, f"photos/{fn}", f"Mapillary image {im['id']}",
                           f"https://www.mapillary.com/app/?pKey={im['id']}", "CC BY-SA 4.0",
                           (im.get("creator") or {}).get("username", ""), how, ""])
            saved += 1
        found += saved > 0
        print(f"[{n}/{len(rows)}] {r['code']} {r['name'][:34]}: {len(imgs)} nearby, {len(scored)} with a clear view, saved {saved}")
        time.sleep(0.3)
    with open(os.path.join(out_dir, "_photos_report.csv"), "w", newline="", encoding="utf-8-sig") as f:
        csv.writer(f).writerows(report)
    zpath = os.path.join(a.out, f"{D}_street_photos.zip")
    with zipfile.ZipFile(zpath, "w", zipfile.ZIP_STORED) as z:
        for fn in sorted(os.listdir(out_dir)):
            z.write(os.path.join(out_dir, fn), "photos/" + fn)
    print(f"\nDone: {found} of {len(rows)} buildings have photos, {len(report) - 1} photos.")
    print(f"Upload this file to Claude: {zpath}")


if __name__ == "__main__":
    main()
