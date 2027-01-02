import * as THREE from "three";
import { atmosphere } from "./atmosphere";
import { dice } from "./nearInstances";
import { paintWhiteParts, Shape, type Rgb } from "./shapes";

/**
 * What stands along the streets, shaped after the street photos: lamps of each area, traffic lights, railings,
 * planting. All of it faces +z: a lamp towards its street, a traffic light towards the traffic that it stops.
 */
const rgb = (hex: string): Rgb => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
};
const WHITE: Rgb = [1, 1, 1], BLACK = rgb("#1b1d1e"), STEEL = rgb("#8d9294"), ORANGE = rgb("#e2501c"), BAND = rgb("#dddcd6");
/** Codes for the shader: a lamp, and the three lights of a signal. */
const LAMP = 1, RED = 2, AMBER = 3, GREEN = 4;

/** A bar with a square section between two points. */
function bar(s: Shape, a: readonly [number, number, number], b: readonly [number, number, number], r: number, k: Rgb) {
  const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
  const u = new THREE.Vector3().crossVectors(d, Math.abs(d.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).normalize().multiplyScalar(r);
  const v = new THREE.Vector3().crossVectors(d, u).normalize().multiplyScalar(r);
  const at = (p: readonly [number, number, number], i: number): [number, number, number] => {
    const [x, y] = [[1, 1], [-1, 1], [-1, -1], [1, -1]][i % 4];
    return [p[0] + u.x * x + v.x * y, p[1] + u.y * x + v.y * y, p[2] + u.z * x + v.z * y];
  };
  for (let i = 0; i < 4; i++) s.quad(at(a, i), at(a, i + 1), at(b, i + 1), at(b, i), k);
}

/** Leaves scattered over a rounded body, darker towards its foot. */
function leaves(s: Shape, n: number, seed: number, half: readonly [number, number, number], y: number, greens: readonly string[]) {
  const r = dice(seed), tones = greens.map(rgb);
  for (let i = 0; i < n; i++) {
    const t = r() * Math.PI * 2, c = r() * 1.7 - 0.7, e = Math.sqrt(Math.max(0, 1 - c * c));
    // a power under 1 squares the body off, as a clipped hedge is
    const f = (v: number) => Math.sign(v) * Math.pow(Math.abs(v), 0.7);
    const p = new THREE.Vector3(f(Math.cos(t) * e) * half[0], y + f(c) * half[1], f(Math.sin(t) * e) * half[2]).multiply(new THREE.Vector3(0.9 + r() * 0.16, 1, 0.9 + r() * 0.16));
    const size = 0.045 + r() * 0.055, a = new THREE.Vector3(r() - 0.5, r() - 0.3, r() - 0.5).normalize().multiplyScalar(size);
    const b = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).cross(a).normalize().multiplyScalar(size * 0.8);
    const k = tones[Math.floor(r() * tones.length)], lit = 0.5 + 0.55 * THREE.MathUtils.clamp((p.y - y + half[1]) / (2 * half[1]), 0, 1) + (r() - 0.5) * 0.25;
    const q: Rgb = [k[0] * lit, k[1] * lit, k[2] * lit];
    const c3 = (v: THREE.Vector3): [number, number, number] => [v.x, v.y, v.z];
    s.quad(c3(p.clone().sub(a).sub(b)), c3(p.clone().add(a).sub(b)), c3(p.clone().add(a).add(b)), c3(p.clone().sub(a).add(b)), q);
  }
}

function bulb(s: Shape, x: number, y: number, z: number, r: number, k: Rgb, tag: number) {
  const n = 5;
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (i / n) * Math.PI, b = -Math.PI / 2 + ((i + 1) / n) * Math.PI;
    s.drum(x, z, y + Math.sin(a) * r, y + Math.sin(b) * r, Math.cos(a) * r, i === n - 1 ? 0 : Math.cos(b) * r, k, null, 12, tag);
  }
}

function lantern(s: Shape, x: number, y: number, z: number, k: Rgb) {
  s.drum(x, z, y, y + 0.16, 0.34, 0.2, k).drum(x, z, y + 0.16, y + 0.42, 0.16, 0.06, k);
  s.drum(x, z, y - 0.07, y, 0.13, 0.24, rgb("#e8e2d2"), null, 10, LAMP);
}

const BUILD = {
  /** BGC: dark green posts with two bell lanterns at different heights, some with banners. */
  lantern: (s: Shape) => {
    const k = rgb("#2c4a42");
    s.drum(0, 0, 0, 0.9, 0.16, 0.12, k).drum(0, 0, 0.9, 7.6, 0.085, 0.06, k);
    bar(s, [0, 6.9, 0], [0, 7.05, 0.95], 0.035, k);
    bar(s, [0, 5.5, 0], [0, 5.65, -0.85], 0.035, k);
    lantern(s, 0, 6.5, 0.95, k);
    lantern(s, 0, 5.1, -0.85, k);
  },
  banner: (s: Shape) => {
    for (const y of [3.05, 4.95]) bar(s, [0, y, 0.05], [0, y, 0.85], 0.02, BLACK);
    s.box(-0.012, 3.1, 0.12, 0.012, 4.9, 0.8, WHITE).box(-0.016, 3.1, 0.12, 0.016, 3.5, 0.8, rgb("#e4e2dc"));
  },
  /** Mall of Asia: tall galvanised posts with a long arm. */
  cobra: (s: Shape) => {
    const k = rgb("#a9adae");
    s.box(-0.2, 0, -0.2, 0.2, 0.35, 0.2, rgb("#9b9992")).drum(0, 0, 0.35, 9.2, 0.1, 0.055, k);
    bar(s, [0, 9.15, 0], [0, 9.75, 1.1], 0.035, k);
    bar(s, [0, 9.75, 1.1], [0, 9.9, 2.3], 0.03, k);
    s.box(-0.14, 9.84, 2.2, 0.14, 9.98, 2.95, k).box(-0.1, 9.81, 2.3, 0.1, 9.84, 2.85, rgb("#e6e4da"), rgb("#e6e4da"), LAMP);
  },
  /** Makati's avenues: dark grey posts. */
  avenue: (s: Shape) => {
    const k = rgb("#596162");
    s.box(-0.19, 0, -0.19, 0.19, 0.5, 0.19, rgb("#8f8d87")).drum(0, 0, 0.5, 8.5, 0.11, 0.065, k);
    bar(s, [0, 8.45, 0], [0, 8.85, 1.7], 0.04, k);
    s.box(-0.15, 8.78, 1.6, 0.15, 8.95, 2.3, k).box(-0.11, 8.75, 1.68, 0.11, 8.78, 2.22, rgb("#e6e4da"), rgb("#e6e4da"), LAMP);
  },
  /** The white ball lamps of Legazpi Village and Ayala Avenue. */
  globe: (s: Shape) => {
    const k = rgb("#c4c6c3");
    s.drum(0, 0, 0, 0.25, 0.14, 0.09, k).drum(0, 0, 0.25, 3.9, 0.05, 0.045, k).drum(0, 0, 3.9, 4.02, 0.07, 0.13, k);
    bulb(s, 0, 4.24, 0, 0.27, rgb("#eceae2"), LAMP);
  },
  noParking: (s: Shape) => {
    s.drum(0, 0, 0, 2.5, 0.03, 0.03, STEEL).box(-0.23, 1.95, 0.03, 0.23, 2.55, 0.045, rgb("#d9d4cf"));
    for (const [r, k, z] of [[0.17, rgb("#b3272d"), 0.05], [0.125, rgb("#d9d4cf"), 0.054]] as const) s.disc(0, 2.3, z, r, k, 14);
    bar(s, [-0.1, 2.2, 0.058], [0.1, 2.4, 0.058], 0.018, rgb("#b3272d"));
    s.box(-0.18, 2.0, 0.045, 0.18, 2.06, 0.05, rgb("#b3272d"));
  },
  mast: (s: Shape) => {
    s.box(-0.22, 0, -0.22, 0.22, 0.3, 0.22, rgb("#8f8d87")).drum(0, 0, 0.3, 6.3, 0.1, 0.075, WHITE);
  },
  /** One metre of arm, to the left of the mast: stretched to its length. */
  arm: (s: Shape) => bar(s, [0, 6.1, 0], [-1, 6.35, 0], 0.055, WHITE),
  /** Three lights in a black box, hung by its middle. */
  signal: (s: Shape) => {
    s.box(-0.19, -0.55, -0.1, 0.19, 0.55, 0.12, BLACK);
    for (const [y, k, tag] of [[0.35, rgb("#5a1410"), RED], [0, rgb("#5a4210"), AMBER], [-0.35, rgb("#0f4a34"), GREEN]] as const) {
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2, b = ((i + 1) / 12) * Math.PI * 2;
        s.tri([0, y, 0.125], [Math.cos(a) * 0.13, y + Math.sin(a) * 0.13, 0.125], [Math.cos(b) * 0.13, y + Math.sin(b) * 0.13, 0.125], k, tag);
      }
      s.box(-0.15, y + 0.13, 0.12, 0.15, y + 0.15, 0.3, BLACK);
    }
  },
  /** Two metres of steel railing along x. */
  rail: (s: Shape) => {
    for (const y of [0.12, 0.98]) bar(s, [-1, y, 0], [1, y, 0], 0.02, STEEL);
    bar(s, [-1, 0, 0], [-1, 1.08, 0], 0.03, STEEL);
    for (let x = -0.8; x < 0.95; x += 0.2) bar(s, [x, 0.12, 0], [x, 0.98, 0], 0.009, STEEL);
  },
  /** Two metres of the black fence on the median of Ayala Avenue, its bars leaning in pairs. */
  fence: (s: Shape) => {
    bar(s, [-1, 1.2, 0], [1, 1.2, 0], 0.018, BLACK);
    bar(s, [-1, 0, 0], [-1, 1.2, 0], 0.026, BLACK);
    for (let x = -0.75; x < 1; x += 0.5) for (const o of [-1, 1]) bar(s, [x + o * 0.05, 0, 0], [x + o * 0.16, 1.2, 0], 0.011, BLACK);
  },
  pot: (s: Shape) => {
    s.drum(0, 0, 0, 0.62, 0.3, 0.42, rgb("#4a2e25")).drum(0, 0, 0.62, 0.72, 0.46, 0.46, rgb("#553429"), rgb("#33291f"));
    leaves(s, 1000, 5, [0.62, 0.62, 0.62], 1.28, ["#5d7a24", "#7d9230", "#435f1f", "#93a040"]);
  },
  hedge: (s: Shape) => {
    s.box(-1.25, 0, -0.34, 1.25, 0.34, 0.34, rgb("#26361a"));
    leaves(s, 1100, 9, [1.35, 0.3, 0.44], 0.24, ["#5a7a31", "#748f3f", "#476427", "#86994a"]);
  },
  post: (s: Shape) => {
    s.drum(0, 0, 0, 0.06, 0.17, 0.14, BLACK).drum(0, 0, 0.06, 0.95, 0.05, 0.045, ORANGE);
    for (const y of [0.5, 0.72]) s.drum(0, 0, y, y + 0.11, 0.054, 0.053, BAND, null);
  },
} satisfies Record<string, (s: Shape) => void>;
export type Thing = keyof typeof BUILD;

export function thingGeometry(kind: Thing): THREE.BufferGeometry {
  const s = new Shape();
  BUILD[kind](s);
  return s.build("lamp", kind === "pot" || kind === "hedge" ? 0 : 0.7);
}

/** Painted metal and leaves; lamps burn after dark, traffic lights always, the crossing streets in turn. */
export function thingMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    paintWhiteParts(sh);
    sh.uniforms.uNight = atmosphere.uNight;
    sh.uniforms.uTime = atmosphere.uTime;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float lamp;\nvarying float vLamp;\nvarying float vTurn;")
      // streets that cross run a good quarter turn apart: they get the other half of the cycle
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvLamp = lamp;\nvTurn = step( abs( instanceMatrix[ 2 ].x ), abs( instanceMatrix[ 2 ].z ) ) * 0.5;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vLamp;\nvarying float vTurn;\nuniform float uNight;\nuniform float uTime;")
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        float at = fract( uTime / 50.0 + vTurn );
        if ( vLamp > 3.5 ) totalEmissiveRadiance += vec3( 0.08, 2.2, 1.1 ) * step( at, 0.42 );
        else if ( vLamp > 2.5 ) totalEmissiveRadiance += vec3( 2.4, 1.3, 0.1 ) * step( 0.42, at ) * step( at, 0.47 );
        else if ( vLamp > 1.5 ) totalEmissiveRadiance += vec3( 2.6, 0.12, 0.07 ) * step( 0.47, at );
        else if ( vLamp > 0.5 ) totalEmissiveRadiance += vec3( 3.2, 2.5, 1.7 ) * uNight;
        else totalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.72, 0.45 ) * 0.28 * uNight;`,
      );
  };
  m.customProgramCacheKey = () => "street-things";
  return m;
}
