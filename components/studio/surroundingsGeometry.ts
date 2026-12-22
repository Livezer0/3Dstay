import * as THREE from "three";

/**
 * Geometry for Metro Manila's surroundings (public/geo/metro-manila.json, written by
 * scripts/surroundings/bake_surroundings.py). Coordinates are metres from the metro origin,
 * x east and y north; the scene's axes are x east, -z north, y up.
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

/**
 * Terrain grid: real heights on the horizon, coloured by land cover. `rise` (0..1) scales the height at a
 * point: 0 under the district being shown, whose own ground is flat, so hills never poke through its streets.
 * `urban` (0..1) tells the shader where to lay the city-roofs texture.
 */
export function terrainGeometry(t: SurroundingsData["terrain"], y: number, rise: (x: number, north: number) => number): THREE.BufferGeometry {
  const { n, half, h, c } = t;
  const step = (2 * half) / (n - 1);
  const pos = new Float32Array(n * n * 3);
  const col = new Float32Array(n * n * 3);
  const uv = new Float32Array(n * n * 2);
  const urban = new Float32Array(n * n);
  const colors = COVER_COLORS.map((s) => new THREE.Color(s));
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      const x = -half + i * step;
      const north = half - j * step;
      const water = c[k] === 6;
      pos[k * 3] = x;
      pos[k * 3 + 1] = y + (water ? -0.4 : Math.max(0, h[k]) * rise(x, north));
      pos[k * 3 + 2] = -north;
      const cc = colors[c[k]] ?? colors[1];
      // hills get greener and darker with height
      const hill = Math.min(1, Math.max(0, h[k] / 400));
      col[k * 3] = cc.r * (1 - 0.25 * hill);
      col[k * 3 + 1] = cc.g * (1 - 0.1 * hill);
      col[k * 3 + 2] = cc.b * (1 - 0.25 * hill);
      uv[k * 2] = x;
      uv[k * 2 + 1] = north;
      urban[k] = c[k] === 0 ? 1 : 0;
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i, b = a + 1, d = a + n, e = d + 1;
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
}

/** The towers around the district (walls with metre UVs for the window texture, flat roofs). */
export function towersGeometry(towers: SurroundingsData["towers"], hide: (x: number, north: number) => boolean): THREE.BufferGeometry | null {
  const pos: number[] = [];
  const uv: number[] = [];
  const roofPos: number[] = [];
  for (const { h, p } of towers) {
    const m = p.length / 2;
    if (m < 3) continue;
    let cx = 0, cy = 0;
    for (let i = 0; i < m; i++) {
      cx += p[i * 2];
      cy += p[i * 2 + 1];
    }
    if (hide(cx / m, cy / m)) continue;
    let run = 0;
    for (let i = 0; i < m; i++) {
      const x0 = p[i * 2], y0 = p[i * 2 + 1];
      const x1 = p[((i + 1) % m) * 2], y1 = p[((i + 1) % m) * 2 + 1];
      const len = Math.hypot(x1 - x0, y1 - y0);
      const u0 = run, u1 = run + len;
      run = u1;
      // counter-clockwise ring seen from above: the wall faces outward
      pos.push(x0, 0, -y0, x1, 0, -y1, x1, h, -y1, x0, 0, -y0, x1, h, -y1, x0, h, -y0);
      uv.push(u0, 0, u1, 0, u1, h, u0, 0, u1, h, u0, h);
    }
    const contour: THREE.Vector2[] = [];
    for (let i = 0; i < m; i++) contour.push(new THREE.Vector2(p[i * 2], p[i * 2 + 1]));
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(contour, [])) {
      for (const k of [a, b, c]) roofPos.push(contour[k].x, h, -contour[k].y);
    }
  }
  if (!pos.length) return null;
  const wallCount = pos.length / 3;
  const g = new THREE.BufferGeometry();
  const all = pos.concat(roofPos);
  const allUv = uv.concat(new Array((roofPos.length / 3) * 2).fill(0));
  g.setAttribute("position", new THREE.Float32BufferAttribute(all, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(allUv, 2));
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

/** Tileable small-wave normal map for water (sum of sine waves with whole wavenumbers). */
export function waterNormalTexture(): THREE.DataTexture {
  const S = 128;
  const data = new Uint8Array(S * S * 4);
  const r = rand(11);
  const waves = Array.from({ length: 10 }, () => ({
    kx: Math.round((r() - 0.5) * 16) || 1,
    ky: Math.round((r() - 0.5) * 16),
    a: 0.4 + r(),
    ph: r() * Math.PI * 2,
  }));
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      let dx = 0, dy = 0;
      for (const w of waves) {
        const k = ((w.kx * x + w.ky * y) / S) * Math.PI * 2 + w.ph;
        const c = Math.cos(k) * w.a;
        dx += c * w.kx;
        dy += c * w.ky;
      }
      const n = new THREE.Vector3(-dx * 0.02, -dy * 0.02, 1).normalize();
      const i = (y * S + x) * 4;
      data[i] = (n.x * 0.5 + 0.5) * 255;
      data[i + 1] = (n.y * 0.5 + 0.5) * 255;
      data[i + 2] = (n.z * 0.5 + 0.5) * 255;
      data[i + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / 45, 1 / 45);
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** Soft cumulus clouds over a 90 km disc, fading out towards its edge. */
export function cloudTexture(): THREE.CanvasTexture {
  const S = 1024;
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const ctx = c.getContext("2d");
  const r = rand(3);
  if (ctx) {
    ctx.clearRect(0, 0, S, S);
    for (let k = 0; k < 420; k++) {
      const x = r() * S, y = r() * S;
      const d = Math.hypot(x - S / 2, y - S / 2) / (S / 2);
      if (d > 0.95 || d < 0.04) continue;
      const puffs = 4 + Math.floor(r() * 8);
      const size = 4 + r() * 12;
      for (let p = 0; p < puffs; p++) {
        const px = x + (r() - 0.5) * size * 3, py = y + (r() - 0.5) * size * 1.6;
        const rad = size * (0.6 + r() * 0.8);
        const g = ctx.createRadialGradient(px, py, 0, px, py, rad);
        const a = 0.5 * (1 - d * d);
        g.addColorStop(0, `rgba(255,255,255,${a})`);
        g.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(px, py, rad, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
