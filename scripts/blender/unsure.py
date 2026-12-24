#!/usr/bin/env python3
"""List the tall buildings whose design is not confirmed by a photo, tallest first.

  python3 scripts/blender/unsure.py

Reads public/models/<slug>.buildings.json ("seen", from styles/<slug>.json) and writes docs/buildings/not-sure.md
(60 m and up) and docs/buildings/not-sure.csv (24 m and up). build-districts.sh runs it after building. Plain Python.
"""
import csv
import json
import math
import os
from urllib.parse import quote

from building_index import HERE, MODELS, ROOT, areas

DOCS = os.path.join(ROOT, "docs", "buildings")
# what the photos show -> (what is not sure, the photo that would settle it)
UNSURE = {
    "none": ("everything: colours, windows and roof are a guess", "the whole building, from across the street or further"),
    "base": ("the upper floors and the roof (only the lower floors were visible)", "the whole tower, from further away"),
    "front": ("only the roof (the front was read from a photo)", "the top, from far enough to see the roofline"),
}
MAPPED = {"none": "colours and windows are a guess (the 3D shape is mapped)", "base": "the look of the upper floors (the 3D shape is mapped)",
          "front": "the look of the roof (the front was read from a photo, the 3D shape is mapped)"}
TALL_M, LIST_M = 60, 24


def rows():
    with open(os.path.join(HERE, "building-names.json"), encoding="utf8") as f:
        more = json.load(f)["names"]
    with open(os.path.join(HERE, "photo-sources.json"), encoding="utf8") as f:
        commons = json.load(f)["commons"]
    out, sure = {}, {}
    for slug, area in areas().items():
        path = os.path.join(MODELS, slug + ".buildings.json")
        if not os.path.exists(path):
            continue
        with open(path, encoding="utf8") as f:
            buildings = json.load(f)["buildings"]
        with open(os.path.join(MODELS, slug + ".json"), encoding="utf8") as f:
            origin = json.load(f)["origin"]
        for b in buildings:
            seen = b.get("seen")
            if b["h"] < LIST_M or not seen:
                continue
            n = len(b["p"]) // 2
            x, z = sum(b["p"][::2]) / n, sum(b["p"][1::2]) / n
            lat = origin["lat"] - z / 110540  # M_PER_DEG_LAT in build_district.py
            lng = origin["lng"] + x / (111320 * math.cos(math.radians(origin["lat"])))
            row = {"name": b.get("n") or more.get(b["id"]) or "", "area": area.strip(), "h": b["h"], "seen": seen, "mapped": bool(b.get("parts")), "lat": lat, "lng": lng, "id": b["id"],
                   "photos": "https://commons.wikimedia.org/wiki/Category:" + quote(commons[b["id"]].replace(" ", "_")) if b["id"] in commons else ""}
            # districts overlap a little: keep the copy with the best evidence
            rank = ("full", "sister", "front", "base", "none").index(seen)
            old = out.get(b["id"])
            if old is None or rank < old[0]:
                out[b["id"]] = (rank, row)
    for rank, row in out.values():
        sure[row["seen"]] = sure.get(row["seen"], 0) + 1
    return sorted((r for _, r in out.values() if r["seen"] in UNSURE), key=lambda r: -r["h"]), sure, len(out)


def main():
    unsure, count, total = rows()
    with open(os.path.join(DOCS, "not-sure.csv"), "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["No.", "Building", "Area", "Height (m)", "Not sure about", "Photo needed", "Latitude", "Longitude", "Map", "Free photos", "OpenStreetMap"])
        for i, r in enumerate(unsure, 1):
            what, need = UNSURE[r["seen"]]
            if r["mapped"]:
                what = MAPPED[r["seen"]]
            w.writerow([i, r["name"] or "(no name on the map)", r["area"], round(r["h"]), what, need, f"{r['lat']:.6f}", f"{r['lng']:.6f}",
                        f"https://www.google.com/maps/search/?api=1&query={r['lat']:.6f},{r['lng']:.6f}", r["photos"], f"https://www.openstreetmap.org/{r['id']}"])

    tall = [r for r in unsure if r["h"] >= TALL_M]
    lines = [
        "# Buildings whose design is not confirmed", "",
        f"Of the {total:,} buildings of {LIST_M} m and up in the model:", "",
        "| What the photos show | Buildings |", "|---|---|",
        f"| Front and roof | {count.get('full', 0)} |",
        f"| An identical tower next to it | {count.get('sister', 0)} |",
        f"| The front, not the roof | {count.get('front', 0)} |",
        f"| Only the lower floors | {count.get('base', 0)} |",
        f"| Nothing usable | {count.get('none', 0)} |", "",
        f"This page lists the unconfirmed ones of {TALL_M} m and up, tallest first. `not-sure.csv` has all of them.", "",
        "**A photo that settles a design** shows the whole building with its roofline, in daylight, taken from across the street or further. "
        "Name the file after the building (for example `discovery-primea.jpg`) and put it in the 3dpic repository. "
        "Where the last column has a link, Wikimedia Commons already has free photos of it: save one from there.", "",
    ]
    for seen, title in (("none", "Not sure about anything"), ("base", "Not sure about the upper floors and the roof"), ("front", "Not sure about the roof only")):
        part = [r for r in tall if r["seen"] == seen]
        named = [r for r in part if r["name"]]
        lines += [f"## {title}: {len(part)}", ""]
        if named:
            lines += ["| Building | Area | Height | Map | Free photos |", "|---|---|---|---|---|"]
            lines += [f"| {r['name'].replace('|', '/')} | {r['area']} | {r['h']:.0f} m | [open](https://www.google.com/maps/search/?api=1&query={r['lat']:.6f},{r['lng']:.6f}) | {'[Commons](' + r['photos'] + ')' if r['photos'] else ''} |" for r in named]
            lines.append("")
        nameless = [r for r in part if not r["name"]]
        if nameless:
            lines += [f"Without a name on the map ({len(nameless)}):", ""]
            lines += [", ".join(f"[{r['area']} {r['h']:.0f} m](https://www.google.com/maps/search/?api=1&query={r['lat']:.6f},{r['lng']:.6f})" for r in nameless), ""]
    lines += ["_Names, positions and heights © OpenStreetMap contributors (ODbL). Links open the map only; no Google imagery is used in the model._", ""]
    with open(os.path.join(DOCS, "not-sure.md"), "w", encoding="utf8") as f:
        f.write("\n".join(lines))
    print(f"{len(unsure)} of {total} buildings of {LIST_M} m and up not confirmed ({len(tall)} of {TALL_M} m and up): docs/buildings/not-sure.md, not-sure.csv", count)


if __name__ == "__main__":
    main()
