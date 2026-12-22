"""Bake a small ground-cover grid per district for the Blender builder.

    pip install rasterio numpy
    python3 scripts/landcover/bake_landcover.py            # all districts
    python3 scripts/landcover/bake_landcover.py bgc        # one

Writes scripts/blender/landcover/<district>.json: one digit per 10 m cell (north row first) saying what
the ground really is, so open land that OpenStreetMap leaves blank gets the right surface:
0 paved, 1 grass, 2 trees, 3 bare soil, 4 water.

Sources (open data, read straight from public buckets, no key needed):
- Sentinel-2 L2A, 10 m, median of the clear passes of March-April 2026 (colour and vegetation index).
  Contains modified Copernicus Sentinel data 2026.
- ESA WorldCover 2021, 10 m (water only). (c) ESA WorldCover project, CC BY 4.0.
You only need to run this again to use newer satellite passes: change SCENES.
"""

import json
import os
import sys
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import rasterio
from rasterio.warp import Resampling, reproject, transform_bounds
from rasterio.transform import from_bounds as grid_transform
from rasterio.windows import from_bounds

os.environ.update(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_HTTP_TIMEOUT="30", GDAL_HTTP_MAX_RETRY="3")

DISTRICTS = {  # south, west, north, east: as in build_district.py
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
S2 = "https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/51/P/TS/{y}/{m}/{id}_L2A/{band}.tif"
SCENES = ["S2A_51PTS_20260319_0", "S2C_51PTS_20260327_0", "S2B_51PTS_20260401_0", "S2C_51PTS_20260406_0",
          "S2C_51PTS_20260416_0", "S2C_51PTS_20260426_0"]
WORLDCOVER = "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N12E120_Map.tif"
CLEAR = (2, 4, 5, 6, 7)  # Sentinel-2 scene classes that show the ground
M_LAT, M_LNG = 110540.0, 111320.0 * np.cos(np.radians(14.5547))


def warp(url, bounds, shape, how):
    """One band resampled onto the district's own 10 m lat/lng grid."""
    s, w, n, e = bounds
    with rasterio.open(url) as src:
        box = transform_bounds("EPSG:4326", src.crs, w - 0.001, s - 0.001, e + 0.001, n + 0.001)
        win = from_bounds(*box, src.transform).round_offsets().round_lengths()
        out = np.zeros(shape, np.float32)
        reproject(src.read(1, window=win).astype(np.float32), out, src_transform=src.window_transform(win), src_crs=src.crs,
                  dst_transform=grid_transform(w, s, e, n, shape[1], shape[0]), dst_crs="EPSG:4326", resampling=how)
    return out


def bake(name):
    s, w, n, e = bounds = DISTRICTS[name]
    shape = (round((n - s) * M_LAT / 10), round((e - w) * M_LNG / 10))
    jobs = [(sc, b) for sc in SCENES for b in ("SCL", "B02", "B03", "B04", "B08")]
    with ThreadPoolExecutor(10) as pool:
        got = dict(zip(jobs, pool.map(lambda j: warp(
            S2.format(y=j[0][10:14], m=int(j[0][14:16]), id=j[0], band=j[1]), bounds, shape,
            Resampling.nearest if j[1] == "SCL" else Resampling.bilinear), jobs)))
    stack = []
    for sc in SCENES:
        c = np.stack([got[(sc, b)] for b in ("B02", "B03", "B04", "B08")])
        c[:, ~np.isin(got[(sc, "SCL")], CLEAR)] = np.nan
        stack.append(c)
    blue, green, red, nir = np.nan_to_num(np.nanmedian(np.stack(stack), axis=0), nan=1000.0)
    ndvi = (nir - red) / np.maximum(nir + red, 1)
    warm = red / np.maximum(blue, 1)  # bare earth is redder than concrete and asphalt
    cover = np.zeros(shape, np.uint8)
    cover[(warm > 1.42) & (red > 900) & (ndvi < 0.3)] = 3
    cover[ndvi >= 0.26] = 1
    cover[(ndvi >= 0.45) & (red < 750)] = 2
    cover[warp(WORLDCOVER, bounds, shape, Resampling.nearest) == 80] = 4
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "blender", "landcover", f"{name}.json")
    with open(out, "w") as f:
        json.dump({"district": name, "bounds": bounds, "keys": "0 paved, 1 grass, 2 trees, 3 bare soil, 4 water; north row first",
                   "attribution": "Contains modified Copernicus Sentinel data 2026; ESA WorldCover 2021 (CC BY 4.0)",
                   "rows": ["".join(map(str, r)) for r in cover.tolist()]}, f, indent=0)
    print(name, shape, "share of paved/grass/trees/soil/water:", np.round(np.bincount(cover.ravel(), minlength=5) / cover.size, 3))
    return blue, green, red, nir, cover


if __name__ == "__main__":
    for d in sys.argv[1:] or DISTRICTS:
        bake(d)
