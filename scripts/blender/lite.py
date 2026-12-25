"""Writes the light version of a district that the studio shows when another district (or All) is open.

    python3 scripts/blender/lite.py            # every district in public/models
    python3 scripts/blender/lite.py makati     # one

Reads public/models/<slug>.json, <slug>.buildings.json and styles/<slug>.json, writes public/models/<slug>.lite.json
and <slug>.houses.json, which the site only fetches once the camera is near.
build_district.py does this by itself at the end of a build. Plain Python, no Blender needed.

Format (all lengths in decimetres, x east, z south, from the metro origin):
  bounds   [south, west, north, east] in degrees
  colors   wall colours
  towers   for each building of 9 m and up: [height, colour index, 1 if glass + 2 * bottom, x, z, dx, dz, dx, dz, ...]
           a tower on a podium, or with setbacks, has one line per block (shapes/<slug>.json, from the build)
<slug>.houses.json holds the lower buildings as boxes: a flat list of (x, z, length, width, angle in 0.01 rad, height)
"""

import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import checked  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
MODELS = os.path.join(HERE, "..", "..", "public", "models")
LOW_M = 9.0
GLASS = ("#7fa3b8", "#6d94ad", "#8fb0bd", "#5f87a3", "#7aa8a8", "#93a9b8")  # office towers without a photo
WALLS = ("#d9d6cf", "#cfccc6", "#e2ddd2", "#c9c5bd", "#d6cbb8", "#c4c6c8")  # the rest
OFFICE = {"office", "commercial", "bank", "government"}


def box(p):
    """Smallest-area rectangle around a footprint: centre, sides and angle."""
    pts = list(zip(p[::2], p[1::2]))
    best = None
    for (ax, az), (bx, bz) in zip(pts, pts[1:] + pts[:1]):
        if math.hypot(bx - ax, bz - az) < 0.5:
            continue
        a = math.atan2(bz - az, bx - ax)
        c, s = math.cos(a), math.sin(a)
        us, vs = [x * c + z * s for x, z in pts], [z * c - x * s for x, z in pts]
        u0, u1, v0, v1 = min(us), max(us), min(vs), max(vs)
        if best is None or (u1 - u0) * (v1 - v0) < best[0]:
            u, v = (u0 + u1) / 2, (v0 + v1) / 2
            best = ((u1 - u0) * (v1 - v0), u * c - v * s, u * s + v * c, u1 - u0, v1 - v0, a)
    return best[1:] if best else None


def read_styles(path):
    """The photo readings of a district, plus those of its neighbours: a building on the border is in two models
    and must look the same, and be as tall, in both. The district's own reading wins, unless only the other one
    has a measured height."""
    out = {}
    folder = os.path.dirname(path)
    others = sorted(n for n in os.listdir(folder) if n.endswith(".json") and n != os.path.basename(path))
    for name in [*others, os.path.basename(path)]:
        if os.path.exists(os.path.join(folder, name)):
            with open(os.path.join(folder, name)) as f:
                for key, style in json.load(f).get("buildings", {}).items():
                    if key not in out or style.get("h") or not out[key].get("h"):
                        out[key] = style
    out.update({key: checked.as_style(spec, out.get(key)) for key, spec in checked.read().items()})
    return out


def write_lite(slug, models=MODELS):
    with open(os.path.join(models, f"{slug}.buildings.json")) as f:
        buildings = json.load(f)["buildings"]
    with open(os.path.join(models, f"{slug}.json")) as f:
        b = json.load(f)["bounds"]
    bounds = [b["south"], b["west"], b["north"], b["east"]]
    styles = read_styles(os.path.join(HERE, "styles", f"{slug}.json"))
    shapes = {}
    path = os.path.join(HERE, "shapes", f"{slug}.json")
    if os.path.exists(path):
        with open(path) as f:
            shapes = json.load(f)
    colors, towers, houses = [], [], []
    dm = lambda v: int(round(v * 10))  # noqa: E731
    for i, b in enumerate(buildings):
        p, h = b["p"], b["h"]
        if len(p) < 6:
            continue
        if h < LOW_M:
            r = box(p)
            if r:
                x, z, l, w, a = r
                houses += [dm(x), dm(z), dm(l), dm(w), int(round(a * 100)), dm(h)]
            continue
        st = styles.get(b.get("id"))
        pick = int("".join(c for c in str(b.get("id", i)) if c.isdigit()) or i) // 7
        if st:
            glass = st.get("facade") == "glass" or st.get("pattern") == "curtain"
            color = st.get("glass" if glass else "wall") or WALLS[pick % len(WALLS)]
        else:
            glass = h >= 24 and (b.get("k") in OFFICE or (b.get("k") is None and pick % 3 == 0))
            color = (GLASS if glass else WALLS)[pick % len(GLASS if glass else WALLS)]
        if color not in colors:
            colors.append(color)
        for low, top, *p in shapes.get(b.get("id")) or [[0, h, *p]]:
            q = [dm(v) for v in p]
            row = [dm(top), colors.index(color), int(glass) + 2 * dm(low), q[0], q[1]]
            for k in range(2, len(q), 2):
                row += [q[k] - q[k - 2], q[k + 1] - q[k - 1]]
            towers.append(row)
    out = os.path.join(models, f"{slug}.lite.json")
    with open(out, "w") as f:
        json.dump({"bounds": bounds, "colors": colors, "towers": towers}, f, separators=(",", ":"))
    with open(os.path.join(models, f"{slug}.houses.json"), "w") as f:
        json.dump(houses, f, separators=(",", ":"))
    return len(towers), len(houses) // 6, os.path.getsize(out)


if __name__ == "__main__":
    names = sys.argv[1:] or sorted(n[: -len(".buildings.json")] for n in os.listdir(MODELS) if n.endswith(".buildings.json"))
    for name in names:
        t, h, size = write_lite(name)
        print(f"{name}: {t} towers, {h} houses, {size / 1e3:.0f} kB")
