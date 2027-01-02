"""Street names for the site: public/models/<slug>.streets.json, written by build_district.py.

Pieces of road with the same name that touch, or run side by side (the two sides of an avenue), are one
street, so that pointing at any piece lights up the whole of it. Two streets that only share a name stay apart.
"""
import json
import math
import re
from collections import Counter
from difflib import SequenceMatcher

# How much a street matters: 0 expressway, 1 main road, 2 through road, 3 street, 4 lane, 5 walking street.
RANK = {"motorway": 0, "trunk": 1, "primary": 1, "secondary": 2, "tertiary": 2, "unclassified": 3, "residential": 3,
        "living_street": 4, "service": 4, "pedestrian": 5}
SAME_M = 45  # pieces of one name nearer than this are one street

SHORT = {"st": "street", "ave": "avenue", "av": "avenue", "rd": "road", "blvd": "boulevard", "hwy": "highway", "ext": "extension",
         "gen": "general", "sen": "senator", "pres": "president", "dr": "doctor", "atty": "attorney", "sgt": "sergeant", "capt": "captain"}


def words_of(name):
    """The words that tell a name apart: initials say nothing new."""
    words = re.sub(r"[^\w]+", " ", name.lower()).split()
    return {SHORT.get(w, w) for w in words if len(w) > 2 or w in SHORT or w[0].isdigit()}


def alike(a, b):
    """Legazpi and Legaspi."""
    return SequenceMatcher(None, " ".join(sorted(a)), " ".join(sorted(b))).ratio() > 0.88


def other_names(name, tags):
    """(also called, formerly) from the tags of all pieces, leaving out what only spells the same name another way."""
    seen = [words_of(name)]

    def first(keys):
        for key in keys:
            found = Counter(n.strip() for t in tags for n in str(t.get(key, "")).split(";") if n.strip())
            for other, _ in found.most_common():
                words = words_of(other)
                if words and not any(words <= s or s <= words or alike(words, s) for s in seen):
                    seen.append(words)
                    return other
        return None

    return first(("alt_name", "official_name", "loc_name")), first(("old_name",))


def points_along(pts, step=15.0):
    out = [pts[0]]
    for (ax, ay), (bx, by) in zip(pts, pts[1:]):
        n = max(1, math.ceil(math.hypot(bx - ax, by - ay) / step))
        out += [(ax + (bx - ax) * i / n, ay + (by - ay) * i / n) for i in range(1, n + 1)]
    return out


def join(pieces):
    """Groups pieces (lists of points) of one name into streets."""
    parent = list(range(len(pieces)))

    def root(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    cells = {}
    for i, pts in enumerate(pieces):
        for x, y in points_along(pts):
            cx, cy = int(x // SAME_M), int(y // SAME_M)
            for gx in (cx - 1, cx, cx + 1):
                for gy in (cy - 1, cy, cy + 1):
                    for j, px, py in cells.get((gx, gy), ()):
                        if math.hypot(px - x, py - y) < SAME_M:
                            parent[root(i)] = root(j)
            cells.setdefault((cx, cy), []).append((i, x, y))
    groups = {}
    for i in range(len(pieces)):
        groups.setdefault(root(i), []).append(i)
    return list(groups.values())


def write_streets(roads, path, attribution):
    """roads: (points in metres [x east, y north], width, highway kind, tags, deck heights or None).
    The file: streets with n name, k rank, a also called, f formerly, and l their pieces: w width, p points
    [x, z], z = -north, y deck height at each point (flyovers only), all in decimetres."""
    dm = lambda v: int(round(v * 10))  # noqa: E731
    named = {}
    for pts, width, kind, t, zs in roads:
        name = " ".join(str(t.get("name", "")).split())
        if name and kind.replace("_link", "") in RANK and len(pts) > 1:
            named.setdefault(name, []).append((pts, width, kind, t, zs))
    streets = []
    for name in sorted(named):
        rows = named[name]
        for group in join([r[0] for r in rows]):
            mine = [rows[i] for i in group]
            length = {}
            for pts, _, kind, _, _ in mine:
                k = RANK[kind.replace("_link", "")]
                length[k] = length.get(k, 0) + sum(math.dist(a, b) for a, b in zip(pts, pts[1:]))
            street = {"n": name, "k": max(length, key=length.get)}
            for key, other in zip("af", other_names(name, [r[3] for r in mine])):
                if other:
                    street[key] = other
            street["l"] = []
            for pts, width, _, _, zs in mine:
                line = {"w": dm(width), "p": [v for x, y in pts for v in (dm(x), dm(-y))]}
                if zs:
                    line["y"] = [dm(z) for z in zs]
                street["l"].append(line)
            streets.append(street)
    with open(path, "w", encoding="utf8") as f:
        json.dump({"attribution": attribution, "streets": streets}, f, ensure_ascii=False, separators=(",", ":"))
    return len(streets)
