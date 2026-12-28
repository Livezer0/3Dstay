import * as THREE from "three";
import { polygonArea, type Pt } from "@/lib/city";
import { atmosphere, LAMP_LIGHT_GLSL } from "./atmosphere";
import type { NamedFootprint } from "./buildingIndex";
import { dice, NearInstances } from "./nearInstances";
import { roofColour } from "./roofColours";

/**
 * The small houses of the open district. The map knows their outlines and hardly anything else (nearly all have the
 * same assumed height), so the look is the site's own, after the drone photos of Guadalupe, Cembo and Barangka:
 * rows of narrow lots (detached houses on the wide plots of the villages) with one to four storeys each, patched sheet roofs of low pitch, open roof decks with a canopy,
 * a room or a tank, raw block walls beside painted ones. Outlines and places stay the map's.
 * Buildings with a name, a photo or a check are never touched.
 */

const HOME_KINDS = new Set(["house", "residential", "detached", "terrace", "shed", "hut", "yes", "semidetached_house"]);
const STOREY = 2.9;
/** The height the build script writes where nothing is known. */
const ASSUMED_H = 7;

export function isHome(b: NamedFootprint): boolean {
  if (b.checked || b.name || b.seen || b.h > 12 || (b.kind && !HOME_KINDS.has(b.kind))) return false;
  const area = polygonArea(b.pts);
  return area > 9 && area < 520;
}

/** The rectangle around a footprint that lies along its longest wall. */
export function longAxis(pts: Pt[]) {
  let best = 0, ux = 1, uz = 0, area = 0;
  for (let i = 0, k = pts.length - 1; i < pts.length; k = i++) {
    const dx = pts[i][0] - pts[k][0], dz = pts[i][1] - pts[k][1], l = Math.hypot(dx, dz);
    area += pts[k][0] * pts[i][1] - pts[i][0] * pts[k][1];
    if (l > best) {
      best = l;
      ux = dx / l;
      uz = dz / l;
    }
  }
  if (best === 0) return null;
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const [x, z] of pts) {
    const u = x * ux + z * uz, v = -x * uz + z * ux;
    u0 = Math.min(u0, u); u1 = Math.max(u1, u);
    v0 = Math.min(v0, v); v1 = Math.max(v1, v);
  }
  const u = (u0 + u1) / 2, v = (v0 + v1) / 2;
  return { cx: u * ux - v * uz, cz: u * uz + v * ux, ux, uz, hl: (u1 - u0) / 2, hw: (v1 - v0) / 2, area: Math.abs(area) / 2 };
}

const WALL = 0, BLANK = 1, SHEET = 2, DECK = 3, PLAIN = 4;
type P3 = readonly [number, number, number];

/** Wall paint in the photos, with its share. The first is bare block and plaster. */
const PAINTS: [string, number][] = [
  ["#96948e", 0.18], ["#b0ada6", 0.12], ["#d3cfc5", 0.2], ["#dbd5c4", 0.11], ["#c5b596", 0.07], ["#e2e2de", 0.11],
  ["#a9b9a2", 0.04], ["#8fb0b3", 0.04], ["#c99a8b", 0.04], ["#cdb164", 0.03], ["#6f8ba3", 0.02], ["#9a5a48", 0.03], ["#5f6a68", 0.02],
];
const RUST = ["#7a5442", "#8a6650", "#6b4c40", "#9a8375"].map((c) => new THREE.Color(c));

const PAINT = PAINTS.map(([hex, share]) => ({ color: new THREE.Color(hex), share }));

function choose(r: number): THREE.Color {
  let run = 0;
  for (const { color, share } of PAINT) if (r < (run += share)) return color.clone();
  return PAINT[0].color.clone();
}

/** Collects the houses of one square of the map. Everything is packed small: a district has some ten thousand of them. */
class Block {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly col: number[] = [];
  readonly look: number[] = [];
  readonly idx: number[] = [];

  /** Corners counter-clockwise from outside; `at`: metres across and up (walls) or down the slope (sheets) of each. */
  face(c: P3[], at: (readonly [number, number])[], kind: number, paint: THREE.Color, own: number) {
    const [a, b, d] = [c[0], c[1], c[c.length - 1]];
    const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], f = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    const first = this.pos.length / 3;
    const k = paint.getHex();
    // walls carry their height too, so that no window is cut off by the roof
    const z = kind + 8 * (kind <= BLANK ? Math.round(Math.max(0, ...at.map((p) => p[1])) * 10) : 0);
    c.forEach((p, i) => {
      this.pos.push(...p);
      this.nor.push((n[0] / l) * 127, (n[1] / l) * 127, (n[2] / l) * 127, 0);
      this.col.push(k >> 16, (k >> 8) & 255, k & 255, 255);
      this.look.push(Math.round(at[i][0] * 100), Math.round(at[i][1] * 100), z, Math.round(own * 32000));
    });
    for (let i = 1; i + 1 < c.length; i++) this.idx.push(first, first + i, first + i + 1);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute("normal", new THREE.BufferAttribute(new Int8Array(this.nor), 4, true));
    g.setAttribute("paint", new THREE.BufferAttribute(new Uint8Array(this.col), 4, true));
    g.setAttribute("look", new THREE.BufferAttribute(new Int16Array(this.look), 4));
    g.setIndex(this.idx);
    return g;
  }
}

/** One house: a frame lying along its lot, y from its own street level. */
class Lot {
  constructor(private readonly to: Block, private readonly o: P3, private readonly ux: number, private readonly uz: number, readonly own: number) {}

  p(u: number, y: number, v: number): P3 {
    return [this.o[0] + u * this.ux - v * this.uz, this.o[1] + y, this.o[2] + u * this.uz + v * this.ux];
  }

  /** Walls round a rectangle, with a height at each corner: (u0,v0), (u1,v0), (u1,v1), (u0,v1). */
  walls(r: Rect, y0: number, tops: readonly [number, number, number, number], paint: THREE.Color, sides: readonly number[]) {
    const c = [[r.u0, r.v0], [r.u1, r.v0], [r.u1, r.v1], [r.u0, r.v1]] as const;
    for (let i = 0; i < 4; i++) {
      const k = (i + 1) % 4, [au, av] = c[i], [bu, bv] = c[k];
      const w = Math.hypot(bu - au, bv - av);
      // outside is to the right of the way round, seen from above with v down
      this.to.face([this.p(bu, y0, bv), this.p(au, y0, av), this.p(au, tops[i], av), this.p(bu, tops[k], bv)], [[w, y0], [0, y0], [0, tops[i]], [w, tops[k]]], sides[i], paint, (this.own + i * 0.217) % 1);
    }
  }

  /** A sloping sheet over a rectangle. `fall`: the side it falls to. */
  sheet(r: Rect, high: number, low: number, fall: "front" | "back" | "left" | "right", paint: THREE.Color, thick = 0.12) {
    const { u0, u1, v0, v1 } = r;
    // the high edge's ends, then the low edge's
    const e = { back: [u0, v0, u1, v0, u1, v1, u0, v1], front: [u1, v1, u0, v1, u0, v0, u1, v0], right: [u0, v1, u0, v0, u1, v0, u1, v1], left: [u1, v0, u1, v1, u0, v1, u0, v0] }[fall];
    const w = Math.hypot(e[2] - e[0], e[3] - e[1]), run = Math.hypot(e[4] - e[2], e[5] - e[3], high - low);
    this.lid([this.p(e[0], high, e[1]), this.p(e[2], high, e[3]), this.p(e[4], low, e[5]), this.p(e[6], low, e[7])], [[0, 0], [w, 0], [w, run], [0, run]], paint, SHEET, thick);
  }

  /** A roof falling to all four sides. */
  hip(r: Rect, low: number, rise: number, paint: THREE.Color) {
    const { u0, u1, v0, v1 } = r, half = Math.min(u1 - u0, v1 - v0) / 2, run = Math.hypot(half, rise), along = u1 - u0 > v1 - v0;
    const a: P3 = along ? this.p(u0 + half, low + rise, (v0 + v1) / 2) : this.p((u0 + u1) / 2, low + rise, v0 + half);
    const b: P3 = along ? this.p(u1 - half, low + rise, (v0 + v1) / 2) : this.p((u0 + u1) / 2, low + rise, v1 - half);
    const c = [this.p(u0, low, v0), this.p(u1, low, v0), this.p(u1, low, v1), this.p(u0, low, v1)];
    const long = Math.max(u1 - u0, v1 - v0), short = 2 * half;
    const plane = (p: P3, q: P3, x: P3, y: P3) => this.lid([p, q, x, y], [[0, run], [long, run], [long - half, 0], [half, 0]], paint, SHEET, 0);
    const end = (p: P3, q: P3, x: P3) => this.lid([p, q, x], [[0, run], [short, run], [half, 0]], paint, SHEET, 0);
    if (along) {
      plane(c[0], c[1], b, a);
      plane(c[2], c[3], a, b);
      end(c[1], c[2], b);
      end(c[3], c[0], a);
    } else {
      plane(c[1], c[2], b, a);
      plane(c[3], c[0], a, b);
      end(c[0], c[1], a);
      end(c[2], c[3], b);
    }
  }

  /** The inside of a parapet, and its top. */
  inside(a: P3, b: P3, c: P3, d: P3, paint: THREE.Color) {
    this.to.face([a, b, c, d], [[0, 0], [1, 0], [1, 1], [0, 1]], PLAIN, paint, this.own);
  }

  /** The two wall ends under a ridge along u, or along v (`turn`). */
  gable(r: Rect, H: number, top: number, turn: boolean, paint: THREE.Color) {
    const mu = (r.u0 + r.u1) / 2, mv = (r.v0 + r.v1) / 2;
    const end = (a: P3, b: P3, c: P3, w: number) => this.to.face([a, b, c], [[0, H], [w, H], [w / 2, top]], BLANK, paint, this.own);
    if (turn) {
      end(this.p(r.u1, H, r.v0), this.p(r.u0, H, r.v0), this.p(mu, top, r.v0), r.u1 - r.u0);
      end(this.p(r.u0, H, r.v1), this.p(r.u1, H, r.v1), this.p(mu, top, r.v1), r.u1 - r.u0);
    } else {
      end(this.p(r.u0, H, r.v0), this.p(r.u0, H, r.v1), this.p(r.u0, top, mv), r.v1 - r.v0);
      end(this.p(r.u1, H, r.v1), this.p(r.u1, H, r.v0), this.p(r.u1, top, mv), r.v1 - r.v0);
    }
  }

  /** A house on an outline of any shape, level on top; points in the model's own metres. */
  outline(pts: Pt[], H: number, paint: THREE.Color, roof: THREE.Color) {
    const ring = pts.map(([x, z]) => new THREE.Vector2(x, z));
    if (THREE.ShapeUtils.isClockWise(ring)) ring.reverse();
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length], w = a.distanceTo(b);
      this.to.face([this.p(b.x, -1.4, b.y), this.p(a.x, -1.4, a.y), this.p(a.x, H, a.y), this.p(b.x, H, b.y)], [[w, -1.4], [0, -1.4], [0, H], [w, H]], w > 3 ? WALL : BLANK, paint, (this.own + i * 0.217) % 1);
    });
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(ring, [])) {
      const t = [ring[a], ring[b], ring[c]];
      this.lid(t.map((q) => this.p(q.x, H, q.y)), t.map((q) => [q.x % 300, q.y % 300] as const), roof, DECK, 0);
    }
  }

  /** A slab whose top faces up whichever way round its corners come, with its edge. */
  lid(c: P3[], at: (readonly [number, number])[], paint: THREE.Color, kind: number, thick: number) {
    const area = c.reduce((s, p, i) => {
      const q = c[(i + 1) % c.length];
      return s + p[0] * q[2] - q[0] * p[2];
    }, 0);
    if (area > 0) {
      c = [...c].reverse();
      at = [...at].reverse();
    }
    this.to.face(c, at, kind, paint, this.own);
    if (thick <= 0) return;
    const under = (p: P3): P3 => [p[0], p[1] - thick, p[2]];
    for (let i = 0; i < c.length; i++) {
      const k = (i + 1) % c.length;
      this.to.face([under(c[i]), under(c[k]), c[k], c[i]], [[0, 0], [1, 0], [1, 0], [0, 0]], PLAIN, SHADE, this.own);
    }
  }
}

const SHADE = new THREE.Color("#5d5a55");
const CONCRETE = new THREE.Color("#8b8881");
interface Rect {
  u0: number;
  u1: number;
  v0: number;
  v1: number;
}
const grow = (r: Rect, by: number): Rect => ({ u0: r.u0 - by, u1: r.u1 + by, v0: r.v0 - by, v1: r.v1 + by });

/** What stands on and beside the houses, drawn as instances near the camera (HomeLife.tsx): in the model's own metres. */
export type Extra = "sheet" | "box" | "drum" | "tree";
export interface Extras {
  add(kind: Extra, x: number, y: number, z: number, yaw: number, tilt: number, size: P3, color: THREE.Color): void;
}

const STEEL = new THREE.Color("#aeb2b4"), BLUE = new THREE.Color("#3f6f9c"), UNIT = new THREE.Color("#c9c8c2"), DARK = new THREE.Color("#4a4743");
const CLOTH = ["#d5d7da", "#8e3038", "#37588a", "#c9a24a", "#dcdcdc", "#3c6b55"].map((c) => new THREE.Color(c));

/** Roofs that lie over one part of a house, with its walls. `seen`: the colour a photo gives this roof. */
function house(l: Lot, r: Rect, storeys: number, y0: number, r01: () => number, paint: THREE.Color, sides: number[], seen: THREE.Color | null, extras: Extras, yaw: number) {
  const w = r.u1 - r.u0, d = r.v1 - r.v0, H = storeys * STOREY + (r01() - 0.5) * 0.7;
  const roof = seen ?? (r01() < 0.11 ? RUST[Math.floor(r01() * RUST.length)] : roofColour(r01())).clone().multiplyScalar(0.72 + r01() * 0.38);
  const across = w > d; // the short way down
  const kind = r01();
  const put = (k: Extra, u: number, y: number, v: number, size: P3, color: THREE.Color, turn = 0, tilt = 0) => {
    const [x, h, z] = l.p(u, y, v);
    extras.add(k, x, h, z, yaw + turn, tilt, size, color);
  };
  const inU = (m: number) => r.u0 + m + r01() * Math.max(0, w - 2 * m), inV = (m: number) => r.v0 + m + r01() * Math.max(0, d - 2 * m);
  if (kind < 0.36 && storeys >= 2 && w > 3.4 && d > 3.4 && !seen) {
    // a concrete deck with a parapet, used as a yard: a canopy over part of it, a room, washing, a tank
    const lip = 0.5 + r01() * 0.6;
    l.walls(r, y0, [H + lip, H + lip, H + lip, H + lip], paint, sides);
    const c = [l.p(r.u0, H + lip, r.v0), l.p(r.u1, H + lip, r.v0), l.p(r.u1, H + lip, r.v1), l.p(r.u0, H + lip, r.v1)];
    const i = grow(r, -0.18);
    const deck = r01() < 0.25 ? roofColour(r01()).clone().lerp(CONCRETE, 0.55) : CONCRETE.clone().multiplyScalar(0.6 + r01() * 0.45);
    // the parapet's top is drawn as a frame of thin boxes only near by; from above the lip's inside shades the deck
    l.lid([l.p(i.u0, H + 0.02, i.v0), l.p(i.u1, H + 0.02, i.v0), l.p(i.u1, H + 0.02, i.v1), l.p(i.u0, H + 0.02, i.v1)], [[0, 0], [w, 0], [w, d], [0, d]], deck, DECK, 0);
    const inner = [l.p(i.u0, H, i.v0), l.p(i.u1, H, i.v0), l.p(i.u1, H, i.v1), l.p(i.u0, H, i.v1)], rim = [l.p(i.u0, H + lip, i.v0), l.p(i.u1, H + lip, i.v0), l.p(i.u1, H + lip, i.v1), l.p(i.u0, H + lip, i.v1)];
    for (let k = 0; k < 4; k++) {
      const n = (k + 1) % 4;
      l.inside(inner[k], inner[n], rim[n], rim[k], paint);
      l.inside(rim[k], rim[n], c[n], c[k], paint);
    }
    const share = 0.35 + r01() * 0.4, first = r01() < 0.5;
    const part: Rect = across ? { ...i, u0: first ? i.u0 : i.u1 - w * share, u1: first ? i.u0 + w * share : i.u1 } : { ...i, v0: first ? i.v0 : i.v1 - d * share, v1: first ? i.v0 + d * share : i.v1 };
    const up = H + 2.2 + r01() * 0.4, what = r01();
    if (what < 0.42) {
      l.walls(part, H, [up + 0.3, up + 0.3, up, up], r01() < 0.5 ? paint : choose(r01()), [WALL, BLANK, WALL, BLANK]);
      l.sheet(grow(part, 0.35), up + 0.42, up + 0.06, "back", roof);
    } else if (what < 0.78) {
      l.sheet(grow(part, 0.3), up + 0.35, up, across ? "back" : "right", roof, 0.08);
      for (const [u, v] of [[part.u0, part.v0], [part.u1, part.v0], [part.u1, part.v1], [part.u0, part.v1]]) put("box", u, H, v, [0.1, up - H, 0.1], DARK);
    }
    if (what > 0.4 && r01() < 0.6) for (let k = 0, u = inU(1), v = inV(0.8); k < 4; k++) put("box", u + k * 0.55, H + 0.9, v, [0.45, 0.8, 0.04], CLOTH[Math.floor(r01() * CLOTH.length)]);
    if (r01() < 0.5) {
      const s = 1 + r01() * 0.5, v = inV(0.9), u = inU(0.9);
      put("box", u, H, v, [0.9, 0.7, 0.9], DARK);
      put("drum", u, H + 0.7, v, [s, s * 1.2, s], r01() < 0.75 ? STEEL : BLUE);
    }
    for (let k = 0; k < 3; k++) if (r01() < 0.6) put("box", inU(0.5), H, inV(0.5), [0.4 + r01() * 1.1, 0.3 + r01() * 0.8, 0.4 + r01() * 0.7], CLOTH[Math.floor(r01() * CLOTH.length)].clone().lerp(DARK, 0.6));
  } else if (kind < 0.74 || Math.min(w, d) < 3) {
    // one plane falling to the street or the back
    const rise = Math.min(1.5, Math.min(w, d) * (0.1 + r01() * 0.13)), back = r01() < 0.5;
    const eave = grow(r, 0.25 + r01() * 0.35);
    if (across) {
      l.walls(r, y0, back ? [H, H, H + rise, H + rise] : [H + rise, H + rise, H, H], paint, sides);
      l.sheet(eave, H + rise + 0.12, H + 0.04, back ? "front" : "back", roof);
    } else {
      l.walls(r, y0, [H + rise, H, H, H + rise], paint, sides);
      l.sheet(eave, H + rise + 0.12, H + 0.04, "right", roof);
    }
  } else {
    // a ridge along the longer side, sometimes with the halves sheeted at different times
    const half = Math.min(w, d) / 2, rise = Math.min(2.1, half * (0.3 + r01() * 0.22)), e = 0.3 + r01() * 0.3;
    const other = r01() < 0.25 && !seen ? RUST[Math.floor(r01() * RUST.length)] : roof;
    l.walls(r, y0, [H, H, H, H], paint, sides);
    const top = H + rise, low = H - (rise * e) / half;
    if (across) {
      const m = (r.v0 + r.v1) / 2;
      l.gable(r, H, top, false, paint);
      l.sheet({ u0: r.u0 - e, u1: r.u1 + e, v0: m, v1: r.v1 + e }, top + 0.1, low + 0.1, "back", roof);
      l.sheet({ u0: r.u0 - e, u1: r.u1 + e, v0: r.v0 - e, v1: m }, top + 0.1, low + 0.1, "front", other);
    } else {
      const m = (r.u0 + r.u1) / 2;
      l.gable(r, H, top, true, paint);
      l.sheet({ u0: m, u1: r.u1 + e, v0: r.v0 - e, v1: r.v1 + e }, top + 0.1, low + 0.1, "right", roof);
      l.sheet({ u0: r.u0 - e, u1: m, v0: r.v0 - e, v1: r.v1 + e }, top + 0.1, low + 0.1, "left", other);
    }
  }
  // sheets over the doors and windows, air-con units, on the street and yard sides
  for (const [side, v, out] of [[0, r.v0, -1], [2, r.v1, 1]] as const) {
    if (sides[side] !== WALL) continue;
    if (r01() < 0.62) {
      const deep = 0.9 + r01() * 1.3, wide = w * (0.55 + r01() * 0.45), y = 2.45 + r01() * 0.35;
      put("sheet", r.u0 + wide / 2 + r01() * (w - wide), y, v + (out * deep) / 2, [wide, 0.05, deep], r01() < 0.45 ? RUST[Math.floor(r01() * RUST.length)] : roofColour(r01()), 0, out * 0.2);
    }
    for (let f = 1; f < storeys; f++) {
      const y = f * STOREY;
      if (r01() < 0.3 && w > 3) {
        // a balcony: slab, rail
        const wide = w * (0.6 + r01() * 0.4), u = (r.u0 + r.u1) / 2;
        put("box", u, y - 0.15, v + out * 0.5, [wide, 0.15, 1], CONCRETE);
        put("box", u, y, v + out * 0.98, [wide, 0.85, 0.06], r01() < 0.5 ? paint : DARK);
      } else if (r01() < 0.5) put("sheet", inU(1), y + 2.35, v + out * 0.35, [1.2 + r01() * 1.6, 0.04, 0.8], r01() < 0.5 ? STEEL : roofColour(r01()), 0, out * 0.3);
      if (r01() < 0.35) put("box", inU(0.6), y + 0.5, v + out * 0.18, [0.75, 0.5, 0.36], UNIT);
    }
  }
}

const VILLA_PAINT = ["#dcd8cd", "#e4e2dc", "#cfc6b2", "#d9cdb6", "#c9c9c4"].map((c) => new THREE.Color(c));
const VILLA_ROOF = ["#6d3f35", "#7d5443", "#4a4c4e", "#5b4a40", "#3f4f48", "#8b6a55"].map((c) => new THREE.Color(c));

/** Wide enough on both sides for a house of its own, as in the walled villages, not a row of lots. */
const isVilla = (area: number, hw: number) => area > 210 && hw > 5.5;

/** A detached house of a better-off village: clean plaster, windows all round, one hipped roof with a lower wing. */
function villa(to: Block, o: P3, ux: number, uz: number, hl: number, hw: number, r01: () => number, seen: THREE.Color | null) {
  // its number is drawn again until the shader gives it whole walls and a young roof
  let own = r01();
  for (let k = 0; k < 40 && ((own * 23.7) % 1 > 0.25 || [0, 1, 2, 3].some((i) => (((own + i * 0.217) % 1) * 58.48 + 0.137) % 1 > 0.8)); k++) own = r01();
  const l = new Lot(to, o, ux, uz, own), paint = VILLA_PAINT[Math.floor(r01() * VILLA_PAINT.length)], roof = seen ?? VILLA_ROOF[Math.floor(r01() * VILLA_ROOF.length)];
  const cut = hl * (0.15 + r01() * 0.45), left = r01() < 0.5 ? 1 : -1;
  const main: Rect = left > 0 ? { u0: -hl, u1: cut, v0: -hw, v1: hw } : { u0: -cut, u1: hl, v0: -hw, v1: hw };
  const wing: Rect = left > 0 ? { u0: cut, u1: hl, v0: -hw * 0.75, v1: hw * 0.85 } : { u0: -hl, u1: -cut, v0: -hw * 0.75, v1: hw * 0.85 };
  for (const [r, H] of [[main, 2 * STOREY], [wing, r01() < 0.6 ? STOREY : 2 * STOREY - 0.4]] as const) {
    l.walls(r, -1.4, [H, H, H, H], paint, [WALL, WALL, WALL, WALL]);
    l.hip(grow(r, 0.7), H - 0.05, Math.min(r.u1 - r.u0, r.v1 - r.v0) * 0.24, roof);
  }
}

const TILE_M = 420;

/**
 * Draws the homes among `buildings` anew, in short turns. `feet`: the ground under each; `roofs`: roof colours that
 * photos give. Returns meshes named like the model's own building meshes, so that hover and picking find them.
 */
export async function buildHomes(buildings: NamedFootprint[], feet: ArrayLike<number>, roofs: ReadonlyMap<number, THREE.Color>, extras: Extras): Promise<THREE.Mesh[]> {
  const blocks = new Map<string, Block>();
  let turn = performance.now();
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    if (!isHome(b)) continue;
    const f = longAxis(b.pts);
    if (!f) continue;
    const key = `${Math.floor(f.cx / TILE_M)},${Math.floor(f.cz / TILE_M)}`;
    let to = blocks.get(key);
    if (!to) blocks.set(key, (to = new Block()));
    const r01 = dice(i * 7 + 3);
    for (let k = 0; k < 4; k++) r01();
    const yaw = Math.atan2(-f.uz, f.ux), seen = roofs.get(i) ?? null;
    const known = Math.abs(b.h - ASSUMED_H) > 0.3 ? Math.max(1, Math.round(b.h / STOREY)) : 0;
    const storeysFor = (area: number) => {
      const p = r01();
      return known || (area < 26 ? (p < 0.55 ? 1 : 2) : p < 0.2 ? 1 : p < 0.66 ? 2 : p < 0.93 ? 3 : 4);
    };
    const at: P3 = [f.cx, feet[i], f.cz];
    if (f.area / (4 * f.hl * f.hw) < 0.8) {
      // not a rectangle: its own outline, level on top
      const lot = new Lot(to, [0, feet[i], 0], 1, 0, r01());
      lot.outline(b.pts, storeysFor(f.area) * STOREY + r01() * 0.6, choose(r01()), seen ?? (r01() < 0.6 ? CONCRETE.clone().multiplyScalar(0.6 + r01() * 0.4) : roofColour(r01()).clone()));
    } else if (isVilla(f.area, f.hw) && r01() < 0.65) villa(to, at, f.ux, f.uz, f.hl, f.hw, r01, seen);
    else {
      // a long outline is a row of houses, each with its own height, paint and roof
      const n = f.hl * 2 > 8.5 ? Math.max(2, Math.round((f.hl * 2) / (4.6 + r01() * 3.2))) : 1;
      let u = -f.hl;
      for (let k = 0; k < n; k++) {
        const u1 = k === n - 1 ? f.hl : -f.hl + ((k + 1 + (r01() - 0.5) * 0.3) * 2 * f.hl) / n;
        const lot = new Lot(to, at, f.ux, f.uz, r01());
        const r = { u0: u, u1, v0: -f.hw, v1: f.hw };
        const paint = choose(r01()).multiplyScalar(0.8 + r01() * 0.25);
        const storeys = storeysFor((u1 - u) * f.hw * 2);
        const sides = [WALL, k === n - 1 && r01() < 0.4 ? WALL : BLANK, WALL, k === 0 && r01() < 0.4 ? WALL : BLANK];
        if (f.hw * 2 > 9 && r01() < 0.6) {
          // a lower part at the back, added later
          const cut = f.hw * (r01() - 0.5) * 0.7, front = r01() < 0.5;
          const a = { ...r, v1: cut }, c = { ...r, v0: cut };
          house(lot, front ? a : c, storeys, -1.4, r01, paint, sides, seen, extras, yaw);
          house(new Lot(to, at, f.ux, f.uz, r01()), front ? c : a, Math.max(1, storeys - 1 - Math.floor(r01() * 1.4)), -1.4, r01, r01() < 0.5 ? paint : choose(r01()), sides, null, extras, yaw);
        } else house(lot, r, storeys, -1.4, r01, paint, sides, seen, extras, yaw);
        u = u1;
      }
    }
    if (performance.now() - turn > 20) {
      await new Promise((r) => setTimeout(r, 0));
      turn = performance.now();
    }
  }
  const material = homeMaterial();
  return [...blocks].map(([key, block]) => {
    const mesh = new THREE.Mesh(block.build(), material);
    mesh.name = `buildings_homes_${key}`;
    return mesh;
  });
}

/** Paint, blocks, windows, sheets and dirt, drawn from the metres each corner carries. */
function homeMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.9 });
  m.name = "homes";
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uNight: atmosphere.uNight, uNoise: atmosphere.uNoise });
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec4 paint;\nattribute vec4 look;\nvarying vec2 vLook;\nflat varying float vKind;\nflat varying float vTop;\nflat varying float vOwn;\nflat varying vec3 vPaint;\nvarying vec3 vAt;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvLook = look.xy * 0.01;\nvKind = mod( look.z, 8.0 );\nvTop = floor( look.z / 8.0 ) * 0.1;\nvOwn = look.w / 32000.0;\nvPaint = pow( paint.rgb, vec3( 2.2 ) );\nvAt = ( modelMatrix * vec4( position, 1.0 ) ).xyz;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec2 vLook;\nflat varying float vKind;\nflat varying float vTop;\nflat varying float vOwn;\nflat varying vec3 vPaint;\nvarying vec3 vAt;\nuniform float uNight;\nuniform sampler2D uNoise;\n${SHEET_GLSL}${LAMP_LIGHT_GLSL}`)
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float away = length( vViewPosition );
        float lit = 0.0;
        vec3 c = vPaint;
        if ( vKind < 1.5 ) {
          float up = vLook.y;
          vec2 w = fwidth( vLook ) + 0.01;
          float streak = texture2D( uNoise, vec2( vLook.x / 15.0 + vOwn * 7.0, up / 60.0 ) ).g;
          float blot = texture2D( uNoise, vLook / 19.0 + vOwn * 3.0 ).r;
          // side walls are often left as bare block; so is an upper floor that was added later
          float bare = vKind > 0.5 ? step( 0.52, homeOwn( 1.0 ) ) : step( 0.86, homeOwn( 1.0 ) );
          if ( up > 5.8 ) bare = max( bare, step( 0.75, homeOwn( 2.0 ) ) );
          vec3 block = vec3( 0.27, 0.265, 0.25 ) * mix( 0.8, 1.2, homeOwn( 3.0 ) );
          vec2 course = vec2( vLook.x / 0.4 + 0.5 * floor( mod( up / 0.2, 2.0 ) ), up / 0.2 );
          float fine = smoothstep( 140.0, 40.0, away );
          block *= mix( 1.0, mix( 0.86, 1.1, homeHash( floor( course ) ) ) * ( 1.0 - 0.3 * step( 0.88, max( fract( course.x ), fract( course.y ) ) ) ), fine );
          c = mix( c, block, bare );
          // the shop or garage floor is often painted or tiled in another colour
          if ( up < 2.75 && homeOwn( 4.0 ) < 0.3 ) c = mix( c, vec3( homeOwn( 5.0 ), homeOwn( 6.0 ), homeOwn( 7.0 ) ) * 0.35 + 0.05, 0.5 );
          c *= mix( 1.12, 0.74, smoothstep( 0.42, 0.85, streak ) * mix( 0.5, 1.0, homeOwn( 8.0 ) ) ) * mix( 1.1, 0.74, smoothstep( 0.35, 0.8, blot ) );
          c *= mix( 0.62, 1.0, smoothstep( -0.2, 2.6, up + streak * 1.4 - 0.7 ) );
          float storey = up / 2.9, f = floor( storey ), y = ( storey - f ) * 2.9;
          c *= 1.0 - 0.28 * ( 1.0 - smoothstep( 0.1, 0.1 + w.y, y ) ) * step( 0.5, f ) * smoothstep( 2.0, 0.4, w.y );
          if ( vKind < 0.5 && f > - 0.5 ) {
            float wide = mix( 1.7, 3.1, homeOwn( 9.0 ) ), bay = floor( vLook.x / wide ), x = vLook.x - ( bay + 0.5 ) * wide;
            float h = homeHash( vec2( bay + 17.0 * floor( vOwn * 911.0 ), f ) );
            float half_ = wide * mix( 0.2, 0.4, fract( h * 7.3 ) ), lo = mix( 0.75, 1.15, fract( h * 13.7 ) ), hi = 2.15;
            bool gate = f < 0.5 && fract( h * 29.0 ) < 0.6;
            if ( gate ) { lo = 0.0; half_ = wide * mix( 0.22, 0.46, fract( h * 7.3 ) ); }
            float there = step( 0.16, h ) * step( ( f + 1.0 ) * 2.9, vTop + 0.45 );
            vec2 e = max( w, vec2( 0.02 ) );
            float box_ = there * smoothstep( half_ + e.x * 0.5, half_ - e.x * 0.5, abs( x ) ) * smoothstep( lo - e.y * 0.5, lo + e.y * 0.5, y ) * smoothstep( hi + e.y * 0.5, hi - e.y * 0.5, y );
            float rim = there * smoothstep( half_ + 0.1 + e.x * 0.5, half_ + 0.1 - e.x * 0.5, abs( x ) ) * smoothstep( lo - 0.1 - e.y * 0.5, lo - 0.1 + e.y * 0.5, y ) * smoothstep( hi + 0.1 + e.y * 0.5, hi + 0.1 - e.y * 0.5, y );
            // dirt runs down from the sill
            c *= 1.0 - 0.3 * there * step( y, lo ) * smoothstep( half_, half_ * 0.6, abs( x ) ) * streak * step( 0.5, lo );
            c = mix( c, mix( vec3( 0.5 ), c * 0.6, step( 0.4, fract( h * 5.1 ) ) ), rim * 0.7 );
            vec3 pane = mix( vec3( 0.018, 0.022, 0.025 ), vec3( 0.07, 0.085, 0.095 ), fract( h * 17.0 ) );
            pane = mix( pane, mix( vec3( 0.3, 0.28, 0.24 ), vec3( fract( h * 31.0 ), fract( h * 37.0 ), fract( h * 41.0 ) ) * 0.3, 0.35 ), step( 0.72, fract( h * 53.0 ) ) * 0.7 ); // curtains
            if ( gate ) pane = mix( pane, mix( vec3( 0.2, 0.2, 0.19 ), vec3( 0.1, 0.055, 0.035 ), step( 0.5, fract( h * 19.0 ) ) ) * ( 0.8 + 0.3 * step( 0.5, fract( y * 5.0 ) ) ), step( 0.45, fract( h * 61.0 ) ) );
            pane *= mix( 0.35, 1.0, smoothstep( hi, hi - 0.5, y ) ); // the lintel's shade
            float bars = step( 0.8, fract( x * 7.0 ) ) + step( 0.86, fract( y * 2.4 ) );
            pane = mix( pane, vec3( 0.3 ), clamp( bars, 0.0, 1.0 ) * 0.7 * step( 0.5, homeOwn( 10.0 ) ) * smoothstep( 130.0, 50.0, away ) );
            c = mix( c, pane, box_ );
            lit = box_ * step( 0.66, fract( h * 71.0 ) ) * ( gate ? 0.4 : 1.0 ) * mix( 0.25, 1.0, fract( h * 83.0 ) ) * mix( 0.45, 1.0, smoothstep( lo, hi, y ) ) * mix( 1.0, 0.25, clamp( bars, 0.0, 1.0 ) * step( 0.5, homeOwn( 10.0 ) ) );
          }
        } else if ( vKind < 2.5 ) c = sheetLook( c, vLook, vOwn, away );
        else if ( vKind < 3.5 ) {
          float a = texture2D( uNoise, vAt.xz / 14.0 ).r, b = texture2D( uNoise, vAt.xz / 5.0 ).g;
          c *= mix( 1.12, 0.42, smoothstep( 0.35, 0.8, a * 0.6 + b * 0.4 ) );
        } else c *= mix( 0.7, 1.1, texture2D( uNoise, vAt.xz / 7.0 ).g );
        diffuseColor.rgb = c;`,
      )
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nif ( vKind > 1.5 && vKind < 2.5 ) roughnessFactor = mix( 0.55, 0.85, homeOwn( 11.0 ) );")
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        vec3 lamp = lampSeen( lampLight( vAt.xz, uNoise ), away );
        float glow = vKind < 1.5 ? exp( - max( vLook.y, 0.0 ) / 4.5 ) : 0.13;
        totalEmissiveRadiance += diffuseColor.rgb * lamp * glow * smoothstep( 0.2, 0.75, texture2D( uNoise, vAt.xz / 170.0 ).r ) * 3.0 * uNight;
        totalEmissiveRadiance += lit * uNight * mix( vec3( 1.0, 0.68, 0.36 ), vec3( 0.8, 0.92, 1.0 ), step( 0.62, homeOwn( 12.0 ) ) ) * 0.34;`,
      );
  };
  m.customProgramCacheKey = () => "homes";
  return m;
}

/** Corrugated sheets laid in courses: ribs, laps, sheets replaced at some time, rust that runs down. at: metres across and down. */
const SHEET_GLSL = /* glsl */ `
float homeHash( vec2 p ) {
  vec3 q = fract( vec3( p.xyx ) * 0.1031 );
  q += dot( q, q.yzx + 33.33 );
  return fract( ( q.x + q.y ) * q.z );
}
#define homeOwn( n ) fract( vOwn * ( 17.31 + n * 41.17 ) + n * 0.137 )
vec3 sheetLook( vec3 c, vec2 at, float own, float away ) {
  vec2 cell = vec2( at.x / 0.8, at.y / 2.4 + 0.37 * floor( fract( own * 91.0 ) * 3.0 ) );
  float one = homeHash( floor( cell ) + floor( own * 977.0 ) ), age = fract( own * 23.7 );
  float grey = dot( c, vec3( 0.3, 0.6, 0.1 ) );
  c = mix( c, vec3( grey ), 0.25 + 0.3 * age ); // the sun bleaches paint
  c *= mix( 0.78, 1.16, one );
  float swap = step( 1.0 - 0.13 * age, fract( one * 13.1 ) );
  c = mix( c, one < 0.4 ? vec3( 0.16, 0.085, 0.055 ) : one < 0.7 ? vec3( 0.42, 0.43, 0.43 ) : c * 0.55, swap * 0.85 );
  float a = texture2D( uNoise, vec2( at.x / 5.0, at.y / 17.0 ) + own * 5.0 ).g, b = texture2D( uNoise, at / 21.0 + own * 9.0 ).r;
  float rust = smoothstep( 0.68 - 0.22 * age, 1.02 - 0.22 * age, a * 0.6 + b * 0.5 );
  c = mix( c, mix( vec3( 0.13, 0.06, 0.035 ), vec3( 0.24, 0.13, 0.08 ), one ), rust * 0.8 );
  c *= mix( 1.1, 0.72, smoothstep( 0.35, 0.8, b ) );
  float near_ = smoothstep( 260.0, 60.0, away );
  c *= 1.0 - near_ * 0.3 * smoothstep( 0.25, 0.5, abs( fract( at.x / 0.27 ) - 0.5 ) );
  c *= 1.0 - smoothstep( 420.0, 120.0, away ) * 0.35 * step( 0.94, fract( cell.y ) );
  return c;
}
`;

/** The same sheets as single pieces (canopies): unit boxes drawn as instances, in the instance's own colour. */
export function pieceMaterial(sheet: boolean): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.8 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uNoise = atmosphere.uNoise;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vLook;\nflat varying float vOwn;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvLook = vec2( position.x * length( instanceMatrix[ 0 ].xyz ), position.z * length( instanceMatrix[ 2 ].xyz ) );\nvOwn = fract( instanceMatrix[ 3 ].x * 0.137 + instanceMatrix[ 3 ].z * 0.291 );");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec2 vLook;\nflat varying float vOwn;\nuniform sampler2D uNoise;\n${SHEET_GLSL}`)
      .replace("#include <color_fragment>", `#include <color_fragment>\n${sheet ? "diffuseColor.rgb = sheetLook( diffuseColor.rgb, vLook, vOwn, length( vViewPosition ) );" : "diffuseColor.rgb *= mix( 0.65, 1.1, texture2D( uNoise, vLook / 4.0 + vOwn ).g );"}`);
  };
  m.customProgramCacheKey = () => (sheet ? "home-sheet" : "home-piece");
  return m;
}

/** A small tree of 1 m across and high: a trunk under a few lumps of leaves. */
function crown(): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], tone: number[] = [];
  const add = (g: THREE.BufferGeometry, t: number, [mx, my, mz]: P3 = [0, 0.25, 0]) => {
    const p = (g.index ? g.toNonIndexed() : g).getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      // leaves catch the light as a round clump, not as the facets of its shape
      nor.push(p.getX(i) - mx, t ? p.getY(i) - my + 0.05 : 0, p.getZ(i) - mz);
      tone.push(t);
    }
  };
  add(new THREE.CylinderGeometry(0.025, 0.04, 0.5, 5, 1, true).translate(0, 0.25, 0), 0);
  const r01 = dice(5);
  for (let i = 0; i < 9; i++) {
    const a = i * 2.4, d = i === 0 ? 0 : 0.16 + r01() * 0.16, size = 0.17 + r01() * 0.09;
    const lump = new THREE.IcosahedronGeometry(size, 1), p = lump.getAttribute("position");
    for (let k = 0; k < p.count; k++) {
      const n = 0.8 + 0.4 * Math.abs(Math.sin(p.getX(k) * 61 + p.getY(k) * 87 + p.getZ(k) * 43 + i));
      p.setXYZ(k, p.getX(k) * n, p.getY(k) * n * 0.8, p.getZ(k) * n);
    }
    const at: P3 = [Math.cos(a) * d, 0.62 + r01() * 0.2, Math.sin(a) * d];
    add(lump.translate(at[0], at[1], at[2]), 1, at);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("leaf", new THREE.Float32BufferAttribute(tone, 1));
  g.normalizeNormals();
  return g;
}

function leafMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.95 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uNoise = atmosphere.uNoise;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float leaf;\nvarying float vLeaf;\nvarying vec3 vAt;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvLeaf = leaf;\nvAt = ( modelMatrix * instanceMatrix * vec4( position, 1.0 ) ).xyz;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vLeaf;\nvarying vec3 vAt;\nuniform sampler2D uNoise;")
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float clump = texture2D( uNoise, ( vAt.xz + vAt.y * 0.7 ) / 7.0 ).g, twig = sqrt( texture2D( uNoise, vAt.xy / 2.9 ).g * texture2D( uNoise, vAt.zy / 2.9 ).g );
        diffuseColor.rgb = mix( vec3( 0.1, 0.075, 0.05 ), diffuseColor.rgb * mix( 0.1, 1.7, smoothstep( 0.2, 0.8, clump * 0.4 + twig * 0.6 ) ), vLeaf );`,
      );
  };
  m.customProgramCacheKey = () => "home-leaves";
  return m;
}

const GREENS = ["#3f5426", "#4b5c2a", "#33471f", "#56662f", "#44562f"].map((c) => new THREE.Color(c));

/** Which square metres are free to put something on. */
export interface Room {
  free(x: number, z: number): boolean;
  take(x: number, z: number): void;
}

/** What fills the yards between the homes, where the map shows nothing: sheds, lean-tos, stacks, fences, small trees. */
export function fillYards(buildings: NamedFootprint[], room: Room, height: (x: number, z: number) => number, extras: Extras) {
  buildings.forEach((b, i) => {
    if (!isHome(b)) return;
    const f = longAxis(b.pts);
    if (!f) return;
    const r01 = dice(i * 11 + 5);
    for (let k = 0; k < 3; k++) r01();
    const tries = 9 + Math.round(f.hl + f.hw);
    for (let k = 0; k < tries; k++) {
      const out = 1.2 + r01() ** 1.6 * 15, side = r01() * 2 * (f.hl + f.hw), flip = r01() < 0.5 ? -1 : 1;
      const [u, v] = side < 2 * f.hl ? [side - f.hl, flip * (f.hw + out)] : [flip * (f.hl + out), side - 2 * f.hl - f.hw];
      const x = f.cx + u * f.ux - v * f.uz, z = f.cz + u * f.uz + v * f.ux;
      const fits = (r: number) => {
        for (let a = -r; a <= r; a++) for (let c = -r; c <= r; c++) if (!room.free(x + a, z + c)) return false;
        return true;
      };
      if (!fits(1)) continue;
      const wide = fits(2), roomy = wide && fits(4), what = r01(), y = height(x, z), yaw = Math.atan2(-f.uz, f.ux) + (r01() < 0.5 ? 0 : Math.PI / 2);
      const n = roomy ? 3 : wide ? 2 : 1;
      if (what < 0.46) {
        const d = (roomy ? 7.5 : wide ? 4.6 : 2.8) * (0.8 + r01() * 0.7);
        extras.add("tree", x, y, z, r01() * 6, 0, [d, d * (0.9 + r01() * 0.4), d], GREENS[Math.floor(r01() * GREENS.length)]);
      } else if (what < 0.8) {
        // a shed or a carport
        const w = Math.min(n, 2) * 1.9 + r01(), d = Math.min(n, 2) * 1.6 + r01() * 0.8, h = 2.1 + r01() * 0.5;
        if (r01() < 0.7) extras.add("box", x, y - 0.4, z, yaw, 0, [w - 0.4, h + 0.4, d - 0.4], choose(r01()).multiplyScalar(0.7));
        else for (const [a, c] of [[-1, -1], [1, 1]]) extras.add("box", x + (a * w) / 2.4, y, z + (c * d) / 2.4, 0, 0, [0.1, h, 0.1], DARK);
        extras.add("sheet", x, y + h + 0.18, z, yaw, 0.12 + r01() * 0.1, [w, 0.05, d], r01() < 0.3 ? RUST[Math.floor(r01() * RUST.length)] : roofColour(r01()));
      } else {
        for (let q = 0; q < 3; q++) extras.add("box", x + (r01() - 0.5) * 2, y, z + (r01() - 0.5) * 2, r01() * 3, 0, [0.5 + r01(), 0.3 + r01() * 0.9, 0.4 + r01() * 0.8], CLOTH[Math.floor(r01() * CLOTH.length)].clone().lerp(DARK, 0.7));
      }
      for (let a = -n; a <= n; a++) for (let c = -n; c <= n; c++) room.take(x + a, z + c);
    }
  });
}

const UP = new THREE.Vector3(0, 1, 0), ACROSS = new THREE.Vector3(1, 0, 0);

/** The pieces of all homes of a district; those near the camera are drawn. Fill it with buildHomes(). */
export class HomePieces implements Extras {
  readonly group = new THREE.Group();
  private readonly kinds: Record<Extra, NearInstances>;
  private readonly at = new THREE.Vector2(Infinity, Infinity);
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly t = new THREE.Quaternion();

  constructor() {
    const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), piece = pieceMaterial(false);
    this.kinds = {
      sheet: new NearInstances(new THREE.BoxGeometry(1, 1, 1), pieceMaterial(true), 9000, 620),
      box: new NearInstances(box, piece, 16000, 520),
      tree: new NearInstances(crown(), leafMaterial(), 5000, 900),
      drum: new NearInstances(new THREE.CylinderGeometry(0.5, 0.5, 1, 9).translate(0, 0.5, 0), piece, 2600, 800),
    };
    for (const k of Object.values(this.kinds)) {
      k.mesh.castShadow = true;
      this.group.add(k.mesh);
    }
    this.group.name = "home_pieces";
  }

  add(kind: Extra, x: number, y: number, z: number, yaw: number, tilt: number, size: P3, color: THREE.Color) {
    this.q.setFromAxisAngle(UP, yaw);
    if (tilt) this.q.multiply(this.t.setFromAxisAngle(ACROSS, tilt));
    this.kinds[kind].add(this.m.compose(new THREE.Vector3(x, y, z), this.q, new THREE.Vector3(...size)), color);
  }

  /** Once a frame, with the point the camera looks at. */
  update(x: number, z: number) {
    if (Math.hypot(x - this.at.x, z - this.at.y) < 80) return;
    this.at.set(x, z);
    for (const k of Object.values(this.kinds)) k.fill(x, z);
  }

  dispose() {
    for (const k of Object.values(this.kinds)) k.dispose();
  }
}
