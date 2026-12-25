import * as THREE from "three";

/**
 * The kinds of tree in a district's <slug>.scene.json, each as a leafy model for close up and a light
 * one for the distance. Both are normalised (crown radius 1, height 1), so one instance matrix
 * (radius, height, radius) fits either.
 */
export const TREE_KINDS = ["rain", "narra", "talisay", "street", "royal", "coconut", "shrub"] as const;

const LEAF = { small: [0, 0.5], big: [0.5, 0.5], frond: [0, 0], solid: [0.5, 0] } as const;
type Cell = keyof typeof LEAF;

function random(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

type V3 = [number, number, number];
const norm = ([x, y, z]: V3): V3 => {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
};
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

class Builder {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  idx: number[] = [];
  vertex(p: V3, n: V3, cell: Cell, u: number, v: number, c: V3) {
    const [cu, cv] = LEAF[cell];
    this.pos.push(...p);
    this.nor.push(...n);
    this.uv.push(cu + 0.004 + u * 0.492, cv + 0.004 + v * 0.492);
    this.col.push(...c);
    return this.pos.length / 3 - 1;
  }
  quad(a: number, b: number, c: number, d: number) {
    this.idx.push(a, b, c, a, c, d);
  }
  /** Divides by the kind's typical radius and height. */
  finish(R: number, H: number): THREE.BufferGeometry {
    for (let i = 0; i < this.pos.length; i += 3) {
      this.pos[i] /= R;
      this.pos[i + 1] /= H;
      this.pos[i + 2] /= R;
      // normals go the other way, so the instance scale brings them back
      const n = norm([this.nor[i] * R, this.nor[i + 1] * H, this.nor[i + 2] * R]);
      this.nor[i] = n[0];
      this.nor[i + 1] = n[1];
      this.nor[i + 2] = n[2];
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    return g;
  }
}

const rgb = (hex: string, k = 1): V3 => {
  const c = new THREE.Color(hex);
  return [c.r * k, c.g * k, c.b * k];
};

/** What Trees.tsx multiplies the greens by: olive, as measured in drone photos of Roxas Boulevard. */
export const OLIVE = [0.96, 0.92, 0.5] as const;

function limb(b: Builder, pts: V3[], radii: number[], bark: V3, sides: number) {
  const color: V3 = [bark[0] / OLIVE[0], bark[1] / OLIVE[1], bark[2] / OLIVE[2]]; // bark is not olive
  const rings = pts.map((p, k) =>
    Array.from({ length: sides + 1 }, (_, i) => {
      const a = (i / sides) * Math.PI * 2;
      const n: V3 = [Math.cos(a), 0, Math.sin(a)];
      return b.vertex([p[0] + n[0] * radii[k], p[1], p[2] + n[2] * radii[k]], n, "solid", i / sides, (k / (pts.length - 1)) * 0.98, color);
    }),
  );
  for (let k = 0; k + 1 < pts.length; k++) for (let i = 0; i < sides; i++) b.quad(rings[k][i], rings[k + 1][i], rings[k + 1][i + 1], rings[k][i + 1]);
}

interface Clump {
  c: V3;
  r: number;
  /** Vertical squash. */
  f: number;
}
interface Crown {
  centre: V3;
  clumps: Clump[];
  /** Crown's lowest and highest point, for the light and dark leaves. */
  low: number;
  high: number;
  color: string;
  leaf: Cell;
  /** Leaf cards per clump and their size in metres, close up. */
  cards: number;
  size: number;
  /** How flat the cards lie (talisay's tiers), 0-1. */
  lie: number;
}

/** Light falls off into the crown and towards its underside. */
function shade(cr: Crown, p: V3, r: () => number): V3 {
  const up = Math.min(1, Math.max(0, (p[1] - cr.low) / (cr.high - cr.low)));
  return rgb(cr.color, (0.5 + 0.62 * Math.pow(up, 0.8)) * (0.84 + r() * 0.32));
}

function outward(cr: Crown, p: V3, own: V3, squash: number): V3 {
  const o = norm([p[0] - cr.centre[0], (p[1] - cr.centre[1]) / squash, p[2] - cr.centre[2]]);
  return norm([o[0] * 0.6 + own[0] * 0.4, o[1] * 0.6 + own[1] * 0.4 + 0.22, o[2] * 0.6 + own[2] * 0.4]);
}

/** `depth`: how far out from the clump's middle the cards sit (share of its radius). */
function leafCards(b: Builder, cr: Crown, clump: Clump, count: number, size: number, r: () => number, depth = 0.72, dark = 1) {
  for (let i = 0; i < count; i++) {
    const y = 1 - ((i + 0.5) / count) * 1.55; // from the top round to a little below the middle
    const a = i * 2.39996 + r() * 0.7;
    const q = Math.sqrt(Math.max(0, 1 - y * y));
    const dir: V3 = [Math.cos(a) * q, y, Math.sin(a) * q];
    const k = clump.r * (depth + r() * 0.36);
    const p: V3 = [clump.c[0] + dir[0] * k, clump.c[1] + dir[1] * k * clump.f, clump.c[2] + dir[2] * k];
    const jitter: V3 = [(r() - 0.5) * 1.5, (r() - 0.5) * 1.5, (r() - 0.5) * 1.5];
    const face = norm([dir[0] * (1 - cr.lie) + jitter[0], dir[1] * (1 - cr.lie) + cr.lie * 2.4 + jitter[1] * (1 - cr.lie * 0.5), dir[2] * (1 - cr.lie) + jitter[2]]);
    let t = cross(face, Math.abs(face[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]);
    t = norm(t);
    const s = cross(face, t);
    const roll = r() * Math.PI * 2;
    const h = size * (0.75 + r() * 0.5) * 0.5;
    const cu = Math.cos(roll) * h, su = Math.sin(roll) * h;
    const U: V3 = [t[0] * cu + s[0] * su, t[1] * cu + s[1] * su, t[2] * cu + s[2] * su];
    const W: V3 = [-t[0] * su + s[0] * cu, -t[1] * su + s[1] * cu, -t[2] * su + s[2] * cu];
    const col = shade(cr, p, r).map((v) => v * dark) as V3;
    const ids = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([x, z]) => {
      const v: V3 = [p[0] + U[0] * x + W[0] * z, p[1] + U[1] * x + W[1] * z, p[2] + U[2] * x + W[2] * z];
      return b.vertex(v, outward(cr, v, dir, clump.f), cr.leaf, (x + 1) / 2, (z + 1) / 2, col);
    });
    b.quad(ids[0], ids[1], ids[2], ids[3]);
  }
}

/** A lumpy leafy ball: the crown's dark inside close up, the crown itself far away. */
function core(b: Builder, cr: Crown, clump: Clump, scale: number, detail: number, dark: number, r: () => number) {
  const ico = new THREE.IcosahedronGeometry(1, detail);
  const p = ico.getAttribute("position");
  // the icosahedron is not indexed: the same lump must be given to every copy of a corner
  const lump = new Map<string, number>();
  for (let i = 0; i < p.count; i++) {
    const d: V3 = [p.getX(i), p.getY(i), p.getZ(i)];
    const key = d.map((v) => v.toFixed(3)).join();
    let k = lump.get(key);
    if (k === undefined) lump.set(key, (k = 0.86 + r() * 0.28));
    const s = clump.r * scale * k;
    const flat = d[1] < 0 ? 0.55 : 1;
    const v: V3 = [clump.c[0] + d[0] * s, clump.c[1] + d[1] * s * clump.f * flat, clump.c[2] + d[2] * s];
    const c = shade(cr, v, () => 0.5);
    b.idx.push(b.vertex(v, outward(cr, v, d, clump.f), "solid", (Math.atan2(d[2], d[0]) / Math.PI + 1) / 2, (d[1] + 1) / 2, [c[0] * dark, c[1] * dark, c[2] * dark]));
  }
  ico.dispose();
}

function frond(b: Builder, base: V3, a: number, len: number, lift: number, droop: number, width: number, color: V3, segs: number) {
  const ux = Math.cos(a), uz = Math.sin(a);
  let prev: number[] | null = null;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const y = base[1] + Math.sin(t * 1.9) * lift * len - t * t * droop * len;
    const reach = len * (t - 0.1 * t * t);
    const w = (width / 2) * Math.max(0.25, Math.sin(Math.PI * Math.min(1, t * 0.86 + 0.14)));
    const n = norm([ux * (t - 0.4), 1, uz * (t - 0.4)]);
    const c: V3 = [color[0] * (0.78 + t * 0.35), color[1] * (0.78 + t * 0.35), color[2] * (0.78 + t * 0.3)];
    const at = (side: number): V3 => [base[0] + ux * reach - uz * w * side, y - Math.abs(side) * w * 0.35, base[2] + uz * reach + ux * w * side];
    const row = [b.vertex(at(-1), n, "frond", 0.02, t, c), b.vertex(at(0), n, "frond", 0.5, t, c), b.vertex(at(1), n, "frond", 0.98, t, c)];
    if (prev) {
      b.quad(prev[0], prev[1], row[1], row[0]);
      b.quad(prev[1], prev[2], row[2], row[1]);
    }
    prev = row;
  }
}

const BARK = "#8d8274";
const DARK_BARK = "#75695b";

function crownOf(kind: "rain" | "narra" | "talisay" | "street" | "shrub", r: () => number): Crown {
  const ring = (n: number, d: [number, number], y: [number, number], rad: [number, number], f: number): Clump[] => {
    const a0 = r() * 6.28;
    return Array.from({ length: n }, (_, i) => {
      const a = a0 + (i / n) * Math.PI * 2 + (r() - 0.5) * 0.7;
      const q = d[0] + r() * (d[1] - d[0]);
      return { c: [Math.cos(a) * q, y[0] + r() * (y[1] - y[0]), Math.sin(a) * q] as V3, r: rad[0] + r() * (rad[1] - rad[0]), f };
    });
  };
  switch (kind) {
    case "rain": // rain tree: a wide, domed umbrella on spreading limbs
      return { centre: [0, 5.4, 0], low: 4.6, high: 9.4, color: "#6f8c3f", leaf: "small", cards: 42, size: 1.4, lie: 0.25,
        clumps: [...ring(7, [4.2, 5.1], [5.7, 6.5], [1.8, 2.3], 0.62), ...ring(4, [1.7, 2.5], [6.9, 7.5], [2.0, 2.5], 0.62), { c: [0.2, 7.9, -0.1], r: 2.1, f: 0.6 }] };
    case "narra": // dense and round
      return { centre: [0, 4.6, 0], low: 2.9, high: 7.4, color: "#6a8a3a", leaf: "small", cards: 34, size: 1.12, lie: 0.1,
        clumps: [...ring(5, [1.7, 2.1], [3.9, 4.7], [1.35, 1.65], 0.85), ...ring(3, [0.9, 1.3], [5.3, 5.8], [1.3, 1.6], 0.85), { c: [0, 6.2, 0.1], r: 1.25, f: 0.85 }] };
    case "talisay": // flat tiers of big leaves
      return { centre: [0, 3.4, 0], low: 2.6, high: 6.0, color: "#5f8438", leaf: "big", cards: 26, size: 1.1, lie: 0.75,
        clumps: [...ring(5, [1.9, 2.3], [3.0, 3.3], [1.05, 1.3], 0.34), ...ring(4, [1.0, 1.5], [4.2, 4.5], [0.95, 1.2], 0.36), ...ring(2, [0.3, 0.6], [5.2, 5.5], [0.8, 0.95], 0.45)] };
    case "street": // slim pavement tree with a loose crown
      return { centre: [0, 4.1, 0], low: 2.7, high: 6.0, color: "#5e7f3c", leaf: "small", cards: 32, size: 0.92, lie: 0.1,
        clumps: [...ring(4, [0.95, 1.45], [3.5, 4.4], [0.95, 1.25], 0.9), ...ring(2, [0.4, 0.8], [4.7, 5.1], [0.85, 1.1], 0.9)] };
    case "shrub": // a rounded bush, leafy down to the ground
      return { centre: [0, 0.6, 0], low: 0.1, high: 1.2, color: "#5c7a38", leaf: "small", cards: 16, size: 0.6, lie: 0.05,
        clumps: [...ring(3, [0.28, 0.4], [0.42, 0.55], [0.42, 0.5], 0.95), { c: [0, 0.78, 0], r: 0.42, f: 0.9 }] };
  }
}

const SIZE: Record<(typeof TREE_KINDS)[number], [number, number]> = { rain: [7, 9.4], narra: [3.6, 7.4], talisay: [3.3, 6], street: [2.4, 6], royal: [4, 13.6], coconut: [4, 9], shrub: [0.8, 1.25] };

export function treeGeometry(kind: (typeof TREE_KINDS)[number], near: boolean): THREE.BufferGeometry {
  const r = random(kind.length * 971 + kind.charCodeAt(1));
  const b = new Builder();
  const [R, H] = SIZE[kind];
  if (kind === "royal" || kind === "coconut") {
    const royal = kind === "royal";
    const top: V3 = royal ? [0, H - 1.2, 0] : [1.1, H - 0.6, 0.3];
    const trunk = rgb(royal ? "#a29d92" : "#83796b");
    if (!near) {
      limb(b, [[0, 0, 0], top], [0.32, 0.22], trunk, 3);
    } else if (royal) {
      limb(b, [[0, 0, 0], [0, 1.2, 0], [0, H * 0.45, 0], [0, H - 3, 0]], [0.36, 0.3, 0.33, 0.21], trunk, 8);
      limb(b, [[0, H - 3, 0], [0, H - 1.2, 0]], [0.24, 0.15], rgb("#6f8f45"), 8);
    } else {
      limb(b, [0, 0.35, 0.7, 1].map((f): V3 => [top[0] * f * f, top[1] * f, top[2] * f * f]), [0.3, 0.2, 0.17, 0.15], trunk, 7);
    }
    const n = near ? (royal ? 15 : 19) : 8;
    for (let k = 0; k < n; k++) {
      const old = (k % 3) / 2; // young fronds stand up, old ones hang
      const c = rgb(old > 0.9 ? "#7c8a44" : royal ? "#557a35" : "#668538", 0.9 + r() * 0.25);
      frond(b, top, k * 2.39996 + r() * 0.3, (royal ? 3.7 : 4.1) * (0.85 + r() * 0.25), 0.62 - old * 0.45, royal ? 0.55 : 0.6 + old * 0.15, 1.5, c, near ? 6 : 2);
    }
    return b.finish(R, H);
  }
  const cr = crownOf(kind, r);
  const bark = rgb(kind === "rain" || kind === "narra" ? DARK_BARK : BARK);
  const fork = cr.low - (kind === "rain" ? 1.6 : 0.1);
  const girth = { rain: 0.52, narra: 0.3, talisay: 0.2, street: 0.15, shrub: 0.03 }[kind];
  if (!near) limb(b, [[0, 0, 0], [0, cr.centre[1], 0]], [girth, girth * 0.6], bark, 3);
  else limb(b, [[0, 0, 0], [0, 0.5, 0], [0, fork, 0], [0, cr.centre[1] + 0.4, 0]], [girth * 1.35, girth, girth * 0.8, girth * 0.45], bark, 8);
  if (near) {
    for (const cl of cr.clumps.slice(0, kind === "rain" ? 7 : 5)) {
      const mid: V3 = [cl.c[0] * 0.45, fork + (cl.c[1] - fork) * 0.62, cl.c[2] * 0.45];
      limb(b, [[0, fork - 0.3, 0], mid, cl.c], [girth * 0.55, girth * 0.36, girth * 0.12], bark, 5);
    }
    for (const cl of cr.clumps) {
      core(b, cr, cl, 0.52, 0, 0.3, r);
      leafCards(b, cr, cl, Math.round(cr.cards * 0.6), cr.size, r, 0.4, 0.62);
      leafCards(b, cr, cl, Math.round(cr.cards * 1.25), cr.size * 0.88, r);
    }
  } else {
    // two to four big lumps with a fringe of leaf sprays to break their outline: thousands are drawn
    const far: Record<typeof kind, Clump[]> = {
      rain: [{ c: [2.7, 6.9, 1.4], r: 3.7, f: 0.6 }, { c: [-2.8, 6.8, 1.2], r: 3.6, f: 0.6 }, { c: [0, 7.2, -2.7], r: 3.8, f: 0.6 }],
      narra: [{ c: [0.8, 4.3, 0.5], r: 2.5, f: 0.82 }, { c: [-0.7, 5.2, -0.5], r: 2.4, f: 0.85 }],
      talisay: [{ c: [0, 3.1, 0], r: 3.1, f: 0.26 }, { c: [0.2, 4.4, 0.1], r: 2.3, f: 0.3 }, { c: [0, 5.4, 0], r: 1.3, f: 0.42 }],
      shrub: [{ c: [0, 0.58, 0], r: 0.72, f: 0.85 }],
      street: [{ c: [0.35, 3.9, 0.3], r: 1.85, f: 0.8 }, { c: [-0.3, 4.7, -0.3], r: 1.5, f: 0.85 }],
    };
    for (const cl of far[kind]) {
      core(b, cr, cl, 1, 0, 0.92, r);
      leafCards(b, cr, cl, 5, cl.r * 1.15, r);
    }
  }
  return b.finish(R, H);
}

let atlas: THREE.DataTexture | null = null;
/** Leaf sprays (small and big leaves), a palm frond and a solid leafy patch, drawn once in the browser. */
export function leafAtlas(): THREE.Texture {
  if (atlas) return atlas;
  const S = 1024, C = S / 2;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = S;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const r = random(5);
  // greys: the green comes from the vertex and instance colours
  const tone = (lo: number, hi: number) => {
    const v = Math.round(lo + r() * (hi - lo));
    return `rgb(${v - 4},${v},${Math.round(v * 0.86)})`;
  };
  if (ctx) {
    const leaf = (x: number, y: number, a: number, len: number, w: number, fill: string) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(a);
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(len * 0.45, -w, len, 0);
      ctx.quadraticCurveTo(len * 0.45, w, 0, 0);
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,235,0.22)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(len * 0.9, 0);
      ctx.stroke();
      ctx.restore();
    };
    const spray = (ox: number, oy: number, twigs: number, per: number, len: number, w: number) => {
      ctx.save();
      ctx.beginPath();
      ctx.rect(ox + 4, oy + 4, C - 8, C - 8);
      ctx.clip();
      for (let layer = 0; layer < 3; layer++) {
        for (let t = 0; t < twigs; t++) {
          const a = (t / twigs) * Math.PI * 2 + layer * 0.5 + r() * 0.5;
          const reach = C * (0.24 + r() * 0.2);
          for (let k = 0; k < per; k++) {
            const d = (0.12 + (k / per) * 0.88) * reach;
            const side = k % 2 ? 1 : -1;
            leaf(ox + C / 2 + Math.cos(a) * d, oy + C / 2 + Math.sin(a) * d, a + side * (0.5 + r() * 0.6), len * (0.8 + r() * 0.4), w * (0.8 + r() * 0.4), tone(100 + layer * 38, 158 + layer * 42));
          }
        }
      }
      ctx.restore();
    };
    // canvas rows run down, texture rows up: the top half of the canvas is v 0.5-1
    spray(0, 0, 11, 11, 44, 13);
    spray(C, 0, 8, 6, 104, 32);
    // palm frond: a midrib with long leaflets, base at v = 0 (bottom of the cell)
    for (let k = 0; k < 74; k++) {
      const t = k / 74;
      const y = S - 6 - t * (C - 12);
      const len = C * 0.46 * Math.sin(Math.PI * Math.min(1, 0.16 + t * 0.8));
      for (const side of [-1, 1]) leaf(C / 2, y, side > 0 ? -0.62 + r() * 0.12 : Math.PI + 0.62 - r() * 0.12, len, 6.5, tone(130, 225));
    }
    ctx.strokeStyle = "rgb(205,205,170)";
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(C / 2, S);
    ctx.lineTo(C / 2, C + 14);
    ctx.stroke();
    // solid patch
    ctx.fillStyle = "rgb(140,142,125)";
    ctx.fillRect(C, C, C, C);
    ctx.save();
    ctx.beginPath();
    ctx.rect(C, C, C, C);
    ctx.clip();
    for (let k = 0; k < 1500; k++) leaf(C + r() * C, C + r() * C, r() * 6.28, 34, 10, tone(105, 225));
    ctx.restore();
    const img = ctx.getImageData(0, 0, S, S);
    const d = img.data;
    // clear pixels get a mid green-grey, so no dark or white fringe appears when they are blended
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 8) {
        d[i] = 142;
        d[i + 1] = 146;
        d[i + 2] = 126;
      }
    }
    const flipped = new Uint8Array(d.length);
    for (let y = 0; y < S; y++) flipped.set(d.subarray(y * S * 4, (y + 1) * S * 4), (S - 1 - y) * S * 4);
    atlas = new THREE.DataTexture(flipped, S, S, THREE.RGBAFormat);
  } else {
    atlas = new THREE.DataTexture(new Uint8Array([140, 142, 125, 255]), 1, 1, THREE.RGBAFormat);
  }
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.generateMipmaps = true;
  atlas.minFilter = THREE.LinearMipmapLinearFilter;
  atlas.magFilter = THREE.LinearFilter;
  atlas.anisotropy = 4;
  atlas.needsUpdate = true;
  return atlas;
}
