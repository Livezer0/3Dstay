import type { Area, Tower } from "./types";

/**
 * City model for the 3D Studio. Coordinates are local meters around `center`:
 * x = east, z = south (three.js convention: y is up, -z is north).
 */
export type Pt = [number, number];

export interface CityBuilding {
  id: number;
  /** Height in meters. */
  h: number;
  /** Closed footprint ring (first point not repeated). */
  pts: Pt[];
  /** OpenStreetMap name, when the building has one. */
  name?: string;
  /** OSM building=* value, e.g. "apartments", "office". */
  kind?: string;
  /** Floors, when OSM records them. */
  levels?: number;
}

export interface CityRoad {
  /** Carriageway width in meters. */
  w: number;
  /** Road class, e.g. "motorway", "primary", "residential". */
  kind: string;
  pts: Pt[];
}

export interface CityArea {
  kind: "green" | "water";
  pts: Pt[];
}

export interface CityData {
  area: Area;
  center: { lat: number; lng: number };
  /** Half-size of the loaded square, in meters. */
  radius: number;
  buildings: CityBuilding[];
  roads: CityRoad[];
  /** Parks, golf courses, grass and water (older caches may not have it). */
  areas?: CityArea[];
  source: "openstreetmap" | "none";
}

const M_PER_DEG_LAT = 110_540;
const M_PER_DEG_LNG_EQ = 111_320;

export function toLocal(center: { lat: number; lng: number }, lat: number, lng: number): Pt {
  const x = (lng - center.lng) * M_PER_DEG_LNG_EQ * Math.cos((center.lat * Math.PI) / 180);
  const z = -(lat - center.lat) * M_PER_DEG_LAT;
  return [Math.round(x * 10) / 10, Math.round(z * 10) / 10];
}

/** The middle of each area: where to look when it has no listed towers yet. */
export const AREA_CENTER: Record<Area, { lat: number; lng: number }> = {
  BGC: { lat: 14.5557, lng: 121.05 },
  Makati: { lat: 14.562, lng: 121.022 },
  "Pasay MOA": { lat: 14.5362, lng: 120.987 },
  Ortigas: { lat: 14.5787, lng: 121.0556 },
  "Quezon City": { lat: 14.6453, lng: 121.0379 },
  Cubao: { lat: 14.6126, lng: 121.0549 },
  Malate: { lat: 14.576, lng: 120.9909 },
  Binondo: { lat: 14.6014, lng: 120.9754 },
  Alabang: { lat: 14.4218, lng: 121.0348 },
  Mandaluyong: { lat: 14.5770, lng: 121.0360 },
  "San Juan": { lat: 14.6040, lng: 121.0320 },
  Pasig: { lat: 14.5875, lng: 121.0780 },
  Marikina: { lat: 14.6345, lng: 121.0945 },
  Caloocan: { lat: 14.6565, lng: 120.9825 },
  Malabon: { lat: 14.6655, lng: 120.9603 },
  Navotas: { lat: 14.6468, lng: 120.9540 },
  Valenzuela: { lat: 14.6800, lng: 120.9810 },
  Parañaque: { lat: 14.5173, lng: 120.9900 },
  "Las Piñas": { lat: 14.4347, lng: 121.0112 },
  Pateros: { lat: 14.5457, lng: 121.0715 },
};

/** Bounding box (deg) covering an area's towers plus a margin, and its center. */
export function areaBounds(towers: Tower[], area: Area, marginM = 650) {
  const own = towers.filter((t) => t.area === area);
  const list = own.length ? own : [AREA_CENTER[area]];
  const lats = list.map((t) => t.lat);
  const lngs = list.map((t) => t.lng);
  const center = {
    lat: (Math.min(...lats) + Math.max(...lats)) / 2,
    lng: (Math.min(...lngs) + Math.max(...lngs)) / 2,
  };
  const dLat = marginM / M_PER_DEG_LAT;
  const dLng = marginM / (M_PER_DEG_LNG_EQ * Math.cos((center.lat * Math.PI) / 180));
  const south = Math.min(...lats) - dLat;
  const north = Math.max(...lats) + dLat;
  const west = Math.min(...lngs) - dLng;
  const east = Math.max(...lngs) + dLng;
  const radius = Math.max((north - south) * M_PER_DEG_LAT, (east - west) * M_PER_DEG_LNG_EQ * Math.cos((center.lat * Math.PI) / 180)) / 2;
  return { south, west, north, east, center, radius };
}

export function pointInPolygon([x, z]: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

export function polygonArea(poly: Pt[]): number {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += (poly[j][0] + poly[i][0]) * (poly[j][1] - poly[i][1]);
  return Math.abs(a / 2);
}

export function centroid(poly: Pt[]): Pt {
  const n = poly.length;
  return [poly.reduce((s, p) => s + p[0], 0) / n, poly.reduce((s, p) => s + p[1], 0) / n];
}
