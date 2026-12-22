import * as THREE from "three";
import { gridHeight, loadElevation, type Grid } from "@/lib/elevation";
import type { SurroundingsData } from "./surroundingsGeometry";

/**
 * The real ground (lib/elevation.ts) and everything that stands or lies on it. Coordinates are metres from
 * the metro origin, x east and z south; heights are metres above the sea. Flat layers of a model are cut
 * along exactly the triangles of its surface, so that ground, paving, roads and paint keep their few
 * centimetres of distance and never poke through each other on a slope.
 */
interface LevelGrid extends Grid {
  /** Cells that are not level, added up from the north-west corner: tells in no time whether an area is level. */
  uneven: Uint32Array;
}

function withLevels(g: Grid): LevelGrid {
  const { nx, ny, h } = g;
  const uneven = new Uint32Array(nx * ny);
  for (let j = 1; j < ny; j++) {
    let row = 0;
    for (let i = 1; i < nx; i++) {
      const k = j * nx + i, a = h[k];
      if (h[k - 1] !== a || h[k - nx] !== a || h[k - nx - 1] !== a) row++;
      uneven[k] = uneven[k - nx] + row;
    }
  }
  return { ...g, uneven };
}

/** Valleys narrower than about 2r cells filled in: the line a bridge takes from bank to bank. */
function closing(g: Grid, r: number): Float32Array {
  const pass = (src: Float32Array, along: "x" | "z", pick: (a: number, b: number) => number) => {
    const out = new Float32Array(src.length);
    const [n, m, d, e] = along === "x" ? [g.nx, g.ny, 1, g.nx] : [g.ny, g.nx, g.nx, 1];
    for (let j = 0; j < m; j++) {
      for (let i = 0; i < n; i++) {
        let best = src[j * e + i * d];
        for (let q = Math.max(0, i - r); q <= Math.min(n - 1, i + r); q++) best = pick(best, src[j * e + q * d]);
        out[j * e + i * d] = best;
      }
    }
    return out;
  };
  return pass(pass(pass(pass(g.h, "x", Math.max), "z", Math.max), "x", Math.min), "z", Math.min);
}

/** Bridges leave the ground between these deck heights (metres over it). */
const DECK: readonly [number, number] = [0.3, 2.5];
/** Pieces of a surface smaller than this follow the ground at their corners only. */
const SMALL_M = 3;

export class Ground {
  private readonly bridges: Float32Array;

  constructor(
    readonly fine: LevelGrid,
    private readonly wide: LevelGrid | null,
  ) {
    this.bridges = closing(fine, 3);
  }

  /** The same ground with the land out to 50 km round it. */
  withLand(t: SurroundingsData["terrain"]): Ground {
    return new Ground(this.fine, withLevels({ nx: t.n, ny: t.n, x0: -t.half, z0: -t.half, step: (2 * t.half) / (t.n - 1), h: Float32Array.from(t.h) }));
  }

  private inFine(x: number, z: number): boolean {
    const g = this.fine;
    return x >= g.x0 && z >= g.z0 && x <= g.x0 + (g.nx - 1) * g.step && z <= g.z0 + (g.ny - 1) * g.step;
  }

  /** Metres above mean sea level. */
  height(x: number, z: number): number {
    const g = this.wide && !this.inFine(x, z) ? this.wide : this.fine;
    return gridHeight(g, x, z);
  }

  /** Where something `up` metres over the street stands: a deck keeps level over a river's valley. */
  deck(x: number, z: number, up: number): number {
    const low = this.height(x, z);
    const w = THREE.MathUtils.smoothstep(up, DECK[0], DECK[1]);
    if (w === 0 || !this.inFine(x, z)) return low + up;
    return low + (gridHeight(this.fine, x, z, this.bridges) - low) * w + up;
  }

  /**
   * Lays a geometry whose heights are over flat ground onto the real ground, cut along its triangles.
   * Returns a new geometry.
   */
  drape(src: THREE.BufferGeometry, { small = SMALL_M, decks = false } = {}): THREE.BufferGeometry {
    const pos = src.getAttribute("position");
    const names = Object.keys(src.attributes);
    const attrs = names.map((n) => src.getAttribute(n));
    const n = pos.count;
    const rise = (x: number, z: number, y: number) => (decks ? this.deck(x, z, y) : this.height(x, z) + y);
    const index = src.index;
    const count = index ? index.count : n;
    const keep: number[] = [];
    const extra: number[][] = attrs.map(() => []);
    let added = 0;
    const at = [0, 0, 0];
    // a corner of a cut piece: its share of the triangle's second and third corner
    const addCorner = (s: number, t: number) => {
      const r = 1 - s - t;
      attrs.forEach((a, k) => {
        for (let c = 0; c < a.itemSize; c++) extra[k].push(a.getComponent(at[0], c) * r + a.getComponent(at[1], c) * s + a.getComponent(at[2], c) * t);
      });
      return n + added++;
    };
    const X = [0, 0, 0], Z = [0, 0, 0];
    const emit = (piece: number[]) => {
      const first = addCorner(piece[0], piece[1]);
      let last = addCorner(piece[2], piece[3]);
      for (let i = 4; i < piece.length; i += 2) {
        const next = addCorner(piece[i], piece[i + 1]);
        keep.push(first, last, next);
        last = next;
      }
    };
    /** Cuts a convex piece where value(x, z) passes whole numbers (or the one given), and hands on the parts. */
    const cut = (piece: number[], value: (x: number, z: number) => number, next: (p: number[]) => void, only?: number) => {
      const val = (p: number[], i: number) => {
        const s = p[i], t = p[i + 1], r = 1 - s - t;
        return value(X[0] * r + X[1] * s + X[2] * t, Z[0] * r + Z[1] * s + Z[2] * t);
      };
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < piece.length; i += 2) {
        const v = val(piece, i);
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
      const EPS = 1e-5;
      let rest = piece;
      for (let k = only ?? Math.floor(lo + EPS) + 1; k < hi - EPS && k > lo + EPS; k++) {
        const below: number[] = [], above: number[] = [];
        const m = rest.length;
        for (let i = 0; i < m; i += 2) {
          const j = (i + 2) % m;
          const a = val(rest, i) - k, b = val(rest, j) - k;
          if (a <= EPS) below.push(rest[i], rest[i + 1]);
          if (a >= -EPS) above.push(rest[i], rest[i + 1]);
          if ((a < -EPS && b > EPS) || (a > EPS && b < -EPS)) {
            const f = a / (a - b);
            const s = rest[i] + (rest[j] - rest[i]) * f, t = rest[i + 1] + (rest[j + 1] - rest[i + 1]) * f;
            below.push(s, t);
            above.push(s, t);
          }
        }
        if (below.length >= 6) next(below);
        rest = above;
        if (only !== undefined) break;
      }
      if (rest.length >= 6) next(rest);
    };
    const onto = (g: LevelGrid, piece: number[]) => {
      const U = (x: number) => (x - g.x0) / g.step, V = (_: number, z: number) => (z - g.z0) / g.step;
      let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
      for (let i = 0; i < piece.length; i += 2) {
        const s = piece[i], t = piece[i + 1], r = 1 - s - t;
        const u = U(X[0] * r + X[1] * s + X[2] * t), v = V(0, Z[0] * r + Z[1] * s + Z[2] * t);
        u0 = Math.min(u0, u); u1 = Math.max(u1, u);
        v0 = Math.min(v0, v); v1 = Math.max(v1, v);
      }
      if (level(g, u0, u1, v0, v1)) return emit(piece);
      if (u1 - u0 > 9 || v1 - v0 > 9) {
        // halve big pieces first, so that wide level parts (the sea) stay whole
        const half = (p: number[]) => onto(g, p);
        if (u1 - u0 > v1 - v0) cut(piece, U, half, Math.round((u0 + u1) / 2));
        else cut(piece, V, half, Math.round((v0 + v1) / 2));
        return;
      }
      cut(piece, U, (p) => cut(p, V, (q) => cut(q, (x, z) => U(x) + V(0, z), emit)));
    };
    const f = this.fine, w = this.wide;
    const fx1 = f.x0 + (f.nx - 1) * f.step, fz1 = f.z0 + (f.ny - 1) * f.step;
    for (let i = 0; i + 2 < count; i += 3) {
      for (let k = 0; k < 3; k++) {
        at[k] = index ? index.getX(i + k) : i + k;
        X[k] = pos.getX(at[k]);
        Z[k] = pos.getZ(at[k]);
      }
      const x0 = Math.min(X[0], X[1], X[2]), x1 = Math.max(X[0], X[1], X[2]), z0 = Math.min(Z[0], Z[1], Z[2]), z1 = Math.max(Z[0], Z[1], Z[2]);
      if (x1 - x0 < small && z1 - z0 < small) {
        keep.push(at[0], at[1], at[2]);
        continue;
      }
      const inside = x0 >= f.x0 && x1 <= fx1 && z0 >= f.z0 && z1 <= fz1;
      const g = inside || !w ? f : w;
      const u0 = Math.floor((x0 - g.x0) / g.step), v0 = Math.floor((z0 - g.z0) / g.step);
      if (Math.floor((x1 - g.x0) / g.step) === u0 && Math.floor((z1 - g.z0) / g.step) === v0 && (inside || !w || x0 > fx1 || x1 < f.x0 || z0 > fz1 || z1 < f.z0)) {
        // within one cell: whole if it does not cross the cell's diagonal
        const d = [0, 1, 2].map((k) => (X[k] - g.x0) / g.step - u0 + (Z[k] - g.z0) / g.step - v0);
        if (Math.max(...d) <= 1.0001 || Math.min(...d) >= 0.9999) {
          keep.push(at[0], at[1], at[2]);
          continue;
        }
      }
      const whole = [0, 0, 1, 0, 0, 1];
      if (inside || !w) onto(f, whole);
      else {
        // across the edge of Metro Manila's own grid: cut along that edge
        cut(whole, (x) => (x - f.x0) / f.step, (a) => cut(a, (x) => (x - fx1) / f.step, (b) => cut(b, (_, z) => (z - f.z0) / f.step, (c) => cut(c, (_, z) => (z - fz1) / f.step, (p) => {
          let cx = 0, cz = 0;
          for (let q = 0; q < p.length; q += 2) {
            cx += X[0] * (1 - p[q] - p[q + 1]) + X[1] * p[q] + X[2] * p[q + 1];
            cz += Z[0] * (1 - p[q] - p[q + 1]) + Z[1] * p[q] + Z[2] * p[q + 1];
          }
          onto(this.inFine((cx * 2) / p.length, (cz * 2) / p.length) ? f : w, p);
        }, 0), 0), 0), 0);
      }
    }
    const out = new THREE.BufferGeometry();
    names.forEach((name, k) => {
      const a = attrs[k];
      const data = new Float32Array((n + added) * a.itemSize);
      for (let i = 0, q = 0; i < n; i++) for (let c = 0; c < a.itemSize; c++) data[q++] = a.getComponent(i, c);
      data.set(extra[k], n * a.itemSize);
      if (name === "position") for (let q = 0; q < data.length; q += 3) data[q + 1] = rise(data[q], data[q + 2], data[q + 1]);
      out.setAttribute(name, new THREE.BufferAttribute(data, a.itemSize));
    });
    out.setIndex(n + added > 65535 ? new THREE.Uint32BufferAttribute(keep, 1) : new THREE.Uint16BufferAttribute(keep, 1));
    return out;
  }
}

/** Is every cell the area touches level, and so all of it at one height? */
function level(g: LevelGrid, u0: number, u1: number, v0: number, v1: number): boolean {
  const clampI = (i: number) => Math.max(0, Math.min(g.nx - 1, i)), clampJ = (j: number) => Math.max(0, Math.min(g.ny - 1, j));
  const a = clampI(Math.floor(u0 + 1e-4)), b = clampI(Math.ceil(u1 - 1e-4)), c = clampJ(Math.floor(v0 + 1e-4)), d = clampJ(Math.ceil(v1 - 1e-4));
  const s = g.uneven;
  return s[d * g.nx + b] - s[c * g.nx + b] - s[d * g.nx + a] + s[c * g.nx + a] === 0;
}

let pending: Promise<Ground> | null = null;

/** Metro Manila's ground, downloaded once. Without the file (or in an old browser) it is flat at sea level. */
export function loadGround(): Promise<Ground> {
  pending ??= loadElevation().then((g) => new Ground(withLevels(g ?? { nx: 2, ny: 2, x0: -20000, z0: -20000, step: 40000, h: new Float32Array(4) }), null));
  return pending;
}
