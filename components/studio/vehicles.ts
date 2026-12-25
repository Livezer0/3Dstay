import * as THREE from "three";
import { atmosphere } from "./atmosphere";
import { paintWhiteParts, Shape, type Rgb } from "./shapes";

/**
 * What drives and parks in Manila: motorbikes most of all, then cars, AUVs, vans, jeepneys, tricycles, trucks, buses.
 * The shapes here are for the distance; close up those of vehicles.glb take over, by the same names (closeVehicles.ts).
 */
export const VEHICLES = ["sedan", "hatch", "auv", "suv", "van", "jeepney", "bus", "bike", "courier", "tricycle", "truck"] as const;
export type Vehicle = (typeof VEHICLES)[number];

/** Width, length and height in metres. */
export const VEHICLE_SIZE: Record<Vehicle, readonly [number, number, number]> = {
  sedan: [1.72, 4.4, 1.46], hatch: [1.64, 3.7, 1.5], auv: [1.8, 4.6, 1.75], suv: [1.86, 4.8, 1.8], van: [1.88, 4.85, 2.1], jeepney: [2, 6.7, 2.4], bus: [2.5, 11.2, 3.2],
  bike: [0.55, 1.9, 1.55], courier: [0.55, 1.95, 1.55], tricycle: [1.75, 2.1, 1.65], truck: [2, 6.2, 2.9],
};

const CAR_PAINT = ["#e9e9e6", "#e9e9e6", "#dcdddc", "#c9ccd0", "#a2a6aa", "#6d7175", "#33363a", "#1f2124", "#1f2124", "#741c1c", "#22406a", "#b7a583"];
const PAINT: Record<Vehicle, readonly string[]> = {
  sedan: CAR_PAINT,
  hatch: ["#e9e9e6", "#a3231f", "#d8701e", "#a2a6aa", "#2f5f9a", "#1f2124", "#d7c23a", "#e9e9e6"],
  auv: CAR_PAINT,
  suv: ["#e9e9e6", "#e9e9e6", "#1f2124", "#33363a", "#a2a6aa", "#4a3a30", "#6d7175"],
  van: ["#eceae4", "#eceae4", "#c9ccd0", "#33363a"],
  jeepney: ["#b9bdc2", "#a92f2a", "#2c5f9e", "#d4a52a", "#3b7a4a"],
  bus: ["#e8e6df", "#2f6a4f", "#d8b23c", "#e8e6df"],
  bike: ["#8e1d1d", "#1f3f7a", "#1c1d1f", "#d0d0cc", "#c4561c", "#2c7a4a"],
  courier: ["#1c1d1f", "#8e1d1d", "#d0d0cc", "#1f3f7a"],
  tricycle: ["#2f7a46", "#a92f2a", "#2c5f9e", "#d4a52a", "#d9d9d5"],
  truck: ["#e8e6df", "#3c6aa0", "#d8b23c", "#e8e6df"],
};
export const paintOf = (kind: Vehicle, roll: number): string => PAINT[kind][Math.floor(roll * PAINT[kind].length) % PAINT[kind].length];

const BODY: Rgb = [1, 1, 1], GLASS: Rgb = [0.018, 0.022, 0.027], DARK: Rgb = [0.022, 0.022, 0.025], TYRE: Rgb = [0.016, 0.016, 0.017], STEEL: Rgb = [0.5, 0.5, 0.51], RIM: Rgb = [0.3, 0.3, 0.31];

/** A wheel lying across the vehicle at (x, z). */
function wheel(s: Shape, x: number, z: number, r: number, w: number) {
  const n = 10;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, b = ((i + 1) / n) * Math.PI * 2;
    const p = (t: number, dx: number, k = 1): [number, number, number] => [x + dx, r + Math.sin(t) * r * k, z + Math.cos(t) * r * k];
    s.quad(p(a, -w / 2), p(a, w / 2), p(b, w / 2), p(b, -w / 2), TYRE);
    for (const side of [-1, 1]) {
      const c: [number, number, number] = [x + (side * w) / 2, r, z];
      const q = side > 0 ? [p(b, w / 2), p(a, w / 2)] : [p(a, -w / 2), p(b, -w / 2)];
      const f = side > 0 ? [p(b, w / 2 + 0.005, 0.62), p(a, w / 2 + 0.005, 0.62)] : [p(a, -w / 2 - 0.005, 0.62), p(b, -w / 2 - 0.005, 0.62)];
      s.tri(c, q[0], q[1], TYRE).tri([c[0] + side * 0.01, r, z], f[0], f[1], RIM);
    }
  }
}

/** Head lamps at the front (tag 1) and red tail lamps at the back (tag -1). */
function lamps(s: Shape, front: number, back: number, y: number, x: number, w: number, h: number) {
  for (const k of [-1, 1]) {
    s.quad([k * x - w, y, front], [k * x + w, y, front], [k * x + w, y + h, front], [k * x - w, y + h, front], [0.8, 0.8, 0.77], 1);
    s.quad([k * x + w, y, back], [k * x - w, y, back], [k * x - w, y + h, back], [k * x + w, y + h, back], [0.3, 0.015, 0.015], -1);
  }
}

/** A windowed cabin on a body: glass all round, posts at the corners, a painted roof. Rectangles are [x half, z back, z front]. */
function cabin(s: Shape, y0: number, foot: Rgb, y1: number, head: Rgb, posts: readonly number[]) {
  const [w0, b0, f0] = foot, [w1, b1, f1] = head;
  s.frustum([-w0, w0, b0, f0], y0, [-w1, w1, b1, f1], y1, GLASS, BODY);
  s.box(-w1, y1, b1, w1, y1 + 0.05, f1, BODY);
  for (const t of posts) {
    // t: how far along the side the post stands, 0 at the back, 1 at the front
    const z0 = b0 + (f0 - b0) * t, z1 = b1 + (f1 - b1) * t;
    for (const k of [-1, 1]) {
      const a = k * (w0 + 0.012), c = k * (w1 + 0.012);
      const q: [number, number, number][] = [[a, y0, z0 - 0.05], [a, y0, z0 + 0.05], [c, y1, z1 + 0.05], [c, y1, z1 - 0.05]];
      if (k > 0) q.reverse();
      s.quad(q[0], q[1], q[2], q[3], BODY);
    }
  }
}

function rider(s: Shape, y: number, z: number, helmet: Rgb = [0.05, 0.05, 0.055]) {
  s.hull([[z - 0.16, 0.17, y, y + 0.5], [z + 0.02, 0.21, y, y + 0.56], [z + 0.16, 0.16, y + 0.12, y + 0.54]], [0.3, 0.3, 0.32]);
  for (const k of [-1, 1]) {
    s.box(k * 0.2 - 0.075, y - 0.14, z - 0.1, k * 0.2 + 0.075, y + 0.06, z + 0.42, [0.04, 0.05, 0.08]); // thighs
    s.box(k * 0.2 - 0.06, y - 0.5, z + 0.3, k * 0.2 + 0.06, y - 0.1, z + 0.42, [0.04, 0.05, 0.08]);
    s.box(k * 0.27 - 0.045, y + 0.3, z + 0.05, k * 0.27 + 0.045, y + 0.4, z + 0.52, [0.32, 0.19, 0.12]); // arms
  }
  s.hull([[z - 0.12, 0.09, y + 0.62, y + 0.86], [z + 0.02, 0.13, y + 0.58, y + 0.9], [z + 0.15, 0.09, y + 0.62, y + 0.86]], helmet);
}

function motorbike(s: Shape) {
  wheel(s, 0, -0.62, 0.28, 0.11);
  wheel(s, 0, 0.66, 0.28, 0.1);
  s.hull([[-0.85, 0.09, 0.55, 0.72], [-0.3, 0.13, 0.42, 0.78], [0.2, 0.11, 0.34, 0.6], [0.5, 0.15, 0.5, 0.95], [0.68, 0.1, 0.72, 0.98]], BODY);
  s.box(-0.36, 0.98, 0.44, 0.36, 1.02, 0.49, DARK);
  s.hull([[-0.72, 0.12, 0.72, 0.8], [-0.1, 0.13, 0.72, 0.8], [0.1, 0.08, 0.7, 0.77]], DARK);
  s.quad([-0.07, 0.72, 0.7], [0.07, 0.72, 0.7], [0.07, 0.86, 0.7], [-0.07, 0.86, 0.7], [0.8, 0.8, 0.77], 1);
  s.quad([0.07, 0.62, -0.87], [-0.07, 0.62, -0.87], [-0.07, 0.7, -0.87], [0.07, 0.7, -0.87], [0.3, 0.015, 0.015], -1);
}

const BUILD: Record<Vehicle, (s: Shape) => void> = {
  sedan: (s) => {
    s.hull([[-2.2, 0.72, 0.42, 0.86], [-2.05, 0.84, 0.3, 0.98], [-1.2, 0.88, 0.24, 1.0], [1.0, 0.88, 0.24, 0.96], [1.95, 0.83, 0.28, 0.82], [2.2, 0.68, 0.36, 0.68]], BODY);
    cabin(s, 0.94, [0.79, -1.75, 1.0], 1.42, [0.6, -1.02, 0.2], [0, 0.42, 1]);
    for (const z of [-1.35, 1.38]) for (const x of [-0.78, 0.78]) wheel(s, x, z, 0.32, 0.22);
    lamps(s, 2.17, -2.18, 0.56, 0.56, 0.16, 0.12);
    s.box(-0.35, 0.4, 2.14, 0.35, 0.56, 2.2, DARK).box(-0.92, 0.9, 0.62, -0.84, 1.04, 0.78, BODY).box(0.84, 0.9, 0.62, 0.92, 1.04, 0.78, BODY);
  },
  hatch: (s) => {
    s.hull([[-1.86, 0.7, 0.42, 0.98], [-1.7, 0.8, 0.3, 1.02], [0.8, 0.82, 0.24, 0.96], [1.6, 0.78, 0.28, 0.82], [1.86, 0.62, 0.36, 0.66]], BODY);
    cabin(s, 0.95, [0.75, -1.72, 0.85], 1.45, [0.58, -1.42, 0.12], [0, 0.42, 1]);
    for (const z of [-1.27, 1.13]) for (const x of [-0.74, 0.74]) wheel(s, x, z, 0.3, 0.2);
    lamps(s, 1.84, -1.85, 0.58, 0.52, 0.15, 0.12);
  },
  suv: (s) => {
    s.hull([[-2.38, 0.8, 0.5, 1.15], [-2.25, 0.9, 0.4, 1.2], [1.0, 0.93, 0.36, 1.17], [2.1, 0.9, 0.38, 1.08], [2.39, 0.78, 0.48, 0.92]], BODY);
    cabin(s, 1.16, [0.86, -2.25, 1.0], 1.77, [0.7, -2.02, 0.34], [0, 0.3, 0.64, 1]);
    for (const z of [-1.33, 1.42]) for (const x of [-0.82, 0.82]) wheel(s, x, z, 0.39, 0.26);
    lamps(s, 2.36, -2.38, 0.84, 0.6, 0.16, 0.14);
  },
  auv: (s) => {
    s.hull([[-2.32, 0.8, 0.45, 1.05], [-2.2, 0.9, 0.34, 1.12], [1.2, 0.92, 0.3, 1.1], [2.05, 0.88, 0.32, 1.02], [2.34, 0.76, 0.42, 0.86]], BODY);
    cabin(s, 1.08, [0.84, -2.2, 1.15], 1.72, [0.7, -2.02, 0.42], [0, 0.3, 0.64, 1]);
    for (const z of [-1.45, 1.45]) for (const x of [-0.82, 0.82]) wheel(s, x, z, 0.37, 0.25);
    lamps(s, 2.31, -2.33, 0.72, 0.6, 0.16, 0.14);
    s.box(-0.42, 0.55, 2.28, 0.42, 0.82, 2.36, DARK).box(-0.98, 1.05, 0.8, -0.9, 1.24, 0.98, BODY).box(0.9, 1.05, 0.8, 0.98, 1.24, 0.98, BODY);
  },
  van: (s) => {
    s.hull([[-2.6, 0.86, 0.4, 1.2], [-2.5, 0.94, 0.3, 1.26], [1.7, 0.94, 0.3, 1.24], [2.4, 0.9, 0.34, 1.08], [2.62, 0.78, 0.44, 0.84]], BODY);
    cabin(s, 1.2, [0.91, -2.5, 2.0], 2.0, [0.78, -2.42, 1.0], [0, 0.26, 0.52, 0.74, 1]);
    s.hull([[-2.42, 0.76, 1.98, 2.12], [1.0, 0.76, 1.98, 2.1]], BODY);
    for (const z of [-1.55, 1.6]) for (const x of [-0.85, 0.85]) wheel(s, x, z, 0.35, 0.23);
    lamps(s, 2.59, -2.62, 0.7, 0.62, 0.15, 0.17);
  },
  jeepney: (s) => {
    s.box(-0.97, 0.55, -3.25, 0.97, 1.18, 1.35, BODY).box(-1.0, 0.86, -3.27, 1.0, 0.94, 1.4, STEEL);
    s.box(-0.93, 1.18, -3.15, 0.93, 1.82, 1.2, GLASS); // the open sides, dark inside
    for (const z of [-3.2, -2.3, -1.4, -0.5, 0.35, 1.2]) for (const k of [-0.95, 0.95]) s.box(k - 0.03, 1.18, z - 0.04, k + 0.03, 1.84, z + 0.04, BODY);
    s.hull([[-3.35, 0.94, 1.82, 2.12], [1.0, 1.0, 1.82, 2.16], [1.55, 0.94, 1.84, 2.06]], STEEL);
    s.hull([[1.3, 0.72, 0.5, 1.2], [2.95, 0.64, 0.5, 1.12], [3.08, 0.56, 0.55, 1.0]], BODY).box(-0.5, 0.55, 3.05, 0.5, 1.0, 3.13, STEEL).box(-0.86, 0.36, 3.05, 0.86, 0.5, 3.22, STEEL);
    s.box(-0.7, 1.95, 1.5, 0.7, 2.2, 1.6, [0.75, 0.6, 0.12]);
    s.hull([[1.7, 0.12, 0.75, 0.95], [2.6, 0.14, 0.8, 0.98]], BODY);
    for (const z of [-2.1, 2.15]) for (const x of [-0.84, 0.84]) wheel(s, x, z, 0.4, 0.24);
    lamps(s, 3.14, -3.29, 0.76, 0.42, 0.11, 0.18);
  },
  bus: (s) => {
    s.hull([[-5.72, 1.14, 0.42, 1.3], [-5.6, 1.24, 0.32, 1.34], [5.5, 1.24, 0.32, 1.34], [5.76, 1.14, 0.42, 1.28]], BODY);
    cabin(s, 1.3, [1.235, -5.65, 5.66], 2.62, [1.2, -5.6, 5.5], [0, 0.12, 0.24, 0.36, 0.48, 0.6, 0.72, 0.84, 1]);
    s.hull([[-5.62, 1.12, 2.6, 3.1], [5.4, 1.12, 2.6, 3.1], [5.6, 1.05, 2.62, 2.95]], BODY).box(-0.9, 3.08, -3.4, 0.9, 3.3, -1.2, [0.75, 0.75, 0.74]);
    for (const z of [-3.4, 3.6]) for (const x of [-1.1, 1.1]) wheel(s, x, z, 0.48, 0.28);
    lamps(s, 5.78, -5.74, 0.62, 0.88, 0.2, 0.16);
    s.box(-0.8, 2.66, 5.5, 0.8, 2.9, 5.62, [0.9, 0.55, 0.12], [0.9, 0.55, 0.12], 0.6);
  },
  bike: (s) => {
    motorbike(s);
    rider(s, 0.78, -0.18);
  },
  courier: (s) => {
    BUILD.bike(s);
    s.box(-0.22, 0.92, -1.0, 0.22, 1.34, -0.55, [0.035, 0.12, 0.085]);
  },
  tricycle: (s) => {
    BUILD.bike(s);
    // the sidecar rides on the right, which is -x for someone facing +z
    s.box(-1.26, 0.3, -1.05, -0.46, 0.9, 0.8, BODY).box(-1.24, 0.9, -1.0, -0.48, 1.46, 0.3, GLASS);
    s.box(-1.34, 1.6, -1.12, 0.38, 1.68, 0.62, BODY);
    for (const [x, z] of [[-1.22, 0.3], [-0.5, 0.3], [-1.22, -0.98], [-0.5, -0.98], [0.3, 0.5]]) s.box(x - 0.02, 0.9, z - 0.02, x + 0.02, 1.62, z + 0.02, STEEL);
    wheel(s, -1.36, -0.45, 0.25, 0.1);
  },
  truck: (s) => {
    s.hull([[1.7, 1.0, 0.5, 2.2], [3.3, 1.0, 0.45, 2.1], [3.6, 0.95, 0.5, 1.35]], BODY);
    s.frustum([-0.92, 0.92, 3.3, 3.64], 1.32, [-0.86, 0.86, 3.0, 3.36], 2.08, GLASS);
    s.box(-1.08, 0.95, -3.6, 1.08, 3.0, 1.55, [0.75, 0.75, 0.73], [0.68, 0.68, 0.66]).box(-0.9, 0.55, -3.5, 0.9, 0.95, 1.7, DARK);
    for (const z of [-2.4, 2.6]) for (const x of [-0.95, 0.95]) wheel(s, x, z, 0.42, 0.28);
    lamps(s, 3.62, -3.62, 0.72, 0.74, 0.14, 0.16);
  },
};

const made = new Map<Vehicle | "parkedBike", THREE.BufferGeometry>();
/** Facing +z. A fresh copy every time: instanced meshes hang their own attributes on it. */
export function vehicleGeometry(kind: Vehicle | "parkedBike"): THREE.BufferGeometry {
  let g = made.get(kind);
  if (!g) {
    const s = new Shape();
    if (kind === "parkedBike") motorbike(s);
    else BUILD[kind](s);
    g = s.build("lamp", 0.75);
    made.set(kind, g);
  }
  return g.clone();
}

/** Paint, glass and lamps; the lamps burn after dark when `lit`. */
export function vehicleMaterial(lit: boolean): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.12, envMapIntensity: 1.5 });
  m.onBeforeCompile = (sh) => {
    paintWhiteParts(sh);
    sh.uniforms.uNight = atmosphere.uNight;
    sh.uniforms.uLit = { value: lit ? 1 : 0 };
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nattribute float lamp;\nvarying float vLamp;\nvarying float vHigh;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvLamp = lamp;\nvHigh = position.y;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vLamp;\nvarying float vHigh;\nuniform float uNight;\nuniform float uLit;")
      // road dust on the sills, and the dark under the car
      .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb *= mix( 0.55, 1.0, smoothstep( 0.15, 0.7, vHigh ) );")
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += ( smoothstep( 0.4, 1.0, vLamp ) * vec3( 6.0, 5.4, 4.4 ) + step( 0.5, - vLamp ) * vec3( 3.4, 0.12, 0.06 ) ) * uNight * uLit;\ntotalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.7, 0.42 ) * 0.25 * uNight;");
  };
  m.customProgramCacheKey = () => "vehicle";
  return m;
}
