"use client";

import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import type { Pt } from "@/lib/city";
import { atmosphere } from "./atmosphere";
import { FootprintRaster, type NamedFootprint } from "./buildingIndex";
import { CLOSE_M, CloseVehicles } from "./closeVehicles";
import type { Ground } from "./ground";
import { dice, lookedAt, NearInstances } from "./nearInstances";
import { FOLK, peopleMaterial, SHIRTS, STRIDE_M } from "./people";
import { Shape, type Rgb } from "./shapes";
import { boardGeometry, IN_TOWERS, posters, signMaterial, signPicture, tallSigns, wideSigns, type Place } from "./signs";
import { loadPeople } from "./streetModels";
import { betweenJunctions } from "./streetPaint";
import { StreetShadows } from "./streetShadows";
import type { SceneRoad } from "./Traffic";
import { paintOf, VEHICLE_SIZE, vehicleGeometry, vehicleMaterial, VEHICLES, type Vehicle } from "./vehicles";

/**
 * What makes a street a street: people on the sidewalks, cars and motorbikes parked at the kerb, shop signs and
 * awnings on the walls that face it, hoardings on the roofs along the big roads. All of it is made up from the
 * roads and the buildings' outlines; none of it stands for a real shop or person.
 */
export default function StreetLife({ roads, buildings, ground }: { roads: SceneRoad[]; buildings: NamedFootprint[]; ground: Ground }) {
  const set = useMemo(() => new Life(roads, buildings, ground), [roads, buildings, ground]);
  useEffect(() => () => set.dispose(), [set]);
  useFrame(({ camera }) => set.update(camera));
  return <primitive object={set.group} />;
}

/** Most people drawn at once, within this distance of the place looked at (m), and metres of sidewalk per person. */
const PEOPLE = 700, PEOPLE_M = 260, PER_PERSON_M = 9;
/** Nearer to the camera than this, people are drawn in full, up to this many of a kind. */
const FULL_M = 42, FULL_MAX = 24;
const KERB_Y = 0.2;
/** Roads at least this wide (m) are lined with hoardings. */
const BIG_ROAD_M = 13;

interface Walk {
  /** x, z along the middle of the sidewalk, and how far along each point lies. */
  pts: Float32Array;
  cum: Float32Array;
  len: number;
  /** Which side of the road it is on (1 or -1), and how far out from its middle people walk: from `inner` to `room` (per metre). */
  out: number;
  inner: number;
  room: Float32Array;
  busy: number;
  /** The stretches between junctions: nobody strolls across the middle of a crossing. */
  open: [number, number][];
  seed: number;
  cx: number;
  cz: number;
  r: number;
}

class Life {
  readonly group = new THREE.Group();
  private readonly walks: Walk[] = [];
  private readonly parked = new Map<Vehicle, NearInstances>();
  private readonly boards: NearInstances;
  private readonly awnings: NearInstances;
  private readonly frames: NearInstances;
  /** Two crowds of every kind of person: in full, and light for further away. Empty until their models are here. */
  private people: Crowd[] = [];
  private asked = false;
  private gone = false;
  private readonly closeParked: CloseVehicles;
  private readonly parkedShadows = new StreetShadows(500);
  private readonly shadows = new StreetShadows(500);
  private readonly materials: THREE.Material[];
  private near: Walk[] = [];
  private readonly at = { x: Infinity, z: Infinity };

  constructor(roads: SceneRoad[], buildings: NamedFootprint[], private readonly ground: Ground) {
    signPicture();
    const paint = vehicleMaterial(false), sign = signMaterial();
    const plain = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 });
    this.materials = [paint, sign, plain];
    this.closeParked = new CloseVehicles(false, true, () => (this.at.x = Infinity));
    for (const v of VEHICLES) {
      if (v === "bus" || v === "truck" || v === "courier") continue;
      this.parked.set(v, new NearInstances(vehicleGeometry(v === "bike" ? "parkedBike" : v), paint, v === "bike" ? 700 : 420, 520));
    }
    this.boards = new NearInstances(boardGeometry(), sign, 2600, 900, { name: "place", size: 4 });
    this.awnings = new NearInstances(awning(), plain, 900, 420);
    this.frames = new NearInstances(hoardingFrame(), plain, 160, 1800);
    for (const n of [...this.parked.values(), this.boards, this.awnings, this.frames]) this.group.add(n.mesh);
    this.frames.mesh.castShadow = this.awnings.mesh.castShadow = true;
    this.group.add(this.closeParked.group, this.parkedShadows.mesh, this.shadows.mesh);
    const plots = new FootprintRaster(buildings);
    this.layRoads(roads, plots);
    this.hangSigns(new RoadMap(roads), buildings, plots);
  }

  /** Fetches the figures, the first time a street comes near. */
  private callPeople() {
    if (this.asked) return;
    this.asked = true;
    void loadPeople().then((models) => {
      if (!models) this.asked = false;
      if (!models || this.gone) return;
      const folk = peopleMaterial();
      this.materials.push(folk);
      this.people = FOLK.flatMap(({ name }) => {
        const full = models.shapes.get(name), light = models.shapes.get(`${name}-far`);
        return full && light ? [new Crowd(full, folk, FULL_MAX), new Crowd(light, folk, Math.ceil(PEOPLE / 3))] : [];
      });
      for (const crowd of this.people) this.group.add(crowd.mesh);
    });
  }

  /** Sidewalks to walk on, and what is parked along the kerbs of the quieter streets. */
  private layRoads(roads: SceneRoad[], plots: FootprintRaster) {
    const open = betweenJunctions(roads);
    roads.forEach((road, i) => {
      if (road.y || !road.s) return;
      const w = road.w / 10, sw = road.s / 10, r = dice(i * 31 + 5);
      for (const side of road.m ? [1] : [1, -1]) {
        const off = side * (w / 2 + sw * 0.55);
        const n = road.p.length / 2, pts = new Float32Array(n * 2), cum = new Float32Array(n);
        for (let k = 0; k < n; k++) {
          const [x, z, nx, nz] = across(road.p, k);
          pts[k * 2] = x + nx * off;
          pts[k * 2 + 1] = z + nz * off;
          if (k > 0) cum[k] = cum[k - 1] + Math.hypot(pts[k * 2] - pts[k * 2 - 2], pts[k * 2 + 1] - pts[k * 2 - 1]);
        }
        const len = cum[n - 1];
        if (len < 14) continue;
        const cx = pts[Math.floor(n / 2) * 2], cz = pts[Math.floor(n / 2) * 2 + 1];
        this.walks.push({ pts, cum, len, out: side, inner: sw * -0.3, room: roomBeside(pts, cum, side, sw, plots), busy: w >= 9 ? 1.5 : 0.8, open: open[i], seed: i * 2 + (side > 0 ? 1 : 0), cx, cz, r: len });
        // cars half on the sidewalk along narrow streets; motorbikes in rows
        if (w > 9 || (side < 0 && w < 6)) continue;
        for (let d = 9; d < len - 9; ) {
          // nobody parks on a crossing
          if (!open[i].some(([a, b]) => d > a + 3 && d < b - 7)) {
            d += 3;
            continue;
          }
          const roll = r();
          if (roll < 0.42) {
            d += 5 + r() * 16;
            continue;
          }
          const kind: Vehicle = roll < 0.62 ? "bike" : roll < 0.71 ? "sedan" : roll < 0.78 ? "hatch" : roll < 0.87 ? "auv" : roll < 0.93 ? "suv" : roll < 0.97 ? "tricycle" : "van";
          const [x, z, dx, dz] = along(pts, cum, d);
          const l = VEHICLE_SIZE[kind][1];
          if (plots.find(x, z) < 0 || kind === "bike") {
            const near = this.parked.get(kind), bikes = kind === "bike" ? 2 + Math.floor(r() * 4) : 1;
            for (let b = 0; near && b < bikes; b++) {
              const e = b * 1.05;
              const px = x + dx * e - (-dz) * side * (sw * 0.45), pz = z + dz * e - dx * side * (sw * 0.45);
              const yaw = Math.atan2(dx, dz) + (kind === "bike" ? Math.PI / 2 + 0.25 : side > 0 ? Math.PI : 0) + (r() - 0.5) * 0.06;
              near.add(m.compose(p.set(px, this.ground.height(px, pz) + 0.12, pz), q.setFromAxisAngle(UP, yaw), s.set(1, 1, 1)), c.set(paintOf(kind, r())));
            }
            d += (kind === "bike" ? bikes * 1.05 : l) + 1.2 + r() * 1.6;
          } else d += 6;
        }
      }
    });
  }

  /** Boards and awnings on every wall that has a road in front of it, and hoardings over the big roads. */
  private hangSigns(map: RoadMap, buildings: NamedFootprint[], plots: FootprintRaster) {
    const homes = new Set(["house", "detached", "church", "school", "roof", "shed", "garage", "cathedral", "chapel"]);
    buildings.forEach((b, i) => {
      if (b.h < 3.5 || b.checked || homes.has(b.kind ?? "")) return;
      const r = dice(i * 17 + 3);
      let turn = 0;
      for (let k = 0, j = b.pts.length - 1; k < b.pts.length; j = k++) turn += b.pts[j][0] * b.pts[k][1] - b.pts[k][0] * b.pts[j][1];
      const [mx, mz] = b.pts.reduce<Pt>(([a, d], [x, z]) => [a + x / b.pts.length, d + z / b.pts.length], [0, 0]);
      const foot = this.ground.height(mx, mz);
      let hoarding = false;
      for (let k = 0, j = b.pts.length - 1; k < b.pts.length; j = k++) {
        const [ax, az] = b.pts[j], [bx, bz] = b.pts[k];
        const l = Math.hypot(bx - ax, bz - az);
        if (l < 3.6) continue;
        const ux = (bx - ax) / l, uz = (bz - az) / l;
        const out = turn > 0 ? 1 : -1, nx = uz * out, nz = -ux * out; // away from the building
        const hx = (ax + bx) / 2, hz = (az + bz) / 2;
        let wide = 0;
        for (const d of [3, 6, 9]) if (!wide && plots.find(hx + nx * d, hz + nz * d) !== i) wide = map.at(hx + nx * d, hz + nz * d);
        if (!wide) continue;
        const yaw = Math.atan2(nx, nz);
        const shops = b.h < 30 ? (wide >= 8 ? 0.72 : 0.3) : 0.3;
        const lot = 5.2;
        const lots = Math.min(14, Math.max(1, Math.floor(l / lot)));
        for (let a = 0; a < lots; a++) {
          const t = (a + 0.5) / lots * l;
          if (r() < shops) {
            const w = Math.min(l / lots - 0.4, 2.6 + r() * 2.2), h = Math.min(1, w / 4 + 0.08);
            this.board(ax + ux * t + nx * 0.12, foot + Math.min(b.h - 0.6, 3.85 + r() * 0.25), az + uz * t + nz * 0.12, yaw, w, h, 0.16, wideSigns[b.h < 30 ? Math.floor(r() * wideSigns.length) : IN_TOWERS[Math.floor(r() * IN_TOWERS.length)]]);
            if (r() < 0.34) this.awnings.add(m.compose(p.set(ax + ux * t, foot + 2.95, az + uz * t), q.setFromAxisAngle(UP, yaw), s.set(w, 1, 1)), c.set(AWNINGS[Math.floor(r() * AWNINGS.length)]));
          }
          if (b.h > 8 && b.h < 45 && r() < 0.1) {
            const e = t + 1.8, h = 2 + r() * 1.6;
            if (e < l - 0.5) this.board(ax + ux * e + nx * 0.62, foot + 5.2 + r() * Math.min(5, b.h - 8), az + uz * e + nz * 0.62, yaw + Math.PI / 2, h / 3, h, 0.14, tallSigns[Math.floor(r() * tallSigns.length)]);
          }
        }
        // a hoarding on the edge of the roof
        if (!hoarding && !b.name && wide >= BIG_ROAD_M && b.h >= 9 && b.h <= 28 && l > 11 && r() < 0.2) {
          hoarding = true;
          const w = Math.min(l * 0.8, 15), h = w * 0.62, x = hx - nx * 1.4, z = hz - nz * 1.4;
          this.frames.add(m.compose(p.set(x, foot + b.h, z), q.setFromAxisAngle(UP, yaw), s.set(w, h + 1.6, 1)), c.set("#ffffff"));
          this.board(x + nx * 0.35, foot + b.h + 1.6 + h / 2, z + nz * 0.35, yaw, w, h, 0.12, posters[Math.floor(r() * posters.length)]);
        }
      }
    });
  }

  private board(x: number, y: number, z: number, yaw: number, w: number, h: number, thick: number, place: Place) {
    if (place) this.boards.add(m.compose(p.set(x, y, z), q.setFromAxisAngle(UP, yaw), s.set(w, h, thick)), c.set("#ffffff"), ...place);
  }

  update(camera: THREE.Camera) {
    const look = lookedAt(camera, this.group, (x, z) => this.ground.height(x, z), 260);
    this.group.visible = look.up < 1500;
    if (!this.group.visible) return;
    if (look.up < 400) {
      this.callPeople();
      this.closeParked.fetch();
    }
    this.group.worldToLocal(eye.copy(camera.position));
    if (Math.hypot(look.x - this.at.x, look.z - this.at.z) > 40) {
      Object.assign(this.at, look);
      this.park(look);
      for (const n of [this.boards, this.awnings, this.frames]) n.fill(look.x, look.z);
      this.near = this.walks.filter((w) => Math.hypot(w.cx - look.x, w.cz - look.z) < PEOPLE_M + w.r).sort((a, b) => Math.hypot(a.cx - look.x, a.cz - look.z) - Math.hypot(b.cx - look.x, b.cz - look.z));
    }
    this.walk(look);
  }

  /** Parked vehicles: detailed ones with a shadow near the camera, plain ones beyond. */
  private park(look: { x: number; z: number }) {
    const { closeParked, parkedShadows } = this;
    closeParked.begin();
    parkedShadows.begin();
    for (const [kind, near] of this.parked) {
      const [w, l, h] = VEHICLE_SIZE[kind];
      near.fill(look.x, look.z, 1, (at, color) => {
        const away = Math.hypot(at.elements[12] - eye.x, at.elements[14] - eye.z);
        if (away > CLOSE_M + 40) return false; // the camera may come 40 m closer before this is done again
        parkedShadows.add(at, w, l, kind === "bike" ? 1 : h);
        return closeParked.add(kind, at, color, hash(at.elements[12]));
      });
    }
    closeParked.end();
    parkedShadows.end();
  }

  /** Everyone's place this moment follows from the clock alone, so people keep walking while out of sight. */
  private walk(look: { x: number; z: number; up: number }) {
    const t = atmosphere.uTime.value;
    // fewer out late
    const share = 1 - 0.45 * atmosphere.uNight.value;
    let total = 0;
    for (const crowd of this.people) crowd.begin();
    this.shadows.begin();
    if (look.up < 420 && this.people.length) {
      for (const w of this.near) {
        const n = Math.floor((w.len / PER_PERSON_M) * w.busy * share + 0.5);
        for (let i = 0; i < n && total < PEOPLE; i++) {
          const a = hash(w.seed * 7.13 + i * 1.71), b = hash(w.seed * 3.37 + i * 5.93), e = hash(w.seed * 1.91 + i * 9.17);
          const stands = e < 0.2;
          const pace = stands ? 0 : 0.85 + b * 0.65, dir = a < 0.5 ? 1 : -1;
          const gone = a * 997 * w.len + t * pace * dir;
          const d = ((gone % w.len) + w.len) % w.len;
          if (!w.open.some(([from, to]) => d > from - 1 && d < to + 1)) continue;
          const [px, pz, dx, dz] = along(w.pts, w.cum, d);
          const most = w.room[Math.min(w.room.length - 1, Math.round(d))];
          const aside = w.out * (Math.min(w.inner, most) + b * Math.max(0, most - w.inner));
          const x = px - dz * aside, z = pz + dx * aside;
          if (Math.hypot(x - look.x, z - look.z) > PEOPLE_M) continue;
          const yaw = stands ? b * 6.28 : Math.atan2(dx * dir, dz * dir);
          // no umbrellas after dark
          const kind = Math.floor(hash(w.seed * 2.3 + i * 3.1) * (atmosphere.uNight.value > 0.3 ? FOLK.length - 1 : FOLK.length - 0.45));
          const size = FOLK[kind].size * (0.96 + e * 0.08);
          const away = Math.hypot(x - eye.x, z - eye.z);
          m.compose(p.set(x, this.ground.height(x, z) + KERB_Y, z), q.setFromAxisAngle(UP, yaw), s.set(size, size, size));
          const shirt = SHIRTS[Math.floor(b * 977) % SHIRTS.length];
          if (away > FULL_M || !this.people[kind * 2].add(m, shirt, gone * dir, stands ? 0 : 1, a)) this.people[kind * 2 + 1].add(m, shirt, gone * dir, stands ? 0 : 1, a);
          if (away < 140) this.shadows.add(m, 0.44, 0.3, 1.66);
          total++;
        }
      }
    }
    for (const crowd of this.people) crowd.end();
    this.shadows.end();
  }

  dispose() {
    for (const n of [...this.parked.values(), this.boards, this.awnings, this.frames]) n.dispose();
    this.gone = true;
    for (const n of [...this.people, this.closeParked, this.parkedShadows, this.shadows]) n.dispose();
    for (const mat of this.materials) mat.dispose();
  }
}

/** Everyone of one build and outfit. */
class Crowd {
  readonly mesh: THREE.InstancedMesh;
  private readonly stride: THREE.InstancedBufferAttribute;

  constructor(shape: THREE.BufferGeometry, material: THREE.Material, private readonly most: number) {
    const geometry = shape.clone();
    this.stride = new THREE.InstancedBufferAttribute(new Float32Array(most * 3), 3);
    geometry.setAttribute("stride", this.stride);
    this.mesh = new THREE.InstancedMesh(geometry, material, most);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(most * 3), 3);
    for (const a of [this.stride, this.mesh.instanceMatrix, this.mesh.instanceColor]) a.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.raycast = () => {};
  }

  begin() {
    this.mesh.count = 0;
  }

  add(at: THREE.Matrix4, shirt: THREE.Color, walked: number, walks: number, seed: number): boolean {
    if (this.mesh.count >= this.most) return false;
    const k = this.mesh.count++;
    this.mesh.setMatrixAt(k, at);
    this.mesh.setColorAt(k, shirt);
    this.stride.setXYZ(k, walked % STRIDE_M, walks, seed);
    return true;
  }

  end() {
    this.mesh.visible = this.mesh.count > 0;
    if (!this.mesh.visible) return;
    this.mesh.instanceMatrix.needsUpdate = this.stride.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.dispose();
  }
}

const eye = new THREE.Vector3();
const AWNINGS = ["#2c6aa8", "#a8322a", "#2f7a4e", "#c9c4b6", "#d3a22e", "#5d6a72"];
const UP = new THREE.Vector3(0, 1, 0);
const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), c = new THREE.Color();
const hash = (n: number) => {
  const v = Math.sin(n * 12.9898) * 43758.5453;
  return v - Math.floor(v);
};

/** Point `k` of a road in metres, and the unit vector to its right. */
function across(pts: number[], k: number): [number, number, number, number] {
  const n = pts.length / 2, a = Math.max(0, k - 1), b = Math.min(n - 1, k + 1);
  const dx = pts[b * 2] - pts[a * 2], dz = pts[b * 2 + 1] - pts[a * 2 + 1], l = Math.hypot(dx, dz) || 1;
  return [pts[k * 2] / 10, pts[k * 2 + 1] / 10, -dz / l, dx / l];
}

/** How far out from the middle of a sidewalk one can walk, at every metre of it: some buildings of the map stand on it. */
function roomBeside(pts: Float32Array, cum: Float32Array, side: number, sw: number, plots: FootprintRaster): Float32Array {
  const n = Math.ceil(cum[cum.length - 1]) + 1, kerb = sw * -0.55 + 0.3;
  const free = Float32Array.from({ length: n }, (_, d) => {
    const [x, z, dx, dz] = along(pts, cum, Math.min(d, cum[cum.length - 1]));
    let out = kerb;
    while (out < sw * 0.3 && !plots.covers(x - dz * side * (out + 0.8), z + dx * side * (out + 0.8))) out += 0.4;
    return Math.min(out, sw * 0.3);
  });
  // people step aside a little before a wall that juts out, not at it
  const clear = free.map((_, d) => Math.min(...free.subarray(Math.max(0, d - 3), d + 4)));
  return clear.map((_, d) => {
    const near = clear.subarray(Math.max(0, d - 2), d + 3);
    return near.reduce((a, v) => a + v, 0) / near.length;
  });
}

/** The place `d` metres along a line, and which way it runs there. */
function along(pts: Float32Array, cum: Float32Array, d: number): [number, number, number, number] {
  let a = 0, b = cum.length - 1;
  while (b - a > 1) {
    const mid = (a + b) >> 1;
    if (cum[mid] <= d) a = mid;
    else b = mid;
  }
  const l = cum[b] - cum[a] || 1, f = (d - cum[a]) / l;
  const dx = pts[b * 2] - pts[a * 2], dz = pts[b * 2 + 1] - pts[a * 2 + 1];
  return [pts[a * 2] + dx * f, pts[a * 2 + 1] + dz * f, dx / l, dz / l];
}

/** Which places lie on a road or its sidewalk, and how wide that road is: a picture with 2 m squares. */
class RoadMap {
  private static readonly STEP = 2;
  private readonly cells = new Map<number, Uint8Array>();

  constructor(roads: SceneRoad[]) {
    for (const r of roads) {
      if (r.y) continue;
      const w = r.w / 10, half = w / 2 + (r.s ?? 0) / 10;
      for (let i = 0; i + 3 < r.p.length; i += 2) {
        const [ax, az, bx, bz] = [r.p[i] / 10, r.p[i + 1] / 10, r.p[i + 2] / 10, r.p[i + 3] / 10];
        const l = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(l / 1.8));
        for (let k = 0; k <= n; k++) {
          const x = ax + ((bx - ax) * k) / n, z = az + ((bz - az) * k) / n;
          for (let e = -half; e <= half; e += 1.8) this.set(x + (-(bz - az) / (l || 1)) * e, z + ((bx - ax) / (l || 1)) * e, Math.round(w * 4));
        }
      }
    }
  }

  // rows of cells, made as they are needed
  private set(x: number, z: number, v: number) {
    const j = Math.floor(z / RoadMap.STEP), i = Math.floor(x / RoadMap.STEP) + 8192;
    let row = this.cells.get(j);
    if (!row) this.cells.set(j, (row = new Uint8Array(16384)));
    if (i >= 0 && i < row.length && row[i] < v) row[i] = Math.min(255, v);
  }

  /** The road's width in metres; 0 beside the roads. */
  at(x: number, z: number): number {
    return (this.cells.get(Math.floor(z / RoadMap.STEP))?.[Math.floor(x / RoadMap.STEP) + 8192] ?? 0) / 4;
  }
}

/** A metre of cloth or sheet metal sloping down from the wall, 1.3 m deep; its colour is the instance's. */
function awning(): THREE.BufferGeometry {
  const a: Rgb = [1, 1, 1], under: Rgb = [0.35, 0.35, 0.35];
  const sh = new Shape();
  sh.quad([-0.5, -0.1, 1.35], [0.5, -0.1, 1.35], [0.5, 0.35, 0.02], [-0.5, 0.35, 0.02], a);
  sh.quad([0.5, -0.12, 1.35], [-0.5, -0.12, 1.35], [-0.5, 0.33, 0.02], [0.5, 0.33, 0.02], under);
  return sh.quad([-0.5, -0.34, 1.36], [0.5, -0.34, 1.36], [0.5, -0.1, 1.36], [-0.5, -0.1, 1.36], a).build();
}

/** The steel lattice that holds a hoarding, one metre wide and high (stretched to size). */
function hoardingFrame(): THREE.BufferGeometry {
  const k: Rgb = [0.2, 0.2, 0.2], sh = new Shape();
  for (let i = 0; i <= 6; i++) {
    const x = -0.5 + i / 6;
    sh.box(x - 0.006, 0, 0.12, x + 0.006, 1, 0.26, k).box(x - 0.006, 0, -1.3, x + 0.006, 0.62, -1.18, k);
    sh.quad([x - 0.005, 0.95, 0.12], [x - 0.005, 0, -1.25], [x + 0.005, 0, -1.25], [x + 0.005, 0.95, 0.12], k).quad([x + 0.005, 0.95, 0.12], [x + 0.005, 0, -1.25], [x - 0.005, 0, -1.25], [x - 0.005, 0.95, 0.12], k);
  }
  for (let j = 1; j <= 5; j++) sh.box(-0.5, j / 5 - 0.012, 0.1, 0.5, j / 5, 0.24, k);
  for (let j = 1; j <= 3; j++) sh.box(-0.5, j / 5 - 0.012, -1.28, 0.5, j / 5, -1.18, k);
  return sh.build();
}
