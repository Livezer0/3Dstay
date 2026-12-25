"use client";

import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { atmosphere } from "./atmosphere";
import { CLOSE_M, CloseVehicles, Fleet } from "./closeVehicles";
import type { Ground } from "./ground";
import { lookedAt } from "./nearInstances";
import { StreetShadows } from "./streetShadows";
import { paintOf, VEHICLE_SIZE, vehicleGeometry, vehicleMaterial, type Vehicle } from "./vehicles";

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
  /** The circle it lies in. */
  x: number;
  z: number;
  r: number;
}

interface Car {
  lane: Lane;
  at: number;
  side: number;
  kind: Vehicle;
  pace: number;
  paint: THREE.Color;
  /** A number of its own, 0-1: how early it comes when only some are shown, and who rides. */
  seed: number;
}

/** Metres of a busy lane per vehicle, bikes included. */
const SPACING_M = 13;
/** Down in the street everything within this distance drives by; from high up only some of the whole district's vehicles do. */
const REACH_M = 700, MAX_CARS = 1800;
const ROAD_Y = 0.13;
/** Shadows are drawn this far from the camera, and for at most this many. */
const SHADOW_M = 320, MAX_SHADOWS = 700;

/** What comes along next: motorbikes and cars everywhere, buses and trucks on the wide roads, tricycles on the narrow. */
const MIX: { from: number; of: [Vehicle, number][] }[] = [
  { from: 8, of: [["bike", 22], ["courier", 7], ["sedan", 20], ["hatch", 9], ["auv", 14], ["suv", 12], ["van", 7], ["jeepney", 4], ["bus", 3], ["truck", 2]] },
  { from: 6, of: [["bike", 27], ["courier", 9], ["sedan", 16], ["hatch", 9], ["auv", 13], ["suv", 8], ["van", 6], ["jeepney", 9], ["truck", 3]] },
  { from: 0, of: [["bike", 30], ["courier", 9], ["tricycle", 17], ["sedan", 13], ["hatch", 9], ["auv", 13], ["suv", 5], ["van", 4]] },
];
function whatDrives(roll: number, speed: number): Vehicle {
  let left = roll * 100;
  for (const [v, share] of MIX.find((m) => speed > m.from)?.of ?? MIX[0].of) if ((left -= share) < 0) return v;
  return "sedan";
}

/** Where along a lane its `n` vehicles drive (0-1): in bunches, as the traffic lights let them go. */
function bunches(n: number, len: number, rnd: () => number): number[] {
  const gaps = Array.from({ length: n }, () => (rnd() < 0.72 ? 9 + rnd() * 4 : 22 + rnd() * 60));
  const total = gaps.reduce((a, b) => a + b, 0);
  // a full lane drives closer together, but never into the next one
  const spare = Math.max(0, len - n * 9) / Math.max(1, total - n * 9);
  let at = rnd() * len;
  return gaps.map((g) => {
    at += 9 + (g - 9) * spare;
    return (at % len) / len;
  });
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
    let s = 77;
    const rnd = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
    const cars: Car[][] = [];
    let acc = 0;
    usable.forEach((l, i) => {
      acc += weight[i] / SPACING_M;
      const n = Math.min(Math.floor(acc), Math.floor(l.len / 9));
      acc -= Math.floor(acc);
      const pace = 0.9 + rnd() * 0.2; // everyone in a lane goes at one pace, so no one runs into the next
      cars.push(
        bunches(n, l.len, rnd).map((at) => {
          const kind = whatDrives(rnd(), l.speed);
          // bikes ride between the lanes
          const side = kind === "bike" || kind === "courier" ? (rnd() < 0.5 ? -1 : 1) * (0.7 + rnd() * 0.75) : (rnd() - 0.5) * 0.4;
          return { lane: l, at: at * l.len, side, kind, pace, paint: new THREE.Color(paintOf(kind, rnd())), seed: rnd() };
        }),
      );
    });
    const material = vehicleMaterial(true);
    const far = new Fleet((v) => vehicleGeometry(v), material, (v) => (v === "bike" ? 900 : v === "bus" || v === "truck" ? 200 : 500));
    const close = new CloseVehicles(true, false), shadows = new StreetShadows(MAX_SHADOWS);
    const group = new THREE.Group();
    // after dark each one throws a patch of light on the road ahead
    const beamMat = new THREE.MeshBasicMaterial({ map: beamTexture(), color: "#ffdfae", transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 });
    const plane = new THREE.PlaneGeometry(1, 1);
    plane.rotateX(-Math.PI / 2);
    const beams = new THREE.InstancedMesh(plane, beamMat, MAX_CARS);
    beams.frustumCulled = false;
    beams.raycast = () => {};
    beams.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    group.add(far.group, close.group, shadows.mesh, beams);
    const eye = new THREE.Vector3(), around = { x: Infinity, z: Infinity, up: 0 };
    const now = { driving: [] as Car[] };
    /** Who is on the road round the camera; chosen again when it has moved on. */
    const choose = (camera: THREE.Camera) => {
      const at = lookedAt(camera, group, (x, z) => ground.height(x, z), 300);
      if (Math.hypot(at.x - around.x, at.z - around.z) < 60 && Math.abs(at.up - around.up) < 40) return;
      const reach = REACH_M + at.up * 4;
      const near = cars.filter((_, i) => Math.hypot(usable[i].x - at.x, usable[i].z - at.z) < reach + usable[i].r).flat();
      const share = Math.min(1, (MAX_CARS * 0.98) / Math.max(1, near.length));
      now.driving = near.filter((c) => c.seed <= share);
      Object.assign(around, at);
    };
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
      group.worldToLocal(eye.copy(camera.position));
      if (camera.position.y < 400) close.fetch();
      choose(camera);
      for (const f of [far, close, shadows]) f.begin();
      let lights = 0;
      for (const car of now.driving) {
        const l = car.lane;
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
        const [w, len, h] = VEHICLE_SIZE[car.kind], away = tmp.p.distanceTo(eye);
        tmp.m.compose(tmp.p, tmp.q, tmp.s.setScalar(Math.max(0.001, end)));
        if (away > CLOSE_M || !close.add(car.kind, tmp.m, car.paint, car.seed)) far.add(car.kind, tmp.m, car.paint, car.seed);
        tmp.p.y += 0.03;
        if (away < SHADOW_M && end > 0.5) shadows.add(tmp.m.compose(tmp.p, tmp.q, tmp.s.setScalar(1)), w * end, len * end, h);
        if (!beams.visible || lights >= MAX_CARS) continue;
        tmp.p.addScaledVector(tmp.z, len / 2 + 5.6);
        beams.setMatrixAt(lights++, tmp.m.compose(tmp.p, tmp.q, tmp.s.set((w + 1.8) * end, 1, 11 * end)));
      }
      for (const f of [far, close, shadows]) f.end();
      beams.count = lights;
      if (beams.visible) beams.instanceMatrix.needsUpdate = true;
    };
    return { group, own: [far, close, shadows, beams, beams.geometry, material, beamMat], update };
  }, [roads, ground]);
  useEffect(
    () => () => {
      for (const m of set.own) m.dispose();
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
  const m = Math.floor(n / 2);
  return { pts, cum, len: cum[n - 1], dir, speed, x: pts[m * 3], z: pts[m * 3 + 2], r: cum[n - 1] };
}
