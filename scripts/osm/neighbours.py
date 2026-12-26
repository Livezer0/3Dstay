#!/usr/bin/env python3
"""The real houses just outside each district, for components/studio/Outskirts.tsx.

  python3 scripts/osm/neighbours.py metro-manila.osm.pbf            # every district
  python3 scripts/osm/neighbours.py metro-manila.osm.pbf cubao      # one

Every building OpenStreetMap has within RING_M of a district's edge, and outside all districts, as the box that
fits its outline: written to public/geo/around/<district>.bin, 8 bytes each (int16 east and north of the
district's middle in 0.2 m, uint8 length and width in 0.5 m, uint8 direction in 256ths of half a turn, uint8
height in 0.5 m). Buildings of 28 m and up are left out: the skyline (metro-manila.json) draws those.
Buildings a district model already draws (one across its edge) are left out too, or they would stand there twice.
Heights the map lacks are a plausible one to three floors, always the same for the same building.

Needs `pip install osmium numpy`. See README.md in this folder for where to get the .osm.pbf.
"""
import ast
import glob
import json
import math
import os
import sys

import numpy as np
import osmium

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "..", "public", "geo", "around")
RING_M = 900.0
FLOOR_M = 3.1
M_LAT = 110540.0


def districts():
    """DISTRICTS (south, west, north, east) read from build_district.py, which only runs inside Blender."""
    with open(os.path.join(HERE, "..", "blender", "build_district.py"), encoding="utf8") as f:
        for node in ast.parse(f.read()).body:
            if isinstance(node, ast.Assign) and getattr(node.targets[0], "id", "") == "DISTRICTS":
                return ast.literal_eval(node.value)
    raise SystemExit("DISTRICTS not found")


def drawn():
    """Map numbers of the ways that stand in a district model."""
    out = set()
    for path in glob.glob(os.path.join(HERE, "..", "..", "public", "models", "*.buildings.json")):
        with open(path, encoding="utf8") as f:
            out.update(int(b["id"][4:]) for b in json.load(f)["buildings"] if b["id"].startswith("way/"))
    return out


def number(v):
    try:
        return float(str(v).split()[0].replace("m", ""))
    except (ValueError, IndexError):
        return None


def height(t, i, area):
    h = number(t.get("height", ""))
    if h:
        return h
    floors = number(t.get("building:levels", ""))
    if floors:
        return floors * FLOOR_M + 0.8
    dice = (i * 2654435761 % 4294967296) / 4294967296
    if area > 900:  # halls, schools, markets
        return 7.0 + 4.0 * dice
    return 3.4 + 4.4 * dice if dice < 0.93 or area < 90 else 10.0 + 4.0 * (dice - 0.93) / 0.07


def box(p):
    """Middle, length, width and direction of the smallest box round an outline, shrunk to the outline's area."""
    best = None
    d = np.diff(p, axis=0)
    for a in {round(math.atan2(y, x) % (math.pi / 2), 2) for x, y in d if math.hypot(x, y) > 1.5} or {0.0}:
        c, s = math.cos(a), math.sin(a)
        u, v = p[:, 0] * c + p[:, 1] * s, -p[:, 0] * s + p[:, 1] * c
        L, W = np.ptp(u), np.ptp(v)
        if best is None or L * W < best[0]:
            mu, mv = (u.min() + u.max()) / 2, (v.min() + v.max()) / 2
            best = (L * W, mu * c - mv * s, mu * s + mv * c, L, W, a)
    full, x, y, L, W, a = best
    area = abs(np.sum(p[:-1, 0] * p[1:, 1] - p[1:, 0] * p[:-1, 1])) / 2
    if W > L:
        L, W, a = W, L, a + math.pi / 2
    k = math.sqrt(max(0.45, min(1.0, area / max(full, 1.0))))
    return x, y, L * k, W * k, a % math.pi, area


class Reader(osmium.SimpleHandler):
    def __init__(self, zones, names):
        super().__init__()
        self.zones, self.out, self.drawn = zones, {n: [] for n in names}, drawn()

    def way(self, w):
        if "building" not in w.tags or w.tags["building"] in ("no", "roof", "construction") or w.id in self.drawn:
            return
        geo = [(n.location.lon, n.location.lat) for n in w.nodes if n.location.valid()]
        if len(geo) < 4:
            return
        lon, lat = geo[0]
        if any(s <= lat <= n and w_ <= lon <= e for s, w_, n, e in self.zones.values()):
            return
        for name, rows in self.out.items():
            s, w_, n, e = self.zones[name]
            mid_lat, mid_lon = (s + n) / 2, (w_ + e) / 2
            m_lon = 111320.0 * math.cos(math.radians(mid_lat))
            if math.hypot(max(w_ - lon, lon - e, 0) * m_lon, max(s - lat, lat - n, 0) * M_LAT) > RING_M:
                continue
            p = np.array([((x - mid_lon) * m_lon, (y - mid_lat) * M_LAT) for x, y in geo])
            x, y, L, W, a, area = box(p)
            h = height(w.tags, w.id, area)
            if area < 12 or h >= 28:
                continue
            rows.append((x / 0.2, y / 0.2, min(255, L / 0.5), min(255, max(4, W / 0.5)), int(a / math.pi * 256) % 256, min(255, h / 0.5)))


def main():
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    zones = districts()
    names = sys.argv[2:] or list(zones)
    reader = Reader(zones, names)
    reader.apply_file(sys.argv[1], locations=True)
    os.makedirs(OUT, exist_ok=True)
    row = np.dtype([("x", "<i2"), ("y", "<i2"), ("l", "u1"), ("w", "u1"), ("a", "u1"), ("h", "u1")])
    for name, rows in reader.out.items():
        data = np.array([tuple(int(round(v)) for v in r) for r in rows], dtype=row)
        data.tofile(os.path.join(OUT, f"{name}.bin"))
        print(f"{name}: {len(rows)} buildings, {data.nbytes / 1024:.0f} KB", flush=True)


main()
