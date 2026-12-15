import { FLOOR_HEIGHT_M } from "./filters";
import { headlinePrice, LISTING_COLOR, priceLabel } from "./listing";
import type { ListingType, StayListing, Tower } from "./types";

export interface FloorVacancy {
  floor: number;
  units: number;
  types: ListingType[];
  /** e.g. "₱3,200/night" for one unit or one type, else "2 listings". */
  label: string;
  /** Map color: the listing type's color, or teal when a floor mixes types. */
  color: string;
}

export const MIXED_COLOR = "#14b8a6";

/** Floors with at least one available unit (for the current filters), lowest first. */
export function vacantFloors(listings: StayListing[]): FloorVacancy[] {
  const byFloor = new Map<number, StayListing[]>();
  for (const l of listings) {
    const list = byFloor.get(l.unit.floor_number) ?? [];
    list.push(l);
    byFloor.set(l.unit.floor_number, list);
  }
  return [...byFloor.entries()]
    .map(([floor, list]) => {
      const types = [...new Set(list.map((l) => l.unit.listing_type))];
      const label =
        types.length === 1
          ? priceLabel(types[0], Math.min(...list.map((l) => headlinePrice(l.unit))), true)
          : `${list.length} listings`;
      return { floor, units: list.length, types, label, color: types.length === 1 ? LISTING_COLOR[types[0]] : MIXED_COLOR };
    })
    .sort((a, b) => a.floor - b.floor);
}

export interface FloorProps {
  floor: number;
  base: number;
  top: number;
  vacant: boolean;
  selected: boolean;
  units: number;
  label: string;
  color: string;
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
        label: v?.label ?? "",
        color: v?.color ?? "#e2e8f0",
      },
      geometry: { type: "Polygon", coordinates: [ring] },
    });
  }
  return { type: "FeatureCollection", features };
}
