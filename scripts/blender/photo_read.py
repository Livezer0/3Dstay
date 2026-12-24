#!/usr/bin/env python3
"""Reads roof colours, and cuts out every tower, from a drone photo whose camera is known.

The camera comes from a few buildings you recognise (`cams.json`), then `fit` lays all building outlines on the
photo's own edges until they match. After that every pixel belongs to a known building, so the colours of
hundreds of roofs can be measured at once. Needs numpy, scipy, opencv and Pillow.

    photo_read.py fit    photo.jpg name cams.json districts      camera from points: {"name": {"start": [east, north,
                         height above sea, heading, horizon row], "points": [[building id or [x, z], up, px, py], ...]}}
    photo_read.py check  photo.jpg name cams.json districts out.jpg    the outlines drawn over the photo
    photo_read.py roofs  photo.jpg name cams.json districts roofs.json adds the roof colours it can see
    photo_read.py towers photo.jpg name cams.json districts outdir     one picture per building that needs a design

`districts` is a list with commas. Never commit the photos; roofs.json (colours by OpenStreetMap id) goes into
scripts/blender/measured-roofs.json.
"""
import gzip
import json
import math
import os
import sys

import cv2
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, "..", "..")
sys.path.insert(0, HERE)
from photo_camera import project  # noqa: E402

FOCAL = 0.6574  # of the picture's width: the 24 mm lens of the drone in the NCR photo set


class Ground:
    """public/geo/elevation.bin, as in lib/elevation.ts."""

    def __init__(self):
        raw = gzip.open(os.path.join(ROOT, "public/geo/elevation.bin")).read()
        nx, ny, west, north, step = np.frombuffer(raw, "<i4", 5, 4)
        d = np.frombuffer(raw, "<i2", nx * ny, 24).reshape(ny, nx).astype(np.int64)
        first = np.cumsum(d[:, 0])
        d = d.copy()
        d[:, 0] = first
        self.h = np.cumsum(d, 1) / 10
        self.x0, self.z0, self.step = west / 10, -north / 10, step / 10

    def at(self, x, z):
        j, i = int((z - self.z0) / self.step), int((x - self.x0) / self.step)
        return float(self.h[max(0, min(j, self.h.shape[0] - 1)), max(0, min(i, self.h.shape[1] - 1))])


def load(districts, ground):
    out = {}
    for d in districts.split(","):
        path = os.path.join(HERE, "shapes", f"{d}.json")
        shapes = json.load(open(path)) if os.path.exists(path) else {}
        for b in json.load(open(os.path.join(ROOT, f"public/models/{d}.buildings.json")))["buildings"]:
            if b["id"] in out or len(b["p"]) < 6:
                continue
            p = np.array(b["p"], float).reshape(-1, 2)
            foot = ground.at(*p.mean(0))
            out[b["id"]] = one = {"id": b["id"], "ring": np.c_[p[:, 0], -p[:, 1]], "foot": foot, "h": b["h"], "seen": b.get("seen"), "n": b.get("n", ""), "d": d}
            if b["id"] in shapes:  # podium, tower and setbacks: [outline, bottom, top] each
                one["blocks"] = [(np.array(q).reshape(-1, 2) * [1, -1], low, top) for low, top, *q in shapes[b["id"]]]
    return out


def blocks(b):
    """What the building is made of, lowest first: (outline, bottom, top) over its foot."""
    return b.get("blocks") or [(b["ring"], 0.0, b["h"])]


def near(found, cam, far):
    keep = []
    for b in found.values():
        c = b["ring"].mean(0)
        v = c - cam[:2]
        dist = math.hypot(*v)
        if dist < far and v @ [math.sin(cam[3]), math.cos(cam[3])] > 0.35 * dist:
            keep.append((dist, b))
    keep.sort(key=lambda t: -t[0])
    return keep


def whose(size, cam, found, far=2600):
    """For every pixel the building it shows: index * 2 for a wall, + 1 for a roof; -1 for none."""
    img = np.full((size[1], size[0]), -1, np.int32)
    order = near(found, cam, far)
    for k, (_, b) in enumerate(order):
        for r, low, top in sorted(blocks(b), key=lambda t: (t[1], -math.dist(t[0].mean(0), cam[:2]))):
            n = len(r)
            lo = project(cam, size, np.c_[r, np.full(n, b["foot"] + low)])
            hi = project(cam, size, np.c_[r, np.full(n, b["foot"] + top)])
            if (lo[:, 2] < 15).any():
                continue
            if hi[:, 0].max() < 0 or hi[:, 0].min() > size[0] or hi[:, 1].min() > size[1]:
                continue
            lo, hi = np.round(lo[:, :2]).astype(np.int32), np.round(hi[:, :2]).astype(np.int32)
            for i in range(n):
                j = (i + 1) % n
                cv2.fillConvexPoly(img, np.array([lo[i], lo[j], hi[j], hi[i]]), k * 2)
            if cam[2] > b["foot"] + top:
                cv2.fillPoly(img, [hi], k * 2 + 1)
    return img, [b for _, b in order]


def edge_maps(photo, most):
    """How far each pixel is from an edge, for 6 directions apart, so that a roof line only counts edges that run its way."""
    grey = cv2.GaussianBlur(cv2.cvtColor(photo, cv2.COLOR_RGB2GRAY), (0, 0), 1.2)
    gx, gy = cv2.Sobel(grey, cv2.CV_32F, 1, 0), cv2.Sobel(grey, cv2.CV_32F, 0, 1)
    edges = cv2.Canny(grey, 40, 110)
    turn = np.arctan2(gy, gx) % math.pi
    far = []
    for k in range(6):
        off = np.abs((turn - (k + 0.5) * math.pi / 6 + math.pi / 2) % math.pi - math.pi / 2)
        far.append(np.minimum(cv2.distanceTransform(255 - edges * (off < math.pi / 6).astype(np.uint8), cv2.DIST_L2, 3), most))
    return np.stack(far)


def settle(photo, size, cam, found):
    """Moves each low roof up or down to where the photo shows its outline: the map only guesses their heights."""
    far = edge_maps(photo, 8)
    img, order = whose(size, cam, found, 2000)
    count = np.bincount(img[img >= 0] // 2, minlength=len(order))
    moved = 0
    for k, b in enumerate(order):
        if count[k] < 50 or b["h"] > 30 or "blocks" in b:
            continue
        r = b["ring"]
        s = []
        for i in range(len(r)):
            a, c = r[i], r[(i + 1) % len(r)]
            m = max(2, int(np.hypot(*(c - a)) / 1.2))
            s.append(np.c_[a + (c - a) * np.linspace(0, 1, m)[:, None], np.repeat([c - a], m, 0)])
        s = np.concatenate(s)
        tries = np.arange(3, max(16, b["h"] * 1.5), 0.5)
        costs = []
        for h in tries:
            up = np.full(len(s), b["foot"] + h)
            q = project(cam, size, np.c_[s[:, :2], up])
            d = project(cam, size, np.c_[s[:, :2] + s[:, 2:] * 0.05, up])[:, :2] - q[:, :2]
            way = (np.arctan2(d[:, 1], d[:, 0]) + math.pi / 2) % math.pi
            x, y = np.round(q[:, 0]).astype(int), np.round(q[:, 1]).astype(int)
            ok = (x >= 0) & (y >= 0) & (x < size[0]) & (y < size[1])
            c = np.full(len(s), 8.0)
            c[ok] = far[np.minimum((way[ok] / (math.pi / 6)).astype(int), 5), y[ok], x[ok]]
            costs.append(np.sort(c)[: int(len(c) * 0.75) + 1].mean())  # a quarter may be hidden
        costs = np.array(costs) + 0.03 * np.abs(tries - b["h"])
        now = np.interp(b["h"], tries, costs)
        if costs.min() < now - 0.5:
            b["h"] = float(tries[costs.argmin()])
            moved += 1
    print(f"{moved} of {(count >= 50).sum()} roofs moved to their outline")


def skyline(photo):
    """The row in every 4th column where the sky ends: clouds are soft, buildings and hills are not."""
    small = cv2.cvtColor(photo, cv2.COLOR_RGB2GRAY).astype(np.float32)
    small = cv2.GaussianBlur(small, (0, 0), 0.8)
    fine = np.hypot(cv2.Sobel(small, cv2.CV_32F, 1, 0, ksize=3), cv2.Sobel(small, cv2.CV_32F, 0, 1, ksize=3))
    busy = cv2.boxFilter((fine > 34).astype(np.float32), -1, (5, 7)) > 0.3
    busy = busy & (cv2.boxFilter(busy.astype(np.float32), -1, (9, 41), anchor=(4, 0)) > 0.35)
    top = np.where(busy.any(0), busy.argmax(0), photo.shape[0])
    return np.array([np.median(top[i: i + 4]) for i in range(0, photo.shape[1], 4)])


def seek(photo, size, given, found):
    """Finds the camera from the skyline alone, starting from a rough place and heading."""
    from scipy.optimize import differential_evolution

    e, n, h, heading, horizon = given["start"]
    f = given.get("focal", FOCAL) * size[0]
    line = skyline(photo)
    cols = len(line)
    pitch = math.atan((size[1] / 2 - horizon) / f)
    tall = [b for b in found.values() if b["h"] >= 28]
    spots = np.array([b["ring"].mean(0) for b in tall])
    reach = np.hypot(spots[:, 0] - e, spots[:, 1] - n) < given.get("far", 7000)
    tall = [b for b, ok in zip(tall, reach) if ok]
    tops = [(r, b["foot"] + top) for b in tall for r, _, top in blocks(b)]
    pts = np.concatenate([np.c_[r, np.full(len(r), up)] for r, up in tops])
    first = np.cumsum([0] + [len(r) for r, _ in tops])[:-1]

    def drawn(c):
        q = project(c, size, pts)
        low = np.minimum.reduceat(q[:, 2], first) > 40
        x0, x1 = np.minimum.reduceat(q[:, 0], first) / 4, np.maximum.reduceat(q[:, 0], first) / 4
        y = np.minimum.reduceat(q[:, 1], first)
        ok = low & (x1 > 0) & (x0 < cols) & (x1 - x0 < cols)
        out = np.full(cols, size[1] / 2 - f * math.tan(c[4]) + 2.0)
        i = np.argsort(-y[ok])  # highest on the picture last
        for a, b, r in zip(x0[ok][i], x1[ok][i], y[ok][i]):
            a, b = max(0, int(a + 0.5)), min(cols, int(b + 1.5))
            np.minimum(out[a:b], r, out=out[a:b])
        return out

    def cost(v):
        c = [v[0], v[1], v[2], math.radians(v[3]), v[4], 0.0, f]
        d = np.abs(drawn(c) - line)
        return float(np.minimum(d, 45).mean())

    r = given.get("room", 350)
    lo, hi = given.get("heights", [max(60, h - 90), h + 90])
    turn = given.get("turn", 20)
    best = differential_evolution(cost, [(e - r, e + r), (n - r, n + r), (lo, hi), (heading - turn, heading + turn), (pitch - 0.02, pitch + 0.02)],
                                  popsize=36, maxiter=130, tol=1e-6, seed=2, mutation=(0.4, 0.9), recombination=0.8)
    v = best.x
    print(f"skyline off by {best.fun:.1f} px at {np.round(v, 3).tolist()}")
    return np.array([v[0], v[1], v[2], math.radians(v[3]), v[4], 0.0, f]), line, drawn


def fit(photo, size, given, found):
    from scipy.optimize import least_squares, minimize

    if not given.get("points"):
        c, _, _ = seek(photo, size, given, found)
        return finer(photo, size, found, np.r_[c[:6], 1.0], FOCAL * size[0])
    pts, seen = [], []
    for who, up, px, py in given["points"]:
        if isinstance(who, str):
            b = found[who]
            x, y = b["ring"].mean(0)
            z = b["foot"] + (b["h"] if up is None else up)
        else:
            x, y, z = who[0], -who[1], up
        pts.append((x, y, z))
        seen.append((px, py))
    pts, seen = np.array(pts, float), np.array(seen, float)
    e, n, h, heading, horizon = given["start"]
    f = given.get("focal", FOCAL) * size[0]
    pitch = math.atan((size[1] / 2 - horizon) / f)

    def cam(v):
        return np.array([v[0], v[1], v[2], v[3], v[4], v[5], f * v[6]])

    def miss(v):
        r = (project(cam(v), size, pts)[:, :2] - seen).ravel()
        return np.r_[r, (v[4] - pitch) * f * 0.7, v[5] * f * 0.5, (v[6] - 1) * 400]

    best = min((least_squares(miss, [e + a, n + b, h, math.radians(heading + t), pitch, 0, 1], x_scale=[50, 50, 20, 0.05, 0.05, 0.02, 0.05], loss="soft_l1", f_scale=10)
                for a in (-300, 0, 300) for b in (-300, 0, 300) for t in (-12, 12)), key=lambda s: s.cost)
    v = best.x
    off = miss(v)[: 2 * len(pts)].reshape(-1, 2)
    print("points off by", np.round(off).tolist())
    return finer(photo, size, found, v, f, min(1.0, float(np.median(np.hypot(*off.T))) / 40 + 0.1))


def finer(photo, size, found, v, f, trust=1.0):
    """Lays the outlines of the roofs on the edges in the photo. trust: how far to look, 1 = 35 m and 2.5 degrees."""
    def cam(v):
        return np.array([v[0], v[1], v[2], v[3], v[4], v[5], f * v[6]])

    far = edge_maps(photo, 22)

    def lines(v, reach, some):
        img, order = whose(size, cam(v), found, reach)
        out = []
        for k in np.unique(img[img >= 0]) // 2:
            b = order[k]
            if b["id"] not in some:
                continue
            for r, i, up in [(r, i, b["foot"] + top) for r, _, top in blocks(b) for i in range(len(r))]:
                a, c = r[i], r[(i + 1) % len(r)]
                m = max(2, int(np.hypot(*(c - a)) / 2.5))
                t = np.linspace(0, 1, m)[:, None]
                s = np.c_[a + (c - a) * t, np.full(m, up)]
                q = project(cam(v), size, s)
                x, y = q[:, 0].astype(int), q[:, 1].astype(int)
                ok = (x > 3) & (y > 3) & (x < size[0] - 4) & (y < size[1] - 4)
                if not ok.any():
                    continue
                own = np.zeros(m, bool)
                for ox, oy in ((-2, 0), (2, 0), (0, 2), (0, -2)):
                    own[ok] |= img[y[ok] + oy, x[ok] + ox] // 2 == k
                own &= ok
                if own.any():
                    out.append(np.c_[s[own], np.repeat([[*(c - a)]], own.sum(), 0)])
        return np.concatenate(out)

    def score(v, s):
        q = project(cam(v), size, s[:, :3])
        q2 = project(cam(v), size, s[:, :3] + np.c_[s[:, 3:5], np.zeros(len(s))] * 0.2)
        d = q2[:, :2] - q[:, :2]
        way = (np.arctan2(d[:, 1], d[:, 0]) + math.pi / 2) % math.pi  # the edge's gradient is square to it
        x, y = np.round(q[:, 0]).astype(int), np.round(q[:, 1]).astype(int)
        ok = (x >= 0) & (y >= 0) & (x < size[0]) & (y < size[1])
        c = np.full(len(s), 22.0)
        c[ok] = far[np.minimum((way[ok] / (math.pi / 6)).astype(int), 5), y[ok], x[ok]]
        return c.mean()

    # first a wide search on roofs of any height, then the last metres
    from scipy.optimize import differential_evolution

    near_ = far
    far = np.minimum(near_, 9)
    room = np.array([35, 35, 20, 0.045, 0.03, 0.012, 0.03])
    for go, reach in ((1.0, 1100), (0.4, 1100), (0.15, 1100)):
        s = lines(v, reach, found)
        s = s[np.random.default_rng(3).permutation(len(s))[:9000]]
        go *= trust
        start, v0 = score(v, s), v
        top = differential_evolution(lambda d: score(v0 + d * room * go, s) + 0.04 * float(np.mean(d * d)), [(-1, 1)] * 7, x0=np.zeros(7), popsize=14, maxiter=60, tol=1e-5, seed=5, polish=False)
        v = v0 + top.x * room * go
        print(f"edges: {start:.2f} -> {score(v, s):.2f} px, moved {np.round(top.x * room * go, 3).tolist()}")
    return cam(v)


def corrected(photo, img, cam, size):
    """The photo with its haze and colour cast taken out as well as possible."""
    p = (photo / 255.0) ** 2.2
    # distance over the ground for every pixel, level ground being good enough
    y, x = np.mgrid[0:size[1], 0:size[0]]
    down = np.tan(cam[4] + np.arctan((y - size[1] / 2) / cam[6]))
    dist = np.where(down > 0.01, (cam[2] - 10) / np.maximum(down, 0.01), 1e4)
    # haze: the darkest pixels get lighter with distance, towards the colour of the air
    ds, dark = [], []
    for a, b in zip((150, 300, 500, 750, 1000, 1400, 1900), (300, 500, 750, 1000, 1400, 1900, 2600)):
        m = (dist > a) & (dist <= b) & (img >= 0)
        if m.sum() > 3000:
            ds.append((a + b) / 2)
            dark.append(np.percentile(p[m], 2, axis=0))
    ds, dark = np.array(ds), np.array(dark)
    air = np.percentile(p[dist > 6000], 30, axis=0) if (dist > 6000).any() else np.array([0.6, 0.65, 0.7])
    if len(ds) >= 3:
        t = np.clip(1 - dark.mean(1) / air.mean(), 0.05, 1)
        beta = max(0.0, -np.polyfit(ds, np.log(t), 1)[0])
    else:
        beta = 0.0
    beta = min(beta, 6e-4)
    t = np.maximum(np.exp(-beta * np.minimum(dist, 4000)), 0.25)[..., None]
    clear = np.clip((p - air * (1 - t)) / t, 0, 1.5)
    return clear, dist, beta


def roofs(photo, size, cam, found, to):
    img, order = whose(size, cam, found)
    clear, _, beta = corrected(photo, img, cam, size)
    n = len(order)
    roof = np.where(img >= 0, img, 0)
    is_roof = (img >= 0) & (img % 2 == 1)
    # two pixels in from every outline, away from walls and neighbours
    edge = np.zeros(img.shape, np.uint8)
    edge[:-1] |= (img[:-1] != img[1:]).astype(np.uint8)
    edge[:, :-1] |= (img[:, :-1] != img[:, 1:]).astype(np.uint8)
    inner = cv2.dilate(edge, np.ones((3, 3), np.uint8)) == 0
    m = is_roof & inner
    idx = roof[m] // 2
    col = clear[m]
    cut = np.argsort(idx, kind="stable")
    idx, col = idx[cut], col[cut]
    starts = np.searchsorted(idx, np.arange(n + 1))
    got = {}
    for k in range(n):
        c = col[starts[k]: starts[k + 1]]
        if len(c) < 12:
            continue
        got[order[k]["id"]] = (np.median(c, 0), len(c), float(np.std(c.mean(1))))
    med = np.array([g[0] for g in got.values()])
    # the middle of all roofs in Manila is a neutral light grey: that gives the light's colour and strength
    lum = med.mean(1)
    sat = (med.max(1) - med.min(1)) / np.maximum(lum, 1e-3)
    plain = med[(sat < np.percentile(sat, 45))]
    white = np.median(plain, 0)
    scale = 0.34 / white
    out = {}
    for key, (c, px, spread) in got.items():
        v = np.clip(c * scale, 0.02, 0.8)
        out[key] = {"c": "#%02x%02x%02x" % tuple(int(round(255 * float(x) ** (1 / 2.2))) for x in v), "px": px}
    have = json.load(open(to)) if os.path.exists(to) else {}
    fresh = 0
    for key, v in out.items():
        if key not in have or have[key]["px"] < v["px"]:
            fresh += key not in have
            have[key] = v
    json.dump(have, open(to, "w"))
    print(f"{len(out)} roofs measured, {fresh} new, {len(have)} in all; haze {beta:.1e}, light {np.round(white, 3).tolist()}")


def towers(photo, size, cam, found, to, least=20):
    """Cuts out what can be seen of every building that has no confirmed design."""
    os.makedirs(to, exist_ok=True)
    img, order = whose(size, cam, found)
    listed = []
    for k, b in enumerate(order):
        if b["h"] < least or b["seen"] == "full":
            continue
        mine = (img == k * 2) | (img == k * 2 + 1)
        if mine.sum() < 700:
            continue
        r = b["ring"]
        q = np.r_[project(cam, size, np.c_[r, np.full(len(r), b["foot"])]), project(cam, size, np.c_[r, np.full(len(r), b["foot"] + b["h"])])]
        x0, y0, x1, y1 = q[:, 0].min(), q[:, 1].min(), q[:, 0].max(), q[:, 1].max()
        whole = max(1.0, (np.unique(np.round(q[:, 0])).size and (x1 - x0) * (y1 - y0)))
        listed.append((b, [x0, y0, x1, y1], float(mine.sum() / whole), int(mine.sum())))
    return listed


def main():
    if len(sys.argv) < 6:
        raise SystemExit(__doc__)
    what, path, name, cams, districts = sys.argv[1:6]
    photo = cv2.cvtColor(cv2.imread(path), cv2.COLOR_BGR2RGB)
    size = photo.shape[1], photo.shape[0]
    found = load(districts, Ground())
    known = json.load(open(cams))
    if what == "fit":
        known[name]["cam"] = [round(float(c), 5) for c in fit(photo, size, known[name], found)]
        json.dump(known, open(cams, "w"), indent=1)
        print(name, known[name]["cam"])
        return
    cam = np.array(known[name]["cam"])
    settle(photo, size, cam, found)
    if what == "check":
        big = cv2.resize(photo, None, fx=2, fy=2)
        for b, r, top in [(b, r, top) for _, b in near(found, cam, 1500) for r, _, top in blocks(b)]:
            q = project(cam, size, np.c_[r, np.full(len(r), b["foot"] + top)])
            if q[:, 2].min() > 30:
                cv2.polylines(big, [np.round(q[:, :2] * 2).astype(np.int32)], True, (255, 60, 200) if b["h"] >= 20 else (255, 255, 0), 1, cv2.LINE_AA)
        cv2.imwrite(sys.argv[6], cv2.cvtColor(big, cv2.COLOR_RGB2BGR))
        line = skyline(photo)
        for i, y in enumerate(line):
            cv2.circle(big, (i * 8 + 4, int(y) * 2), 2, (0, 255, 255), -1)
        cv2.imwrite(sys.argv[6], cv2.cvtColor(big, cv2.COLOR_RGB2BGR))
    elif what == "roofs":
        roofs(photo, size, cam, found, sys.argv[6])


if __name__ == "__main__":
    main()
