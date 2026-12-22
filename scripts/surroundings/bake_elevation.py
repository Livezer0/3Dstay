"""Bake the height of the ground above mean sea level for the 3D Studio.

    pip install numpy scipy rasterio shapely osmium requests
    python3 scripts/surroundings/bake_elevation.py --osm metro-manila.osm.pbf

Run it after bake_surroundings.py (it reads the shores and rivers from public/geo/metro-manila.json, and
puts the heights of the land out to 50 km back into that file). Writes public/geo/elevation.bin: Metro
Manila's ground, a height every 62.5 m. See README.md in scripts/osm for where to get the .osm.pbf.

Source: Copernicus DEM GLO-30 (30 m grid, heights above the EGM2008 geoid, which is mean sea level to
within about a metre), from its open-data bucket on AWS. It is a radar picture of the surface, roofs and
trees included, so the ground is worked out from it:
  1. pixels with tall buildings are dropped, and low-rise ones lowered by what roofs add on average there
     (measured: 1.4 m for a fully built pixel);
  2. the low side (30th percentile) of each 150 m neighbourhood, round its own slope, is the ground; among
     towers the 15th of a 700 m one. Where houses fill the whole neighbourhood no street shows through, so
     it comes down by 3 m x the built share + 0.2 x the mean height (fitted over the city's flat parts),
     less where there is open ground in it;
  3. the bay is 0 m, and rivers and lakes are level from bank to bank.
Checked on the runways of NAIA and on open car parks and pitches, steps 1 and 2 come within about 1 m (one
sigma) of the radar heights there; in dense blocks and among towers expect about 3 m; the highest runway point is 23.8 m, NAIA's published elevation 75 ft (22.9 m).

File: "ELV1", then little-endian int32 columns, rows, west edge, north edge, step (decimetres; metres from
METRO_ORIGIN, x east, y north), then int16 heights in decimetres, row by row from the north-west, each the
difference from its western neighbour (the first of a row: from the row above). Gzipped.
"""
import argparse
import gzip
import json
import math
import os
import struct

import numpy as np
import osmium
import rasterio
import requests
import shapely
from rasterio.features import rasterize
from rasterio.merge import merge
from rasterio.transform import from_origin
from scipy import ndimage as nd

LAT0, LNG0 = 14.5547, 121.0244
MLAT, MLNG = 110540.0, 111320.0 * math.cos(math.radians(LAT0))
BUCKET = "https://copernicus-dem-30m.s3.amazonaws.com"
CACHE = ".cache/surroundings"
OUT, SCENERY = "public/geo/elevation.bin", "public/geo/metro-manila.json"
STEP = 62.5                                  # eight to a cell of the 500 m terrain round it
WEST, EAST, SOUTH, NORTH = -10500.0, 10500.0, -17500.0, 20000.0  # on lines of the 500 m grid
S = STEP / 2                                 # working pixel
PAD = 64                                     # working pixels round the area
ROOF_M = 1.4                                 # what a fully built low-rise pixel stands above its ground
CROWD = (3.0, 0.2)                           # and a whole built-up neighbourhood: per built share, per metre of mean height
LEAST_LAND = 0.5                             # dry land is never drawn under this


def log(*a):
    print("[elevation]", *a, flush=True)


def surface():
    """The radar surface model round Metro Manila: heights and its transform."""
    files = []
    for lng in (120, 121):
        name = f"Copernicus_DSM_COG_10_N14_00_E{lng}_00_DEM"
        path = os.path.join(CACHE, name + ".tif")
        if not os.path.exists(path):
            r = requests.get(f"{BUCKET}/{name}/{name}.tif", timeout=300, headers={"User-Agent": "manila3d-builder/1.0"})
            r.raise_for_status()
            os.makedirs(CACHE, exist_ok=True)
            with open(path, "wb") as f:
                f.write(r.content)
        files.append(rasterio.open(path))
    data, t = merge(files)
    return data[0].astype("float32"), t


def sample(dem, t, x, y):
    """Heights at metres x (columns) by y (rows)."""
    col = (LNG0 + x / MLNG - t.c) / t.a - 0.5
    row = (LAT0 + y / MLAT - t.f) / t.e - 0.5
    return nd.map_coordinates(dem, np.meshgrid(row, col, indexing="ij"), order=1, mode="nearest")


class Buildings(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.wkb, self.h, self.make = [], [], osmium.geom.WKBFactory()

    def area(self, a):
        t = a.tags
        if "building" not in t:
            return
        try:
            self.wkb.append(bytes.fromhex(self.make.create_multipolygon(a)))
        except RuntimeError:
            return  # a broken outline
        try:
            h = float(t["height"].split()[0].rstrip("m")) if "height" in t else 3.2 * float(t["building:levels"])
        except (KeyError, ValueError, IndexError):
            h = 6.0
        self.h.append(min(350.0, max(3.0, h)))


def blur(v, sigma):
    """Gaussian blur that skips NaN."""
    ok = np.isfinite(v)
    w = nd.gaussian_filter(ok.astype("float32"), sigma)
    return nd.gaussian_filter(np.where(ok, v, 0), sigma) / np.maximum(w, 1e-6)


def low_side(v, r, part):
    """The given fraction from the bottom of each (2r+1)-wide neighbourhood, skipping NaN."""
    out = np.empty_like(v)
    padded = np.pad(np.where(np.isfinite(v), v, np.inf).astype("float32"), r, constant_values=np.inf)
    for i in range(0, v.shape[0], 200):
        win = np.lib.stride_tricks.sliding_window_view(padded[i:i + 200 + 2 * r], (2 * r + 1, 2 * r + 1))
        win = np.sort(win.reshape(*win.shape[:2], -1), axis=2)
        n = np.isfinite(win).sum(axis=2)
        k = np.maximum(0, np.round((n - 1) * part)).astype(int)
        got = np.take_along_axis(win, k[..., None], axis=2)[..., 0]
        out[i:i + 200] = np.where(n > 3, got, np.nan)[:v.shape[0] - i]
    return out


def polygons(rows):
    out = []
    for rings in rows:
        rs = [np.array(r, float).reshape(-1, 2) for r in rings if len(r) >= 8]
        if rs:
            out.append(shapely.make_valid(shapely.Polygon(rs[0], rs[1:])))
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--osm", required=True, help="OpenStreetMap extract of Metro Manila (.osm.pbf)")
    args = ap.parse_args()
    with open(SCENERY, encoding="utf8") as f:
        scenery = json.load(f)
    dem, t = surface()

    nx, ny = round((EAST - WEST) / STEP) + 1, round((NORTH - SOUTH) / STEP) + 1
    # working pixels centred on the grid's points and halfway between them
    wx, wy = (nx - 1) * 2 + 1 + 2 * PAD, (ny - 1) * 2 + 1 + 2 * PAD
    x = WEST + (np.arange(wx) - PAD) * S
    y = NORTH - (np.arange(wy) - PAD) * S
    d = sample(dem, t, x, y)
    fine = 3
    at = from_origin(x[0] - S / 2, y[0] + S / 2, S / fine, S / fine)

    b = Buildings()
    b.apply_file(args.osm, locations=True)
    log(len(b.h), "buildings")
    shapes = shapely.transform(shapely.from_wkb(b.wkb), lambda c: (c - [LNG0, LAT0]) * [MLNG, MLAT])
    high = rasterize(zip(shapes, np.array(b.h, "float32")), out_shape=(wy * fine, wx * fine), transform=at, fill=0, dtype="float32")
    cells = high.reshape(wy, fine, wx, fine)
    built = (cells > 0).mean(axis=(1, 3))
    towers = (cells.max(axis=(1, 3)) > 18) & (cells.mean(axis=(1, 3)) > 1.5)
    tall = nd.maximum_filter(towers, 3)
    crowd = CROWD[0] * nd.gaussian_filter(built, 2.5) + CROWD[1] * nd.gaussian_filter(np.minimum(cells.mean(axis=(1, 3)), 40), 2.5)
    crowd *= np.clip(1.3 - nd.uniform_filter((built < 0.08).astype("float32"), 5) / 0.3, 0, 1)

    def mask(rows, touched=False):
        shp = polygons(rows)
        return rasterize(((g, 1) for g in shp), out_shape=(wy, wx), transform=from_origin(x[0] - S / 2, y[0] + S / 2, S, S), fill=0,
                         dtype="uint8", all_touched=touched).astype(bool)

    sea, still = mask(scenery["sea"]), mask(scenery["lakes"])
    river = mask(scenery["rivers"])

    # ---- the ground under roofs and trees ----
    c = np.where(tall | sea | river | still | (d <= 0), np.nan, d - ROOF_M * built)
    ground = blur(c, 5)
    for _ in range(2):
        ground = ground + blur(low_side(c - ground, 2, 0.3), 1.2)
    # among towers little ground shows between them: look further round
    wide_c = np.where(nd.maximum_filter(towers, 5), np.nan, c)
    half_c = low_side(wide_c, 1, 0.3)[::2, ::2]
    plain = blur(half_c, 6)
    for _ in range(2):
        plain = plain + blur(low_side(half_c - plain, 5, 0.15), 2)
    plain = nd.zoom(np.where(np.isfinite(plain), plain, 0), 2, order=1)[:wy, :wx]
    among = np.clip(nd.gaussian_filter(tall.astype("float32"), 4) * 4 - 0.6, 0, 1)
    ground = ground * (1 - among) + np.pad(plain, ((0, wy - plain.shape[0]), (0, wx - plain.shape[1])), mode="edge") * among - crowd
    # land newer than the radar picture (reclaimed since) is sea in it: as high as the shore beside it
    known = blur(np.where(np.isfinite(c), 1.0, 0.0), 6) > 0.02
    near = nd.distance_transform_edt(~known, return_distances=False, return_indices=True)
    ground = np.where(known, ground, ground[tuple(near)])
    ground = np.maximum(ground, LEAST_LAND)

    # ---- water: level from bank to bank ----
    for m, wide in ((river, 3), (still, 3)):
        body = nd.binary_opening(m, np.ones((2, 2)))  # at least about 60 m wide; brooks follow the ground
        level = blur(low_side(np.where(body, np.maximum(d, 0), np.nan), 6, 0.2), wide)
        reach = nd.binary_dilation(body)
        ground = np.where(reach & np.isfinite(level) & (blur(np.where(body, 1.0, 0.0), 1) > 0), np.minimum(ground, level + 0.3), ground)
    ground[sea] = 0.0

    grid = ground[PAD:-PAD, PAD:-PAD][::2, ::2]
    assert grid.shape == (ny, nx)

    # ---- the land round Metro Manila, a height every 500 m, and a seam without steps ----
    ter = scenery["terrain"]
    n, half = ter["n"], ter["half"]
    axis = np.linspace(-half, half, n)
    wide = sample(nd.gaussian_filter(dem, 4), t, axis, -axis)
    shore = polygons(scenery["sea"])
    far_sea = rasterize(((g, 1) for g in shore), out_shape=(n, n), transform=from_origin(-half - 250, half + 250, 500, 500), fill=0, dtype="uint8").astype(bool)
    wide = np.where(far_sea, 0.0, np.maximum(wide, LEAST_LAND))
    i0, i1 = round((WEST + half) / 500), round((EAST + half) / 500)
    j0, j1 = round((half - NORTH) / 500), round((half - SOUTH) / 500)
    per = round(500 / STEP)
    wide[j0:j1 + 1, i0:i1 + 1] = grid[::per, ::per]
    gx, gy = np.arange(nx) / per, np.arange(ny) / per
    seam = nd.map_coordinates(wide[j0:j1 + 1, i0:i1 + 1], np.meshgrid(gy, gx, indexing="ij"), order=1)
    edge = np.minimum(np.minimum(np.arange(nx), nx - 1 - np.arange(nx))[None, :], np.minimum(np.arange(ny), ny - 1 - np.arange(ny))[:, None])
    k = np.clip(edge / per, 0, 1)
    grid = grid * k + seam * (1 - k)

    dm = np.round(grid * 10).astype(np.int32)
    wide[j0:j1 + 1, i0:i1 + 1] = dm[::per, ::per] / 10
    first = np.diff(dm[:, 0], prepend=0)
    delta = np.concatenate([first[:, None], np.diff(dm, axis=1)], axis=1).astype("<i2")
    raw = b"ELV1" + struct.pack("<5i", nx, ny, round(WEST * 10), round(NORTH * 10), round(STEP * 10)) + delta.tobytes()
    with open(OUT, "wb") as f:
        f.write(gzip.compress(raw, 9, mtime=0))
    ter["h"] = [round(float(v), 1) for v in wide.ravel()]
    scenery["attribution"] = scenery["attribution"].split("; terrain:")[0] + "; terrain: Copernicus DEM GLO-30"
    with open(SCENERY, "w", encoding="utf8") as f:
        json.dump(scenery, f, separators=(",", ":"))
    log(OUT, nx, "x", ny, os.path.getsize(OUT), "bytes; highest", dm.max() / 10, "m")


if __name__ == "__main__":
    main()
