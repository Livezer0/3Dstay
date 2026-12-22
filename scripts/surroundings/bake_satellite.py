"""Bake the satellite picture the studio lays on the land around the districts.

    pip install rasterio numpy pillow
    python3 scripts/surroundings/bake_satellite.py

Writes public/geo/metro-manila.webp: 36 x 36 km centred on the metro origin (14.5547, 121.0244), north up,
the median of the clear Sentinel-2 passes of March-April 2026 (open data, public bucket, no key needed).
Contains modified Copernicus Sentinel data 2026.
"""

import os
import sys
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import rasterio
from PIL import Image
from rasterio.transform import from_bounds as grid_transform
from rasterio.warp import Resampling, reproject, transform_bounds
from rasterio.windows import from_bounds

os.environ.update(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_HTTP_TIMEOUT="40", GDAL_HTTP_MAX_RETRY="3")

S2 = "https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/51/P/TS/{y}/{m}/{id}_L2A/{band}.tif"
SCENES = ["S2A_51PTS_20260319_0", "S2C_51PTS_20260327_0", "S2B_51PTS_20260401_0", "S2C_51PTS_20260406_0",
          "S2C_51PTS_20260416_0", "S2C_51PTS_20260426_0"]
CLEAR = (2, 4, 5, 6, 7)  # scene classes that show the ground
LAT0, LNG0, HALF, SIZE = 14.5547, 121.0244, 18000, 2560
M_LAT, M_LNG = 110540.0, 111320.0 * np.cos(np.radians(LAT0))
BOUNDS = (LNG0 - HALF / M_LNG, LAT0 - HALF / M_LAT, LNG0 + HALF / M_LNG, LAT0 + HALF / M_LAT)  # w, s, e, n
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "public", "geo", "metro-manila.webp")


def band(scene, name):
    day = scene.split("_")[2]
    url = S2.format(y=day[:4], m=int(day[4:6]), id=scene, band=name)
    out = np.zeros((SIZE, SIZE), np.float32)
    with rasterio.open(url) as src:
        w, s, e, n = BOUNDS
        win = from_bounds(*transform_bounds("EPSG:4326", src.crs, w, s, e, n), src.transform).round_offsets().round_lengths()
        reproject(src.read(1, window=win, boundless=True, fill_value=0).astype(np.float32), out, src_transform=src.window_transform(win),
                  src_crs=src.crs, dst_transform=grid_transform(w, s, e, n, SIZE, SIZE), dst_crs="EPSG:4326",
                  resampling=Resampling.nearest if name == "SCL" else Resampling.cubic)
    return out


def main():
    jobs = [(s, b) for s in SCENES for b in ("SCL", "B04", "B03", "B02")]
    with ThreadPoolExecutor(8) as ex:
        got = dict(zip(jobs, ex.map(lambda j: band(*j), jobs)))
    clear = np.stack([np.isin(got[(s, "SCL")], CLEAR) & (got[(s, "B04")] > 0) for s in SCENES])
    rgb = []
    for b in ("B04", "B03", "B02"):
        a = np.stack([got[(s, b)] for s in SCENES])
        a[~clear] = np.nan
        with np.errstate(all="ignore"):
            m = np.nanmedian(a, axis=0)
        rgb.append(np.where(np.isnan(m), np.nanmedian(m), m))
    x = np.stack(rgb, -1)
    print("cells never clear:", round(100 * float((~clear.any(0)).mean()), 2), "%")
    # surface reflectance (x10000, processing offset already removed in these files) to a natural photo look
    # (a little haze removed per band, then built-up land balanced to a neutral, slightly warm grey)
    built = (got[(SCENES[0], "SCL")] == 5)
    x = x - 0.5 * np.array([np.percentile(x[..., i][built], 0.5) for i in range(3)])
    mid = np.array([np.median(x[..., i][built]) for i in range(3)])
    refl = np.clip(x / mid * np.array([0.205, 0.200, 0.183]), 0, 1)
    img = np.where(refl <= 0.0031308, refl * 12.92, 1.055 * refl ** (1 / 2.4) - 0.055)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    Image.fromarray((img * 255).astype(np.uint8)).save(sys.argv[1] if len(sys.argv) > 1 else OUT, quality=80, method=6)


main()
