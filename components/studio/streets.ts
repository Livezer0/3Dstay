import type { HoverInfo } from "./buildingIndex";

/** A piece of a street: its middle line in metres from the metro origin (x east, z south). */
export interface StreetLine {
  /** Width of the carriageway. */
  w: number;
  /** x, z per point. */
  p: Float32Array;
  /** Height of the deck over the ground per point (flyovers only). */
  y: Float32Array | null;
}

/** A named street of a district, all its pieces together. */
export interface Street {
  name: string;
  /** 0 expressway, 1 main road, 2 through road, 3 street, 4 lane, 5 walking street. */
  rank: number;
  /** Another name in use, e.g. Buendia. */
  also?: string;
  formerly?: string;
  lines: StreetLine[];
}

const KIND = ["Expressway", "Main road", "Avenue or through road", "Street", "Lane", "Walking street"] as const;

export function describeStreet(s: Street): HoverInfo {
  const names = [s.also && `also called ${s.also}`, s.formerly && `formerly ${s.formerly}`].filter(Boolean).join(" · ");
  return { title: s.name, detail: KIND[s.rank], design: names && names[0].toUpperCase() + names.slice(1), hint: "Click to keep this street lit up" };
}

const isNumbers = (v: unknown): v is number[] => Array.isArray(v) && v.every((n) => typeof n === "number");

/** Parses public/models/<slug>.streets.json (scripts/blender/streets.py; decimetres). */
export function parseStreets(v: unknown): Street[] {
  const list = typeof v === "object" && v !== null ? (v as { streets?: unknown }).streets : undefined;
  if (!Array.isArray(list)) return [];
  const metres = (a: number[]) => Float32Array.from(a, (n) => n / 10);
  const out: Street[] = [];
  for (const raw of list) {
    if (typeof raw !== "object" || raw === null) continue;
    const r = raw as { n?: unknown; k?: unknown; a?: unknown; f?: unknown; l?: unknown };
    if (typeof r.n !== "string" || typeof r.k !== "number" || !(r.k in KIND) || !Array.isArray(r.l)) continue;
    const lines: StreetLine[] = [];
    for (const l of r.l as unknown[]) {
      if (typeof l !== "object" || l === null) continue;
      const { w, p, y } = l as { w?: unknown; p?: unknown; y?: unknown };
      if (typeof w !== "number" || !isNumbers(p) || p.length < 4) continue;
      lines.push({ w: w / 10, p: metres(p), y: isNumbers(y) && y.length === p.length / 2 ? metres(y) : null });
    }
    if (lines.length) out.push({ name: r.n, rank: r.k, also: typeof r.a === "string" ? r.a : undefined, formerly: typeof r.f === "string" ? r.f : undefined, lines });
  }
  return out;
}

const CELL = 40;
/** A deck lower than this over the ground counts as the ground itself (metres). */
const DECK_M = 1.5;

/** Finds the street at a point. */
export class StreetIndex {
  private readonly cells = new Map<number, { street: Street; line: StreetLine; i: number }[]>();
  /** The highest deck, metres over the ground. */
  readonly top: number = 0;

  constructor(readonly streets: readonly Street[]) {
    for (const street of streets) {
      for (const line of street.lines) {
        const { p, y } = line;
        const pad = line.w / 2 + BESIDE_M;
        if (y) this.top = Math.max(this.top, ...y);
        for (let i = 0; i + 3 < p.length; i += 2) {
          const x0 = Math.floor((Math.min(p[i], p[i + 2]) - pad) / CELL), x1 = Math.floor((Math.max(p[i], p[i + 2]) + pad) / CELL);
          const z0 = Math.floor((Math.min(p[i + 1], p[i + 3]) - pad) / CELL), z1 = Math.floor((Math.max(p[i + 1], p[i + 3]) + pad) / CELL);
          for (let cx = x0; cx <= x1; cx++) {
            for (let cz = z0; cz <= z1; cz++) {
              const key = cellKey(cx, cz);
              const list = this.cells.get(key);
              if (list) list.push({ street, line, i });
              else this.cells.set(key, [{ street, line, i }]);
            }
          }
        }
      }
    }
  }

  /**
   * The street whose surface is at the point: the one the point lies deepest in, and `beside` metres next
   * to it count too (BESIDE_M at most). `up`: height over the ground, for the decks of flyovers, which are found `reach` metres above or below.
   */
  find(x: number, z: number, { up = 0, reach = DECK_M, beside = PAVEMENT_M, only }: { up?: number; reach?: number; beside?: number; only?: Street } = {}): Street | null {
    let best: Street | null = null, least = beside;
    for (const { street, line, i } of this.cells.get(cellKey(Math.floor(x / CELL), Math.floor(z / CELL))) ?? []) {
      if (only && street !== only) continue;
      const { p, y } = line;
      const ax = p[i], az = p[i + 1], dx = p[i + 2] - ax, dz = p[i + 3] - az;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
      const d = Math.hypot(x - ax - t * dx, z - az - t * dz) - line.w / 2;
      if (d >= least) continue;
      const deck = y ? y[i / 2] + (y[i / 2 + 1] - y[i / 2]) * t : 0;
      if (Math.abs(deck - up) > reach) continue;
      best = street;
      least = d;
    }
    return best;
  }
}

/** Pavement on each side that counts as the street (metres). */
export const PAVEMENT_M = 3;
/** Farthest beside a street that it can still be found (metres). */
export const BESIDE_M = 14;

const cellKey = (cx: number, cz: number) => (cx + 5000) * 10000 + cz + 5000;

/** A place where a street's name can stand. */
export interface Anchor {
  street: Street;
  x: number;
  z: number;
  /** Height over the ground. */
  up: number;
  /** Which way the street runs here (unit length). */
  dx: number;
  dz: number;
}

const ANCHOR_M = 35;

/** Places for names all along the streets. */
export function anchorsOf(streets: readonly Street[]): Anchor[] {
  const out: Anchor[] = [];
  for (const street of streets) {
    for (const { p, y } of street.lines) {
      let total = 0;
      for (let i = 0; i + 3 < p.length; i += 2) total += Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]);
      const n = Math.max(1, Math.round(total / ANCHOR_M));
      let next = total / n / 2, gone = 0;
      for (let i = 0; i + 3 < p.length; i += 2) {
        const dx = p[i + 2] - p[i], dz = p[i + 3] - p[i + 1];
        const len = Math.hypot(dx, dz);
        for (; len > 0 && next <= gone + len; next += total / n) {
          const t = (next - gone) / len;
          out.push({ street, x: p[i] + dx * t, z: p[i + 1] + dz * t, up: y ? y[i / 2] + (y[i / 2 + 1] - y[i / 2]) * t : 0, dx: dx / len, dz: dz / len });
        }
        gone += len;
      }
    }
  }
  return out;
}
