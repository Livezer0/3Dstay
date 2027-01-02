# What the streets follow

How the streets of the 3D map look, and where that comes from. Drawn by `components/studio/StreetDetails.tsx`, `streetPaint.ts` and `streetThings.ts` from `public/models/<slug>.details.json` (`scripts/osm/street_details.py`).

**From the map (OpenStreetMap, 17 December 2026), at their real places:** traffic lights, turn arrows, bike lanes, number of lanes, widths.

**Worked out by rule:** stop lines stand before the crossing at every traffic light. A yellow box lies on every crossing of two wide streets with traffic lights (in Pasay MOA also without lights). Lamps stand every 32 m on streets of 11 m and wider. The side of the street and the reach of a traffic light's arm are a rule too.

**From street photos (kept outside this repository, reference only, never publish them):**

| Area | What | Photos |
|---|---|---|
| Makati | Orange-yellow box, no crossings inside it, palms on the median of Ayala Avenue | T001 244g, T014 makati_133, drone still `makati_8oBxF47oZKk_01m16s` (the crossing at 14.5601, 121.0162) |
| Makati | Ayala Avenue: railings, orange posts, white ball lamps | makati_054, makati_307, T010 s030, s070, s071 |
| Makati | Ayala Avenue's median: black fence, hedge, potted shrubs | T010 s002 |
| Makati | White ball lamps, red kerbs, no-parking signs: Salcedo, Sotto, Dela Rosa and Gamboa Street | T001 133, 239, 324; T002 260, 377; T003 105, 149 |
| BGC | Green posts with two lanterns and banners, thin yellow box, planting by the kerb | T002 taguig_032, 089, 095, 151, 165, 167, 168 |
| Pasay MOA | Salmon-red box, grey asphalt, tall galvanised lamps, red line beside the bike lane | pasay_019, 032, 064; stills of Diokno Boulevard |

A photo shows one place; the same look is used along the whole street, and for lamps and box colours in the whole area. Other areas keep the green lamps and a plain yellow.

**Made up:** iron covers, tar seams, which posts carry a banner and its colour, where exactly a no-parking sign stands, the timing of the traffic lights (the cars do not stop for them).
