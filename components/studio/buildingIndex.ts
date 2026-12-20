import * as THREE from "three";
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from "three-mesh-bvh";
import { centroid, pointInPolygon, polygonArea, type Pt } from "@/lib/city";

// Fast raycasts (hover) against the merged city meshes: a mesh with a bounds tree is
// tested in microseconds; meshes without one fall back to three's normal raycast.
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

/** A building footprint that the hover tooltip can name. Points are [x, z] meters. */
export interface NamedFootprint {
  name?: string;
  /** OSM building=* value, e.g. "apartments", "office", "house". */
  kind?: string;
  /** Height in meters. */
  h: number;
  /** Floors, when OpenStreetMap records them. */
  levels?: number;
  pts: Pt[];
}

export interface HoverInfo {
  title: string;
  detail: string;
}

const CELL = 60;

/** Grid lookup: which building footprint is under (or right beside) a point. */
export class FootprintIndex {
  private readonly cells = new Map<string, number[]>();

  constructor(private readonly items: NamedFootprint[]) {
    items.forEach((b, i) => {
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (const [x, z] of b.pts) {
        x0 = Math.min(x0, x); x1 = Math.max(x1, x);
        z0 = Math.min(z0, z); z1 = Math.max(z1, z);
      }
      for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) {
        for (let cz = Math.floor(z0 / CELL); cz <= Math.floor(z1 / CELL); cz++) {
          const key = `${cx}:${cz}`;
          const list = this.cells.get(key);
          if (list) list.push(i);
          else this.cells.set(key, [i]);
        }
      }
    });
  }

  /** The building containing the point; a wall hit sits on the outline, so near misses (tol m) count. */
  find(x: number, z: number, tol = 2.5): NamedFootprint | null {
    let best: NamedFootprint | null = null;
    let bestArea = Infinity;
    let near: NamedFootprint | null = null;
    let nearD = tol;
    const seen = new Set<number>();
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (const i of this.cells.get(`${Math.floor(x / CELL) + dx}:${Math.floor(z / CELL) + dz}`) ?? []) {
          if (seen.has(i)) continue;
          seen.add(i);
          const b = this.items[i];
          if (pointInPolygon([x, z], b.pts)) {
            // Nested outlines (a tower on its podium): the smaller one is the more specific.
            const a = polygonArea(b.pts);
            if (a < bestArea) {
              best = b;
              bestArea = a;
            }
          } else {
            const d = distanceToRing(x, z, b.pts);
            if (d < nearD) {
              near = b;
              nearD = d;
            }
          }
        }
      }
    }
    return best ?? near;
  }
}

function distanceToRing(x: number, z: number, pts: Pt[]): number {
  let min = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [ax, az] = pts[j];
    const [bx, bz] = pts[i];
    const dx = bx - ax, dz = bz - az;
    const len2 = dx * dx + dz * dz;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2)) : 0;
    min = Math.min(min, Math.hypot(x - (ax + t * dx), z - (az + t * dz)));
  }
  return min;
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

/** A building the camera orbits around: name, footprint ([x, z] world meters), centre and height. */
export interface Focus {
  name: string;
  pts: Pt[];
  x: number;
  z: number;
  h: number;
}

/** Turns a clicked building (footprint already in world meters) into an orbit focus. */
export function focusFor(b: NamedFootprint, pts: Pt[]): Focus {
  const [x, z] = centroid(pts);
  return { name: describeBuilding(b).title, pts, x, z, h: b.h };
}

/** Called when a building is clicked (not dragged) in the studio. */
export type BuildingPick = (f: Focus) => void;

export function describeBuilding(b: NamedFootprint): HoverInfo {
  const kind = b.kind && b.kind !== "yes" ? (KIND_LABEL[b.kind] ?? capitalize(b.kind.replace(/_/g, " "))) : "Building";
  // OpenStreetMap's floor count is sometimes only the podium's (PBCom Tower: 7); ignore one far below the height.
  const estimate = Math.max(1, Math.round(b.h / 3.2));
  const levels = b.levels && b.levels >= estimate * 0.6 ? b.levels : undefined;
  const floors = levels ?? estimate;
  const tag = b.h >= 150 ? "Skyscraper · " : b.h >= 60 ? "High-rise · " : "";
  return {
    title: b.name ?? kind,
    detail: `${tag}${b.name ? `${kind} · ` : ""}${levels ? "" : "~"}${floors} floor${floors === 1 ? "" : "s"} · ${Math.round(b.h)} m`,
  };
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Parses public/models/<slug>.buildings.json (written by the Blender script). */
export function parseBuildingsFile(v: unknown): NamedFootprint[] {
  const list = typeof v === "object" && v !== null ? (v as { buildings?: unknown }).buildings : undefined;
  if (!Array.isArray(list)) return [];
  const out: NamedFootprint[] = [];
  for (const raw of list) {
    if (typeof raw !== "object" || raw === null) continue;
    const r = raw as { n?: unknown; k?: unknown; h?: unknown; l?: unknown; p?: unknown };
    if (typeof r.h !== "number" || !Array.isArray(r.p) || r.p.length < 6) continue;
    const pts: Pt[] = [];
    for (let i = 0; i + 1 < r.p.length; i += 2) {
      const x: unknown = r.p[i];
      const z: unknown = r.p[i + 1];
      if (typeof x === "number" && typeof z === "number") pts.push([x, z]);
    }
    out.push({
      name: typeof r.n === "string" ? r.n : undefined,
      kind: typeof r.k === "string" ? r.k : undefined,
      h: r.h,
      levels: typeof r.l === "number" ? r.l : undefined,
      pts,
    });
  }
  return out;
}

/** Gives merged city meshes a bounds tree so hover raycasts stay fast. */
export function withBoundsTree<T extends { roofs: THREE.BufferGeometry; walls: THREE.BufferGeometry }>(g: T): T {
  g.roofs.computeBoundsTree();
  g.walls.computeBoundsTree();
  return g;
}
