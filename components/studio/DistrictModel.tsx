"use client";

import { useGLTF } from "@react-three/drei";
import type { ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo, useState } from "react";
import * as THREE from "three";
import { centroid, toLocal } from "@/lib/city";
import type { Area } from "@/lib/types";
import { describeBuilding, focusFor, FootprintRaster, type BuildingPick, type FootprintIndex, type NamedFootprint } from "./buildingIndex";
import type { BuildingHover, CleanPalette } from "./CityStudio";
import type { Ground } from "./ground";
import { reportProgress } from "./modelProgress";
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
  /** Clean look: swap the textured materials for the clay palette (originals are kept and restored). */
  clean: CleanPalette | null;
  /** Building outlines from <slug>.buildings.json, in the model's own coordinates (null while loading). */
  buildings: NamedFootprint[] | null;
  names: FootprintIndex | null;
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
      // the model's own materials: those of the Clean look are shared by all districts
      const own = (o.userData as { original?: THREE.Material | THREE.Material[] }).original ?? o.material;
      for (const m of (Array.isArray(own) ? own : [own]) as THREE.MeshStandardMaterial[]) {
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
    let turn = performance.now();
    for (const mesh of meshes) {
      const old = mesh.geometry;
      const name = `${mesh.name} ${mesh.parent?.name ?? ""}`.toLowerCase();
      if (materialsOf(mesh).some((m) => m.name.startsWith("road_") || WORN.test(m.name))) {
        const p = old.getAttribute("position");
        old.setAttribute("above", new THREE.BufferAttribute(Float32Array.from({ length: p.count }, (_, i) => p.getY(i)), 1));
      }
      if (isBuildingMesh(mesh)) raise(old, ground, plots, feet);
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
  })();
  laying.set(scene, work);
  return work;
}

/** Moves each building of a merged mesh up in one piece. */
function raise(g: THREE.BufferGeometry, ground: Ground, plots: FootprintRaster, feet: number[]) {
  const pos = g.getAttribute("position");
  const index = g.index;
  const count = index ? index.count : pos.count;
  const done = new Uint8Array(pos.count);
  const data = Float32Array.from({ length: pos.count }, (_, i) => pos.getY(i));
  const at = [0, 0, 0];
  for (let i = 0; i + 2 < count; i += 3) {
    for (let k = 0; k < 3; k++) at[k] = index ? index.getX(i + k) : i + k;
    if (done[at[0]] && done[at[1]] && done[at[2]]) continue;
    const [a, b, c] = at;
    const x = (pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3, z = (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3;
    // a point just inside the wall, so that it falls in its own building and not the neighbour's
    const ux = pos.getX(b) - pos.getX(a), uy = data[b] - data[a], uz = pos.getZ(b) - pos.getZ(a);
    const vx = pos.getX(c) - pos.getX(a), vy = data[c] - data[a], vz = pos.getZ(c) - pos.getZ(a);
    const nx = uy * vz - uz * vy, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, uz * vx - ux * vz, nz) || 1;
    const which = plots.find(x - (nx / len) * 0.6, z - (nz / len) * 0.6);
    const foot = which < 0 ? ground.height(x, z) : feet[which];
    for (const k of at) {
      if (done[k]) continue;
      done[k] = 1;
      const y = pos.getY(k);
      data[k] = y > 0.05 ? foot + y : Math.min(foot, ground.height(pos.getX(k), pos.getZ(k))) - 0.3 + y;
    }
  }
  for (let i = 0; i < pos.count; i++) pos.setY(i, data[i]);
  pos.needsUpdate = true;
  g.boundingBox = g.boundingSphere = null;
}

function LaidModel({
  scene,
  meta,
  center,
  windows,
  clean,
  names,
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
      if (!(o instanceof THREE.Mesh)) return;
      const name = o.name.toLowerCase();
      if (isBuildingMesh(o)) {
        if (!o.geometry.boundsTree) o.geometry.computeBoundsTree();
      } else {
        o.raycast = () => {};
      }
      o.castShadow = !name.startsWith("land") && !name.startsWith("water") && !name.startsWith("roads");
      o.receiveShadow = true;
      for (const m of materialsOf(o)) {
        if (m.name.startsWith("facade") && m.map) glassFacade(m);
        if (m.name.startsWith("water")) makeWater(m, "river");
        else if (m.name.startsWith("road_")) wear(m, { lanes: m.name.startsWith("road_asphalt") || m.name.startsWith("road_concrete") ? lanesOf(m.name) : 0, asphalt: m.name.startsWith("road_asphalt") });
        else if (WORN.test(m.name)) wear(m, {});
        if (m.name.startsWith("tree_leaves") || m.name.startsWith("tree_frond") || m.name === "tree_hedge") foliage(m);
        if (/^(road_asphalt|road_concrete|water)/.test(m.name) || m.name === "park" || m.name.startsWith("ground_")) {
          m.polygonOffset = true;
          m.polygonOffsetFactor = m.name === "park" || m.name.startsWith("ground_") ? -1 : -2;
          m.polygonOffsetUnits = m.polygonOffsetFactor;
        }
      }
    });
  }, [scene]);

  // Clean look: clay towers, dark low buildings and ground. Detailed: the original textures.
  useEffect(() => {
    scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const data = o.userData as { original?: THREE.Material | THREE.Material[] };
      const original = data.original ?? o.material;
      data.original = original;
      if (!clean) {
        o.material = original;
        return;
      }
      o.material = Array.isArray(original) ? original.map((m) => clayFor(m.name, clean)) : clayFor(original.name, clean);
    });
  }, [scene, clean]);

  // Lit windows (materials with an emissive map) follow the light preset.
  useEffect(() => {
    scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      for (const m of materialsOf(o)) {
        if (!m.emissiveMap) continue;
        m.emissive.set("#ffffff");
        m.emissiveIntensity = windows;
      }
    });
  }, [scene, windows, clean]);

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
    <primitive
      object={scene}
      position={[offset[0], 0, offset[1]]}
      onClick={pickBuilding}
      onPointerMove={hoverBuilding}
      onPointerOut={(e: ThreeEvent<PointerEvent>) => onBuildingHover(null, e.nativeEvent.clientX, e.nativeEvent.clientY)}
    />
  );
}

function localXZ(scene: THREE.Object3D, world: THREE.Vector3): [number, number] {
  const p = scene.worldToLocal(world.clone());
  return [p.x, p.z];
}

/**
 * Facade textures paint the windows as dark panes on a lighter wall. Make those panes read as glass:
 * near-mirror smooth, so they pick up the sky and the neighbouring towers, as in photos of the CBD, and
 * use the texture as a bump map, so window reveals and balcony edges catch the light.
 */
function glassFacade(m: THREE.MeshStandardMaterial) {
  if (m.userData.glass) return;
  m.userData.glass = true;
  m.bumpMap = m.map;
  m.bumpScale = 2;
  m.onBeforeCompile = (shader) => {
    // A point just inside the wall, so each window-sized cell (3 m wide, one 3.4 m storey high) keeps
    // one hash even where a wall lies on a cell boundary.
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vCellPos;")
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        vCellPos = (modelMatrix * vec4(transformed, 1.0)).xyz - normalize(mat3(modelMatrix) * objectNormal) * 0.6;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vCellPos;
        float cellHash(vec3 p) {
          p = fract(p * vec3(0.1031, 0.1030, 0.0973));
          p += dot(p, p.yxz + 33.33);
          return fract((p.x + p.y) * p.z);
        }`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        // at night only some flats and offices have their lights on, some warm, some cool
        float cell = cellHash(floor(vCellPos / vec3(3.0, 3.4, 3.0)));
        totalEmissiveRadiance *= step(0.42, cell) * mix(0.55, 1.15, fract(cell * 7.3));
        totalEmissiveRadiance *= mix(vec3(1.0), vec3(0.82, 0.9, 1.08), step(0.86, fract(cell * 13.7)));`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        float glassLum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
        float glassMask = 1.0 - smoothstep(0.04, 0.14, glassLum);
        roughnessFactor = mix(roughnessFactor, 0.05, glassMask);
        diffuseColor.rgb *= mix(1.0, 0.7, glassMask);`,
      )
      // the sky in the glass: stronger reflections than the soft ambient light the rest of the city gets
      .replace(
        "#include <lights_fragment_maps>",
        `#include <lights_fragment_maps>
        #if defined( RE_IndirectSpecular )
          radiance *= mix(1.0, 1.7, glassMask);
        #endif`,
      );
  };
  m.customProgramCacheKey = () => "facade-glass";
  m.needsUpdate = true;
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
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vFolPos;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvFolPos = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${FOLIAGE_NOISE}`)
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float folLeaf = folNoise(vFolPos * 0.8) * 0.55 + folNoise(vFolPos * 2.7) * 0.45;
        diffuseColor.rgb *= mix(0.55, 1.25, folLeaf);`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        vec3 folBump = vec3(folNoise(vFolPos * 2.2 + 5.1), folNoise(vFolPos * 2.2 + 1.7), folNoise(vFolPos * 2.2 + 9.2)) - 0.5;
        normal = normalize(normal + folBump * 1.1);`,
      );
  };
  m.customProgramCacheKey = () => "foliage";
  m.needsUpdate = true;
}

/** Paving, concrete, soil and grass: they get stains and grain too (roads and water have their own). */
const WORN = /^(ground|park|sidewalk|concrete|rail_guideway|kerb_grey|channel_wall|grass_|bridge_parapet|roof_concrete)/;

/** The Blender script's "Buildings" and "Roofs" objects (a multi-material mesh is split into child meshes). */
function isBuildingMesh(o: THREE.Object3D): boolean {
  const re = /^(buildings|roofs)/i;
  return re.test(o.name) || (o.parent !== null && re.test(o.parent.name));
}

function materialsOf(mesh: THREE.Mesh): THREE.MeshStandardMaterial[] {
  const list: THREE.Material[] = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  return list.filter((m): m is THREE.MeshStandardMaterial => m instanceof THREE.MeshStandardMaterial);
}

const clayCache = new Map<string, THREE.MeshStandardMaterial>();
/** The clean-look material for one of the Blender script's material names. */
function clayFor(name: string, p: CleanPalette): THREE.MeshStandardMaterial {
  const n = name.toLowerCase();
  const color =
    n.startsWith("facade_condo") || n.startsWith("facade_office") || n.startsWith("crown") ||
    n === "roof_concrete" ||
    n.startsWith("roof_coat") ||
    n.startsWith("roof_paint") ||
    n === "roof_parapet" ||
    n === "concrete" ||
    n === "bridge_parapet"
      ? p.clay
      : n.startsWith("road") || n === "ground_asphalt"
        ? p.road
        : n === "ground"
          ? p.ground
          : n === "park" || n === "ground_grass" || n.startsWith("tree") || n.startsWith("grass")
            ? p.green
            : n.startsWith("water")
              ? p.water
              : p.low;
  const offset = n.startsWith("road") || n.startsWith("water") ? -2 : n === "park" || n.startsWith("ground_") ? -1 : 0;
  const key = `${color}:${offset}`;
  let m = clayCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: 0.9, polygonOffset: offset !== 0, polygonOffsetFactor: offset, polygonOffsetUnits: offset });
    clayCache.set(key, m);
  }
  return m;
}
