import * as THREE from "three";
import { atmosphere, LAMP_LIGHT_GLSL } from "./atmosphere";
import type { Ground } from "./ground";
import { dice } from "./nearInstances";
import type { SceneRoad } from "./Traffic";

/** What the map knows about a district's streets (<slug>.details.json, scripts/osm/street_details.py), in decimetres and degrees. */
export interface StreetFacts {
  /** x, z, direction of travel, width. */
  stop: number[][];
  /** The four corners of a yellow box. */
  box: number[][];
  /** x, z, direction of travel, and which ways it points: 1 ahead, 2 left, 4 right, 8 back. */
  arrow: number[][];
  /** Lane lines: 1 for the middle of a two-way street, then x, z points. */
  lane: number[][];
  bike: number[][];
  /** Mast of a traffic light: x, z, direction of travel, reach of its arm over the street. */
  light: number[][];
  /** x, z and the direction of the street from the lamp. */
  lamp: number[][];
  globe: number[][];
  /** Palms on a median: x, z. */
  palm: number[][];
  rail: number[][];
  fence: number[][];
  hedge: number[][];
  post: number[][];
}
const KEYS = ["stop", "box", "arrow", "lane", "bike", "light", "lamp", "globe", "palm", "rail", "fence", "hedge", "post"] as const;

export function parseFacts(v: unknown): StreetFacts | null {
  if (typeof v !== "object" || v === null) return null;
  const from = v as Record<string, unknown>;
  const rows = (k: string): number[][] => {
    const list = from[k];
    return Array.isArray(list) ? list.filter((r): r is number[] => Array.isArray(r) && r.every((n) => typeof n === "number")) : [];
  };
  return Object.fromEntries(KEYS.map((k) => [k, rows(k)])) as unknown as StreetFacts;
}

/** The colour of road paint, and how broad the lines of a yellow box are (m), read from each area's street photos. */
export interface PaintLook {
  box: string;
  boxLine: number;
  /** A second line beside the bike lane's white one. */
  bike?: string;
}

/** The stretches of each road between its junctions, in metres along it. */
export function betweenJunctions(roads: SceneRoad[]): [number, number][][] {
  const arms = new Map<string, number>(), half = new Map<string, number>();
  const key = (r: SceneRoad, i: number) => `${r.p[i]},${r.p[i + 1]}`;
  for (const r of roads) {
    if (r.y) continue;
    for (let i = 0; i < r.p.length; i += 2) {
      const k = key(r, i);
      arms.set(k, (arms.get(k) ?? 0) + (i === 0 || i === r.p.length - 2 ? 1 : 2));
      half.set(k, Math.max(half.get(k) ?? 0, r.w / 20));
    }
  }
  return roads.map((r) => {
    const gaps: [number, number][] = [];
    let d = 0;
    for (let i = 0; i < r.p.length; i += 2) {
      if (i > 0) d += Math.hypot(r.p[i] - r.p[i - 2], r.p[i + 1] - r.p[i - 1]) / 10;
      if ((arms.get(key(r, i)) ?? 0) < 3) continue;
      const clear = (half.get(key(r, i)) ?? 0) + (r.s ?? 0) / 10 + 0.5;
      gaps.push([d - clear, d + clear]);
    }
    const open: [number, number][] = [];
    let at = 0;
    for (const [a, b] of gaps) {
      if (a - at > 3) open.push([at, a]);
      at = Math.max(at, b);
    }
    if (d - at > 3) open.push([at, d]);
    return open;
  });
}

/** The palms of a median in the place of what the map's planting put there (list as in treesOffRoads). */
export function withPalms(trees: number[], facts: StreetFacts): number[] {
  if (facts.palm.length === 0) return trees;
  const r = dice(23), out: number[] = [];
  for (let i = 0; i + 4 < trees.length; i += 5) {
    const near = trees[i + 2] !== SHRUB && facts.fence.some((f) => {
      for (let k = 0; k + 3 < f.length; k += 2) {
        const dx = f[k + 2] - f[k], dz = f[k + 3] - f[k + 1], t = THREE.MathUtils.clamp(((trees[i] - f[k]) * dx + (trees[i + 1] - f[k + 1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
        if (Math.hypot(f[k] + dx * t - trees[i], f[k + 1] + dz * t - trees[i + 1]) < 20) return true;
      }
      return false;
    });
    if (!near) for (let k = 0; k < 5; k++) out.push(trees[i + k]);
  }
  for (const [x, z] of facts.palm) out.push(x, z, PALM, 30 + r() * 6, 62 + r() * 22);
  return out;
}
/** Places in TREE_KINDS. */
const PALM = 4, SHRUB = 6;

/** Leaves out the trees (x, z, kind, crown, height) that the map's planting puts on a carriageway. */
export function treesOffRoads(trees: number[], roads: SceneRoad[]): number[] {
  const CELL = 300, cells = new Map<string, number[][]>();
  for (const r of roads) {
    if (r.y) continue;
    for (let i = 0; i + 3 < r.p.length; i += 2) {
      const [ax, az, bx, bz] = r.p.slice(i, i + 4), h = r.w / 2;
      for (let x = Math.floor((Math.min(ax, bx) - h) / CELL); x <= (Math.max(ax, bx) + h) / CELL; x++) {
        for (let z = Math.floor((Math.min(az, bz) - h) / CELL); z <= (Math.max(az, bz) + h) / CELL; z++) {
          const list = cells.get(`${x},${z}`) ?? [];
          if (list.length === 0) cells.set(`${x},${z}`, list);
          list.push([ax, az, bx, bz, h]);
        }
      }
    }
  }
  const out: number[] = [];
  for (let i = 0; i + 4 < trees.length; i += 5) {
    const x = trees[i], z = trees[i + 1];
    const on = cells.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`)?.some(([ax, az, bx, bz, h]) => {
      const dx = bx - ax, dz = bz - az, t = THREE.MathUtils.clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1), 0, 1);
      return Math.hypot(ax + dx * t - x, az + dz * t - z) < h;
    });
    if (!on) for (let k = 0; k < 5; k++) out.push(trees[i + k]);
  }
  return out;
}

type Line = [number, number][]; // x, z in metres

/** A line of a road, `off` metres to the right, from `a` to `b` metres along it. */
function beside(p: number[], off: number, a: number, b: number): Line {
  const out: Line = [];
  let d = 0;
  for (let i = 0; i + 3 < p.length; i += 2) {
    const ax = p[i] / 10, az = p[i + 1] / 10, bx = p[i + 2] / 10, bz = p[i + 3] / 10, l = Math.hypot(bx - ax, bz - az);
    if (l > 0.01 && d + l > a && d < b) {
      const s = Math.max(0, (a - d) / l), t = Math.min(1, (b - d) / l), nx = -(bz - az) / l, nz = (bx - ax) / l;
      if (out.length === 0) out.push([ax + (bx - ax) * s + nx * off, az + (bz - az) * s + nz * off]);
      out.push([ax + (bx - ax) * t + nx * off, az + (bz - az) * t + nz * off]);
    }
    d += l;
  }
  return out;
}

export const pairs = (row: number[], from = 0): Line => {
  const out: Line = [];
  for (let i = from; i + 1 < row.length; i += 2) out.push([row[i] / 10, row[i + 1] / 10]);
  return out;
};

/** Gathers flat shapes: a position, a colour and how much of it traffic has worn away (0-1). */
class Flat {
  private readonly pos: number[] = [];
  private readonly col: number[] = [];
  private readonly worn: number[] = [];

  poly(pts: Line, y: number, c: THREE.Color, worn: number) {
    let turn = 0;
    for (let i = 0; i < pts.length; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % pts.length];
      turn += ax * bz - bx * az;
    }
    for (let i = 1; i + 1 < pts.length; i++) {
      for (const k of turn > 0 ? [0, i + 1, i] : [0, i, i + 1]) {
        this.pos.push(pts[k][0], y, pts[k][1]);
        this.col.push(c.r, c.g, c.b);
        this.worn.push(worn);
      }
    }
  }

  /** A painted line, whole or in dashes. */
  line(pts: Line, w: number, y: number, c: THREE.Color, worn: number, dash = 0, gap = 0) {
    const h = w / 2;
    let d = 0;
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1], l = Math.hypot(bx - ax, bz - az);
      if (l < 0.01) continue;
      const ux = (bx - ax) / l, uz = (bz - az) / l;
      const piece = (s: number, t: number) =>
        this.poly([[ax + ux * s - uz * h, az + uz * s + ux * h], [ax + ux * t - uz * h, az + uz * t + ux * h], [ax + ux * t + uz * h, az + uz * t - ux * h], [ax + ux * s + uz * h, az + uz * s - ux * h]], y, c, worn);
      if (!dash) piece(0, l);
      else for (let k = Math.floor(d / (dash + gap)); k * (dash + gap) < d + l; k++) {
        const s = Math.max(0, k * (dash + gap) - d), t = Math.min(l, k * (dash + gap) + dash - d);
        if (t - s > 0.05) piece(s, t);
      }
      d += l;
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(Float32Array.from({ length: this.pos.length }, (_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute("worn", new THREE.Float32BufferAttribute(this.worn, 1));
    return g;
  }
}

/** Turn arrows as painted in Metro Manila: slim stems, long heads. x to the right, y ahead, in metres. */
function arrowShapes(code: number): Line[] {
  const out: Line[] = [[[-0.09, 0], [0.09, 0], [0.09, code & 1 ? 3.5 : 2.6], [-0.09, code & 1 ? 3.5 : 2.6]]];
  if (code & 1) out.push([[-0.42, 3.3], [0.42, 3.3], [0, 5.2]]);
  for (const s of [code & 2 ? -1 : 0, code & 4 ? 1 : 0]) {
    if (!s) continue;
    const y = code & 1 ? 1.1 : 2.3;
    out.push([[0, y], [0, y + 0.45], [s * 0.62, y + 1.15], [s * 0.62, y + 0.85]]);
    out.push([[s * 0.55, y + 0.25], [s * 0.55, y + 1.75], [s * 1.25, y + 1.15]]);
  }
  if (code & 8) out.push([[-0.09, 2.6], [-0.09, 2.85], [-0.9, 2.85], [-0.9, 2.6]], [[-0.9, 2.85], [-0.72, 2.85], [-0.72, 1.6], [-0.9, 1.6]], [[-1.2, 1.7], [-0.42, 1.7], [-0.81, 0.3]]);
  return out;
}

const ASPHALT = new THREE.Color("#545351"), WHITE = new THREE.Color("#d9d9d2"), YELLOW = new THREE.Color("#c79a2c"), TAR = new THREE.Color("#242425"), GUTTER = new THREE.Color("#8d8b85"), IRON = new THREE.Color("#353433"), RIM = new THREE.Color("#7b7974");
/** Over the roads (0.12) and the zebras (0.14) of the model, in layers. */
const LOW_Y = 0.145, PAINT_Y = 0.155, TOP_Y = 0.16;

/** All the paint, seams and covers of a district's streets as one surface, laid on the real ground. */
export function paintStreets(facts: StreetFacts, roads: SceneRoad[], ground: Ground, look: PaintLook): THREE.Mesh {
  const f = new Flat(), box = new THREE.Color(look.box);
  const ahead = (deg: number): [number, number] => [Math.sin((deg * Math.PI) / 180), -Math.cos((deg * Math.PI) / 180)];

  // not from the map: gutters, tar in the cracks and iron covers, as on every street photo
  const open = betweenJunctions(roads);
  roads.forEach((r, i) => {
    if (r.y || !r.s) return;
    const half = r.w / 20, rnd = dice(i * 13 + 7);
    for (const [a, b] of open[i]) {
      for (const side of [1, -1]) f.line(beside(r.p, side * (half - 0.16), a, b), 0.34, LOW_Y, GUTTER, 0.45);
      for (let d = a + 8 + rnd() * 40; d < b - 6; d += 30 + rnd() * 70) {
        if (rnd() < 0.5) {
          // a seam across the street, filled with tar
          const pts: Line = [];
          for (let o = -half + 0.3; o <= half - 0.3; o += 0.9) {
            const [q] = beside(r.p, o, d + (rnd() - 0.5) * 0.5, b);
            if (q) pts.push(q);
          }
          f.line(pts, 0.07 + rnd() * 0.06, LOW_Y, TAR, 0.25);
        } else {
          const [q] = beside(r.p, (rnd() - 0.5) * (half - 1), d, b);
          if (!q) continue;
          const ring = (size: number): Line => Array.from({ length: 14 }, (_, k) => [q[0] + Math.cos((k / 7) * Math.PI) * size, q[1] + Math.sin((k / 7) * Math.PI) * size]);
          f.poly(ring(0.44), LOW_Y, RIM, 0.3);
          f.poly(ring(0.34), PAINT_Y, IRON, 0.1);
        }
      }
    }
  });
  for (const row of facts.lane) {
    const pts = pairs(row, 1);
    if (!row[0]) f.line(pts, 0.14, PAINT_Y, WHITE, 0.4, 3, 5);
    else for (const o of [-0.16, 0.16]) f.line(beside(row.slice(1), o, 0, 1e6), 0.12, PAINT_Y, YELLOW, 0.5);
  }
  for (const row of facts.bike) {
    f.line(pairs(row), 0.16, PAINT_Y, WHITE, 0.35);
    if (look.bike) f.line(beside(row, 0.55, 0, 1e6), 0.12, PAINT_Y, new THREE.Color(look.bike), 0.45);
  }
  for (const [x, z, deg, w] of facts.stop) {
    const [dx, dz] = ahead(deg), h = w / 20;
    f.line([[x / 10 + dz * h, z / 10 - dx * h], [x / 10 - dz * h, z / 10 + dx * h]], 0.45, TOP_Y, WHITE, 0.35);
  }
  for (const row of facts.box) {
    const c = pairs(row);
    // clean asphalt first: the model runs the avenue's edge lines and crossings through the middle
    f.poly(c, LOW_Y, ASPHALT, -1);
    f.line([...c, c[0]], look.boxLine, PAINT_Y, box, 0.35);
    f.line([c[0], c[2]], look.boxLine, TOP_Y, box, 0.4);
    f.line([c[1], c[3]], look.boxLine, TOP_Y, box, 0.4);
  }
  for (const [x, z, deg, code] of facts.arrow) {
    const [dx, dz] = ahead(deg);
    for (const s of arrowShapes(code)) f.poly(s.map(([a, b]) => [x / 10 + dx * (b - 2.5) - dz * a, z / 10 + dz * (b - 2.5) + dx * a]), PAINT_Y, WHITE, 0.35);
  }
  const flat = f.build(), g = ground.drape(flat);
  flat.dispose();
  const mesh = new THREE.Mesh(g, paintMaterial());
  mesh.receiveShadow = true;
  mesh.raycast = () => {};
  mesh.renderOrder = 1;
  return mesh;
}

/** Road paint: chipped and dirty where the wheels pass, gone in the distance before it would flicker. */
function paintMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uNoise = atmosphere.uNoise;
    sh.uniforms.uNight = atmosphere.uNight;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float worn;\nvarying float vWorn;\nvarying vec3 vPaintAt;")
      .replace("#include <project_vertex>", "#include <project_vertex>\nvWorn = worn;\nvPaintAt = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying float vWorn;\nvarying vec3 vPaintAt;\nuniform sampler2D uNoise;\nuniform float uNight;${LAMP_LIGHT_GLSL}`)
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float broad = texture2D( uNoise, vPaintAt.xz / 31.0 ).r;
        float chips = texture2D( uNoise, vPaintAt.xz / 1.7 ).g * 0.6 + texture2D( uNoise, vPaintAt.zx / 0.43 ).g * 0.4;
        float away = length( vViewPosition );
        float left = smoothstep( vWorn * 0.72, vWorn * 0.72 + 0.16, chips + ( broad - 0.5 ) * 0.5 + 0.12 );
        diffuseColor.a *= mix( 0.3, 0.92, mix( left, 0.82, smoothstep( 40.0, 160.0, away ) ) ) * ( 1.0 - smoothstep( 500.0, 900.0, away ) );
        // worn below 0: fresh asphalt, which covers what lies under it
        if ( vWorn < 0.0 ) diffuseColor = vec4( diffuseColor.rgb * mix( 0.97, 1.16, texture2D( uNoise, vPaintAt.xz / 95.0 ).r ) * mix( 0.94, 1.06, chips ), 1.0 );
        else diffuseColor.rgb *= mix( 0.74, 1.0, broad );`,
      )
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * lampSeen( lampLight( vPaintAt.xz, uNoise ), length( vViewPosition ) ) * 1.7 * uNight;");
  };
  m.customProgramCacheKey = () => "street-paint";
  return m;
}
