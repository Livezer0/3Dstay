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
- Terrain Tiles on AWS (terrarium): SRTM and other public elevation data.

The studio shows these credits in its corner.
