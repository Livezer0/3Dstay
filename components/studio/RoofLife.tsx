"use client";

import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { pointInPolygon, type Pt } from "@/lib/city";
import type { NamedFootprint } from "./buildingIndex";
import type { Ground } from "./ground";
import { dice, lookedAt, NearInstances } from "./nearInstances";
import { Shape, type Rgb } from "./shapes";

/**
 * What stands on Manila's flat roofs, as the drone photos show it: air-con units in rows, cooling towers, water
 * tanks, stair houses, ducts, phone antennas, solar panels, washing lines. It is laid out in the browser: rays
 * down onto the model's roofs find the level places, so it follows whatever top a building has. None of it stands
 * for real equipment, and nothing goes on roofs known from a photo except small units, and nothing at all on checked buildings.
 */
export default function RoofLife({ city, buildings, ground }: { city: THREE.Object3D; buildings: NamedFootprint[]; ground: Ground }) {
  const set = useMemo(() => new Roofs(city, buildings, ground), [city, buildings, ground]);
  useEffect(() => () => set.dispose(), [set]);
  useFrame(({ camera }) => set.update(camera));
  return <primitive object={set.group} />;
}

type Kind = "unit" | "cooling" | "tank" | "duct" | "mast" | "stair" | "solar" | "package" | "washing" | "dish";

const GREY: Rgb = [0.52, 0.52, 0.5], PALE: Rgb = [0.72, 0.72, 0.69], DARK: Rgb = [0.05, 0.052, 0.055], STEEL: Rgb = [0.4, 0.41, 0.42];

/** Each kind in metres, standing on y = 0. */
const MODELS: Record<Kind, () => THREE.BufferGeometry> = {
  unit: () => new Shape().box(-0.5, 0.12, -0.2, 0.5, 1.45, 0.2, PALE).disc(0, 1.05, 0.21, 0.3, DARK).disc(0, 0.48, 0.21, 0.3, DARK).box(-0.45, 0, -0.18, -0.35, 0.12, 0.18, DARK).box(0.35, 0, -0.18, 0.45, 0.12, 0.18, DARK).build(),
  cooling: () => new Shape().box(-1.6, 0.35, -1.6, 1.6, 1.1, 1.6, DARK).box(-1.65, 1.1, -1.65, 1.65, 2.7, 1.65, GREY, PALE).drum(0, 0, 2.7, 3.25, 1.15, 1.25, PALE, DARK, 16).box(-1.65, 0, -1.65, -1.45, 0.4, 1.65, STEEL).box(1.45, 0, -1.65, 1.65, 0.4, 1.65, STEEL).build(),
  tank: () => new Shape().drum(0, 0, 0.25, 0.92, 0.5, 0.5, [1, 1, 1], null, 16).drum(0, 0, 0.92, 1, 0.5, 0.18, [0.92, 0.92, 0.92], [0.8, 0.8, 0.8], 16).drum(0, 0, 0.55, 0.58, 0.515, 0.515, [0.8, 0.8, 0.8], null, 16).box(-0.42, 0, -0.42, 0.42, 0.25, 0.42, [0.25, 0.25, 0.25]).build(),
  duct: () => new Shape().box(-0.5, 0.35, -0.35, 0.5, 0.95, 0.35, GREY, PALE).box(-0.48, 0, -0.3, -0.45, 0.35, 0.3, STEEL).box(0.45, 0, -0.3, 0.48, 0.35, 0.3, STEEL).build(),
  mast: () => {
    const s = new Shape().drum(0, 0, 0, 6.5, 0.06, 0.04, STEEL, null, 6);
    for (const a of [0, 2.1, 4.2]) {
      const x = Math.cos(a) * 0.42, z = Math.sin(a) * 0.42;
      s.box(x - 0.13, 4.1, z - 0.08, x + 0.13, 6.1, z + 0.08, [0.75, 0.75, 0.74]).box(Math.min(0, x), 5, Math.min(0, z) - 0.03, Math.max(0, x), 5.06, Math.max(0, z) + 0.03, STEEL);
    }
    return s.box(-0.5, 0, -0.35, 0.5, 1.5, 0.35, PALE).build();
  },
  stair: () => new Shape().box(-1.6, 0, -2.1, 1.6, 2.6, 2.1, [0.62, 0.61, 0.58], [0.45, 0.45, 0.43]).box(-1.8, 2.6, -2.3, 1.8, 2.78, 2.5, [0.5, 0.49, 0.47]).box(-0.45, 0, 2.1, 0.45, 2.05, 2.13, [0.11, 0.12, 0.12]).build(),
  solar: () => {
    const s = new Shape(), glass: Rgb = [0.012, 0.018, 0.04], rim: Rgb = [0.35, 0.36, 0.38];
    // one table: two rows of six panels, leaning 10 degrees
    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 2; j++) {
        const x0 = -3.1 + i * 1.04, z0 = -2.05 + j * 2.06, y = (z: number) => 0.45 + (z + 2.05) * 0.17;
        const face = (a: number, h: number, k: Rgb) => s.quad([x0 + a, y(z0 + 2 - a) + h, z0 + 2 - a], [x0 + 1 - a, y(z0 + 2 - a) + h, z0 + 2 - a], [x0 + 1 - a, y(z0 + a) + h, z0 + a], [x0 + a, y(z0 + a) + h, z0 + a], k);
        face(0, 0, rim);
        face(0.045, 0.012, glass);
      }
    }
    return s.box(-3, 0, -1.6, -2.9, 0.5, -1.5, STEEL).box(2.9, 0, -1.6, 3, 0.5, -1.5, STEEL).box(-3, 0, 1.4, -2.9, 1, 1.5, STEEL).box(2.9, 0, 1.4, 3, 1, 1.5, STEEL).build();
  },
  package: () => new Shape().box(-2.4, 0.2, -1.1, 2.4, 1.9, 1.1, PALE, GREY).drum(-1.1, 0, 1.9, 2.15, 0.75, 0.75, GREY, DARK, 14).drum(1.1, 0, 1.9, 2.15, 0.75, 0.75, GREY, DARK, 14).box(-2.3, 0.35, 1.1, -0.2, 1.7, 1.12, DARK).box(-2.4, 0, -1, -2.1, 0.2, 1, DARK).box(2.1, 0, -1, 2.4, 0.2, 1, DARK).build(),
  washing: () => {
    const s = new Shape().drum(-2, 0, 0, 1.9, 0.03, 0.03, STEEL, null, 5).drum(2, 0, 0, 1.9, 0.03, 0.03, STEEL, null, 5);
    const cloth: Rgb[] = [[0.75, 0.75, 0.78], [0.45, 0.07, 0.08], [0.08, 0.17, 0.42], [0.7, 0.55, 0.12], [0.8, 0.8, 0.8], [0.1, 0.3, 0.22]];
    cloth.forEach((k, i) => {
      const x = -1.75 + i * 0.6, y = 1.85 - 0.08 * Math.sin(((i + 0.5) / 6) * Math.PI), h = 0.55 + ((i * 37) % 10) / 22;
      s.quad([x, y - h, 0.06], [x + 0.48, y - h, 0.03], [x + 0.48, y, 0], [x, y, 0], k).quad([x + 0.48, y - h, 0.03], [x, y - h, 0.06], [x, y, 0], [x + 0.48, y, 0], k);
    });
    return s.build();
  },
  dish: () => {
    const s = new Shape().drum(0, 0, 0, 0.8, 0.03, 0.03, STEEL, null, 5);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2, b = ((i + 1) / 10) * Math.PI * 2;
      const p = (t: number): [number, number, number] => [Math.cos(t) * 0.4, 1 + Math.sin(t) * 0.36, 0.22 + Math.sin(t) * 0.16];
      s.tri([0, 0.95, 0.05], p(a), p(b), [0.7, 0.7, 0.7]).tri([0, 0.95, 0.05], p(b), p(a), [0.35, 0.35, 0.35]);
    }
    return s.build();
  },
};

/** Most drawn at once, and from how far they can still be made out (m). */
const LIMITS: Record<Kind, [number, number]> = {
  unit: [2600, 750], cooling: [500, 1700], tank: [1300, 1200], duct: [900, 1000], mast: [420, 1300],
  stair: [700, 1500], solar: [900, 1700], package: [600, 1500], washing: [400, 420], dish: [500, 380],
};

const PLAIN = new THREE.Color(1, 1, 1);
const SLICE_MS = 5;

class Roofs {
  readonly group = new THREE.Group();
  private readonly kinds: Record<Kind, NearInstances>;
  private readonly material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.08 });
  private readonly roofs: THREE.Mesh[] = [];
  private readonly ray = new THREE.Raycaster();
  private readonly toCity = new THREE.Vector3();
  private todo: number[] | null = null;
  private readonly at = { x: Infinity, z: Infinity, up: Infinity, laid: 0 };
  private laid = 0;

  constructor(private readonly city: THREE.Object3D, private readonly buildings: NamedFootprint[], private readonly ground: Ground) {
    this.kinds = Object.fromEntries((Object.keys(MODELS) as Kind[]).map((k) => {
      const near = new NearInstances(MODELS[k](), this.material, ...LIMITS[k]);
      near.mesh.castShadow = k !== "unit" && k !== "dish" && k !== "washing" && k !== "duct";
      this.group.add(near.mesh);
      return [k, near];
    })) as Record<Kind, NearInstances>;
    this.ray.firstHitOnly = true;
  }

  /** Once the model is in the scene: its flat roofs, and where it stands. */
  private findRoofs() {
    this.city.updateWorldMatrix(true, true);
    this.city.traverse((o) => {
      if (o instanceof THREE.Mesh && o.geometry.boundsTree && o.material instanceof THREE.Material && /^roof_(concrete|coat|paint)/.test(o.material.name)) this.roofs.push(o);
    });
    this.city.getWorldPosition(this.toCity);
  }

  update(camera: THREE.Camera) {
    const look = lookedAt(camera, this.group, (x, z) => this.ground.height(x, z), 900);
    if (!this.todo) {
      this.findRoofs();
      // the buildings in view come first
      const away = this.buildings.map((b) => (b.pts[0][0] - look.x) ** 2 + (b.pts[0][1] - look.z) ** 2);
      this.todo = this.buildings.map((_, i) => i).filter((i) => this.buildings[i].h >= 6.5 && !this.buildings[i].checked && this.buildings[i].kind !== "roof").sort((a, b) => away[b] - away[a]);
    }
    if (this.todo.length > 0) {
      const until = performance.now() + SLICE_MS;
      while (this.todo.length > 0 && performance.now() < until) {
        const i = this.todo.pop();
        if (i !== undefined) this.furnish(this.buildings[i], i);
        this.laid++;
      }
    }
    const moved = Math.hypot(look.x - this.at.x, look.z - this.at.z);
    const more = this.laid - this.at.laid;
    if (moved < 90 && !(more > 0 && (more > 600 || this.todo.length === 0))) return;
    Object.assign(this.at, look, { laid: this.laid });
    for (const near of Object.values(this.kinds)) near.fill(look.x, look.z);
  }

  /** The height of the topmost flat roof at a point, or null. */
  private roofAt(x: number, z: number): number | null {
    this.ray.ray.origin.set(x + this.toCity.x, 2000, z + this.toCity.z);
    this.ray.ray.direction.set(0, -1, 0);
    const hit = this.ray.intersectObjects(this.roofs, false).reduce<THREE.Intersection | null>((best, h) => (best && best.distance <= h.distance ? best : h), null);
    return hit ? hit.point.y - this.toCity.y : null;
  }

  private furnish(b: NamedFootprint, seed: number) {
    const r = dice(seed + 7);
    const frame = longAxis(b.pts);
    if (!frame || frame.area < 70) return;
    const { cx, cz, ux, uz, hl, hw, area } = frame;
    const step = Math.max(2.4, Math.sqrt(area / 260));
    const nx = Math.min(40, Math.floor((hl * 2) / step)), nz = Math.min(40, Math.floor((hw * 2) / step));
    if (nx < 3 || nz < 3) return;
    const at = (i: number, j: number): Pt => {
      const u = (i + 0.5 - nx / 2) * step, v = (j + 0.5 - nz / 2) * step;
      return [cx + ux * u - uz * v, cz + uz * u + ux * v];
    };
    // a checked building can reach over this one's plot on the map: its roof gets nothing made up
    const checked = this.buildings.filter((o) => o.checked && Math.hypot(o.pts[0][0] - cx, o.pts[0][1] - cz) < 150);
    const level = new Float32Array(nx * nz).fill(NaN);
    const levels = new Map<number, number>();
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < nz; j++) {
        const spot = at(i, j);
        if (checked.some((o) => pointInPolygon(spot, o.pts))) continue;
        const y = this.roofAt(...spot);
        if (y === null) continue;
        level[i * nz + j] = y;
        const key = Math.round(y * 2);
        levels.set(key, (levels.get(key) ?? 0) + 1);
      }
    }
    // a roof is a place whose neighbours are at the same level; those nearest its edge stay free
    const free = (y: number, i: number, j: number) => i > 0 && j > 0 && i < nx - 1 && j < nz - 1 && [0, -1, 1, -nz, nz].every((d) => Math.abs(level[i * nz + j + d] - y) < 0.25);
    const yaw = Math.atan2(-uz, ux);
    const tall = b.h >= 24, known = b.seen === "full";
    const big = area > 1400;
    const office = b.kind === "office" || b.kind === "commercial" || b.kind === "retail";
    const put = (k: Kind, i: number, j: number, y: number, turn = 0, scale: Rgb = [1, 1, 1], color = PLAIN, du = 0, dv = 0) => {
      const [x, z] = at(i + du / step, j + dv / step);
      m.compose(p.set(x, y, z), q.setFromAxisAngle(UP, yaw + turn), s.set(...scale));
      this.kinds[k].add(m, color);
      // that place is taken
      const c = i * nz + j;
      if (level[c] === level[c]) level[c] = NaN;
    };
    for (const [key, n] of [...levels].sort((a, c) => c[1] - a[1]).slice(0, 3)) {
      const y0 = key / 2;
      const spots: [number, number, number][] = [];
      for (let i = 1; i < nx - 1; i++) for (let j = 1; j < nz - 1; j++) {
        const y = level[i * nz + j];
        if (Math.abs(y - y0) < 0.3 && free(y, i, j)) spots.push([i, j, y]);
      }
      if (spots.length < 2) continue;
      const pick = () => spots.splice(Math.floor(r() * spots.length), 1)[0];
      const roofArea = n * step * step;
      // rows of air-con units along the building, one row per dozen flats or offices
      const rows = Math.min(5, Math.round(roofArea / (tall ? 190 : 420)) + (tall ? 1 : r() < 0.4 ? 1 : 0));
      for (let k = 0; k < rows && spots.length; k++) {
        const [i, j, y] = pick();
        const many = 2 + Math.floor(r() * (tall ? 5 : 3));
        const turn = r() < 0.75 ? 0 : Math.PI / 2;
        for (let u = 0; u < many; u++) {
          const o = (u - (many - 1) / 2) * 1.25;
          if (Math.abs(o) < step * 1.2) put("unit", i, j, y, turn, [1, 1, 1], PLAIN, turn ? 0 : o, turn ? o : 0);
        }
      }
      if (known) continue;
      if (big && !tall && r() < 0.26 && spots.length > 8) {
        // solar panels in straight rows over most of a big low roof
        const every = Math.max(1, Math.ceil(6.6 / step)), deep = Math.max(1, Math.ceil(5 / step));
        for (const [i, j, y] of [...spots]) if (i % every === 0 && j % deep === 0 && r() < 0.93) put("solar", i, j, y);
        continue;
      }
      if (tall && office && spots.length > 3) for (let k = 0, c = 1 + Math.floor(r() * 3); k < c; k++) {
        const spot = pick();
        if (spot) put("cooling", ...spot);
      }
      const tanks = tall ? Math.floor(r() * 3.4) : r() < 0.4 ? 1 + Math.floor(r() * 2) : 0;
      const shade = TANKS[Math.floor(r() * TANKS.length)];
      for (let k = 0; k < tanks && spots.length; k++) {
        const d = tall ? 2.4 + r() * 1.4 : 1.1 + r() * 0.8;
        put("tank", ...(pick()), 0, [d, d * (0.85 + r() * 0.5), d], shade);
      }
      for (let k = 0, c = big ? 2 + Math.floor(roofArea / 700) : 0; k < Math.min(c, 9) && spots.length > 2; k++) put("package", ...(pick()), r() < 0.8 ? 0 : Math.PI / 2);
      for (let k = 0, c = big || tall ? 1 + Math.floor(r() * 3) : 0; k < c && spots.length > 1; k++) put("duct", ...(pick()), r() < 0.5 ? 0 : Math.PI / 2, [3 + r() * 5, 1, 1]);
      if (roofArea > 160 && r() < (tall ? 0.3 : 0.5) && spots.length > 1) put("stair", ...(pick()), Math.floor(r() * 4) * (Math.PI / 2));
      if (tall && r() < 0.42 && spots.length) for (let k = 0, c = 1 + Math.floor(r() * 3); k < c && spots.length; k++) put("mast", ...(pick()), r() * 6, [1, 0.7 + r() * 0.7, 1]);
      if (!tall && b.h < 16 && spots.length) {
        if (r() < 0.3) put("washing", ...(pick()), r() * 3);
        if (r() < 0.25 && spots.length) put("dish", ...(pick()), r() * 6);
      }
    }
  }

  dispose() {
    for (const near of Object.values(this.kinds)) near.dispose();
    this.material.dispose();
  }
}

const TANKS = ["#d9d3c2", "#b9bdc0", "#a9afb3", "#356a9c", "#d9d3c2", "#8f9598"].map((c) => new THREE.Color(c));
const UP = new THREE.Vector3(0, 1, 0);
const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();

/** The rectangle around a footprint that lies along its longest wall. */
function longAxis(pts: Pt[]) {
  let best = 0, ux = 1, uz = 0, area = 0;
  for (let i = 0, k = pts.length - 1; i < pts.length; k = i++) {
    const dx = pts[i][0] - pts[k][0], dz = pts[i][1] - pts[k][1], l = Math.hypot(dx, dz);
    area += pts[k][0] * pts[i][1] - pts[i][0] * pts[k][1];
    if (l > best) {
      best = l;
      ux = dx / l;
      uz = dz / l;
    }
  }
  if (best === 0) return null;
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const [x, z] of pts) {
    const u = x * ux + z * uz, v = -x * uz + z * ux;
    u0 = Math.min(u0, u); u1 = Math.max(u1, u);
    v0 = Math.min(v0, v); v1 = Math.max(v1, v);
  }
  const u = (u0 + u1) / 2, v = (v0 + v1) / 2;
  return { cx: u * ux - v * uz, cz: u * uz + v * ux, ux, uz, hl: (u1 - u0) / 2, hw: (v1 - v0) / 2, area: Math.abs(area) / 2 };
}
