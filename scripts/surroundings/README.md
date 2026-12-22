# Metro Manila surroundings

`bake_surroundings.py` writes `public/geo/metro-manila.json`, which the 3D Studio draws around every area
(Clean and Detailed looks):

- Manila Bay and Laguna de Bay, with moving ripples;
- the Pasig, Marikina and San Juan rivers, creeks and canals, and large ponds;
- the land out to 50 km, with its real height (Bataan, the Sierra Madre foothills, Makiling) and its
  land cover: city roofs where the land is built up, green where it is farmland or forest;
- the skyline around the district: about 2,000 buildings 28 m and taller (BGC, Ortigas, Manila, Pasay);
- in the app: haze that fades the distance into the sky, a cloud layer, and stars at night.

The district models and the OSM city still draw everything close by; the surroundings leave that zone out.
Hills are flattened under the district being shown and rise to full height 4 km away (`Surroundings.tsx`),
because the district models stand on flat ground.

## Rebuild the data (only needed to refresh it)

```bash
pip install shapely pyarrow requests numpy pillow
```

```bash
python3 scripts/surroundings/bake_surroundings.py
```

The first run downloads about 20 small elevation tiles and reads only the parts of the Overture Maps
files that cover Metro Manila (several minutes for the buildings). Everything is cached in
`.cache/surroundings/`; delete that folder to download fresh data.

## Sources and credits

- Overture Maps Foundation (release 2026-12-16): land, water and buildings from OpenStreetMap
  contributors (ODbL) and other open data; land cover from ESA WorldCover (CC BY 4.0).
- Terrain Tiles on AWS (terrarium): SRTM and other public elevation data.

The studio shows these credits in its corner.
