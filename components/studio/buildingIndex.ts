import * as THREE from "three";
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from "three-mesh-bvh";
import { floorsOf, kindLabel } from "@/lib/buildings";
import { centroid, pointInPolygon, polygonArea, type Pt } from "@/lib/city";

// Fast raycasts (hover) against the merged city meshes: a mesh with a bounds tree is
// tested in microseconds; meshes without one fall back to three's normal raycast.
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

/** A building footprint that the hover tooltip can name. Points are [x, z] meters. */
export interface NamedFootprint {
  /** OpenStreetMap id, e.g. "way/123" (buildings of a Blender district). */
  osm?: string;
  name?: string;
  /** OSM building=* value, e.g. "apartments", "office", "house". */
  kind?: string;
  /** Height in meters. */
  h: number;
  /** Floors, when OpenStreetMap records them. */
  levels?: number;
  /** How much of the model's look was read from a photo (buildings of 24 m and up in a Blender district). */
  seen?: Seen;
  /** Rebuilt from reference photos only: nothing made up may be added to it. */
  checked?: boolean;
  pts: Pt[];
}

/** full: front and top; front: not the top; sister: an identical tower next to it; base: only the lower floors; none: a guess. */
export type Seen = "full" | "front" | "sister" | "base" | "none";

const DESIGN: Record<Seen, string> = {
  full: "Design from photos",
  front: "Design from photos, roof not confirmed",
  sister: "Design from its sister tower",
  base: "Upper floors estimated",
  none: "Design estimated, no clear photo yet",
};

function isSeen(v: unknown): v is Seen {
  return typeof v === "string" && v in DESIGN;
}

export interface HoverInfo {
  title: string;
  detail: string;
  /** How sure the design is, for tall buildings; a street's other names. */
  design?: string;
  /** What a click does. */
  hint: string;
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

/** Which building stands at a point, looked up in a 1 m picture of the footprints: for millions of points at once. */
export class FootprintRaster {
  private readonly cells: Uint16Array;
  readonly w: number;
  readonly h: number;
  readonly x0: number;
  readonly z0: number;

  constructor(items: readonly NamedFootprint[]) {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const b of items) {
      for (const [x, z] of b.pts) {
        x0 = Math.min(x0, x); x1 = Math.max(x1, x);
        z0 = Math.min(z0, z); z1 = Math.max(z1, z);
      }
    }
    this.x0 = items.length ? Math.floor(x0) : 0;
    this.z0 = items.length ? Math.floor(z0) : 0;
    this.w = items.length ? Math.ceil(x1) - this.x0 + 1 : 0;
    this.h = items.length ? Math.ceil(z1) - this.z0 + 1 : 0;
    this.cells = new Uint16Array(this.w * this.h);
    // the biggest first: a tower on its podium is the more specific one
    const order = items.map((b, i) => [polygonArea(b.pts), i] as const).sort((a, b) => b[0] - a[0]);
    for (const [, i] of order) this.fill(items[i].pts, i + 1);
    // where a corrected building and an uncorrected neighbour overlap, the corrected one is right: else part of it would
    // stand on the neighbour's ground. A building whose middle lies inside it (a tower on its podium) stays on top.
    for (const [, i] of order) {
      if (!items[i].checked) continue;
      this.fill(items[i].pts, i + 1, (id) => {
        const other = items[id - 1];
        return other.checked || pointInPolygon(centroid(other.pts), items[i].pts);
      });
    }
  }

  /** Marks the cells of a building; `keep` says which buildings already there stay. */
  private fill(pts: Pt[], id: number, keep?: (id: number) => boolean) {
    const stays = new Map<number, boolean>();
    const z0 = Math.min(...pts.map((p) => p[1])), z1 = Math.max(...pts.map((p) => p[1]));
    for (let j = Math.floor(z0) - this.z0; j <= Math.floor(z1) - this.z0; j++) {
      const z = this.z0 + j + 0.5;
      const hits: number[] = [];
      for (let i = 0, k = pts.length - 1; i < pts.length; k = i++) {
        const [ax, az] = pts[k], [bx, bz] = pts[i];
        if (az > z !== bz > z) hits.push(ax + ((z - az) / (bz - az)) * (bx - ax));
      }
      hits.sort((a, b) => a - b);
      for (let q = 0; q + 1 < hits.length; q += 2) {
        for (let i = Math.max(0, Math.ceil(hits[q] - this.x0 - 0.5)); i <= hits[q + 1] - this.x0 - 0.5 && i < this.w; i++) {
          const at = j * this.w + i, now = this.cells[at];
          if (keep && now && now !== id) {
            if (!stays.has(now)) stays.set(now, keep(now));
            if (stays.get(now)) continue;
          }
          this.cells[at] = id;
        }
      }
    }
  }

  /** Whether the point lies in a building. */
  covers(x: number, z: number): boolean {
    const i = Math.floor(x) - this.x0, j = Math.floor(z) - this.z0;
    return i >= 0 && j >= 0 && i < this.w && j < this.h && this.cells[j * this.w + i] > 0;
  }

  /** Index of the building at exactly this point; -1 for none. */
  at(x: number, z: number): number {
    const i = Math.floor(x) - this.x0, j = Math.floor(z) - this.z0;
    return i < 0 || j < 0 || i >= this.w || j >= this.h ? -1 : this.cells[j * this.w + i] - 1;
  }

  /** Index of the building at the point, or the nearest one within 4 m (canopies, signs); -1 for none. */
  find(x: number, z: number): number {
    const i = Math.floor(x) - this.x0, j = Math.floor(z) - this.z0;
    for (let r = 0; r <= 4; r++) {
      for (let dj = -r; dj <= r; dj++) {
        for (let di = -r; di <= r; di += Math.abs(dj) === r ? 1 : 2 * r) {
          const a = i + di, b = j + dj;
          if (a < 0 || b < 0 || a >= this.w || b >= this.h) continue;
          const id = this.cells[b * this.w + a];
          if (id) return id - 1;
        }
      }
    }
    return -1;
  }
}

/** A building the camera orbits around: name, footprint ([x, z] world meters), centre and height. */
export interface Focus {
  name: string;
  pts: Pt[];
  x: number;
  z: number;
  h: number;
  osm?: string;
}

/** Turns a clicked building (footprint already in world meters) into an orbit focus. */
export function focusFor(b: NamedFootprint, pts: Pt[]): Focus {
  const [x, z] = centroid(pts);
  return { name: describeBuilding(b).title, pts, x, z, h: b.h, osm: b.osm };
}

/** Called when a building is clicked (not dragged) in the studio. */
export type BuildingPick = (f: Focus) => void;

export function describeBuilding(b: NamedFootprint): HoverInfo {
  const kind = kindLabel(b.kind);
  const { floors, known } = floorsOf(b);
  const tag = b.h >= 150 ? "Skyscraper · " : b.h >= 60 ? "High-rise · " : "";
  return {
    title: b.name ?? kind,
    detail: `${tag}${b.name ? `${kind} · ` : ""}${known ? "" : "~"}${floors} floor${floors === 1 ? "" : "s"} · ${Math.round(b.h)} m`,
    design: b.seen && DESIGN[b.seen],
    hint: "Click to rotate around this building",
  };
}

/** Parses public/models/<slug>.buildings.json (written by the Blender script). */
export function parseBuildingsFile(v: unknown): NamedFootprint[] {
  const list = typeof v === "object" && v !== null ? (v as { buildings?: unknown }).buildings : undefined;
  if (!Array.isArray(list)) return [];
  const out: NamedFootprint[] = [];
  for (const raw of list) {
    if (typeof raw !== "object" || raw === null) continue;
    const r = raw as { id?: unknown; n?: unknown; k?: unknown; h?: unknown; l?: unknown; p?: unknown; seen?: unknown; chk?: unknown };
    if (typeof r.h !== "number" || !Array.isArray(r.p) || r.p.length < 6) continue;
    const pts: Pt[] = [];
    for (let i = 0; i + 1 < r.p.length; i += 2) {
      const x: unknown = r.p[i];
      const z: unknown = r.p[i + 1];
      if (typeof x === "number" && typeof z === "number") pts.push([x, z]);
    }
    out.push({
      osm: typeof r.id === "string" ? r.id : undefined,
      name: typeof r.n === "string" ? r.n : undefined,
      kind: typeof r.k === "string" ? r.k : undefined,
      h: r.h,
      levels: typeof r.l === "number" ? r.l : undefined,
      seen: isSeen(r.seen) ? r.seen : undefined,
      ...(r.chk ? { checked: true } : {}),
      pts,
    });
  }
  return out;
}

function nameKey(s: string): string {
  return s
    .toLowerCase()
    .replace(/\b(the|at|of|tower|towers|residence|residences|condominium|condo|building|bldg)\b/g, "")
    .replace(/[^a-z0-9]/g, "");
}

/**
 * The real building a listed tower stands in: one with the same name within 600 m (the tallest
 * part, when OpenStreetMap splits it into podium and tower), else the tall building under its map
 * pin or right beside it. A building too low for the tower's floors is never it (a petrol station can
 * share a condo's name). Footprints and pos are in the same frame.
 */
export function matchBuilding<T extends NamedFootprint>(items: readonly T[], pos: Pt, name: string, floors: number): T | null {
  const want = nameKey(name);
  let best: T | null = null;
  let bestScore = Infinity;
  for (const b of items) {
    if (b.h < floors * 2) continue;
    const area = polygonArea(b.pts);
    if (area < 150 || area > 20000) continue;
    const c = centroid(b.pts);
    const d = pointInPolygon(pos, b.pts) ? 0 : Math.hypot(c[0] - pos[0], c[1] - pos[1]);
    if (d > 600) continue;
    const have = b.name ? nameKey(b.name) : "";
    const short = Math.min(have.length, want.length);
    const named = short >= 3 && (have === want || (short >= 5 && (have.includes(want) || want.includes(have))));
    let score: number;
    if (named) score = (have === want ? -2000 : 0) - b.h + d / 1000; // the named tower: its very name first, then the tallest part, then the nearest
    else if (d < 45 && b.h >= 24) score = 1000 + d; // a high-rise under the pin
    else continue;
    if (score < bestScore) {
      best = b;
      bestScore = score;
    }
  }
  return best;
}

/**
 * From which side (radians, in the ground plane) a camera at this distance and height sees the point best:
 * `base` (the usual three-quarter view) if nothing stands in the way, else the nearest side with a clear line.
 */
export function clearSide(items: readonly NamedFootprint[], own: Pt[], at: Pt, targetY: number, distance: number, cameraY: number, base = Math.PI / 4): number {
  const near = items.filter((b) => {
    const [x, z] = b.pts[0];
    return b.h > targetY * 0.6 && b.pts !== own && Math.hypot(x - at[0], z - at[1]) < distance + 150;
  });
  let best = base;
  let least = Infinity;
  for (const turn of [0, 25, -25, 50, -50, 80, -80, 115, -115, 150, -150, 180]) {
    const angle = base + (turn * Math.PI) / 180;
    let blocked = 0;
    const ux = Math.cos(angle), uz = Math.sin(angle);
    for (const edge of [-16, 0, 16]) {
      // towards the camera from the tower's middle and from both its edges
      for (let t = 0.1; t <= 1.05; t += 0.05) {
        const aside = edge * Math.max(0, 1 - t);
        const p: Pt = [at[0] + ux * distance * t - uz * aside, at[1] + uz * distance * t + ux * aside];
        if (pointInPolygon(p, own)) continue;
        const y = targetY + (cameraY - targetY) * t;
        if (near.some((b) => b.h + 6 > y && pointInPolygon(p, b.pts))) blocked++;
      }
    }
    if (blocked < least) {
      least = blocked;
      best = angle;
    }
    if (least === 0) break;
  }
  return best;
}

/** Gives merged city meshes a bounds tree so hover raycasts stay fast. */
export function withBoundsTree<T extends { roofs: THREE.BufferGeometry; walls: THREE.BufferGeometry }>(g: T): T {
  g.roofs.computeBoundsTree();
  g.walls.computeBoundsTree();
  return g;
}
