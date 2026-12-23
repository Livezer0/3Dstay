"""How high each area of the site lies: lib/area-elevation.json, from the ground the 3D scene stands on.

    pip install numpy shapely
    python3 scripts/surroundings/area_elevation.py

Run it after bake_elevation.py. `typical` is the median height of the area's land in metres above mean sea
level, `low` and `high` leave out the lowest and highest 5 %. An area named after a city covers the whole
city (scripts/blender/ncr-cities.json), any other one its 3D district. The bay is left out.
"""
import gzip
import json
import math
import re
import struct

import numpy as np
import shapely

LAT0, LNG0 = 14.5547, 121.0244
MLAT, MLNG = 110540.0, 111320.0 * math.cos(math.radians(LAT0))
DRY = 0.5  # bake_elevation.py draws no land under this


def main():
    with open("public/geo/elevation.bin", "rb") as f:
        raw = gzip.decompress(f.read())
    nx, ny, west, north, step = (v / d for v, d in zip(struct.unpack("<5i", raw[4:24]), (1, 1, 10, 10, 10)))
    h = np.frombuffer(raw[24:], "<i2").reshape(int(ny), int(nx)).astype(int)
    h[:, 0] = np.cumsum(h[:, 0])
    h = np.cumsum(h, axis=1) / 10
    lng, lat = np.meshgrid(LNG0 + (west + np.arange(nx) * step) / MLNG, LAT0 + (north - np.arange(ny) * step) / MLAT)

    with open("components/studio/DistrictModel.tsx", encoding="utf8") as f:
        table = re.search(r"DISTRICT_SLUG[^{]*\{(.*?)\}", f.read(), re.S).group(1)
    slugs = {a or b: s for a, b, s in re.findall(r'(?:"([^"]+)"|(\w+|[^\s",:]+)):\s*"([^"]+)"', table)}
    with open("scripts/blender/ncr-cities.json", encoding="utf8") as f:
        cities = json.load(f)["cities"]
    out = {}
    for area, slug in slugs.items():
        if area in cities:
            inside = np.zeros(h.shape, bool)
            for ring in cities[area]:
                inside ^= shapely.contains_xy(shapely.Polygon(np.array(ring).reshape(-1, 2)), lng, lat)
        else:
            with open(f"public/models/{slug}.json", encoding="utf8") as f:
                b = json.load(f)["bounds"]
            inside = (lat >= b["south"]) & (lat <= b["north"]) & (lng >= b["west"]) & (lng <= b["east"])
        v = h[inside & (h >= DRY)]
        low, typical, high = (round(float(q)) for q in np.percentile(v, (5, 50, 95)))
        out[area] = {"typical": typical, "low": low, "high": high}
        print(f"{area:12} {'city' if area in cities else 'district':9} {typical:3} m  ({low} to {high})")
    with open("lib/area-elevation.json", "w", encoding="utf8") as f:
        f.write("{\n" + ",\n".join(f"  {json.dumps(a, ensure_ascii=False)}: {json.dumps(v)}" for a, v in out.items()) + "\n}\n")


if __name__ == "__main__":
    main()
