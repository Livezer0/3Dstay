import "server-only";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { areaBounds, toLocal, type CityArea, type CityBuilding, type CityData, type CityRoad, type Pt } from "./city";
import type { Area, Tower } from "./types";

/**
 * Buildings and roads from OpenStreetMap (Overpass API), converted to local meters.
 * Results are cached in memory and on disk (.cache/), so Overpass is hit once per area.
 * Map data © OpenStreetMap contributors (ODbL).
 */
// Public Overpass servers, tried in order (same list as scripts/blender/build_district.py).
const OVERPASS = [
  "https://overpass-api.de/api/interpreter",
  "https://lz4.overpass-api.de/api/interpreter",
  "https://z.overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass.osm.jp/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];
const CACHE_DIR = path.join(process.cwd(), ".cache");
const memory = new Map<Area, CityData>();

const ROAD_WIDTH: Record<string, number> = {
  motorway: 22, trunk: 18, primary: 14, secondary: 11, tertiary: 9,
  motorway_link: 8, trunk_link: 8, primary_link: 7, secondary_link: 7,
  unclassified: 7, residential: 6, service: 4, living_street: 5,
};

interface OsmWay {
  type: string;
  id: number;
  tags?: Record<string, string>;
  geometry?: { lat: number; lon: number }[];
}

function isOsmWay(v: unknown): v is OsmWay {
  return typeof v === "object" && v !== null && (v as { type?: unknown }).type === "way" && typeof (v as { id?: unknown }).id === "number";
}

function buildingHeight(tags: Record<string, string>): number {
  const h = parseFloat(tags.height ?? "");
  if (Number.isFinite(h) && h > 0) return Math.min(h, 450);
  const levels = parseFloat(tags["building:levels"] ?? "");
  if (Number.isFinite(levels) && levels > 0) return Math.min(levels * 3.2 + 1.5, 450);
  const kind = tags.building;
  if (kind === "house" || kind === "residential" || kind === "detached" || kind === "terrace") return 7;
  if (kind === "commercial" || kind === "office" || kind === "retail") return 14;
  return 9;
}

async function queryOverpass(q: string): Promise<unknown> {
  let last: unknown = null;
  for (const url of OVERPASS) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "Manila3DStays/0.1 (3D city viewer)" },
        body: new URLSearchParams({ data: q }).toString(),
        signal: AbortSignal.timeout(90_000),
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);
      const body: unknown = await res.json();
      // Busy servers sometimes answer 200 with no data (or a timeout remark): try the next one.
      const elements = typeof body === "object" && body !== null ? (body as { elements?: unknown }).elements : undefined;
      if (!Array.isArray(elements) || elements.length === 0) throw new Error(`Overpass returned no data (${url})`);
      return body;
    } catch (e) {
      last = e;
    }
  }
  throw last instanceof Error ? last : new Error("Overpass unavailable");
}

export async function getCity(area: Area, towers: Tower[]): Promise<CityData> {
  const hit = memory.get(area);
  if (hit) return hit;
  const file = path.join(CACHE_DIR, `city-v3-${area.replace(/\W+/g, "-").toLowerCase()}.json`);
  try {
    const cached = JSON.parse(await readFile(file, "utf8")) as CityData;
    memory.set(area, cached);
    return cached;
  } catch {
    // not cached yet
  }

  const b = areaBounds(towers, area);
  const bbox = `${b.south},${b.west},${b.north},${b.east}`;
  const roadKinds = Object.keys(ROAD_WIDTH).join("|");
  const q = `[out:json][timeout:110];(way["building"](${bbox});way["highway"~"^(${roadKinds})$"](${bbox});way["leisure"~"^(park|garden|golf_course|pitch|playground)$"](${bbox});way["landuse"~"^(grass|recreation_ground|village_green|forest|meadow|cemetery)$"](${bbox});way["natural"~"^(water|wood|scrub|grassland)$"](${bbox});way["waterway"="riverbank"](${bbox}););out tags geom;`;
  const json = await queryOverpass(q);
  const elements: unknown[] = Array.isArray((json as { elements?: unknown }).elements) ? (json as { elements: unknown[] }).elements : [];

  const buildings: CityBuilding[] = [];
  const roads: CityRoad[] = [];
  const areas: CityArea[] = [];
  for (const el of elements) {
    if (!isOsmWay(el) || !el.geometry || el.geometry.length < 2) continue;
    const tags = el.tags ?? {};
    const pts: Pt[] = el.geometry.map((g) => toLocal(b.center, g.lat, g.lon));
    if (tags.building) {
      if (pts.length < 4) continue;
      pts.pop(); // closed ring: drop the repeated first point
      const levels = parseFloat(tags["building:levels"] ?? "");
      const name = tags.name ?? tags["name:en"] ?? tags.alt_name;
      buildings.push({
        id: el.id,
        h: Math.round(buildingHeight(tags) * 10) / 10,
        pts,
        ...(name ? { name } : {}),
        ...(tags.building && tags.building !== "yes" ? { kind: tags.building } : {}),
        ...(Number.isFinite(levels) && levels > 0 ? { levels: Math.round(levels) } : {}),
      });
    } else if (tags.natural === "water" || tags.waterway === "riverbank" || tags.leisure || tags.landuse || tags.natural) {
      if (pts.length < 4) continue;
      pts.pop();
      areas.push({ kind: tags.natural === "water" || tags.waterway === "riverbank" ? "water" : "green", pts });
    } else if (tags.highway && ROAD_WIDTH[tags.highway]) {
      const lanes = parseFloat(tags.lanes ?? "");
      const w = Number.isFinite(lanes) && lanes > 0 ? Math.max(lanes * 3.3, ROAD_WIDTH[tags.highway] * 0.6) : ROAD_WIDTH[tags.highway];
      roads.push({ w: Math.round(w * 10) / 10, kind: tags.highway, pts });
    }
  }

  const city: CityData = { area, center: b.center, radius: Math.round(b.radius), buildings, roads, areas, source: "openstreetmap" };
  memory.set(area, city);
  await mkdir(CACHE_DIR, { recursive: true });
  await writeFile(file, JSON.stringify(city));
  return city;
}
