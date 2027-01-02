"use client";

import { useGLTF } from "@react-three/drei";
import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo, useState } from "react";
import * as THREE from "three";
import { centroid, toLocal } from "@/lib/city";
import type { Area } from "@/lib/types";
import { atmosphere } from "./atmosphere";
import { describeBuilding, focusFor, FootprintRaster, type BuildingPick, type FootprintIndex, type NamedFootprint } from "./buildingIndex";
import type { BuildingHover } from "./CityStudio";
import type { Ground } from "./ground";
import { buildHomes, fillYards, HomePieces, isHome } from "./homes";
import { glassFacade, plainFacade, wornRoof } from "./glass";
import { lookedAt } from "./nearInstances";
import { isMirror, useNeighbourReflections, type Spot } from "./mirrorGlass";
import { reportProgress } from "./modelProgress";
import RoofLife from "./RoofLife";
import { lanesOf, makeWater, wear } from "./surfaces";

/**
 * A district built offline in Blender (scripts/blender/build_district.py) and saved as
 * public/models/<slug>.glb. Its origin is the metro origin in its .json, in meters,
 * +x east / -z north / +y up, the same axes as the studio. It is built on flat ground (y = 0); the studio
 * lays it on the real ground when it opens (layOnGround).
 */
export interface DistrictMeta {
  name: string;
  origin: { lat: number; lng: number };
  attribution: string;
  /** The area the model covers (degrees), when the build script wrote it. */
  bounds?: { south: number; west: number; north: number; east: number };
}

export const DISTRICT_SLUG: Record<Area, string> = {
  Makati: "makati",
  BGC: "bgc",
  "Pasay MOA": "pasay-moa",
  Ortigas: "ortigas",
  "Quezon City": "quezon-city",
  Cubao: "cubao",
  Malate: "malate",
  Binondo: "binondo",
  Alabang: "alabang",
  Mandaluyong: "mandaluyong",
  "San Juan": "san-juan",
  Pasig: "pasig",
  Marikina: "marikina",
  Caloocan: "caloocan",
  Malabon: "malabon",
  Navotas: "navotas",
  Valenzuela: "valenzuela",
  Parañaque: "paranaque",
  "Las Piñas": "las-pinas",
  Pateros: "pateros",
};

export function isDistrictMeta(v: unknown): v is DistrictMeta {
  if (typeof v !== "object" || v === null) return false;
  const o = (v as { origin?: unknown }).origin;
  return (
    typeof (v as { name?: unknown }).name === "string" &&
    typeof o === "object" &&
    o !== null &&
    typeof (o as { lat?: unknown }).lat === "number" &&
    typeof (o as { lng?: unknown }).lng === "number"
  );
}

interface DistrictProps {
  url: string;
  meta: DistrictMeta;
  ground: Ground;
  center: { lat: number; lng: number };
  windows: number;
  /** Changes when the light does (every half hour of the slider), so that the mirror glass looks again. */
  lightKey: number;
  /** Building outlines from <slug>.buildings.json, in the model's own coordinates (null while loading). */
  buildings: NamedFootprint[] | null;
  names: FootprintIndex | null;
  /** The site draws this area's street lamps itself (StreetDetails): the model's own are hidden. */
  ownLamps: boolean;
  onBuildingHover: BuildingHover;
  onBuildingPick: BuildingPick;
  /** The model is in place and shows. */
  onReady: (url: string) => void;
}

/** Loads the model, lays it on the real ground once, and only then shows it. */
export default function DistrictModel(props: DistrictProps) {
  const { url, ground, buildings, onReady } = props;
  const { scene } = useGLTF(url, "/draco/", true, reportProgress);
  const [laid, setLaid] = useState<THREE.Object3D | null>(null);
  useEffect(() => {
    if (!buildings) return;
    let cancelled = false;
    void layOnGround(scene, ground, buildings).then(() => {
      if (cancelled) return;
      setLaid(scene);
      onReady(url);
      keepFew(url, scene);
    });
    return () => {
      cancelled = true;
    };
  }, [scene, ground, buildings, url, onReady]);
  return laid === scene ? <LaidModel {...props} scene={scene} /> : null;
}

/** Models kept ready: the open one and the one before it. */
const KEPT = 2;
const kept: { url: string; scene: THREE.Object3D }[] = [];

/** Frees the graphics memory of districts visited longer ago: each one holds hundreds of textures. */
function keepFew(url: string, scene: THREE.Object3D) {
  const i = kept.findIndex((k) => k.url === url);
  if (i >= 0) kept.splice(i, 1);
  kept.push({ url, scene });
  while (kept.length > KEPT) {
    const old = kept.shift();
    if (!old) return;
    useGLTF.clear(old.url);
    old.scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.geometry.dispose();
      for (const m of materialsOf(o)) {
        m.map?.dispose();
        m.emissiveMap?.dispose();
        m.dispose();
      }
    });
  }
}

const laying = new WeakMap<THREE.Object3D, Promise<void>>();

/**
 * Lifts a district model from flat ground to its real height above the sea. Streets, land and water follow
 * the slope; every building stays upright and level on the ground at its own middle, with its walls carried
 * down into the slope. Works in short turns, so the page stays responsive. Models are cached: once is enough.
 */
function layOnGround(scene: THREE.Object3D, ground: Ground, buildings: NamedFootprint[]): Promise<void> {
  const before = laying.get(scene);
  if (before) return before;
  const work = (async () => {
    const plots = new FootprintRaster(buildings);
    const feet = buildings.map((b) => {
      const [x, z] = centroid(b.pts);
      return ground.height(x, z);
    });
    const meshes: THREE.Mesh[] = [];
    scene.traverse((o) => {
      if (o instanceof THREE.Mesh) meshes.push(o);
    });
    // the small houses are drawn anew (homes.ts): the model's own are left out, but for the colour a photo gave their roof
    const homes = buildings.map(isHome);
    const roofs = new Map<number, THREE.Color>();
    const paved: THREE.BufferGeometry[] = [];
    let turn = performance.now();
    for (const mesh of meshes) {
      const old = mesh.geometry;
      const name = `${mesh.name} ${mesh.parent?.name ?? ""}`.toLowerCase();
      if (materialsOf(mesh).some((m) => m.name.startsWith("road_") || WORN.test(m.name))) {
        const p = old.getAttribute("position");
        old.setAttribute("above", new THREE.BufferAttribute(Float32Array.from({ length: p.count }, (_, i) => p.getY(i)), 1));
      }
      if (materialsOf(mesh).some((m) => TAKEN.test(m.name))) paved.push(old.clone());
      if (isBuildingMesh(mesh)) {
        const gone = raise(old, ground, plots, feet, homes);
        const m = materialsOf(mesh)[0];
        if (gone.size > 0 && m?.name.startsWith("roof_paint")) {
          const colour = meanColour(m);
          for (const i of gone) if (colour) roofs.set(i, colour);
        }
      }
      else {
        // street furniture and trees are small: they only need moving, not cutting
        const furniture = name.includes("furniture") || name.includes("tree");
        mesh.geometry = ground.drape(old, { small: furniture ? 12 : undefined, decks: /road|bridge|rail/.test(name) });
        old.dispose();
      }
      if (performance.now() - turn > 24) {
        await new Promise((r) => setTimeout(r, 0));
        turn = performance.now();
      }
    }
    const pieces = new HomePieces();
    const drawn = await buildHomes(buildings, feet, roofs, pieces);
    fillYards(buildings, new Yards(plots, paved), (x, z) => ground.height(x, z), pieces);
    if (drawn.length > 0) scene.add(...drawn);
    scene.add(pieces.group);
    homePieces.set(scene, pieces);
  })();
  laying.set(scene, work);
  return work;
}

/** Surfaces on which nothing made up may stand. */
const TAKEN = /^(road_|sidewalk|park|water|channel|ground_(grass|asphalt|stall|sand|site)|kerb|bridge|rail|concrete|soil)/;

/** How far past the outermost buildings yards are looked for. */
const YARD_M = 40;

/** The square metres between buildings, streets and parks. */
class Yards {
  private readonly taken: Uint8Array;
  private readonly w: number;

  constructor(private readonly plots: FootprintRaster, paved: THREE.BufferGeometry[]) {
    this.w = plots.w + 2 * YARD_M;
    this.taken = new Uint8Array(this.w * (plots.h + 2 * YARD_M));
    for (const g of paved) {
      const p = g.getAttribute("position"), n = g.index ? g.index.count : p.count;
      for (let i = 0; i + 2 < n; i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => (g.index ? g.index.getX(i + k) : i + k));
        const [ax, az, bx, bz, cx, cz] = [p.getX(a), p.getZ(a), p.getX(b), p.getZ(b), p.getX(c), p.getZ(c)];
        const size = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
        if (Math.abs(size) < 1e-3) continue;
        for (let z = Math.floor(Math.min(az, bz, cz)); z <= Math.max(az, bz, cz); z++) {
          for (let x = Math.floor(Math.min(ax, bx, cx)); x <= Math.max(ax, bx, cx); x++) {
            const k = this.key(x, z);
            if (k < 0 || this.taken[k]) continue;
            const u = ((x + 0.5 - ax) * (cz - az) - (cx - ax) * (z + 0.5 - az)) / size, v = ((bx - ax) * (z + 0.5 - az) - (x + 0.5 - ax) * (bz - az)) / size;
            if (u >= -0.02 && v >= -0.02 && u + v <= 1.02) this.taken[k] = 1;
          }
        }
      }
      g.dispose();
    }
  }

  /** The place of a square metre in the list, -1 outside. */
  private key(x: number, z: number): number {
    const i = Math.floor(x) - this.plots.x0 + YARD_M, j = Math.floor(z) - this.plots.z0 + YARD_M, k = j * this.w + i;
    return i >= 0 && j >= 0 && i < this.w && k < this.taken.length ? k : -1;
  }

  free(x: number, z: number): boolean {
    const k = this.key(x, z);
    return k >= 0 && !this.taken[k] && !this.plots.covers(x, z);
  }

  take(x: number, z: number) {
    const k = this.key(x, z);
    if (k >= 0) this.taken[k] = 1;
  }
}

const homePieces = new WeakMap<THREE.Object3D, HomePieces>();

/** The average colour of a material's texture. */
function meanColour(m: THREE.MeshStandardMaterial): THREE.Color | null {
  const image: unknown = m.map?.image;
  if (!(image instanceof ImageBitmap || image instanceof HTMLImageElement || image instanceof HTMLCanvasElement)) return null;
  const c = document.createElement("canvas");
  c.width = c.height = 1;
  const g = c.getContext("2d");
  if (!g) return null;
  g.drawImage(image, 0, 0, 1, 1);
  const [r, gr, b] = g.getImageData(0, 0, 1, 1).data;
  return new THREE.Color().setRGB(r / 255, gr / 255, b / 255, THREE.SRGBColorSpace);
}

/** Moves each building of a merged mesh up in one piece, and takes out the triangles of those marked in `drop`. Returns the buildings taken out. */
function raise(g: THREE.BufferGeometry, ground: Ground, plots: FootprintRaster, feet: number[], drop: boolean[]): Set<number> {
  const pos = g.getAttribute("position");
  const index = g.index;
  const count = index ? index.count : pos.count;
  const done = new Uint8Array(pos.count);
  const data = Float32Array.from({ length: pos.count }, (_, i) => pos.getY(i));
  // for the facade shaders (glass.ts): the height over the street in decimetres, and a random number per building
  const wall = new Int16Array(pos.count * 2);
  const at = [0, 0, 0];
  const gone = new Set<number>(), left: number[] = [];
  const owner = new Int32Array(pos.count).fill(-1);
  for (let i = 0; i + 2 < count; i += 3) {
    for (let k = 0; k < 3; k++) at[k] = index ? index.getX(i + k) : i + k;
    if (done[at[0]] && done[at[1]] && done[at[2]]) {
      if (!drop[owner[at[0]]]) left.push(at[0], at[1], at[2]);
      continue;
    }
    const [a, b, c] = at;
    const x = (pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3, z = (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3;
    // a point 1 m inside the wall: the plots are drawn in cells of 1 m, so nearer to it the cell can be the neighbour's
    // (heights from the flat model, not `data`: with one corner already raised the triangle would seem to face inward)
    const ux = pos.getX(b) - pos.getX(a), uy = pos.getY(b) - pos.getY(a), uz = pos.getZ(b) - pos.getZ(a);
    const vx = pos.getX(c) - pos.getX(a), vy = pos.getY(c) - pos.getY(a), vz = pos.getZ(c) - pos.getZ(a);
    const nx = uy * vz - uz * vy, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, uz * vx - ux * vz, nz) || 1;
    const which = plots.find(x - nx / len, z - nz / len);
    const foot = which < 0 ? ground.height(x, z) : feet[which];
    const own = which < 0 ? 16384 : Math.floor(((Math.sin(which * 12.9898 + 4.1) * 43758.5453) % 1 + 1) * 16383);
    if (drop[which]) gone.add(which);
    else left.push(a, b, c);
    for (const k of at) {
      if (done[k]) continue;
      done[k] = 1;
      owner[k] = which;
      const y = pos.getY(k);
      wall[k * 2] = Math.round(y * 10);
      wall[k * 2 + 1] = own;
      data[k] = y > 0.05 ? foot + y : Math.min(foot, ground.height(pos.getX(k), pos.getZ(k))) - 0.3 + y;
    }
  }
  for (let i = 0; i < pos.count; i++) pos.setY(i, data[i]);
  pos.needsUpdate = true;
  g.setAttribute("wall", new THREE.BufferAttribute(wall, 2));
  if (gone.size > 0) g.setIndex(left);
  g.boundingBox = g.boundingSphere = null;
  return gone;
}

function LaidModel({
  scene,
  meta,
  center,
  windows,
  lightKey,
  names,
  ownLamps,
  ground,
  buildings,
  onBuildingHover,
  onBuildingPick,
}: Omit<DistrictProps, "onReady"> & { scene: THREE.Object3D }) {
  const offset = useMemo(
    () => toLocal(center, meta.origin.lat, meta.origin.lng),
    [center, meta.origin.lat, meta.origin.lng],
  );


  // One-time setup: shadows, flat ground layers pushed back so nothing flickers,
  // and hover raycasts only against buildings and roofs (with a bounds tree, so they stay fast).
  useEffect(() => {
    scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || o instanceof THREE.InstancedMesh) return;
      const name = o.name.toLowerCase();
      if (isBuildingMesh(o)) {
        if (!o.geometry.boundsTree) o.geometry.computeBoundsTree();
      } else {
        o.raycast = () => {};
      }
      o.castShadow = !name.startsWith("land") && !name.startsWith("water") && !name.startsWith("roads");
      o.receiveShadow = true;
      for (const m of materialsOf(o)) {
        if (m.name.startsWith("facade") && m.map) glassFacade(m, isMirror(m) ? 1 : m.name.startsWith("facade_office") ? 0.8 : 0.5);
        else if (m.name.startsWith("facade")) plainFacade(m);
        else if (isBuildingMesh(o) && m.name.startsWith("roof_")) wornRoof(m);
        if (m.name.startsWith("water")) makeWater(m, "river");
        else if (m.name.startsWith("road_")) wear(m, { lanes: m.name.startsWith("road_asphalt") || m.name.startsWith("road_concrete") ? lanesOf(m.name) : 0, asphalt: m.name.startsWith("road_asphalt"), road: 1 });
        else if (WORN.test(m.name)) wear(m, { painted: /^kerb_(red|yellow)/.test(m.name), road: /^(sidewalk|ground$|ground_yard)/.test(m.name) ? 0.6 : 0 });
        const dull = DULL[m.name] ?? (/^road_concrete_/.test(m.name) ? GREYER[meta.name] : undefined);
        if (dull && !m.userData.dull) {
          m.userData.dull = true;
          m.color.set(dull);
        }
        if (m.name.startsWith("tree_leaves") || m.name.startsWith("tree_frond") || m.name === "tree_hedge") foliage(m);
        if (/^(road_asphalt|road_concrete|water)/.test(m.name) || m.name === "park" || m.name.startsWith("ground_")) {
          m.polygonOffset = true;
          m.polygonOffsetFactor = m.name === "park" || m.name.startsWith("ground_") ? -1 : -2;
          m.polygonOffsetUnits = m.polygonOffsetFactor;
        }
      }
    });
  }, [scene, meta.name]);

  useEffect(() => {
    scene.traverse((o) => {
      if (o instanceof THREE.Mesh) for (const m of materialsOf(o)) if (m.name === "lamp_post") m.visible = !ownLamps;
    });
  }, [scene, ownLamps]);

  const pieces = homePieces.get(scene);
  useFrame(({ camera }) => {
    if (!pieces) return;
    const look = lookedAt(camera, scene, (x, z) => ground.height(x, z), 330);
    pieces.update(look.x, look.z);
  });

  // Lit windows (materials with an emissive map) follow the light preset.
  useEffect(() => {
    scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      for (const m of materialsOf(o)) {
        if (m.name.startsWith("light_strip")) {
          if (!m.userData.tube) {
            m.userData.tube = true;
            m.emissive.copy(m.color);
            m.color.lerp(new THREE.Color("#8d877a"), 0.85); // by day the tubes are off, and dull
          }
          m.emissiveIntensity = windows * windows * 2.2;
        }
        if (!m.emissiveMap) continue;
        m.emissive.set("#ffffff");
        m.emissiveIntensity = windows;
      }
    });
  }, [scene, windows]);

  // the glass of the whole district shows what stands around its tallest building
  const spot = useMemo<Spot | null>(() => {
    const b = buildings?.reduce<NamedFootprint | null>((best, x) => (best && best.h >= x.h ? best : x), null);
    if (!b) return null;
    const [x, z] = centroid(b.pts);
    return { x, y: ground.height(x, z) + b.h * 0.5, z, reach: Math.max(...b.pts.map(([px, pz]) => Math.hypot(px - x, pz - z))) + 4 };
  }, [buildings, ground]);
  useNeighbourReflections(scene, lightKey, spot);

  const hoverBuilding = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    const p = scene.worldToLocal(e.point.clone());
    const b = names?.find(p.x, p.z);
    onBuildingHover(b ? describeBuilding(b) : null, e.nativeEvent.clientX, e.nativeEvent.clientY);
  };

  const pickBuilding = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 5) return; // a drag to rotate, not a click
    const b = names?.find(...localXZ(scene, e.point));
    if (!b) return;
    e.stopPropagation();
    // The footprint is stored in the model's own frame; the outline and camera need world meters.
    const v = new THREE.Vector3();
    onBuildingPick(focusFor(b, b.pts.map(([x, z]) => {
      scene.localToWorld(v.set(x, 0, z));
      return [v.x, v.z];
    })));
  };

  return (
    <>
      <primitive
        object={scene}
        position={[offset[0], 0, offset[1]]}
        onClick={pickBuilding}
        onPointerMove={hoverBuilding}
        onPointerOut={(e: ThreeEvent<PointerEvent>) => onBuildingHover(null, e.nativeEvent.clientX, e.nativeEvent.clientY)}
      />
      {buildings && (
        <group position={[offset[0], 0, offset[1]]}>
          <RoofLife city={scene} buildings={buildings} ground={ground} />
        </group>
      )}
    </>
  );
}

function localXZ(scene: THREE.Object3D, world: THREE.Vector3): [number, number] {
  const p = scene.worldToLocal(world.clone());
  return [p.x, p.z];
}

const FOLIAGE_NOISE = `
varying vec3 vFolPos;
float folHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float folNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(folHash(i), folHash(i + vec3(1, 0, 0)), f.x), mix(folHash(i + vec3(0, 1, 0)), folHash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(folHash(i + vec3(0, 0, 1)), folHash(i + vec3(1, 0, 1)), f.x), mix(folHash(i + vec3(0, 1, 1)), folHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}`;

/**
 * Tree crowns are smooth lumps in the model. Break them up into leaf clusters: patchy light and dark
 * greens and a rough, leafy normal, from 3D noise in world space (no textures to download).
 */
function foliage(m: THREE.MeshStandardMaterial) {
  if (m.userData.foliage) return;
  m.userData.foliage = true;
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = atmosphere.uNight;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vFolPos;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvFolPos = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nuniform float uNight;\n${FOLIAGE_NOISE}`)
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.7, 0.38 ) * 0.34 * uNight;")
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float folNear = smoothstep(90.0, 15.0, length(vViewPosition));
        float folLeaf = folNoise(vFolPos * 0.8) * 0.4 + folNoise(vFolPos * 2.7) * 0.35 + mix(0.5, folNoise(vFolPos * 13.0) * 0.6 + folNoise(vFolPos * 31.0) * 0.4, folNear) * 0.25;
        diffuseColor.rgb *= mix(0.3, 1.1, folLeaf) * mix(1.0, 0.35 + 1.1 * folNoise(vFolPos * 17.0 + 3.0), folNear * 0.75);`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        vec3 folBump = vec3(folNoise(vFolPos * 2.2 + 5.1), folNoise(vFolPos * 2.2 + 1.7), folNoise(vFolPos * 2.2 + 9.2)) - 0.5;
        vec3 folFine = vec3(folNoise(vFolPos * 15.0 + 5.1), folNoise(vFolPos * 15.0 + 1.7), folNoise(vFolPos * 15.0 + 9.2)) - 0.5;
        normal = normalize(normal + folBump * 1.1 + folFine * 1.6 * folNear);`,
      );
  };
  m.customProgramCacheKey = () => "foliage";
  m.needsUpdate = true;
}

/** Tints for lawns, which are never as green as the script draws them. */
const DULL: Record<string, string> = { park: "#d2c3b0", ground_grass: "#d2c3b0", grass_median: "#d6c8b4", ground: "#a6a8ad", ground_yard: "#a3a4a9", sidewalk: "#c6c4c0", sidewalk_concrete: "#c2c0bb" };

/** Where the model draws streets in pale concrete for want of a word in the map, but the street photos show grey asphalt. */
const GREYER: Record<string, string> = { "pasay-moa": "#b4b4b6" };

/** Paving, concrete, soil and grass: they get stains and grain too (roads and water have their own). */
const WORN = /^(ground|park|sidewalk|concrete|rail_guideway|kerb_|channel_wall|grass_|bridge_parapet)/;

/** The Blender script's "Buildings" and "Roofs" objects (a multi-material mesh is split into child meshes). */
function isBuildingMesh(o: THREE.Object3D): boolean {
  const re = /^(buildings|roofs)/i;
  return re.test(o.name) || (o.parent !== null && re.test(o.parent.name));
}

function materialsOf(mesh: THREE.Mesh): THREE.MeshStandardMaterial[] {
  const list: THREE.Material[] = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  return list.filter((m): m is THREE.MeshStandardMaterial => m instanceof THREE.MeshStandardMaterial);
}
