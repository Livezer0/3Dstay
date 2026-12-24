# Manila3D Stays — Claude rules

@AGENTS.md

## Stack (hard rules)
- Next.js App Router, TypeScript `strict` mode. Never use `any` (use `unknown` + narrowing).
- Tailwind CSS for all styling.
- Mapbox GL JS (`mapbox-gl`) with style `mapbox://styles/mapbox/standard`.
- Map provider order: Google Maps photorealistic 3D (`maps3d`, `components/map/GoogleStayMap.tsx`) when `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` is set; on any load/key failure fall back to Mapbox, then to the offline `FallbackMap`.
- 3D Studio (default view): three.js via `@react-three/fiber` + `@react-three/drei` in `components/studio/`, buildings/roads from OpenStreetMap through `/api/city/[area]` (cached in `.cache/`). With a Google key a "Realistic" look is offered: Google Photorealistic 3D Tiles via `3d-tiles-renderer` (`components/studio/GoogleTiles.tsx`, Draco decoder self-hosted in `public/draco/`), falling back to the Clean look on any tile error. Keep OSM and Google attributions visible.
- Blender districts: `scripts/blender/build_district.py` (headless Blender, see its README) writes `public/models/<slug>.glb` + `.json` + `.buildings.json` (hover names) + `.scene.json` (trees and traffic lanes, drawn by the site) + `.lite.json` (light version for the other areas and All; its low houses in `.houses.json` and the sharp `geo/plan/` picture are fetched only near the camera: the first load must stay under 5 MB) and `docs/buildings/<slug>.md` (named-building list); per-building facade styles read from street photos live in `scripts/blender/styles/<slug>.json` (keyed `way/<id>`; `crown`, `steps` etc. shape the top and only when a photo shows it, never invent one; `h` is a roof height measured in an aerial photo with `photo_camera.py`; buildings missing from OSM go in `scripts/blender/extra-buildings.json`; `seen` says how sure the design is and feeds `docs/buildings/not-sure.md` through `unsure.py`); blank lots are surfaced by `ground_cover.py` from `scripts/blender/landcover/<slug>.json` (materials `ground_*`). Material names matter: `facade_condo*`/`facade_office*` turn to clay in the Clean look, everything else (sidewalks, kerbs, poles, shopfronts) to the low tone; when present, the studio's Clean (clay palette) and Detailed (textured) looks render it (`components/studio/DistrictModel.tsx`) instead of the procedural OSM city, and listed towers switch to overlay bands. Photo readings live in `styles/<slug>.json` (credits: `docs/photo-credits.csv`); `measured-walls.json` only gives wall colours and never makes a building "confirmed".
- What the site draws itself: `Trees.tsx` (instanced, leafy near the camera), `Traffic.tsx`, `SkyDome.tsx`, water and street wear (`surfaces.ts`), all fed by the shared uniforms in `atmosphere.ts` (set from the hour). Around the open area: `Surroundings.tsx` (terrain, bay, rivers, satellite picture), `LiteDistricts.tsx`, `Outskirts.tsx`. Area "All" shows only these, with a clickable label per district (`metroView.ts` frames them all; where districts overlap, the first in `AREAS` draws the buildings).
- Ground: `public/geo/elevation.bin` (metres above mean sea level, `lib/elevation.ts`). `lib/area-elevation.json` holds the typical height of each area, shown on the site (`scripts/surroundings/area_elevation.py`, run it after a new grid or a new area). `components/studio/ground.ts` drapes the flat district models over it; the scene's y = 0 is the ground at the middle of the open district (`datum`), so anything placed at a point must add the ground height there (`terrain.at`).
- Building search: `public/geo/buildings.json` (`scripts/blender/building_index.py`), `lib/buildings.ts`, `components/ui/BuildingSearch.tsx`. A host can list in any named building: the server looks the id up in that file and adds the tower (`osm-way-<id>`) through the `add_tower` database function. Never take a building's name or coordinates from the client.
- A new area needs: `AREAS` (`lib/types.ts`), `AREA_CENTER` (`lib/city.ts`), `DISTRICT_SLUG`, `PRICE_PER_SQM`, both area checks in `supabase/schema.sql`, `DISTRICTS` in `build_district.py` and `bake_landcover.py`, then land cover, build, plan picture and `building_index.py`. Map data without Overpass: `scripts/osm/`.
- Demo towers must be real buildings standing under their pin; keep `data/mock-stays.ts`, `schema.sql` and `seed-demo.sql` the same.
- An opening area is never blank: its light version stands in (`standIn`, `CityStudio.tsx`) until the detailed model is placed, with `ModelStatus.tsx` saying how far it is and offering another try. `DistrictModel.tsx` keeps two models and frees older ones (`keepFew`).
- Heights button: `heightColours.ts` is a post-processing effect that tints each pixel by the ground's height at its place (from depth and `elevation.bin`); its `HEIGHT_STOPS` also draw `HeightLegend.tsx`. Works in Clean and Detailed, not over Google's tiles.
- 3D Studio looks: Clean (default; cream clay towers, dark ground, orange `ACCENT` for selection and floor rings), Detailed (textured model / glass towers with cutaway), Realistic (Google tiles, only with a key).
- Time of day: one hour value (`TimeBar` slider, 5:00–21:00, with play) drives the sun's path, colour, sky, haze, lit windows and Google-tile tint through `components/studio/timeOfDay.ts`; post-processing (AO, bloom, ACES tone mapping) lives in `components/studio/Effects.tsx`. Keep the sun well above the ambient fill, or shadows wash out and the city looks like flat blocks.
- Supabase via `@supabase/supabase-js` + `@supabase/ssr`. When Supabase env keys are missing or placeholders, the app falls back to `data/mock-stays.ts` (in-memory store) so it runs immediately.
- Database rules: `units.airbnb_ical_url`/`sync_error`/`unit_number` and `bookings.access_token` are not readable with the public key, so never `select("*")` on those tables: use `UNIT_COLUMNS`, `my_units()` and `my_bookings()`; guests who paid get the unit number from `guest_unit_numbers()`. A new public unit column goes in both the grant in `supabase/schema.sql` and `UNIT_COLUMNS` (`lib/repo/supabase.ts`). Bookings are written only by the database functions. After changing `schema.sql`, run `supabase/check-security.sql`: every row must say PASS.

## Commands
- `npm run dev` — dev server
- `npm run build` — production typecheck & build (must pass with zero errors)
- `npm run lint` — linting
- `npm test` — booking, sync, payout and payment tests (`tests/`, Vitest, no keys needed)
- `.github/workflows/checks.yml` runs all of these and `supabase/run-checks.sh` (schema twice + `check-security.sql` on an empty local Supabase) on every push.

## SSR safety
- Import `mapbox-gl` / `three` / load Google Maps and create map or 3D scene instances ONLY inside `"use client"` components, loaded via `next/dynamic` with `ssr: false`. SSR must never reference `window`.

## Default map camera
- center `[121.0244, 14.5547]` (Makati/BGC), zoom `15.2`, pitch `60`, bearing `-20`.

## Mobile-first UI
- Tower/unit details: collapsible right-hand drawer on desktop (`md:` and up), smooth draggable bottom sheet on mobile.

## Browser requests
- Call our own API with `ask()` (`lib/request.ts`), never bare `fetch`: it returns the error to show, also without internet. Show it with a way to try again.

## Inquiries first
- Staycations are inquiry-only until `NEXT_PUBLIC_ONLINE_BOOKING=true` (`lib/mode.ts`): no payment, no ID upload, dates are not held. `/api/bookings` and opening a payment page refuse while it is off. An inquiry about a stay always carries dates and guests, one about a rental or sale never does (`schema.sql` enforces it).
- `/privacy`, `/terms` and `/contact` take the operator's details from the `NEXT_PUBLIC_OPERATOR_*` and `NEXT_PUBLIC_CONTACT_*` settings. Keep the privacy page true when the data the site collects changes.

## iCal sync invariants
- Parse `VEVENT` blocks strictly by `UID` (never match/dedupe by date range).
- `DTEND` is exclusive: it is the checkout morning, not a blocked night.
- An incomplete feed changes nothing; with any unreadable event, blocks are added but never removed and the unit shows a sync error (`problems` in `lib/ical.ts`).
- `lib/schedule.ts` (started by `instrumentation.ts`) syncs every 30 minutes; a new unit is synced when it is listed.
- Export ONLY native platform bookings and manual host blocks. Never re-export `airbnb_ical` imported events.

## Payout state machine
- `pending_payment` -> `paid_held_in_escrow` -> `checked_in` -> `payout_released` (24h after check-in) or `disputed`.
- Unpaid: `pending_payment` -> `cancelled` or `expired` (30 minutes; pg_cron `expire_unpaid_bookings`), which open the dates again.
- `paid_held_in_escrow` -> `refund_pending` (guest cancels 48h or more before the check-in day) or `no_show` (host reports it, or 24h after checkout without check-in) -> `payout_released` after 24h, or `disputed`.
- `disputed` -> `payout_released` or `refund_pending` -> `refunded`: decided on `/admin` by a profile with role `admin`.
- Payments: PayMongo hosted checkout, only with Supabase, the service role key and `PAYMONGO_SECRET_KEY` (test key; a live key also needs `PAYMONGO_ALLOW_LIVE=true`). `lib/payments.ts` holds the rules, `lib/paymongo.ts` everything specific to PayMongo, `lib/repo/payments.ts` the database side. In demo mode "Pay now" marks the booking paid.
- A booking becomes paid only through the database function `record_payment()` -> `confirm_payment()` (service role). What was paid is always asked from PayMongo (`settleSession`): when the guest comes back, on the webhook `/api/payments/paymongo`, and every minute from `lib/schedule.ts`. Never trust the webhook's or browser's word for it.
- Money that can't pay for its booking (late, twice, wrong amount) goes to the table `refunds` and is sent back at once; a refund that fails waits on `/admin`. `claim_refund()` keeps a payment from being refunded twice.
- Unpaid holds: at most 2 per visitor (account, email or phone) and 3 per unit, in `create_booking()` and `MAX_HOLDS` (`lib/payout.ts`): change both together.
- The same steps are enforced by `enforce_payment_transition` in `schema.sql`: change both together.
- All transitions go through `lib/payout.ts`; never set `payment_status` directly elsewhere.
