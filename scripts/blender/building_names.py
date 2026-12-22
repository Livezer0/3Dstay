#!/usr/bin/env python3
"""Find names for the taller buildings that OpenStreetMap leaves unnamed on their outline.

  python scripts/blender/building_names.py --osm ncr.osm.pbf        (needs osmium shapely pyarrow)

The name is often there, but on the compound (landuse=residential "Park Terraces"), on a part of the
building, or in the addresses of the shops inside (addr:housename). What is still unnamed then is looked up
in Overture Maps' places (landmarks, condominiums and hotels whose point lies on the building). Named towers
get their compound's name as a second one ("Sutherland Tower": "Acqua Private Residences"). Writes
building-names.json here; building_index.py adds these names to the search. Names only: nothing in the
models changes. Data: OpenStreetMap contributors (ODbL), Overture Maps Foundation (CDLA Permissive 2.0).
"""
import argparse
import collections
import glob
import json
import math
import os
import re
import urllib.request

import osmium
import pyarrow.compute as pc
import pyarrow.dataset as ds
import pyarrow.fs as fs
import shapely
from shapely.strtree import STRtree

HERE = os.path.dirname(os.path.abspath(__file__))
MODELS = os.path.join(HERE, "..", "..", "public", "models")
LAT0, LNG0 = 14.5547, 121.0244
MX, MY = 111320 * math.cos(math.radians(LAT0)), 110540
TALL = 18  # metres: a compound's name is not given to its houses, guard posts and club house

PLACE_KINDS = {"historic_site", "condominium", "apartment", "hotel", "real_estate_service"}
IS_BUILDING = re.compile(r"\b(residen|tower|condo|suites?\b|plaza|cent(er|re)\b|building|bldg|heights|terraces?|gardens?\b|parksuites|mansions?|hotel|parkview|place\b|square|villas?\b|lofts?\b|flats\b|house\b|\d+ \w+ (road|street|avenue)$)", re.I)
NOT_A_NAME = re.compile(r"[,|@#:/]|\s[-–]\s|\b(for|rent|sale|unit|units|room|rooms|studio|1br|2br|br|bedroom|near|by|at|in|agent|broker|marketing|showroom|pmo|admin|office of|branch|clinic|residents|homeowners|association|site|parking|taxi|entrance|gym|pool|lobby|condotel|airbnb|staycation|budget|affordable|cheap|smdc|dmci|leasing|sales|rentals?|realty|properties|corporation|corp|inc|services?|hub|cafe|restaurant|spa|church|school|formerly|under construction|soon)\b", re.I)


def metres(g):
    return shapely.transform(g, lambda p: (p - [LNG0, LAT0]) * [MX, MY])


class Osm(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.wkb, self.compounds, self.parts, self.votes = osmium.geom.WKBFactory(), [], [], []

    def node(self, o):
        if "addr:housename" in o.tags:
            self.votes.append((o.tags["addr:housename"], shapely.Point((o.location.lon - LNG0) * MX, (o.location.lat - LAT0) * MY)))

    def area(self, o):
        t = o.tags
        name = t.get("name")
        homes = t.get("landuse") == "residential" or t.get("residential") == "apartments"
        building = "building" in t or "building:part" in t
        if not name or not (homes or building):
            return
        try:
            g = metres(shapely.from_wkb(bytes.fromhex(self.wkb.create_multipolygon(o))))
        except RuntimeError:
            return
        if building:
            self.parts.append((name, g.representative_point()))
        elif 400 < g.area < 80_000:
            self.compounds.append((name, g))


def places():
    base = "https://overturemaps-us-west-2.s3.amazonaws.com/?list-type=2&prefix=release/&delimiter=/"
    with urllib.request.urlopen(base, timeout=60) as r:
        release = sorted(re.findall(r"<Prefix>release/([^<]+)/</Prefix>", r.read().decode()))[-1]
    s3 = fs.S3FileSystem(anonymous=True, region="us-west-2", proxy_options=os.environ.get("HTTPS_PROXY"))
    table = ds.dataset(f"overturemaps-us-west-2/release/{release}/theme=places/type=place/", filesystem=s3, format="parquet").to_table(
        filter=(pc.field("bbox", "xmin") > 120.9) & (pc.field("bbox", "xmax") < 121.14) & (pc.field("bbox", "ymin") > 14.35) & (pc.field("bbox", "ymax") < 14.78) & (pc.field("confidence") >= 0.85),
        columns=["names", "basic_category", "confidence", "bbox"])
    for r in table.to_pylist():
        name = (r["names"] or {}).get("primary") or ""
        if r["basic_category"] in PLACE_KINDS and 4 <= len(name) <= 48 and IS_BUILDING.search(name) and not NOT_A_NAME.search(name):
            yield name, r["confidence"], shapely.Point((r["bbox"]["xmin"] - LNG0) * MX, (r["bbox"]["ymin"] - LAT0) * MY)


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--osm", required=True, help="an OpenStreetMap extract that covers Metro Manila (.osm.pbf)")
    args = a.parse_args()

    named, bare = {}, {}
    for path in glob.glob(os.path.join(MODELS, "*.buildings.json")):
        with open(path, encoding="utf8") as f:
            for b in json.load(f)["buildings"]:
                pts = list(zip(b["p"][0::2], (-z for z in b["p"][1::2])))
                (named if b.get("n") else bare)[b["id"]] = (b.get("n"), b["h"], shapely.make_valid(shapely.Polygon(pts)))
    ids = [i for i, b in bare.items() if b[1] >= TALL]
    shapes = [bare[i][2] for i in ids]
    tree = STRtree(shapes)
    named_tree = STRtree([b[2] for b in named.values()])
    print(f"{len(ids)} unnamed buildings of {TALL} m and more")

    osm = Osm()
    osm.apply_file(args.osm, locations=True)
    out, how = {}, collections.Counter()

    def give(i, name, source):
        if ids[i] not in out:
            out[ids[i]] = " ".join(name.split())
            how[source] += 1

    for name, p in osm.parts:
        for i in tree.query(p, predicate="within"):
            give(i, name, "part")
    votes = collections.defaultdict(collections.Counter)
    for name, p in osm.votes:
        for i in tree.query(p, predicate="within"):
            votes[i][name.strip()] += 1
    for i, c in votes.items():
        name, n = c.most_common(1)[0]
        if n / sum(c.values()) >= 0.6 and re.search(r"[A-Za-z]{3}", name):
            give(i, name, "addresses")
    for name, g in sorted(osm.compounds, key=lambda c: c[1].area):  # the smallest compound round a building
        inside = [i for i in tree.query(g) if g.contains(shapes[i].representative_point())]
        top = max((bare[ids[i]][1] for i in inside), default=0)
        for i in inside:
            if bare[ids[i]][1] >= top * 0.45:
                give(i, name, "compound")
    for name, _, p in sorted(places(), key=lambda q: -q[1]):
        i = tree.nearest(p)
        off = shapes[i].distance(p)
        # points are a little off: up to 20 m beside the building, if no named one is nearer
        if off < 20 and off <= named_tree.geometries[named_tree.nearest(p)].distance(p):
            give(i, name, "places")
    # the compound a tower belongs to, unless its own name says so already
    also = {}
    every = [(i, out.get(i) or b[0], b[2]) for i, b in list(named.items()) + list(bare.items()) if b[1] >= TALL and (i in out or b[0])]
    all_tree = STRtree([e[2] for e in every])
    word = lambda s: set(re.findall(r"[a-z0-9]{3,}", s.lower())) - {"the", "tower", "towers", "residences", "residence", "condominium"}
    for name, g in sorted(osm.compounds, key=lambda c: c[1].area):
        for k in all_tree.query(g):
            i, own, shape = every[k]
            if i in also or not g.contains(shape.representative_point()) or not word(name) - word(own):
                continue
            if i in out and re.fullmatch(r"(tower|building|bldg\.?|block|phase) \w{1,3}", own, re.I):
                out[i] = f"{name} {own}"
            else:
                also[i] = name
    print(f"{len(also)} towers also get their compound's name")
    with open(os.path.join(HERE, "building-names.json"), "w", encoding="utf8") as f:
        json.dump({"source": "OpenStreetMap contributors (ODbL), Overture Maps Foundation (CDLA Permissive 2.0)", "names": dict(sorted(out.items())), "also": dict(sorted(also.items()))}, f, ensure_ascii=False, indent=0)
    print(f"{len(out)} names found:", dict(how))


if __name__ == "__main__":
    main()
