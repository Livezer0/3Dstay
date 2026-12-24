import * as THREE from "three";
import { FAR_PAINT, ownOf } from "./farTower";
import type { Ground } from "./ground";

/**
 * Geometry for Metro Manila's surroundings (public/geo/metro-manila.json, written by
 * scripts/surroundings/bake_surroundings.py). Coordinates are metres from the metro origin,
 * x east and y north; the scene's axes are x east, -z north, y up. Heights are metres above the sea.
 */
export type Ring = number[];
export type Poly = Ring[];

export interface SurroundingsData {
  origin: { lat: number; lng: number };
  attribution: string;
  terrain: { n: number; half: number; h: number[]; c: number[] };
  sea: Poly[];
  lakes: Poly[];
  rivers: Poly[];
  riverLines: { w: number; p: number[] }[];
  towers: { h: number; p: number[] }[];
}

function isNumArray(v: unknown): v is number[] {
  return Array.isArray(v) && (v.length === 0 || typeof v[0] === "number");
}

export function isSurroundingsData(v: unknown): v is SurroundingsData {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  const t = o.terrain as Record<string, unknown> | undefined;
  const origin = o.origin as Record<string, unknown> | undefined;
  return (
    typeof origin === "object" &&
    origin !== null &&
    typeof origin.lat === "number" &&
    typeof origin.lng === "number" &&
    typeof t === "object" &&
    t !== null &&
    typeof t.n === "number" &&
    typeof t.half === "number" &&
    isNumArray(t.h) &&
    isNumArray(t.c) &&
    t.h.length === t.n * t.n &&
    Array.isArray(o.sea) &&
    Array.isArray(o.lakes) &&
    Array.isArray(o.rivers) &&
    Array.isArray(o.riverLines) &&
    Array.isArray(o.towers)
  );
}

/** Land cover classes from the bake script: urban, crop/grass, shrub, forest, wetland, barren, water. */
export const COVER_COLORS = ["#d9d6cf", "#8d9a69", "#7c8b5e", "#5b7349", "#6d8463", "#b0a68f", "#55606a"];

function shapeFrom(poly: Poly): THREE.Shape | null {
  const [outer, ...holes] = poly;
  if (!outer || outer.length < 6) return null;
  const pts = (r: Ring) => {
    const out: THREE.Vector2[] = [];
    for (let i = 0; i + 1 < r.length; i += 2) out.push(new THREE.Vector2(r[i], r[i + 1]));
    return out;
  };
  const shape = new THREE.Shape(pts(outer));
  for (const h of holes) if (h.length >= 6) shape.holes.push(new THREE.Path(pts(h)));
  return shape;
}

/** Flat water (sea, lakes, rivers) at height y; uv in metres. */
export function waterGeometry(polys: Poly[], y: number): THREE.BufferGeometry | null {
  const shapes = polys.map(shapeFrom).filter((s): s is THREE.Shape => s !== null);
  if (!shapes.length) return null;
  const g = new THREE.ShapeGeometry(shapes);
  g.rotateX(-Math.PI / 2); // (x, north) -> (x, 0, -north)
  g.translate(0, y, 0);
  return g;
}

/** Rivers and canals mapped only as centrelines, as flat ribbons. */
export function ribbonGeometry(lines: { w: number; p: number[] }[], y: number): THREE.BufferGeometry | null {
  const pos: number[] = [];
  const uv: number[] = [];
  for (const { w, p } of lines) {
    for (let i = 0; i + 3 < p.length; i += 2) {
      const x0 = p[i], y0 = p[i + 1], x1 = p[i + 2], y1 = p[i + 3];
      const len = Math.hypot(x1 - x0, y1 - y0) || 1;
      const nx = (-(y1 - y0) / len) * (w / 2);
      const ny = ((x1 - x0) / len) * (w / 2);
      const a = [x0 + nx, y0 + ny], b = [x0 - nx, y0 - ny], c = [x1 - nx, y1 - ny], d = [x1 + nx, y1 + ny];
      for (const [x, n] of [a, b, c, a, c, d]) {
        pos.push(x, y, -n);
        uv.push(x, n);
      }
    }
  }
  if (!pos.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

/** How far the land drops under open water: seen from high up, bed and surface would flicker otherwise. */
export const BED = 60;

/**
 * The land: Metro Manila's own fine grid in tiles (so those behind the camera are not drawn), and the 500 m
 * grid out to 50 km round it, coloured by land cover. Real heights above the sea, lowered by `under`: just
 * below the open district's own streets, further below a light district's picture and open water.
 * `urban` (0..1) tells the shader where to lay the city-roofs texture.
 */
export function terrainGeometries(t: SurroundingsData["terrain"], ground: Ground, height: (x: number, north: number) => number, under: (x: number, north: number, level: number) => number): THREE.BufferGeometry[] {
  const { n, half, h, c } = t;
  const step = (2 * half) / (n - 1);
  const colors = COVER_COLORS.map((s) => new THREE.Color(s));
  const B = 4; // the bed of the sea and the lakes is level and out of sight: one square for each 4 x 4 cells
  const patch = (x0: number, z0: number, nx: number, nz: number, size: number, hole: ((i: number, j: number) => boolean) | null) => {
    const count = nx * nz;
    const pos = new Float32Array(count * 3), col = new Float32Array(count * 3), uv = new Float32Array(count * 2), urban = new Float32Array(count);
    const bed = new Uint8Array(count);
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        const x = x0 + i * size, z = z0 + j * size;
        const y = height(x, -z);
        const down = under(x, -z, y);
        if (down >= BED) bed[k] = 1;
        pos.set([x, y - down, z], k * 3);
        uv.set([x, -z], k * 2);
        // land cover comes every 500 m: blend the four values round the point
        const u = Math.max(0, Math.min(n - 1.001, (x + half) / step)), v = Math.max(0, Math.min(n - 1.001, (z + half) / step));
        const ui = Math.floor(u), vi = Math.floor(v), fu = u - ui, fv = v - vi, q = vi * n + ui;
        const hill = Math.min(1, Math.max(0, y / 400)); // hills get greener and darker with height
        for (const [at, w] of [[q, (1 - fu) * (1 - fv)], [q + 1, fu * (1 - fv)], [q + n, (1 - fu) * fv], [q + n + 1, fu * fv]] as const) {
          if (w === 0) continue;
          const cc = colors[c[at]] ?? colors[1];
          col[k * 3] += cc.r * (1 - 0.25 * hill) * w;
          col[k * 3 + 1] += cc.g * (1 - 0.1 * hill) * w;
          col[k * 3 + 2] += cc.b * (1 - 0.25 * hill) * w;
          if (c[at] === 0) urban[k] += w;
        }
      }
    }
    const idx: number[] = [];
    const wide = new Uint8Array(count);
    for (let j = 0; j + B < nz; j += B) {
      for (let i = 0; i + B < nx; i += B) {
        const a = j * nx + i, b = a + B, d = a + B * nx, e = d + B, y = pos[a * 3 + 1];
        let all = !hole;
        for (let q = 0; all && q < (B + 1) ** 2; q++) {
          const k = a + (q % (B + 1)) + Math.floor(q / (B + 1)) * nx;
          all = bed[k] === 1 && pos[k * 3 + 1] === y;
        }
        if (!all) continue;
        idx.push(a, d, b, b, d, e);
        for (let q = 0; q < B * B; q++) wide[a + (q % B) + Math.floor(q / B) * nx] = 1;
      }
    }
    for (let j = 0; j < nz - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        if (wide[j * nx + i] || hole?.(i, j)) continue;
        const a = j * nx + i, b = a + 1, d = a + nx, e = d + 1;
        idx.push(a, d, b, b, d, e);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    g.setAttribute("urban", new THREE.BufferAttribute(urban, 1));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  };
  const f = ground.fine;
  const x1 = f.x0 + (f.nx - 1) * f.step, z1 = f.z0 + (f.ny - 1) * f.step;
  const out: THREE.BufferGeometry[] = [];
  if (f.nx > 2) {
    const T = 56; // cells: tiles of 3.5 km
    for (let j = 0; j < f.ny - 1; j += T) {
      for (let i = 0; i < f.nx - 1; i += T) out.push(patch(f.x0 + i * f.step, f.z0 + j * f.step, Math.min(T, f.nx - 1 - i) + 1, Math.min(T, f.ny - 1 - j) + 1, f.step, null));
    }
  }
  if (h.length) {
    out.push(
      patch(-half, -half, n, n, step, f.nx > 2 ? (i, j) => {
        const x = -half + (i + 0.5) * step, z = -half + (j + 0.5) * step;
        return x > f.x0 && x < x1 && z > f.z0 && z < z1;
      } : null),
    );
  }
  return out;
}

/** Splits an indexed geometry into square tiles, so that the parts behind the camera are not drawn. */
export function tiles(g: THREE.BufferGeometry | null, size: number): THREE.BufferGeometry[] {
  const index = g?.index;
  if (!g || !index) return g ? [g] : [];
  const pos = g.getAttribute("position");
  const by = new Map<string, number[]>();
  for (let i = 0; i + 2 < index.count; i += 3) {
    const [a, b, c] = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    const key = `${Math.floor((pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3 / size)},${Math.floor((pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3 / size)}`;
    const list = by.get(key);
    if (list) list.push(a, b, c);
    else by.set(key, [a, b, c]);
  }
  const out = [...by.values()].map((list) => {
    const at = new Map<number, number>();
    const idx = list.map((v) => {
      const k = at.get(v) ?? at.size;
      at.set(v, k);
      return k;
    });
    const t = new THREE.BufferGeometry();
    for (const name of Object.keys(g.attributes)) {
      const src = g.getAttribute(name), n = src.itemSize;
      const data = new Float32Array(at.size * n);
      for (const [v, k] of at) for (let c = 0; c < n; c++) data[k * n + c] = src.getComponent(v, c);
      t.setAttribute(name, new THREE.BufferAttribute(data, n));
    }
    t.setIndex(idx);
    return t;
  });
  g.dispose();
  return out;
}

/** The towers around the district (walls with metre UVs for the window texture, flat roofs). */
export function towersGeometry(towers: SurroundingsData["towers"], ground: Ground, hide: (x: number, north: number) => boolean): THREE.BufferGeometry | null {
  const pos: number[] = [];
  const uv: number[] = [];
  const roofPos: number[] = [];
  const own: number[] = [], col: number[] = [];
  const paints = FAR_PAINT.map((c) => new THREE.Color(c));
  for (const { h, p } of towers) {
    const m = p.length / 2;
    if (m < 3) continue;
    let cx = 0, cy = 0;
    for (let i = 0; i < m; i++) {
      cx += p[i * 2];
      cy += p[i * 2 + 1];
    }
    if (hide(cx / m, cy / m)) continue;
    const foot = ground.height(cx / m, -cy / m);
    const seed = ownOf(cx / m, cy / m);
    const paint = paints[Math.floor(((seed * 41.7) % 1) * paints.length)];
    const block = (ring: number[], from: number, to: number, street: number) => {
      let run = 0;
      for (let i = 0; i < m; i++) {
        const x0 = ring[i * 2], y0 = ring[i * 2 + 1];
        const x1 = ring[((i + 1) % m) * 2], y1 = ring[((i + 1) % m) * 2 + 1];
        const len = Math.hypot(x1 - x0, y1 - y0);
        const u0 = run, u1 = run + len;
        run = u1;
        // counter-clockwise ring seen from above: the wall faces outward
        pos.push(x0, from, -y0, x1, from, -y1, x1, to, -y1, x0, from, -y0, x1, to, -y1, x0, to, -y0);
        uv.push(u0, from - street, u1, from - street, u1, to - street, u0, from - street, u1, to - street, u0, to - street);
        for (let k = 0; k < 6; k++) {
          own.push(seed);
          col.push(paint.r, paint.g, paint.b);
        }
      }
      const contour: THREE.Vector2[] = [];
      for (let i = 0; i < m; i++) contour.push(new THREE.Vector2(ring[i * 2], ring[i * 2 + 1]));
      for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(contour, [])) {
        for (const k of [a, b, c]) roofPos.push(contour[k].x, to, -contour[k].y);
      }
    };
    block(p, foot - 4, foot + h, foot); // walls go into the slope
    // the lift's machine room
    if (h > 28) block(p.map((v, i) => { const mid = (i % 2 ? cy : cx) / m; return mid + (v - mid) * 0.42; }), foot + h, foot + h + 4.2, foot);
  }
  if (!pos.length) return null;
  const wallCount = pos.length / 3;
  const g = new THREE.BufferGeometry();
  const all = pos.concat(roofPos);
  const allUv = uv.concat(new Array((roofPos.length / 3) * 2).fill(0));
  g.setAttribute("position", new THREE.Float32BufferAttribute(all, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(allUv, 2));
  g.setAttribute("own", new THREE.Float32BufferAttribute(own.concat(new Array<number>(roofPos.length / 3).fill(0)), 1));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col.concat(new Array<number>(roofPos.length).fill(1)), 3));
  g.addGroup(0, wallCount, 0);
  g.addGroup(wallCount, roofPos.length / 3, 1);
  g.computeVertexNormals();
  return g;
}

/** Seeded random numbers, so the generated textures look the same on every visit. */
function rand(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Aerial look of Metro Manila's dense low-rise blocks (one 400 m tile): streets around 60-120 m blocks packed
 * with small houses, mostly grey and silver tin roofs with some rust, red and blue, and a few trees.
 */
export function cityCarpetTexture(): THREE.CanvasTexture {
  const S = 1024;
  const M = S / 400; // pixels per metre
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const ctx = c.getContext("2d");
  const r = rand(7);
  if (ctx) {
    ctx.fillStyle = "#8a8884"; // asphalt and concrete streets
    ctx.fillRect(0, 0, S, S);
    const roofs = ["#b4b4b0", "#a6a7a5", "#c3c3bf", "#9a9b99", "#8c8f8f", "#a5654f", "#93553f", "#7e8d96", "#b57a5c", "#cfcfcb"];
    const weights = [16, 14, 10, 10, 6, 6, 5, 5, 4, 4];
    const total = weights.reduce((a, b) => a + b, 0);
    const roof = () => {
      let k = r() * total;
      for (let i = 0; i < roofs.length; i++) {
        k -= weights[i];
        if (k <= 0) return roofs[i];
      }
      return roofs[0];
    };
    // blocks between streets (8-12 m), split into lots of 4-12 m with narrow gaps
    let y = 0;
    while (y < S) {
      const bh = (55 + r() * 70) * M;
      const street = (7 + r() * 5) * M;
      let x = 0;
      while (x < S) {
        const bw = (60 + r() * 90) * M;
        for (let yy = y; yy < y + bh - 3 * M; ) {
          const lh = (6 + r() * 8) * M;
          for (let xx = x; xx < x + bw - 3 * M; ) {
            const lw = (4 + r() * 8) * M;
            ctx.fillStyle = roof();
            ctx.fillRect(xx, yy, lw - 0.8 * M, lh - 0.8 * M);
            xx += lw;
          }
          yy += lh;
        }
        if (r() < 0.5) {
          ctx.fillStyle = r() < 0.5 ? "#4f6a45" : "#5d7a4f"; // trees in yards and along streets
          for (let t = 0; t < 3; t++) {
            ctx.beginPath();
            ctx.arc(x + bw * r(), y + bh * r(), (2.5 + r() * 4) * M, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        x += bw + street;
      }
      y += bh + street;
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / 400, 1 / 400);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
