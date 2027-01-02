# Build a 3D Metro Manila district with Blender

Blender runs without a screen in your Codespace. `build_district.py` downloads one district from
OpenStreetMap (buildings, roads, flyovers, rail, rivers, parks, trees) and styles it:

- towers: their real mapped shapes (podium, tower, crown) where OpenStreetMap has them;
- condos: painted concrete with slab edges or balconies at every floor, podium and plant room;
- offices: glass curtain walls with mullions or fins, or ribbon windows between spandrel bands;
- houses: colored walls with gabled or hipped tin roofs;
- shophouses: a painted shopfront (red, green, yellow, teal or blue sign band, glass or roll-up shutters)
  under plain cream, grey or pink upper floors;
- roads: worn grey asphalt with patches and wheel tracks, white lane dashes, a double yellow centre line
  on big two-way roads, edge lines on avenues, zebra crossings at junctions, and concrete-slab side
  streets; plus flyovers (the Skyway, Kalayaan, the Pasig bridges) on pillars with crash barriers, ramping
  down where they land on a street. Short bridges over a creek stay at street level (counted as
  `street_bridges`);
- streets: sidewalks (pavers on avenues, plain concrete elsewhere) with raised kerbs, painted red on
  avenues and red, yellow or grey on side streets, yellow-black at corners; planted medians with a trimmed
  hedge on divided roads; green lamp posts on avenues, concrete utility poles with overhead wires on side
  streets;
- district street looks: Makati's avenues are asphalt; BGC's and MOA's are pale concrete in slabs with
  the same lane lines (a road's `surface` tag always wins). MOA's avenues and parks are lined with royal
  and coconut palms;
- open-air car parks (`amenity=parking`): stall-marked asphalt with the rows along the lot, about half
  full of parked cars (counted as `car_parks` and `parked_cars`; multi-storey car parks stay buildings);
- promenades (`highway=pedestrian`, e.g. Bonifacio High Street): paved from edge to edge with trees in
  planters down both sides; paved plazas; green bike lanes (`highway=cycleway`). A mall's indoor
  corridors, mapped the same way, are left out;
- building sites (`landuse=construction`): bare earth behind a painted hoarding; vacant lots
  (`brownfield`, `greenfield`) are earth going to grass (counted as `sites`). No tree is planted inside
  a building;
- open lots the map leaves blank (`ground_cover.py`): whatever is not a building, street, park or water
  is found on a 2 m grid and surfaced as paving, grass or bare earth, by what satellite pictures show
  there (`landcover/<district>.json`), with trees to match (counted as `open_lots`, `open_lots_m2` and
  `lot_trees`). Lots between closely spaced driveways, or along mapped parking aisles, become car parks
  with marked stalls;
- cemeteries: grass, paths, trees, and rows of small tombs and mausoleums (counted as `tombs`);
- rail: elevated guideways;
- flat roofs: stained concrete or worn red, green or blue waterproofing paint, a parapet rim, and stair
  housings, blue plastic or steel water tanks and aircon units (counted as `roof_items`);
- trees: slim sidewalk trees in soil pits, talisay (flat layered crown), narra (round dome), rain trees
  in parks (wide umbrella), and royal and coconut palms in parks and villages. The builder only picks
  their places, kinds and sizes; the website draws them (`components/studio/treeGeometry.ts`);
- creeks and esteros (Calatagan Creek, Estero de Tripa de Gallina): narrow walled channels with murky
  water and a concrete parapet where they pass under a street. Culverts and covered drains
  (`tunnel=culvert`, `covered=yes`) are left out, and so is any stretch under a road or a building; the
  Pasig is drawn from its water area;
- also parks.

The road, kerb and leaf colours were measured from 308 Mapillary street photos of Makati (CC BY-SA 4.0):
only the colours were taken, no photo is stored in the model or the repo.
- windows light up at dusk and night.

The script saves `public/models/<district>.glb` plus a `.json` file. When those exist, the website's
3D Studio shows them automatically, and each listed tower's
vacant floors glow on top of the building.

More files go with it. `<district>.scene.json` lists the trees and the road lanes: the website draws the
trees (leafy ones near the camera) and the moving traffic itself, so they are not in the `.glb`. Each road also has its sidewalk width (`s`) and whether a
planted median lies on its left (`m`), which is where the website puts people, parked cars and shop signs.
Towers without a photo reading get a typical condominium or office look (`typical_style`): a guess, not a record.
`<district>.lite.json` is a light version shown when another district, or **All**, is open; its low houses are
in `<district>.houses.json`, fetched only when the camera is near
(`python3 scripts/blender/lite.py` writes it again without Blender, e.g. after a change to `styles/`).

`<district>.streets.json` holds the named streets: name, other and former names, and their lines. After a change of
names in OpenStreetMap, renew only this file with `--streets-only`.

`building_index.py` collects the names of all districts into `public/geo/buildings.json` for the site's search
box (`build-districts.sh` runs it at the end); `building_names.py` finds names that OpenStreetMap does not
have on the building itself.

It also saves `public/models/<district>.buildings.json` (every building's name, type, height and
outline: hovering a building in the studio shows its name) and `docs/buildings/<district>.md`, a list of
every named building in the district, tallest first, with the skyscrapers on top.

The buildings follow their real footprints and heights from OpenStreetMap, styled by building type.

**Real tower shapes.** Many Makati towers are mapped as an outline (the podium) plus 3D *building parts*
(`building:part`): the tower itself, setbacks and crowns, each with its own height. The builder uses
them: PBCom Tower is its 241 m tower plus the 258 m crown, Discovery Primea its podium, tower and crown
pieces, BSA Tower's pyramid top and GT Tower's sloped crown come from the mapped `roof:shape`. The outline
stays as the podium where the parts leave it uncovered (counted as `buildings_with_parts` and
`parts_built` in the log). Mapped roof shapes (`skillion`, `pyramidal`, `dome`, `onion`) are also used on
plain outlines; the rest get a flat roof with a plant room, unless a photo shows their real top (below).

Where only the upper floors are mapped as a part ("from level 8 up", as on Mall of Asia's South Wing), the
outline is built underneath them (counted as `raised_parts`).

**Map download.** Buildings, parks and cemeteries mapped as *multipolygons* (Shell Residences, One E-com
Center, Manila South Cemetery) need the query to end in `out geom;`: `out tags geom;` silently drops
their outlines.

**Land cover.** `landcover/<district>.json` is a 10 m grid of paved / grass / trees / bare soil / water,
made by `scripts/landcover/bake_landcover.py` from six clear Sentinel-2 passes of March and April 2026
and ESA WorldCover 2021. The builder only reads the finished files. Contains modified Copernicus Sentinel
data 2026; ESA WorldCover is CC BY 4.0.

**Facade relief.** Towers get real 3D detail that catches light and shadow: slab edges at every floor on
condos (deeper with balconies), spandrel bands on ribbon-window offices, and aluminium mullions or deep
fins on glass curtain walls.

**Photo styles.** `styles/<district>.json` gives some buildings their real look: wall colour, glass
tint, window pattern (curtain wall, ribbon windows, punched windows, balconies, vertical fins, or `blank`
for windowless cladding), podium colour, and optionally a second colour: `accent` with `accent_as` set to
`pier` (a painted column up each long side), `strips` (four thin ones), `slot` (a dark recess), `block` (a coloured corner
block), `corners` (coloured glass bays), `edge` or `edges` (one painted end, or both), `checker` (blocks that change place every
five floors) or `bands` (every other floor). These were read by eye from street photos (Mapillary, CC BY-SA 4.0, and Wikimedia
Commons) in the Livezer0/3dpic repository and the photo finder (`docs/buildings/<district>-photo-finder.html`).
They cover 1069 buildings, keyed by OpenStreetMap id (`"way/123"`). Entries with a `photo` starting `metro_manila/` were read from, or checked against, the
December 2026 photo set in 3dpic; buildings hidden in their photo were left out. To restyle a
building, edit its entry; to add one, copy an entry and change the id. A tower without an entry takes its
colour from its OpenStreetMap `building:colour` tag when a mapper set one (counted as `osm_coloured` in the
log; blue or teal towers become glass); the rest keep the generic style. Only colours and patterns
are used: no photo goes into the model. The result still isn't a photo-exact copy; for that, use the
**Realistic** (Google) view.

**Tops and shapes.** A tower gets a special top only when a photo shows it; nothing is invented. In a style entry:

| Key | What it does |
|---|---|
| `crown` | `flat`, `plant` (default), `mast`, `cornice`, `mansard`, `pergola`, `frame`, `setback`, `slant`, `peaks`, `barrel`, `cradle` (a curved slatted frame), `canopy`, `blade`, `pyramid`, `spire` or `dome` |
| `crown_h`, `crown_color`, `crown_dir` | height (m), colour, and the compass side a slanted roof falls towards (or a `barrel` or `cradle` runs along) |
| `crown_trim` | colour of the painted rim of a `barrel` roof |
| `steps` | setbacks as `[scale, share of the height]`, e.g. `[[0.86, 0.8], [0.7, 0.9]]` |
| `mast` | length of a mast (m) |
| `cap_glass`, `cap_h`, `cap_color` | another glass for the last floors and how deep; a painted band round the last floor |
| `ends`, `end_color`, `end_gap` | walls without windows: `blank` for the short sides, or compass sides such as `n` or `w,n`; `end_gap` is the share left to a strip of windows |
| `h` | the main roof's height measured in a photo (m); replaces the map's height |
| `floors` | the number of floors, with `h`, where the map's count is wrong |
| `roof`, `podium_roof`, `plant_color` | paint on the main roof, on the podium's roof, and on the rooftop plant room |
| `helipad`, `tanks` | a helipad on the roof; big round water tanks |
| `podium_h` | the podium's height (m) |
| `stripes`, `band` | painted bands: `[colour, metres from one to the next, height]` up the whole tower; `[colour, height it starts at, its height]` for a single one |
| `towers` | several like towers that the map draws as one outline: `[count, share of its length each fills]` |
| `wide` | the wide or drone photos it was read from: names in `docs/photo-credits.csv` |
| `parts` | another look or `h` for single `building:part` shapes, by id |
| `finish` | `mirror` for glass in which a photo shows the towers around it: the site draws those reflections (`components/studio/mirrorGlass.ts`). For now one building per district |
| `belts`, `belt_color` | a thin line round the glass on every so many floors, and its colour |
| `front`, `rim`, `lights` | for a sloped glass fin, inside `parts`: the strips on its outer face from the high end down (`from`, `to`, and `color` or `glass`, `drop`), the metal edge along the slope, and the colour of light tubes along it (`light_strip*`, lit after dark) |
| `lattice` | an open steel pyramid on the roof: `[radius, height, mast, colour]` |
| `tower`, `podium_floors` | how much of the outline the tower fills (1 = all) and how many floors its podium has |
| `seen` | what the photos show: `full`, `front`, `sister`, `base` or `none` |

**Aerial photos.** One drone or rooftop photo covers dozens of buildings, roofs included. `photo_camera.py` works out
where the camera was, draws the building outlines over the photo so each tower can be matched to its lot, and measures
roof heights (its help text has the steps). Against 8 Makati towers whose height was already right it was within about
1 m. Never commit the photo itself. `photo_read.py` goes on from there: it lays all outlines on the photo's own edges to
refine the camera, then measures the colour of every roof it can see (`measured-roofs.json`) and cuts out the towers
that still need a design. Check a camera by drawing the site from it: outlines can seem to fit in the wrong place.

**Measured wall colours.** `measured-walls.json` holds the wall colour of tall buildings that show up in a wide photo but
too small to read their design. The colour replaces the generic one (`measured_walls` in the log); windows and roof stay a
guess, so these buildings still count as not confirmed. A style entry always wins.

**Buildings the map does not have yet.** `extra-buildings.json` adds shapes read from a photo, by district, and
`replaces` drops outdated ones. A `building:part` there can name its building in the tag `part_of`, so a tower can be shaped
piece by piece from photos (GT Tower International). Remove an entry once OpenStreetMap has the building.

**Outlines in the wrong place.** `moved-outlines.json` shifts a map outline by metres east and north, with the photo or
source that shows it. It is for neighbours of a corrected building; a building in `checked/` has its own `outline`.

**Heights the map lacks.** `measured-heights.json` corrects heights and floor counts by OpenStreetMap id: `h` (roof),
`top` (published, to the top), `min` (where a roof on top of other buildings starts), `floors`, and `src` (`satellite`,
`photo`, `floors` or `published`). `build_district.py` puts them into the map's tags before it builds. A height measured
in a photo (`h` in `styles/`) always wins, also in a neighbouring district that has the same building. Satellite heights
(Google Open Buildings 2.5D, CC BY 4.0) are rough and stop near 95 m. Use the median of the 2018, 2020 and 2022 layers:
in 16 Binondo and Makati buildings measured in drone photos the 2023 layer read about 14 m too high. Next to a much
taller tower take the lowest of the three. A tower on a wide low base needs two heights: the base here, the tower as a
`building:part` in `extra-buildings.json`.

**Which designs are confirmed.** `seen` goes into `<slug>.buildings.json`; the site shows it when you point at a tall
building. `python3 scripts/blender/unsure.py` lists every building that still needs a photo in
`docs/buildings/not-sure.md` (60 m and up) and `not-sure.csv` (24 m and up). After adding a photo: edit the entry in
`styles/`, set `seen`, and build the district again.

## Step 1: install Blender (once, about 3 minutes)

In the Codespace terminal, from the project folder:

```bash
bash scripts/blender/install-blender.sh
```

**Done when** the last lines show `Blender 4.2.x` and `Done.`

## Step 2: build a district (2 to 5 minutes each)

```bash
blender -b -P scripts/blender/build_district.py -- --district makati
```

**Done when** the output ends with a line like:
`[manila3d] wrote …/public/models/makati.glb (25.3 MB) in 140s`

The other districts are built the same way:

```bash
blender -b -P scripts/blender/build_district.py -- --district bgc
```

```bash
blender -b -P scripts/blender/build_district.py -- --district pasay-moa
```

Every Metro Manila city has a district: also `ortigas`, `quezon-city`, `cubao`, `malate`, `binondo`, `alabang`,
`mandaluyong`, `san-juan`, `pasig`, `marikina`, `caloocan`, `malabon`, `navotas`, `valenzuela`, `paranaque`,
`las-pinas` and `pateros`. They are already built; to build all of these again in one go (the script retries when
a map server is busy):

```bash
bash scripts/blender/build-districts.sh
```

**Done when** the last line says `ALL DONE`. If it says `NOT BUILT`, run the command it prints a few minutes
later. A district that has not been built yet still opens on the site, with the plain OpenStreetMap city.

## Step 3: look at it

Run `npm run dev`. In the site, open **3D Studio** and choose the district (e.g. **Makati**).

**Done when** you see the styled city, and hovering a tower shows its name. Buildings without a name in
OpenStreetMap show their type instead (for example "Condominium · ~24 floors"). Use the sun and moon buttons to check that windows light up at
night.

## Step 4: put it on the live site

```bash
git add public/models docs/buildings && git commit -m "Add Makati 3D district" && git push
```

## Options

| Option | What it does |
| --- | --- |
| `--bbox S,W,N,E --name ortigas` | Build any other area, e.g. `--bbox 14.578,121.052,14.592,121.066 --name ortigas`. The site only shows the twenty preset districts. |
| `--input file.json` | Use saved Overpass JSON instead of downloading. |
| `--overpass URL` | Try this Overpass server first. |
| `--no-draco` | Skip compression (bigger file). |
| `--streets-only` | Only renew `<district>.streets.json`, the street names. The model stays as it is. |
| `--styles file.json` | Use this facade-style file instead of `styles/<district>.json`. |

The download is cached in `.cache/blender/<district>.v3.osm.json` (the number goes up when the script
starts downloading more kinds of map data, so the next build fetches fresh data by itself; if the
download fails it falls back to the older cache). Delete the file to fetch fresh map data.

## If something goes wrong

- **`Could not download OpenStreetMap data`**: the script already tried 7 free Overpass servers 3 times.
  Wait a few minutes and run it again, or add a server you know works with `--overpass URL`, or download
  the data yourself (see `scripts/osm/README.md`) and pass `--input file.json`.
- **`No module named 'numpy'`**: this is the Ubuntu `apt` version of Blender. Use the installer in Step 1
  instead, or run `sudo apt install python3-numpy`.
- **`Draco compression unavailable`**: that is fine; the file is just bigger.
- **File size**: textures are saved as JPEG (quality 85). With PNG, the photo styles made the
  Makati file about 20 MB; with JPEG it is roughly 7 MB.
- **The site still shows the plain model**: check that `public/models/makati.json` exists, then hard-refresh
  the browser.

**The bay and the edges.** Where a district reaches Manila Bay (Malate, Pasay MOA), the ground stops at the
coastline in `public/geo/metro-manila.json` behind a low seawall, and the site draws the water. Roads,
railways and creeks are cut 120 m past the district's edge.

**People and vehicles in the streets.** They are not part of a district: `street/build_people.py` and
`street/build_vehicles.py` write them once for all areas to `public/models/street/`. They are made up and carry
no real brands. The bodies come from [MakeHuman](https://github.com/makehumancommunity/makehuman) (its data is
CC0); clone it and point `MAKEHUMAN_DATA` at its `makehuman/data` folder. Both need Python with `bpy`, `numpy`,
`pycairo` and `pillow`. Afterwards pack both files once with `street/compress.mjs` (its first lines say how).

Map data © OpenStreetMap contributors (ODbL). The site credits it in the 3D Studio corner.
