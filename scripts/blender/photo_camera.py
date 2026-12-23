#!/usr/bin/env python3
"""Which buildings are in an aerial photo, and how tall are they?

Finds where the camera was from a few points you recognise, then draws every building outline of a
district over the photo and measures roofs. Needs numpy, scipy and Pillow (pip install numpy scipy pillow).

1. solve: points.json holds {"start": [east, north, height, heading_deg, down_deg],
                             "horizon": 150,                      (pixel row, optional)
                             "points": [[east, north, up, px, py], ...]}   (6 or more, best at street level)
   Metres are from METRO ORIGIN (lat 14.5547, lng 121.0244): in <district>.buildings.json a corner [x, z]
   is east = x, north = -z. Use street corners and the feet of walls; stored heights can be wrong.
     python3 scripts/blender/photo_camera.py solve photo.jpg points.json camera.json
2. draw:  the outlines at street level, with ids and names, to match each tower to its lot
     python3 scripts/blender/photo_camera.py draw photo.jpg camera.json makati out.jpg [x0,y0,x1,y1] [zoom]
3. height: the roof height at which the outline's near edge reaches pixel row PY
     python3 scripts/blender/photo_camera.py height photo.jpg camera.json makati way/36776399 565

Put what you read into scripts/blender/styles/<district>.json ("h" is the measured roof height). Only use
photos you may use (your own, Wikimedia Commons), and never commit the photo or copy it onto the model.
"""
import json
import math
import sys

import numpy as np


def project(cam, size, pts):
    """Pixel x, y and depth of points in metres (east, north, up)."""
    e, n, h, yaw, pitch, roll, f = cam
    p = np.atleast_2d(np.asarray(pts, float)) - np.array([e, n, h])
    right = np.array([math.cos(yaw), -math.sin(yaw), 0])
    ahead = np.array([math.sin(yaw), math.cos(yaw), 0])
    forward = ahead * math.cos(pitch) - np.array([0, 0, math.sin(pitch)])
    up = ahead * math.sin(pitch) + np.array([0, 0, math.cos(pitch)])
    r = right * math.cos(roll) + up * math.sin(roll)
    u = up * math.cos(roll) - right * math.sin(roll)
    z = p @ forward
    return np.c_[size[0] / 2 + f * (p @ r) / z, size[1] / 2 - f * (p @ u) / z, z]


def solve(size, given):
    from scipy.optimize import least_squares

    pts = np.array(given["points"], float)
    e, n, h, heading, down = given["start"]
    start = [e, n, h, math.radians(heading), math.radians(down), 0.0, size[0] * 0.72]

    def miss(c):
        out = (project(c, size, pts[:, :3])[:, :2] - pts[:, 3:5]).ravel()
        if given.get("horizon") is not None:
            far = c[0] + 5e4 * math.sin(c[3]), c[1] + 5e4 * math.cos(c[3]), 0
            out = np.append(out, project(c, size, [far])[0, 1] - given["horizon"])
        return out

    fit = least_squares(miss, start, x_scale=[50, 50, 20, 0.05, 0.05, 0.02, 50], loss="soft_l1", f_scale=8)
    return fit.x, miss(fit.x)[: 2 * len(pts)].reshape(-1, 2)


def buildings(district):
    with open(f"public/models/{district}.buildings.json") as f:
        return {b["id"]: b for b in json.load(f)["buildings"]}


def corners(b):
    return [(x, -z) for x, z in zip(b["p"][::2], b["p"][1::2])]


def main():
    from PIL import Image, ImageDraw

    if len(sys.argv) < 5:
        raise SystemExit(__doc__)
    what, photo, cam_path = sys.argv[1:4]
    im = Image.open(photo).convert("RGB")
    size = im.size
    if what == "solve":
        with open(cam_path) as f:
            cam, miss = solve(size, json.load(f))
        with open(sys.argv[4], "w") as f:
            json.dump([round(float(v), 5) for v in cam], f)
        print("camera", np.round(cam, 3).tolist())
        for i, (dx, dy) in enumerate(miss):
            print(f"point {i}: off by {dx:.1f}, {dy:.1f} px")
        return
    with open(cam_path) as f:
        cam = json.load(f)
    found = buildings(sys.argv[4])
    if what == "height":
        from scipy.optimize import brentq

        ring, row = corners(found[sys.argv[5]]), float(sys.argv[6])
        print(round(brentq(lambda h: project(cam, size, [(x, y, h) for x, y in ring])[:, 1].max() - row, 0, 400), 1), "m")
        return
    box = [int(v) for v in sys.argv[6].split(",")] if len(sys.argv) > 6 else [0, 0, *im.size]
    zoom = int(sys.argv[7]) if len(sys.argv) > 7 else 2
    im = im.crop(box).resize(((box[2] - box[0]) * zoom, (box[3] - box[1]) * zoom))
    d = ImageDraw.Draw(im)
    for key, b in found.items():
        q = project(cam, size, [(x, y, 0) for x, y in corners(b)])
        if (q[:, 2] < 30).any() or q[:, 2].max() > 1500:
            continue
        line = [((x - box[0]) * zoom, (y - box[1]) * zoom) for x, y, _ in q]
        if not any(0 < x < im.width and 0 < y < im.height for x, y in line):
            continue
        d.polygon(line, outline="lime" if b["h"] >= 24 else "yellow")
        d.text(np.mean(line, 0), f"{b.get('n', '')}\n{key} {b['h']:.0f} m", fill="white", anchor="mm", stroke_width=2, stroke_fill="black", align="center")
    im.save(sys.argv[5], quality=90)


if __name__ == "__main__":
    main()
