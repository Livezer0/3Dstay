# Map data without the Overpass servers

`build_district.py` normally downloads each district from the free Overpass servers. They are often busy. This
folder gets the same data from an OpenStreetMap file instead, for every district at once.

1. Install the reader once: `pip install osmium`
2. Download the Philippines (about 600 MB, renewed daily):
   `curl -L -o .cache/philippines.osm.pbf https://download.geofabrik.de/asia/philippines-latest.osm.pbf`
3. Cut out the districts: `python3 scripts/osm/extract_districts.py .cache/philippines.osm.pbf .cache/osm`
   (add names at the end for only some, e.g. `marikina pasig`)
4. Build from a file:
   `blender -b -P scripts/blender/build_district.py -- --district marikina --input .cache/osm/marikina.json`
5. Renew its picture for the All view: `node scripts/surroundings/plan_pictures.mjs marikina`

6. Renew the houses just outside it: `python3 scripts/osm/neighbours.py .cache/philippines.osm.pbf marikina`
   (also after changing a district's edges, for that district and those next to it; needs `pip install numpy`)

**Done when** step 3 prints one line per district and step 4 ends with `wrote ...glb`.

The eleven districts added on 22 December 2026, and Pasay MOA, were built this way from OpenStreetMap's own
world file of 17 December 2026 (`s3://osm-pds/planet-latest.osm.pbf`). Data © OpenStreetMap contributors, ODbL.

## Street details

    python3 scripts/osm/street_details.py metro-manila.osm.pbf            # every district, about 20 seconds

Writes `public/models/<district>.details.json` (traffic lights, arrows, bike lanes, lamps, railings; see `docs/street-photos.md`).
