#!/usr/bin/env python3
"""Cut the districts' map data out of an OpenStreetMap file (.osm.pbf) instead of asking the Overpass servers.

  python3 scripts/osm/extract_districts.py metro-manila.osm.pbf OUT_DIR             # every district
  python3 scripts/osm/extract_districts.py metro-manila.osm.pbf OUT_DIR marikina    # one

Writes OUT_DIR/<district>.json with the same elements the Overpass query in build_district.py returns, so
each file can be built with:  blender -b -P scripts/blender/build_district.py -- --district marikina --input FILE

Needs `pip install osmium`. See README.md in this folder for where to get the .osm.pbf.
"""
import ast
import json
import os
import sys

import osmium

HERE = os.path.dirname(os.path.abspath(__file__))
LEISURE = {"park", "garden", "golf_course", "pitch", "playground"}
NATURAL = {"water", "wood", "scrub", "grassland", "beach", "sand"}
LANDUSE = {"grass", "recreation_ground", "village_green", "forest", "meadow", "cemetery", "reservoir",
           "construction", "brownfield", "greenfield"}


def builder_constants():
    """DISTRICTS and ROAD_WIDTH, read from build_district.py (which only runs inside Blender)."""
    with open(os.path.join(HERE, "..", "blender", "build_district.py"), encoding="utf8") as f:
        tree = ast.parse(f.read())
    found = {}
    for node in tree.body:
        if isinstance(node, ast.Assign) and getattr(node.targets[0], "id", "") in ("DISTRICTS", "ROAD_WIDTH"):
            found[node.targets[0].id] = ast.literal_eval(node.value)
    return found["DISTRICTS"], set(found["ROAD_WIDTH"])


def area_tags(t):
    return (t.get("natural") in NATURAL or t.get("leisure") in LEISURE or t.get("landuse") in LANDUSE
            or t.get("amenity") in ("parking", "grave_yard"))


def wanted_way(t, roads):
    return ("building" in t or "building:part" in t or area_tags(t)
            or t.get("highway") in roads or t.get("highway") in ("pedestrian", "cycleway")
            or t.get("railway") in ("rail", "light_rail", "subway", "monorail")
            or t.get("waterway") in ("riverbank", "river", "canal", "stream", "drain"))


def wanted_relation(t):
    return t.get("type") == "multipolygon" and ("building" in t or "building:part" in t or area_tags(t) or t.get("waterway") == "riverbank")


class Reader(osmium.SimpleHandler):
    def __init__(self, roads):
        super().__init__()
        self.roads = roads
        self.members = set()
        self.ways = {}
        self.relations = []
        self.trees = []

    def node(self, n):
        if n.tags.get("natural") == "tree":
            self.trees.append({"type": "node", "id": n.id, "lat": n.location.lat, "lon": n.location.lon, "tags": dict(n.tags)})

    def way(self, w):
        tags = dict(w.tags)
        keep = wanted_way(tags, self.roads)
        if keep or w.id in self.members:
            geom = [{"lat": n.location.lat, "lon": n.location.lon} for n in w.nodes if n.location.valid()]
            if len(geom) >= 2:
                self.ways[w.id] = (tags, geom, keep)


class Relations(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.found = []

    def relation(self, r):
        tags = dict(r.tags)
        if wanted_relation(tags):
            self.found.append((r.id, tags, [(m.ref, m.role) for m in r.members if m.type == "w"]))


def touches(geom, box):
    south, west, north, east = box
    lats, lons = [g["lat"] for g in geom], [g["lon"] for g in geom]
    return min(lats) <= north and max(lats) >= south and min(lons) <= east and max(lons) >= west


def main():
    if len(sys.argv) < 3:
        raise SystemExit(__doc__)
    source, out = sys.argv[1:3]
    districts, roads = builder_constants()
    names = sys.argv[3:] or list(districts)
    rels = Relations()
    rels.apply_file(source)
    reader = Reader(roads)
    reader.members = {ref for _, _, ms in rels.found for ref, _ in ms}
    reader.apply_file(source, locations=True)
    os.makedirs(out, exist_ok=True)
    for name in names:
        box = districts[name]
        els = [{"type": "way", "id": i, "tags": t, "geometry": g} for i, (t, g, keep) in reader.ways.items() if keep and touches(g, box)]
        for i, t, ms in rels.found:
            parts = [{"type": "way", "ref": ref, "role": role, "geometry": reader.ways[ref][1]} for ref, role in ms if ref in reader.ways]
            if any(touches(p["geometry"], box) for p in parts):
                els.append({"type": "relation", "id": i, "tags": t, "members": parts})
        els += [n for n in reader.trees if box[0] <= n["lat"] <= box[2] and box[1] <= n["lon"] <= box[3]]
        with open(os.path.join(out, f"{name}.json"), "w") as f:
            json.dump({"elements": els}, f)
        print(f"{name}: {len(els)} elements, {sum('building' in e['tags'] for e in els)} buildings", flush=True)


main()
