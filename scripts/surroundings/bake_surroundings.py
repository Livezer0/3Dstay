"""Bake Metro Manila's surroundings for the 3D Studio: Manila Bay, Laguna de Bay, the Pasig and other
rivers, the hills and mountains on the horizon, and the skyline of the towers around the districts.

    pip install shapely pyarrow numpy
    python3 scripts/surroundings/bake_surroundings.py            # writes public/geo/metro-manila.json

Sources (downloaded once into .cache/surroundings/, delete that folder to refresh):
  - Overture Maps base theme (land, water, land cover) and buildings theme: OpenStreetMap and other open
    data, ODbL / CDLA. Only the row groups that overlap Metro Manila are read, over HTTP range requests.

Frame: metres from METRO_ORIGIN (14.5547, 121.0244), x east and y north (the app turns y into -z).
"""
import argparse
import glob
import json
import math
import os
import pickle
import sys

import numpy as np
import pyarrow.compute as pc
import shapely
from shapely import wkb
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, box
from shapely.ops import unary_union
from shapely.strtree import STRtree

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from overture import read  # noqa: E402

RELEASE = "2026-12-16.0"
LAT0, LNG0 = 14.5547, 121.0244
MLAT, MLNG = 110540.0, 111320.0 * math.cos(math.radians(LAT0))
SEA_BOX = (120.55, 14.08, 121.50, 15.03)    # sea, lake, terrain and land cover (covers the terrain grid)
WATER_BOX = (120.80, 14.40, 121.20, 14.75)  # rivers, canals, ponds
TOWER_BOX = (120.90, 14.45, 121.15, 14.70)  # towers on the skyline
TERRAIN_HALF, TERRAIN_N = 50000.0, 201      # +-50 km, a vertex every 500 m
CACHE = ".cache/surroundings"
COVER = {"urban": 0, "crop": 1, "grass": 1, "shrub": 2, "forest": 3, "mangrove": 3, "wetland": 4, "barren": 5}


def log(*a):
    print("[surroundings]", *a, flush=True)


def to_m(lng, lat):
    return (lng - LNG0) * MLNG, (lat - LAT0) * MLAT


def proj(g):
    return shapely.transform(g, lambda c: (c - np.array([LNG0, LAT0])) * np.array([MLNG, MLAT]))


def overture(typ, bbox, columns, keep, version=""):
    """Rows of one Overture type inside bbox, cached as a pickle of (fields..., shapely geometry).
    version names the cache file, so a change of columns downloads afresh."""
    path = os.path.join(CACHE, f"{typ.replace('/', '_')}{version}.pkl")
    if os.path.exists(path):
        return pickle.load(open(path, "rb"))
    w, s, e, n = bbox
    out = []
    for t in read(f"release/{RELEASE}/{typ}/", bbox, columns + ["bbox"]):
        b = t.column("bbox").combine_chunks()
        m = pc.and_(pc.and_(pc.less_equal(b.field("xmin"), e), pc.greater_equal(b.field("xmax"), w)),
                    pc.and_(pc.less_equal(b.field("ymin"), n), pc.greater_equal(b.field("ymax"), s)))
        t = t.filter(m)
        cols = [t.column(c).to_pylist() for c in columns]
        for row in zip(*cols):
            item = keep(dict(zip(columns, row)))
            if item is not None:
                out.append(item)
    os.makedirs(CACHE, exist_ok=True)
    pickle.dump(out, open(path, "wb"))
    log(typ, len(out), "features")
    return out


def line_width(sub, tags):
    """Width of a river or canal centre line: Metro Manila's creeks and esteros are narrow, even when
    OpenStreetMap calls them rivers (the big rivers are mapped as areas)."""
    try:
        return max(2.0, float(str(tags.get("width", "")).split()[0]))
    except (ValueError, IndexError):
        pass
    name = str(tags.get("name", "")).lower()
    if "creek" in name:
        return 7.0
    if "estero" in name:
        return 12.0
    return 14.0 if sub == "river" else 7.0


def polys(g):
    if g.is_empty:
        return []
    if isinstance(g, Polygon):
        return [g]
    if isinstance(g, MultiPolygon):
        return list(g.geoms)
    return [p for p in getattr(g, "geoms", []) if isinstance(p, Polygon)]


def enc_poly(p):
    """[outer, hole, ...], each a flat [x, y, x, y, ...] list in metres (0.1 m)."""
    rings = [p.exterior] + list(p.interiors)
    return [[round(v, 1) for c in r.coords[:-1] for v in c] for r in rings]


def not_shared(towers):
    """Leaves out skyline towers standing on a corrected building that two district models draw (Makati City
    Hall is in makati and in mandaluyong): one of the two is outside its own district's edge, so the skyline
    block would show inside it."""
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")
    checked, drawn = set(), {}
    for f in glob.glob(os.path.join(root, "scripts/blender/checked/*.json")):
        checked |= set(json.load(open(f))["buildings"])
    for f in glob.glob(os.path.join(root, "public/models/*.buildings.json")):
        for b in json.load(open(f))["buildings"]:
            if b["id"] in checked:
                drawn.setdefault(b["id"], []).append(Polygon(list(zip(b["p"][::2], [-z for z in b["p"][1::2]]))).buffer(0))
    shared = [ps[0] for ps in drawn.values() if len(ps) > 1]
    keep = []
    for t in towers:
        p = Polygon(list(zip(t["p"][::2], t["p"][1::2]))).buffer(0)
        if not any(p.intersects(s) and p.intersection(s).area > 0.5 * p.area for s in shared):
            keep.append(t)
    return keep


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="public/geo/metro-manila.json")
    args = ap.parse_args()

    # ---- sea: everything in SEA_BOX that is not land (Overture's coastline-derived land polygons) ----
    land = overture("theme=base/type=land", SEA_BOX, ["subtype", "class", "geometry"],
                    lambda r: (r["subtype"], wkb.loads(r["geometry"])) if r["subtype"] == "land" else None)
    clip = box(*SEA_BOX)
    # the coarse world-scale land multipolygon also covers the bay: keep the detailed ones only
    landu = unary_union([g for _, g in land if g.geom_type in ("Polygon", "MultiPolygon") and g.area < 20])
    sea = proj(clip.difference(landu))
    near = Point(0, 0).buffer(9000)
    sea = unary_union([sea.intersection(near).simplify(4), sea.difference(near).simplify(40)])
    sea_polys = [p for p in polys(sea) if p.area > 20000]
    log("sea", len(sea_polys), "polygons,", sum(len(p.exterior.coords) for p in sea_polys), "points")

    # ---- lakes, rivers, ponds ----
    water = overture("theme=base/type=water", WATER_BOX, ["subtype", "class", "source_tags", "geometry"],
                     lambda r: (r["subtype"], r["class"], dict(r["source_tags"] or []), wkb.loads(r["geometry"])),
                     version="-v2")
    lakes, rivers, lines = [], [], []
    for sub, cls, tags, g in water:
        if tags.get("tunnel") not in (None, "no") or tags.get("covered") == "yes" or tags.get("layer", "0").startswith("-"):
            continue  # culverts and covered esteros run under the streets
        if sub == "lake" and g.area > 1e-5:
            lakes.append(proj(g.intersection(clip)).simplify(30))
        elif g.geom_type in ("Polygon", "MultiPolygon") and sub in ("river", "canal", "stream"):
            rivers.append(proj(g).simplify(2.5))
        elif g.geom_type in ("Polygon", "MultiPolygon") and sub in ("water", "reservoir", "pond") and cls not in ("wastewater",):
            gp = proj(g)
            if gp.area > 15000:
                lakes.append(gp.simplify(4))
        elif g.geom_type == "LineString" and (sub, cls) in (("river", "river"), ("canal", "canal")):
            lines.append((line_width(sub, tags), proj(g)))
    river_u = unary_union(rivers).buffer(3)
    line_out = []
    for w, ln in lines:
        rest = ln.difference(river_u)  # skip centrelines of rivers that are mapped as areas
        for part in getattr(rest, "geoms", [rest]):
            if isinstance(part, LineString) and part.length > 40 and part.distance(Point(0, 0)) < 16000:
                line_out.append({"w": w, "p": [round(v, 1) for c in part.simplify(2).coords for v in c]})
    lake_polys = [p for g in lakes for p in polys(g) if p.area > 15000]
    river_polys = [p for g in rivers for p in polys(g) if p.area > 300]
    log("lakes/ponds", len(lake_polys), "rivers", len(river_polys), "river lines", len(line_out))

    # ---- terrain: land cover here; bake_elevation.py puts the heights in afterwards ----
    cover = overture("theme=base/type=land_cover", SEA_BOX, ["subtype", "cartography", "geometry"],
                     lambda r: (r["subtype"], wkb.loads(r["geometry"])) if (r["cartography"] or {}).get("min_zoom", 0) >= 8 else None)
    cov_geoms = [proj(g) for _, g in cover]
    cov_tree = STRtree(cov_geoms)
    sea_tree = STRtree(sea_polys + lake_polys)
    n, half = TERRAIN_N, TERRAIN_HALF
    step = 2 * half / (n - 1)
    cs = []
    for j in range(n):
        y = half - j * step  # north, row 0 at the top
        for i in range(n):
            x = -half + i * step
            pt = Point(x, y)
            if len(sea_tree.query(pt, predicate="intersects")):
                cs.append(6)
                continue
            d = math.hypot(x, y)
            hit = cov_tree.query(pt, predicate="intersects")
            cs.append(COVER.get(cover[hit[0]][0], 1) if len(hit) else (0 if d < 25000 else 1))
    log("terrain", n, "x", n)

    # ---- skyline: towers 28 m and up around the districts ----
    def keep_tower(r):
        h = r["height"] or (r["num_floors"] * 3.2 if r["num_floors"] else None)
        return (float(h), wkb.loads(r["geometry"])) if h and h >= 28 else None

    towers = overture("theme=buildings/type=building", TOWER_BOX, ["height", "num_floors", "geometry"], keep_tower)
    tw = []
    for h, g in towers:
        for p in polys(proj(g)):
            p = p.simplify(1.5)
            if p.area < 80 or len(p.exterior.coords) > 40:
                p = p.minimum_rotated_rectangle if p.area >= 80 else None
            if p is None or p.is_empty:
                continue
            ring = p.exterior
            if not ring.is_ccw:
                ring = LineString(list(ring.coords)[::-1])
            tw.append({"h": round(min(h, 320.0), 1), "p": [round(v, 1) for c in list(ring.coords)[:-1] for v in c]})
    tw = not_shared(tw)
    log("towers", len(tw))

    out = {
        "frame": "metres from origin; x east, y north (the app maps y to -z)",
        "origin": {"lat": LAT0, "lng": LNG0},
        "attribution": "Overture Maps Foundation, OpenStreetMap contributors (ODbL), ESA WorldCover (CC BY 4.0)",
        "terrain": {"n": n, "half": half, "h": [0] * len(cs), "c": cs},
        "sea": [enc_poly(p) for p in sea_polys],
        "lakes": [enc_poly(p) for p in lake_polys],
        "rivers": [enc_poly(p) for p in river_polys],
        "riverLines": line_out,
        "towers": tw,
    }
    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with open(args.out, "w") as f:
        json.dump(out, f, separators=(",", ":"))
    log("wrote", args.out, f"({os.path.getsize(args.out) / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
