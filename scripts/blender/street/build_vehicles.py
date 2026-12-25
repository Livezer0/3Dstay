"""Draws and shapes the street's vehicles: public/models/street/vehicles.glb with vehicles.webp (colours; clear =
cut away) and vehicles-mask.webp (red: takes the paint, green: gloss, blue: lamps).

    MAKEHUMAN_DATA=.../makehuman/data python scripts/blender/street/build_vehicles.py   (needs numpy, pycairo, pillow, and bpy for the riders)
"""
import math
import os
import sys

import bpy
import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_people  # noqa: E402
import cars  # noqa: E402
import others  # noqa: E402
from kit import Mesh, Sheet, write_glb  # noqa: E402

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../../public/models/street")
COL, ROW = 1024, 720


def rim(v, spokes, twin):
    """An alloy wheel seen from outside; the picture runs from -1 to 1 across the tyre's rim edge."""
    v.rect_(-1.1, -1.1, 1.1, 1.1, k=(0.03, 0.03, 0.03), gloss=0.05)
    v.disc(0, 0, 0.99, k=(0.55, 0.56, 0.58), gloss=0.9)
    v.disc(0, 0, 0.9, k=(0.028, 0.028, 0.03), gloss=0.2)
    v.disc(0, 0, 0.55, k=(0.13, 0.13, 0.135), gloss=0.4)  # the brake disc
    for i in range(spokes):
        t = i / spokes * 2 * math.pi + 0.3
        for off in ((-0.13, 0.13) if twin else (0,)):
            a, b = t + off * 0.6, t + off * 1.2
            for w, k in ((0.17 if twin else 0.27, (0.22, 0.22, 0.23)), (0.12 if twin else 0.2, (0.62, 0.63, 0.65))):
                v.line([(math.cos(a) * 0.12, math.sin(a) * 0.12), (math.cos(b) * 0.9, math.sin(b) * 0.9)], w, k, 1, paint=0, gloss=0.85)
    v.disc(0, 0, 0.2, k=(0.5, 0.51, 0.53), gloss=0.9)
    v.disc(0, 0, 0.11, k=(0.2, 0.2, 0.21), gloss=0.7)


def steel_rim(v):
    v.rect_(-1.1, -1.1, 1.1, 1.1, k=(0.03, 0.03, 0.03), gloss=0.05)
    v.disc(0, 0, 0.99, k=(0.5, 0.5, 0.5), gloss=0.5)
    v.disc(0, 0, 0.82, k=(0.2, 0.2, 0.2), gloss=0.3)
    v.disc(0, 0, 0.7, k=(0.42, 0.42, 0.42), gloss=0.5)
    for i in range(8):
        t = i / 8 * 2 * math.pi
        v.disc(math.cos(t) * 0.55, math.sin(t) * 0.55, 0.09, k=(0.03, 0.03, 0.03), gloss=0.1)
        v.disc(math.cos(t + 0.39) * 0.3, math.sin(t + 0.39) * 0.3, 0.04, k=(0.6, 0.6, 0.6), gloss=0.8)
    v.disc(0, 0, 0.18, k=(0.25, 0.25, 0.25), gloss=0.5)


def main():
    sheet = Sheet(4 * COL, 3 * ROW)
    x0, y0 = 3 * COL, 2 * ROW  # small parts in the last patch
    r1, r2 = (sheet.view(x0 + 8 + 212 * i, y0 + 8, 200, 200, -1.02, 1.02, -1.02, 1.02) for i in range(2))
    rim(r1, 5, True)
    rim(r2, 6, False)
    parts = {"rim": r1, "rim2": r2}
    parts["steelrim"], parts["bikerim"] = (sheet.view(x0 + 8 + 212 * i, y0 + 8, 200, 200, -1.02, 1.02, -1.02, 1.02) for i in (2, 3))
    steel_rim(parts["steelrim"])
    rim(parts["bikerim"], 5, True)
    for i, (name, k, paint, gloss, lamp) in enumerate([
            ("paint", (1, 1, 1), 1, 0.8, 0), ("dark", (0.025, 0.025, 0.027), 0, 0.12, 0), ("tyre", (0.03, 0.03, 0.031), 0, 0.05, 0), ("glass", (0.05, 0.06, 0.065), 0, 1, 0),
            ("steel", (0.55, 0.56, 0.58), 0, 0.9, 0), ("white", (0.7, 0.7, 0.69), 0, 0.4, 0), ("seat", (0.022, 0.021, 0.022), 0, 0.3, 0), ("lamp", (0.8, 0.82, 0.84), 0, 1, 1),
            ("tail", (0.5, 0.02, 0.025), 0, 1, -1), ("plate", (0.8, 0.8, 0.78), 0, 0.3, 0), ("cloth", (1, 1, 1), 0, 0.05, 0), ("box", (0.035, 0.12, 0.085), 0, 0.3, 0)]):
        parts[name] = sheet.swatch(x0 + 8 + i * 32, y0 + 220, k, paint, gloss, lamp)
    meshes = {}
    for i, (name, spec) in enumerate([("sedan", cars.SEDAN), ("hatch", cars.HATCH), ("auv", cars.AUV), ("suv", cars.SUV), ("van", cars.VAN)]):
        car = cars.Car(sheet, (i % 4) * COL + 4, (i // 4) * ROW + 4, spec)
        car.draw()
        meshes[name] = car.build(parts)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    ride = build_people.finish("rider", build_people.rider(others.HAND, others.FOOT, others.HIP), False)
    courier = build_people.finish("courier", build_people.rider(others.HAND, others.FOOT, others.HIP, helmet=(0.3, 0.3, 0.3)), False)
    rng = np.random.default_rng(12)
    meshes["jeepney"] = others.jeepney(sheet, 1 * COL + 4, ROW + 4, parts, rng)
    meshes["truck"] = others.truck(sheet, 2 * COL + 4, ROW + 4, parts, rng)
    meshes["tricycle"] = others.tricycle(Mesh(), sheet, 3 * COL + 4, ROW + 4, parts, ride, rng)
    meshes["bus"] = others.bus(sheet, 4, 2 * ROW + 4, parts, rng)
    meshes["parkedBike"] = others.scooter(Mesh(), parts)
    meshes["bike"] = others.scooter(Mesh(), parts, ride)
    meshes["courier"] = others.scooter(Mesh(), parts, courier, parts["box"])
    os.makedirs(OUT, exist_ok=True)
    write_glb(os.path.join(OUT, "vehicles.glb"), meshes)
    color, mask = sheet.pixels("color"), sheet.pixels("mask")
    # colour under the cut-away parts, so that no light edge shows round them
    color[color[..., 3] == 0, :3] = (8, 8, 9)
    Image.fromarray(color).save(os.path.join(OUT, "vehicles.webp"), quality=88, method=6, exact=True)
    Image.fromarray(mask[..., :3]).resize((sheet.w // 2, sheet.h // 2), Image.BOX).save(os.path.join(OUT, "vehicles-mask.webp"), quality=88, method=6)
    for n, m in meshes.items():
        print(n, len(m.p), "corners", len(m.i) // 3, "triangles")


main()
