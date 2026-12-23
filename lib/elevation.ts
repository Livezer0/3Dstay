import areaHeights from "./area-elevation.json";
import type { Area } from "./types";

/**
 * The height of Metro Manila's ground above mean sea level: public/geo/elevation.bin, baked from the
 * Copernicus DEM (30 m) by scripts/surroundings/bake_elevation.py, where the file format is described.
 * Good to about 3 m; Manila Bay is 0. The 3D scene stands on the same grid (components/studio/ground.ts).
 *
 * Coordinates are metres from ORIGIN, x east and z south. The ground is a surface of flat triangles, two to
 * a grid cell, split from its north-east to its south-west corner.
 */
export const ELEVATION_URL = "/geo/elevation.bin";
const ORIGIN = { lat: 14.5547, lng: 121.0244 };
const M_PER_DEG_LAT = 110_540;
const M_PER_DEG_LNG = 111_320 * Math.cos((ORIGIN.lat * Math.PI) / 180);

export interface Grid {
  nx: number;
  ny: number;
  /** West edge (x) and north edge (z) of the first point, and the distance between points. */
  x0: number;
  z0: number;
  step: number;
  h: Float32Array;
}

/** Height on the triangle of the grid at (x, z); beyond its edge, that of the edge. */
export function gridHeight(g: Grid, x: number, z: number, h: Float32Array = g.h): number {
  const u = (x - g.x0) / g.step, v = (z - g.z0) / g.step;
  const i = Math.max(0, Math.min(g.nx - 2, Math.floor(u))), j = Math.max(0, Math.min(g.ny - 2, Math.floor(v)));
  const fu = Math.max(0, Math.min(1, u - i)), fv = Math.max(0, Math.min(1, v - j));
  const k = j * g.nx + i;
  const ne = h[k + 1], sw = h[k + g.nx], se = h[k + g.nx + 1];
  return fu + fv <= 1 ? h[k] + fu * (ne - h[k]) + fv * (sw - h[k]) : se + (1 - fu) * (sw - se) + (1 - fv) * (ne - se);
}

export function parseElevation(bytes: Uint8Array): Grid {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0) !== 0x454c5631) throw new Error("Not an elevation file");
  const [nx, ny, west, north, step] = [0, 1, 2, 3, 4].map((i) => view.getInt32(4 + i * 4, true));
  const h = new Float32Array(nx * ny);
  let first = 0;
  for (let j = 0, at = 24; j < ny; j++) {
    let v = 0;
    for (let i = 0; i < nx; i++, at += 2) {
      const d = view.getInt16(at, true);
      if (i === 0) v = first += d;
      else v += d;
      h[j * nx + i] = v / 10;
    }
  }
  return { nx, ny, x0: west / 10, z0: -north / 10, step: step / 10, h };
}

let pending: Promise<Grid | null> | null = null;

/** The grid, downloaded once per visit; null when it cannot be had. */
export function loadElevation(): Promise<Grid | null> {
  pending ??= fetch(ELEVATION_URL)
    .then(async (res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      let bytes = new Uint8Array(await res.arrayBuffer());
      // gzipped, unless it was already unpacked on the way
      if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
        bytes = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
      }
      return parseElevation(bytes);
    })
    .catch(() => {
      pending = null; // try again next time
      return null;
    });
  return pending;
}

/** Metres above mean sea level at a place in Metro Manila; null outside the grid. */
export function elevationAt(g: Grid, lat: number, lng: number): number | null {
  const x = (lng - ORIGIN.lng) * M_PER_DEG_LNG, z = -(lat - ORIGIN.lat) * M_PER_DEG_LAT;
  if (x < g.x0 || z < g.z0 || x > g.x0 + (g.nx - 1) * g.step || z > g.z0 + (g.ny - 1) * g.step) return null;
  return gridHeight(g, x, z);
}

/** Ground height of a whole area in metres above mean sea level: the median, and all but the lowest and highest 5 %. */
export interface AreaHeight {
  typical: number;
  low: number;
  high: number;
}

/** Measured from the same grid by scripts/surroundings/area_elevation.py. */
export const AREA_HEIGHT: Record<Area, AreaHeight> = areaHeights;
