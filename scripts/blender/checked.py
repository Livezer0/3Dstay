"""Buildings rebuilt block by block from reference photos, with nothing guessed (Hilton's batches T001, T002, ...).

The other buildings follow a style (styles/<slug>.json) and rules of thumb for what no photo shows. A building listed in
checked/<slug>.json follows only what is written there: every block, every side, every thing on the roof. A side without
a photo stays a plain wall, a roof without a photo stays a plain flat roof, and `blocker` says so.

checked/<slug>.json: {"buildings": {"way/123": {
  "batch":   "T001",
  "name":    optional, when the map has none or a wrong one
  "seen":    full | front | sister | base | none, as in styles/
  "h":       main roof over the street in metres; "top": the highest point, when something stands on the roof
  "src":     where the height comes from: photo | published | osm-height | satellite
  "floors":  published or counted number of storeys
  "replaces": ["way/456", ...], other shapes the map has for the same building, left out of the model
  "rename":  the right name when the map has another building's name here ("" when it has none); "floors" then replaces the map's
  "outline": [[lat, lon], ...], only when the map's outline is wrong
  "at":      [lat, lon] all metres below are measured from; without it from the middle of the outline's corners
  "looks":   {"tower": {facade, wall, glass, pattern, accent, accent_as: bands}, ...}, keys as in styles/
  "main":    the look seen from afar, one of "looks"; without it the look of the last tier
  "tiers":   from the ground up, see below
  "roof":    [{"box": [east, north, length, width, height], "az": 45, "color": "#...", "top": colour of its roof, "z": its foot, the last tier's top if left out},
              {"drum": [east, north, diameter, height], ...}, {"tank": [east, north, length, diameter], "az": lying along, ...},
              {"mast": [east, north, height], "size": 0.8},
              {"bar": [east, north, z, east, north, z], "size": 0.5, "color"}: one bar of an open frame, heights over the street,
              {"arc": [east, north, outer radius, inner radius], "span": [from, to] in compass degrees, "color"}: paint on a flat roof]
  "refs":    the photos and sources used; "blocker": what no photo or source shows
}}}
A building measured part by part in extra-buildings.json keeps those parts: {"batch", "parts": true, "h": main roof,
  "top": highest point, "src", "floors", "refs", "blocker"}. Its looks stay in styles/, where `rear` of a part lists the
  directions (degrees) of the walls no photo shows; they come out as plain glass or plain wall.
A tier: {"top": 64.5, "bottom": the top of the one before, "look": "tower",
  "inset": metres inside the outline, or per side {"NE": 6, "NW": 2}; or "ring": [[east, north], ...] from "at"
  "floors" or "floor_m": storeys in this tier, or the height of one
  "sides": {"NE": "tower", "SE": {"strips": [[0, 0.1, "pier"], [0.1, 1, "tower"]], "bays": 12}, "SW": null}
           a wall takes the side it faces; shares run from left to right as seen from outside; null, or a side that is
           not listed, is a plain wall. Without "sides" the look goes all round: only when all sides are seen.
           A strip may end in the number of windows side by side in it: [0.1, 0.6, "tower", 3]
  "panels": [{"side": "NE", "u": [0.4, 0.6], "z": [10, 60], "look": "core", "out": 0.4}]  standing out from the wall
  "lines": [{"side": "NE", "pts": [[metres along the side, height], ...], "width": 1.1, "color": "#...", "out": 0.35}]
           bands of cladding across a wall, slanting ones too; with "fill": true a plate with these corners
  "balconies": [{"side": "270", "at": [[from, to], ...] in metres along the side, "depth": 0.9, "edge": depth at their ends,
           "rail": 1.0, "color": slab, "rail_color": "#..."}]  one with a rounded front at every storey of the tier
  "roof": colour, "parapet": metres, "rim": its colour, "slope": {"down": "NE", "drop": 6}, "cone": metres it rises to its middle,
  "mansard": [metres its steep sides lean in, metres they rise to a flat top]
  "taper": [[east, north], ...] the corners at the tier's top, one for each in "ring": a steep mansard, all in the roof's colour
  "facets": [{"pts": [[east, north, height], ...], "look": "blue", "lines": [[[east, north, height], [...], width, colour], ...]}]
           flat pieces of a leaning, folded wall, drawn instead of upright ones; heights over the street, corners in any turn}
"""

import json
import math
import os

FACING = 50.0  # a wall belongs to a named side when it faces within this many degrees of it


def read(folder=None):
    """Every checked building of all districts: one on a border stands in two models and must look the same in both."""
    folder = folder or os.path.join(os.path.dirname(os.path.abspath(__file__)), "checked")
    out = {}
    for name in sorted(os.listdir(folder)) if os.path.isdir(folder) else []:
        if name.endswith(".json"):
            with open(os.path.join(folder, name), encoding="utf8") as f:
                out.update(json.load(f)["buildings"])
    return out


def as_style(spec, style=None):
    """What the rest of the build and the far version read of a building: its main look and its height."""
    if spec.get("parts"):
        return {**(style or {}), "seen": spec.get("seen", "none"), "checked": spec["batch"], "src": spec.get("src", "photo"),
                **({"floors": spec["floors"]} if spec.get("floors") else {})}
    look = spec["looks"][spec.get("main") or spec["tiers"][-1].get("look") or next(iter(spec["looks"]))]
    return {**look, "h": spec["h"], "seen": spec.get("seen", "none"), **({"name": spec["name"]} if spec.get("name") else {}),
            **({"floors": spec["floors"]} if spec.get("floors") else {}), "checked": spec["batch"], "src": spec.get("src", "photo")}


def toward(bd, side):
    a = math.radians(bd.COMPASS[side] if side in bd.COMPASS else float(side))
    return math.sin(a), math.cos(a)


def turn(a, b):
    return abs((a - b + 180) % 360 - 180)


def middle(bd, outline, spec):
    return bd.local(*spec["at"]) if spec.get("at") else bd.centroid(outline)


def tier_ring(bd, outline, tier, at):
    if tier.get("ring"):
        cx, cy = at
        return bd.clean_ring([(cx + e, cy + n) for e, n in tier["ring"]])
    inset = tier.get("inset") or 0
    if not isinstance(inset, dict):
        return bd.offset_ring(outline, -float(inset)) if inset else outline
    ring = outline
    for side, m in inset.items():
        dx, dy = toward(bd, side)
        edge = max(x * dx + y * dy for x, y in outline) - m
        ring = bd.clip_half(ring, dx * edge, dy * edge, -dx, -dy)
    return ring


def side_of(bd, sides, facing):
    """The named side a wall belongs to, or None."""
    best = min(sides, key=lambda s: turn(bd.COMPASS[s] if s in bd.COMPASS else float(s), facing), default=None)
    return best if best is not None and turn(bd.COMPASS[best] if best in bd.COMPASS else float(best), facing) <= FACING else None


class Walls:
    """The walls of one tier, each in the look of the side it faces."""

    def __init__(self, bd, mb, mats, spec, ring, tier, z0, z1):
        self.bd, self.mb, self.mats, self.spec, self.ring = bd, mb, mats, spec, ring
        self.z0, self.z1 = z0, z1
        self.floor = float(tier.get("floor_m") or ((z1 - z0) / tier["floors"] if tier.get("floors") else bd.FLOOR_M))
        self.tier = tier
        slope = tier.get("slope")
        if slope:
            d = toward(bd, slope["down"])
            run = [x * d[0] + y * d[1] for x, y in ring]
            lo, span = min(run), (max(run) - min(run)) or 1.0
            self.tops = [z1 - slope["drop"] * (r - lo) / span for r in run]
        else:
            self.tops = [z1] * len(ring)
        n = len(ring)
        self.walls = []
        for i in range(n):
            (x1, y1), (x2, y2) = ring[i], ring[(i + 1) % n]
            length = math.hypot(x2 - x1, y2 - y1)
            if length < 0.01:
                continue
            u = ((x2 - x1) / length, (y2 - y1) / length)
            self.walls.append({"i": i, "a": (x1, y1), "u": u, "n": (u[1], -u[0]), "len": length,
                               "az": math.degrees(math.atan2(u[1], -u[0])) % 360, "tops": (self.tops[i], self.tops[(i + 1) % n])})

    def look(self, name):
        if name is None:  # no photo of this side
            main = self.spec["looks"][self.tier.get("look") or next(iter(self.spec["looks"]))]
            return {"facade": "concrete", "pattern": "plain", "wall": self.spec.get("plain") or main.get("wall") or "#b9b8b3", "checked": 1}
        return {**self.spec["looks"][name], "checked": 1}

    def face(self, w, s0, s1, z0, z1, name, bays=None, out=0.0):
        """A piece of wall from s0 to s1 metres along it. The windows are fitted to the piece: none is cut at its end."""
        look = self.look(name)
        mat = self.mats.facade_for(look)
        width, (tw, per) = s1 - s0, (8.0, {"punched": 4, "balcony": 2, "slots": 2}.get(look.get("pattern"), 8))
        reps = bays / per if bays else max(1, round(width / tw * per)) / per
        th = 2 * self.floor

        def top(s):
            a, b = w["tops"]
            return min(z1, a + (b - a) * s / w["len"])

        p = [(w["a"][0] + w["u"][0] * s + w["n"][0] * out, w["a"][1] + w["u"][1] * s + w["n"][1] * out) for s in (s0, s1)]
        za, zb = top(s0), top(s1)
        self.mb.quad((*p[0], z0), (*p[1], z0), (*p[1], zb), (*p[0], za), mat,
                     ((0, (z0 - self.z0) / th), (reps, (z0 - self.z0) / th), (reps, (zb - self.z0) / th), (0, (za - self.z0) / th)))
        self.relief(w, s0, s1, z0, min(za, zb), look, out, reps * per)

    def relief(self, w, s0, s1, z0, z1, look, out, bays):
        """Slab edges and bands at every storey, or the mullions between the bays, standing out from the wall."""
        pattern = look.get("pattern") or ("curtain" if look.get("facade") == "glass" else "punched")
        kind = self.bd.RELIEF.get(pattern)
        if not kind or z1 - z0 < 1.5 * self.floor:
            return
        kind, depth, size, _ = kind
        colour = look.get("wall") or "#c4c9cc"
        (ax, ay), u, n = w["a"], w["u"], w["n"]

        def at(s, o, z):
            return (ax + u[0] * s + n[0] * (out + o), ay + u[1] * s + n[1] * (out + o), z)

        if kind == "band":
            colours = (colour, look["accent"]) if look.get("accent") and look.get("accent_as") == "bands" else (colour,)
            slabs = [self.mats.relief_mat("slab", c) for c in colours]
            first = math.ceil((z0 - self.z0) / self.floor + 0.5)
            for k in range(first, int((z1 - self.z0) / self.floor - 0.4) + 1):
                zt = self.z0 + k * self.floor + 0.05
                zb, mat = zt - size, slabs[(k - 1) % len(slabs)]
                self.mb.quad(at(s0, depth, zb), at(s1, depth, zb), at(s1, depth, zt), at(s0, depth, zt), mat)
                self.mb.quad(at(s0, 0, zt), at(s0, depth, zt), at(s1, depth, zt), at(s1, 0, zt), mat)
                self.mb.quad(at(s0, 0, zb), at(s1, 0, zb), at(s1, depth, zb), at(s0, depth, zb), mat)
                self.mb.quad(at(s0, 0, zb), at(s0, depth, zb), at(s0, depth, zt), at(s0, 0, zt), mat)
                self.mb.quad(at(s1, depth, zb), at(s1, 0, zb), at(s1, 0, zt), at(s1, depth, zt), mat)
            return
        mat = self.mats.relief_mat("fin", colour)
        count = max(1, round(bays / 2)) if pattern == "curtain" else max(1, round(bays))
        for k in range(1, count):
            s = s0 + (s1 - s0) * k / count
            a, b = s - size / 2, s + size / 2
            self.mb.quad(at(a, 0, z0), at(a, depth, z0), at(a, depth, z1), at(a, 0, z1), mat)
            self.mb.quad(at(a, depth, z0), at(b, depth, z0), at(b, depth, z1), at(a, depth, z1), mat)
            self.mb.quad(at(b, depth, z0), at(b, 0, z0), at(b, 0, z1), at(b, depth, z1), mat)

    def draw(self):
        sides = self.tier.get("sides")
        for w in self.walls:
            if sides is None:
                self.face(w, 0, w["len"], self.z0, self.z1, self.tier.get("look") or next(iter(self.spec["looks"])))
                continue
            w["side"] = side_of(self.bd, sides, w["az"])
        if sides is None:
            for w in self.walls:
                w["side"] = side_of(self.bd, {p["side"] for k in ("panels", "lines", "balconies") for p in self.tier.get(k, [])}, w["az"])
        else:
            for name in {w["side"] for w in self.walls}:
                run = self.along(name)
                total = sum(w["len"] for w, _ in run)
                plan = sides.get(name) if name else None
                plan = plan if isinstance(plan, dict) else {"strips": [[0, 1, plan]]}
                strips = plan.get("strips") or [[0, 1, plan.get("look")]]
                for a, b, look, *own in strips:
                    for w, s0, s1 in self.cut(run, a * total, b * total):
                        share = (s1 - s0) / ((b - a) * total)
                        bays = own[0] * share if own else plan["bays"] * (b - a) * share if plan.get("bays") else None
                        self.face(w, s0, s1, self.z0, self.z1, look, bays)
        for p in self.tier.get("panels", []):
            run = self.along(p["side"])
            total = sum(w["len"] for w, _ in run)
            z0, z1 = p.get("z") or (self.z0, self.z1)
            for w, s0, s1 in self.cut(run, p["u"][0] * total, p["u"][1] * total):
                self.panel(w, s0, s1, z0, z1, p)
        for band in self.tier.get("lines", []):
            self.bands(band)
        for row in self.tier.get("balconies", []):
            self.balconies(row)

    def bands(self, band):
        """Strips of cladding from corner to corner of a line drawn on one side, or a plate with these corners."""
        mat = self.mats.relief_mat("slab", band["color"])
        out, half = band.get("out", 0.35), band.get("width", 1.0) / 2
        run = [(w, at) for w, at in self.along(band["side"])]

        def put(points):
            mid = sum(s for s, _ in points) / len(points)
            w, at = next(((w, at) for w, at in run if at <= mid <= at + w["len"]), run[-1])
            (ax, ay), u, n = w["a"], w["u"], w["n"]
            p = [[(ax + u[0] * (s - at) + n[0] * o, ay + u[1] * (s - at) + n[1] * o, z) for s, z in points] for o in (0.0, out)]
            self.mb.face(p[1], [(s / 4, z / 3) for s, z in points], mat)
            for i in range(len(points)):
                j = (i + 1) % len(points)
                self.mb.quad(p[0][i], p[0][j], p[1][j], p[1][i], mat)

        pts = band["pts"]
        if band.get("fill"):
            area = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(pts, pts[1:] + pts[:1]))
            put(pts if area > 0 else pts[::-1])
            return
        for (s0, z0), (s1, z1) in zip(pts, pts[1:]):
            length = math.hypot(s1 - s0, z1 - z0) or 1.0
            ds, dz = (s1 - s0) / length * half, (z1 - z0) / length * half
            s0, z0, s1, z1 = s0 - ds, z0 - dz, s1 + ds, z1 + dz  # overlapping, so that the corners close
            put([(s0 + dz, z0 - ds), (s1 + dz, z1 - ds), (s1 - dz, z1 + ds), (s0 - dz, z0 + ds)])

    def balconies(self, row, steps=4):
        """Balconies with a rounded front: a slab and a railing at every storey of the tier but its lowest line."""
        slab = self.mats.relief_mat("slab", row["color"])
        rail = self.mats.relief_mat("slab", row.get("rail_color") or row["color"])
        depth, high = row.get("depth", 0.9), row.get("rail", 1.0)
        edge = row.get("edge", 0.3 * depth)
        run = self.along(row["side"])
        storeys = int((self.z1 - self.z0) / self.floor + 0.2)
        for s0, s1 in row["at"]:
            mid = (s0 + s1) / 2
            w, at = next(((w, at) for w, at in run if at <= mid <= at + w["len"]), run[-1])
            (ax, ay), u, n = w["a"], w["u"], w["n"]
            front = []
            for k in range(steps + 1):
                t = k / steps
                s, o = s0 + (s1 - s0) * t - at, edge + (depth - edge) * (1 - (2 * t - 1) ** 2)
                front.append((ax + u[0] * s + n[0] * o, ay + u[1] * s + n[1] * o))
            back = [(ax + u[0] * (s - at), ay + u[1] * (s - at)) for s in (s1, s0)]
            loop = [back[1], *front, back[0]]
            for k in range(storeys):
                z = self.z0 + k * self.floor
                low, top, over = z - 0.2, z + 0.12, z + high
                for p, q in zip(loop, loop[1:]):
                    self.mb.quad((*p, low), (*q, low), (*q, top), (*p, top), slab)
                    self.mb.quad((*p, top), (*q, top), (*q, over), (*p, over), rail)
                plate = [*front, *back]
                self.mb.face([(*p, top) for p in plate], [(0.5, 0.5)] * len(plate), slab)
                self.mb.face([(*p, low) for p in plate[::-1]], [(0.5, 0.5)] * len(plate), slab)

    def along(self, side):
        """The walls of one side from left to right as seen from outside, with where each begins."""
        mine = [w for w in self.walls if w.get("side") == side]
        if side is not None and len(mine) > 1:
            d = toward(self.bd, side)
            right = (-d[1], d[0])  # seen from outside, looking against d
            mine.sort(key=lambda w: w["a"][0] * right[0] + w["a"][1] * right[1])
        out, at = [], 0.0
        for w in mine:
            out.append((w, at))
            at += w["len"]
        return out

    @staticmethod
    def cut(run, a, b):
        for w, at in run:
            s0, s1 = max(0.0, a - at), min(w["len"], b - at)
            if s1 - s0 > 0.05:
                yield w, s0, s1

    def panel(self, w, s0, s1, z0, z1, p):
        out = p.get("out", 0.3)
        self.face(w, s0, s1, z0, z1, p["look"], p.get("bays"), out)
        rim = self.mats.relief_mat("slab", self.look(p["look"]).get("wall") or "#c4c9cc")
        (ax, ay), u, n = w["a"], w["u"], w["n"]

        def at(s, o, z):
            return (ax + u[0] * s + n[0] * o, ay + u[1] * s + n[1] * o, z)

        self.mb.quad(at(s0, 0, z0), at(s0, out, z0), at(s0, out, z1), at(s0, 0, z1), rim)
        self.mb.quad(at(s1, out, z0), at(s1, 0, z0), at(s1, 0, z1), at(s1, out, z1), rim)
        self.mb.quad(at(s0, out, z1), at(s1, out, z1), at(s1, 0, z1), at(s0, 0, z1), rim)
        self.mb.quad(at(s0, 0, z0), at(s1, 0, z0), at(s1, out, z0), at(s0, out, z0), rim)


def tank(roofs, x, y, z, a, length, d, mat):
    """A water tank lying on its side, seen from above as one sees it on so many roofs."""
    c, s = math.cos(a), math.sin(a)
    ring = [(math.cos(math.radians(30 * k)) * d / 2, math.sin(math.radians(30 * k)) * d / 2 + d / 2) for k in range(12)]
    ends = [[(x + e * length / 2 * c - q * s, y + e * length / 2 * s + q * c, z + up) for q, up in ring] for e in (-1, 1)]
    for k in range(12):
        j = (k + 1) % 12
        roofs.quad(ends[0][k], ends[0][j], ends[1][j], ends[1][k], mat)
    roofs.face(ends[1], [(q, up) for q, up in ring], mat)
    roofs.face(ends[0][::-1], [(q, up) for q, up in ring[::-1]], mat)


def leaning(ring, i, lean):
    """Corner i of a ring moved in so that both its walls stand `lean` metres farther in."""
    (ax, ay), (bx, by), (cx, cy) = ring[i - 1], ring[i], ring[(i + 1) % len(ring)]
    p, q = math.hypot(bx - ax, by - ay) or 1.0, math.hypot(cx - bx, cy - by) or 1.0
    n, m = (-(by - ay) / p, (bx - ax) / p), (-(cy - by) / q, (cx - bx) / q)
    k = lean / max(0.3, 1 + n[0] * m[0] + n[1] * m[1])
    return bx + (n[0] + m[0]) * k, by + (n[1] + m[1]) * k


def mansard(roofs, low, high, z0, z1, paint):
    """A roof whose sides lean in from one ring of corners to another."""
    if len(low) != len(high):
        raise ValueError("a tier's taper needs a corner for each corner of its ring")
    for i in range(len(low)):
        j = (i + 1) % len(low)
        run = math.dist(low[i], low[j])
        roofs.quad((*low[i], z0), (*low[j], z0), (*high[j], z1), (*high[i], z1), paint,
                   ((0, 0), (run / 10, 0), (run / 10, (z1 - z0) / 10), (0, (z1 - z0) / 10)))
    roofs.face([(x, y, z1) for x, y in high], [(x / 10, y / 10) for x, y in high], paint)


def facets(mb, mats, spec, tier, ring, cx, cy):
    """Leaning, folded glass walls: every piece by its own corners, with thin bars standing out from it."""
    mx, my = sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring)
    for piece in tier["facets"]:
        pts = [(cx + e, cy + n, z) for e, n, z in piece["pts"]]
        nx = ny = nz = 0.0
        for a, b in zip(pts, pts[1:] + pts[:1]):
            nx += (a[1] - b[1]) * (a[2] + b[2])
            ny += (a[2] - b[2]) * (a[0] + b[0])
            nz += (a[0] - b[0]) * (a[1] + b[1])
        size = math.sqrt(nx * nx + ny * ny + nz * nz)
        if size < 0.01:
            continue
        n = (nx / size, ny / size, nz / size)
        px, py = sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)
        if n[0] * (px - mx) + n[1] * (py - my) < 0:  # turn it to face away from the tower's middle
            pts, n = pts[::-1], tuple(-v for v in n)
        flat = math.hypot(n[0], n[1]) or 1.0
        u = (-n[1] / flat, n[0] / flat)
        mat = mats.facade_for({**spec["looks"][piece["look"]], "checked": 1})
        mb.face(pts, [((x * u[0] + y * u[1]) / 8, z / 8) for x, y, z in pts], mat)
        for a, b, width, colour in piece.get("lines", []):
            d = [q - p for p, q in zip(a, b)]
            length = math.sqrt(sum(v * v for v in d)) or 1.0
            d = [v / length for v in d]
            side = (n[1] * d[2] - n[2] * d[1], n[2] * d[0] - n[0] * d[2], n[0] * d[1] - n[1] * d[0])
            low, high = [], []
            for p, k in ((a, -1), (b, -1), (b, 1), (a, 1)):
                q = (cx + p[0] + side[0] * k * width / 2, cy + p[1] + side[1] * k * width / 2, p[2] + side[2] * k * width / 2)
                low.append(q)
                high.append(tuple(v + 0.3 * m for v, m in zip(q, n)))
            bar = mats.relief_mat("slab", colour)
            mb.face(high, [(0, 0), (length / 4, 0), (length / 4, width / 3), (0, width / 3)], bar)
            for i in range(4):
                j = (i + 1) % 4
                mb.quad(low[i], low[j], high[j], high[i], bar)


def draw(bd, mb, roofs, mats, outline, spec):
    """bd: the build_district module, for its geometry helpers. Returns the height to list the building at."""
    low = 0.0
    cx, cy = at = middle(bd, outline, spec)
    main = min(((r[4], r) for r in [bd.min_rect(outline)] if r), default=(0.0, None))[0]
    for tier in spec["tiers"]:
        ring = tier_ring(bd, outline, tier, at)
        z0, z1 = float(tier.get("bottom", low)), float(tier["top"])
        if len(ring) < 3 or z1 <= z0:
            raise ValueError(f"checked/{spec['batch']}: a tier of {spec.get('name')} is empty ({z0}-{z1} m)")
        if tier.get("taper"):
            mansard(roofs, ring, tier_ring(bd, outline, {"ring": tier["taper"]}, at), z0, z1, mats.roof_paint(tier.get("roof") or "#8a8a86"))
            if mb.log is not None:
                mb.log.append((ring, z0, z1))
            low = z1
            continue
        if tier.get("facets"):
            facets(mb, mats, spec, tier, ring, cx, cy)
            if mb.log is not None:
                mb.log.append((ring, z0, z1))
            low = z1
            continue
        walls = Walls(bd, mb, mats, spec, ring, tier, z0, z1)
        walls.draw()
        if mb.log is not None:
            mb.log.append((ring, z0, z1))
        paint = mats.roof_paint(tier["roof"]) if tier.get("roof") else mats.roof_flat
        if tier.get("cone"):
            mx, my = bd.centroid(ring)
            for a, b in zip(ring, ring[1:] + ring[:1]):
                roofs.face([(*a, z1), (*b, z1), (mx, my, z1 + tier["cone"])], [(x / 10, y / 10) for x, y in (a, b, (mx, my))], paint)
        elif tier.get("mansard"):  # steep roof sides leaning in to a smaller flat top
            lean, rise = tier["mansard"]
            inner = [leaning(ring, i, lean) for i in range(len(ring))]
            for i in range(len(ring)):
                j = (i + 1) % len(ring)
                roofs.face([(*ring[i], z1), (*ring[j], z1), (*inner[j], z1 + rise), (*inner[i], z1 + rise)],
                           [(x / 10, y / 10) for x, y in (ring[i], ring[j], inner[j], inner[i])], paint)
            roofs.face([(x, y, z1 + rise) for x, y in inner], [(x / 10, y / 10) for x, y in inner], paint)
        else:
            roofs.face([(x, y, z) for (x, y), z in zip(ring, walls.tops)], [(x / 10, y / 10) for x, y in ring], paint)
        if z0 > 0.5 and tier.get("bottom") is not None:  # a block that hangs over open air
            mb.face([(x, y, z0) for x, y in reversed(ring)], [(x / 10, y / 10) for x, y in reversed(ring)], mats.concrete)
        if tier.get("parapet"):
            colour = tier.get("rim") or walls.look(tier.get("look") or next(iter(spec["looks"]))).get("wall") or "#c4c9cc"
            roofs.prism(ring, z1, z1 + tier["parapet"], mats.relief_mat("slab", colour), None)
        low = z1
    for item in spec.get("roof", []):
        if "mast" in item:
            e, n, h = item["mast"]
            bd.beam(roofs, (cx + e, cy + n, low - 0.2), (cx + e, cy + n, low + h), item.get("size", 0.8), mats.crown_metal)
            continue
        if "bar" in item:
            e1, n1, z1, e2, n2, z2 = item["bar"]
            bar = mats.relief_mat("slab", item["color"]) if item.get("color") else mats.crown_metal
            bd.beam(roofs, (cx + e1, cy + n1, z1), (cx + e2, cy + n2, z2), item.get("size", 0.5), bar)
            continue
        z = float(item.get("z", low))
        a = math.pi / 2 - math.radians(item["az"]) if "az" in item else main
        paint = mats.relief_mat("slab", item["color"]) if item.get("color") else mats.concrete
        if "drum" in item:
            e, n, d, h = item["drum"]
            ring = [(cx + e + d / 2 * math.cos(math.radians(22.5 * k)), cy + n + d / 2 * math.sin(math.radians(22.5 * k))) for k in range(16)]
            roofs.prism(ring, z, z + h, paint, paint)
            continue
        if "arc" in item:
            e, n, r1, r0 = item["arc"]
            a0, a1 = (math.radians(v) for v in item.get("span", (0, 360)))
            steps = max(4, round((a1 - a0) / math.radians(20)))
            turns = [a0 + (a1 - a0) * k / steps for k in range(steps + 1)]
            for p, q in zip(turns, turns[1:]):
                ring = [(cx + e + r * math.sin(t), cy + n + r * math.cos(t), z) for r, t in ((r1, q), (r1, p), (r0, p), (r0, q))]
                roofs.face(ring if r0 else ring[:3], [(x / 10, y / 10) for x, y, _ in (ring if r0 else ring[:3])], paint)
            continue
        if "tank" in item:
            e, n, length, d = item["tank"]
            tank(roofs, cx + e, cy + n, z, a, length, d, paint)
            continue
        e, n, length, width, h = item["box"]
        c, s = math.cos(a), math.sin(a)
        box = [(cx + e + p * length / 2 * c - q * width / 2 * s, cy + n + p * length / 2 * s + q * width / 2 * c)
               for p, q in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        roofs.prism(box, z, z + h, paint, mats.roof_paint(item["top"]) if item.get("top") else mats.roof_flat)
    return float(spec.get("top") or spec["h"])
