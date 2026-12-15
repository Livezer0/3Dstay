# Buildings of Makati

Starter list. Running the Blender district build replaces this file with the full list from
OpenStreetMap: every named building in the area, tallest first, with its type, height, floors and a
link to its OpenStreetMap entry:

```bash
blender -b -P scripts/blender/build_district.py -- --district makati
```

## Skyscrapers (150 m and taller): the 10 tallest

These are Makati's ten tallest towers, with the published heights the build script uses
(`LANDMARK_HEIGHTS` in `scripts/blender/build_district.py`).

| # | Name | Height (m) |
|---|---|---|
| 1 | The Estate Makati | 277 |
| 2 | Park Central Towers | 276 |
| 3 | PBCom Tower | 259 |
| 4 | Trump Tower Manila | 251 |
| 5 | Shang Salcedo Place | 250 |
| 6 | Century Spire | 245 |
| 7 | The Gramercy Residences | 244 |
| 8 | Discovery Primea | 239 |
| 9 | Alphaland Makati Place | 220 |
| 10 | GT International Tower | 217 |

The full build adds the rest: high-rises (60 to 150 m), mid-rises (24 to 60 m), and every other
named building.
