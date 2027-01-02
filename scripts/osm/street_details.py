#!/usr/bin/env python3
"""What lies and stands on each district's streets, for components/studio/StreetDetails.tsx.

  python3 scripts/osm/street_details.py metro-manila.osm.pbf            # every district
  python3 scripts/osm/street_details.py metro-manila.osm.pbf makati     # one

Writes public/models/<district>.details.json: traffic lights, turn arrows, bike lanes and lane counts are
the map's own; stop lines and yellow boxes follow from the traffic lights; railings, globe lamps, hedges and posts
stand only on the streets named in LOOKS, each with the street photo that shows them. Places are decimetres from the
metro origin, x east and z south; directions are degrees clockwise from north.

It needs no district rebuild and changes no model. The widths, sidewalks and zebra places repeat the rules of
build_district.py (road_width, sidewalk_width, add_streets), which only runs inside Blender: change both together.
Needs `pip install osmium`. See README.md in this folder for where to get the .osm.pbf.
"""
import ast
import json
import math
import os
import sys
from collections import defaultdict

import osmium

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "..", "public", "models")
WALKED = {"trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street"}
AVENUES = {"trunk", "primary", "secondary", "tertiary"}
LINED = {"motorway", "trunk", "primary", "secondary", "tertiary"}  # their lane lines are in the model's texture

# Streets with things of their own, and the photos that show them (building-manifest, see docs/street-photos.md).
# globe: white ball lamps; rail: steel railing on the sidewalk; fence: fence, hedge and potted shrubs on the median;
# palms: date palms on the median;
# posts: orange posts on the line of the kerb lane; hedge: planting beside the kerb.
LOOKS = {
    "makati": {
        # makati_054, 307 (GT Tower); T010 s002, s030, s070, s071, s072; the drone still 01m16s in VIDEO-library-NCR
        "Ayala Avenue": ["globe", "rail", "fence", "palms", "posts"],
        "Salcedo Street": ["globe"],  # T001 239, T002 377
        "Sotto Street": ["globe"],  # T002 260
        "Dela Rosa Street": ["globe"],  # T001 133
        "Gamboa Street": ["globe"],  # T003 105, 149
    },
    "bgc": {
        "34th Street": ["hedge"],  # T002 165
        "5th Avenue": ["hedge"],  # T002 095, 089
    },
}


def constants():
    with open(os.path.join(HERE, "..", "blender", "build_district.py"), encoding="utf8") as f:
        body = ast.parse(f.read()).body
    return {n.targets[0].id: ast.literal_eval(n.value) for n in body
            if isinstance(n, ast.Assign) and getattr(n.targets[0], "id", "") in ("DISTRICTS", "ROAD_WIDTH")}


C = constants()
ROAD_WIDTH = C["ROAD_WIDTH"]
LAT0, LNG0 = 14.5547, 121.0244
M_LNG, M_LAT = 111_320.0 * math.cos(math.radians(LAT0)), 110_540.0


def number(v, other=0.0):
    try:
        return float(v)
    except (TypeError, ValueError):
        return other


class Way:
    def __init__(self, tags, ids, pts):
        self.t, self.ids, self.pts = tags, ids, pts
        self.kind, self.name = tags["highway"], tags.get("name", "")
        self.oneway = tags.get("oneway") in ("yes", "true", "1")
        lanes = number(tags.get("lanes"))
        self.w = max(lanes * 3.3, ROAD_WIDTH[self.kind] * 0.6) if lanes else ROAD_WIDTH[self.kind]
        self.lanes = max(1 if self.oneway else 2, min(8, int(lanes) or round(self.w / 3.3)))
        self.sw = 0.0 if self.kind not in WALKED else 3.5 if self.w >= 11 else 2.6 if self.kind in AVENUES else 2.0
        self.cum = [0.0]
        for a, b in zip(pts, pts[1:]):
            self.cum.append(self.cum[-1] + math.dist(a, b))
        self.len = self.cum[-1]
        self.median = self.kind in ("trunk", "primary", "secondary") and self.oneway

    def at(self, d):
        """Point and unit direction at distance d."""
        d = max(0.0, min(self.len, d))
        for i in range(len(self.pts) - 1):
            l = self.cum[i + 1] - self.cum[i]
            if self.cum[i + 1] >= d and l > 0:
                (ax, ay), (bx, by), k = self.pts[i], self.pts[i + 1], (d - self.cum[i]) / l
                return (ax + (bx - ax) * k, ay + (by - ay) * k), ((bx - ax) / l, (by - ay) / l)
        return self.pts[-1], (0.0, 1.0)

    def part(self, a, b):
        return [self.at(a)[0]] + [p for p, c in zip(self.pts, self.cum) if a + 0.1 < c < b - 0.1] + [self.at(b)[0]]


def read(path):
    """All roads at street level and the traffic lights and bus stops."""
    ways, lights = [], {}
    for o in osmium.FileProcessor(path).with_locations().with_filter(osmium.filter.KeyFilter("highway")):
        h = o.tags["highway"]
        if o.is_node():
            if h == "traffic_signals":
                lights[o.id] = o.tags.get("traffic_signals:direction", "")
        elif o.is_way() and h in ROAD_WIDTH:
            t = dict(o.tags)
            if (t.get("tunnel") in ("yes", "building_passage") or number(t.get("layer")) != 0
                    or t.get("bridge", "no") != "no" or t.get("area") == "yes"):
                continue
            nodes = [n for n in o.nodes if n.location.valid()]
            if len(nodes) > 1:
                ids, pts = [n.ref for n in nodes], [local(n.location.lon, n.location.lat) for n in nodes]
                if t.get("oneway") == "-1":
                    t["oneway"], ids, pts = "yes", ids[::-1], pts[::-1]
                ways.append(Way(t, ids, pts))
    return ways, lights


def local(lon, lat):
    return ((lon - LNG0) * M_LNG, (lat - LAT0) * M_LAT)


def turn(d):
    return round(math.degrees(math.atan2(d[0], d[1]))) % 360


def dm(p):
    return [round(p[0] * 10), round(-p[1] * 10)]


class Net:
    def __init__(self, ways):
        self.ways, self.degree, self.half, self.arms = ways, defaultdict(int), defaultdict(float), defaultdict(list)
        self.place = {}
        for w in ways:
            for i, n in enumerate(w.ids):
                self.place[n] = w.pts[i]
                self.degree[n] += 1 if i in (0, len(w.ids) - 1) else 2
                self.half[n] = max(self.half[n], w.w / 2)
                for j in (i - 1, i + 1):
                    if 0 <= j < len(w.ids):
                        self.arms[n].append((w, i, j))

    def meets(self, n):
        """Three or more arms of real streets (a driveway makes no crossing)."""
        return sum(w.kind != "service" for w, _, _ in self.arms[n]) >= 3

    def cuts(self, w):
        """Where junctions interrupt a road, sidewalks' rule of add_streets."""
        got = sorted((w.cum[i] - self.half[n] - w.sw - 0.5, w.cum[i] + self.half[n] + w.sw + 0.5)
                     for i, n in enumerate(w.ids) if self.degree[n] >= 3)
        out, pos = [], 0.0
        for a, b in got:
            if a > pos:
                out.append((pos, a))
            pos = max(pos, b)
        if pos < w.len:
            out.append((pos, w.len))
        return [(a, b) for a, b in out if b - a >= 3]

    def back(self, n, arm, far):
        """The street leading to junction n by an arm, from n outwards: points, until `far` metres or the next junction."""
        w, i, j = arm
        pts, left = [self.place[n]], far
        while True:
            a, b = pts[-1], w.pts[j]
            l = math.dist(a, b)
            pts.append(b)
            left -= l
            node = w.ids[j]
            if left <= 0 or self.meets(node):
                return pts, left <= 0
            on = [(v, p, q) for v, p, q in self.arms[node] if v.kind != "service" and v.ids[q] != w.ids[i]]
            if not on:
                return pts, False
            w, i, j = on[0]


def along(pts, d):
    for a, b in zip(pts, pts[1:]):
        l = math.dist(a, b)
        if l >= d and l > 0:
            return (a[0] + (b[0] - a[0]) * d / l, a[1] + (b[1] - a[1]) * d / l), ((b[0] - a[0]) / l, (b[1] - a[1]) / l)
        d -= l
    return None


def drives_in(arm):
    """Whether traffic on this arm runs towards the junction."""
    w, i, j = arm
    return not w.oneway or j < i


def approaches(net, lights, inside):
    """Each street that stops at a traffic light: (junction, arm)."""
    found = {}
    for n, way in lights.items():
        if n not in net.place or not inside(net.place[n]):
            continue
        for arm in net.arms[n]:
            w, i, j = arm
            if w.kind == "service":
                continue
            if net.meets(n):
                if drives_in(arm):
                    found[(n, w.ids[j])] = arm
                continue
            # the light stands before the crossing: follow the traffic to it
            if w.oneway and j < i or way == "forward" and j < i or way == "backward" and j > i:
                continue
            m, run, came = n, 0.0, arm
            while run < 40:
                w, i, j = came
                run += math.dist(w.pts[i], w.pts[j])
                m = w.ids[j]
                if net.meets(m):
                    found[(m, w.ids[i])] = (w, j, i)
                    break
                on = [(v, p, q) for v, p, q in net.arms[m] if v.kind != "service" and v.ids[q] != w.ids[i]]
                if not on:
                    break
                came = on[0]
    return found


def box(net, nodes):
    """The yellow box over a crossing of two wide streets: its four corners, or None."""
    arms = [(w, tuple((w.pts[j][k] - w.pts[i][k]) / (math.dist(w.pts[i], w.pts[j]) or 1) for k in (0, 1)))
            for n in nodes for w, i, j in net.arms[n] if w.kind != "service" and w.w >= 8]
    if not arms:
        return None
    u = max(arms, key=lambda a: a[0].w)[1]
    cross = lambda a, b: abs(a[0] * b[1] - a[1] * b[0])
    v = max(arms, key=lambda a: cross(u, a[1]))[1]
    if cross(u, v) < 0.64:
        return None
    sides = []
    for d, other in ((u, v), (v, u)):
        nrm, vals = (-d[1], d[0]), []
        for n in nodes:
            own = [w.w / 2 for w, i, j in net.arms[n] if w.kind != "service" and w.w >= 8 for e in
                   [((w.pts[j][0] - w.pts[i][0]), (w.pts[j][1] - w.pts[i][1]))]
                   if cross(d, e) < cross(other, e)]
            if own:
                at = net.place[n][0] * nrm[0] + net.place[n][1] * nrm[1]
                vals += [at - max(own), at + max(own)]
        if not vals:
            return None
        lo, hi = min(vals) + 0.4, max(vals) - 0.4
        if not 6 <= hi - lo <= 42:
            return None
        sides.append((nrm, lo, hi))
    (p, a0, a1), (q, b0, b1) = sides
    det = p[0] * q[1] - p[1] * q[0]
    return [((a * q[1] - b * p[1]) / det, (b * p[0] - a * q[0]) / det) for a, b in ((a0, b0), (a1, b0), (a1, b1), (a0, b1))]


def within(p, ring):
    sides = [(b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) for a, b in zip(ring, ring[1:] + ring[:1])]
    return all(v > 0 for v in sides) or all(v < 0 for v in sides)


ARROWS = {"through": 1, "left": 2, "slight_left": 2, "sharp_left": 2, "right": 4, "slight_right": 4, "sharp_right": 4, "reverse": 8}


def arrows(w, out):
    def lay(spec, first, back):
        for k, lane in enumerate(spec.split("|")):
            code = 0
            for s in lane.split(";"):
                code |= ARROWS.get(s, 0)
            o = first + (k + 0.5) * step
            if not code or abs(o) > w.w / 2:
                continue
            for d in spots:
                p, u = w.at(d if back else w.len - d)
                if back:
                    u = (-u[0], -u[1])
                out.append(dm((p[0] + u[1] * o, p[1] - u[0] * o)) + [turn(u), code])
    spots = [d for d in (16.0, 52.0) if d < w.len - 8] or ([w.len / 2] if w.len > 9 else [])
    for key, back in (("turn:lanes", False), ("turn:lanes:forward", False), ("turn:lanes:backward", True)):
        spec = w.t.get(key)
        if not spec or (key == "turn:lanes") != w.oneway:
            continue
        step = w.w / w.lanes
        # offsets run to the right of the direction of travel
        lay(spec, -w.w / 2 if w.oneway else w.w / 2 - step * len(spec.split("|")), back)


def side(pts, o):
    """The line `o` metres to the right."""
    out = []
    for i, p in enumerate(pts):
        a, b = pts[max(0, i - 1)], pts[min(len(pts) - 1, i + 1)]
        l = math.dist(a, b) or 1
        out.append((p[0] + (b[1] - a[1]) / l * o, p[1] - (b[0] - a[0]) / l * o))
    return out


def district(name, ways, lights):
    s, w, n, e = C["DISTRICTS"][name]
    (x0, y0), (x1, y1) = local(w, s), local(e, n)
    inside = lambda p: x0 < p[0] < x1 and y0 < p[1] < y1
    near = lambda q: any(x0 - 60 < p[0] < x1 + 60 and y0 - 60 < p[1] < y1 + 60 for p in q.pts)
    net = Net([q for q in ways if near(q)])
    out = defaultdict(list)
    flat = lambda pts: [v for p in pts for v in dm(p)]
    # traffic lights, their stop lines and the boxes between them
    lit = approaches(net, lights, inside)
    for (j, _), arm in lit.items():
        way = arm[0]
        pts, whole = net.back(j, arm, 24)
        if not whole and sum(math.dist(a, b) for a, b in zip(pts, pts[1:])) < 20:
            continue  # between the two halves of an avenue
        at = along(pts, net.half[j] + way.sw + 1.4)
        if not at or not inside(at[0]):
            continue
        (px, py), u = at
        u = (-u[0], -u[1])  # as the traffic runs
        half = way.w / 2
        mid, span = (0.0, way.w) if way.oneway else (half / 2, half)
        out["stop"].append(dm((px + u[1] * mid, py - u[0] * mid)) + [turn(u), round(span * 10 - 6)])
        k = half + 0.8
        mast = (px + u[1] * k, py - u[0] * k)
        if all(math.dist(mast, m) > 6 for m in out["_mast"]):
            out["_mast"].append(mast)
            out["light"].append(dm(mast) + [turn(u), round(min(span * 0.62, 7.0) * 10)])
    todo = {j for j, _ in lit}
    if name == "pasay-moa":  # boxes at unlit crossings too: street_pasay_064
        todo |= {q for q in net.place if inside(net.place[q]) and net.meets(q) and sum(v.w >= 12 for v, _, _ in net.arms[q]) >= 4}
    while todo:
        group, edge = [], [todo.pop()]
        while edge:
            q = edge.pop()
            group.append(q)
            close = {r for r in todo if math.dist(net.place[q], net.place[r]) < 30}
            todo -= close
            edge += close
        ring = box(net, group)
        if ring:
            out["box"].append(flat(ring))
    looks = LOOKS.get(name, {})
    for way in net.ways:
        if not any(inside(p) for p in way.pts) or way.len < 8:
            continue
        arrows(way, out["arrow"])
        pieces = net.cuts(way)
        # lane lines where the model's texture has none: wide streets that the map ranks low (BGC's avenues)
        if way.kind in WALKED and way.kind not in LINED and number(way.t.get("lanes")) >= 3 and way.t.get("lane_markings") != "no":
            for a, b in pieces:
                for k in range(1, way.lanes):
                    mid = not way.oneway and way.lanes % 2 == 0 and k == way.lanes // 2
                    out["lane"].append([1 if mid else 0] + flat(side(way.part(a, b), -way.w / 2 + way.w * k / way.lanes)))
        bike = [o for o, keys in ((1, ("cycleway:right", "cycleway:both", "cycleway")), (-1, ("cycleway:left", "cycleway:both", "cycleway")))
                if any(way.t.get(k) == "lane" for k in keys) and (o > 0 or not way.oneway or way.t.get("cycleway:left") == "lane")]
        mine = looks.get(way.name, [])
        for a, b in pieces:
            line = way.part(a, b)
            for o in bike if "posts" not in mine else []:
                if way.w >= 6:
                    out["bike"].append(flat(side(line, o * (way.w / 2 - 1.7))))
            if b - a < 8:
                continue
            for o in (1, -1):
                median = o < 0 and way.median
                if "fence" in mine and median:
                    out["fence"].append(flat(side(line, o * (way.w / 2 + 1.45))))
                if "palms" in mine and median:
                    d = a + 5
                    while d < b - 3:
                        out["palm"].append(dm(side([way.at(d)[0], way.at(d + 1)[0]], o * (way.w / 2 + 1.45))[0]))
                        d += 27.0
                if "rail" in mine and not median:
                    out["rail"].append(flat(side(line, o * (way.w / 2 + 0.6))))
                if "hedge" in mine and not median and way.sw:
                    out["hedge"].append(flat(side(line, o * (way.w / 2 + 0.95))))
                if "posts" in mine and o > 0:
                    out["post"].append(flat(side(line, way.w / 2 - way.w / way.lanes)))
                if median or not way.sw:
                    continue
                tall = way.w >= 11
                for kind, yes, gap, first in (("lamp", tall, 32.0, 10.0), ("globe", "globe" in mine, 26.0, 22.0 if o > 0 else 9.0)):
                    d = a + min(first, (b - a) / 2)
                    while yes and d < b - 4:
                        p, u = way.at(d)
                        k = o * (way.w / 2 + (0.7 if kind == "lamp" else 1.1))
                        out[kind].append(dm((p[0] + u[1] * k, p[1] - u[0] * k)) + [turn((-u[1] * o, u[0] * o))])
                        d += gap
    del out["_mast"]
    # inside a box the street is bare but for the box
    out["arrow"] = [v for v in out["arrow"] if not any(within(v, [b[i:i + 2] for i in (0, 2, 4, 6)]) for b in out["box"])]
    for k in ("lamp", "globe", "arrow", "palm"):
        out[k] = [v for v in out[k] if inside((v[0] / 10, -v[1] / 10))]
    with open(os.path.join(OUT, f"{name}.details.json"), "w", encoding="utf8") as f:
        json.dump({"attribution": "Map data (c) OpenStreetMap contributors", **{k: v for k, v in sorted(out.items()) if v}}, f, separators=(",", ":"))
    print(name, {k: len(v) for k, v in sorted(out.items())}, os.path.getsize(f.name) // 1024, "KB")


if __name__ == "__main__":
    everything = read(sys.argv[1])
    for d in sys.argv[2:] or list(C["DISTRICTS"]):
        district(d, *everything)
