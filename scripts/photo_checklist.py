"""Photo checklist for a Blender district: every building, tallest first, with links to find street photos.

    python3 scripts/photo_checklist.py makati

Reads public/models/<district>.buildings.json and scripts/blender/styles/<district>.json and writes
docs/buildings/<district>-photo-checklist.txt (named buildings), <district>-all-buildings.csv (all) and
<district>-photo-finder.html (finds free Wikimedia Commons photos of each named building, in a browser).
Codes (T001, L001, U00001) follow the current model, so they can change after a rebuild; the OSM id stays.
"""
import csv
import json
import math
import re
import sys

D = sys.argv[1] if len(sys.argv) > 1 else "makati"
TITLE = {"bgc": "BGC", "pasay-moa": "PASAY MOA"}.get(D, D.replace("-", " ").upper())
LAT0, LON0 = 14.5547, 121.0244
MLAT, MLNG = 110540.0, 111320.0 * math.cos(math.radians(LAT0))
bs = json.load(open(f'public/models/{D}.buildings.json'))['buildings']
try:
    styled = json.load(open(f'scripts/blender/styles/{D}.json'))['buildings']
except FileNotFoundError:
    styled = {}
JUNK = ('common area', 'jeepney stand', 'lotto')
def floors(b):
    est = max(1, round(b['h'] / 3.2))
    l = b.get('l')
    return (str(l), False) if l and l >= est * 0.6 else (f"~{est}", True)
rows = []
for b in bs:
    n = (b.get('n') or '').strip()
    named = bool(n) and re.search(r'[A-Za-z]{2}', n) is not None and n.lower() not in JUNK
    p = b['p']; xs, zs = p[0::2], p[1::2]
    x, z = sum(xs) / len(xs), sum(zs) / len(zs)
    rows.append(dict(n=n if named else '', raw=n, h=b['h'], id=b['id'], k=b.get('k') or '', f=floors(b)[0],
                     lat=LAT0 + (-z) / MLAT, lon=LON0 + x / MLNG, done=b['id'] in styled))
rows.sort(key=lambda r: (-r['h'], r['n']))
# one entry per name (a few towers are split into several outlines in OpenStreetMap)
seen, named, unnamed = set(), [], []
for r in rows:
    if r['n']:
        if r['n'].lower() in seen: continue
        seen.add(r['n'].lower()); named.append(r)
    else:
        unnamed.append(r)
towers = [r for r in named if r['h'] >= 24]
low = [r for r in named if r['h'] < 24]
for i, r in enumerate(towers): r['code'] = f"T{i + 1:03d}"
for i, r in enumerate(low): r['code'] = f"L{i + 1:03d}"
for i, r in enumerate(unnamed): r['code'] = f"U{i + 1:05d}"
osm = lambda r: f"https://www.openstreetmap.org/{r['id']}"
mly = lambda r: f"https://www.mapillary.com/app/?lat={r['lat']:.6f}&lng={r['lon']:.6f}&z=18"
kind = lambda r: f" · {r['k']}" if r['k'] not in ('', 'yes') else ''
def entry(r):
    return (f"[{'x' if r['done'] else ' '}] {r['code']}  {r['n']}{'   (has photo style)' if r['done'] else ''}\n"
            f"        {round(r['h'])} m, {r['f']} floors{kind(r)}   id: {r['id']}\n"
            f"        Where: {osm(r)}\n"
            f"        Street photos: {mly(r)}\n")
nd = sum(1 for r in towers if r['done']) + sum(1 for r in low if r['done'])
out = [f"""{TITLE} BUILDINGS: PHOTO CHECKLIST
=================================
All {len(bs)} buildings in the {TITLE.title() if D != 'bgc' else 'BGC'} model. {len(named)} have a name ({len(towers)} towers of 24 m and up,
{len(low)} smaller ones) and are listed below, tallest first. {nd} of them already have a photo style
from the Livezer0/3dpic photos: they are ticked [x], and a better photo of them is still welcome.
The {len(unnamed)} buildings without a name are in {D}-all-buildings.csv (same folder), with
the same links, tallest first.

EASIEST WAY: THE PHOTO FINDER
- Open {D}-photo-finder.html (same folder) in your browser and press "Find photos". It finds free
  Wikimedia Commons photos of each building, checked against the building's map position, and
  saves them as a zip with each photo's licence and author. Upload that zip to Claude.
- For street photos, run  python3 scripts/find_street_photos.py {D}  in the Codespace (needs a free
  Mapillary token in MAPILLARY_TOKEN). It keeps only photos with a clear line of sight to the
  building, checked against every building outline, and writes street_photos/{D}_street_photos.zip.

WHAT MAKES A GOOD PHOTO
- The whole front of the building, in daylight, taken from across the street.
- If you can, a second photo of the ground floor (shopfront, lobby, podium colour).
- Your own photos, Mapillary or Wikimedia Commons. Please don't use Google Street View or
  Google Earth screenshots: Google's terms don't allow building models from them.

HOW TO NAME THE FILES
- Start the file name with the building's code, e.g.  T001 Stratford.jpg  or  T001b.jpg
  (unnamed buildings: their U code from the CSV, e.g.  U00042.jpg).
- Put them in your 3dpic repo (a new folder, e.g. manual/), then tell Claude.

LINKS ON EACH ENTRY
- "Where" opens the building outline on OpenStreetMap.
- "Street photos" opens Mapillary at the building (free street-level photos).


PART 1: TOWERS, 24 M AND TALLER ({len(towers)}; {sum(1 for r in towers if not r['done'])} still need a photo)
{'-' * 60}
"""]
out += [entry(r) for r in towers]
out.append(f"\nPART 2: SMALLER NAMED BUILDINGS ({len(low)}; {sum(1 for r in low if not r['done'])} still need a photo)\n{'-' * 60}\n")
out += [entry(r) for r in low]
out.append(f"\nMap data (c) OpenStreetMap contributors. Generated by scripts/photo_checklist.py from public/models/{D}.buildings.json.\n")
open(f'docs/buildings/{D}-photo-checklist.txt', 'w', newline='\r\n').write("".join(out))
with open(f'docs/buildings/{D}-all-buildings.csv', 'w', newline='', encoding='utf-8-sig') as f:
    w = csv.writer(f)
    w.writerow(['code', 'name', 'has_photo_style', 'height_m', 'floors', 'type', 'osm_id', 'lat', 'lon', 'openstreetmap', 'mapillary_street_photos'])
    for r in towers + low + unnamed:
        w.writerow([r['code'], r['n'], 'yes' if r['done'] else '', round(r['h']), r['f'], r['k'] if r['k'] != 'yes' else '', r['id'], f"{r['lat']:.6f}", f"{r['lon']:.6f}", osm(r), mly(r)])
# Photo finder page: the template with every named building filled in (open it in a browser).
finder = [dict(c=r['code'], n=r['n'], id=r['id'], h=round(r['h']), lat=round(r['lat'], 6), lon=round(r['lon'], 6), s=int(r['done']))
          for r in towers + low]
page = open('scripts/photo_finder_template.html', encoding='utf-8').read()
page = page.replace('__TITLE__', TITLE.title() if D != 'bgc' else 'BGC').replace('__DISTRICT__', D)
page = page.replace('/*BUILDINGS*/[]', json.dumps(finder, ensure_ascii=False, separators=(',', ':')).replace('</', '<\\/'))
open(f'docs/buildings/{D}-photo-finder.html', 'w', encoding='utf-8').write(page)
print(len(bs), 'buildings;', len(towers), 'towers,', len(low), 'low named,', len(unnamed), 'unnamed;', nd, 'styled')
