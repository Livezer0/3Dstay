"use client";

import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { atmosphere } from "./atmosphere";
import type { Ground } from "./ground";
import { paintOf, VEHICLE_SIZE, vehicleGeometry, vehicleMaterial, VEHICLES, type Vehicle } from "./vehicles";

/** A carriageway from <slug>.scene.json, in decimetres: w width, o one-way, p x/z points, y deck heights. */
export interface SceneRoad {
  w: number;
  o: number;
  p: number[];
  y?: number[];
  /** Width of the sidewalk on each side; none when absent. */
  s?: number;
  /** 1: a planted median on the left instead of a sidewalk. */
  m?: number;
}

interface Lane {
  pts: Float32Array; // x, y, z per point
  cum: Float32Array;
  len: number;
  /** Which way along the points, and how fast. */
  dir: 1 | -1;
  speed: number;
}

const MAX_CARS = 1200;
/** Metres of a busy lane per vehicle, bikes included. */
const SPACING_M = 24;
const ROAD_Y = 0.13;

/** What comes along next: motorbikes and cars everywhere, buses and trucks on the wide roads, tricycles on the narrow. */
function whatDrives(roll: number, speed: number): Vehicle {
  if (speed > 8) return roll < 0.3 ? "bike" : roll < 0.6 ? "sedan" : roll < 0.82 ? "auv" : roll < 0.89 ? "van" : roll < 0.94 ? "jeepney" : roll < 0.97 ? "bus" : "truck";
  if (speed > 6) return roll < 0.38 ? "bike" : roll < 0.6 ? "sedan" : roll < 0.78 ? "auv" : roll < 0.85 ? "van" : roll < 0.96 ? "jeepney" : "truck";
  return roll < 0.42 ? "bike" : roll < 0.58 ? "tricycle" : roll < 0.78 ? "sedan" : roll < 0.95 ? "auv" : "van";
}

/**
 * Moving traffic: it keeps right in the lanes of the district's real roads, at the pace of Manila traffic, with
 * lights on after dark. The road shader never changes; only the vehicles' instance matrices are written each frame.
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
    const weight = usable.map((l) => l.len * (l.speed > 8 ? 1 : l.speed > 6 ? 0.6 : 0.2));
    const total = weight.reduce((a, b) => a + b, 0);
    const want = Math.min(MAX_CARS, Math.round(total / SPACING_M));
    let s = 77;
    const rnd = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
    const cars: { lane: number; at: number; side: number; kind: number; k: number; pace: number }[] = [];
    const counts = VEHICLES.map(() => 0);
    let acc = 0;
    usable.forEach((l, i) => {
      acc += (weight[i] / total) * want;
      const n = Math.floor(acc);
      acc -= n;
      const pace = 0.9 + rnd() * 0.2; // everyone in a lane goes at one pace, so no one runs into the next
      const start = rnd();
      for (let c = 0; c < n; c++) {
        const kind = VEHICLES.indexOf(whatDrives(rnd(), l.speed));
        // bikes ride between the lanes
        const side = VEHICLES[kind] === "bike" ? (rnd() < 0.5 ? -1 : 1) * (0.7 + rnd() * 0.75) : (rnd() - 0.5) * 0.4;
        cars.push({ lane: i, at: ((c + start * 0.9 + rnd() * 0.35) / n) * l.len, side, kind, k: counts[kind]++, pace });
      }
    });
    const material = vehicleMaterial(true);
    const shadowMat = new THREE.MeshBasicMaterial({ color: "#000000", transparent: true, opacity: 0.42, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    const group = new THREE.Group();
    const meshes = VEHICLES.map((v, kind) => {
      const m = new THREE.InstancedMesh(vehicleGeometry(v), material, Math.max(1, counts[kind]));
      m.count = counts[kind];
      return m;
    });
    const c = new THREE.Color();
    for (const car of cars) {
      const color = paintOf(VEHICLES[car.kind], rnd());
      meshes[car.kind].setColorAt(car.k, c.set(color));
    }
    // after dark each one throws a patch of light on the road ahead
    const beamMat = new THREE.MeshBasicMaterial({ map: beamTexture(), color: "#ffdfae", transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 });
    const plane = new THREE.PlaneGeometry(1, 1);
    plane.rotateX(-Math.PI / 2);
    const shadows = new THREE.InstancedMesh(plane, shadowMat, Math.max(1, cars.length));
    shadows.count = cars.length;
    const beams = new THREE.InstancedMesh(plane.clone(), beamMat, Math.max(1, cars.length));
    beams.count = cars.length;
    for (const m of [...meshes, shadows, beams]) {
      m.frustumCulled = false;
      m.raycast = () => {};
      m.receiveShadow = m !== shadows && m !== beams;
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
      const night = atmosphere.uNight.value;
      beams.visible = night > 0.25;
      beamMat.opacity = night * 0.34;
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
        tmp.p.addScaledVector(tmp.x, car.side);
        tmp.y.crossVectors(tmp.z, tmp.x);
        tmp.q.setFromRotationMatrix(tmp.r.makeBasis(tmp.x, tmp.y, tmp.z));
        // shrink away at the ends of a road instead of popping
        const end = Math.min(1, Math.min(d, l.len - d) / 4);
        meshes[car.kind].setMatrixAt(car.k, tmp.m.compose(tmp.p, tmp.q, tmp.s.setScalar(Math.max(0.001, end))));
        const [w, len] = VEHICLE_SIZE[VEHICLES[car.kind]];
        tmp.p.y += 0.03;
        shadows.setMatrixAt(i, tmp.m.compose(tmp.p, tmp.q, tmp.s.set((w + 0.35) * end, 1, (len + 0.35) * end)));
        if (!beams.visible) return;
        tmp.p.addScaledVector(tmp.z, len / 2 + 5.6);
        beams.setMatrixAt(i, tmp.m.compose(tmp.p, tmp.q, tmp.s.set((w + 1.8) * end, 1, 11 * end)));
      });
      for (const m of meshes) m.instanceMatrix.needsUpdate = true;
      shadows.instanceMatrix.needsUpdate = true;
      if (beams.visible) beams.instanceMatrix.needsUpdate = true;
    };
    return { group, meshes: [...meshes, shadows, beams], materials: [material, shadowMat, beamMat], update };
  }, [roads, ground]);
  useEffect(
    () => () => {
      for (const m of set.meshes) {
        m.geometry.dispose();
        m.dispose();
      }
      for (const m of set.materials) m.dispose();
    },
    [set],
  );

  useFrame(({ camera }) => set.update(camera));
  return <primitive object={set.group} />;
}

let beam: THREE.CanvasTexture | null = null;
/** A soft patch of light, brightest near the car (the picture's lower edge). */
function beamTexture(): THREE.CanvasTexture {
  if (beam) return beam;
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const ctx = c.getContext("2d");
  if (ctx) {
    const picture = ctx.createImageData(64, 64);
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        const far = y / 63, across = (x / 63 - 0.5) / (0.2 + far * 0.3);
        const v = 255 * Math.exp(-across * across * 3) * Math.min(1, far * 8) * (1 - far) ** 1.6;
        picture.data.set([v, v, v, 255], (y * 64 + x) * 4);
      }
    }
    ctx.putImageData(picture, 0, 0);
  }
  beam = new THREE.CanvasTexture(c);
  beam.colorSpace = THREE.SRGBColorSpace;
  return beam;
}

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
  return { w: r.w, o: r.o, p, ...(r.y ? { y } : {}), };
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
