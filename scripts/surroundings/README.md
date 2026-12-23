# Metro Manila surroundings

`bake_surroundings.py` writes `public/geo/metro-manila.json`, which the 3D Studio draws around every area
(Clean and Detailed looks):

- Manila Bay and Laguna de Bay, with moving ripples that mirror the sky;
- the Pasig, Marikina and San Juan rivers, creeks and canals, and large ponds;
- the land out to 50 km, with its real height (Bataan, the Sierra Madre foothills, Makiling) and its
  land cover: city roofs where the land is built up, green where it is farmland or forest;
- the skyline around the district: about 2,000 buildings 28 m and taller (BGC, Ortigas, Manila, Pasay);
- the land seen from above: `public/geo/metro-manila.webp`, a satellite picture (36 x 36 km) laid over the
  terrain, with street lights at night;
- light versions of the other districts (`LiteDistricts.tsx`): their real buildings as plain blocks on a
  picture of the district from above. The **All** area shows all nine this way;
- just outside the open district, filler houses and trees coloured by the satellite picture (`Outskirts.tsx`);
- in the app: a sky with drifting clouds (`SkyDome.tsx`), haze that fades the distance into it, and stars.

The district models and the OSM city still draw everything close by; the surroundings leave that zone out.
Everything stands on the real ground (`public/geo/elevation.bin`, metres above mean sea level). The district
models are built on flat ground; the site lays them over the hills when it loads them
(`components/studio/ground.ts`): streets and lots follow the slope, buildings stay upright, bridges stay level.

## Rebuild the data (only needed to refresh it)

```bash
pip install shapely pyarrow numpy
```

```bash
python3 scripts/surroundings/bake_surroundings.py
```

The first run reads only the parts of the Overture Maps
files that cover Metro Manila (several minutes for the buildings). Everything is cached in
`.cache/surroundings/`; delete that folder to download fresh data.

Then the ground, which also puts the heights of the hills back into `metro-manila.json` (about half a
minute; `scripts/osm/README.md` says where to get the `.osm.pbf`):

```bash
pip install numpy scipy rasterio shapely osmium requests
```

```bash
python3 scripts/surroundings/bake_elevation.py --osm metro-manila.osm.pbf
python3 scripts/surroundings/area_elevation.py   # height of each area, shown on the site
```

The satellite picture (about half a minute, no key needed; change `SCENES` to use newer passes):

```bash
pip install rasterio numpy pillow
```

```bash
python3 scripts/surroundings/bake_satellite.py
```

The pictures of the districts from above, `public/geo/plan/<slug>.webp`. They only need refreshing when a
rebuilt district's streets or roofs look clearly different:

```bash
npm i --no-save playwright && npx playwright install chromium
```

```bash
node scripts/surroundings/plan_pictures.mjs
```

## Sources and credits

- Overture Maps Foundation (release 2026-12-16): land, water and buildings from OpenStreetMap
  contributors (ODbL) and other open data; land cover from ESA WorldCover (CC BY 4.0).
- Satellite picture: contains modified Copernicus Sentinel data 2026.
- Copernicus DEM GLO-30 (© DLR e.V. and © Airbus Defence and Space GmbH, provided under COPERNICUS by the European Union and ESA): ground heights.

The studio shows these credits in its corner.
