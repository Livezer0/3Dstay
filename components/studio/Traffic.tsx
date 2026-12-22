"use client";

import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { atmosphere } from "./atmosphere";
import type { Ground } from "./ground";

/** A carriageway from <slug>.scene.json, in decimetres: w width, o one-way, p x/z points, y deck heights. */
export interface SceneRoad {
  w: number;
  o: number;
  p: number[];
  y?: number[];
}

interface Lane {
  pts: Float32Array; // x, y, z per point
  cum: Float32Array;
  len: number;
  /** Which way along the points, and how fast. */
  dir: 1 | -1;
  speed: number;
}

const MAX_CARS = 520;
const ROAD_Y = 0.13;
const PAINT = ["#e9e9e6", "#d8d9d8", "#c9ccd0", "#8d9196", "#3c3f44", "#1f2124", "#7d1f1f", "#23406b", "#c9b48a", "#e9e9e6"];

/**
 * Moving traffic: cars, jeepneys and buses keep right in the lanes of the district's real roads, at
 * the pace of Manila traffic, with their lights on after dark. The road shader never changes; only the
 * vehicles' instance matrices are written each frame (a few hundred).
 */
export default function Traffic({ roads, ground }: { roads: SceneRoad[]; ground: Ground }) {
  const set = useMemo(() => {
    const lanes: Lane[] = [];
    for (const plain of roads) {
      const r = closer(plain);
      const w = r.w / 10;
      const n = r.p.length / 2;
      if (n < 2) continue;
      const per = r.o ? Math.max(1, Math.round(w / 3.4)) : Math.max(1, Math.round(w / 2 / 3.4));
      const step = r.o ? w / per : w / 2 / per;
      const speed = w >= 11 ? 10 : w >= 8.5 ? 7.5 : 5;
      for (const dir of r.o ? ([1] as const) : ([1, -1] as const)) {
        for (let k = 0; k < per; k++) {
          // to the right of the direction of travel
          const off = r.o ? -w / 2 + step * (k + 0.5) : dir * step * (k + 0.5);
          lanes.push(laneAt(r, ground, n, off, dir, speed * (0.85 + ((k * 37) % 10) / 33)));
        }
      }
    }
    const usable = lanes.filter((l) => l.len > 25);
    // cars per metre: busier on wide roads
    const weight = usable.map((l) => l.len * (l.speed > 8 ? 1 : l.speed > 6 ? 0.55 : 0.16));
    const total = weight.reduce((a, b) => a + b, 0);
    const want = Math.min(MAX_CARS, Math.round(total / 45));
    let s = 77;
    const rnd = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
    const cars: { lane: number; at: number; kind: number; k: number; pace: number }[] = [];
    const counts = [0, 0, 0];
    let acc = 0;
    usable.forEach((l, i) => {
      acc += (weight[i] / total) * want;
      const n = Math.floor(acc);
      acc -= n;
      const pace = 0.9 + rnd() * 0.2; // everyone in a lane goes at one pace, so no one runs into the next
      const start = rnd();
      for (let c = 0; c < n; c++) {
        const roll = rnd();
        const kind = l.speed > 8 && roll > 0.94 ? 2 : roll > 0.8 ? 1 : 0;
        cars.push({ lane: i, at: ((c + start * 0.9 + rnd() * 0.35) / n) * l.len, kind, k: counts[kind]++, pace });
      }
    });
    const material = carMaterial();
    const shadowMat = new THREE.MeshBasicMaterial({ color: "#000000", transparent: true, opacity: 0.42, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    const group = new THREE.Group();
    const meshes = [carGeometry("car"), carGeometry("jeepney"), carGeometry("bus")].map((g, kind) => {
      const m = new THREE.InstancedMesh(g, material, Math.max(1, counts[kind]));
      m.count = counts[kind];
      return m;
    });
    const c = new THREE.Color();
    for (const car of cars) {
      const color = car.kind === 0 ? PAINT[Math.floor(rnd() * PAINT.length)] : car.kind === 1 ? ["#b9bdc2", "#a92f2a", "#2c5f9e", "#d4a52a", "#3b7a4a"][Math.floor(rnd() * 5)] : ["#e8e6df", "#2f6a4f", "#d8b23c", "#e8e6df"][Math.floor(rnd() * 4)];
      meshes[car.kind].setColorAt(car.k, c.set(color));
    }
    const plane = new THREE.PlaneGeometry(1, 1);
    plane.rotateX(-Math.PI / 2);
    const shadows = new THREE.InstancedMesh(plane, shadowMat, Math.max(1, cars.length));
    shadows.count = cars.length;
    for (const m of [...meshes, shadows]) {
      m.frustumCulled = false;
      m.raycast = () => {};
      m.receiveShadow = m !== shadows;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      group.add(m);
    }
    const tmp = { m: new THREE.Matrix4(), q: new THREE.Quaternion(), p: new THREE.Vector3(), s: new THREE.Vector3(), x: new THREE.Vector3(), y: new THREE.Vector3(), z: new THREE.Vector3(), r: new THREE.Matrix4() };
    const update = (camera: THREE.Camera) => {
      // too small to see from high up
      const show = camera.position.y < 2600;
      group.visible = show;
      if (!show) return;
      const t = atmosphere.uTime.value;
      cars.forEach((car, i) => {
        const l = usable[car.lane];
        let d = (car.at + t * l.speed * car.pace) % l.len;
        if (l.dir < 0) d = l.len - d;
        let a = 0, b = l.cum.length - 1;
        while (b - a > 1) {
          const mid = (a + b) >> 1;
          if (l.cum[mid] <= d) a = mid;
          else b = mid;
        }
        const f = (d - l.cum[a]) / (l.cum[b] - l.cum[a] || 1);
        const P = l.pts;
        tmp.p.set(P[a * 3] + (P[b * 3] - P[a * 3]) * f, P[a * 3 + 1] + (P[b * 3 + 1] - P[a * 3 + 1]) * f, P[a * 3 + 2] + (P[b * 3 + 2] - P[a * 3 + 2]) * f);
        tmp.z.set((P[b * 3] - P[a * 3]) * l.dir, (P[b * 3 + 1] - P[a * 3 + 1]) * l.dir, (P[b * 3 + 2] - P[a * 3 + 2]) * l.dir).normalize();
        tmp.x.set(tmp.z.z, 0, -tmp.z.x).normalize();
        tmp.y.crossVectors(tmp.z, tmp.x);
        tmp.q.setFromRotationMatrix(tmp.r.makeBasis(tmp.x, tmp.y, tmp.z));
        // shrink away at the ends of a road instead of popping
        const end = Math.min(1, Math.min(d, l.len - d) / 4);
        meshes[car.kind].setMatrixAt(car.k, tmp.m.compose(tmp.p, tmp.q, tmp.s.setScalar(Math.max(0.001, end))));
        const [w, len] = SIZE[car.kind];
        tmp.p.y += 0.03;
        shadows.setMatrixAt(i, tmp.m.compose(tmp.p, tmp.q, tmp.s.set((w + 0.35) * end, 1, (len + 0.35) * end)));
      });
      for (const m of meshes) m.instanceMatrix.needsUpdate = true;
      shadows.instanceMatrix.needsUpdate = true;
    };
    return { group, meshes, shadows, material, shadowMat, update };
  }, [roads, ground]);
  useEffect(
    () => () => {
      for (const m of [...set.meshes, set.shadows]) {
        m.geometry.dispose();
        m.dispose();
      }
      set.material.dispose();
      set.shadowMat.dispose();
    },
    [set],
  );

  useFrame(({ camera }) => set.update(camera));
  return <primitive object={set.group} />;
}

const SIZE = [[1.8, 4.4], [2.1, 6.6], [2.5, 11.5]] as const;

/** Extra points on long stretches, so that a lane bends with the ground. */
function closer(r: SceneRoad): SceneRoad {
  const p: number[] = [], y: number[] = [];
  for (let i = 0; i + 1 < r.p.length; i += 2) {
    const k = i / 2;
    if (i > 0) {
      const [x0, z0, x1, z1] = r.p.slice(i - 2, i + 2);
      const parts = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 120);
      for (let q = 1; q < parts; q++) {
        p.push(x0 + ((x1 - x0) * q) / parts, z0 + ((z1 - z0) * q) / parts);
        if (r.y) y.push(r.y[k - 1] + ((r.y[k] - r.y[k - 1]) * q) / parts);
      }
    }
    p.push(r.p[i], r.p[i + 1]);
    if (r.y) y.push(r.y[k]);
  }
  return { w: r.w, o: r.o, p, ...(r.y ? { y } : {}) };
}

function laneAt(r: SceneRoad, ground: Ground, n: number, off: number, dir: 1 | -1, speed: number): Lane {
  const pts = new Float32Array(n * 3), cum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
    const dx = r.p[b * 2] - r.p[a * 2], dz = r.p[b * 2 + 1] - r.p[a * 2 + 1];
    const l = Math.hypot(dx, dz) || 1;
    // x east, z south: the right-hand side of (dx, dz) is (-dz, dx)
    pts[i * 3] = r.p[i * 2] / 10 + (-dz / l) * off;
    pts[i * 3 + 2] = r.p[i * 2 + 1] / 10 + (dx / l) * off;
    pts[i * 3 + 1] = ground.deck(pts[i * 3], pts[i * 3 + 2], r.y ? r.y[i] / 10 : 0) + (r.y ? 0.02 : ROAD_Y);
    if (i > 0) cum[i] = cum[i - 1] + Math.hypot(pts[i * 3] - pts[i * 3 - 3], pts[i * 3 + 2] - pts[i * 3 - 1]);
  }
  return { pts, cum, len: cum[n - 1], dir, speed };
}

/** Low-poly vehicle facing +z. Vertex colour: white body (tinted per car), dark glass and tyres, lamps in blue. */
function carGeometry(kind: "car" | "jeepney" | "bus"): THREE.BufferGeometry {
  const pos: number[] = [], col: number[] = [], lamp: number[] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[], k: number[], l = 0) => {
    for (const v of [a, b, c, a, c, d]) {
      pos.push(...v);
      col.push(...k);
      lamp.push(l);
    }
  };
  // a box that may taper towards its top: half widths and z range at the bottom and top
  const block = (y0: number, y1: number, w0: number, w1: number, zb: [number, number], zt: [number, number], side: number[], top: number[], ends = side) => {
    const p = (x: number, y: number, z: number) => [x, y, z];
    const B = [p(-w0, y0, zb[0]), p(w0, y0, zb[0]), p(w0, y0, zb[1]), p(-w0, y0, zb[1])];
    const T = [p(-w1, y1, zt[0]), p(w1, y1, zt[0]), p(w1, y1, zt[1]), p(-w1, y1, zt[1])];
    quad(B[3], B[2], T[2], T[3], ends); // front (+z)
    quad(B[1], B[0], T[0], T[1], ends); // back
    quad(B[2], B[1], T[1], T[2], side); // +x
    quad(B[0], B[3], T[3], T[0], side); // -x
    quad(T[3], T[2], T[1], T[0], top);
  };
  const BODY = [1, 1, 1], GLASS = [0.03, 0.04, 0.05], DARK = [0.025, 0.025, 0.028], STEEL = [0.55, 0.55, 0.56];
  const lamps = (z: number, y: number, x: number, w: number, h: number) => {
    for (const s of [-1, 1]) {
      quad([s * x - w, y, z + 0.02], [s * x + w, y, z + 0.02], [s * x + w, y + h, z + 0.02], [s * x - w, y + h, z + 0.02], [0.9, 0.9, 0.85], 1);
      quad([s * x + w, y, -z - 0.02], [s * x - w, y, -z - 0.02], [s * x - w, y + h, -z - 0.02], [s * x + w, y + h, -z - 0.02], [0.35, 0.02, 0.02], -1);
    }
  };
  const wheels = (z: number[], x: number, r: number) => {
    for (const wz of z) for (const s of [-1, 1]) {
      block(0, r * 1.7, 0.13, 0.13, [wz - r * 0.75, wz + r * 0.75], [wz - r * 0.55, wz + r * 0.55], DARK, DARK);
      shift(s * x);
    }
  };
  const shift = (x: number) => {
    // move the 30 vertices just added
    for (let i = pos.length - 90; i < pos.length; i += 3) pos[i] += x;
  };
  if (kind === "car") {
    block(0.28, 0.72, 0.88, 0.9, [-2.15, 2.15], [-2.18, 2.18], BODY, BODY);
    block(0.72, 0.92, 0.9, 0.82, [-2.18, 2.18], [-2.05, 1.95], BODY, BODY);
    block(0.92, 1.42, 0.8, 0.62, [-1.75, 0.95], [-1.15, 0.3], GLASS, BODY);
    wheels([-1.35, 1.35], 0.8, 0.36);
    lamps(2.17, 0.6, 0.66, 0.17, 0.14);
  } else if (kind === "jeepney") {
    block(0.45, 1.15, 0.95, 0.98, [-3.2, 1.5], [-3.2, 1.5], BODY, BODY);
    block(1.15, 1.85, 0.93, 0.93, [-3.15, 1.35], [-3.15, 1.1], GLASS, STEEL);
    block(1.85, 2.15, 1.0, 0.94, [-3.3, 1.5], [-3.2, 1.35], BODY, STEEL);
    block(0.45, 1.2, 0.72, 0.62, [1.5, 3.1], [1.5, 3.0], STEEL, BODY);
    wheels([-2.1, 2.1], 0.85, 0.42);
    lamps(3.1, 0.75, 0.5, 0.13, 0.2);
  } else {
    block(0.4, 1.35, 1.22, 1.24, [-5.7, 5.7], [-5.7, 5.7], BODY, BODY);
    block(1.35, 2.5, 1.23, 1.2, [-5.65, 5.68], [-5.6, 5.55], GLASS, BODY);
    block(2.5, 3.15, 1.24, 1.12, [-5.7, 5.62], [-5.5, 5.4], BODY, [0.8, 0.8, 0.8]);
    wheels([-3.4, 3.7], 1.1, 0.5);
    lamps(5.72, 0.7, 0.9, 0.2, 0.18);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("lamp", new THREE.Float32BufferAttribute(lamp, 1));
  g.computeVertexNormals();
  return g;
}

function carMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.15, envMapIntensity: 1.4 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = atmosphere.uNight;
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nattribute float lamp;\nvarying float vLamp;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvLamp = lamp;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vLamp;\nuniform float uNight;")
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += ( step( 0.5, vLamp ) * vec3( 5.0, 4.4, 3.4 ) + step( 0.5, - vLamp ) * vec3( 3.2, 0.12, 0.06 ) ) * uNight;");
  };
  m.customProgramCacheKey = () => "traffic";
  return m;
}
