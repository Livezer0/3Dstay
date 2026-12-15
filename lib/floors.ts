import { FLOOR_HEIGHT_M } from "./filters";
import type { StayListing, Tower } from "./types";

export interface FloorVacancy {
  floor: number;
  units: number;
  minRate: number;
}

/** Floors with at least one available unit (for the current filters), lowest first. */
export function vacantFloors(listings: StayListing[]): FloorVacancy[] {
  const byFloor = new Map<number, FloorVacancy>();
  for (const { unit } of listings) {
    const cur = byFloor.get(unit.floor_number);
    if (cur) {
      cur.units += 1;
      cur.minRate = Math.min(cur.minRate, unit.nightly_rate_php);
    } else {
      byFloor.set(unit.floor_number, { floor: unit.floor_number, units: 1, minRate: unit.nightly_rate_php });
    }
  }
  return [...byFloor.values()].sort((a, b) => a.floor - b.floor);
}

export interface FloorProps {
  floor: number;
  base: number;
  top: number;
  vacant: boolean;
  selected: boolean;
  units: number;
  minRate: number;
}

/** Half-width of the drawn tower in degrees of latitude (~22 m), slightly wider than most towers. */
const HALF_LAT = 0.0002;
/** Each floor is drawn a bit shorter than a storey so the gaps read as floor lines. */
const SLAB_RATIO = 0.82;

/** One extruded slab per floor: the 3D "floor stack" drawn over the selected tower. */
export function floorStack(
  tower: Pick<Tower, "lat" | "lng" | "total_floors">,
  vacancies: FloorVacancy[],
  selectedFloor: number | null,
): GeoJSON.FeatureCollection<GeoJSON.Polygon, FloorProps> {
  const halfLng = HALF_LAT / Math.cos((tower.lat * Math.PI) / 180);
  const { lat, lng } = tower;
  const ring: GeoJSON.Position[] = [
    [lng - halfLng, lat - HALF_LAT],
    [lng + halfLng, lat - HALF_LAT],
    [lng + halfLng, lat + HALF_LAT],
    [lng - halfLng, lat + HALF_LAT],
    [lng - halfLng, lat - HALF_LAT],
  ];
  const vacancyByFloor = new Map(vacancies.map((v) => [v.floor, v]));
  const features: GeoJSON.Feature<GeoJSON.Polygon, FloorProps>[] = [];
  for (let floor = 1; floor <= tower.total_floors; floor++) {
    const v = vacancyByFloor.get(floor);
    const base = (floor - 1) * FLOOR_HEIGHT_M;
    features.push({
      type: "Feature",
      id: floor,
      properties: {
        floor,
        base,
        top: base + FLOOR_HEIGHT_M * SLAB_RATIO,
        vacant: Boolean(v),
        selected: floor === selectedFloor,
        units: v?.units ?? 0,
        minRate: v?.minRate ?? 0,
      },
      geometry: { type: "Polygon", coordinates: [ring] },
    });
  }
  return { type: "FeatureCollection", features };
}
