import { AREAS, type Area } from "./types";

/**
 * Every named building in the 3D districts, for searching and for listing a unit in one:
 * public/geo/buildings.json, written by scripts/blender/building_index.py from the districts'
 * <slug>.buildings.json files (OpenStreetMap names).
 */
export interface Building {
  /** OpenStreetMap id, e.g. "way/123". */
  id: string;
  /** Missing for the many buildings OpenStreetMap has no name for. */
  name?: string;
  /** The 3D district that shows it. */
  area: Area;
  /** The city it is in (a district can reach into the next one: Ortigas lies in Pasig and Mandaluyong). */
  city?: string;
  /** The compound it belongs to, when its own name does not say so. */
  compound?: string;
  /** OSM building=* value, e.g. "apartments". */
  kind?: string;
  lat: number;
  lng: number;
  /** Metres. */
  h: number;
  /** Floors as OpenStreetMap records them. */
  levels?: number;
}

export interface NamedBuilding extends Building {
  name: string;
  city: string;
}

export const BUILDINGS_URL = "/geo/buildings.json";

/** The file: {areas, cities, b: [[name, area index, id, lat, lng, height, floors or 0, kind or "", city index, compound or ""], ...]}. */
export function parseBuildingIndex(v: unknown): NamedBuilding[] {
  if (typeof v !== "object" || v === null) return [];
  const { areas, cities, b } = v as { areas?: unknown; cities?: unknown; b?: unknown };
  if (!Array.isArray(areas) || !Array.isArray(cities) || !Array.isArray(b)) return [];
  const known = areas.map((a: unknown) => AREAS.find((x) => x === a));
  const out: NamedBuilding[] = [];
  for (const row of b as unknown[]) {
    if (!Array.isArray(row)) continue;
    const [name, area, id, lat, lng, h, levels, kind, town, compound] = row as unknown[];
    const where = typeof area === "number" ? known[area] : undefined;
    const city: unknown = typeof town === "number" ? cities[town] : undefined;
    if (typeof name !== "string" || typeof city !== "string" || !where || typeof id !== "string" || typeof lat !== "number" || typeof lng !== "number" || typeof h !== "number") continue;
    out.push({ id, name, area: where, city, lat, lng, h, ...(typeof levels === "number" && levels > 0 ? { levels } : {}), ...(typeof kind === "string" && kind ? { kind } : {}), ...(typeof compound === "string" && compound ? { compound } : {}) });
  }
  return out;
}

const KIND_LABEL: Record<string, string> = {
  apartments: "Condominium",
  residential: "Residential building",
  house: "House",
  detached: "House",
  semidetached_house: "House",
  terrace: "Townhouse",
  office: "Office building",
  commercial: "Commercial building",
  retail: "Retail building",
  hotel: "Hotel",
  hospital: "Hospital",
  school: "School",
  university: "University building",
  college: "College building",
  church: "Church",
  chapel: "Chapel",
  mosque: "Mosque",
  government: "Government building",
  public: "Public building",
  civic: "Civic building",
  parking: "Parking building",
  industrial: "Industrial building",
  warehouse: "Warehouse",
  garage: "Garage",
  service: "Service building",
  construction: "Under construction",
  mall: "Mall",
  supermarket: "Supermarket",
  train_station: "Station",
  transportation: "Transport building",
};

export function kindLabel(kind: string | undefined): string {
  if (!kind || kind === "yes") return "Building";
  const s = kind.replace(/_/g, " ");
  return KIND_LABEL[kind] ?? s.charAt(0).toUpperCase() + s.slice(1);
}

/** Metres from floor to floor, by use: offices and shops have taller floors than homes. */
const FLOOR_M: Record<string, number> = { office: 4.3, commercial: 4.3, retail: 5, mall: 5.5, supermarket: 5, hotel: 3.5, hospital: 4.2, university: 4, school: 3.8, government: 4, public: 4, civic: 4, church: 12, industrial: 6, warehouse: 8 };

/** OpenStreetMap's floor count (sometimes only the podium's, PBCom Tower: 7; then not used), else one from the height. */
export function floorsOf(b: { h: number; levels?: number; kind?: string }): { floors: number; known: boolean } {
  const estimate = Math.max(1, Math.round(b.h / (FLOOR_M[b.kind ?? ""] ?? 3.2)));
  return b.levels && b.levels >= estimate * 0.6 ? { floors: b.levels, known: true } : { floors: estimate, known: false };
}

/** Lower case, no accents or punctuation: "Las Piñas City Hall" is found by "las pinas". */
export function plain(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export interface Searchable {
  name: string;
  /** Another name it goes by. */
  also?: string;
  /** Where it is, in words that people may add to the name. */
  place: string;
  h: number;
}

/**
 * The best matches for what was typed: every word must start a word of the name (or of the place, after at
 * least one of the name). Full names first, then names that begin with it, then taller buildings.
 */
export function searchBuildings<T extends Searchable>(items: readonly T[], query: string, limit = 8): T[] {
  const q = plain(query);
  if (q.length < 2) return [];
  const words = q.split(" ");
  const found: { item: T; score: number }[] = [];
  for (const item of items) {
    const name = plain(item.name);
    const own = item.also ? ` ${name} ${plain(item.also)}` : ` ${name}`, all = `${own} ${plain(item.place)}`;
    let inName = 0;
    let ok = true;
    for (const w of words) {
      if (own.includes(` ${w}`)) inName++;
      else if (!all.includes(` ${w}`)) {
        ok = false;
        break;
      }
    }
    // also "smmegamall" for "SM Megamall"
    if ((!ok || !inName) && !(q.length >= 4 && name.replace(/ /g, "").includes(q.replace(/ /g, "")))) continue;
    found.push({ item, score: (name === q ? 4000 : name.startsWith(q) ? 2000 : ` ${name}`.includes(` ${q}`) ? 1000 : own.includes(` ${q}`) ? 700 : 0) + Math.min(400, item.h) });
  }
  return found.sort((a, b) => b.score - a.score).slice(0, limit).map((f) => f.item);
}

/** Id of the row in `towers` that stands for a building of the map. */
export function towerIdFor(b: { id: string }): string {
  return `osm-${b.id.replace("/", "-")}`;
}
