# Manila3D Stays — Claude rules

@AGENTS.md

## Stack (hard rules)
- Next.js App Router, TypeScript `strict` mode. Never use `any` (use `unknown` + narrowing).
- Tailwind CSS for all styling.
- Mapbox GL JS (`mapbox-gl`) with style `mapbox://styles/mapbox/standard`.
- Map provider order: Google Maps photorealistic 3D (`maps3d`, `components/map/GoogleStayMap.tsx`) when `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` is set; on any load/key failure fall back to Mapbox, then to the offline `FallbackMap`.
- 3D Studio (default view): three.js via `@react-three/fiber` + `@react-three/drei` in `components/studio/`, buildings/roads from OpenStreetMap through `/api/city/[area]` (cached in `.cache/`). With a Google key a "Realistic" toggle is offered: Google Photorealistic 3D Tiles via `3d-tiles-renderer` (`components/studio/GoogleTiles.tsx`, Draco decoder self-hosted in `public/draco/`), falling back to the detailed city on any tile error. Keep OSM and Google attributions visible.
- Blender districts: `scripts/blender/build_district.py` (headless Blender, see its README) writes `public/models/<slug>.glb` + `.json` + `.buildings.json` (hover names) + `.scene.json` (trees and traffic lanes, drawn by the site) + `.lite.json` (light version for the other areas and All; its low houses in `.houses.json` and the sharp `geo/plan/` picture are fetched only near the camera: the first load must stay under 5 MB) and `docs/buildings/<slug>.md` (named-building list); per-building facade styles read from street photos live in `scripts/blender/styles/<slug>.json` (keyed `way/<id>`; `crown`, `steps` etc. shape the top and only when a photo shows it, never invent one; `h` is a roof height measured in an aerial photo with `photo_camera.py`; buildings missing from OSM go in `scripts/blender/extra-buildings.json`; heights and floor counts OSM lacks go in `scripts/blender/measured-heights.json`, where a photo's `h` wins; satellite heights there are the median of the 2018, 2020 and 2022 layers of Google Open Buildings 2.5D, as the 2023 layer reads about 14 m too high between other buildings; `seen` says how sure the design is and feeds `docs/buildings/not-sure.md` through `unsure.py`); blank lots are surfaced by `ground_cover.py` from `scripts/blender/landcover/<slug>.json` (materials `ground_*`). Material names matter: `DistrictModel.tsx` picks shaders by them (`facade*` glass, `road_*` wear, `water*`, `tree_*`); when present, the studio renders it (`components/studio/DistrictModel.tsx`) instead of the procedural OSM city, and listed towers switch to overlay bands. Photo readings live in `styles/<slug>.json` (credits: `docs/photo-credits.csv`); `measured-walls.json` only gives wall colours and never makes a building "confirmed".
- Glass: all facades mirror the city through `components/studio/mirrorGlass.ts` (one cube picture per open district, taken again when the light changes: from the building with `"finish": "mirror"`, `facade_mirror*`, else from the tallest). `glass.ts` also lights rooms one by one after dark and puts the street light on the lower floors (`street` attribute, set in `DistrictModel.tsx`). `light_strip*` materials glow after dark.
- The aim is that a screenshot passes for a photo (Hilton). Judge changes from the same viewpoint as a real photo (`photo_camera.py solve` gives it, `photo_read.py` refines it and reads heights and roof colours), at day, dusk and night. A camera is only right when a render from it lines up with the photo.
- `scripts/blender/shapes/<slug>.json` (podium, tower and setbacks of everything of 24 m and up) is written by each build and read by `lite.py`, so the far version of a tower has its real shape; keep it in git. Roof colours come from drone photos: `measured-roofs.json` (one roof each) and the shared palette `components/studio/roofColours.ts` for the rest.
- Houses round the open district (`Outskirts.tsx`) are the map's real ones as plain boxes: `public/geo/around/<slug>.bin`, written by `scripts/osm/neighbours.py`. Made-up blocks only fill places the map has no houses for.
- What the site draws itself: `Trees.tsx` (instanced, leafy near the camera), `Traffic.tsx`, `SkyDome.tsx`, water and street wear (`surfaces.ts`), all fed by the shared uniforms in `atmosphere.ts` (set from the hour). Around the open area: `Surroundings.tsx` (terrain, bay, rivers, satellite picture), `LiteDistricts.tsx`, `Outskirts.tsx`. Area "All" shows only these, with a clickable label per district (`metroView.ts` frames them all; where districts overlap, the first in `AREAS` draws the buildings).
- Made up by the site, not a record of the real place (never real brands or names on signs): roof equipment (`RoofLife.tsx`; roofs read from a photo, `seen: full`, only get small units), people, parked vehicles, shop signs and billboards (`StreetLife.tsx`, `signs.ts`, `people.ts`, `vehicles.ts`), and the look of towers without a photo (`typical_style` in `build_district.py`, `guess`, material suffix `g`; it never makes a building "confirmed"). They are drawn near the camera only (`nearInstances.ts`) and left out on weak graphics cards.
- Street level: people and vehicles near the camera are models built by `scripts/blender/street/` (`build_people.py` from MakeHuman's CC0 body, `build_vehicles.py`; run `compress.mjs` once after each) into `public/models/street/`, about 660 KB, fetched by `streetModels.ts` only when the camera comes near a street, so they never count for the first load. `closeVehicles.ts` draws vehicles within 130 m, `vehicles.ts` the simple shapes farther off (keep the sizes of both the same: `VEHICLE_SIZE`); `streetShadows.ts` works out their shadows on the ground. Clothes and paint colours are picked per instance. People keep off buildings that stand on the sidewalk (`roomBeside` in `StreetLife.tsx`).
- Shop windows (`shopRoom` in `glass.ts`) show a made-up room that shifts as one walks past. `lampSeen` in `atmosphere.ts` dims the street lamps and takes out their orange for a camera down in the street; from the air they stay as they are.
- Walls: `glass.ts` reads the `wall` attribute (height over the street, one random number per building; set in `DistrictModel.tsx`) for rain stains, blinds and ground-floor shops. Towers outside the open district get their facade from `farTower.ts`. `AutoExposure.tsx` opens the picture up in shaded streets; AO radius follows the camera's height (`Effects.tsx`).
- Roads in `<slug>.scene.json` carry `s` (sidewalk width, dm) and `m` (planted median on the left: nobody walks there); bushes are trees of kind 6 (`shrub`).
- Ground: `public/geo/elevation.bin` (metres above mean sea level, `lib/elevation.ts`). `lib/area-elevation.json` holds the typical height of each area, shown on the site (`scripts/surroundings/area_elevation.py`, run it after a new grid or a new area). `components/studio/ground.ts` drapes the flat district models over it; the scene's y = 0 is the ground at the middle of the open district (`datum`), so anything placed at a point must add the ground height there (`terrain.at`).
- Building search: `public/geo/buildings.json` (`scripts/blender/building_index.py`), `lib/buildings.ts`, `components/ui/BuildingSearch.tsx`. A host can list in any named building: the server looks the id up in that file and adds the tower (`osm-way-<id>`) through the `add_tower` database function. Never take a building's name or coordinates from the client.
- A new area needs: `AREAS` (`lib/types.ts`), `AREA_CENTER` (`lib/city.ts`), `DISTRICT_SLUG`, `PRICE_PER_SQM`, both area checks in `supabase/schema.sql`, `DISTRICTS` in `build_district.py` and `bake_landcover.py`, then land cover, build, plan picture, `building_index.py` and `scripts/osm/neighbours.py`. Map data without Overpass: `scripts/osm/`.
- Demo towers must be real buildings standing under their pin; keep `data/mock-stays.ts`, `schema.sql` and `seed-demo.sql` the same.
- An opening area is never blank: its light version stands in (`standIn`, `CityStudio.tsx`) until the detailed model is placed, with `ModelStatus.tsx` saying how far it is and offering another try. `DistrictModel.tsx` keeps two models and frees older ones (`keepFew`).
- Heights button: `heightColours.ts` is a post-processing effect that tints each pixel by the ground's height at its place (from depth and `elevation.bin`); its `HEIGHT_STOPS` also draw `HeightLegend.tsx`. Not over Google's tiles.
- Area names in All (`LabelProjector` in `CityStudio.tsx`, `labelLayout.ts`) take the free spot nearest to their place, clear of each other and of every element marked `data-keep-clear`: mark any new bar, button or panel that lies over the 3D view. Phones leave out the metres next to the names.
- 3D Studio always shows the detailed city (textured model / glass towers with cutaway; orange `ACCENT` for selection), without look buttons. "Realistic" (Google tiles) is a toggle that only shows with a Google key.
- The home page never says "Demo data" to visitors: `isDemoNoticeOn()` in `lib/env.ts` shows it only with `SHOW_DEMO_NOTICE=1` on the server. The demo listings themselves stay.
- Time of day: one hour value (`TimeBar` slider, 5:00–21:00, with play) drives the sun's path, colour, sky, haze, lit windows and Google-tile tint through `components/studio/timeOfDay.ts`; post-processing (AO, bloom, ACES tone mapping) lives in `components/studio/Effects.tsx`. Keep the sun well above the ambient fill, or shadows wash out and the city looks like flat blocks.
- Supabase via `@supabase/supabase-js` + `@supabase/ssr`. When Supabase env keys are missing or placeholders, the app falls back to `data/mock-stays.ts` (in-memory store) so it runs immediately.

## Commands
- `npm run dev` — dev server
- `npm run build` — production typecheck & build (must pass with zero errors)
- `npm run lint` — linting

## SSR safety
- Import `mapbox-gl` / `three` / load Google Maps and create map or 3D scene instances ONLY inside `"use client"` components, loaded via `next/dynamic` with `ssr: false`. SSR must never reference `window`.

## Default map camera
- center `[121.0244, 14.5547]` (Makati/BGC), zoom `15.2`, pitch `60`, bearing `-20`.

## Mobile-first UI
- Tower/unit details: collapsible right-hand drawer on desktop (`md:` and up), smooth draggable bottom sheet on mobile.

## iCal sync invariants
- Parse `VEVENT` blocks strictly by `UID` (never match/dedupe by date range).
- `DTEND` is exclusive: it is the checkout morning, not a blocked night.
- Export ONLY native platform bookings and manual host blocks. Never re-export `airbnb_ical` imported events.

## Payout state machine
- `pending_payment` -> `paid_held_in_escrow` -> `checked_in` -> `payout_released` (24h after check-in) or `disputed`.
- All transitions go through `lib/payout.ts`; never set `payment_status` directly elsewhere.
