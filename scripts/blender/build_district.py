"""
Manila3D Stays: build a styled 3D district of Metro Manila in Blender (headless) and export it as
a .glb for the website's 3D Studio.

Run (from the repo root):
    blender -b -P scripts/blender/build_district.py -- --district makati
Options:
    --district NAME                   preset area (same areas as the app): makati, bgc, pasay-moa,
                                      ortigas, binondo, malate, quezon-city, cubao, alabang,
                                      mandaluyong, san-juan, pasig, marikina, caloocan, malabon,
                                      navotas, valenzuela, paranaque, las-pinas, pateros
    --bbox S,W,N,E                    custom area instead of a preset (degrees)
    --name NAME                       output name for a custom bbox
    --input FILE.json                 use a saved Overpass JSON instead of downloading
    --out DIR                         output folder (default public/models)
    --overpass URL                    try this Overpass server first (on top of the built-in list)
    --no-draco                        do not Draco-compress (bigger file, faster to build)
    --streets-only                    only renew <name>.streets.json (street names), not the model

Data: (c) OpenStreetMap contributors, ODbL. Buildings are styled by type (condo, office, house,
shop...), so they look like Metro Manila, but they are not exact copies of each building.

Frame: Blender X = east, Y = north, Z = up, meters, origin at METRO_ORIGIN (same as the app).
The glTF exporter turns this into three.js +X east, -Z north, +Y up.
"""

import bpy
import bmesh
import json
import colorsys
import math
import os
import random
import re
import sys
import time
import urllib.parse
import urllib.request

import numpy as np

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import checked  # noqa: E402 - sits next to this script
import ground_cover  # noqa: E402
import lite  # noqa: E402
import streets  # noqa: E402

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
    "ortigas": (14.5685, 121.0445, 14.5935, 121.067),
    "binondo": (14.5945, 120.968, 14.6135, 120.991),
    "malate": (14.5625, 120.977, 14.5865, 120.998),
    "quezon-city": (14.632, 121.0265, 14.654, 121.051),
    "cubao": (14.6015, 121.035, 14.6235, 121.0588),
    "alabang": (14.413, 121.0225, 14.4315, 121.0435),
    "mandaluyong": (14.5655, 121.0275, 14.5885, 121.0445),
    "san-juan": (14.5935, 121.0215, 14.6145, 121.0425),
    "pasig": (14.5765, 121.067, 14.5985, 121.089),
    "marikina": (14.6235, 121.083, 14.6455, 121.106),
    "caloocan": (14.6455, 120.9715, 14.6675, 120.9935),
    "malabon": (14.6555, 120.949, 14.6755, 120.9715),
    "navotas": (14.638, 120.943, 14.6555, 120.965),
    "valenzuela": (14.669, 120.97, 14.691, 120.992),
    "paranaque": (14.5065, 120.979, 14.528, 121.001),
    "las-pinas": (14.424, 121.0, 14.4455, 121.0225),
    "pateros": (14.535, 121.061, 14.5565, 121.082),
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
# Bigger roads sit a little higher, so at a junction the main road's surface and markings show on top.
ROAD_Z = {"motorway": 0.12, "trunk": 0.12, "primary": 0.11, "secondary": 0.10, "tertiary": 0.09}


# How each district's streets look where the map doesn't say. Avenues in BGC and around the Mall of Asia
# are concrete (pale slabs with joints), Makati's are asphalt; a `surface` tag on a road always wins.
# MOA sits on reclaimed land by the bay: its avenues and parks are lined with royal and coconut palms.
# Old Manila (Binondo, Malate) and Quezon City's Triangle drive on worn concrete in the street photos.
DISTRICT_STREETS = {
    "makati": {"roads": "asphalt"},
    "bgc": {"roads": "concrete"},
    "pasay-moa": {"roads": "concrete", "trees": "coast"},
    "ortigas": {"roads": "asphalt"},
    "binondo": {"roads": "concrete"},
    "malate": {"roads": "concrete"},
    "quezon-city": {"roads": "concrete"},
    "cubao": {"roads": "asphalt"},
    "alabang": {"roads": "asphalt"},
    "mandaluyong": {"roads": "asphalt"},
    "san-juan": {"roads": "asphalt"},
    "pasig": {"roads": "concrete"},
    "marikina": {"roads": "asphalt"},
    "caloocan": {"roads": "concrete"},
    "malabon": {"roads": "concrete"},
    "navotas": {"roads": "concrete"},
    "valenzuela": {"roads": "concrete"},
    "paranaque": {"roads": "concrete", "trees": "coast"},
    "las-pinas": {"roads": "asphalt"},
    "pateros": {"roads": "asphalt"},
}
STREETS = {"roads": "asphalt"}  # set from DISTRICT_STREETS in main()


def log(*a):
    print("[manila3d]", *a, flush=True)


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    opts = {"district": "makati", "bbox": None, "name": None, "input": None, "out": "public/models", "draco": True, "styles": None, "streets_only": False}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a in ("--district", "--bbox", "--name", "--input", "--out", "--styles"):
            opts[a[2:]] = argv[i + 1]
            i += 2
        elif a == "--overpass":
            OVERPASS.insert(0, argv[i + 1])
            i += 2
        elif a == "--no-draco":
            opts["draco"] = False
            i += 1
        elif a == "--streets-only":  # renew only <slug>.streets.json, the names of the streets
            opts["streets_only"] = True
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
        # 3D building parts: the real tower, podium and crown shapes mappers drew inside an outline.
        f'way["building:part"]({bb});'
        f'relation["type"="multipolygon"]["building:part"]({bb});'
        f'way["highway"~"^({roads})$"]({bb});'
        # Promenades (Bonifacio High Street), bike lanes, open-air car parks and building sites.
        f'way["highway"~"^(pedestrian|cycleway)$"]({bb});'
        f'way["amenity"="parking"]({bb});'
        f'relation["type"="multipolygon"]["amenity"="parking"]({bb});'
        f'way["landuse"~"^(construction|brownfield|greenfield)$"]({bb});'
        f'relation["type"="multipolygon"]["landuse"~"^(construction|brownfield|greenfield)$"]({bb});'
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
        # Not "out tags geom": that leaves out the members of relations, and with them every multipolygon.
        f");out geom;"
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


# Bumped when the query asks for more (v2: building parts; v3: promenades, bike lanes, car parks and
# building sites; v4: multipolygons with their outlines), so an older cached download is replaced.
QUERY_VERSION = 4


def download(bounds, cache_file, fallback_file=None):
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
    if fallback_file and os.path.exists(fallback_file):
        log("could not download fresh data; using the older cache", fallback_file,
            "(it lacks buildings and parks mapped in several pieces, such as Sea Residences)")
        with open(fallback_file) as f:
            return json.load(f)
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


def simplify_ring(pts, eps):
    """Douglas-Peucker on a closed ring: drops vertices closer than eps to the line of their neighbours."""
    if len(pts) <= 4:
        return pts

    def rdp(seq):
        a, b = seq[0], seq[-1]
        dx, dy = b[0] - a[0], b[1] - a[1]
        L = math.hypot(dx, dy) or 1e-9
        best, k = 0.0, 0
        for i in range(1, len(seq) - 1):
            d = abs(dy * (seq[i][0] - a[0]) - dx * (seq[i][1] - a[1])) / L
            if d > best:
                best, k = d, i
        if best <= eps:
            return [a, b]
        return rdp(seq[:k + 1])[:-1] + rdp(seq[k:])

    # split at the vertex farthest from the first, so both halves are open chains
    far = max(range(len(pts)), key=lambda i: math.dist(pts[0], pts[i]))
    out = rdp(pts[:far + 1])[:-1] + rdp(pts[far:] + [pts[0]])[:-1]
    return out if len(out) >= 3 and abs(ring_area(out)) > 4 else pts


def offset_ring(pts, d):
    """The ring pushed outwards by d metres (counter-clockwise ring), with mitred corners kept short."""
    n = len(pts)
    out = []
    for i in range(n):
        (x0, y0), (x1, y1), (x2, y2) = pts[i - 1], pts[i], pts[(i + 1) % n]
        a = (y1 - y0, x0 - x1)
        b = (y2 - y1, x1 - x2)
        la, lb = math.hypot(*a) or 1e-9, math.hypot(*b) or 1e-9
        a, b = (a[0] / la, a[1] / la), (b[0] / lb, b[1] / lb)
        m = (a[0] + b[0], a[1] + b[1])
        lm = math.hypot(*m)
        if lm < 1e-6:
            out.append((x1 + a[0] * d, y1 + a[1] * d))
            continue
        m = (m[0] / lm, m[1] / lm)
        k = d / max(0.4, m[0] * a[0] + m[1] * a[1])
        out.append((x1 + m[0] * k, y1 + m[1] * k))
    return out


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
        self.nv = 0
        self.normals = {}  # vertex index -> custom normal (leaf clusters)
        self.log = None  # while a building is drawn: its straight pieces, for the light version and photo_read.py

    def slot(self, mat):
        if mat not in self.mats:
            self.mats.append(mat)
        return self.mats.index(mat)

    def face(self, coords, uvs, mat):
        self.nv += len(coords)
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
        if self.log is not None:
            self.log.append((ring, z0, z1))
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

    def mesh(self, verts, faces, mat, smooth=True, normals=None):
        """Faces sharing vertices, smooth-shaded: leaf clusters and trunks look round with few triangles.
        normals (one per vertex) bend the shading, e.g. so a whole tree crown is lit like one soft mass."""
        if normals:
            for k, n in enumerate(normals):
                self.normals[self.nv + k] = n
        self.nv += len(verts)
        vs = [self.bm.verts.new(v) for v in verts]
        idx = self.slot(mat)
        for f in faces:
            try:
                face = self.bm.faces.new([vs[i] for i in f])
            except ValueError:
                continue
            face.material_index = idx
            face.smooth = smooth
            for loop in face.loops:
                loop[self.uv].uv = (0.5, 0.5)
            self.faces += 1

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
        if self.normals and len(me.vertices) == self.nv:
            if hasattr(me, "use_auto_smooth"):  # Blender < 4.1 uses custom normals only with auto smooth
                me.use_auto_smooth = True
                me.auto_smooth_angle = math.pi
            me.normals_split_custom_set_from_vertices(
                [self.normals.get(i, tuple(v.normal)) for i, v in enumerate(me.vertices)])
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


def tex_styled(wall, glass, pattern, seed, band=None):
    """2 floors x 8 m, drawn from a street-photo style: wall/frame colour, glass tint, window pattern.
    band: a second wall colour on every other floor (red and yellow bands, brown and white bands)."""
    H = W = 256
    wall_c, glass_c = srgb(wall), srgb(glass)
    frame = wall_c
    a = np.ones((H, W, 3), np.float32) * wall_c + noise(H, W, 0.025, seed)
    lit = np.zeros((H, W, 3), np.float32)
    rng = random.Random(seed)
    glass_px = glass_c * np.linspace(0.8, 1.15, 128, dtype=np.float32).reshape(128, 1, 1)

    def pane(y0, y1, x0, x1):
        a[y0:y1, x0:x1] = glass_px[: y1 - y0] + noise(y1 - y0, x1 - x0, 0.02, rng.randrange(1 << 30))
        cells = max(1, round((x1 - x0) / 42))  # wide panes light up room by room, not as one 8 m strip
        for c in range(cells):
            if rng.random() < 0.45:
                lit[y0:y1, x0 + (x1 - x0) * c // cells:x0 + (x1 - x0) * (c + 1) // cells] = srgb("#ffe2b0") * rng.uniform(0.5, 0.95)

    for fl in range(2):
        y0 = fl * 128
        if band and fl == 1:
            frame = srgb(band)
            a[y0:y0 + 128] = frame + noise(128, W, 0.025, seed + 9)
        if pattern == "plain":  # a side no photo shows (checked.py)
            continue
        elif pattern == "blank":  # a mall's windowless cladding: panel joints only
            a[y0:y0 + 3] = frame * 0.8
            for x in range(0, W, 64):
                a[y0:y0 + 128, x:x + 2] = frame * 0.86
        elif pattern == "curtain":
            pane(y0 + 4, y0 + 128, 0, W)
            a[y0:y0 + 14] = glass_c * 0.6  # spandrel
            for x in range(0, W, 32):
                a[y0:y0 + 128, x:x + 3] = frame
            a[y0:y0 + 3] = frame
        elif pattern == "ribbon":
            pane(y0 + 50, y0 + 118, 0, W)
            for x in range(0, W, 42):
                a[y0 + 50:y0 + 118, x:x + 3] = frame * 0.9
        elif pattern == "punched":
            for bay in range(4):
                x0 = bay * 64
                pane(y0 + 34, y0 + 108, x0 + 14, x0 + 50)
                a[y0 + 108:y0 + 113, x0 + 10:x0 + 54] = frame * 0.82  # sill shadow
        elif pattern == "slots":  # the wide openings of a parking floor
            for bay in range(2):
                pane(y0 + 36, y0 + 104, bay * 128 + 16, bay * 128 + 112)
        elif pattern == "balcony":
            for bay in range(2):
                x0 = bay * 128
                pane(y0 + 24, y0 + 112, x0 + 14, x0 + 114)
                a[y0 + 24:y0 + 112, x0 + 62:x0 + 66] = frame
            a[y0:y0 + 12] = frame * 0.88  # slab edge
            a[y0 + 12:y0 + 16] = srgb("#5a6066")  # balcony rail
        else:  # fins: glass behind vertical fins in the wall colour
            pane(y0, y0 + 128, 0, W)
            a[y0:y0 + 10] = frame * 0.9
            for x in range(0, W, 32):
                a[y0:y0 + 128, x:x + 9] = frame
                a[y0:y0 + 128, x + 9:x + 12] = frame * 0.7  # fin shadow
                lit[y0:y0 + 128, x:x + 12] = 0
    return a[::-1], lit[::-1]


def tex_shopfront(band, seed):
    """Ground-floor shophouse front, 6 m x 3.5 m: painted sign fascia over a glass front or roll-up shutters."""
    H, W = 128, 192
    a = np.ones((H, W, 3), np.float32) * srgb("#d9d5cc") + noise(H, W, 0.04, seed)
    lit = np.zeros((H, W, 3), np.float32)
    rng = random.Random(seed)
    a[100:128] = srgb(band) + noise(28, W, 0.03, seed + 1)  # fascia / sign board
    a[96:100] = srgb(band) * 0.6
    for bay in range(2):
        x0 = bay * 96
        if rng.random() < 0.5:  # roll-up shutter
            a[6:94, x0 + 6:x0 + 90] = srgb("#9c9d9b")
            for y in range(6, 94, 4):
                a[y:y + 1, x0 + 6:x0 + 90] = srgb("#6f706f")
        else:  # shop window
            a[6:94, x0 + 6:x0 + 90] = srgb("#2f3a40")
            a[6:94, x0 + 46:x0 + 50] = srgb("#8a8d8f")
            lit[10:90, x0 + 8:x0 + 88] = srgb("#ffe6b8") * rng.uniform(0.6, 1.0)
    return a[::-1], lit[::-1]


def tex_sidewalk(seed):
    """Grey concrete pavers, 0.4 m grid, 4 m tile (u across, v along)."""
    H = W = 128
    a = np.ones((H, W, 3), np.float32) * srgb("#b4b2ac") + noise(H, W, 0.05, seed)
    rng = np.random.default_rng(seed)
    for i in range(10):  # per-paver tone
        for j in range(10):
            a[i * 13:(i + 1) * 13, j * 13:(j + 1) * 13] *= 1 + (rng.random() - 0.5) * 0.08
    for k in range(0, H, 13):
        a[k:k + 1, :] = srgb("#8d8b86")
        a[:, k:k + 1] = srgb("#8d8b86")
    return a[::-1]


def tex_kerb(top, seed, stripes=False):
    H, W = 64, 16
    a = np.ones((H, W, 3), np.float32) * srgb(top) + noise(H, W, 0.04, seed)
    if stripes:  # yellow-black bands, 1 m each
        for k in range(0, H, 32):
            a[k:k + 16] = srgb("#1d1d1d")
    return a[::-1]


def tex_zebra(seed):
    """Pedestrian crossing: white bars running along the road, u across."""
    H, W = 16, 128
    a = np.ones((H, W, 3), np.float32) * srgb(ASPHALT) + noise(H, W, 0.04, seed)
    wear = np.clip(0.45 + 0.8 * smooth_noise(H, W, 3, seed + 1), 0, 1) ** 0.5
    for x in range(4, W - 4, 12):
        paint(a, slice(0, H), slice(x, x + 7), "#e4e4dc", wear)
    return a[::-1]


# Measured across the 308 Mapillary street photos of Makati (median of each photo's road / kerb pixels).
ASPHALT = "#5e5e5f"      # sunlit road reads #676666 in the photos
ROAD_YELLOW = "#c4a03e"
CONCRETE_ROAD = "#97958f"  # weathered concrete pavement (BGC, MOA): paler than asphalt
PAINT_WHITE = "#dcdcd4"


def smooth_noise(H, W, cell, seed):
    """Soft blotches in 0..1 that tile along v (rows); cell is the blotch size in pixels."""
    rng = np.random.default_rng(seed)
    gh, gw = max(2, H // cell), max(2, W // cell)
    g = rng.random((gh + 1, gw + 1)).astype(np.float32)
    g[-1] = g[0]
    ys, xs = np.linspace(0, gh, H, endpoint=False), np.linspace(0, gw - 1e-3, W)
    y0, x0 = ys.astype(int), xs.astype(int)
    fy, fx = (ys - y0)[:, None], (xs - x0)[None, :]
    a, b, c, d = g[y0][:, x0], g[y0][:, x0 + 1], g[y0 + 1][:, x0], g[y0 + 1][:, x0 + 1]
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy


def paint(a, rows, cols, colour, wear):
    """Road paint, mixed in where the worn-paint mask allows."""
    m = wear[rows, cols][..., None]
    a[rows, cols] = a[rows, cols] * (1 - m) + srgb(colour) * m


def tex_asphalt(lanes, oneway, edge, marks, seed, concrete=False):
    """Sun-bleached asphalt with tyre tracks, patch repairs and worn paint; u across (0..1), v along (24 m).
    Lane lines follow the lane count: broken white between lanes, double yellow in the middle of
    two-way roads of four lanes or more, white edge lines on the big avenues.
    concrete: pale concrete pavement instead (BGC, MOA), in slabs one lane wide and 4.8 m long."""
    H, W = 512, 256
    a = np.ones((H, W, 3), np.float32) * srgb(CONCRETE_ROAD if concrete else ASPHALT)
    a *= (0.86 + 0.26 * smooth_noise(H, W, 48, seed))[..., None]
    a *= (0.95 + 0.10 * smooth_noise(H, W, 6, seed + 1))[..., None]
    a += noise(H, W, 0.03, seed + 2)
    rng = random.Random(seed)
    lane = W / lanes
    if concrete:
        nrng = np.random.default_rng(seed)
        step = H // 5
        for i in range(5):  # each slab a slightly different tone, dark saw-cut joints between them
            for k in range(lanes):
                a[i * step:(i + 1) * step, int(k * lane):int((k + 1) * lane)] *= 1 + (nrng.random() - 0.5) * 0.08
            a[i * step:i * step + 2] *= 0.7
        for k in range(1, lanes):
            a[:, int(k * lane) - 1:int(k * lane) + 1] *= 0.72
    for k in range(lanes):  # darker, polished wheel tracks
        for off in (-0.27, 0.27):
            c, hw = int((k + 0.5 + off) * lane), max(2, int(lane * 0.09))
            a[:, max(0, c - hw):c + hw] *= 0.93 if concrete else 0.9
    for _ in range(0 if concrete else rng.randint(1, 3)):  # patch repairs
        x0, y0 = rng.randrange(0, W - 40), rng.randrange(0, H - 90)
        a[y0:y0 + rng.randrange(30, 80), x0:x0 + rng.randrange(20, 60)] *= rng.choice((0.78, 0.84, 1.1))
    if not marks:
        return a[::-1]
    wear = np.clip(0.35 + 0.9 * smooth_noise(H, W, 5, seed + 3), 0, 1) ** 0.6
    total = lanes * 3.3 + 0.6
    lw = max(2, int(round(0.15 / total * W)))
    per_m = H / 24.0

    def line(c, colour, dashed):
        cols = slice(max(0, c - lw // 2), c - lw // 2 + lw)
        if not dashed:
            paint(a, slice(0, H), cols, colour, wear)
            return
        for y in range(0, H, int(8 * per_m)):  # 3 m dash, 5 m gap
            paint(a, slice(y, y + int(3 * per_m)), cols, colour, wear)

    if edge:
        e = max(lw, int(round(0.3 / total * W)))
        line(e, PAINT_WHITE, False)
        line(W - e, PAINT_WHITE, False)
    for k in range(1, lanes):
        c = int(k * lane)
        if not oneway and lanes % 2 == 0 and k == lanes // 2 and lanes >= 4:
            line(c - lw, ROAD_YELLOW, False)
            line(c + lw, ROAD_YELLOW, False)
        else:
            line(c, PAINT_WHITE, True)
    return a[::-1]


def tex_parking(seed):
    """Open-air car park, one 16 m x 10 m tile (u across the rows, v along them): a row of 5 m stalls,
    a 6 m aisle, another row; white stall lines every 2.5 m, worn asphalt with oil stains in the stalls."""
    H, W = 160, 256  # 16 px per metre
    a = np.ones((H, W, 3), np.float32) * srgb("#646463")
    a *= (0.88 + 0.22 * smooth_noise(H, W, 30, seed))[..., None]
    a += noise(H, W, 0.03, seed + 1)
    wear = np.clip(0.4 + 0.9 * smooth_noise(H, W, 5, seed + 2), 0, 1) ** 0.6
    for u0 in (0, 176):  # the two stall rows
        a[:, u0 + 40:u0 + 64] *= 0.9  # oil stains under the engines
        for v in range(0, H, 40):
            paint(a, slice(v, v + 2), slice(u0, u0 + 80), PAINT_WHITE, wear)
    return a[::-1]


def tex_pavers(seed):
    """Promenade paving (High Street, plazas): warm grey and buff pavers in a 0.6 m grid, 6 m tile."""
    H = W = 160
    a = np.ones((H, W, 3), np.float32) * srgb("#b9b2a5") + noise(H, W, 0.04, seed)
    rng = np.random.default_rng(seed)
    for i in range(10):
        for j in range(10):
            tone = rng.choice([1.0, 1.0, 0.93, 1.06])
            a[i * 16:(i + 1) * 16, j * 16:(j + 1) * 16] *= tone
    for k in range(0, H, 16):
        a[k:k + 1, :] *= 0.8
        a[:, k:k + 1] *= 0.8
    return a[::-1]


def tex_dirt(seed, grass=0.0):
    """Bare earth of a building site (or a vacant lot going to grass), 8 m tile."""
    H = W = 128
    a = np.ones((H, W, 3), np.float32) * srgb("#645f56")  # grey-brown earth (warmer tones read orange in the sun)
    a *= (0.82 + 0.3 * tile_noise(H, W, 20, seed))[..., None]
    a += noise(H, W, 0.05, seed + 1)
    if grass:
        g = np.clip((tile_noise(H, W, 14, seed + 2) - (1 - grass)) * 4, 0, 1)[..., None]
        a = a * (1 - g) + srgb("#68804f") * g
    return a[::-1]


def tex_yard(seed):
    """A concrete yard: 4 m slabs with dark joints, each a slightly different tone, and old oil stains; 8 m tile."""
    H = W = 160
    a = np.ones((H, W, 3), np.float32) * srgb("#8f8c85")
    a *= (0.88 + 0.2 * tile_noise(H, W, 32, seed))[..., None]
    rng = np.random.default_rng(seed)
    for i in range(2):
        for j in range(2):
            a[i * 80:(i + 1) * 80, j * 80:(j + 1) * 80] *= 1 + (rng.random() - 0.5) * 0.1
    a *= (1 - 0.22 * np.clip((tile_noise(H, W, 12, seed + 1) - 0.72) * 5, 0, 1))[..., None]
    a += noise(H, W, 0.03, seed + 2)
    for k in (0, 80):
        a[k:k + 2] *= 0.72
        a[:, k:k + 2] *= 0.72
    return a[::-1]


def tex_grass(seed):
    """Unmown grass with dry patches and some bare earth showing, 8 m tile."""
    H = W = 128
    dry = np.clip((tile_noise(H, W, 18, seed) - 0.45) * 2.2, 0, 1)[..., None]
    a = srgb("#56703f") * (1 - dry) + srgb("#75804f") * dry
    bare = np.clip((tile_noise(H, W, 10, seed + 1) - 0.8) * 6, 0, 1)[..., None]
    a = (a * (1 - bare) + srgb("#857b69") * bare).astype(np.float32)
    return (a + noise(H, W, 0.08, seed + 2))[::-1]


def tex_bike_lane(seed):
    """A bike lane: green-painted asphalt with white edge lines and a bicycle mark every 12 m (u across)."""
    H, W = 256, 32
    a = np.ones((H, W, 3), np.float32) * srgb("#4f7a5a")
    a *= (0.88 + 0.2 * smooth_noise(H, W, 24, seed))[..., None]
    a += noise(H, W, 0.03, seed + 1)
    wear = np.clip(0.4 + 0.9 * smooth_noise(H, W, 4, seed + 2), 0, 1) ** 0.6
    paint(a, slice(0, H), slice(0, 2), PAINT_WHITE, wear)
    paint(a, slice(0, H), slice(W - 2, W), PAINT_WHITE, wear)
    for v in (40, 168):
        paint(a, slice(v, v + 18), slice(10, 22), "#e4e4dc", wear)
    return a[::-1]


def tex_hoarding(seed):
    """Site hoarding: painted corrugated sheets, 2.4 m tall, with a darker grime line along the foot."""
    H, W = 32, 128
    a = np.ones((H, W, 3), np.float32) * srgb("#c9ccc4") + noise(H, W, 0.03, seed)
    for x in range(0, W, 4):
        a[:, x:x + 2] *= 0.9
    for x in range(0, W, 64):
        a[:, x:x + 1] *= 0.6
    a[:5] *= 0.75
    return a[::-1]


def tex_concrete_road(seed):
    """Concrete slab side street, as in Poblacion and the villages: 4.8 m slabs, a centre joint, wheel tracks."""
    H, W = 510, 128
    a = np.ones((H, W, 3), np.float32) * srgb("#858480")
    a *= (0.88 + 0.22 * smooth_noise(H, W, 40, seed))[..., None]
    a += noise(H, W, 0.03, seed + 1)
    rng = np.random.default_rng(seed)
    step = H // 5
    for i in range(5):
        for half in (0, 1):
            a[i * step:(i + 1) * step, half * W // 2:(half + 1) * W // 2] *= 1 + (rng.random() - 0.5) * 0.09
        a[i * step:i * step + 2] *= 0.62
    a[:, W // 2 - 1:W // 2 + 1] *= 0.62
    for f in (0.22, 0.32, 0.68, 0.78):
        a[:, int(f * W) - 4:int(f * W) + 4] *= 0.93
    return a[::-1]


def tex_sidewalk_concrete(seed):
    """Plain concrete sidewalk with saw-cut joints every 1.33 m (side streets)."""
    H = W = 128
    a = np.ones((H, W, 3), np.float32) * srgb("#a9a7a0")
    a *= (0.9 + 0.2 * smooth_noise(H, W, 24, seed))[..., None]
    a += noise(H, W, 0.04, seed + 1)
    for k in (0, 43, 86):
        a[k:k + 1] *= 0.7
    return a[::-1]


def tile_noise(H, W, cell, seed):
    """Soft blotches in 0..1 that tile both ways (roof textures repeat in u and v)."""
    rng = np.random.default_rng(seed)
    gh, gw = max(2, H // cell), max(2, W // cell)
    g = rng.random((gh + 1, gw + 1)).astype(np.float32)
    g[-1], g[:, -1] = g[0], g[:, 0]
    ys, xs = np.linspace(0, gh, H, endpoint=False), np.linspace(0, gw, W, endpoint=False)
    y0, x0 = ys.astype(int), xs.astype(int)
    fy, fx = (ys - y0)[:, None], (xs - x0)[None, :]
    fy, fx = fy * fy * (3 - 2 * fy), fx * fx * (3 - 2 * fx)
    a, b, c, d = g[y0][:, x0], g[y0][:, x0 + 1], g[y0 + 1][:, x0], g[y0 + 1][:, x0 + 1]
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy


def tex_roof(color, seed, coat=False):
    """Flat roof, 10 m square: weathered concrete with rain stains and slab joints, or (coat=True) the
    red, green or blue waterproofing paint common on Manila roofs, worn through to concrete in places."""
    H = W = 256
    a = np.ones((H, W, 3), np.float32) * srgb(color)
    stain = tile_noise(H, W, 64, seed) * 0.6 + tile_noise(H, W, 16, seed + 1) * 0.4
    a *= (0.78 + 0.32 * stain)[..., None]
    a += noise(H, W, 0.035, seed + 2)
    if coat:  # worn patches show the grey slab underneath
        wear = np.clip((tile_noise(H, W, 32, seed + 3) - 0.72) * 5, 0, 1)[..., None]
        a = a * (1 - wear) + srgb("#9d9c97") * wear
    else:
        for k in (0, 128):  # slab joints every 5 m
            a[k:k + 2] *= 0.82
            a[:, k:k + 2] *= 0.82
        dark = np.clip((0.3 - tile_noise(H, W, 24, seed + 4)) * 4, 0, 1)[..., None]  # ponding marks
        a *= 1 - 0.18 * dark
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


def colour_lab(color):
    """#rrggbb as CIELAB (D65), or None for anything else."""
    if not isinstance(color, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
        return None
    r, g, b = (((c + 0.055) / 1.055) ** 2.4 if c > 0.04045 else c / 12.92 for c in (int(color[i:i + 2], 16) / 255 for i in (1, 3, 5)))
    x, y, z = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.9505, 0.2126 * r + 0.7152 * g + 0.0722 * b, (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.089
    f = [v ** (1 / 3) if v > 0.008856 else 7.787 * v + 16 / 116 for v in (x, y, z)]
    return 116 * f[1] - 16, 500 * (f[0] - f[1]), 200 * (f[1] - f[2])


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
        # Shophouse fronts seen in the street photos: red, green, yellow, teal, blue and white fascias.
        self.shop = []
        for i, c in enumerate(["#b8312f", "#3f8f4a", "#e2b93b", "#2f8f8a", "#2f5f9f", "#e8e6e0", "#d0602c"]):
            base, lit = tex_shopfront(c, 500 + i)
            self.shop.append(material(f"facade_shop_{i}", image=make_image(f"shop_{i}", base), emit=make_image(f"shop_{i}_lit", lit), rough=0.8))
        self.house_upper = []
        for i, c in enumerate(["#e6dcc6", "#d3d0c9", "#e3c3bc", "#ece8dc", "#c9c4ba"]):
            base, lit = tex_house(c, 600 + i)
            self.house_upper.append(material(f"facade_house_u{i}", image=make_image(f"house_u{i}", base), emit=make_image(f"house_u{i}_lit", lit), rough=0.9))
        self.sidewalk = material("sidewalk", image=make_image("sidewalk", tex_sidewalk(5)), rough=0.95)
        self.sidewalk_concrete = material("sidewalk_concrete", image=make_image("sidewalk_concrete", tex_sidewalk_concrete(11)), rough=0.95)
        # Kerb paint as measured in the street photos: red (no parking), yellow, plain concrete.
        self.kerb_red = material("kerb_red", image=make_image("kerb_red", tex_kerb("#b0414a", 6)), rough=0.7)
        self.kerb_yellow = material("kerb_yellow", image=make_image("kerb_yellow", tex_kerb("#ba9039", 12)), rough=0.7)
        self.kerb_grey = material("kerb_grey", image=make_image("kerb_grey", tex_kerb("#b7b5ae", 7)), rough=0.85)
        self.kerb_hazard = material("kerb_hazard", image=make_image("kerb_hazard", tex_kerb("#c9a23e", 8, stripes=True)), rough=0.7)
        self.soil = material("soil_pit", color="#4b4036", rough=1.0)
        self.grass_median = material("grass_median", image=make_image("grass_median", tex_ground("#566f44", 13, 0.1)), rough=1.0)
        self.roads = {}
        self.parking = material("road_parking", image=make_image("road_parking", tex_parking(31)), rough=0.9)
        self.pavers = material("sidewalk_pavers", image=make_image("sidewalk_pavers", tex_pavers(32)), rough=0.9)
        self.bike_lane = material("road_bike_lane", image=make_image("road_bike_lane", tex_bike_lane(33)), rough=0.85)
        self.site_dirt = material("ground_site", image=make_image("ground_site", tex_dirt(34)), rough=1.0)
        self.vacant = material("ground_vacant", image=make_image("ground_vacant", tex_dirt(35, grass=0.55)), rough=1.0)
        # Open lots that the map leaves blank, by what satellite data shows there.
        self.lot_yard = material("ground_yard", image=make_image("ground_yard", tex_yard(37)), rough=0.95)
        self.lot_grass = material("ground_grass", image=make_image("ground_grass", tex_grass(38)), rough=1.0)
        self.lot_asphalt = material("ground_asphalt", image=make_image("ground_asphalt", tex_ground("#6a6a68", 39, 0.06)), rough=0.95)
        self.stall_line = material("ground_stall_line", color="#cfcfc8", rough=0.8)
        self.tomb = material("tomb_white", color="#cfcbc0", rough=0.85)
        self.hoarding = material("site_hoarding", image=make_image("site_hoarding", tex_hoarding(36)), rough=0.8)
        self.planter = material("planter_concrete", color="#a7a49c", rough=0.9)
        # Parked cars: the usual Manila mix, mostly white, silver, grey and black, some red and blue.
        self.cars = [material(f"car_{i}", color=c, rough=0.35, metal=0.4) for i, c in enumerate(
            ["#e8e8e6", "#e8e8e6", "#b9bcbf", "#8c9094", "#2a2c2f", "#2a2c2f", "#8e2a28", "#2d4a73"])]
        self.car_glass = material("car_glass", color="#23292f", rough=0.1, metal=0.3)
        self.car_tyre = material("car_tyre", color="#1c1d1f", rough=0.9)
        self.road_zebra = material("road_zebra", image=make_image("road_zebra", tex_zebra(10)), rough=0.85)
        self.pole = material("pole_concrete", color="#a9a8a2", rough=0.9)
        self.wire = material("wire", color="#202224", rough=0.6)
        self.lamp = material("lamp_post", color="#3f6b55", rough=0.5, metal=0.4)
        self.styled = {}
        self.relief = {}
        self.strips = {}
        self.palette = {}  # colours in use, by group: see shared()
        self.crown_gold = material("crown_gold", color="#b8955a", rough=0.35, metal=0.8)
        self.crown_metal = material("crown_metal", color="#8d949a", rough=0.4, metal=0.6)
        self.roof_flat = material("roof_concrete", image=make_image("roof_concrete", tex_roof("#a9a8a3", 31)), rough=0.95)
        self.painted = {}
        self.roof_coats = [material(f"roof_coat_{n}", image=make_image(f"roof_coat_{n}", tex_roof(c, 32 + i, coat=True)), rough=0.8)
                           for i, (n, c) in enumerate((("red", "#93524a"), ("green", "#6a8a76"), ("blue", "#6f8796")))]
        self.parapet = material("roof_parapet", color="#b9b8b3", rough=0.9)
        self.tank_blue = material("roof_tank_blue", color="#3f6f9e", rough=0.5)
        self.tank_steel = material("roof_tank_steel", color="#a3a8ab", rough=0.45, metal=0.5)
        self.aircon = material("roof_aircon", color="#dcdcd6", rough=0.6)
        self.roof_metal = material("roof_metal", color="#8f9190", rough=0.55, metal=0.25)  # the site gives each roof its colour
        self.roofs_seen = {}
        self.road_concrete = material("road_concrete", image=make_image("road_concrete", tex_concrete_road(2)), rough=0.9)
        self.concrete = material("concrete", color="#c2c3c1", rough=0.85)
        self.rail = material("rail_guideway", color="#9c9a95", rough=0.8)
        self.track = material("rail_track", color="#55514c", rough=0.95)
        self.ground = material("ground", image=make_image("ground", tex_ground("#8f918d", 3)), rough=1.0)
        self.sand = material("ground_sand", image=make_image("ground_sand", tex_ground("#a3967f", 4, 0.06)), rough=1.0)
        self.dolomite = material("ground_dolomite", image=make_image("ground_dolomite", tex_ground("#cdc3b0", 4, 0.05)), rough=1.0)
        self.park = material("park", image=make_image("park", tex_ground("#58753f", 4, 0.08)), rough=1.0)
        self.water = material("water", color="#5a7479", rough=0.08, metal=0.2)  # the Pasig: grey-green
        self.water_estero = material("water_estero", color="#647b72", rough=0.12, metal=0.15)  # murky grey-green creeks
        self.channel_wall = material("channel_wall", color="#8d8b82", rough=0.95)  # weathered concrete banks
        self.parapet = material("bridge_parapet", color="#bdbcb6", rough=0.85)
        # Trees: muted, slightly grey greens as measured in the street photos (dark undersides to sunlit tops).
        self.leaves = [material(f"tree_leaves_{i}", color=c, rough=0.9)
                       for i, c in enumerate(["#3a5232", "#4b673c", "#5d7a45", "#6f8b4b", "#45603a"])]
        self.hedge = material("tree_hedge", color="#587745", rough=0.95)

    def road_for(self, kind, width, t):
        """Asphalt (or concrete, by the road's surface tag or the district) with lane lines that follow the
        lane count; concrete slabs on residential side streets."""
        surface = (t.get("surface") or "").lower()
        concrete = surface.startswith("concrete") or (not surface and STREETS["roads"] == "concrete")
        if kind in ("residential", "service", "living_street"):
            if surface != "asphalt":
                return self.road_concrete
            concrete = False
        oneway = t.get("oneway") in ("yes", "true", "1", "-1")
        try:
            lanes = int(float(t.get("lanes", "")))
        except ValueError:
            lanes = int(round(width / 3.3))
        lanes = max(1 if oneway else 2, min(8, lanes))
        marks = kind in LINED_ROADS or kind.endswith("_link")
        edge = kind in ("motorway", "trunk", "primary", "secondary") and width >= 11
        key = ((lanes, oneway, edge) if marks else "plain", concrete)
        if key not in self.roads:
            base = "road_concrete" if concrete else "road_asphalt"
            name = f"{base}_{lanes}{'o' if oneway else 't'}{'e' if edge else ''}" if marks else f"{base}_plain"
            img = make_image(name, tex_asphalt(lanes if marks else 2, oneway, edge, marks, 20 + len(self.roads), concrete))
            self.roads[key] = material(name, image=img, rough=0.9)
        return self.roads[key]

    def shared(self, group, color, limit):
        """A colour already in use that the eye cannot tell from this one (CIELAB distance under `limit`), else the
        colour itself. Every material is a draw call and every facade a texture, so near-twins share one."""
        lab = colour_lab(color)
        if lab is None:
            return color
        used = self.palette.setdefault(group, {})
        if color in used:
            return color
        best = min(used, key=lambda c: math.dist(used[c], lab), default=None)
        if best is not None and math.dist(used[best], lab) < limit:
            return best
        used[color] = lab
        return color

    def facade_for(self, style):
        """Material for a photo-derived style; named facade_office_s*/facade_condo_s*, or facade_mirror_s* for glass
        that mirrors the towers around it (the site draws those reflections)."""
        glass = style.get("facade") == "glass"
        pattern = style.get("pattern") or ("curtain" if glass else "punched")
        glass_c = style.get("glass") or (style.get("wall") if glass else None) or "#3a4650"
        wall = style.get("wall") or ("#b9c0c7" if glass else "#e6e4de")
        band = style.get("accent") if style.get("accent_as") == "bands" else None
        glass_c = self.shared("glass", glass_c, 6 if glass else 9)
        wall = self.shared("wall", wall, 3.5)
        mirror = glass and style.get("finish") == "mirror"
        mark = "g" if style.get("guess") else "s"  # the site varies the tone of guessed looks from building to building
        end = "x" if style.get("checked") else ""  # and adds no made-up shops at the foot of a checked one
        key = (glass, wall, glass_c, pattern, band, mirror, mark, end)
        if key not in self.styled:
            i = len(self.styled)
            name = f"facade_{'mirror' if mirror else 'office' if glass else 'condo'}_{mark}{i}{end}"
            base, lit = tex_styled(wall, glass_c, pattern, 700 + i, band)
            self.styled[key] = material(name, image=make_image(f"styled_{i}", base), emit=make_image(f"styled_{i}_lit", lit),
                                        rough=0.25 if glass else 0.7, metal=0.12 if glass else 0.0)
        return self.styled[key]

    def relief_mat(self, kind, color):
        """Slab edges (named facade_condo_slab*) and mullions (facade_office_fin*)."""
        color = self.shared("wall" if kind == "slab" else "fin", color, 3.5)
        key = (kind, color)
        if key not in self.relief:
            i = len(self.relief)
            if kind == "slab":
                self.relief[key] = material(f"facade_condo_slab_{i}", color=color, rough=0.8)
            else:
                self.relief[key] = material(f"facade_office_fin_{i}", color=color, rough=0.35, metal=0.5)
        return self.relief[key]

    def light_strip(self, color):
        """Decorative light tubes on a facade; the site makes light_strip* glow after dark."""
        if color not in self.strips:
            self.strips[color] = material(f"light_strip_{len(self.strips)}", color=color, rough=0.5)
        return self.strips[color]

    def roof_paint(self, color):
        """A flat roof painted or covered in a colour seen in an aerial photo."""
        color = self.shared("roof", color, 6)
        if color not in self.painted:
            i = len(self.painted)
            self.painted[color] = material(f"roof_paint_{i}", image=make_image(f"roof_paint_{i}", tex_roof(color, 60 + i)), rough=0.8)
        return self.painted[color]

    def seen_roof(self, oid):
        """The roof of a low building whose colour was measured in a drone photo (measured-roofs.json), else None.
        The nearest of a few common colours: every material is a draw call."""
        color = MEASURED_ROOFS.get(str(oid))
        if not color:
            return None
        lab = colour_lab(color)
        best = min(ROOF_COLOURS, key=lambda c: math.dist(colour_lab(c), lab))
        if best not in self.roofs_seen:
            self.roofs_seen[best] = material(f"roof_seen_{ROOF_COLOURS.index(best)}", color=best, rough=0.75)
        return self.roofs_seen[best]

    def podium_for(self, color):
        return self.facade_for({"facade": "concrete", "wall": color, "glass": "#2f3a40", "pattern": "ribbon"})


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
    if t.get("_top"):  # a published height from measured-heights.json
        return float(t["_top"])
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


# Colour names OpenStreetMap mappers use in building:colour, as typical facade tones.
OSM_COLOURS = {
    "white": "#eeeeea", "cream": "#e8e0c8", "beige": "#d8cdb3", "tan": "#c9b08a", "yellow": "#d9c27a", "gold": "#c9a65a",
    "orange": "#d08a4a", "brown": "#8a6a50", "red": "#a5524a", "maroon": "#7a3b36", "pink": "#d8a5a0",
    "silver": "#b9bec3", "lightgrey": "#c8c9c7", "lightgray": "#c8c9c7", "grey": "#9a9c9e", "gray": "#9a9c9e",
    "darkgrey": "#5e6064", "darkgray": "#5e6064", "black": "#2a2c2e",
    "lightblue": "#9fb7c8", "blue": "#4f6e94", "darkblue": "#2f3f5f", "navy": "#2f3f5f", "teal": "#4f8a8c",
    "turquoise": "#5fa3a3", "lightgreen": "#9cc0a4", "green": "#5e8a6a", "darkgreen": "#3d5a45",
}


def facade_tone(hexstr):
    """A mapped hex colour as a facade can really look: mappers often pick pure web colours (#FF0000,
    #0000FF) as shorthand for "red" or "blue", which would make a cartoon tower. Cap the saturation and
    keep the brightness in the range of painted concrete and tinted glass."""
    r, g, b = (int(hexstr[i:i + 2], 16) / 255 for i in (1, 3, 5))
    h, sat, val = colorsys.rgb_to_hsv(r, g, b)
    if 0.6 < h < 0.75:  # "blue" towers are blue glass, which leans cyan: desaturated pure blue reads lavender
        h = 0.59
    r, g, b = colorsys.hsv_to_rgb(h, min(sat, 0.42), min(0.9, max(0.22, val * (0.92 - 0.3 * sat))))  # vivid paint reads darker
    return "#" + "".join(f"{round(c * 255):02x}" for c in (r, g, b))


def osm_colour(v):
    v = (v or "").strip().lower().replace(" ", "").replace("_", "")
    if re.fullmatch(r"#[0-9a-f]{6}", v):
        return facade_tone(v)
    if re.fullmatch(r"#[0-9a-f]{3}", v):
        return facade_tone("#" + "".join(ch * 2 for ch in v[1:]))
    return OSM_COLOURS.get(v)


def osm_tag_style(t, h):
    """A facade style from the building's own OpenStreetMap colour tags, for towers without a photo style."""
    if h < 24:
        return None
    col = osm_colour(t.get("building:colour") or t.get("building:facade:colour"))
    mat = (t.get("building:material") or t.get("building:facade:material") or "").lower()
    if col is None:
        return None
    r, g, b = (int(col[i:i + 2], 16) / 255 for i in (1, 3, 5))
    bluish = b > r + 0.08 and b >= g - 0.02
    if mat == "glass" or (not mat and bluish):  # a blue or teal tower in Makati is nearly always a glass curtain wall
        return {"facade": "glass", "glass": col, "pattern": "curtain"}
    office = t.get("building") in ("office", "commercial") or "office" in t
    return {"facade": "concrete", "wall": col, "pattern": "ribbon" if office else "punched"}


SHOP_KINDS = ("commercial", "retail", "mixed_use", "kiosk", "supermarket")


MAX_ROOF_ITEMS = 40000
ROOF_ITEMS = [0]


def roof_details(roofs, mats, ring, h, rng, items=True, parapet=True):
    """What an aerial photo shows on a flat roof: a parapet rim, a stair or lift housing, blue plastic or
    steel water tanks and aircon units."""
    area = abs(ring_area(ring))
    if area < 40:
        return
    if parapet:
        roofs.prism(scale_ring(ring, 1.0), h, h + 0.8, mats.parapet, None, tile=(10.0, 10.0))
    if not items or area < 90 or ROOF_ITEMS[0] >= MAX_ROOF_ITEMS:
        return
    xs, ys = [p[0] for p in ring], [p[1] for p in ring]
    want = min(6, 1 + int(area / 180))
    placed = []
    for _ in range(want * 6):
        if len(placed) >= want:
            break
        x, y = rng.uniform(min(xs), max(xs)), rng.uniform(min(ys), max(ys))
        if not placed and area > 200:
            sx, sy, sz, mat = 3.2, rng.uniform(3.5, 5.0), 2.7, mats.parapet  # stair / lift housing
        else:
            k = rng.random()
            if k < 0.45:
                d = rng.uniform(1.2, 2.0)
                sx, sy, sz, mat = d, d, rng.uniform(1.3, 2.0), mats.tank_blue if rng.random() < 0.6 else mats.tank_steel
            else:
                sx, sy, sz, mat = rng.uniform(0.8, 1.3), rng.uniform(0.6, 0.9), 0.8, mats.aircon
        m = max(sx, sy) / 2 + 0.6
        if not all(point_in((x + dx * m, y + dy * m), ring) for dx, dy in ((1, 1), (-1, 1), (1, -1), (-1, -1))):
            continue
        if any(math.hypot(x - px, y - py) < m + pm for px, py, pm in placed):
            continue
        placed.append((x, y, m))
        roofs.box(x, y, h, sx, sy, sz, mat)
        ROOF_ITEMS[0] += 1


# ------------------------------------------------------------------------------------------------
# Tower facades in 3D: what makes a real tower read as one from the street and from the air is relief:
# slab edges and balconies that throw a shadow line at every floor, mullions and fins on glass.
# ------------------------------------------------------------------------------------------------
RELIEF = {
    # pattern: (kind, outward depth m, thickness or fin width m, fin spacing m)
    "slab": ("band", 0.45, 0.24, 0),      # plain condo: slab edges at every floor
    "balcony": ("band", 0.95, 0.22, 0),   # condo with balconies all round
    "ribbon": ("band", 0.28, 0.85, 0),    # office: spandrel bands between ribbon windows
    "curtain": ("fin", 0.22, 0.16, 3.0),  # glass curtain wall: aluminium mullions
    "fins": ("fin", 0.7, 0.3, 2.6),       # deep vertical fins
    "punched": None,                      # punched windows: the texture and its bump map carry them
    "blank": None,                        # windowless cladding
    "slots": None,                        # openings of a parking floor
}


CHECKED = {}  # OSM id -> a building rebuilt from reference photos only (checked/<slug>.json, checked.py)
MEASURED = {}  # OSM id -> wall colour measured in photos (measured-walls.json), for buildings without a style of their own


MEASURED_ROOFS = {}  # OSM number -> colour of a low roof, measured in drone photos with photo_read.py
# What the measured roofs come in: sheets from new white to dark grey, maroon, rust, dark green and blue.
ROOF_COLOURS = ("#dcdcd8", "#c2c3c0", "#a6a8a7", "#8b8f90", "#707577", "#565b5d", "#3b3f41", "#7e4a4a", "#5f3535", "#9b5b48",
                "#7b6857", "#b3a78f", "#4e6a5c", "#33493f", "#7f978f", "#5b7f99", "#3d5f80")


def measured_look(key, h, oid):
    """A plain look in the wall colour measured in photos. The windows stay a guess, so the building still
    counts as unconfirmed."""
    wall = MEASURED.get(key)
    if not wall or h < 20:
        return None
    if max(int(wall[i:i + 2], 16) for i in (1, 3, 5)) < 128:  # a tower that reads dark from afar is a glass one
        return {"facade": "glass", "wall": wall, "glass": "#33404c", "pattern": "ribbon"}
    pattern = "punched" if h < 40 else ("balcony", "punched", "ribbon")[oid % 3]
    return {"facade": "concrete", "wall": wall, "glass": "#4a5158", "pattern": pattern}


# Towers no photo shows yet: looks that are common in the drone photos of Makati, Mandaluyong and Pasig, so that a
# row of them does not read as copies of one box. Only paint, windows and piers; never a crown or a setback.
TYPICAL_CONDOS = (
    {"wall": "#e4e0d6", "glass": "#33424f", "pattern": "balcony"},
    {"wall": "#d6cbb6", "glass": "#2f3a42", "pattern": "punched"},
    {"wall": "#e9e8e4", "glass": "#3a4650", "pattern": "balcony", "accent": "#a39a8c", "accent_as": "strips"},
    {"wall": "#cbb698", "glass": "#33383c", "pattern": "balcony", "accent": "#e9e4d8", "accent_as": "edges"},
    {"wall": "#dcdddc", "glass": "#33424f", "pattern": "punched", "accent": "#7f868c", "accent_as": "pier"},
    {"wall": "#b79c84", "glass": "#2f3336", "pattern": "punched"},
    {"wall": "#eceae4", "glass": "#3a4650", "pattern": "punched", "accent": "#b98f74", "accent_as": "edges"},
    {"wall": "#aeb1b1", "glass": "#2c363e", "pattern": "balcony"},
    {"wall": "#e6dcc4", "glass": "#33424f", "pattern": "balcony", "accent": "#8d7460", "accent_as": "slot"},
    {"wall": "#c9cbca", "glass": "#33424f", "pattern": "ribbon"},
)
TYPICAL_OFFICES = (
    {"facade": "glass", "glass": "#4a6478", "wall": "#9aa3aa", "pattern": "curtain"},
    {"facade": "glass", "glass": "#3d4d56", "wall": "#6f777d", "pattern": "curtain"},
    {"facade": "glass", "glass": "#4d6c6a", "wall": "#a9b1b0", "pattern": "curtain"},
    {"wall": "#cfcac0", "glass": "#2f3a42", "pattern": "ribbon"},
    {"wall": "#b7b3aa", "glass": "#33383c", "pattern": "ribbon"},
    {"facade": "glass", "glass": "#4b4a44", "wall": "#8f8778", "pattern": "fins"},
    {"wall": "#d9d8d3", "glass": "#2c363e", "pattern": "fins"},
    {"facade": "glass", "glass": "#56707f", "wall": "#d5d8d9", "pattern": "fins"},
)


def typical_style(t, seed):
    """A plausible look for a tower without a photo; `guess` keeps its materials apart from the confirmed ones."""
    rng = random.Random(seed * 7 + 3)
    return dict(rng.choice(TYPICAL_OFFICES if is_office(t, rng, 60) else TYPICAL_CONDOS), guess=True)


def tower_look(t, rng, h, style, mats):
    """Facade material, texture tile, relief pattern and frame colour of a tower. The frame is a pair of
    colours when the photo shows bands that alternate from floor to floor."""
    if style:  # colours and window pattern read from a street photo of this building
        glass = style.get("facade") == "glass"
        pattern = style.get("pattern") or ("curtain" if glass else "punched")
        frame = style.get("wall") or ("#b9c0c7" if glass else "#e6e4de")
        if style.get("accent") and style.get("accent_as") == "bands":
            frame = (frame, style["accent"])
        return mats.facade_for(style), (8.0, 2 * FLOOR_M), pattern, frame
    if is_office(t, rng, h):
        return rng.choice(mats.office), (6.0, 2 * FLOOR_M), "curtain", "#a4abb0"
    return rng.choice(mats.condo), (8.0, 2 * FLOOR_M), "slab", "#e2e0da"


def relief(mb, mats, ring, z0, z1, pattern, frame):
    """Slab edges, spandrel bands or mullions on one tower section from z0 to z1."""
    spec = RELIEF.get(pattern)
    if not spec or z1 - z0 < 2 * FLOOR_M:
        return
    kind, depth, size, spacing = spec
    body = simplify_ring(ring, 0.6)
    if len(body) > 28:
        body = simplify_ring(ring, 1.5)
    if kind == "band":
        colours = frame if isinstance(frame, tuple) else (frame,)
        slabs = [mats.relief_mat("slab", c) for c in colours]
        outer = offset_ring(body, depth)
        n = len(body)
        k0 = int(math.ceil((z0 + FLOOR_M * 0.5) / FLOOR_M))
        k1 = int((z1 - FLOOR_M * 0.5) / FLOOR_M)
        for k in range(k0, k1 + 1):
            zt = k * FLOOR_M + 0.05  # aligned with the floor lines of the facade textures
            zb = zt - size
            mat = slabs[(k - 1) % len(slabs)]  # the band hangs below the floor line, on the storey under it
            for i in range(n):
                a, b = body[i], body[(i + 1) % n]
                A, B = outer[i], outer[(i + 1) % n]
                mb.quad((*A, zb), (*B, zb), (*B, zt), (*A, zt), mat)  # front
                mb.quad((*a, zt), (*A, zt), (*B, zt), (*b, zt), mat)  # top
                mb.quad((*a, zb), (*b, zb), (*B, zb), (*A, zb), mat)  # underside
        return
    mat = mats.relief_mat("fin", frame[0] if isinstance(frame, tuple) else frame)
    n = len(body)
    for i in range(n):
        (x1, y1), (x2, y2) = body[i], body[(i + 1) % n]
        L = math.hypot(x2 - x1, y2 - y1)
        if L < spacing * 1.5:
            continue
        ux, uy = (x2 - x1) / L, (y2 - y1) / L
        nx, ny = uy, -ux  # outward for a counter-clockwise ring
        count = int(L / spacing)
        step = L / count
        w = size / 2
        for j in range(1, count):
            px, py = x1 + ux * step * j, y1 + uy * step * j
            a = (px - ux * w, py - uy * w)
            b = (px + ux * w, py + uy * w)
            A = (a[0] + nx * depth, a[1] + ny * depth)
            B = (b[0] + nx * depth, b[1] + ny * depth)
            mb.quad((*a, z0), (*A, z0), (*A, z1), (*a, z1), mat)
            mb.quad((*A, z0), (*B, z0), (*B, z1), (*A, z1), mat)
            mb.quad((*B, z0), (*b, z0), (*b, z1), (*B, z1), mat)


def accent_panels(mb, mats, ring, z0, z1, style):
    """The coloured feature a photo shows on a facade: a painted pier up the middle of each long side
    ("pier"), several thinner strips ("strips"), a dark recess ("slot"), a block of coloured windows at one
    end of it ("block"), coloured glass bays at both ends ("corners"), a painted end ("edge") or both ends
    ("edges"), or blocks of the second colour that change place every five floors ("checker")."""
    painted_bands(mb, mats, ring, z0, z1, style)
    kind = style.get("accent_as") if style and style.get("accent") else None
    if kind not in ("pier", "block", "strips", "slot", "corners", "edge", "edges", "checker") or z1 - z0 < 3 * FLOOR_M:
        return
    body = simplify_ring(ring, 0.6)
    n = len(body)
    sides = [math.hypot(body[(i + 1) % n][0] - body[i][0], body[(i + 1) % n][1] - body[i][1]) for i in range(n)]
    longest = max(sides)
    if kind == "checker":
        checker_panels(mb, mats, body, sides, z0, z1, style)
        return
    if kind == "block":
        mat = mats.facade_for({"facade": "concrete", "wall": style["accent"], "glass": style.get("glass"), "pattern": "punched"})
        floors = int((z1 - z0) / FLOOR_M)
        z0 = math.ceil(z0 / FLOOR_M + floors * 0.35) * FLOOR_M
        depth = 0.6
    elif kind == "corners":
        mat = mats.facade_for({"facade": "glass", "wall": style.get("wall"), "glass": style["accent"], "pattern": "curtain"})
        depth = 1.05
    else:
        mat = mats.relief_mat("slab", style["accent"])
        depth = 1.1  # proud of the balcony slabs
    for i in range(n):
        L = sides[i]
        if L < 12 or L < 0.6 * longest:
            continue
        (x1, y1), (x2, y2) = body[i], body[(i + 1) % n]
        ux, uy = (x2 - x1) / L, (y2 - y1) / L
        nx, ny = uy, -ux
        w = min(2.2, L * 0.06)
        e = max(2.4, min(5.0, L * 0.14))
        spans = {"edges": [(0.0, e), (L - e, L)], "edge": [(0.0, e) if ux + uy * 0.01 > 0 else (L - e, L)],
                 "block": [(L * 0.62, L - 0.4)], "pier": [(L / 2 - w, L / 2 + w)], "slot": [(L / 2 - w * 0.7, L / 2 + w * 0.7)],
                 "strips": [(L * f - w * 0.45, L * f + w * 0.45) for f in (0.2, 0.4, 0.6, 0.8)],
                 "corners": [(0.2, min(6.0, L * 0.2)), (L - min(6.0, L * 0.2), L - 0.2)]}[kind]
        side = mats.relief_mat("slab", style.get("wall") or style["accent"]) if kind == "corners" else mats.relief_mat("slab", style["accent"])
        for s0, s1 in spans:
            a, b = (x1 + ux * s0, y1 + uy * s0), (x1 + ux * s1, y1 + uy * s1)
            A, B = (a[0] + nx * depth, a[1] + ny * depth), (b[0] + nx * depth, b[1] + ny * depth)
            th = 2 * FLOOR_M
            v0, v1, wu = z0 / th, z1 / th, (s1 - s0) / 8.0
            mb.quad((*A, z0), (*B, z0), (*B, z1), (*A, z1), mat, ((0, v0), (wu, v0), (wu, v1), (0, v1)))
            mb.quad((*a, z0), (*A, z0), (*A, z1), (*a, z1), side)
            mb.quad((*B, z0), (*b, z0), (*b, z1), (*B, z1), side)
            mb.quad((*a, z1), (*A, z1), (*B, z1), (*b, z1), side)
            mb.quad((*a, z0), (*b, z0), (*B, z0), (*A, z0), side)


def painted_bands(mb, mats, ring, z0, z1, style):
    """Horizontal paint all round a tower: "stripes": [colour, metres from one to the next, height of each] and
    "band": [colour, height it starts at, its height] for a single one, such as a glass sky lobby."""
    if not style or not (style.get("stripes") or style.get("band")):
        return
    body = offset_ring(simplify_ring(ring, 0.6), 1.1 if style.get("pattern") == "balcony" else 0.45)
    if style.get("band"):
        color, at, high = style["band"]
        mat = mats.facade_for({"facade": "glass", "wall": color, "glass": color, "pattern": "curtain"})
        if z0 < at < z1:
            mb.prism(body, at, min(z1, at + high), mat, mats.roof_flat, tile=(8.0, 2 * FLOOR_M), bottom=True)
    if style.get("stripes"):
        color, every, high = style["stripes"]
        mat = mats.relief_mat("slab", color)
        z = z1 - high
        while z > z0 + 1:
            mb.prism(body, z, z + high, mat, mat, bottom=True)
            z -= every


def checker_panels(mb, mats, body, sides, z0, z1, style):
    """Blocks of a second wall colour that change place every five floors, with their windows."""
    mat = mats.facade_for({"facade": "concrete", "wall": style["accent"], "glass": style.get("glass"), "pattern": style.get("pattern")})
    side = mats.relief_mat("slab", style["accent"])
    n, tall, th = len(body), 5 * FLOOR_M, 2 * FLOOR_M
    rows = max(1, round((z1 - z0) / tall))
    tall = (z1 - z0) / rows
    for i in range(n):
        L = sides[i]
        if L < 6:
            continue
        (x1, y1), (x2, y2) = body[i], body[(i + 1) % n]
        ux, uy = (x2 - x1) / L, (y2 - y1) / L
        nx, ny = uy * 1.1, -ux * 1.1
        cols = 3 if L < 40 else 5
        for row in range(rows):
            a0, a1 = z0 + row * tall, z0 + (row + 1) * tall
            for col in range(row % 2, cols, 2):
                s0, s1 = L * col / cols, L * (col + 1) / cols
                a, b = (x1 + ux * s0, y1 + uy * s0), (x1 + ux * s1, y1 + uy * s1)
                A, B, w = (a[0] + nx, a[1] + ny), (b[0] + nx, b[1] + ny), (s1 - s0) / 8.0
                mb.quad((*A, a0), (*B, a0), (*B, a1), (*A, a1), mat, ((0, a0 / th), (w, a0 / th), (w, a1 / th), (0, a1 / th)))
                mb.quad((*a, a0), (*A, a0), (*A, a1), (*a, a1), side)
                mb.quad((*B, a0), (*b, a0), (*b, a1), (*B, a1), side)
                mb.quad((*a, a1), (*A, a1), (*B, a1), (*b, a1), side)
                mb.quad((*a, a0), (*b, a0), (*B, a0), (*A, a0), side)


def split_towers(ring, count, fill):
    """The outlines of several like towers in a row that the map draws as one shape: `count` boxes along its
    longest direction, each filling `fill` of its share."""
    cx, cy, hl, hs, ang, _ = min_rect(ring)
    ux, uy = math.cos(ang), math.sin(ang)
    out = []
    for k in range(count):
        m = -hl + (2 * k + 1) * hl / count
        w, d = hl / count * fill, hs * 0.94
        out.append([(cx + (m + a * w) * ux - b * d * uy, cy + (m + a * w) * uy + b * d * ux) for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))])
    return out


def tower_section(mb, mats, ring, z0, z1, facade, tile, uoff, pattern, frame, roof=True, bottom=False):
    mb.prism(ring, z0, z1, facade, mats.roof_flat if roof else None, tile=tile, u_off=uoff, bottom=bottom)
    relief(mb, mats, ring, z0, z1, pattern, frame)


COMPASS = {"N": 0, "NNE": 22.5, "NE": 45, "ENE": 67.5, "E": 90, "ESE": 112.5, "SE": 135, "SSE": 157.5, "S": 180,
           "SSW": 202.5, "SW": 225, "WSW": 247.5, "W": 270, "WNW": 292.5, "NW": 315, "NNW": 337.5}


def roof_direction(t):
    """roof:direction as a unit vector pointing down the slope (x east, y north), or None."""
    v = str(t.get("roof:direction", "")).strip().upper()
    for word in ("NORTH", "SOUTH", "EAST", "WEST"):  # some mappers write "east" or "north-west" in full
        v = v.replace(word, word[0])
    v = v.replace("-", "").replace(" ", "") if v.strip("NESW -") == "" else v
    try:
        deg = float(v)
    except ValueError:
        deg = COMPASS.get(v)
    if deg is None:
        return None
    return (math.sin(math.radians(deg)), math.cos(math.radians(deg)))


def roof_rise(t, h, shape):
    try:
        r = float(str(t.get("roof:height", "")).split()[0])
        if r > 0:
            return min(r, h * 0.5)
    except (ValueError, IndexError):
        pass
    if shape == "skillion":
        return min(22.0, max(3.0, h * 0.1))
    if shape in ("dome", "onion"):
        return None  # from the footprint: a half sphere
    return min(28.0, max(3.0, h * 0.09))


def shaped_roof(mb, roofs, mats, ring, z0, h, shape, t, facade, tile, uoff, down=None):
    """Walls and roof of a section whose roof is mapped as skillion, pyramidal, dome or onion.
    Returns the height the walls reach, or None if the shape is not one of these."""
    if shape not in ("skillion", "pyramidal", "dome", "onion"):
        return None
    rise = roof_rise(t, h, shape)
    col = osm_colour(t.get("roof:colour"))  # a mapped roof colour, such as a gold crown
    skin = mats.relief_mat("slab", col) if col else mats.crown_metal
    cx, cy = centroid(ring)
    if shape == "skillion":
        d = roof_direction(t) or down
        if d is None:
            rect = min_rect(ring)
            ang = rect[4] if rect else 0.0
            d = (math.cos(ang), math.sin(ang))
        proj = [x * d[0] + y * d[1] for x, y in ring]
        lo, hi = min(proj), max(proj)
        span = (hi - lo) or 1.0
        tops = [h - rise * (p - lo) / span for p in proj]  # high side up-slope, low side down-slope
        tw, th = tile
        run = uoff
        n = len(ring)
        for i in range(n):
            (x1, y1), (x2, y2) = ring[i], ring[(i + 1) % n]
            seg = math.hypot(x2 - x1, y2 - y1)
            if seg < 0.01:
                continue
            u0, u1 = run / tw, (run + seg) / tw
            z1a, z1b = tops[i], tops[(i + 1) % n]
            mb.quad((x1, y1, z0), (x2, y2, z0), (x2, y2, z1b), (x1, y1, z1a), facade,
                    ((u0, z0 / th), (u1, z0 / th), (u1, z1b / th), (u0, z1a / th)))
            run += seg
        roofs.face([(x, y, z) for (x, y), z in zip(ring, tops)], [(x / 10, y / 10) for x, y in ring], skin)
        return h - rise
    if shape == "pyramidal":
        mb.prism(ring, z0, h - rise, facade, None, tile=tile, u_off=uoff)
        for i in range(len(ring)):
            (x1, y1), (x2, y2) = ring[i], ring[(i + 1) % len(ring)]
            roofs.face([(x1, y1, h - rise), (x2, y2, h - rise), (cx, cy, h)], [(0, 0), (1, 0), (0.5, 1)], skin)
        return h - rise
    # dome / onion: rings closing in on the centre along a quarter circle (an onion bulges first)
    r = math.sqrt(abs(ring_area(ring)) / math.pi)
    rise = rise or r
    base = h - rise
    mb.prism(ring, z0, base, facade, None, tile=tile, u_off=uoff)
    steps = 7
    prev = ring
    for k in range(1, steps + 1):
        a = (math.pi / 2) * k / steps
        scale = math.cos(a) * (1.0 + (0.25 * math.sin(2 * a) if shape == "onion" else 0.0))
        z = base + rise * math.sin(a)
        cur = scale_ring(ring, max(scale, 0.02))
        zp = base + rise * math.sin((math.pi / 2) * (k - 1) / steps)
        for i in range(len(ring)):
            p1, p2 = prev[i], prev[(i + 1) % len(ring)]
            q1, q2 = cur[i], cur[(i + 1) % len(ring)]
            roofs.quad((*p1, zp), (*p2, zp), (*q2, z), (*q1, z), skin)
        prev = cur
    return base


# ------------------------------------------------------------------------------------------------
# Tops of towers. Only a top somebody can see in a photo is modelled ("crown" in the style file);
# every other tower gets a plain flat roof with a plant room, never an invented crown.
# ------------------------------------------------------------------------------------------------
CROWNS = ("flat", "plant", "mast", "cornice", "mansard", "pergola", "frame", "setback", "slant", "peaks", "barrel",
          "canopy", "blade", "pyramid", "spire", "dome")


def crown_above(style):
    """How far the top of this style rises over the last roof (m), to fit a published total height."""
    style = style or {}
    crown = style.get("crown")
    size = float(style.get("crown_h") or {"pergola": 5.0, "frame": 6.0, "canopy": 8.0, "blade": 14.0, "mast": 20.0}.get(crown, 0))
    if crown in ("slant", "peaks", "barrel", "mansard", "pyramid", "spire", "dome", "cornice"):
        size = 0.0
    mast = float(style.get("mast") or 0) + (0 if crown != "mast" or style.get("mast") else size)
    return max(size if crown != "mast" else 0.0, 6.0 + mast if mast else 0.0, 0.0 if crown else 6.0)


def roof_extras(roofs, mats, ring, h, style):
    """What an aerial photo shows on this building's roof: its paint, large water tanks, a round helipad."""
    style = style or {}
    if style.get("roof"):
        roofs.flat(ring, h + 0.4, mats.roof_paint(style["roof"]))  # clear of the slab: Draco rounds to ~0.25 m
    cx, cy, hl, hs, ang, _ = min_rect(ring) if len(ring) >= 4 else (*centroid(ring), 5, 5, 0, 0)
    c, s = math.cos(ang), math.sin(ang)

    def drum(x, y, r, z0, z1, side, top, n=20):
        circle = [(x + r * math.cos(2 * math.pi * k / n), y + r * math.sin(2 * math.pi * k / n)) for k in range(n)]
        roofs.prism(circle, z0, z1, side, top, bottom=True)

    for k in range(int(style.get("tanks") or 0)):  # one per corner
        u, v = ((-1, -1), (1, 1), (-1, 1), (1, -1))[k % 4]
        r = min(3.2, hs * 0.22)
        u, v = u * (hl * 0.92 - r), v * (hs * 0.92 - r)
        drum(cx + u * c - v * s, cy + u * s + v * c, r, h, h + 7.0, mats.parapet, mats.parapet)
    if style.get("helipad"):  # held above the roof on a smaller drum
        r = min(hl, hs) * 0.78
        drum(cx, cy, r * 0.45, h, h + 7.0, mats.concrete, None)
        drum(cx, cy, r, h + 7.0, h + 8.2, mats.parapet, mats.roof_flat, n=28)


def clip_half(ring, px, py, nx, ny):
    """The part of a ring on the side of the line through (px, py) that (nx, ny) points to."""
    out = []
    n = len(ring)
    for i in range(n):
        a, b = ring[i], ring[(i + 1) % n]
        da, db = (a[0] - px) * nx + (a[1] - py) * ny, (b[0] - px) * nx + (b[1] - py) * ny
        if da >= 0:
            out.append(a)
        if (da >= 0) != (db >= 0):
            k = da / (da - db)
            out.append((a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k))
    return clean_ring(out)


def post_frame(mb, ring, z, rise, mat, size=0.7, every=7.0):
    """Posts round the edge of a roof carrying a beam."""
    body = simplify_ring(ring, 1.0)
    n = len(body)
    for i in range(n):
        (x1, y1), (x2, y2) = body[i], body[(i + 1) % n]
        L = math.hypot(x2 - x1, y2 - y1)
        k = max(1, int(L / every))
        for j in range(k):
            x, y = x1 + (x2 - x1) * j / k, y1 + (y2 - y1) * j / k
            beam(mb, (x, y, z), (x, y, z + rise), size, mat)
        beam(mb, (x1, y1, z + rise), (x2, y2, z + rise), size, mat)


def sloped_top(mb, roofs, ring, z0, top_of, facade, tile, uoff, mat):
    """Walls from z0 up to the height top_of(x, y) gives at each corner, and the roof over them."""
    tw, th = tile
    run = uoff
    n = len(ring)
    tops = [top_of(x, y) for x, y in ring]
    for i in range(n):
        (x1, y1), (x2, y2) = ring[i], ring[(i + 1) % n]
        seg = math.hypot(x2 - x1, y2 - y1)
        if seg < 0.01:
            continue
        u0, u1, za, zb = run / tw, (run + seg) / tw, tops[i], tops[(i + 1) % n]
        mb.quad((x1, y1, z0), (x2, y2, z0), (x2, y2, zb), (x1, y1, za), facade,
                ((u0, z0 / th), (u1, z0 / th), (u1, zb / th), (u0, za / th)))
        run += seg
    roofs.face([(x, y, z) for (x, y), z in zip(ring, tops)], [(x / 10, y / 10) for x, y in ring], mat)


SIDES = {"n": (0, 1), "s": (0, -1), "e": (1, 0), "w": (-1, 0)}


def end_walls(mb, mats, ring, z0, z1, style):
    """Windowless concrete walls. "ends": "blank" - the short sides of a slab, as on many older towers; or the
    compass sides that are blank ("n", "n,s"). "end_gap": share of the wall's middle left to its windows."""
    sides = [d.strip() for d in style["ends"].split(",")]
    rect = min_rect(ring) if len(ring) >= 4 else None
    if rect is None or (sides == ["blank"] and rect[2] < 1.15 * rect[3]):
        return
    gap = float(style.get("end_gap") or 0)
    ux, uy = math.cos(rect[4]), math.sin(rect[4])
    mat = mats.facade_for({"facade": "concrete", "wall": style.get("end_color") or style.get("wall") or "#d8d5cc", "pattern": "blank"})
    body = simplify_ring(ring, 0.6)
    n = len(body)
    d = 1.05 if style.get("pattern") == "balcony" else 0.4  # past the slab edges of the window walls
    for i in range(n):
        (x1, y1), (x2, y2) = body[i], body[(i + 1) % n]
        L = math.hypot(x2 - x1, y2 - y1)
        if L < 4:
            continue
        if sides == ["blank"]:
            if abs((x2 - x1) * ux + (y2 - y1) * uy) / L > 0.45:
                continue
        else:
            ox, oy = (y2 - y1) / L, -(x2 - x1) / L  # the way this wall faces
            if not any(ox * SIDES[w][0] + oy * SIDES[w][1] > 0.8 for w in sides):
                continue
        nx, ny = (y2 - y1) / L * d, -(x2 - x1) / L * d
        th = 2 * FLOOR_M
        for f0, f1 in (((0.0, 0.5 - gap / 2), (0.5 + gap / 2, 1.0)) if gap and L > 10 else ((0.0, 1.0),)):
            a = (x1 + (x2 - x1) * f0, y1 + (y2 - y1) * f0)
            b = (x1 + (x2 - x1) * f1, y1 + (y2 - y1) * f1)
            A, B, w = (a[0] + nx, a[1] + ny), (b[0] + nx, b[1] + ny), L * (f1 - f0)
            mb.quad((*A, z0), (*B, z0), (*B, z1), (*A, z1), mat, ((0, z0 / th), (w / 8, z0 / th), (w / 8, z1 / th), (0, z1 / th)))
            mb.quad((*a, z0), (*A, z0), (*A, z1), (*a, z1), mat)
            mb.quad((*B, z0), (*b, z0), (*b, z1), (*B, z1), mat)
            mb.quad((*a, z1), (*A, z1), (*B, z1), (*b, z1), mat)


def tower_with_top(mb, roofs, mats, ring, base, h, style, facade, tile, uoff, pattern, frame, rng, bottom=False):
    """A tower from base to h with the top its style names. Crowns that stand on the roof rise above h."""
    style = style or {}
    crown = style.get("crown") or "plant"
    color = style.get("crown_color")
    rect = min_rect(ring) if len(ring) >= 4 else None
    if rect is None or h - base < 20:
        crown = crown if crown in ("flat", "plant", "cornice", "mast", "pergola", "frame") or (crown == "pyramid" and h - base >= 8) else "plant"
    trim = mats.relief_mat("slab", color or (frame[0] if isinstance(frame, tuple) else frame))
    metal = mats.relief_mat("slab", color) if color else mats.crown_metal
    size = float(style.get("crown_h") or 0)

    # the last floors in another glass (a penthouse level, a lit crown)
    cap = 0.0
    if style.get("cap_glass"):
        cap = min(h * 0.3, float(style.get("cap_h") or 3 * FLOOR_M))
        cap_look = dict(style, facade="glass", pattern="curtain", glass=style["cap_glass"], wall=style.get("cap_wall") or style.get("wall"))
        cap_facade = mats.facade_for(cap_look)

    def section(r, z0, z1, roof=True, low=False):
        """One straight piece of the tower; the part above the cap line gets the cap's glass."""
        cut = h - cap if cap else z1
        if cap and z1 > cut + 0.5:
            if z0 < cut - 0.5:
                tower_section(mb, mats, r, z0, cut, facade, tile, uoff, pattern, frame, roof=False, bottom=low)
            mb.prism(r, max(z0, cut), z1, cap_facade, mats.roof_flat if roof else None, tile=tile, u_off=uoff)
            relief(mb, mats, r, max(z0, cut), z1, "curtain", style.get("cap_wall") or "#c4c9cc")
        else:
            tower_section(mb, mats, r, z0, z1, facade, tile, uoff, pattern, frame, roof=roof, bottom=low)

    top, straight = ring, h  # the outline at roof level, and where the full-size body ends
    if crown == "setback" or style.get("steps"):  # [scale of the outline, share of the height it starts at]
        steps = style.get("steps") or [[0.84, 0.86], [0.66, 0.94]]
        z, cur = base, ring
        for scale, at in steps:
            zt = max(z + 1, h * at)
            section(cur, z, zt, low=bottom and z == base)
            roof_details(roofs, mats, cur, zt, rng, items=False)
            straight = min(straight, zt)
            z, cur = zt, scale_ring(ring, scale)
        section(cur, z, h)
        top = cur
    elif crown in ("slant", "peaks", "barrel", "mansard", "pyramid", "spire", "dome"):
        cx, cy, hl, hs, ang, _ = rect
        ux, uy = math.cos(ang), math.sin(ang)
        if style.get("crown_dir"):  # the compass side the roof falls towards
            d = roof_direction({"roof:direction": style["crown_dir"]})
        else:
            d = (ux, uy)
        rise = size or {"slant": 12.0, "peaks": 22.0, "barrel": min(9.0, hs), "mansard": 9.0, "pyramid": 14.0,
                        "spire": 26.0, "dome": hs}[crown]
        rise = min(rise, (h - base) * 0.4)
        z1 = h - rise
        straight = z1
        if crown == "slant":
            proj = [x * d[0] + y * d[1] for x, y in ring]
            lo, span = min(proj), (max(proj) - min(proj)) or 1.0
            section(ring, base, z1, roof=False, low=bottom)
            sloped_top(mb, roofs, ring, z1, lambda x, y: h - rise * (x * d[0] + y * d[1] - lo) / span, facade, tile, uoff, metal)
        elif crown == "peaks":  # two blades side by side whose roofs climb in opposite directions, a slot between them
            section(ring, base, z1, low=bottom)
            for side in (1, -1):
                half = clip_half(ring, cx - uy * 0.8 * side, cy + ux * 0.8 * side, -uy * side, ux * side)
                if not half:
                    continue
                proj = [x * ux * side + y * uy * side for x, y in half]
                lo, span = min(proj), (max(proj) - min(proj)) or 1.0
                low_h = z1 + rise * (0.0 if side == 1 else 0.12)
                sloped_top(mb, roofs, half, z1, lambda x, y: low_h + (h - (0 if side == 1 else rise * 0.2) - low_h) * ((x * ux + y * uy) * side - lo) / span,
                           facade, tile, uoff, metal)
        elif crown == "barrel":  # a vault running along the building, or towards crown_dir
            section(ring, base, z1, low=bottom)
            if style.get("crown_dir") and abs(ux * d[0] + uy * d[1]) < 0.7:
                ux, uy, hl, hs = -uy, ux, hs, hl
            hw = hs * 0.98
            n = 10
            arc = [(-hw * math.cos(math.pi * k / n), rise * math.sin(math.pi * k / n)) for k in range(n + 1)]

            def at(along, across, z):
                return (cx + ux * along - uy * across, cy + uy * along + ux * across, z1 + z)

            L = hl * 0.98
            vault = cap_facade if cap else metal
            for k in range(n):
                (v1, w1), (v2, w2) = arc[k], arc[k + 1]
                mb.quad(at(L, v1, w1), at(L, v2, w2), at(-L, v2, w2), at(-L, v1, w1), vault,
                        ((0, k / 6), (0, (k + 1) / 6), (L / 4, (k + 1) / 6), (L / 4, k / 6)))
            for s in (1, -1):
                pts = [at(L * s, v, w) for v, w in (arc if s == 1 else arc[::-1])]
                pts = pts[::-1]
                mb.face(pts, [(p[2] / 8, p[0] / 8) for p in pts], trim)
            if style.get("crown_trim"):  # a painted edge round the sheet
                rim = mats.relief_mat("slab", style["crown_trim"])
                for s in (1, -1):
                    for (v1, w1), (v2, w2) in zip(arc, arc[1:]):
                        beam(mb, at(L * s, v1, w1), at(L * s, v2, w2), 0.9, rim)
                    beam(mb, at(-L, hw * s, 0.4), at(L, hw * s, 0.4), 0.9, rim)
        elif crown == "mansard":
            section(ring, base, z1, roof=False, low=bottom)
            low, up = offset_ring(simplify_ring(ring, 0.6), 0.6), scale_ring(simplify_ring(ring, 0.6), 1 - min(0.35, rise * 0.55 / max(hs, 1)))
            for i in range(len(low)):
                j = (i + 1) % len(low)
                roofs.quad((*low[i], z1), (*low[j], z1), (*up[j], h), (*up[i], h), metal)
            roofs.flat(low, z1 - 0.02, trim)
            roofs.flat(up, h, mats.roof_flat)
            top = up
        elif crown == "dome":
            shaped_roof(mb, roofs, mats, ring, base, h, "dome", {"roof:height": rise}, facade, tile, uoff)
            relief(mb, mats, ring, base, z1, pattern, frame)
        else:  # pyramid, spire
            section(ring, base, z1, low=bottom)
            foot = scale_ring(simplify_ring(ring, 0.6), 0.94)
            tip = z1 + (rise if crown == "pyramid" else rise * 0.55)
            px, py = centroid(foot)
            for i in range(len(foot)):
                roofs.face([(*foot[i], z1), (*foot[(i + 1) % len(foot)], z1), (px, py, tip)], [(0, 0), (1, 0), (0.5, 1)], metal)
            if crown == "spire":
                beam(mb, (px, py, tip - 1), (px, py, h), 0.9, mats.crown_metal)
    else:
        section(ring, base, h, low=bottom)

    # what stands on the roof
    if crown in ("slant", "peaks", "barrel", "pyramid", "spire", "dome"):
        return straight
    cx, cy = centroid(top)
    tall = h > 100
    room = scale_ring(top, 0.35 if crown == "flat" else 0.45)
    room_h = 3.0 if crown == "flat" else 6.0 if tall else 4.0
    if crown == "pergola":  # a slab of slats held over the roof on posts, past the edge of the building
        rise = size or 5.0
        rim = offset_ring(simplify_ring(top, 1.0), 1.2)
        post_frame(mb, scale_ring(simplify_ring(top, 1.0), 0.96), h, rise, trim, 0.6)
        rx, ry, rl, rs, ra, _ = min_rect(rim) or (cx, cy, 5, 5, 0, 0)
        c, s = math.cos(ra), math.sin(ra)
        z = h + rise + 0.3
        for k in range(int(2 * rl / 2.4) + 1):
            u = -rl + k * 2.4
            beam(mb, (rx + u * c + rs * s, ry + u * s - rs * c, z), (rx + u * c - rs * s, ry + u * s + rs * c, z), 0.55, trim)
        for v in (-rs, 0.0, rs):
            beam(mb, (rx - rl * c - v * s, ry - rl * s + v * c, z), (rx + rl * c - v * s, ry + rl * s + v * c, z), 0.75, trim)
    elif crown == "cradle":  # slats on curved ribs that rise towards the two long sides, open to the sky
        rx, ry, rl, rs, ra, _ = min_rect(simplify_ring(top, 1.0)) or (cx, cy, 8, 8, 0, 0)
        if style.get("crown_dir"):  # the ribs rise towards this side and the one opposite
            dx, dy = roof_direction({"roof:direction": style["crown_dir"]})
            if abs(-math.sin(ra) * dx + math.cos(ra) * dy) < 0.7:
                ra, rl, rs = ra + math.pi / 2, rs, rl
        c, s = math.cos(ra), math.sin(ra)
        rise, rl, rs = size or 6.0, rl * 1.04, rs * 1.04

        def hold(u, v):
            return (rx + u * c - v * s, ry + u * s + v * c, h + 2.0 + rise * (v / rs) ** 2)

        across = [rs * (k / 5 - 1) for k in range(11)]
        for k in range(5):
            u = rl * (k / 2 - 1)
            for v1, v2 in zip(across, across[1:]):
                beam(mb, hold(u, v1), hold(u, v2), 0.6, mats.crown_metal)
            for v in (across[1], across[-2]):
                x, y, z = hold(u, v)
                beam(mb, (x, y, h), (x, y, z), 0.6, mats.concrete)
        for i, v in enumerate(across):
            edge = i in (0, 1, 9, 10)  # the outer strips are closed with coloured sheets
            beam(mb, hold(-rl, v), hold(rl, v), 0.8 if edge else 0.45, trim if edge else mats.crown_metal)
        for v1, v2 in ((across[0], across[2]), (across[-3], across[-1])):
            a, b, d, e = hold(-rl, v1), hold(rl, v1), hold(rl, v2), hold(-rl, v2)
            mb.quad(a, b, d, e, trim)
            mb.quad(*[(x, y, z - 0.15) for x, y, z in (e, d, b, a)], trim)
    elif crown == "frame":
        post_frame(mb, scale_ring(top, 0.98), h, size or 6.0, trim)
    elif crown == "canopy":  # a rim that flares out from the last floor
        rise = size or 8.0
        body = simplify_ring(top, 0.8)
        out = offset_ring(body, rise * 0.4)
        n = len(body)
        for i in range(n):
            j = (i + 1) % n
            mb.quad((*body[i], h), (*body[j], h), (*out[j], h + rise), (*out[i], h + rise), metal)
            mb.quad((*body[j], h + 0.2), (*body[i], h + 0.2), (*out[i], h + rise), (*out[j], h + rise), metal)
    elif crown == "cornice":  # a roof slab reaching past the walls
        rim = offset_ring(simplify_ring(top, 0.6), size or 1.3)
        mb.prism(rim, h - 0.6, h + 0.7, trim, mats.roof_flat, bottom=True)
    elif crown == "blade" and rect:  # a tall thin wall standing on the roof along the building
        rx, ry, rl, rs, ra, _ = min_rect(top) or rect
        c, s = math.cos(ra), math.sin(ra)
        rise = size or 14.0
        a, b = rl * 0.55, max(0.8, rs * 0.12)
        blade = [(rx + u * c - v * s, ry + u * s + v * c) for u, v in ((-a, -b), (a, -b), (a, b), (-a, b))]
        mb.prism(blade, h, h + rise, facade, mats.roof_flat, tile=tile)
    if crown != "cornice":
        roof_details(roofs, mats, top, h, rng, items=False, parapet=True)
    roof_extras(roofs, mats, top, h, style)
    if abs(ring_area(room)) > 10 and not style.get("helipad"):
        plant = mats.relief_mat("slab", style["plant_color"]) if style.get("plant_color") else mats.concrete
        mb.prism(room, h, h + room_h, plant, mats.roof_flat)
    mast = float(style.get("mast") or (size or 20.0 if crown == "mast" else 0))
    if mast:
        z = h + room_h
        beam(mb, (cx, cy, z - 0.5), (cx, cy, z + mast * 0.6), 1.0, mats.crown_metal)
        beam(mb, (cx, cy, z + mast * 0.6), (cx, cy, z + mast), 0.45, mats.crown_metal)
    if style.get("cap_color"):  # a painted band round the last floor
        mb.prism(offset_ring(simplify_ring(top, 0.6), 0.5), h - 1.4 * FLOOR_M, h + 0.9, mats.relief_mat("slab", style["cap_color"]),
                 mats.roof_paint(style["roof"]) if style.get("roof") else mats.roof_flat, bottom=True)
    return straight


def fin_front(mb, mats, ring, base, h, t, style, down, centre):
    """The strips a photo shows on the outer face of a sloped glass fin, and the thin line on every few floors.
    `front` lists them from the high end down the slope: from/to (0-1 along the face), and `color` (metal) or
    `glass` (a dark recess); `drop` ends one that many metres under the slope. `rim` is the slope's metal edge."""
    n = len(ring)
    c = centroid(ring)
    out = (c[0] - centre[0], c[1] - centre[1])
    faces = []
    for i in range(n):
        (x1, y1), (x2, y2) = ring[i], ring[(i + 1) % n]
        if (y2 - y1) * out[0] - (x2 - x1) * out[1] > 0:
            faces.append((math.dist(ring[i], ring[(i + 1) % n]), i))
    d = roof_direction(t) or down
    if not faces or d is None:
        return
    length, i = max(faces)
    a, b = ring[i], ring[(i + 1) % n]
    normal = ((b[1] - a[1]) / length, -(b[0] - a[0]) / length)
    proj = [x * d[0] + y * d[1] for x, y in ring]
    lo, span = min(proj), (max(proj) - min(proj)) or 1.0
    rise = roof_rise(t, h, "skillion")
    flip = a[0] * d[0] + a[1] * d[1] > b[0] * d[0] + b[1] * d[1]  # f = 0 is always the high end

    def at(f, off):
        k = 1 - f if flip else f
        return a[0] + (b[0] - a[0]) * k + normal[0] * off, a[1] + (b[1] - a[1]) * k + normal[1] * off

    def roof(f):
        x, y = at(f, 0.0)
        return h - rise * (x * d[0] + y * d[1] - lo) / span

    def panel(f0, f1, low, high, off, mat):
        """A strip standing `off` metres proud of the face; low and high give its edges at a place along the face."""
        if flip:
            f0, f1 = f1, f0
        p, q, P, Q = at(f0, 0.0), at(f1, 0.0), at(f0, off), at(f1, off)
        uv = [(f * length / 8.0, z / (2 * FLOOR_M)) for f, z in ((f0, low(f0)), (f1, low(f1)), (f1, high(f1)), (f0, high(f0)))]
        mb.quad((*P, low(f0)), (*Q, low(f1)), (*Q, high(f1)), (*P, high(f0)), mat, uv)
        mb.quad((*p, low(f0)), (*P, low(f0)), (*P, high(f0)), (*p, high(f0)), mat)
        mb.quad((*Q, low(f1)), (*q, low(f1)), (*q, high(f1)), (*Q, high(f1)), mat)
        mb.quad((*P, high(f0)), (*Q, high(f1)), (*q, high(f1)), (*p, high(f0)), mat)
        mb.quad((*p, low(f0)), (*q, low(f1)), (*Q, low(f1)), (*P, low(f0)), mat)

    for s in style["front"]:
        glass = s.get("glass")
        mat = mats.facade_for({"facade": "concrete", "glass": glass, "wall": glass, "pattern": "curtain"}) if glass else mats.relief_mat("slab", s["color"])
        drop = float(s.get("drop") or 0)
        panel(s["from"], s["to"], lambda f: base, lambda f, drop=drop: roof(f) - drop, 0.5 if glass else 0.9, mat)
    if style.get("rim"):
        panel(0.0, 1.0, lambda f: roof(f) - 1.6, roof, 0.95, mats.relief_mat("slab", style["rim"]))
    if style.get("lights"):  # thin light tubes along the slope and up the high edge, lit after dark by the site
        tube = mats.light_strip(style["lights"])
        panel(0.0, 1.0, lambda f: roof(f) - 0.5, roof, 1.15, tube)
        panel(0.0, 0.5 / length, lambda f: base + 6, lambda f: roof(f) - 0.4, 1.15, tube)
    if style.get("belts"):
        start = max([s["to"] for s in style["front"]], default=0.0)
        mat = mats.relief_mat("slab", style.get("belt_color") or style["wall"])
        z = base + style["belts"] * FLOOR_M
        while start < 1 and z < roof(start) - 3:
            end = 1.0 if roof(1.0) >= z else start + (1 - start) * (roof(start) - z) / (roof(start) - roof(1.0))
            panel(start, end, lambda f, z=z: z - 0.3, lambda f, z=z: z, 0.6, mat)
            z += style["belts"] * FLOOR_M


def lattice_crown(mb, mats, centre, z, radius, height, mast, color):
    """An open pyramid of white steel tubes on eight posts, with a mast, as on the AXA Life tower."""
    mat = mats.light_strip(color)
    foot, tip = z + height * 0.22, z + height
    x0, y0 = centre
    spots = [(math.cos(math.pi * k / 4 + 0.39), math.sin(math.pi * k / 4 + 0.39)) for k in range(8)]
    for k, (cx, cy) in enumerate(spots):
        nx, ny = spots[(k + 1) % 8]
        beam(mb, (x0 + cx * radius, y0 + cy * radius, z), (x0 + cx * radius, y0 + cy * radius, foot), 0.36, mat)
        beam(mb, (x0 + cx * radius, y0 + cy * radius, foot), (x0 + cx * 0.6, y0 + cy * 0.6, tip), 0.36, mat)
        for f in (0.0, 0.2, 0.4, 0.6, 0.8):
            r, zz = radius * (1 - f) + 0.6 * f, foot + (tip - foot) * f
            beam(mb, (x0 + cx * r, y0 + cy * r, zz), (x0 + nx * r, y0 + ny * r, zz), 0.22, mat)
    beam(mb, (x0, y0, tip - 1), (x0, y0, tip + mast), 0.36, mat)


def is_rear(style, a, b):
    """Whether the wall from a to b of a counter-clockwise ring is one no photo shows (`rear`, directions in degrees)."""
    facing = math.degrees(math.atan2(b[1] - a[1], a[0] - b[0])) % 360
    return any(abs((facing - r + 180) % 360 - 180) <= 30 for r in style.get("rear", ()))


def wall_sheet(mb, mats, a, b, base, h, mat):
    """One flat sheet 0.35 m in front of the wall from a to b of a counter-clockwise ring."""
    length = math.dist(a, b)
    o = ((b[1] - a[1]) / length * 0.35, (a[0] - b[0]) / length * 0.35)
    p, q = (a[0] + o[0], a[1] + o[1]), (b[0] + o[0], b[1] + o[1])
    mb.quad((*p, base), (*q, base), (*q, h), (*p, h), mat, ((0, 0), (length / 8, 0), (length / 8, (h - base) / 7), (0, (h - base) / 7)))
    for (x0, y0), (x1, y1) in ((a, p), (q, b)):
        mb.quad((x0, y0, base), (x1, y1, base), (x1, y1, h), (x0, y0, h), mat)
    mb.quad((*p, h), (*q, h), (*b, h), (*a, h), mat)


def rear_walls(mb, mats, ring, base, h, style):
    """The walls no photo shows, as one plain sheet over the pattern of the others: nothing is made up for them."""
    mat = mats.facade_for({**style, "pattern": "plain", "belts": None})
    for a, b in zip(ring, ring[1:] + ring[:1]):
        if is_rear(style, a, b):
            wall_sheet(mb, mats, a, b, base, h, mat)


def own_walls(mb, mats, ring, base, h, style):
    """Single walls that a photo shows with a look of their own (`walls`): dark with a pale line on every floor."""
    for w in style["walls"]:
        x, y = local(*w["at"])
        for a, b in zip(ring, ring[1:] + ring[:1]):
            if math.dist(((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), (x, y)) > 2:
                continue
            wall_sheet(mb, mats, a, b, base, h, mats.facade_for({"facade": "concrete", "wall": w["wall"], "pattern": "plain"}))
            length = math.dist(a, b)
            n = ((b[1] - a[1]) / length, (a[0] - b[0]) / length)
            line = mats.relief_mat("slab", w["line"])
            p, q = ((c[0] + n[0] * 0.55, c[1] + n[1] * 0.55) for c in (a, b))
            z = h - 0.6
            while z > base + 1:
                mb.quad((*p, z - 0.4), (*q, z - 0.4), (*q, z), (*p, z), line)
                mb.quad((*p, z), (*q, z), (*b, z), (*a, z), line)
                z -= w["floor_m"]


def belt_lines(mb, mats, ring, base, h, style):
    """The thin pale line round a glass tower on every few floors (`belts`)."""
    mat = mats.relief_mat("slab", style.get("belt_color") or style["wall"])
    outer = offset_ring(ring, 0.6)
    n = len(ring)
    z = base + style["belts"] * FLOOR_M
    while z < h - 3:
        for i in range(n):
            j = (i + 1) % n
            if is_rear(style, ring[i], ring[j]):
                continue
            mb.quad((*outer[i], z - 0.3), (*outer[j], z - 0.3), (*outer[j], z), (*outer[i], z), mat)
            mb.quad((*ring[i], z), (*outer[i], z), (*outer[j], z), (*ring[j], z), mat)
            mb.quad((*ring[i], z - 0.3), (*ring[j], z - 0.3), (*outer[j], z - 0.3), (*outer[i], z - 0.3), mat)
        z += style["belts"] * FLOOR_M


def add_part(mb, roofs, mats, ring, base, h, t, seed, style, top, down=None, parapet=True, centre=None):
    """One mapped 3D building part (a tower, a podium wing, a crown), in its building's facade.
    parapet: a rim round its roof, left out where a fin stands on the edge (the rim would show through it).
    centre: the middle of the whole building, which tells the outer face of a fin from the inner one."""
    rng = random.Random(seed)
    uoff = random.Random(seed + 1).random() * 20
    floating = base > 0.5
    if h >= 24:
        style = style or typical_style(t, seed)
    if h < 24 and not style:
        mat = rng.choice(mats.condo[:3])
        mb.prism(ring, base, h, mat, mats.roof_flat, tile=(8.0, 2 * FLOOR_M), u_off=uoff, bottom=floating)
        roof_details(roofs, mats, ring, h, rng, items=top)
        return
    facade, tile, pattern, frame = tower_look(t, rng, h, style, mats)
    shape = str(t.get("roof:shape", "")).lower()
    if shape and style and style.get("crown_color"):  # the photo knows the roof's colour better than the map
        t = {**t, "roof:colour": style["crown_color"]}
    if style and style.get("lattice"):  # an open steel pyramid on a flat roof, which the map draws as a solid one
        shape = ""
        lattice_crown(roofs, mats, centroid(ring), h, *style["lattice"])
    wall_top = shaped_roof(mb, roofs, mats, ring, base, h, shape, t, facade, tile, uoff, down)
    if wall_top is not None:
        relief(mb, mats, ring, base, wall_top, pattern, frame)
        if style and style.get("front") and centre and shape == "skillion":
            fin_front(mb, mats, ring, base, h, t, style, down, centre)
        return
    if style and style.get("belts"):
        belt_lines(mb, mats, ring, base, h, style)
    if top:
        z = tower_with_top(mb, roofs, mats, ring, base, h, style, facade, tile, uoff, pattern, frame, rng, bottom=floating)
    else:
        z = h
        tower_section(mb, mats, ring, base, h, facade, tile, uoff, pattern, frame, bottom=floating)
        roof_details(roofs, mats, ring, h, rng, items=False, parapet=parapet)
    accent_panels(mb, mats, ring, base, z, style)
    if style and style.get("ends"):
        end_walls(mb, mats, ring, base, z, style)
    if style and style.get("rear"):
        rear_walls(mb, mats, ring, base, z, style)
    if style and style.get("walls"):
        own_walls(mb, mats, ring, base, z, style)


def add_building(mb, roofs, mats, ring, h, minh, t, oid, style=None, podium=False):
    rng = random.Random(oid)
    area = abs(ring_area(ring))
    kind = t.get("building", "yes")
    if kind == "roof" and minh >= 4 and not style:  # a canopy high up: a slab on columns, open underneath
        mb.prism(ring, minh, h, mats.concrete, mats.seen_roof(oid) or mats.roof_flat, bottom=True)
        log_shapes, mb.log = mb.log, None  # the columns are no part of the shape the far version draws
        for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
            n = max(1, round(math.dist((x1, y1), (x2, y2)) / 14))
            for i in range(n):
                x, y = x1 + (x2 - x1) * i / n, y1 + (y2 - y1) * i / n
                cx, cy = centroid(ring)
                k = min(1.0, 1.2 / max(0.1, math.dist((x, y), (cx, cy))))
                mb.box(x + (cx - x) * k, y + (cy - y) * k, 0.0, 0.8, 0.8, minh, mats.concrete)
        mb.log = log_shapes
        return None
    if podium:  # the base of a building whose tower is mapped as separate parts
        if style and style.get("podium"):
            mat = mats.podium_for(style["podium"])
        elif style and podium == "main":  # a mall or low block: the base is the building the photo shows
            mat = mats.facade_for(style)
        else:
            mat = rng.choice(mats.condo[:3])
        mb.prism(ring, minh, h, mat, mats.roof_flat, tile=(8.0, 2 * FLOOR_M), u_off=rng.random() * 8)
        roof_details(roofs, mats, ring, h, rng)
        roof_extras(roofs, mats, ring, h, {"roof": (style or {}).get("podium_roof")})
        return None
    if h >= 24:  # high-rise
        style = style or typical_style(t, oid)
        facade, tile, pattern, frame = tower_look(t, rng, h, style, mats)
        uoff = rng.random() * 20
        base = minh
        podium_mat = mats.podium_for(style["podium"]) if style and style.get("podium") else None
        tower = float((style or {}).get("tower") or 0)  # how much of the outline the tower fills, when a photo shows it
        floors = int((style or {}).get("podium_floors") or 0)
        if style and style.get("podium_h"):  # measured in a photo
            floors = max(1, round(float(style["podium_h"]) / FLOOR_M))
        twins = (style or {}).get("towers")
        if twins and len(ring) >= 4:  # one outline on the map, several towers in the photo
            podium = (floors or 4) * FLOOR_M
            mb.prism(ring, minh, podium, podium_mat or mats.facade_for(style), mats.roof_flat, tile=(8.0, 2 * FLOOR_M), u_off=uoff)
            roof_details(roofs, mats, ring, podium, rng, items=False)
            for body in split_towers(ring, int(twins[0]), float(twins[1])):
                top = tower_with_top(mb, roofs, mats, body, podium, h, style, facade, tile, uoff, pattern, frame, rng)
                accent_panels(mb, mats, body, podium, top, style)
                if style.get("ends"):
                    end_walls(mb, mats, body, podium, top, style)
            return None
        if tower != 1 and (tower or (area > 1500 and h > 60)):
            podium = (floors or min(5, int(h / FLOOR_M / 4))) * FLOOR_M
            mb.prism(ring, minh, podium, podium_mat or (mats.facade_for(style) if style else rng.choice(mats.condo)), mats.roof_flat,
                     tile=(8.0, 2 * FLOOR_M), u_off=uoff)
            roof_details(roofs, mats, ring, podium, rng, items=False)
            body = scale_ring(ring, tower or 0.72)
            base = podium
        elif podium_mat is not None:  # a differently coloured base, flush with the tower
            podium = max(minh + FLOOR_M, (floors or min(4, int(h / FLOOR_M / 5))) * FLOOR_M)
            mb.prism(ring, minh, podium, podium_mat, None, tile=(8.0, 2 * FLOOR_M), u_off=uoff)
            body = ring
            base = podium
        else:
            body = ring
        # A top read from a photo wins, then a roof shape the mappers recorded, then a plain roof.
        shape = "" if style and style.get("crown") else str(t.get("roof:shape", "")).lower()
        wall_top = shaped_roof(mb, roofs, mats, body, base, h, shape, t, facade, tile, uoff)
        if wall_top is not None:
            relief(mb, mats, body, base, wall_top, pattern, frame)
        else:
            wall_top = tower_with_top(mb, roofs, mats, body, base, h, style, facade, tile, uoff, pattern, frame, rng)
        accent_panels(mb, mats, body, base, wall_top, style)
        if style and style.get("ends"):
            end_walls(mb, mats, body, base, wall_top, style)
        return None
    # low-rise
    if style:
        mb.prism(ring, minh, h, mats.facade_for(style), mats.roof_flat, tile=(8.0, 2 * FLOOR_M), u_off=rng.random() * 8)
        roof_details(roofs, mats, ring, h, rng)
        roof_extras(roofs, mats, ring, h, style)
        return None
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
        roofm = mats.seen_roof(oid) or mats.roof_metal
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
    flat = area > 300 or rng.random() < 0.5
    if flat:  # most flat roofs are bare concrete; about 1 in 4 is painted with waterproofing
        roofm = mats.seen_roof(oid) or (rng.choice(mats.roof_coats) if rng.random() < 0.25 else mats.roof_flat)
    else:
        roofm = mats.seen_roof(oid) or mats.roof_metal
    # Shophouses (Poblacion, side streets): a painted shopfront at street level, muted plastered floors above.
    shophouse = minh < 1 and h >= 5.5 and area < 900 and (
        kind in SHOP_KINDS or "shop" in t or t.get("amenity") in ("restaurant", "cafe", "fast_food", "pharmacy", "bank", "bar")
        or (kind in ("yes", "residential", "apartments", "house") and rng.random() < 0.45))
    if shophouse:
        uoff = rng.random() * 6
        mb.prism(ring, 0.0, 3.5, rng.choice(mats.shop), None, tile=(6.0, 3.5), u_off=uoff)
        mb.prism(ring, 3.5, h, rng.choice(mats.house_upper), roofm, tile=(5.0, 3.0), u_off=uoff)
        if flat:
            roof_details(roofs, mats, ring, h, rng)
        return None
    mb.prism(ring, minh, h, facade, roofm, tile=(5.0, 3.0), u_off=rng.random() * 5)
    if flat and h >= 5:
        roof_details(roofs, mats, ring, h, rng)
    if area < 400 and h < 12:
        cx, cy = centroid(ring)
        r = math.sqrt(area) / 2
        return (cx, cy, r, r, 0.0)
    return None


def ribbon(mb, pts, width, z, mat, v_len=12.0, sides=0.0, offset=0.0):
    """Road-like strip along a polyline with mitred joins; u across (0..1), v along (meters/v_len).
    offset shifts the strip sideways (positive = left of the direction of travel).
    z is one height, or a list with one height per point (ramps)."""
    n = len(pts)
    if n < 2:
        return
    zs = list(z) if isinstance(z, (list, tuple)) else [z] * n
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
        left.append((x + nx * (offset + half) * k, y + ny * (offset + half) * k))
        right.append((x + nx * (offset - half) * k, y + ny * (offset - half) * k))
    run = 0.0
    for i in range(n - 1):
        seg = math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1])
        v0, v1 = run / v_len, (run + seg) / v_len
        run += seg
        # counter-clockwise from above: right, right+1, left+1, left
        za, zb = zs[i], zs[i + 1]
        mb.quad((*right[i], za), (*right[i + 1], zb), (*left[i + 1], zb), (*left[i], za), mat,
                ((1, v0), (1, v1), (0, v1), (0, v0)))
        if sides > 0:
            mb.quad((*left[i], za), (*left[i + 1], zb), (*left[i + 1], zb - sides), (*left[i], za - sides), mat)
            mb.quad((*right[i + 1], zb), (*right[i], za), (*right[i], za - sides), (*right[i + 1], zb - sides), mat)


def pillars(mb, pts, z_top, mat, every=30.0, size=1.6):
    """Square piers under a deck; z_top is one height or one per point. No pier where the deck is low."""
    zs = list(z_top) if isinstance(z_top, (list, tuple)) else [z_top] * len(pts)
    run, nxt = 0.0, every / 2
    for i in range(len(pts) - 1):
        (x1, y1), (x2, y2) = pts[i], pts[i + 1]
        seg = math.hypot(x2 - x1, y2 - y1)
        while nxt <= run + seg and seg > 0:
            t = (nxt - run) / seg
            z = zs[i] + (zs[i + 1] - zs[i]) * t
            if z > 4.0:
                mb.box(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, 0, size, size, z - 1.0, mat)
            nxt += every
        run += seg


def rail_raised(t):
    """Whether a railway runs on a viaduct. City lines do unless the map says they are in a cutting or below."""
    if t.get("bridge") not in (None, "no") or road_layer(t) >= 1:
        return True
    return t.get("railway") in ("light_rail", "subway", "monorail") and t.get("cutting") != "yes" and road_layer(t) == 0


def resample(pts, step):
    """The polyline with extra points so no segment is longer than step (for ramps)."""
    out = [pts[0]]
    for (ax, ay), (bx, by) in zip(pts, pts[1:]):
        k = max(1, int(math.ceil(math.hypot(bx - ax, by - ay) / step)))
        out += [(ax + (bx - ax) * j / k, ay + (by - ay) * j / k) for j in range(1, k + 1)]
    return out


def seg_cross(p1, p2, q1, q2):
    """Where segment p1-p2 properly crosses q1-q2, as the fraction along p (None if they don't)."""
    rx, ry = p2[0] - p1[0], p2[1] - p1[1]
    sx, sy = q2[0] - q1[0], q2[1] - q1[1]
    d = rx * sy - ry * sx
    if abs(d) < 1e-9:
        return None
    qx, qy = q1[0] - p1[0], q1[1] - p1[1]
    t = (qx * sy - qy * sx) / d
    u = (qx * ry - qy * rx) / d
    return t if 0.0 <= t <= 1.0 and 0.0 <= u <= 1.0 else None


def seg_dist(p, a, b):
    ax, ay = a
    dx, dy = b[0] - ax, b[1] - ay
    L2 = dx * dx + dy * dy
    t = 0.0 if L2 < 1e-9 else max(0.0, min(1.0, ((p[0] - ax) * dx + (p[1] - ay) * dy) / L2))
    return math.hypot(p[0] - ax - dx * t, p[1] - ay - dy * t)


class SegGrid:
    """Line segments in a coarse grid, for "does this cross a road" and "is this point on a road" tests."""

    def __init__(self, cell=40.0):
        self.cell, self.cells = cell, {}

    def _keys(self, a, b, pad=0.0):
        c = self.cell
        for gx in range(int(math.floor((min(a[0], b[0]) - pad) / c)), int(math.floor((max(a[0], b[0]) + pad) / c)) + 1):
            for gy in range(int(math.floor((min(a[1], b[1]) - pad) / c)), int(math.floor((max(a[1], b[1]) + pad) / c)) + 1):
                yield gx, gy

    def add(self, pts, half=0.0, core=None):
        """core: the narrower half-width a parallel channel may come up to (the carriageway alone)."""
        for a, b in zip(pts, pts[1:]):
            item = (a, b, half, half if core is None else core)
            for k in self._keys(a, b, half):
                self.cells.setdefault(k, []).append(item)

    def near(self, a, b, pad=0.0):
        seen = set()
        for k in self._keys(a, b, pad):
            for item in self.cells.get(k, ()):
                if id(item) not in seen:
                    seen.add(id(item))
                    yield item

    def crossings(self, pts, skip_ends=3.0):
        """Distances along pts where it crosses a segment in the grid, away from its own ends."""
        cum = arc_lengths(pts)
        out = []
        for i, (a, b) in enumerate(zip(pts, pts[1:])):
            for qa, qb, _, _ in self.near(a, b):
                t = seg_cross(a, b, qa, qb)
                if t is not None:
                    d = cum[i] + t * (cum[i + 1] - cum[i])
                    if skip_ends < d < cum[-1] - skip_ends:
                        out.append(d)
        return out

    def covers(self, p, extra=0.0, along=None):
        """True if p is within a segment's half-width (+ extra) of it. Given the direction a channel runs
        (along), a channel running beside the segment only counts as covered under its core width, so a
        creek beside a street stays open while one crossing under it is hidden from kerb to kerb."""
        for qa, qb, half, core in self.near(p, p, 0.0):
            lim = half
            if along is not None and core < half:
                dx, dy = qb[0] - qa[0], qb[1] - qa[1]
                L = math.hypot(dx, dy) or 1.0
                if abs(dx / L * along[0] + dy / L * along[1]) > 0.8:  # within ~35 degrees: running beside
                    lim = core
            if seg_dist(p, qa, qb) <= lim + extra:
                return True
        return False


def sidewalk_width(kind, width):
    """The sidewalk add_streets lays beside a road (0 for roads without one)."""
    if kind not in SIDEWALK_KINDS:
        return 0.0
    return 3.5 if width >= 11 else (2.6 if kind in AVENUE_KINDS else 2.0)


def road_width(t):
    kind = t["highway"]
    try:
        return max(float(t.get("lanes", "")) * 3.3, ROAD_WIDTH[kind] * 0.6)
    except ValueError:
        return ROAD_WIDTH[kind]


def road_layer(t):
    try:
        return int(t.get("layer", "0"))
    except ValueError:
        return 0


def is_bridge(t):
    return t.get("bridge") not in (None, "no")


def is_covered_water(t):
    """Culverts and covered drains run under roads and lots: nothing to see from above."""
    return (t.get("tunnel") not in (None, "no") or t.get("covered") in ("yes",) or t.get("culvert") == "yes"
            or road_layer(t) < 0 or t.get("location") in ("underground", "underwater"))


def channel_width(t):
    """Open width of a waterway line. Metro Manila's creeks and esteros are narrow walled channels, even
    when OpenStreetMap calls them rivers; wide rivers (the Pasig) are also mapped as water areas."""
    try:
        return max(1.0, float(str(t.get("width", "")).split()[0]))
    except (ValueError, IndexError):
        pass
    name = str(t.get("name", "")).lower()
    kind = t.get("waterway")
    if kind == "river":
        return 7.0 if "creek" in name else 14.0 if "estero" in name else 20.0
    return {"canal": 8.0, "stream": 4.0, "drain": 2.5}.get(kind, 3.0)


class Site:
    """Prepass over the map data: which bridges are flyovers (raised, with ramps) and which are short
    bridges over a creek that stay at street level, and where roads, channels, water and buildings are."""

    def __init__(self, elements):
        ways = []
        for el in elements:
            t = el.get("tags", {}) or {}
            if el.get("type") == "node" or not (t.get("highway") in ROAD_WIDTH or t.get("waterway") or "building" in t
                                                or t.get("natural") == "water" or t.get("landuse") == "reservoir"
                                                or t.get("railway") == "rail"):
                continue
            for shape in element_shapes(el):
                ways.append((t, [local(lat, lon) for lat, lon in shape]))
        cross_grid, water_lines, water_edges = SegGrid(), SegGrid(), SegGrid()
        self.water_rings, self.bldg_cells, raised = [], {}, []
        for t, pts in ways:
            if t.get("highway") in ROAD_WIDTH:
                if t.get("tunnel") in ("yes", "building_passage") or road_layer(t) < 0:
                    continue
                if is_bridge(t) or road_layer(t) >= 1:
                    raised.append((t, pts))
                else:
                    w = road_width(t)
                    cross_grid.add(pts, w / 2 + sidewalk_width(t["highway"], w) + 0.3, w / 2 + 0.3)
            elif t.get("railway") == "rail" and not is_bridge(t) and t.get("tunnel") != "yes":
                cross_grid.add(pts, 2.5)
            elif t.get("waterway") in ("river", "canal", "stream", "drain"):
                water_lines.add(pts)
            elif t.get("natural") == "water" or t.get("waterway") == "riverbank" or t.get("landuse") == "reservoir":
                ring = clean_ring(pts)
                if ring:
                    water_edges.add(ring + ring[:1])
                    self.water_rings.append(ring)
            elif "building" in t and min_height(t) < 3:  # not raised parts, which a channel can pass under
                ring = clean_ring(pts)
                if ring:
                    xs, ys = [q[0] for q in ring], [q[1] for q in ring]
                    for gx in range(int(math.floor(min(xs) / 40)), int(math.floor(max(xs) / 40)) + 1):
                        for gy in range(int(math.floor(min(ys) / 40)), int(math.floor(max(ys) / 40)) + 1):
                            self.bldg_cells.setdefault((gx, gy), []).append(ring)
        self.corridor = cross_grid  # ground roads, plus the street-level bridges added below
        # A flyover is long, or crosses a street, or is part of the Skyway; a short bridge over a creek
        # (the usual "bridge" in Makati) stays at street level.
        plan = []
        for t, pts in raised:
            L = arc_lengths(pts)[-1]
            over_area = bool(water_edges.crossings(pts, 0.5))
            over_water = over_area or bool(water_lines.crossings(pts, 0.5))
            crosses = bool(cross_grid.crossings(pts, 3.0))
            fly = (t["highway"].startswith("motorway") or road_layer(t) >= 2 or (over_area and L > 60) or L > 150
                   or (crosses and not (over_water and L < 80)))
            plan.append([t, pts, L, fly])
        # A raised piece joined to a flyover is part of it (ramps split into several ways).
        changed = True
        while changed:
            ends = {}
            for t, pts, L, fly in plan:
                if fly:
                    for k in (node_key(pts[0]), node_key(pts[-1])):
                        ends[k] = ends.get(k, 0) + 1
            changed = False
            for row in plan:
                if not row[3] and row[2] > 20 and (node_key(row[1][0]) in ends or node_key(row[1][-1]) in ends):
                    row[3] = changed = True
        self.bridge_plan, self.fly_ends = {}, ends
        for t, pts, L, fly in plan:
            self.bridge_plan[(node_key(pts[0]), node_key(pts[-1]), len(pts))] = fly
            if not fly:
                w = road_width(t)
                self.corridor.add(pts, w / 2 + sidewalk_width(t["highway"], w) + 0.3, w / 2 + 0.3)

    def in_building(self, p):
        c = (int(math.floor(p[0] / 40)), int(math.floor(p[1] / 40)))
        return any(point_in(p, ring) for ring in self.bldg_cells.get(c, ()))

    def in_water_area(self, p):
        return any(point_in(p, ring) for ring in self.water_rings)

    def open_pieces(self, pts, half, beside_roads=True):
        """The stretches of a channel that are open to the sky: not under a road, a bridge or a building,
        each as (points, starts at a street, ends at a street).
        beside_roads: the channel may run along a street (creeks); drains in the gutter may not."""
        dense = resample(pts, 2.0)
        pieces, cur, start_road = [], [], False
        for i, p in enumerate(dense):
            q0, q1 = dense[max(0, i - 1)], dense[min(len(dense) - 1, i + 1)]
            L = math.hypot(q1[0] - q0[0], q1[1] - q0[1]) or 1.0
            along = ((q1[0] - q0[0]) / L, (q1[1] - q0[1]) / L) if beside_roads else None
            road = self.corridor.covers(p, half * 0.5, along)
            if not road and not self.in_building(p):
                cur.append(p)
                continue
            if len(cur) >= 3:
                pieces.append((cur, start_road, road))
            cur, start_road = [], road
        if len(cur) >= 3:
            pieces.append((cur, start_road, False))
        return pieces



MAX_PARKED = 3500  # parked cars in the open-air car parks (about 15 triangles' worth of boxes each)
MAX_LOT_TREES = 4000  # trees on open lots
MAX_TOMBS = 2200
SIDEWALK_KINDS = {"trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street"}
AVENUE_KINDS = {"trunk", "primary", "secondary", "tertiary"}
POLE_KINDS = {"tertiary", "unclassified", "residential"}
MAX_LAMPS, MAX_POLES, MAX_SHRUBS = 3000, 3000, 6000


def arc_lengths(pts):
    cum = [0.0]
    for i in range(len(pts) - 1):
        cum.append(cum[-1] + math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]))
    return cum


def point_at(pts, cum, d):
    """Point and unit direction at distance d along a polyline."""
    d = max(0.0, min(cum[-1], d))
    for i in range(len(pts) - 1):
        if cum[i + 1] >= d and cum[i + 1] > cum[i]:
            t = (d - cum[i]) / (cum[i + 1] - cum[i])
            (ax, ay), (bx, by) = pts[i], pts[i + 1]
            L = cum[i + 1] - cum[i]
            return (ax + (bx - ax) * t, ay + (by - ay) * t), ((bx - ax) / L, (by - ay) / L)
    (ax, ay), (bx, by) = pts[-2], pts[-1]
    L = math.hypot(bx - ax, by - ay) or 1
    return pts[-1], ((bx - ax) / L, (by - ay) / L)


def sub_polyline(pts, cum, a, b):
    out = [point_at(pts, cum, a)[0]]
    out += [pts[i] for i in range(len(pts)) if a < cum[i] < b]
    out.append(point_at(pts, cum, b)[0])
    return out


def beam(mb, p1, p2, size, mat):
    """Square bar between two 3D points (wires, arms, cross-arms)."""
    dx, dy, dz = p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2]
    L = math.sqrt(dx * dx + dy * dy + dz * dz)
    if L < 1e-3:
        return
    d = (dx / L, dy / L, dz / L)
    up = (0.0, 0.0, 1.0) if abs(d[2]) < 0.9 else (1.0, 0.0, 0.0)
    ax = (d[1] * up[2] - d[2] * up[1], d[2] * up[0] - d[0] * up[2], d[0] * up[1] - d[1] * up[0])
    n = math.sqrt(sum(c * c for c in ax))
    ax = tuple(c / n * size / 2 for c in ax)
    bx = (d[1] * ax[2] - d[2] * ax[1], d[2] * ax[0] - d[0] * ax[2], d[0] * ax[1] - d[1] * ax[0])
    corners = [(ax[0] + bx[0], ax[1] + bx[1], ax[2] + bx[2]), (-ax[0] + bx[0], -ax[1] + bx[1], -ax[2] + bx[2]),
               (-ax[0] - bx[0], -ax[1] - bx[1], -ax[2] - bx[2]), (ax[0] - bx[0], ax[1] - bx[1], ax[2] - bx[2])]
    for i in range(4):
        c1, c2 = corners[i], corners[(i + 1) % 4]
        mb.quad(tuple(p1[k] + c1[k] for k in range(3)), tuple(p1[k] + c2[k] for k in range(3)),
                tuple(p2[k] + c2[k] for k in range(3)), tuple(p2[k] + c1[k] for k in range(3)), mat)


def node_key(p):
    return (round(p[0], 2), round(p[1], 2))


def road_junctions(ground_roads):
    """Nodes where three or more road arms meet, with the half-width of the widest road there."""
    degree, half_at = {}, {}
    for pts, width, kind, t in ground_roads:
        for i, p in enumerate(pts):
            k = node_key(p)
            degree[k] = degree.get(k, 0) + (1 if i in (0, len(pts) - 1) else 2)
            half_at[k] = max(half_at.get(k, 0.0), width / 2)
    return {k: h for k, h in half_at.items() if degree[k] >= 3}


def junction_arcs(pts, cum, junctions):
    """(distance along the road, half-width of the widest road) for each junction on this road."""
    return [(cum[i], junctions[node_key(p)]) for i, p in enumerate(pts) if node_key(p) in junctions]


def long_axis(ring):
    """Unit direction of a polygon's longest edge: car-park rows and site hoardings line up with it."""
    best, d = 0.0, (1.0, 0.0)
    for (ax, ay), (bx, by) in zip(ring, ring[1:] + ring[:1]):
        L = math.hypot(bx - ax, by - ay)
        if L > best:
            best, d = L, ((bx - ax) / L, (by - ay) / L)
    return d


def add_car(mb, mats, x, y, ux, uy, rng):
    """A parked car, nose along (ux, uy): dark wheels and sills, the body, a glass cabin with a painted roof."""
    body = mats.cars[rng.randrange(len(mats.cars))]
    L, W = rng.uniform(4.1, 4.7), rng.uniform(1.7, 1.85)
    px, py = -uy, ux

    def box(a0, a1, w, z0, z1, wall, top):
        hw = w / 2
        ring = [(x + ux * a0 - px * hw, y + uy * a0 - py * hw), (x + ux * a1 - px * hw, y + uy * a1 - py * hw),
                (x + ux * a1 + px * hw, y + uy * a1 + py * hw), (x + ux * a0 + px * hw, y + uy * a0 + py * hw)]
        mb.prism(ring, z0, z1, wall, top)

    box(-L / 2 + 0.3, L / 2 - 0.3, W - 0.06, 0.06, 0.42, mats.car_tyre, None)
    box(-L / 2, L / 2, W, 0.42, 0.95, body, body)
    box(-L / 2 + 0.95, L / 2 - 1.25, W - 0.16, 0.95, 1.42, mats.car_glass, body)


def add_parking(land_mb, furn_mb, mats, ring, rng, budget):
    """An open-air car park: stall-marked asphalt with the rows along its long side, about half full.
    Returns the number of cars parked (at most budget)."""
    ux, uy = long_axis(ring)
    px, py = -uy, ux  # across the rows
    land_mb.face([(x, y, 0.07) for x, y in ring], [((x * px + y * py) / 16.0, (x * ux + y * uy) / 10.0) for x, y in ring],
                 mats.parking)
    if budget <= 0:
        return 0
    us = [x * px + y * py for x, y in ring]
    vs = [x * ux + y * uy for x, y in ring]
    cars = 0
    u0 = math.floor(min(us) / 16.0) * 16.0
    while u0 < max(us) and cars < budget:
        for uc in (u0 + 2.5, u0 + 13.5):  # the middle of each stall row
            v = math.floor(min(vs) / 2.5) * 2.5 + 1.25
            while v < max(vs) and cars < budget:
                if rng.random() < 0.55:
                    cx, cy = px * uc + ux * v, py * uc + uy * v
                    corners = [(cx + px * a + ux * b, cy + py * a + uy * b) for a in (-2.4, 2.4) for b in (-1.0, 1.0)]
                    if all(point_in(c, ring) for c in corners):
                        add_car(furn_mb, mats, cx, cy, px, py, rng)
                        cars += 1
                v += 2.5
        u0 += 16.0
    return cars


def add_site(land_mb, street_mb, mats, ring, kind):
    """A building site (bare earth behind a 2.4 m painted hoarding) or a vacant lot going to grass."""
    land_mb.flat(ring, 0.04, mats.site_dirt if kind == "construction" else mats.vacant, scale=8.0)
    if kind != "construction":
        return
    run = 0.0
    for (ax, ay), (bx, by) in zip(ring, ring[1:] + ring[:1]):
        L = math.hypot(bx - ax, by - ay)
        if L < 0.05:
            continue
        u0, u1 = run / 6.4, (run + L) / 6.4
        uv = ((u0, 0), (u1, 0), (u1, 1), (u0, 1))
        street_mb.quad((ax, ay, 0.0), (bx, by, 0.0), (bx, by, 2.4), (ax, ay, 2.4), mats.hoarding, uv)
        street_mb.quad((bx, by, 0.0), (ax, ay, 0.0), (ax, ay, 2.4), (bx, by, 2.4), mats.hoarding,
                       ((u1, 0), (u0, 0), (u0, 1), (u1, 1)))
        run += L


def add_tombs(furn_mb, mats, ring, grid, rng, budget):
    """A Manila public cemetery: packed rows of low whitewashed tombs with small mausoleums between them."""
    ux, uy = long_axis(ring)
    px, py = -uy, ux
    us, vs = [x * ux + y * uy for x, y in ring], [x * px + y * py for x, y in ring]
    spots = []
    u = min(us) + 3
    while u < max(us):
        v = min(vs) + 3
        while v < max(vs):
            x, y = ux * u + px * v, uy * u + py * v
            if point_in((x, y), ring) and not grid.is_used(x, y):
                spots.append((x, y))
            v += 4.0
        u += 5.0
    rng.shuffle(spots)
    for x, y in spots[:budget]:
        big = rng.random() < 0.16
        L, W, H = (3.4, 2.8, rng.uniform(2.4, 3.2)) if big else (2.3, 1.2, rng.uniform(0.6, 1.3))
        base = [(x + ux * a * L / 2 + px * b * W / 2, y + uy * a * L / 2 + py * b * W / 2) for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        furn_mb.prism(base, 0.0, H, mats.tomb if big or rng.random() < 0.7 else mats.planter, mats.planter if big else mats.tomb)
    return min(len(spots), budget)


def lane_grid(grid, *groups):
    """The driveways on a lot grid of their own."""
    out = grid.blank()
    for lanes in groups:
        for pts, width in lanes:
            out.line(pts, width)
    return out


def add_aisle_stalls(land_mb, furn_mb, mats, aisles, drives, rows, grid, rng, budget):
    """Marked stalls and parked cars down both sides of car-park aisles: those mapped as aisles, and
    plain driveways where they run through a car park (rows: a boolean mask on the lot grid)."""
    lanes = lane_grid(grid, aisles, drives)
    taken, stalls = {}, []
    for i, (pts, width) in enumerate(aisles + drives):
        cum = arc_lengths(pts)
        d = 2.5
        while d < cum[-1] - 2.0:
            (x, y), (ux, uy) = point_at(pts, cum, d)
            d += 2.5
            for side in (1, -1):
                nx, ny = -uy * side, ux * side
                cx, cy = x + nx * (width / 2 + 2.7), y + ny * (width / 2 + 2.7)
                spots = [(cx + nx * k, cy + ny * k) for k in (-2.0, 0.0, 2.2)]
                if any(grid.is_used(*q) for q in spots) or lanes.is_used(cx, cy) or (i >= len(aisles) and not rows[grid.cell(cx, cy)]):
                    continue
                gx, gy = int(cx // 5), int(cy // 5)
                if any((cx - a) ** 2 + (cy - b) ** 2 < 5.5 for kx in (-1, 0, 1) for ky in (-1, 0, 1)
                       for a, b in taken.get((gx + kx, gy + ky), ())):
                    continue  # the row belongs to the aisle on its other side, or a bend
                taken.setdefault((gx, gy), []).append((cx, cy))
                ax, ay = x + nx * (width / 2 + 0.2) + ux * 1.25, y + ny * (width / 2 + 0.2) + uy * 1.25
                ribbon(land_mb, [(ax, ay), (ax + nx * 4.9, ay + ny * 4.9)], 0.14, 0.06, mats.stall_line)
                stalls.append((cx, cy, nx, ny))
    # the same share of every car park is full, however many stalls there are
    parked = rng.sample(stalls, min(budget, int(len(stalls) * 0.55)))
    for cx, cy, nx, ny in parked:
        add_car(furn_mb, mats, cx, cy, nx, ny, rng)
    return len(parked)


def add_open_lots(land_mb, tree_list, mats, grid, cover, aisles, drives, rng, budget):
    """Surface every open lot the map leaves blank, and plant it to match. Returns counts and a mask of
    the lots that are car parks."""
    n = {"open_lots": 0, "open_lots_m2": 0, "lot_trees": 0}
    surface = {ground_cover.PAVED: mats.lot_yard, ground_cover.GRASS: mats.lot_grass,
               ground_cover.TREES: mats.lot_grass, ground_cover.SOIL: mats.vacant,
               ground_cover.PARKING: mats.lot_asphalt}
    lanes, aisle_lanes = lane_grid(grid, drives), lane_grid(grid, aisles)
    lots = ground_cover.lots(grid, cover, lanes)
    rows = np.zeros_like(grid.used)
    for i, lot in enumerate(lots):
        mat = surface[lot["kind"]]
        spots, area = lot["spots"], lot["area"]
        at = grid.cells(spots)
        # A car park: mapped aisles serving about 16 m across, or a strip between driveways, or packed driveways.
        parking = lot["kind"] == ground_cover.PARKING or (
            lot["kind"] in (ground_cover.PAVED, ground_cover.SOIL)
            and (aisle_lanes.used[at].mean() > 0.1 or ground_cover.is_strip(lot, grid, lanes)))
        if parking:
            mat = mats.lot_asphalt
            rows[at] = True
        land_mb.flat(lot["ring"], 0.015 + 0.01 * min(1.0, i / 400), mat, scale=8.0)  # small lots over big ones
        n["open_lots"] += 1
        n["open_lots_m2"] += round(area)
        if parking:
            continue
        per_tree = {ground_cover.TREES: 80, ground_cover.GRASS: 150, ground_cover.SOIL: 1300}.get(lot["kind"], 600)
        want = min(int(area / per_tree + rng.random()), budget - n["lot_trees"])
        placed = []
        for k in rng.sample(range(len(spots)), min(len(spots), want * 4)):
            if len(placed) >= want:
                break
            x, y = spots[k].tolist()
            if all((x - a) ** 2 + (y - b) ** 2 > 36 for a, b in placed[-60:]) and not aisle_lanes.is_used(x, y):
                add_tree(tree_list, x, y, rng, pick_tree(rng, "park" if lot["kind"] != ground_cover.PAVED else "village"))
                placed.append((x, y))
        n["lot_trees"] += len(placed)
    return n, rows


def add_streets(street_mb, furn_mb, mats, ground_roads, junctions, trees):
    """Sidewalks with raised kerbs (red on avenues, as in the street photos), zebra crossings at junctions,
    green lamp posts on avenues and concrete utility poles with wires on side streets."""
    stats = {"sidewalk_km": 0.0, "crossings": 0, "lamps": 0, "poles": 0}
    # Spread a fixed budget of lamps and poles evenly over the district (they are many small meshes).
    lamp_len = sum(arc_lengths(p)[-1] * 2 for p, w, k, t in ground_roads if w >= 11 and k in SIDEWALK_KINDS)
    pole_len = sum(arc_lengths(p)[-1] for p, w, k, t in ground_roads if k in POLE_KINDS)
    lamp_every = max(32.0, lamp_len / MAX_LAMPS)
    pole_every = max(36.0, pole_len / MAX_POLES)
    for pts, width, kind, t in ground_roads:
        if kind not in SIDEWALK_KINDS or t.get("sidewalk") in ("no", "none") or t.get("area") == "yes":
            continue
        cum = arc_lengths(pts)
        L = cum[-1]
        if L < 4:
            continue
        avenue = kind in AVENUE_KINDS
        sw = 3.5 if width >= 11 else (2.6 if avenue else 2.0)
        cuts = [(at - jh - sw - 0.5, at + jh + sw + 0.5, at, jh) for at, jh in junction_arcs(pts, cum, junctions)]
        # zebra crossings where avenues meet other streets
        if avenue:
            for a, b, at, jh in cuts:
                for lo, hi in ((at - jh - sw, at - jh - 0.5), (at + jh + 0.5, at + jh + sw)):
                    if lo > 0 and hi < L:
                        ribbon(street_mb, sub_polyline(pts, cum, lo, hi), width, ROAD_Z.get(kind, 0.08) + 0.02, mats.road_zebra, v_len=4)
                        stats["crossings"] += 1
        pieces, pos = [], 0.0
        for a, b, _, _ in sorted(cuts):
            if a > pos:
                pieces.append((pos, a))
            pos = max(pos, b)
        if pos < L:
            pieces.append((pos, L))
        median_left = avenue and t.get("oneway") in ("yes", "true", "1") and kind in ("trunk", "primary", "secondary")
        # Kerb paint as in the street photos: red on the avenues; side streets red, yellow or bare concrete.
        kr = random.Random(int(pts[0][0] * 7.3 + pts[0][1] * 13.1)).random()
        kerb = mats.kerb_red if avenue or kr < 0.35 else (mats.kerb_yellow if kr < 0.5 else mats.kerb_grey)
        walk = mats.sidewalk if avenue else mats.sidewalk_concrete
        for a, b in pieces:
            if b - a < 3:
                continue
            sub = sub_polyline(pts, cum, a, b)
            for side in (1, -1):
                if not (side == 1 and median_left):
                    ribbon(street_mb, sub, sw, 0.18, walk, v_len=4, offset=side * (width / 2 + sw / 2))
                    stats["sidewalk_km"] += (b - a) / 1000
                else:  # planted median strip with a low hedge
                    ribbon(street_mb, sub, 2.2, 0.2, mats.grass_median, v_len=4, sides=0.2, offset=width / 2 + 1.45)
                    stats["median_km"] = stats.get("median_km", 0.0) + (b - a) / 1000
                    ribbon(furn_mb, sub, 0.8, 0.65, mats.hedge, v_len=4, sides=0.45, offset=width / 2 + 1.45)
                    if stats.get("shrubs", 0) < MAX_SHRUBS:  # a few rounded shrubs break the trimmed line
                        sub_cum = arc_lengths(sub)
                        hr = random.Random(int(a * 10 + width))
                        d = hr.uniform(1.5, 4.0)
                        while d < sub_cum[-1] - 1.5:
                            (hx, hy), (ux, uy) = point_at(sub, sub_cum, d)
                            o = width / 2 + 1.45 + hr.uniform(-0.15, 0.15)
                            add_tree(trees, hx - uy * o, hy + ux * o, hr, "shrub")
                            stats["shrubs"] = stats.get("shrubs", 0) + 1
                            d += hr.uniform(3.0, 6.0)
                ribbon(street_mb, sub, 0.35, 0.2, kerb, v_len=2, sides=0.12, offset=side * (width / 2 + 0.17))
                if avenue and b - a > 12:  # painted kerb noses at the corners
                    for lo, hi in ((a, a + 2.5), (b - 2.5, b)):
                        ribbon(street_mb, sub_polyline(pts, cum, lo, hi), 0.37, 0.205, mats.kerb_hazard, v_len=2,
                               offset=side * (width / 2 + 0.17))
            # green lamp posts on both sides of the wider avenues
            if width >= 11 and stats["lamps"] < MAX_LAMPS * 1.1:
                d = a + min(10.0, (b - a) / 2)
                while d < b - 5:
                    for side in (1, -1):
                        if side == 1 and median_left:
                            continue
                        (x, y), (ux, uy) = point_at(pts, cum, d)
                        nx, ny = -uy * side, ux * side
                        off = width / 2 + 0.7
                        px, py = x + nx * off, y + ny * off
                        furn_mb.box(px, py, 0.18, 0.22, 0.22, 8.6, mats.lamp)
                        hx, hy = px - nx * 1.9, py - ny * 1.9
                        beam(furn_mb, (px, py, 8.6), (hx, hy, 8.9), 0.12, mats.lamp)
                        furn_mb.box(hx, hy, 8.65, 0.7, 0.7, 0.25, mats.lamp)
                        stats["lamps"] += 1
                    d += lamp_every
            # utility poles and overhead wires along one side of the side streets
            if kind in POLE_KINDS and stats["poles"] < MAX_POLES * 1.1 and b - a > 20:
                tops, d = [], a + 6
                while d < b - 3:
                    (x, y), (ux, uy) = point_at(pts, cum, d)
                    nx, ny = -uy, ux
                    off = width / 2 + (0.5 if sw < 2.5 else 1.0)
                    px, py = x + nx * off, y + ny * off
                    furn_mb.box(px, py, 0.18, 0.3, 0.3, 9.0, mats.pole)
                    beam(furn_mb, (px - nx * 0.9, py - ny * 0.9, 8.6), (px + nx * 0.9, py + ny * 0.9, 8.6), 0.14, mats.pole)
                    tops.append((px, py, nx, ny))
                    stats["poles"] += 1
                    d += pole_every
                for (x1, y1, n1x, n1y), (x2, y2, n2x, n2y) in zip(tops, tops[1:]):
                    for o, z in ((-0.75, 8.7), (0.75, 8.7)):
                        p1 = (x1 + n1x * o, y1 + n1y * o, z)
                        p2 = (x2 + n2x * o, y2 + n2y * o, z)
                        mid = ((p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2, z - 0.55)  # sag
                        beam(furn_mb, p1, mid, 0.07, mats.wire)
                        beam(furn_mb, mid, p2, 0.07, mats.wire)
                    # the thick bundle of phone and internet cables that hangs lower, as on every side street
                    p1, p2 = (x1 + n1x * 0.2, y1 + n1y * 0.2, 6.9), (x2 + n2x * 0.2, y2 + n2y * 0.2, 6.9)
                    mid = ((p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2, 5.95)
                    beam(furn_mb, p1, mid, 0.09, mats.wire)
                    beam(furn_mb, mid, p2, 0.09, mats.wire)
    stats["sidewalk_km"] = round(stats["sidewalk_km"], 1)
    if "median_km" in stats:
        stats["median_km"] = round(stats["median_km"], 1)
    return stats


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


def blob(mb, cx, cy, cz, rx, ry, rz, mat, rng, seg=6, jitter=0.18, crown=None):
    """One lumpy, smooth-shaded leaf cluster (4 * seg triangles); canopies are flatter underneath.
    crown = (x, y, z, rx, ry, rz) of the whole tree crown: the cluster's normals then lean outwards
    from the crown's centre, so the tree is shaded as one rounded mass instead of facet by facet."""
    verts = [(cx, cy, cz + rz)]
    for k, zf in enumerate((0.55, -0.3)):
        r = math.sqrt(1 - zf * zf)
        for i in range(seg):
            a = (i + 0.5 * k) / seg * 2 * math.pi + rng.random() * 0.3
            j = 1 + (rng.random() - 0.5) * 2 * jitter
            verts.append((cx + rx * r * j * math.cos(a), cy + ry * r * j * math.sin(a),
                          cz + rz * zf * (1 + (rng.random() - 0.5) * jitter)))
    verts.append((cx, cy, cz - rz * 0.7))
    top, bot = 0, len(verts) - 1
    r1 = list(range(1, seg + 1))
    r2 = list(range(seg + 1, 2 * seg + 1))
    faces = []
    for i in range(seg):
        n = (i + 1) % seg
        faces += [(top, r1[i], r1[n]), (r1[i], r2[i], r1[n]), (r1[n], r2[i], r2[n]), (bot, r2[n], r2[i])]
    normals = None
    if crown:
        X, Y, Z, RX, RY, RZ = crown
        normals = []
        for vx, vy, vz in verts:
            a = ((vx - cx) / rx, (vy - cy) / ry, (vz - cz) / rz)  # the cluster's own (ellipsoid) normal
            b = ((vx - X) / RX, (vy - Y) / RY, (vz - Z) / RZ)  # the crown's
            la, lb = math.sqrt(sum(c * c for c in a)) or 1, math.sqrt(sum(c * c for c in b)) or 1
            n = [0.35 * a[i] / la + 0.65 * b[i] / lb for i in range(3)]
            ln = math.sqrt(sum(c * c for c in n)) or 1
            normals.append(tuple(c / ln for c in n))
    mb.mesh(verts, faces, mat, normals=normals)


TREE_MIX = {  # which trees grow where (from the street photos and Makati's common species)
    "mapped": (("street", 45), ("narra", 25), ("talisay", 20), ("rain", 10)),
    "park": (("rain", 40), ("narra", 25), ("talisay", 15), ("royal", 12), ("coconut", 8)),
    "avenue": (("street", 45), ("talisay", 30), ("narra", 25)),
    "side": (("street", 60), ("talisay", 25), ("narra", 15)),
    "village": (("narra", 35), ("rain", 20), ("street", 20), ("coconut", 25)),
}


COAST_TREE_MIX = {  # MOA and the bay: palm-lined boulevards, talisay and palms in the parks
    "mapped": (("royal", 30), ("coconut", 25), ("talisay", 25), ("street", 20)),
    "park": (("coconut", 30), ("royal", 25), ("talisay", 25), ("rain", 10), ("narra", 10)),
    "avenue": (("royal", 45), ("coconut", 15), ("talisay", 25), ("street", 15)),
    "side": (("street", 45), ("talisay", 30), ("coconut", 25)),
    "village": (("coconut", 40), ("talisay", 30), ("narra", 30)),
}


def pick_tree(rng, where):
    mix = (COAST_TREE_MIX if STREETS.get("trees") == "coast" else TREE_MIX)[where]
    r = rng.uniform(0, sum(w for _, w in mix))
    for kind, w in mix:
        r -= w
        if r <= 0:
            return kind
    return mix[-1][0]


TREE_KINDS = ("rain", "narra", "talisay", "street", "royal", "coconut", "shrub")


def add_tree(trees, x, y, rng, kind="street"):
    """Lists one tree: (x, y, kind, crown radius, height). The site draws the trees itself (it repeats a
    few leafy models), after the kinds seen in Makati's streets and parks: rain tree (wide umbrella),
    narra (round), talisay (flat tiers), slim sidewalk trees, royal palm and coconut."""
    s = rng.uniform(0.8, 1.2)
    if kind == "royal":
        radius, height = 4.0 * s, rng.uniform(9, 15) * s + 1.6
    elif kind == "coconut":
        radius, height = 4.0 * s, rng.uniform(7, 11) * s
    elif kind == "rain":
        r = rng.uniform(5.5, 8.5) * s
        radius, height = r * 1.1, rng.uniform(2.6, 3.6) + r * 0.9
    elif kind == "narra":
        r = rng.uniform(2.6, 3.8) * s
        radius, height = r * 1.15, rng.uniform(2.2, 3.0) + r * 1.5
    elif kind == "talisay":
        r = rng.uniform(2.6, 3.4) * s
        radius, height = r * 1.05, rng.uniform(2.4, 3.2) * s + 2.3 * s + r * 0.3
    elif kind == "shrub":  # rounded bushes in the planted medians
        radius, height = rng.uniform(0.55, 0.9), rng.uniform(1.15, 1.7)
    else:
        r = rng.uniform(1.8, 2.6) * s
        radius, height = r * 1.1, rng.uniform(2.6, 3.6) + r * 1.3
    trees.append((x, y, TREE_KINDS.index(kind), radius, height))


EDGE_M = 120.0  # streets, rails and creeks run on this far past the district's edge
SEA_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "public", "geo", "metro-manila.json")


def trim_edges(elements, x0, y0, x1, y1):
    """Cut the loose ends of long lines (skyways, railways, creeks) a little past the edge of the district,
    and drop mapped trees outside it. Lines that only pass outside in the middle are left alone."""
    def outside(p):
        return max(x0 - p[0], p[0] - x1, y0 - p[1], p[1] - y1)  # metres past the edge

    out = []
    for el in elements:
        t = el.get("tags", {}) or {}
        if el.get("type") == "node":
            if t.get("natural") != "tree" or outside(local(el["lat"], el["lon"])) < 0:
                out.append(el)
            continue
        g = el.get("geometry")
        if el.get("type") != "way" or not g or not (t.get("highway") or t.get("railway") or t.get("waterway")) or g[0] == g[-1]:
            out.append(el)
            continue
        d = [outside(local(q["lat"], q["lon"])) for q in g]
        near = [i for i, v in enumerate(d) if v < EDGE_M]
        if not near:
            # both ends far out: keep it only if it really crosses the district
            if any(outside(local((a["lat"] + b["lat"]) / 2, (a["lon"] + b["lon"]) / 2)) < 0 for a, b in zip(g, g[1:])):
                out.append(el)
            continue
        i, j = near[0], near[-1]
        pts = [dict(q) for q in g[i:j + 1]]
        for k, m, front in ((i, i - 1, True), (j, j + 1, False)):  # end each cut line on the edge itself
            if 0 <= m < len(g):
                f = (EDGE_M - d[k]) / (d[m] - d[k])
                q = {c: g[k][c] + (g[m][c] - g[k][c]) * f for c in ("lat", "lon")}
                pts.insert(0, q) if front else pts.append(q)
        out.append({**el, "geometry": pts} if len(pts) != len(g) or i or j < len(g) - 1 else el)
    return out


def load_sea(x0, y0, x1, y1):
    """Manila Bay's outline where it reaches into the district (the app draws the water itself)."""
    if not os.path.exists(SEA_PATH):
        return []
    with open(SEA_PATH) as f:
        polys = json.load(f).get("sea", [])
    rings = [[list(zip(r[::2], r[1::2])) for r in poly] for poly in polys]
    return [p for p in rings if box_touches(p[0], x0, y0, x1, y1)]


def box_touches(ring, x0, y0, x1, y1):
    """True if a ring has a point in the box, or covers one of its corners."""
    if any(x0 < x < x1 and y0 < y < y1 for x, y in ring):
        return True
    return any(point_in(c, ring) for c in ((x0, y0), (x1, y0), (x1, y1), (x0, y1)))


def clip_line(a, b, x0, y0, x1, y1):
    """The part of a segment inside a box, or None."""
    t0, t1 = 0.0, 1.0
    dx, dy = b[0] - a[0], b[1] - a[1]
    for p, q in ((-dx, a[0] - x0), (dx, x1 - a[0]), (-dy, a[1] - y0), (dy, y1 - a[1])):
        if p == 0:
            if q < 0:
                return None
        elif p < 0:
            t0 = max(t0, q / p)
        else:
            t1 = min(t1, q / p)
    if t1 - t0 < 1e-9:
        return None
    return (a[0] + dx * t0, a[1] + dy * t0), (a[0] + dx * t1, a[1] + dy * t1)


def add_shore(land_mb, street_mb, mats, grid, sea, x0, y0, x1, y1):
    """The district's ground with the sea left open, and a low concrete seawall along the shore."""
    from mathutils import Vector
    from mathutils.geometry import delaunay_2d_cdt

    verts = [Vector(c) for c in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))]
    edges = [(0, 1), (1, 2), (2, 3), (3, 0)]
    shore, chain = [], []
    for poly in sea:
        for ring in poly:
            for a, b in zip(ring, ring[1:] + ring[:1]):
                seg = clip_line(a, b, x0, y0, x1, y1)
                if seg:
                    edges.append((len(verts), len(verts) + 1))
                    verts += [Vector(seg[0]), Vector(seg[1])]
                    if chain and math.dist(chain[-1], seg[0]) < 0.01:
                        chain.append(seg[1])
                    else:
                        shore.append(chain)
                        chain = [seg[0], seg[1]]
        water = grid.blank()
        water.fill(poly[0])
        for hole in poly[1:]:
            land = grid.blank()
            land.fill(hole)
            water.used &= ~land.used
        grid.used |= water.used
    shore.append(chain)
    vs, _, faces, *_ = delaunay_2d_cdt(verts, edges, [], 0, 0.01)
    for f in faces:
        tri = [(vs[i].x, vs[i].y) for i in f]
        cx, cy = sum(p[0] for p in tri) / 3, sum(p[1] for p in tri) / 3
        wet = any(point_in((cx, cy), poly[0]) and not any(point_in((cx, cy), h) for h in poly[1:]) for poly in sea)
        if not wet and abs(ring_area(tri)) > 0.01:
            land_mb.flat(tri if ring_area(tri) > 0 else tri[::-1], 0.0, mats.ground, scale=8.0)
    length = 0.0
    for line in shore:
        if len(line) >= 2 and not all(min(p[0] - x0, x1 - p[0], p[1] - y0, y1 - p[1]) < 0.5 for p in line):
            ribbon(street_mb, line, 0.7, 0.8, mats.channel_wall, v_len=3, sides=1.4)
            length += arc_lengths(line)[-1]
    return round(length)


def build(data, bounds, mats, styles=None, cover_path=None):
    styles = styles or {}
    coll = bpy.data.collections.new("Manila3D")
    bpy.context.scene.collection.children.link(coll)
    b_mb, r_mb = MeshBuilder("Buildings"), MeshBuilder("Roofs")
    road_mb, bridge_mb, rail_mb = MeshBuilder("Roads"), MeshBuilder("Bridges"), MeshBuilder("Rail")
    land_mb, water_mb = MeshBuilder("Land"), MeshBuilder("Water")
    tree_list, lanes = [], []  # drawn by the site: every tree, and the roads its traffic drives on
    street_mb, furn_mb = MeshBuilder("Streets"), MeshBuilder("StreetFurniture")

    s, w, n, e = bounds
    x0, y0 = local(s, w)
    x1, y1 = local(n, e)

    counts = {"buildings": 0, "roads": 0, "rails": 0, "water": 0, "parks": 0, "trees": 0}
    parks, street_roads, tree_nodes, house_spots, ground_roads = [], [], [], [], []
    promenades, lots, aisles, drives, cemeteries, walks = [], [], [], [], [], []
    grid = ground_cover.Grid(x0, y0, x1, y1)  # what covers the ground, to find the lots left blank
    records = []  # one per building, for the hover names and the building list
    shapes = {}  # the blocks each tower is made of, where it is more than its outline pulled up

    sea = load_sea(x0, y0, x1, y1)
    if sea:
        counts["shore_m"] = add_shore(land_mb, street_mb, mats, grid, sea, x0, y0, x1, y1)
    else:
        land_mb.flat([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], 0.0, mats.ground, scale=8.0)

    elements = trim_edges(data.get("elements", []), x0, y0, x1, y1)
    site = Site(elements)
    bridge_plan, fly_ends = site.bridge_plan, site.fly_ends
    counts["flyovers"] = sum(1 for v in bridge_plan.values() if v)
    counts["street_bridges"] = sum(1 for v in bridge_plan.values() if not v)

    # Building footprints, to keep trees and outdoor promenades out of buildings (malls map their
    # indoor corridors as pedestrian streets, and some tree nodes sit under roofs).
    foot_grid = {}
    for el in elements:
        t = el.get("tags", {}) or {}
        if "building" not in t or t.get("building") in ("roof", "no") or el.get("type") == "node":
            continue
        for shape in element_shapes(el):
            ring = clean_ring([local(lat, lon) for lat, lon in shape])
            if not ring:
                continue
            grid.fill(ring)
            xs, ys = [p[0] for p in ring], [p[1] for p in ring]
            for gx in range(int(min(xs) // 100), int(max(xs) // 100) + 1):
                for gy in range(int(min(ys) // 100), int(max(ys) // 100) + 1):
                    foot_grid.setdefault((gx, gy), []).append(ring)

    def in_building(x, y):
        return any(point_in((x, y), r) for r in foot_grid.get((int(x // 100), int(y // 100)), ()))

    # Building parts (building:part): the real massing of towers mapped in 3D. Each belongs to the
    # outline that contains its centre; that outline then becomes the podium, or disappears when its
    # parts cover it.
    parts = []
    part_grid = {}
    for el in elements:
        t = el.get("tags", {}) or {}
        if "building" in t or t.get("building:part") in (None, "no") or el.get("type") == "node":
            continue
        for shape in element_shapes(el):
            ring = clean_ring([local(lat, lon) for lat, lon in shape])
            if not ring:
                continue
            explicit = any(t.get(k) for k in ("height", "building:levels"))
            parts.append({"ring": ring, "t": t, "oid": int(el.get("id", 0)), "c": centroid(ring), "area": abs(ring_area(ring)),
                          "h": building_height(t) if explicit else None, "min": min_height(t), "used": False})
            cx, cy = parts[-1]["c"]
            part_grid.setdefault((int(cx // 100), int(cy // 100)), []).append(len(parts) - 1)
    counts["building_parts"] = len(parts)

    def parts_in(ring, key):
        """The parts whose middle lies in this outline, or that name the building in `part_of` (extra-buildings.json)."""
        xs, ys = [p[0] for p in ring], [p[1] for p in ring]
        found = []
        for gx in range(int(min(xs) // 100), int(max(xs) // 100) + 1):
            for gy in range(int(min(ys) // 100), int(max(ys) // 100) + 1):
                for i in part_grid.get((gx, gy), ()):
                    if not parts[i]["used"] and not parts[i]["t"].get("part_of") and point_in(parts[i]["c"], ring):
                        found.append(parts[i])
        return found + [p for p in parts if p["t"].get("part_of") == key and not p["used"]]

    def fin_on_edge(p, ph, mine):
        """Does a thin, taller part (a glass fin) stand on the edge of this one's roof?"""
        for q in mine:
            if q is p or q["area"] > 0.15 * p["area"] or not q["h"] or q["h"] < ph + 5:
                continue
            x0, y0, L, W = (min_rect(q["ring"]) or (0, 0, 0, 0))[:4]
            if L < 4 * W:
                continue
            near = sum(1 for v in q["ring"] if min(seg_dist(v, a, b) for a, b in zip(p["ring"], p["ring"][1:] + p["ring"][:1])) < 1.5)
            if near == len(q["ring"]):
                return True
        return False

    def build_parts(mine, t, ring, outline_h, oid, otype, style):
        """The building as its mapped parts (plus a podium where they leave the outline uncovered).
        Returns the height to list it at."""
        looks = (style or {}).get("parts") or {}
        if style and style.get("h"):  # the tallest part's roof, measured in a photo: the others keep their proportion
            k = float(style["h"]) / max((p["h"] or outline_h) for p in mine)
            for p in mine:
                p["h"] = (p["h"] or outline_h) * k
        elif t.get("_top"):  # the same, for a published height
            k = max(1.0, float(t["_top"]) - crown_above(style)) / max((p["h"] or outline_h) for p in mine)
            for p in mine:
                p["h"] = (p["h"] or outline_h) * k
        for p in mine:
            if looks.get(str(p["oid"]), {}).get("h"):
                p["h"] = float(looks[str(p["oid"])]["h"])
        tallest = max((p["h"] or outline_h) for p in mine)
        # Only parts that reach the ground can replace the outline. Some malls map just their top floors as a
        # part ("from level 8 up"); those need the building under them.
        grounded = [p for p in mine if p["min"] < 4.0]
        area = max(1.0, abs(ring_area(ring)))
        cover = min(1.0, sum(p["area"] for p in grounded) / area)
        podium_h = 0.0
        if cover < 0.8:
            explicit = any(t.get(k) for k in ("height", "building:levels"))
            podium_h = outline_h
            if podium_h > 30 and tallest >= 60 and podium_h > 0.5 * tallest:
                # the outline carries the tower's height: keep a podium-sized base (malls with a few
                # mapped parts keep their own height)
                podium_h = min(podium_h, max(10.0, 0.12 * tallest))
            if not explicit:
                podium_h = min(30.0, max(podium_h, 0.1 * tallest))
            raised = [p for p in mine if p["min"] >= 4.0 and p["area"] >= 0.5 * area
                      and not any(point_in(p["c"], g["ring"]) for g in grounded)]
            if raised:
                podium_h = max(podium_h, min(p["min"] for p in raised))  # the body reaches up to the first raised part
                counts["raised_parts"] = counts.get("raised_parts", 0) + 1
                log("  body added under raised parts:", building_name(t) or f"{otype}/{oid}", f"{podium_h:.0f} m")
            if explicit and tallest < 0.5 * outline_h and not (style or {}).get("podium_h"):
                # only a low piece is mapped as a part (a porch, a car park): the outline is the tower itself
                podium_h = tallest = outline_h
                counts["low_parts"] = counts.get("low_parts", 0) + 1
                log("  outline kept as the tower over low parts:", building_name(t) or f"{otype}/{oid}", f"{outline_h:.0f} m")
            podium_h = min(float((style or {}).get("podium_h") or podium_h), tallest)
            add_building(b_mb, r_mb, mats, ring, podium_h, max(0.0, min_height(t)), t, oid, style,
                         podium="main" if podium_h >= 0.4 * tallest else True)
        # sloped (skillion) parts of one building lean the same way: down from the tallest towards the lowest
        sk = [p for p in mine if str(p["t"].get("roof:shape", "")).lower() == "skillion"]
        down = None
        if len(sk) >= 2:
            hi = max(sk, key=lambda p: p["h"] or 0)["c"]
            lo = min(sk, key=lambda p: p["h"] or 0)["c"]
            L = math.dist(hi, lo)
            if L > 1:
                down = ((lo[0] - hi[0]) / L, (lo[1] - hi[1]) / L)
        # the parts inherit the building's name and kind (for its facade), not its roof
        merged_base = {k: v for k, v in t.items() if not k.startswith("roof:") and k not in ("height", "building:levels", "min_height")}
        for p in mine:
            p["used"] = True
            ph = p["h"] or outline_h
            if fin_on_edge(p, ph, mine):
                log("  no parapet behind the fin:", building_name(t) or f"{otype}/{oid}")
            base = max(p["min"], podium_h if p["min"] < podium_h else 0.0)
            if ph - base < 1.0:
                continue
            tags = dict(merged_base)
            tags.update(p["t"])
            # the photo style first, then the part's own mapped colour, then the building's
            look = style or osm_tag_style(tags, ph) or osm_tag_style(t, ph)
            if looks.get(str(p["oid"])):
                look = {**(style or {}), **looks[str(p["oid"])]}
            add_part(b_mb, r_mb, mats, p["ring"], base, ph, tags, oid, look,
                     top=ph >= tallest - 1.0 or str(p["oid"]) in looks, down=down, parapet=not fin_on_edge(p, ph, mine), centre=centroid(ring))
            counts["parts_built"] = counts.get("parts_built", 0) + 1
        counts["buildings_with_parts"] = counts.get("buildings_with_parts", 0) + 1
        return max(tallest, outline_h if cover >= 0.8 else podium_h)

    def add_shape(t, pts, oid, otype="way"):
        """Build one way or multipolygon ring into the right layer."""
        try:
            named = styles.get(f"{otype}/{oid}", {}).get("name") if "building" in t else None
            if named and not t.get("name"):  # known from a photo, not named on the map
                t = {**t, "name": named}
            if "building" in t:
                ring = clean_ring(pts)
                b_mb.log = []
                mine = parts_in(ring, f"{otype}/{oid}") if ring and parts else []
                spec = CHECKED.get(f"{otype}/{oid}")
                if ring and spec and not spec.get("parts"):  # nothing but what the reference photos show
                    for part in mine:
                        part["used"] = True
                    if spec.get("outline"):
                        ring = clean_ring([local(lat, lon) for lat, lon in spec["outline"]])
                    total = checked.draw(sys.modules[__name__], b_mb, r_mb, mats, ring, spec)
                    counts["buildings"] += 1
                    counts["checked"] = counts.get("checked", 0) + 1
                    if "rename" in spec:  # the map has another building's name and floors here
                        t = {k: v for k, v in t.items() if k not in ("name", "alt_name", "building:levels")}
                        t.update({"name": spec["rename"]} if spec["rename"] else {})
                        t.update({"building:levels": str(spec["floors"])} if spec.get("floors") else {})
                    records.append(building_record(t, ring, total, oid, otype, styles.get(f"{otype}/{oid}")))
                    note_shape(shapes, f"{otype}/{oid}", b_mb.log, ring, total)
                    return
                if ring and mine:
                    h = building_height(t)
                    style = styles.get(f"{otype}/{oid}")
                    if style:
                        counts["styled"] = counts.get("styled", 0) + 1
                    else:
                        style = measured_look(f"{otype}/{oid}", max(h, max(p["h"] or 0 for p in mine)), oid)
                        if style:
                            counts["measured_walls"] = counts.get("measured_walls", 0) + 1
                    total = build_parts(mine, t, ring, h, oid, otype, style)
                    known = landmark_height(t)
                    if known and total >= 24 and abs(known - total) < 40:
                        total = known  # the published height, to the architectural top
                    counts["buildings"] += 1
                    records.append(building_record(t, ring, total, oid, otype, styles.get(f"{otype}/{oid}")))
                    records[-1]["parts"] = 1  # its shape is mapped in 3D
                    note_shape(shapes, f"{otype}/{oid}", b_mb.log, ring, total)
                elif ring:
                    h = building_height(t)
                    known = landmark_height(t)
                    measured = (styles.get(f"{otype}/{oid}") or {}).get("h")
                    total = h
                    if measured:  # its main roof, measured in a photo
                        h = float(measured)
                        look = styles[f"{otype}/{oid}"]
                        total = h + (crown_above(look) if look.get("crown") else 0.0)
                    elif known and h >= 24:
                        total = known
                        h = known - crown_above(styles.get(f"{otype}/{oid}"))  # what stands on the roof makes up the rest
                        counts["landmarks"] = counts.get("landmarks", 0) + 1
                    minh = min(min_height(t), h - 1)
                    style = styles.get(f"{otype}/{oid}")
                    if style:
                        counts["styled"] = counts.get("styled", 0) + 1
                    else:
                        style = osm_tag_style(t, h)
                        if style:
                            counts["osm_coloured"] = counts.get("osm_coloured", 0) + 1
                        else:
                            style = measured_look(f"{otype}/{oid}", h, oid)
                            if style:
                                counts["measured_walls"] = counts.get("measured_walls", 0) + 1
                    spot = add_building(b_mb, r_mb, mats, ring, h, max(0.0, minh), t, oid, style)
                    if spot:
                        house_spots.append(spot)
                    counts["buildings"] += 1
                    records.append(building_record(t, ring, total, oid, otype, styles.get(f"{otype}/{oid}")))
                    note_shape(shapes, f"{otype}/{oid}", b_mb.log, ring, total)
            elif t.get("highway") in ROAD_WIDTH:
                kind = t["highway"]
                width = road_width(t)
                layer = road_layer(t)
                if t.get("tunnel") in ("yes", "building_passage") or layer < 0:
                    return
                mat = mats.road_for(kind, width, t)
                z0 = ROAD_Z.get(kind, 0.08)
                key = (node_key(pts[0]), node_key(pts[-1]), len(pts))
                if bridge_plan.get(key):
                    # A flyover: raised deck on piers, ramping down where it lands on a street.
                    top = 6.5 * max(1, layer)
                    dense = resample(pts, 6.0)
                    cum = arc_lengths(dense)
                    L = cum[-1]
                    ramp = min(80.0, L * 0.45)
                    lands = [fly_ends.get(node_key(pts[0]), 0) == 1, fly_ends.get(node_key(pts[-1]), 0) == 1]
                    zs = []
                    for d in cum:
                        f = 1.0
                        if lands[0]:
                            f = min(f, d / ramp)
                        if lands[1]:
                            f = min(f, (L - d) / ramp)
                        f = f * f * (3 - 2 * f)  # smoothstep: level at the top, gentle at the foot
                        zs.append(z0 + (top - z0) * f)
                    ribbon(bridge_mb, dense, width + 1.0, [z - 0.02 for z in zs], mats.concrete, sides=1.2)
                    ribbon(road_mb, dense, width, zs, mat, v_len=24.0)
                    for side in (1, -1):  # concrete crash barriers on both edges
                        ribbon(bridge_mb, dense, 0.35, [z + 0.9 for z in zs], mats.concrete, sides=0.9,
                               offset=side * (width / 2 + 0.3))
                    pillars(bridge_mb, dense, zs, mats.concrete)
                    lanes.append((dense, width, kind, t, zs))
                    counts["flyover_m"] = counts.get("flyover_m", 0) + round(L)
                else:
                    ribbon(road_mb, pts, width, z0, mat, v_len=24.0)
                    ground_roads.append((pts, width, kind, t))
                    lanes.append((pts, width, kind, t, None))
                    if t.get("service") == "parking_aisle":
                        aisles.append((pts, width))
                    elif kind == "service":
                        drives.append((pts, width))
                    else:
                        grid.line(pts, width + 2 * sidewalk_width(kind, width))
                    if key in bridge_plan:
                        # A bridge over a creek: the street carries on at its own level. Longer ones get
                        # concrete parapets along their edges (short ones get one across the channel).
                        cum = arc_lengths(pts)
                        if cum[-1] >= 15:
                            sub = sub_polyline(pts, cum, 1.0, cum[-1] - 1.0)
                            edge = width / 2 + sidewalk_width(kind, width) + 0.15
                            for side in (1, -1):
                                ribbon(bridge_mb, sub, 0.3, 1.1, mats.parapet, v_len=3, sides=1.1, offset=side * edge)
                    elif kind in ("primary", "secondary", "tertiary", "trunk", "residential"):
                        street_roads.append((pts, width, kind, t))
                counts["roads"] += 1
            elif t.get("railway") in ("rail", "light_rail", "subway", "monorail"):
                if t.get("tunnel") == "yes":
                    return
                if rail_raised(t):
                    # A viaduct, 12 m up; it comes down where the line goes on in a cutting (MRT-3 on EDSA).
                    dense = resample(pts, 12.0)
                    cum = arc_lengths(dense)
                    ends = [node_key(pts[0]) in rail_low, node_key(pts[-1]) in rail_low]
                    zs = [max(0.3, 12.0 * min(1.0, d / 260 if ends[0] else 1.0, (cum[-1] - d) / 260 if ends[1] else 1.0))
                          for d in cum]
                    ribbon(rail_mb, dense, 8.5, zs, mats.rail, sides=1.8)
                    # The track bed, dark with brake dust. The map has a line per track, 4 m apart, so the decks
                    # overlap: the bed lies clear of the other track's deck.
                    ribbon(rail_mb, dense, 3.2, [z + 0.4 for z in zs], mats.track, sides=0.4)
                    pillars(rail_mb, dense, zs, mats.concrete, every=32, size=2.2)
                else:
                    ribbon(rail_mb, pts, 4.0, 0.06, mats.track)  # crossing streets lie over it
                    grid.line(pts, 5.0)
                counts["rails"] += 1
            elif t.get("highway") in ("pedestrian", "cycleway"):
                if t.get("tunnel") not in (None, "no") or t.get("covered") == "yes" or t.get("indoor") == "yes":
                    return
                if t.get("bridge") not in (None, "no") or road_layer(t) != 0:
                    return  # footbridges and skyways: not drawn
                mid = pts[len(pts) // 2]
                if in_building(*mid) or in_building(*pts[0]) and in_building(*pts[-1]):
                    return  # a mall's indoor corridor
                ring = clean_ring(pts) if t.get("area") == "yes" else None
                if ring:  # a plaza
                    land_mb.flat(ring, 0.15, mats.pavers, scale=6.0)
                    grid.fill(ring)
                    counts["plazas"] = counts.get("plazas", 0) + 1
                elif t["highway"] == "pedestrian":  # a promenade: paved from edge to edge, trees down both sides
                    try:
                        width = float(t.get("width", "").split()[0])
                    except (ValueError, IndexError):
                        width = 8.0
                    width = max(4.0, min(20.0, width))
                    ribbon(street_mb, pts, width, 0.16, mats.pavers, v_len=6.0)
                    grid.line(pts, width)
                    promenades.append((pts, width))
                    walks.append((pts, width, "pedestrian", t, None))
                    counts["promenade_m"] = counts.get("promenade_m", 0) + round(arc_lengths(pts)[-1])
                else:  # a bike lane
                    ribbon(street_mb, pts, 2.0, 0.21, mats.bike_lane, v_len=12.0)
                    counts["bike_lane_m"] = counts.get("bike_lane_m", 0) + round(arc_lengths(pts)[-1])
            elif t.get("amenity") == "parking":
                if t.get("parking") not in (None, "surface", "lane", "street_side"):
                    return  # multi-storey, underground and rooftop car parks are buildings
                ring = clean_ring(pts)
                if ring:
                    lots.append(ring)
                    grid.fill(ring)
            elif t.get("landuse") in ("construction", "brownfield", "greenfield"):
                ring = clean_ring(pts)
                cx, cy = centroid(ring) if ring else (x0 - 1, y0 - 1)
                if ring and x0 <= cx <= x1 and y0 <= cy <= y1:  # not the reclamation areas out in the bay
                    add_site(land_mb, street_mb, mats, ring, t["landuse"])
                    grid.fill(ring)
                    counts["sites"] = counts.get("sites", 0) + 1
            elif t.get("natural") == "water" or t.get("waterway") == "riverbank" or t.get("landuse") == "reservoir":
                ring = clean_ring(pts)
                if ring:
                    water_mb.flat(ring, 0.05, mats.water, scale=20.0)
                    grid.fill(ring)
                    counts["water"] += 1
            elif t.get("waterway") in ("river", "canal", "stream", "drain"):
                if is_covered_water(t):
                    return  # culverts and covered drains are under the street
                if len(pts) >= 2 and site.in_water_area(pts[len(pts) // 2]) and site.in_water_area(pts[0]):
                    return  # the centre line of a river already drawn as a water area
                width = channel_width(t)
                wide = width >= 25
                for piece, at_start, at_end in site.open_pieces(pts, width / 2, beside_roads=t["waterway"] != "drain"):
                    # A walled channel (estero): murky water a little below its concrete banks.
                    ribbon(water_mb, piece, width, 0.04, mats.water if wide else mats.water_estero, v_len=40)
                    grid.line(piece, width + 1.0)
                    for side in (1, -1):
                        ribbon(street_mb, piece, 0.4, 0.75, mats.channel_wall, v_len=3, sides=0.72,
                               offset=side * (width / 2 + 0.2))
                    # Where the channel goes under a street: a concrete parapet across it, as on Makati's
                    # creek bridges, so the street reads as crossing on a bridge.
                    for at, (p, q) in ((at_start, (piece[0], piece[1])), (at_end, (piece[-1], piece[-2]))):
                        if at:
                            ux, uy = p[0] - q[0], p[1] - q[1]
                            L = math.hypot(ux, uy) or 1.0
                            nx, ny = -uy / L * (width / 2 + 0.6), ux / L * (width / 2 + 0.6)
                            ribbon(bridge_mb, [(p[0] - nx, p[1] - ny), (p[0] + nx, p[1] + ny)], 0.3, 1.1, mats.parapet,
                                   v_len=3, sides=1.1)
                    counts["channel_m"] = counts.get("channel_m", 0) + round(arc_lengths(piece)[-1])
                counts["water"] += 1
            elif t.get("natural") in ("beach", "sand"):
                ring = clean_ring(pts)
                if ring:  # the crushed dolomite of Manila Baywalk is nearly white
                    land_mb.flat(ring, 0.03, mats.dolomite if t.get("material") == "dolomite" else mats.sand, scale=8.0)
                    grid.fill(ring)
                    counts["beaches"] = counts.get("beaches", 0) + 1
            elif t.get("leisure") or t.get("landuse") or t.get("natural") or t.get("amenity") == "grave_yard":
                ring = clean_ring(pts)
                if ring:
                    land_mb.flat(ring, 0.03, mats.park, scale=8.0)
                    grid.fill(ring)
                    if (t.get("landuse") == "cemetery" or t.get("amenity") == "grave_yard") and "American" not in str(t):
                        cemeteries.append(ring)
                    parks.append((ring, t.get("leisure") or t.get("landuse") or t.get("natural") or "cemetery"))
                    counts["parks"] += 1
        except Exception as ex:  # noqa: BLE001 - one bad way must not stop the city
            log("skipped way", oid, ex)

    rail_low = set()  # where city lines are down at street level or below it: the viaducts next to them come down
    for el in elements:
        t = el.get("tags", {}) or {}
        if t.get("railway") in ("light_rail", "subway", "monorail") and t.get("tunnel") != "yes" and not rail_raised(t):
            for shape in element_shapes(el):
                rail_low.update(node_key(local(*shape[k])) for k in (0, -1))
    for el in elements:
        t = el.get("tags", {}) or {}
        if el.get("type") == "node":
            if t.get("natural") == "tree" and "lat" in el:
                tree_nodes.append(local(el["lat"], el["lon"]))
            continue
        oid = int(el.get("id", 0))
        for shape in element_shapes(el):
            add_shape(t, [local(lat, lon) for lat, lon in shape], oid, el.get("type", "way"))

    # parts outside every outline: built on their own
    for p in parts:
        if p["used"] or not p["h"]:
            continue
        p["used"] = True
        add_part(b_mb, r_mb, mats, p["ring"], p["min"], p["h"], p["t"], p["oid"], styles.get(f"way/{p['oid']}"), top=True)
        counts["loose_parts"] = counts.get("loose_parts", 0) + 1


    # Open-air car parks, smallest first so every lot gets some cars before the budget runs out.
    car_rng = random.Random(11)
    cars = 0
    for ring in sorted(lots, key=lambda r: abs(ring_area(r))):
        cars += add_parking(land_mb, furn_mb, mats, ring, car_rng, min(MAX_PARKED - cars, 400))
    if cover_path:
        cover = ground_cover.load_cover(cover_path, grid, local)
        found, rows = add_open_lots(land_mb, tree_list, mats, grid, cover, aisles, drives, random.Random(17), MAX_LOT_TREES)
        counts.update(found)
        cars += add_aisle_stalls(land_mb, furn_mb, mats, aisles, drives, rows, grid, car_rng, max(0, min(MAX_PARKED - cars, 900)))
    counts["car_parks"], counts["parked_cars"] = len(lots), cars

    # Trees: mapped trees, then parks, then street trees (deterministic, capped).
    rng = random.Random(7)
    cap = 12000
    tree_nodes = [p for p in tree_nodes if not in_building(*p)]
    for x, y in tree_nodes[:cap]:
        add_tree(tree_list, x, y, rng, pick_tree(rng, "mapped"))
    trees = min(len(tree_nodes), cap)
    for ring, kind in parks:
        if trees >= cap:
            break
        step = {"forest": 9, "wood": 9, "cemetery": 14, "golf_course": 12, "pitch": 999}.get(kind, 15)
        xs, ys = [p[0] for p in ring], [p[1] for p in ring]
        gx = min(xs)
        while gx < max(xs) and trees < cap:
            gy = min(ys)
            while gy < max(ys) and trees < cap:
                px, py = gx + rng.uniform(-step / 3, step / 3), gy + rng.uniform(-step / 3, step / 3)
                # A golf course: thick belts of trees with the fairways open between them.
                fairway = kind == "golf_course" and math.sin(px / 31 + 1.6 * math.sin(py / 97)) * math.cos(py / 120) > -0.05
                if not fairway and point_in((px, py), ring) and not in_building(px, py):
                    add_tree(tree_list, px, py, rng, pick_tree(rng, "park"))
                    trees += 1
                gy += step
            gx += step
    # Tombs between the paths of cemeteries: a grid of their own, as the park itself fills the lot grid.
    if cemeteries:
        paths = ground_cover.Grid(x0, y0, x1, y1)
        for pts, width, _, _ in ground_roads:
            paths.line(pts, width + 1.0)
        for rings in foot_grid.values():
            for ring in rings:
                paths.fill(ring)
        total = sum(abs(ring_area(r)) for r in cemeteries)
        for ring in cemeteries:
            share = int(MAX_TOMBS * abs(ring_area(ring)) / total)
            counts["tombs"] = counts.get("tombs", 0) + add_tombs(furn_mb, mats, ring, paths, random.Random(23), share)
    junctions = road_junctions(ground_roads)
    for pts, width, kind, t in street_roads:
        if trees >= cap:
            break
        palm = width >= 14
        avenue = kind in AVENUE_KINDS
        sw = 3.5 if width >= 11 else (2.6 if avenue else 2.0)
        median_left = avenue and t.get("oneway") in ("yes", "true", "1") and kind in ("trunk", "primary", "secondary")
        clear = [(at, jh + 6.0) for at, jh in junction_arcs(pts, arc_lengths(pts), junctions)]  # keep crossings open
        run, nxt = 0.0, 8.0
        for i in range(len(pts) - 1):
            (ax, ay), (bx, by) = pts[i], pts[i + 1]
            seg = math.hypot(bx - ax, by - ay)
            if seg < 0.01:
                continue
            nx, ny = -(by - ay) / seg, (bx - ax) / seg
            while nxt <= run + seg and trees < cap:
                if any(abs(nxt - at) < r for at, r in clear):
                    nxt += 16.0
                    continue
                tt = (nxt - run) / seg
                side = 1 if int(nxt / 16) % 2 == 0 else -1
                ux, uy = (bx - ax) / seg, (by - ay) / seg
                if side == 1 and median_left:  # planted median of a divided avenue
                    off = width / 2 + 1.45
                    kind_t = "royal" if palm else pick_tree(rng, "avenue")
                else:  # in the sidewalk, in a square soil pit
                    off = width / 2 + sw * 0.55
                    kind_t = "royal" if palm and rng.random() < 0.5 else pick_tree(rng, "avenue" if avenue else "side")
                px, py = ax + (bx - ax) * tt + nx * off * side, ay + (by - ay) * tt + ny * off * side
                if in_building(px, py):
                    nxt += 16.0
                    continue
                if not (side == 1 and median_left):
                    q = 0.6
                    street_mb.flat([(px + (-ux - nx) * q, py + (-uy - ny) * q), (px + (ux - nx) * q, py + (uy - ny) * q),
                                    (px + (ux + nx) * q, py + (uy + ny) * q), (px + (-ux + nx) * q, py + (-uy + ny) * q)],
                                   0.19, mats.soil, scale=1.2)
                add_tree(tree_list, px, py, rng, kind_t)
                trees += 1
                nxt += 16.0
            run += seg
    # Promenades: a row of trees in planters down each side, every 12 m.
    for pts, width in promenades:
        cum = arc_lengths(pts)
        d = 6.0
        while d < cum[-1] - 3 and trees < cap + 3000:
            i = max(0, min(len(pts) - 2, next((k for k in range(len(cum) - 1) if cum[k + 1] >= d), len(pts) - 2)))
            (ax, ay), (bx, by) = pts[i], pts[i + 1]
            seg = max(0.01, cum[i + 1] - cum[i])
            f = (d - cum[i]) / seg
            ux, uy = (bx - ax) / seg, (by - ay) / seg
            for side in ((1, -1) if width >= 7 else (1,)):
                off = (width / 2 - 1.3) * side
                x, y = ax + (bx - ax) * f - uy * off, ay + (by - ay) * f + ux * off
                if in_building(x, y):
                    continue
                street_mb.box(x, y, 0.16, 1.6, 1.6, 0.45, mats.planter)
                street_mb.flat([(x - 0.7, y - 0.7), (x + 0.7, y - 0.7), (x + 0.7, y + 0.7), (x - 0.7, y + 0.7)], 0.6, mats.soil, scale=1.4)
                add_tree(tree_list, x, y, rng, pick_tree(rng, "park" if STREETS.get("trees") == "coast" else "avenue"))
                trees += 1
            d += 12.0
    # Village trees: beside about a third of the houses (rich villages sit under a tree canopy).
    for cx, cy, hl, hs, ang in house_spots:
        if trees >= cap + 6000:
            break
        if rng.random() > 0.35:
            continue
        c, s_ = math.cos(ang), math.sin(ang)
        u = (hl + rng.uniform(1.8, 3.0)) * rng.choice([-1, 1])
        v = rng.uniform(-hs, hs)
        tx, ty = cx + u * c - v * s_, cy + u * s_ + v * c
        if in_building(tx, ty):
            continue
        add_tree(tree_list, tx, ty, rng, pick_tree(rng, "village"))
        trees += 1
    counts["trees"] = trees
    counts["roof_items"] = ROOF_ITEMS[0]
    counts.update(add_streets(street_mb, furn_mb, mats, ground_roads, junctions, tree_list))

    objs = [mb.finish(coll) for mb in (land_mb, water_mb, road_mb, street_mb, bridge_mb, rail_mb, b_mb, r_mb, furn_mb)]
    return [o for o in objs if o], counts, records, {"trees": tree_list, "roads": lanes, "walks": walks}, shapes


def building_name(t):
    for k in ("name", "name:en", "alt_name", "official_name"):
        v = str(t.get(k, "")).strip()
        if v:
            return v
    return None


def add_from_photos(data, name):
    """Towers a photo shows but the map does not have yet (extra-buildings.json): the lots they replaced
    are taken out, and they join the download as if they were mapped."""
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "extra-buildings.json")
    with open(path) as f:
        extra = json.load(f).get(name, [])
    gone = {r for e in [*extra, *checked.read().values()] for r in e.get("replaces", [])}
    kept = [el for el in data.get("elements", []) if f"{el.get('type')}/{el.get('id')}" not in gone]
    for e in extra:
        kept.append({"type": "way", "id": e["id"], "tags": e["tags"],
                     "geometry": [{"lat": lat, "lon": lon} for lat, lon in e["ring"] + e["ring"][:1]]})
    if extra or gone:
        log(f"added from photos: {len(extra)} shapes, {len(gone)} outdated ones left out")
    return {**data, "elements": move_outlines(kept)}


def move_outlines(elements):
    """Shift the outlines a photo shows in another place than the map does (moved-outlines.json)."""
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "moved-outlines.json")
    with open(path, encoding="utf8") as f:
        moves = json.load(f)["buildings"]
    out = []
    for el in elements:
        fix = moves.get(f"{el.get('type')}/{el.get('id')}")
        if fix and el.get("geometry"):
            east, north = fix["move"]
            el = {**el, "geometry": [{"lat": p["lat"] + north / M_PER_DEG_LAT, "lon": p["lon"] + east / M_PER_DEG_LNG} for p in el["geometry"]]}
            log(f"moved: way {el['id']} by {east} m E, {north} m N")
        out.append(el)
    return out


def apply_heights(data):
    """Put the heights and floor counts of measured-heights.json into the map's tags, before anything is built."""
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "measured-heights.json")
    with open(path, encoding="utf8") as f:
        known = json.load(f)["buildings"]
    done, elements = 0, []
    for el in data.get("elements", []):
        t = el.get("tags", {}) or {}
        fix = known.get(f"{el.get('type')}/{el.get('id')}")
        if fix and ("building" in t or "building:part" in t):
            t = dict(t)
            if fix.get("min"):
                t["min_height"] = str(fix["min"])
            if fix.get("h"):
                t["height"] = str(fix["h"])
                t.pop("building:levels", None)
            elif fix.get("top"):
                t["height"] = t["_top"] = str(fix["top"])
            elif not t.get("height") and t.get("building:levels"):
                t["height"] = f"{building_height(t):.1f}"  # only the floor count changes, not the height it gave
            if fix.get("floors"):
                t["building:levels"] = str(fix["floors"])
            t["_src"] = fix["src"]
            el = {**el, "tags": t}
            done += 1
        elements.append(el)
    log(f"heights and floors corrected: {done} buildings")
    return {**data, "elements": elements}


def note_shape(shapes, key, log, ring, h):
    """Keeps the blocks a tower was built from (podium, body, setbacks): [bottom, top, x, z, x, z, ...] in metres.
    lite.py draws the far view from them, and photo_read.py looks for them in photos."""
    if h < 24 or not log:
        return
    whole = abs(ring_area(ring))
    blocks = []
    for r, z0, z1 in log:
        r = simplify_ring(r, 0.8) if len(r) > 6 else r
        if len(r) < 3 or z1 - z0 < 2.5 or abs(ring_area(r)) < min(120.0, max(25.0, 0.05 * whole)):
            continue  # a sill, a band, a fin, the plant room of a small roof
        p = [round(v, 1) for x, y in r for v in (x, -y)]
        same = next((b for b in blocks if b[2:] == p and z0 <= b[1] + 0.6 and z1 >= b[0] - 0.6), None)
        if same:
            same[0], same[1] = min(same[0], round(z0, 1)), max(same[1], round(z1, 1))
        else:
            blocks.append([round(z0, 1), round(z1, 1), *p])
    if len(blocks) > 1 or (blocks and blocks[0][1] < 0.9 * h) or (blocks and abs(abs(ring_area(list(zip(blocks[0][2::2], blocks[0][3::2])))) - whole) > 0.08 * whole):
        shapes[key] = sorted(blocks, key=lambda b: (b[0], b[1]))


def building_record(t, ring, h, oid, otype, style=None):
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
    if (style or {}).get("checked"):  # rebuilt from reference photos only (checked.py): the site adds nothing made up to it
        rec.update(src=style["src"], seen=style["seen"], chk=style["checked"])
        if style.get("floors"):
            rec["l"] = int(style["floors"])
        elif "l" in rec and rec["l"] * 5 < h:
            del rec["l"]  # the map counts only the floors of its base
        return rec
    if (style or {}).get("h"):
        rec["src"] = "photo"  # measured in an aerial photo
        if "l" in rec and rec["l"] * 5 < h and not t.get("_src"):
            del rec["l"]  # the map counts only the floors of its base
        if style.get("floors"):
            rec["l"] = int(style["floors"])
    elif t.get("_src"):
        rec["src"] = t["_src"]
    elif h >= 24 and landmark_height(t):
        rec["src"] = "published"
    elif t.get("height"):
        rec["src"] = "osm-height"
    elif "l" in rec:
        rec["src"] = "osm-levels"
    if h >= 24:  # how much of its look comes from a photo: full, front, sister, base or none
        rec["seen"] = (style or {}).get("seen", "none")
    return rec


def write_scene(scene, path, attribution):
    """What the site draws and moves itself: trees and the lanes for its traffic (decimetres, [x, z], z = -north).
    trees: flat list of (x, z, kind, crown radius, height); roads: w width, o one-way, p points in the
    direction of travel, y deck height at each point (flyovers only), s width of the sidewalk on each side,
    m a planted median instead of the left one."""
    dm = lambda v: int(round(v * 10))  # noqa: E731
    roads = []
    for pts, width, kind, t, zs in scene["roads"]:
        if kind in ("service", "living_street") or arc_lengths(pts)[-1] < 12:
            continue
        if str(t.get("oneway", "")) == "-1":  # one-way against the direction it was drawn in
            pts, zs = pts[::-1], zs and zs[::-1]
        one = str(t.get("oneway", "")) in ("-1", "yes", "true", "1") or kind == "motorway" or t.get("junction") == "roundabout"
        road = {"w": dm(width), "o": int(one), "p": [v for x, y in pts for v in (dm(x), dm(-y))]}
        if zs:
            road["y"] = [dm(z) for z in zs]
        elif kind in SIDEWALK_KINDS and t.get("sidewalk") not in ("no", "none"):
            road["s"] = dm(sidewalk_width(kind, width))
            if t.get("oneway") in ("yes", "true", "1") and kind in ("trunk", "primary", "secondary"):
                road["m"] = 1  # a planted median on its left instead (add_streets)
        roads.append(road)
    trees = [v for x, y, kind, r, h in scene["trees"] for v in (dm(x), dm(-y), kind, dm(r), dm(h))]
    with open(path, "w") as f:
        json.dump({"attribution": attribution, "kinds": TREE_KINDS, "trees": trees, "roads": roads}, f, separators=(",", ":"))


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

    src_label = {"photo": "measured in an aerial photo", "osm-height": "OSM height", "osm-levels": "OSM floors", "published": "published",
                 "satellite": "satellite, rough", "floors": "published floors"}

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
        data = download(opts["bounds"], os.path.join(cache_dir, f"{opts['name']}.v{QUERY_VERSION}.osm.json"),
                        next((c for c in (os.path.join(cache_dir, f"{opts['name']}{v}.osm.json") for v in (".v3", ".v2", ""))
                              if os.path.exists(c)), None))
    log("OpenStreetMap elements:", len(data.get("elements", [])))
    data = apply_heights(add_from_photos(data, opts["name"]))

    styles_path = opts["styles"] or os.path.join(os.path.dirname(os.path.abspath(__file__)), "styles", f"{opts['name']}.json")
    styles = {}
    if os.path.exists(styles_path):
        styles = lite.read_styles(styles_path)
        log(f"facade styles from photos: {len(styles)} buildings, the neighbouring districts included ({styles_path})")
    elif opts["styles"]:
        raise SystemExit(f"Styles file not found: {styles_path}")

    CHECKED.update(checked.read())
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "measured-walls.json")) as f:
        MEASURED.update(json.load(f)["walls"])
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "measured-roofs.json")) as f:
        MEASURED_ROOFS.update({key.split("/")[-1]: color for key, color in json.load(f)["roofs"].items()})

    STREETS.clear()
    STREETS.update(DISTRICT_STREETS.get(opts["name"], {"roads": "asphalt"}))
    log("street look:", STREETS)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mats = Materials()
    cover_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "landcover", f"{opts['name']}.json")
    if not os.path.exists(cover_path):
        log("no landcover file for this district: open lots keep the plain ground")
        cover_path = None
    objs, counts, records, scene, shapes = build(data, opts["bounds"], mats, styles, cover_path)
    log("built", counts, "objects:", [o.name for o in objs])
    n = streets.write_streets(scene["roads"] + scene["walks"], os.path.join(out_dir, f"{opts['name']}.streets.json"),
                              "Map data (c) OpenStreetMap contributors")
    log(f"named streets: {n}")
    if opts["streets_only"]:
        return

    glb = os.path.join(out_dir, f"{opts['name']}.glb")
    kwargs = dict(filepath=glb, export_format="GLB", export_yup=True, export_apply=True,
                  export_cameras=False, export_lights=False, export_extras=False)
    # JPEG textures: the photo styles add two textures each, and as PNG they made up ~3/4 of the file.
    gltf_props = bpy.ops.export_scene.gltf.get_rna_type().properties.keys()
    if "export_image_format" in gltf_props:
        kwargs["export_image_format"] = "JPEG"
        if "export_image_quality" in gltf_props:
            kwargs["export_image_quality"] = 85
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
        "attribution": "Map data (c) OpenStreetMap contributors; some heights: Google Open Buildings (CC BY 4.0)"
                       + ("; ground cover: modified Copernicus Sentinel data 2026, ESA WorldCover (CC BY 4.0)" if cover_path else ""),
    }
    with open(os.path.join(out_dir, f"{opts['name']}.json"), "w") as f:
        json.dump(meta, f, indent=2)
    # Hover names: every building's name, type, height and footprint.
    with open(os.path.join(out_dir, f"{opts['name']}.buildings.json"), "w") as f:
        json.dump({"frame": "glb local meters, [x, z] pairs, z = -north", "attribution": meta["attribution"],
                   "buildings": records}, f, separators=(",", ":"))
    write_scene(scene, os.path.join(out_dir, f"{opts['name']}.scene.json"), meta["attribution"])
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "shapes", f"{opts['name']}.json"), "w") as f:
        f.write("{\n" + ",\n".join(f'"{k}":' + json.dumps(v, separators=(",", ":")) for k, v in sorted(shapes.items())) + "\n}\n")
    lite.write_lite(opts["name"], out_dir)
    md = os.path.join(root, "docs", "buildings", f"{opts['name']}.md")
    title = {"bgc": "BGC", "pasay-moa": "Pasay MOA", "paranaque": "Parañaque", "las-pinas": "Las Piñas"}.get(opts["name"], opts["name"].replace("-", " ").title())
    write_building_list(records, md, title, meta["attribution"])
    log(f"named buildings: {sum(1 for r in records if r.get('n'))} of {len(records)}; list written to {md}")
    log(f"wrote {glb} ({meta['sizeBytes'] / 1e6:.1f} MB) in {time.time() - t0:.0f}s")


main()
