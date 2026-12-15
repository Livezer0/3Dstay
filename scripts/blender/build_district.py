"""
Manila3D Stays: build a styled 3D district of Metro Manila in Blender (headless) and export it as
a .glb for the website's 3D Studio.

Run (from the repo root):
    blender -b -P scripts/blender/build_district.py -- --district makati
Options:
    --district makati|bgc|pasay-moa   preset area (same areas as the app)
    --bbox S,W,N,E                    custom area instead of a preset (degrees)
    --name NAME                       output name for a custom bbox
    --input FILE.json                 use a saved Overpass JSON instead of downloading
    --out DIR                         output folder (default public/models)
    --overpass URL                    try this Overpass server first (on top of the built-in list)
    --no-draco                        do not Draco-compress (bigger file, faster to build)

Data: (c) OpenStreetMap contributors, ODbL. Buildings are styled by type (condo, office, house,
shop...), so they look like Metro Manila, but they are not exact copies of each building.

Frame: Blender X = east, Y = north, Z = up, meters, origin at METRO_ORIGIN (same as the app).
The glTF exporter turns this into three.js +X east, -Z north, +Y up.
"""

import bpy
import bmesh
import json
import math
import os
import random
import sys
import time
import urllib.parse
import urllib.request

import numpy as np

# ------------------------------------------------------------------------------------------------
# Settings
# ------------------------------------------------------------------------------------------------
METRO_ORIGIN = (14.5547, 121.0244)
M_PER_DEG_LAT = 110_540.0
M_PER_DEG_LNG = 111_320.0 * math.cos(math.radians(METRO_ORIGIN[0]))
FLOOR_M = 3.1

DISTRICTS = {
    # south, west, north, east: around the app's listed towers with ~650 m margin
    "makati": (14.552, 121.006, 14.572, 121.034),
    "bgc": (14.547, 121.039, 14.5645, 121.061),
    "pasay-moa": (14.528, 120.978, 14.5445, 120.996),
}

# Public Overpass servers, tried in order (each with retries). Add your own with --overpass URL.
OVERPASS = [
    "https://overpass-api.de/api/interpreter",
    "https://lz4.overpass-api.de/api/interpreter",
    "https://z.overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass.osm.jp/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]
ROUNDS = 3  # passes over the whole server list
BACKOFF_S = [0, 20, 60]  # wait before each pass

ROAD_WIDTH = {
    "motorway": 22, "trunk": 18, "primary": 14, "secondary": 11, "tertiary": 9,
    "motorway_link": 8, "trunk_link": 8, "primary_link": 7, "secondary_link": 7, "tertiary_link": 7,
    "unclassified": 7, "residential": 6, "service": 4, "living_street": 5,
}
LINED_ROADS = {"motorway", "trunk", "primary", "secondary", "tertiary"}


def log(*a):
    print("[manila3d]", *a, flush=True)


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    opts = {"district": "makati", "bbox": None, "name": None, "input": None, "out": "public/models", "draco": True}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a in ("--district", "--bbox", "--name", "--input", "--out"):
            opts[a[2:]] = argv[i + 1]
            i += 2
        elif a == "--overpass":
            OVERPASS.insert(0, argv[i + 1])
            i += 2
        elif a == "--no-draco":
            opts["draco"] = False
            i += 1
        else:
            raise SystemExit(f"Unknown option {a}")
    if opts["bbox"]:
        s, w, n, e = (float(v) for v in opts["bbox"].split(","))
        opts["bounds"] = (s, w, n, e)
        opts["name"] = opts["name"] or "custom"
    else:
        if opts["district"] not in DISTRICTS:
            raise SystemExit(f"Unknown district {opts['district']}; use one of {', '.join(DISTRICTS)} or --bbox")
        opts["bounds"] = DISTRICTS[opts["district"]]
        opts["name"] = opts["name"] or opts["district"]
    return opts


def local(lat, lon):
    return ((lon - METRO_ORIGIN[1]) * M_PER_DEG_LNG, (lat - METRO_ORIGIN[0]) * M_PER_DEG_LAT)


# ------------------------------------------------------------------------------------------------
# OpenStreetMap download
# ------------------------------------------------------------------------------------------------
def overpass_query(bounds):
    s, w, n, e = bounds
    bb = f"{s},{w},{n},{e}"
    roads = "|".join(ROAD_WIDTH)
    return (
        f"[out:json][timeout:180];("
        f'way["building"]({bb});'
        f'way["highway"~"^({roads})$"]({bb});'
        f'way["railway"~"^(rail|light_rail|subway|monorail)$"]({bb});'
        f'way["natural"~"^(water|wood|scrub|grassland|beach|sand)$"]({bb});'
        f'way["waterway"~"^(riverbank|river|canal|stream|drain)$"]({bb});'
        f'way["leisure"~"^(park|garden|golf_course|pitch|playground)$"]({bb});'
        f'way["landuse"~"^(grass|recreation_ground|village_green|forest|meadow|cemetery|reservoir)$"]({bb});'
        f'way["amenity"="grave_yard"]({bb});'
        # Big areas (cemeteries, large parks, wide rivers, complex buildings) are multipolygon relations.
        f'relation["type"="multipolygon"]["building"]({bb});'
        f'relation["type"="multipolygon"]["natural"~"^(water|wood|scrub|grassland|beach|sand)$"]({bb});'
        f'relation["type"="multipolygon"]["waterway"="riverbank"]({bb});'
        f'relation["type"="multipolygon"]["leisure"~"^(park|garden|golf_course|pitch|playground)$"]({bb});'
        f'relation["type"="multipolygon"]["landuse"~"^(grass|recreation_ground|village_green|forest|meadow|cemetery|reservoir)$"]({bb});'
        f'relation["type"="multipolygon"]["amenity"="grave_yard"]({bb});'
        f'node["natural"="tree"]({bb});'
        f");out tags geom;"
    )


def assemble_rings(lines):
    """Join a multipolygon's outer member ways (lists of (lat, lon)) into closed rings."""
    key = lambda p: (round(p[0], 7), round(p[1], 7))  # noqa: E731
    pool = [list(l) for l in lines if len(l) >= 2]
    rings = []
    while pool:
        cur = pool.pop(0)
        while key(cur[0]) != key(cur[-1]):
            for i, seg in enumerate(pool):
                if key(seg[0]) == key(cur[-1]):
                    cur += seg[1:]
                elif key(seg[-1]) == key(cur[-1]):
                    cur += seg[-2::-1]
                elif key(seg[-1]) == key(cur[0]):
                    cur = seg[:-1] + cur
                elif key(seg[0]) == key(cur[0]):
                    cur = seg[:0:-1] + cur
                else:
                    continue
                pool.pop(i)
                break
            else:
                break  # open ring (member outside the download): close it as is
        if len(cur) >= 3:
            rings.append(cur)
    return rings


def element_shapes(el):
    """Point lists (lat, lon) for a way, or each outer ring of a multipolygon relation."""
    if el.get("type") == "way":
        geom = el.get("geometry") or []
        return [[(g["lat"], g["lon"]) for g in geom if g]] if len(geom) >= 2 else []
    if el.get("type") == "relation":
        outers = [
            [(g["lat"], g["lon"]) for g in m.get("geometry") or [] if g]
            for m in el.get("members", [])
            if m.get("type") == "way" and m.get("role", "outer") in ("outer", "")
        ]
        return assemble_rings(outers)
    return []


def check_overpass(data):
    """Raise if an Overpass answer is an error page, a timeout, or empty."""
    if not isinstance(data, dict) or not isinstance(data.get("elements"), list):
        raise ValueError("not an Overpass JSON answer")
    remark = str(data.get("remark", ""))
    if "runtime error" in remark.lower() or "timed out" in remark.lower():
        raise ValueError(f"server gave up: {remark[:160]}")
    if not any(el.get("tags", {}).get("building") for el in data["elements"]):
        raise ValueError(f"answer has no buildings ({len(data['elements'])} elements)")


def download(bounds, cache_file):
    if os.path.exists(cache_file):
        log("using cached OpenStreetMap data", cache_file, "(delete it to download fresh data)")
        with open(cache_file) as f:
            return json.load(f)
    body = urllib.parse.urlencode({"data": overpass_query(bounds)}).encode()
    failures = []
    for rnd in range(ROUNDS):
        if BACKOFF_S[rnd]:
            log(f"all servers failed, waiting {BACKOFF_S[rnd]}s before pass {rnd + 1} of {ROUNDS}...")
            time.sleep(BACKOFF_S[rnd])
        for url in OVERPASS:
            try:
                log(f"downloading OpenStreetMap data from {url} (pass {rnd + 1}, can take a minute)")
                req = urllib.request.Request(url, data=body, headers={"User-Agent": "Manila3DStays/0.1 (blender city builder)"})
                with urllib.request.urlopen(req, timeout=240) as r:
                    data = json.loads(r.read().decode())
                check_overpass(data)
            except Exception as e:  # noqa: BLE001 - try the next server
                failures.append(f"{url}: {e}")
                log("  failed:", e)
                continue
            log(f"  ok: {len(data['elements'])} elements")
            os.makedirs(os.path.dirname(cache_file), exist_ok=True)
            with open(cache_file, "w") as f:
                json.dump(data, f)
            return data
    raise SystemExit(
        "Could not download OpenStreetMap data from any server.\n  "
        + "\n  ".join(failures[-len(OVERPASS):])
        + "\nTry again in a few minutes, add a server with --overpass URL, or download the data yourself and use --input FILE.json"
    )

# ------------------------------------------------------------------------------------------------
# Geometry helpers
# ------------------------------------------------------------------------------------------------
def ring_area(pts):
    a = 0.0
    for i in range(len(pts)):
        x1, y1 = pts[i - 1]
        x2, y2 = pts[i]
        a += x1 * y2 - x2 * y1
    return a / 2.0


def clean_ring(pts):
    out = []
    for p in pts:
        if not out or (abs(p[0] - out[-1][0]) > 0.05 or abs(p[1] - out[-1][1]) > 0.05):
            out.append(p)
    if len(out) > 1 and abs(out[0][0] - out[-1][0]) < 0.05 and abs(out[0][1] - out[-1][1]) < 0.05:
        out.pop()
    if len(out) < 3 or abs(ring_area(out)) < 4:
        return None
    if ring_area(out) < 0:
        out.reverse()  # counter-clockwise seen from above
    return out


def centroid(pts):
    return (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))


def scale_ring(pts, k):
    cx, cy = centroid(pts)
    return [(cx + (x - cx) * k, cy + (y - cy) * k) for x, y in pts]


def convex_hull(pts):
    p = sorted(set(pts))
    if len(p) < 3:
        return p

    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

    lo, up = [], []
    for q in p:
        while len(lo) >= 2 and cross(lo[-2], lo[-1], q) <= 0:
            lo.pop()
        lo.append(q)
    for q in reversed(p):
        while len(up) >= 2 and cross(up[-2], up[-1], q) <= 0:
            up.pop()
        up.append(q)
    return lo[:-1] + up[:-1]


def min_rect(pts):
    """Minimum-area oriented rectangle: (cx, cy, half_long, half_short, angle of long axis)."""
    hull = convex_hull(pts)
    best = None
    for i in range(len(hull)):
        x1, y1 = hull[i - 1]
        x2, y2 = hull[i]
        ang = math.atan2(y2 - y1, x2 - x1)
        c, s = math.cos(-ang), math.sin(-ang)
        xs = [x * c - y * s for x, y in hull]
        ys = [x * s + y * c for x, y in hull]
        area = (max(xs) - min(xs)) * (max(ys) - min(ys))
        if best is None or area < best[0]:
            best = (area, ang, min(xs), max(xs), min(ys), max(ys))
    if best is None:
        return None
    _, ang, x0, x1, y0, y1 = best
    mx, my = (x0 + x1) / 2, (y0 + y1) / 2
    c, s = math.cos(ang), math.sin(ang)
    cx, cy = mx * c - my * s, mx * s + my * c
    hw, hh = (x1 - x0) / 2, (y1 - y0) / 2
    if hh > hw:
        return (cx, cy, hh, hw, ang + math.pi / 2, best[0])
    return (cx, cy, hw, hh, ang, best[0])


class MeshBuilder:
    """Collects faces with UVs and material slots into one Blender object."""

    def __init__(self, name):
        self.name = name
        self.bm = bmesh.new()
        self.uv = self.bm.loops.layers.uv.new("UVMap")
        self.mats = []
        self.faces = 0

    def slot(self, mat):
        if mat not in self.mats:
            self.mats.append(mat)
        return self.mats.index(mat)

    def face(self, coords, uvs, mat):
        try:
            verts = [self.bm.verts.new(c) for c in coords]
            f = self.bm.faces.new(verts)
        except ValueError:
            return
        f.material_index = self.slot(mat)
        for loop, uv in zip(f.loops, uvs):
            loop[self.uv].uv = uv
        self.faces += 1

    def quad(self, a, b, c, d, mat, uvs=((0, 0), (1, 0), (1, 1), (0, 1))):
        self.face([a, b, c, d], uvs, mat)

    def box(self, cx, cy, z0, sx, sy, sz, mat):
        x0, x1, y0, y1, z1 = cx - sx / 2, cx + sx / 2, cy - sy / 2, cy + sy / 2, z0 + sz
        ring = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
        self.prism(ring, z0, z1, mat, mat)

    def prism(self, ring, z0, z1, wall_mat, roof_mat, tile=(4.0, 3.0), u_off=0.0, bottom=False):
        """Extruded polygon (ring must be counter-clockwise) with walls UV-mapped in meters."""
        tw, th = tile
        run = u_off
        n = len(ring)
        for i in range(n):
            x1, y1 = ring[i]
            x2, y2 = ring[(i + 1) % n]
            seg = math.hypot(x2 - x1, y2 - y1)
            if seg < 0.01:
                continue
            u0, u1 = run / tw, (run + seg) / tw
            self.quad((x1, y1, z0), (x2, y2, z0), (x2, y2, z1), (x1, y1, z1), wall_mat,
                      ((u0, z0 / th), (u1, z0 / th), (u1, z1 / th), (u0, z1 / th)))
            run += seg
        if roof_mat is not None:
            self.face([(x, y, z1) for x, y in ring], [(x / 10, y / 10) for x, y in ring], roof_mat)
        if bottom:
            self.face([(x, y, z0) for x, y in reversed(ring)], [(x / 10, y / 10) for x, y in reversed(ring)], roof_mat or wall_mat)

    def flat(self, ring, z, mat, scale=10.0):
        self.face([(x, y, z) for x, y in ring], [(x / scale, y / scale) for x, y in ring], mat)

    def finish(self, collection):
        if self.faces == 0:
            self.bm.free()
            return None
        me = bpy.data.meshes.new(self.name)
        self.bm.to_mesh(me)
        self.bm.free()
        for m in self.mats:
            me.materials.append(m)
        obj = bpy.data.objects.new(self.name, me)
        collection.objects.link(obj)
        return obj


# ------------------------------------------------------------------------------------------------
# Procedural textures (image textures, so they survive glTF export)
# ------------------------------------------------------------------------------------------------
TEX_DIR = None


def make_image(name, arr):
    h, w, _ = arr.shape
    img = bpy.data.images.new(name, width=w, height=h, alpha=False)
    rgba = np.ones((h, w, 4), dtype=np.float32)
    lin = np.clip(arr, 0, 1)
    # Colors are built in linear space; PNG textures are stored as sRGB.
    rgba[:, :, :3] = np.where(lin <= 0.0031308, lin * 12.92, 1.055 * np.power(lin, 1 / 2.4) - 0.055)
    img.pixels.foreach_set(rgba.ravel())
    path = os.path.join(TEX_DIR, name + ".png")
    img.filepath_raw = path
    img.file_format = "PNG"
    img.save()
    return img


def srgb(hexstr):
    hexstr = hexstr.lstrip("#")
    c = [int(hexstr[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return np.array([(v / 12.92) if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c], dtype=np.float32)


def noise(h, w, amt, seed):
    rng = np.random.default_rng(seed)
    return (rng.random((h, w, 1), dtype=np.float32) - 0.5) * amt


def tex_condo(wall, seed):
    """2 floors x 2 bays (8 m x 6.2 m): painted concrete, slab lines, balconies, glass windows."""
    H = W = 256
    a = np.ones((H, W, 3), np.float32) * srgb(wall) + noise(H, W, 0.03, seed)
    lit = np.zeros((H, W, 3), np.float32)
    rng = random.Random(seed)
    for fl in range(2):
        y0 = fl * 128
        a[y0:y0 + 10] = srgb("#c9c6bf")  # slab edge
        for bay in range(2):
            x0 = bay * 128
            a[y0 + 26:y0 + 112, x0 + 18:x0 + 110] = srgb("#33424f")  # glass
            a[y0 + 26:y0 + 112, x0 + 62:x0 + 66] = srgb("#d9d6cf")  # mullion
            a[y0 + 26:y0 + 30, x0 + 18:x0 + 110] = srgb("#d9d6cf")
            a[y0 + 12:y0 + 16, x0 + 4:x0 + 124] = srgb("#5a6066")  # balcony rail
            a[y0 + 16:y0 + 40, x0 + 4:x0 + 6] = srgb("#5a6066")
            if rng.random() < 0.45:
                lit[y0 + 30:y0 + 112, x0 + 18:x0 + 110] = srgb("#ffd59a") * rng.uniform(0.6, 1.0)
    return a[::-1], lit[::-1]


def tex_office(glass, seed):
    """2 floors x 4 bays (6 m x 6.2 m): curtain wall with mullions and spandrels."""
    H = W = 256
    grad = np.linspace(0.85, 1.15, H, dtype=np.float32).reshape(H, 1, 1)
    a = np.ones((H, W, 3), np.float32) * srgb(glass) * grad + noise(H, W, 0.02, seed)
    lit = np.zeros((H, W, 3), np.float32)
    rng = random.Random(seed)
    for fl in range(2):
        y0 = fl * 128
        a[y0:y0 + 20] = srgb(glass) * 0.55  # spandrel
        for bay in range(4):
            x0 = bay * 64
            if rng.random() < 0.5:
                lit[y0 + 22:y0 + 126, x0 + 3:x0 + 61] = srgb("#e8f0ff") * rng.uniform(0.5, 0.9)
    for bay in range(5):
        x = min(W - 3, bay * 64)
        a[:, x:x + 3] = srgb("#b9c0c7")
    return a[::-1], lit[::-1]


def tex_house(wall, seed):
    """1 floor x 1 bay (5 m x 3 m): hollow-block wall with a jalousie window."""
    H = W = 128
    a = np.ones((H, W, 3), np.float32) * srgb(wall) + noise(H, W, 0.06, seed)
    lit = np.zeros((H, W, 3), np.float32)
    a[0:6] = srgb(wall) * 0.7
    a[40:96, 40:88] = srgb("#2e3338")
    for y in range(44, 96, 6):
        a[y:y + 2, 40:88] = srgb("#8c9196")
    if random.Random(seed).random() < 0.35:
        lit[44:92, 44:84] = srgb("#ffcf8a") * 0.8
    return a[::-1], lit[::-1]


def tex_road(lined, seed):
    """u across the road (0..1), v along it (12 m per tile)."""
    H, W = 256, 64
    a = np.ones((H, W, 3), np.float32) * srgb("#3c3f44") + noise(H, W, 0.05, seed)
    if lined:
        a[0:128, 30:34] = srgb("#e6e6e0")  # dashed centre line
        a[:, 2:4] = srgb("#d8d8d0")  # edge lines
        a[:, 60:62] = srgb("#d8d8d0")
    return a[::-1]


def tex_ground(color, seed, amt=0.05):
    H = W = 128
    return np.ones((H, W, 3), np.float32) * srgb(color) + noise(H, W, amt, seed)


def material(name, color=None, image=None, emit=None, rough=0.8, metal=0.0, alpha=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    if image is not None:
        tn = nt.nodes.new("ShaderNodeTexImage")
        tn.image = image
        nt.links.new(tn.outputs["Color"], bsdf.inputs["Base Color"])
    elif color is not None:
        c = srgb(color)
        bsdf.inputs["Base Color"].default_value = (float(c[0]), float(c[1]), float(c[2]), 1)
    if emit is not None:
        en = nt.nodes.new("ShaderNodeTexImage")
        en.image = emit
        key = "Emission Color" if "Emission Color" in bsdf.inputs else "Emission"
        nt.links.new(en.outputs["Color"], bsdf.inputs[key])
        if "Emission Strength" in bsdf.inputs:
            bsdf.inputs["Emission Strength"].default_value = 1.0
    return m


class Materials:
    """Palette tuned to an aerial reference photo of Makati: neutral white/grey towers, muted roofs."""
    def __init__(self):
        self.condo = []
        for i, c in enumerate(["#f2f2ef", "#e6e7e6", "#d8dadb", "#ecebe6", "#cfd3d6"]):
            base, lit = tex_condo(c, 100 + i)
            self.condo.append(material(f"facade_condo_{i}", image=make_image(f"condo_{i}", base), emit=make_image(f"condo_{i}_lit", lit), rough=0.7))
        self.office = []
        for i, c in enumerate(["#7f9fb0", "#6c93a0", "#5f8a94", "#557a92", "#86a2ad", "#8fa3b3"]):
            base, lit = tex_office(c, 200 + i)
            self.office.append(material(f"facade_office_{i}", image=make_image(f"office_{i}", base), emit=make_image(f"office_{i}_lit", lit), rough=0.25, metal=0.12))
        self.house = []
        for i, c in enumerate(["#e9e6df", "#dcd9d2", "#ece5d6", "#d3d6d6", "#e8dcd0", "#f1f0ec", "#c9c9c4"]):
            base, lit = tex_house(c, 300 + i)
            self.house.append(material(f"facade_house_{i}", image=make_image(f"house_{i}", base), emit=make_image(f"house_{i}_lit", lit), rough=0.9))
        self.house_pastel = []
        for i, c in enumerate(["#9fd3a8", "#8fc1e3", "#f0b6c0", "#f3dc8a", "#7fd1c7"]):
            base, lit = tex_house(c, 400 + i)
            self.house_pastel.append(material(f"facade_house_p{i}", image=make_image(f"house_p{i}", base), emit=make_image(f"house_p{i}_lit", lit), rough=0.9))
        self.crown_gold = material("crown_gold", color="#b8955a", rough=0.35, metal=0.8)
        self.crown_metal = material("crown_metal", color="#8d949a", rough=0.4, metal=0.6)
        self.roof_flat = material("roof_concrete", color="#b3b4b2", rough=0.95)
        self.roof_metal = [material(f"roof_metal_{i}", color=c, rough=0.55, metal=0.3)
                           for i, c in enumerate(["#9b5a4c", "#8a4e3c", "#6f7f86", "#9fa4a6", "#c4c6c4", "#5f7a78"])]
        self.road_lined = material("road_lined", image=make_image("road_lined", tex_road(True, 1)), rough=0.9)
        self.road_plain = material("road_plain", image=make_image("road_plain", tex_road(False, 2)), rough=0.9)
        self.concrete = material("concrete", color="#c2c3c1", rough=0.85)
        self.rail = material("rail_guideway", color="#9c9a95", rough=0.8)
        self.ground = material("ground", image=make_image("ground", tex_ground("#8f918d", 3)), rough=1.0)
        self.park = material("park", image=make_image("park", tex_ground("#5f7d55", 4, 0.08)), rough=1.0)
        self.water = material("water", color="#4a6a7c", rough=0.08, metal=0.2)
        self.trunk = material("tree_trunk", color="#6b5240", rough=0.9)
        self.leaves = [material(f"tree_leaves_{i}", color=c, rough=0.85) for i, c in enumerate(["#4a6b3e", "#557548", "#3f5e37"])]


# ------------------------------------------------------------------------------------------------
# City builders
# ------------------------------------------------------------------------------------------------
def building_height(t):
    def num(v):
        try:
            return float(str(v).split()[0].replace("m", ""))
        except (ValueError, IndexError):
            return None

    h = num(t.get("height", ""))
    if h and h > 0:
        return min(h, 450.0)
    lv = num(t.get("building:levels", ""))
    if lv and lv > 0:
        return min(lv * FLOOR_M + 1.0, 450.0)
    kind = t.get("building", "yes")
    if kind in ("house", "residential", "detached", "terrace", "semidetached_house"):
        return 6.5
    if kind in ("apartments",):
        return 12.5
    if kind in ("commercial", "retail", "office"):
        return 11.0
    if kind in ("industrial", "warehouse"):
        return 9.0
    if kind in ("church", "cathedral", "chapel"):
        return 14.0
    if kind in ("garage", "shed", "hut", "roof", "kiosk"):
        return 3.5
    return 7.0


def min_height(t):
    for k in ("min_height",):
        try:
            return float(str(t.get(k, "")).split()[0])
        except (ValueError, IndexError):
            pass
    try:
        return float(t.get("building:min_level", "")) * FLOOR_M
    except ValueError:
        return 0.0


# Official heights (m, to the architectural top) of Makati's tallest towers. OpenStreetMap often
# lacks them; matched by name (any alias, case-insensitive, contained in the OSM name tags).
LANDMARK_HEIGHTS = [
    (("estate makati",), 276.8),
    (("park central",), 276.0),
    (("pbcom", "philippine bank of communications"), 258.6),
    (("trump tower",), 250.7),
    (("shang salcedo",), 249.8),
    (("century spire",), 245.0),
    (("gramercy",), 243.9),
    (("discovery primea",), 238.8),
    (("alphaland makati place", "makati place"), 220.0),
    (("gt international", "gt tower"), 217.2),
]


def landmark_height(t):
    names = " | ".join(str(t.get(k, "")) for k in ("name", "name:en", "alt_name", "official_name", "old_name")).lower()
    if not names.strip(" |"):
        return None
    for aliases, height in LANDMARK_HEIGHTS:
        if any(a in names for a in aliases):
            return height
    return None


def is_office(t, rng, h=0.0):
    kind = t.get("building", "")
    name = t.get("name", "").lower()
    if kind in ("office",) or t.get("building:material") == "glass" or "office" in t:
        return True
    if any(w in name for w in ("residences", "residence", "suites", "condominium", "homes", "lofts")):
        return False
    if kind in ("apartments", "residential"):
        return False
    if any(w in name for w in ("tower", "center", "centre", "corporate", "plaza", "building", "bank")):
        return True
    # Makati's skyline is about half glass: tall unknown towers are glass more often.
    return rng.random() < (0.55 if h >= 60 else 0.35)


def add_building(mb, roofs, mats, ring, h, minh, t, oid):
    rng = random.Random(oid)
    area = abs(ring_area(ring))
    kind = t.get("building", "yes")
    if t.get("roof:shape") == "dome":
        pass
    if h >= 24:  # high-rise
        office = is_office(t, rng, h)
        facade = rng.choice(mats.office) if office else rng.choice(mats.condo)
        tile = (6.0, 2 * FLOOR_M) if office else (8.0, 2 * FLOOR_M)
        uoff = rng.random() * 20
        base = minh
        if area > 1500 and h > 60:
            podium = min(5, int(h / FLOOR_M / 4)) * FLOOR_M
            mb.prism(ring, minh, podium, rng.choice(mats.condo), mats.roof_flat, tile=(8.0, 2 * FLOOR_M), u_off=uoff)
            body = scale_ring(ring, 0.72)
            base = podium
        else:
            body = ring
        # Tall towers end in a real-style top: setbacks, a pyramid cap, a roof frame or a plant room.
        crown_kind = "plant"
        if h > 90:
            crown_kind = rng.choices(["setback", "pyramid", "frame", "plant"], weights=[3, 3, 2, 2])[0]
        if crown_kind == "setback":
            mid, upper = scale_ring(body, 0.84), scale_ring(body, 0.66)
            mb.prism(body, base, h * 0.86, facade, mats.roof_flat, tile=tile, u_off=uoff)
            mb.prism(mid, h * 0.86, h * 0.94, facade, mats.roof_flat, tile=tile, u_off=uoff)
            mb.prism(upper, h * 0.94, h, facade, mats.roof_flat, tile=tile, u_off=uoff)
            top_ring = upper
        else:
            mb.prism(body, base, h, facade, mats.roof_flat, tile=tile, u_off=uoff)
            top_ring = body
        cx, cy = centroid(top_ring)
        if crown_kind == "pyramid":
            cap = mats.crown_gold if rng.random() < 0.2 else rng.choice([mats.crown_metal, mats.concrete])
            rise = min(28.0, max(8.0, h * 0.09))
            cring = scale_ring(top_ring, 0.92)
            for i in range(len(cring)):
                (x1, y1), (x2, y2) = cring[i], cring[(i + 1) % len(cring)]
                roofs.face([(x1, y1, h), (x2, y2, h), (cx, cy, h + rise)], [(0, 0), (1, 0), (0.5, 1)], cap)
            if rng.random() < 0.6:
                mb.box(cx, cy, h + rise - 1, 0.9, 0.9, 14 + rng.random() * 12, mats.crown_metal)  # spire
        elif crown_kind == "frame":
            # parapet frame: open walls rising above the roof
            mb.prism(scale_ring(top_ring, 1.0), h, h + 7, mats.crown_metal, None)
            mb.prism(scale_ring(top_ring, 0.45), h, h + 4, mats.concrete, mats.roof_flat)
        else:
            plant = scale_ring(top_ring, 0.45)
            if abs(ring_area(plant)) > 10:
                mb.prism(plant, h, h + (6 if h > 100 else 4), mats.concrete, mats.roof_flat)
            if h > 150 and crown_kind != "setback":
                mb.box(cx, cy, h + 4, 1.2, 1.2, 18, mats.concrete)  # antenna
        return None
    # low-rise
    rect = min_rect(ring) if len(ring) >= 4 else None
    rectangular = rect is not None and rect[5] > 0 and area / rect[5] > 0.85
    house_like = kind in ("house", "residential", "detached", "terrace", "yes", "hut", "semidetached_house", "shed")
    # Most walls are plain concrete; about 1 in 7 is painted a bright pastel.
    facade = rng.choice(mats.house_pastel) if rng.random() < 0.15 else rng.choice(mats.house)
    if kind in ("commercial", "retail", "office", "apartments", "school", "hospital", "public", "government") or area > 800:
        facade = rng.choice(mats.condo[:3])
    if rectangular and house_like and area < 500 and h < 12:
        cx, cy, hl, hs, ang, _ = rect
        roof_h = max(1.0, min(3.0, hs * 0.55))
        eave = max(2.6, h - roof_h)
        c, s = math.cos(ang), math.sin(ang)

        def P(u, v):
            return (cx + u * c - v * s, cy + u * s + v * c)

        box = [P(-hl, -hs), P(hl, -hs), P(hl, hs), P(-hl, hs)]
        mb.prism(box, minh, eave, facade, None, tile=(5.0, 3.0), u_off=rng.random() * 5)
        o = 0.45  # eave overhang
        roofm = mats.roof_metal[rng.randrange(len(mats.roof_metal))]
        if rng.random() < 0.55:  # gabled
            a1, a2, b1, b2 = P(-hl - o, -hs - o), P(hl + o, -hs - o), P(hl + o, hs + o), P(-hl - o, hs + o)
            r1, r2 = P(-hl - o, 0), P(hl + o, 0)
            z0, z1 = eave - 0.15, eave + roof_h
            roofs.quad((*a1, z0), (*a2, z0), (*r2, z1), (*r1, z1), roofm)
            roofs.quad((*b1, z0), (*b2, z0), (*r1, z1), (*r2, z1), roofm)
            g1, g2, g3 = P(-hl, -hs), P(-hl, hs), P(-hl, 0)
            mb.face([(*g2, eave), (*g1, eave), (*g3, z1 - 0.1)], [(0, 0), (1, 0), (0.5, 1)], facade)
            g1, g2, g3 = P(hl, -hs), P(hl, hs), P(hl, 0)
            mb.face([(*g1, eave), (*g2, eave), (*g3, z1 - 0.1)], [(0, 0), (1, 0), (0.5, 1)], facade)
        else:  # hipped
            a1, a2, b1, b2 = P(-hl - o, -hs - o), P(hl + o, -hs - o), P(hl + o, hs + o), P(-hl - o, hs + o)
            ridge = max(0.0, hl - hs)
            r1, r2 = P(-ridge, 0), P(ridge, 0)
            z0, z1 = eave - 0.15, eave + roof_h
            roofs.quad((*a1, z0), (*a2, z0), (*r2, z1), (*r1, z1), roofm)
            roofs.quad((*b1, z0), (*b2, z0), (*r1, z1), (*r2, z1), roofm)
            roofs.face([(*b2, z0), (*a1, z0), (*r1, z1)], [(0, 0), (1, 0), (0.5, 1)], roofm)
            roofs.face([(*a2, z0), (*b1, z0), (*r2, z1)], [(0, 0), (1, 0), (0.5, 1)], roofm)
        return (cx, cy, hl, hs, ang)
    roofm = mats.roof_flat if (area > 300 or rng.random() < 0.5) else mats.roof_metal[rng.randrange(len(mats.roof_metal))]
    mb.prism(ring, minh, h, facade, roofm, tile=(5.0, 3.0), u_off=rng.random() * 5)
    if area < 400 and h < 12:
        cx, cy = centroid(ring)
        r = math.sqrt(area) / 2
        return (cx, cy, r, r, 0.0)
    return None


def ribbon(mb, pts, width, z, mat, v_len=12.0, sides=0.0):
    """Road-like strip along a polyline with mitred joins; u across (0..1), v along (meters/v_len)."""
    n = len(pts)
    if n < 2:
        return
    half = width / 2
    left, right = [], []
    for i in range(n):
        x, y = pts[i]
        if i == 0:
            dx, dy = pts[1][0] - x, pts[1][1] - y
            L = math.hypot(dx, dy) or 1
            nx, ny, k = -dy / L, dx / L, 1.0
        elif i == n - 1:
            dx, dy = x - pts[i - 1][0], y - pts[i - 1][1]
            L = math.hypot(dx, dy) or 1
            nx, ny, k = -dy / L, dx / L, 1.0
        else:
            d1x, d1y = x - pts[i - 1][0], y - pts[i - 1][1]
            d2x, d2y = pts[i + 1][0] - x, pts[i + 1][1] - y
            L1, L2 = math.hypot(d1x, d1y) or 1, math.hypot(d2x, d2y) or 1
            n1 = (-d1y / L1, d1x / L1)
            n2 = (-d2y / L2, d2x / L2)
            mx, my = n1[0] + n2[0], n1[1] + n2[1]
            M = math.hypot(mx, my)
            if M < 1e-6:
                nx, ny, k = n2[0], n2[1], 1.0
            else:
                nx, ny = mx / M, my / M
                k = min(2.5, 1.0 / max(0.4, nx * n2[0] + ny * n2[1]))
        left.append((x + nx * half * k, y + ny * half * k))
        right.append((x - nx * half * k, y - ny * half * k))
    run = 0.0
    for i in range(n - 1):
        seg = math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1])
        v0, v1 = run / v_len, (run + seg) / v_len
        run += seg
        # counter-clockwise from above: right, right+1, left+1, left
        mb.quad((*right[i], z), (*right[i + 1], z), (*left[i + 1], z), (*left[i], z), mat,
                ((1, v0), (1, v1), (0, v1), (0, v0)))
        if sides > 0:
            mb.quad((*left[i], z), (*left[i + 1], z), (*left[i + 1], z - sides), (*left[i], z - sides), mat)
            mb.quad((*right[i + 1], z), (*right[i], z), (*right[i], z - sides), (*right[i + 1], z - sides), mat)


def pillars(mb, pts, z_top, mat, every=30.0, size=1.6):
    run, nxt = 0.0, every / 2
    for i in range(len(pts) - 1):
        (x1, y1), (x2, y2) = pts[i], pts[i + 1]
        seg = math.hypot(x2 - x1, y2 - y1)
        while nxt <= run + seg and seg > 0:
            t = (nxt - run) / seg
            mb.box(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, 0, size, size, z_top - 1.0, mat)
            nxt += every
        run += seg


def point_in(pt, ring):
    x, y = pt
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / ((yj - yi) or 1e-9) + xi:
            inside = not inside
        j = i
    return inside


def add_tree(mb, mats, x, y, rng, palm=False):
    leaves = mats.leaves[rng.randrange(len(mats.leaves))]
    if palm:
        th = rng.uniform(7, 11)
        mb.box(x, y, 0, 0.45, 0.45, th, mats.trunk)
        r = rng.uniform(2.2, 3.0)
        crown = [(x + r * math.cos(a), y + r * math.sin(a)) for a in [k * math.pi / 3 for k in range(6)]]
        mb.prism(crown, th - 0.6, th + 0.4, leaves, leaves)
        return
    th = rng.uniform(2.2, 3.5)
    mb.box(x, y, 0, 0.5, 0.5, th + 0.5, mats.trunk)
    r = rng.uniform(2.2, 4.2)
    z = th + r * 0.6
    # low-poly canopy: octagonal bicone
    ring = [(x + r * math.cos(a), y + r * math.sin(a)) for a in [k * math.pi / 4 + rng.random() * 0.3 for k in range(8)]]
    top, bot = (x, y, z + r * 0.75), (x, y, z - r * 0.55)
    for i in range(8):
        a, b = ring[i], ring[(i + 1) % 8]
        mb.face([(*a, z), (*b, z), top], [(0, 0), (1, 0), (0.5, 1)], leaves)
        mb.face([(*b, z), (*a, z), bot], [(0, 0), (1, 0), (0.5, 1)], leaves)


def build(data, bounds, mats):
    coll = bpy.data.collections.new("Manila3D")
    bpy.context.scene.collection.children.link(coll)
    b_mb, r_mb = MeshBuilder("Buildings"), MeshBuilder("Roofs")
    road_mb, bridge_mb, rail_mb = MeshBuilder("Roads"), MeshBuilder("Bridges"), MeshBuilder("Rail")
    land_mb, water_mb, tree_mb = MeshBuilder("Land"), MeshBuilder("Water"), MeshBuilder("Trees")

    s, w, n, e = bounds
    x0, y0 = local(s, w)
    x1, y1 = local(n, e)
    land_mb.flat([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], 0.0, mats.ground, scale=8.0)

    counts = {"buildings": 0, "roads": 0, "rails": 0, "water": 0, "parks": 0, "trees": 0}
    parks, street_roads, tree_nodes, house_spots = [], [], [], []
    records = []  # one per building, for the hover names and the building list

    def add_shape(t, pts, oid, otype="way"):
        """Build one way or multipolygon ring into the right layer."""
        try:
            if "building" in t:
                ring = clean_ring(pts)
                if ring:
                    h = building_height(t)
                    known = landmark_height(t)
                    total = h
                    if known and h >= 24:
                        total = known
                        h = known - 6  # the crown and spire make up the rest
                        counts["landmarks"] = counts.get("landmarks", 0) + 1
                    minh = min(min_height(t), h - 1)
                    spot = add_building(b_mb, r_mb, mats, ring, h, max(0.0, minh), t, oid)
                    if spot:
                        house_spots.append(spot)
                    counts["buildings"] += 1
                    records.append(building_record(t, ring, total, oid, otype))
            elif t.get("highway") in ROAD_WIDTH:
                kind = t["highway"]
                try:
                    lanes = float(t.get("lanes", ""))
                    width = max(lanes * 3.3, ROAD_WIDTH[kind] * 0.6)
                except ValueError:
                    width = ROAD_WIDTH[kind]
                try:
                    layer = int(t.get("layer", "0"))
                except ValueError:
                    layer = 0
                if t.get("tunnel") in ("yes", "building_passage") or layer < 0:
                    return
                elevated = t.get("bridge") not in (None, "no") or layer >= 1
                mat = mats.road_lined if kind in LINED_ROADS else mats.road_plain
                if elevated:
                    z = 6.5 * max(1, layer)
                    ribbon(bridge_mb, pts, width + 1.0, z, mats.concrete, sides=1.2)
                    ribbon(road_mb, pts, width, z + 0.05, mat)
                    pillars(bridge_mb, pts, z, mats.concrete)
                else:
                    ribbon(road_mb, pts, width, 0.08, mat)
                    if kind in ("primary", "secondary", "tertiary", "trunk", "residential"):
                        street_roads.append((pts, width, kind))
                counts["roads"] += 1
            elif t.get("railway") in ("rail", "light_rail", "subway", "monorail"):
                try:
                    layer = int(t.get("layer", "0"))
                except ValueError:
                    layer = 0
                if t.get("tunnel") == "yes":
                    return
                if t.get("bridge") not in (None, "no") or layer >= 1 or t["railway"] in ("light_rail", "subway", "monorail"):
                    z = 12.0
                    ribbon(rail_mb, pts, 8.5, z, mats.rail, sides=1.8)
                    pillars(rail_mb, pts, z, mats.concrete, every=32, size=2.2)
                else:
                    ribbon(rail_mb, pts, 4.0, 0.1, mats.rail)
                counts["rails"] += 1
            elif t.get("natural") == "water" or t.get("waterway") == "riverbank" or t.get("landuse") == "reservoir":
                ring = clean_ring(pts)
                if ring:
                    water_mb.flat(ring, 0.05, mats.water, scale=20.0)
                    counts["water"] += 1
            elif t.get("waterway") in ("river", "canal", "stream", "drain"):
                width = {"river": 35, "canal": 10, "stream": 5, "drain": 3}[t["waterway"]]
                try:
                    width = float(t.get("width", width))
                except ValueError:
                    pass
                ribbon(water_mb, pts, width, 0.05, mats.water, v_len=40)
                counts["water"] += 1
            elif t.get("leisure") or t.get("landuse") or t.get("natural") or t.get("amenity") == "grave_yard":
                ring = clean_ring(pts)
                if ring:
                    land_mb.flat(ring, 0.03, mats.park, scale=8.0)
                    parks.append((ring, t.get("leisure") or t.get("landuse") or t.get("natural") or "cemetery"))
                    counts["parks"] += 1
        except Exception as ex:  # noqa: BLE001 - one bad way must not stop the city
            log("skipped way", oid, ex)

    elements = data.get("elements", [])
    for el in elements:
        t = el.get("tags", {}) or {}
        if el.get("type") == "node":
            if t.get("natural") == "tree" and "lat" in el:
                tree_nodes.append(local(el["lat"], el["lon"]))
            continue
        oid = int(el.get("id", 0))
        for shape in element_shapes(el):
            add_shape(t, [local(lat, lon) for lat, lon in shape], oid, el.get("type", "way"))


    # Trees: mapped trees, then parks, then street trees (deterministic, capped).
    rng = random.Random(7)
    cap = 12000
    for x, y in tree_nodes[:cap]:
        add_tree(tree_mb, mats, x, y, rng)
    trees = min(len(tree_nodes), cap)
    for ring, kind in parks:
        if trees >= cap:
            break
        step = {"forest": 9, "wood": 9, "cemetery": 11, "golf_course": 28, "pitch": 999}.get(kind, 15)
        xs, ys = [p[0] for p in ring], [p[1] for p in ring]
        gx = min(xs)
        while gx < max(xs) and trees < cap:
            gy = min(ys)
            while gy < max(ys) and trees < cap:
                px, py = gx + rng.uniform(-step / 3, step / 3), gy + rng.uniform(-step / 3, step / 3)
                if point_in((px, py), ring):
                    add_tree(tree_mb, mats, px, py, rng)
                    trees += 1
                gy += step
            gx += step
    for pts, width, kind in street_roads:
        if trees >= cap:
            break
        palm = width >= 14
        run, nxt = 0.0, 8.0
        for i in range(len(pts) - 1):
            (ax, ay), (bx, by) = pts[i], pts[i + 1]
            seg = math.hypot(bx - ax, by - ay)
            if seg < 0.01:
                continue
            nx, ny = -(by - ay) / seg, (bx - ax) / seg
            while nxt <= run + seg and trees < cap:
                tt = (nxt - run) / seg
                side = 1 if int(nxt / 16) % 2 == 0 else -1
                off = width / 2 + 2.0
                add_tree(tree_mb, mats, ax + (bx - ax) * tt + nx * off * side, ay + (by - ay) * tt + ny * off * side, rng, palm=palm)
                trees += 1
                nxt += 16.0
            run += seg
    # Village trees: beside about a third of the houses (rich villages sit under a tree canopy).
    for cx, cy, hl, hs, ang in house_spots:
        if trees >= cap + 6000:
            break
        if rng.random() > 0.35:
            continue
        c, s_ = math.cos(ang), math.sin(ang)
        u = (hl + rng.uniform(1.8, 3.0)) * rng.choice([-1, 1])
        v = rng.uniform(-hs, hs)
        add_tree(tree_mb, mats, cx + u * c - v * s_, cy + u * s_ + v * c, rng, palm=rng.random() < 0.2)
        trees += 1
    counts["trees"] = trees

    objs = [mb.finish(coll) for mb in (land_mb, water_mb, road_mb, bridge_mb, rail_mb, b_mb, r_mb, tree_mb)]
    return [o for o in objs if o], counts, records


def building_name(t):
    for k in ("name", "name:en", "alt_name", "official_name"):
        v = str(t.get(k, "")).strip()
        if v:
            return v
    return None


def building_record(t, ring, h, oid, otype):
    """Name, type, height and footprint of one building. The footprint is in the glb's own
    frame ([x, z] meters, z = -north), so the app can look up the building under the mouse."""
    rec = {"h": round(h, 1), "p": [v for x, y in ring for v in (round(x, 1), round(-y, 1))], "id": f"{otype}/{oid}"}
    name = building_name(t)
    if name:
        rec["n"] = name
    kind = t.get("building", "yes")
    if kind and kind != "yes":
        rec["k"] = kind
    try:
        lv = int(float(str(t.get("building:levels", "")).split()[0]))
        if lv > 0:
            rec["l"] = lv
    except (ValueError, IndexError):
        pass
    if h >= 24 and landmark_height(t):
        rec["src"] = "published"
    elif t.get("height"):
        rec["src"] = "osm-height"
    elif "l" in rec:
        rec["src"] = "osm-levels"
    return rec


def write_building_list(records, path, title, attribution):
    """A readable list of every named building, tallest first, with skyscrapers on top."""
    named = sorted((r for r in records if r.get("n")), key=lambda r: -r["h"])
    # A name can cover several outlines (podium + tower): keep the tallest of each.
    seen, rows = set(), []
    for r in named:
        key = r["n"].lower()
        if key in seen:
            continue
        seen.add(key)
        rows.append(r)

    src_label = {"osm-height": "OSM height", "osm-levels": "OSM floors", "published": "published"}

    def table(items):
        out = ["| # | Name | Type | Height (m) | Floors | Height from | OpenStreetMap |",
               "|---|---|---|---|---|---|---|"]
        for i, r in enumerate(items, 1):
            floors = str(r["l"]) if "l" in r else f"~{max(1, round(r['h'] / FLOOR_M))}"
            name = r["n"].replace("|", "/")
            out.append(f"| {i} | {name} | {r.get('k', '')} | {r['h']:.0f} | {floors} | "
                       f"{src_label.get(r.get('src', ''), 'estimate')} | [{r['id']}](https://www.openstreetmap.org/{r['id']}) |")
        return out

    sky = [r for r in rows if r["h"] >= 150]
    high = [r for r in rows if 60 <= r["h"] < 150]
    mid = [r for r in rows if 24 <= r["h"] < 60]
    low = sorted((r for r in rows if r["h"] < 24), key=lambda r: r["n"].lower())
    lines = [
        f"# Buildings of {title}",
        "",
        f"Generated by `scripts/blender/build_district.py` on {time.strftime('%Y-%m-%d')} from OpenStreetMap.",
        f"{len(records)} buildings in the area, {len(rows)} with a name. Rebuild the district to refresh this list.",
        "",
        "Heights come from OpenStreetMap's `height` tag, from its floor count, from published figures for",
        "known landmarks, or are estimates (marked `estimate`, floors marked `~`). Missing or wrong names can",
        "be fixed on openstreetmap.org and will show up after the next rebuild.",
        "",
        f"## Skyscrapers (150 m and taller): {len(sky)}",
        "",
        *(table(sky) if sky else ["None recorded."]),
        "",
        f"## High-rises (60 to 150 m): {len(high)}",
        "",
        *(table(high) if high else ["None recorded."]),
        "",
        f"## Mid-rises (24 to 60 m): {len(mid)}",
        "",
        *(table(mid) if mid else ["None recorded."]),
        "",
        f"## Other named buildings: {len(low)}",
        "",
        *([", ".join(r["n"] for r in low)] if low else ["None recorded."]),
        "",
        f"_{attribution}_",
        "",
    ]
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        f.write("\n".join(lines))


def main():
    global TEX_DIR
    t0 = time.time()
    opts = parse_args()
    root = os.getcwd()
    out_dir = os.path.join(root, opts["out"])
    cache_dir = os.path.join(root, ".cache", "blender")
    TEX_DIR = os.path.join(cache_dir, "textures", opts["name"])
    os.makedirs(out_dir, exist_ok=True)
    os.makedirs(TEX_DIR, exist_ok=True)

    if opts["input"]:
        with open(opts["input"]) as f:
            data = json.load(f)
    else:
        data = download(opts["bounds"], os.path.join(cache_dir, f"{opts['name']}.osm.json"))
    log("OpenStreetMap elements:", len(data.get("elements", [])))

    bpy.ops.wm.read_factory_settings(use_empty=True)
    mats = Materials()
    objs, counts, records = build(data, opts["bounds"], mats)
    log("built", counts, "objects:", [o.name for o in objs])

    glb = os.path.join(out_dir, f"{opts['name']}.glb")
    kwargs = dict(filepath=glb, export_format="GLB", export_yup=True, export_apply=True,
                  export_cameras=False, export_lights=False, export_extras=False)
    if opts["draco"]:
        kwargs.update(export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6)
    try:
        bpy.ops.export_scene.gltf(**kwargs)
    except Exception as ex:  # noqa: BLE001 - some Blender builds have no Draco library
        if not opts["draco"]:
            raise
        log("Draco compression unavailable, exporting uncompressed:", ex)
        kwargs.pop("export_draco_mesh_compression_enable", None)
        kwargs.pop("export_draco_mesh_compression_level", None)
        bpy.ops.export_scene.gltf(**kwargs)

    meta = {
        "name": opts["name"],
        "bounds": dict(zip(("south", "west", "north", "east"), opts["bounds"])),
        "origin": {"lat": METRO_ORIGIN[0], "lng": METRO_ORIGIN[1]},
        "frame": "meters; +x east, -z north, +y up; origin = METRO_ORIGIN",
        "counts": counts,
        "sizeBytes": os.path.getsize(glb),
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "attribution": "Map data (c) OpenStreetMap contributors",
    }
    with open(os.path.join(out_dir, f"{opts['name']}.json"), "w") as f:
        json.dump(meta, f, indent=2)
    # Hover names: every building's name, type, height and footprint.
    with open(os.path.join(out_dir, f"{opts['name']}.buildings.json"), "w") as f:
        json.dump({"frame": "glb local meters, [x, z] pairs, z = -north", "attribution": meta["attribution"],
                   "buildings": records}, f, separators=(",", ":"))
    md = os.path.join(root, "docs", "buildings", f"{opts['name']}.md")
    title = {"bgc": "BGC", "pasay-moa": "Pasay MOA"}.get(opts["name"], opts["name"].replace("-", " ").title())
    write_building_list(records, md, title, meta["attribution"])
    log(f"named buildings: {sum(1 for r in records if r.get('n'))} of {len(records)}; list written to {md}")
    log(f"wrote {glb} ({meta['sizeBytes'] / 1e6:.1f} MB) in {time.time() - t0:.0f}s")


main()
