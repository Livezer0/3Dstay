#!/usr/bin/env python3
"""Collect every named building of the built districts into public/geo/buildings.json, for the site's search.

  python3 scripts/blender/building_index.py

Reads ncr-cities.json and building-names.json (more names, see building_names.py) here, public/models/<slug>.buildings.json and .json. build-districts.sh runs it after building; run it by
hand after building a single district. Needs nothing but Python.
"""
import json
import math
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, "..", "..")
MODELS, OUT = os.path.join(ROOT, "public", "models"), os.path.join(ROOT, "public", "geo", "buildings.json")


def areas():
    """Area name by district file name, from DISTRICT_SLUG in the app."""
    with open(os.path.join(ROOT, "components", "studio", "DistrictModel.tsx"), encoding="utf8") as f:
        block = re.search(r"DISTRICT_SLUG[^{]*\{(.*?)\}", f.read(), re.S).group(1)
    return {slug: name for name, slug in re.findall(r'"?([^":\n]+?)"?:\s*"([a-z-]+)"', block)}


# areas named after a part of a city
CITY_OF = {"BGC": "Taguig", "Pasay MOA": "Pasay", "Cubao": "Quezon City", "Malate": "Manila", "Binondo": "Manila", "Alabang": "Muntinlupa"}


class Cities:
    """The city a point is in, from ncr-cities.json (OpenStreetMap boundaries). Manila and Navotas, whose
    boundaries run out into the bay and were cut off there, are what is left on the coast."""

    def __init__(self):
        with open(os.path.join(HERE, "ncr-cities.json"), encoding="utf8") as f:
            self.rings = [(name, list(zip(r[0::2], r[1::2]))) for name, rings in json.load(f)["cities"].items() for r in rings]

    def at(self, lat, lng, area):
        for name, ring in self.rings:
            inside = False
            for (ax, ay), (bx, by) in zip(ring, ring[-1:] + ring[:-1]):
                if (ay > lat) != (by > lat) and lng < (bx - ax) * (lat - ay) / (by - ay) + ax:
                    inside = not inside
            if inside:
                return name
        if lng > 121.02:
            return area  # just outside Metro Manila
        return "Navotas" if lat > 14.636 else "Manila"


def main():
    names, best, cities, towns = [], {}, Cities(), []
    with open(os.path.join(HERE, "building-names.json"), encoding="utf8") as f:
        more = json.load(f)
    for slug, area in areas().items():
        path = os.path.join(MODELS, slug + ".buildings.json")
        if not os.path.exists(path):
            continue
        with open(path, encoding="utf8") as f:
            rows = json.load(f)["buildings"]
        with open(os.path.join(MODELS, slug + ".json"), encoding="utf8") as f:
            meta = json.load(f)
        lat0, lng0, b = meta["origin"]["lat"], meta["origin"]["lng"], meta["bounds"]
        mid = ((b["south"] + b["north"]) / 2, (b["west"] + b["east"]) / 2)
        names.append(area.strip())
        for r in rows:
            r["n"] = r.get("n") or more["names"].get(r["id"])
            if not r["n"]:
                continue
            n = len(r["p"]) // 2
            lat = lat0 - sum(r["p"][1::2]) / n / 110540
            lng = lng0 + sum(r["p"][0::2]) / n / (111320 * math.cos(math.radians(lat0)))
            city = cities.at(lat, lng, CITY_OF.get(names[-1], names[-1]))
            if city not in towns:
                towns.append(city)
            # districts overlap a little: the one of its own city has it, else the one with it nearest the middle
            off = math.hypot(lat - mid[0], lng - mid[1]) + (0 if CITY_OF.get(names[-1], names[-1]) == city else 1)
            if r["id"] not in best or off < best[r["id"]][0]:
                best[r["id"]] = (off, [r["n"], len(names) - 1, r["id"], round(lat, 5), round(lng, 5), r["h"], r.get("l") or 0, r.get("k") or "", towns.index(city), more["also"].get(r["id"], "")])
    # several parts of one building share its name: keep the tallest
    out = []
    for _, row in sorted(best.values(), key=lambda v: -v[1][5]):
        # (towers of one compound share it too, but are buildings of their own)
        near = [o for o in out if o[0] == row[0] and row[5] < o[5] * 0.7 and abs(o[3] - row[3]) < 0.0012 and abs(o[4] - row[4]) < 0.0012]
        if not near:
            out.append(row)
    out.sort(key=lambda r: r[0].lower())
    with open(OUT, "w", encoding="utf8") as f:
        json.dump({"areas": names, "cities": towns, "b": out}, f, ensure_ascii=False, separators=(",", ":"))
    print(f"[buildings] {len(out)} named buildings in {len(names)} districts, {os.path.getsize(OUT) // 1024} KB")


if __name__ == "__main__":
    main()
