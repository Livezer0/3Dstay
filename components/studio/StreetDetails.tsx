"use client";

import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import type { Area } from "@/lib/types";
import { FootprintRaster, type NamedFootprint } from "./buildingIndex";
import type { Ground } from "./ground";
import { dice, lookedAt, NearInstances } from "./nearInstances";
import { pairs, paintStreets, type PaintLook, type StreetFacts } from "./streetPaint";
import { thingGeometry, thingMaterial, type Thing } from "./streetThings";
import type { SceneRoad } from "./Traffic";

interface StreetLook extends PaintLook {
  /** The area's own lamp posts; without one the model's green ones stay. */
  lamp?: Thing;
  mast: string;
  banners?: boolean;
}

/** How each area's streets look in its street photos (docs/street-photos.md). */
const PLAIN: StreetLook = { box: "#cf9a2b", boxLine: 0.2, mast: "#6a7170" };
const LOOK: Partial<Record<Area, StreetLook>> = {
  Makati: { box: "#d98c3c", boxLine: 0.26, lamp: "avenue", mast: "#3f5d50" },
  BGC: { box: "#c8ab48", boxLine: 0.15, lamp: "lantern", mast: "#39443f", banners: true },
  "Pasay MOA": { box: "#cf6d56", boxLine: 0.3, lamp: "cobra", mast: "#8f9494", bike: "#b8505a" },
};
export const hasOwnLamps = (area: Area): boolean => LOOK[area]?.lamp !== undefined;

const BANNERS = ["#b3242b", "#e6e4de", "#e6e4de", "#2f6d8c"];

/** Road paint, lamps, traffic lights, railings and planting of the open district. */
export default function StreetDetails({ area, facts, roads, buildings, ground }: { area: Area; facts: StreetFacts; roads: SceneRoad[]; buildings: NamedFootprint[]; ground: Ground }) {
  const set = useMemo(() => new Details(LOOK[area] ?? PLAIN, facts, roads, buildings, ground), [area, facts, roads, buildings, ground]);
  useEffect(() => () => set.dispose(), [set]);
  useFrame(({ camera }) => set.update(camera));
  return <primitive object={set.group} />;
}

/** The most of each that is drawn at once, and how far from the place looked at (m). */
const MOST: Record<Thing, [number, number]> = {
  lantern: [500, 700], banner: [260, 420], cobra: [500, 700], avenue: [500, 700], globe: [260, 420], noParking: [90, 200], mast: [160, 600], arm: [160, 600],
  signal: [320, 420], rail: [700, 300], fence: [700, 300], pot: [50, 320], hedge: [110, 230], post: [300, 300],
};
/** The sidewalk's height over the street. */
const WALK_Y = 0.18;

class Details {
  readonly group = new THREE.Group();
  private readonly things = new Map<Thing, NearInstances>();
  private readonly paint: THREE.Mesh;
  private readonly material = thingMaterial();
  private readonly at = { x: Infinity, z: Infinity };

  constructor(look: StreetLook, facts: StreetFacts, roads: SceneRoad[], buildings: NamedFootprint[], private readonly ground: Ground) {
    this.paint = paintStreets(facts, roads, ground, look);
    this.group.add(this.paint);
    const plots = new FootprintRaster(buildings), free = (x: number, z: number) => !plots.covers(x, z);
    const r = dice(41);
    for (const [x, z, deg] of facts.lamp) {
      if (!look.lamp || !free(x / 10, z / 10)) continue;
      this.stand(look.lamp, x / 10, z / 10, deg);
      if (look.banners && r() < 0.5) this.stand("banner", x / 10, z / 10, deg + 180, BANNERS[Math.floor(r() * BANNERS.length)]);
    }
    for (const [x, z, deg] of facts.globe) {
      if (!free(x / 10, z / 10)) continue;
      this.stand("globe", x / 10, z / 10, deg);
      // a few steps on, as in the photos of Salcedo and Sotto Street
      const a = (deg * Math.PI) / 180, nx = x / 10 + Math.cos(a) * 3.2, nz = z / 10 + Math.sin(a) * 3.2;
      if (r() < 0.45 && free(nx, nz)) this.stand("noParking", nx, nz, deg);
    }
    for (const [x, z, deg, reach] of facts.light) {
      const a = (deg * Math.PI) / 180, back = deg + 180, l = reach / 10, px = x / 10, pz = z / 10;
      if (!free(px, pz)) continue;
      this.stand("mast", px, pz, back, look.mast);
      this.stand("arm", px, pz, back, look.mast, 0, l);
      this.stand("signal", px - Math.sin(a) * 0.2, pz + Math.cos(a) * 0.2, back, undefined, 3.1);
      this.stand("signal", px - Math.cos(a) * l - Math.sin(a) * 0.12, pz - Math.sin(a) * l + Math.cos(a) * 0.12, back, undefined, 6.2);
    }
    const rows: [number[][], Thing, number][] = [[facts.rail, "rail", 2], [facts.fence, "fence", 2], [facts.hedge, "hedge", 4.6], [facts.post, "post", 6], [facts.fence, "pot", 22]];
    for (const [lines, kind, step] of rows) for (const line of lines) this.row(kind, pairs(line), step, free);
    for (const n of this.things.values()) this.group.add(n.mesh);
  }

  /** Sets one down, facing `deg` degrees clockwise from north. */
  private stand(kind: Thing, x: number, z: number, deg: number, colour = "#ffffff", up = 0, long = 1) {
    let near = this.things.get(kind);
    if (!near) {
      near = new NearInstances(thingGeometry(kind), this.material, ...MOST[kind]);
      near.mesh.castShadow = kind !== "noParking" && kind !== "signal";
      this.things.set(kind, near);
    }
    const a = (deg * Math.PI) / 180;
    near.add(m.compose(p.set(x, this.ground.height(x, z) + (kind === "post" ? 0.12 : WALK_Y) + up, z), q.setFromAxisAngle(UP, Math.atan2(Math.sin(a), -Math.cos(a))), s.set(long, 1, 1)), c.set(colour));
  }

  /** One every `step` metres along a line, its length along it. */
  private row(kind: Thing, line: [number, number][], step: number, free: (x: number, z: number) => boolean) {
    let left = step / 2;
    for (let i = 0; i + 1 < line.length; i++) {
      const [ax, az] = line[i], [bx, bz] = line[i + 1], l = Math.hypot(bx - ax, bz - az);
      const deg = (Math.atan2(bx - ax, -(bz - az)) * 180) / Math.PI + 90;
      for (; left < l; left += step) {
        const x = ax + ((bx - ax) * left) / l, z = az + ((bz - az) * left) / l;
        if (free(x, z)) this.stand(kind, x, z, deg);
      }
      left -= l;
    }
  }

  update(camera: THREE.Camera) {
    const look = lookedAt(camera, this.group, (x, z) => this.ground.height(x, z), 90);
    this.group.visible = look.up < 1100;
    if (!this.group.visible || Math.hypot(look.x - this.at.x, look.z - this.at.z) < 40) return;
    Object.assign(this.at, look);
    for (const n of this.things.values()) n.fill(look.x, look.z);
  }

  dispose() {
    for (const n of this.things.values()) n.dispose();
    this.paint.geometry.dispose();
    if (this.paint.material instanceof THREE.Material) this.paint.material.dispose();
    this.material.dispose();
  }
}

const UP = new THREE.Vector3(0, 1, 0);
const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(), c = new THREE.Color();
