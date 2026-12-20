"use client";

import { useGLTF } from "@react-three/drei";
import type { ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo, useState } from "react";
import * as THREE from "three";
import { toLocal } from "@/lib/city";
import type { Area } from "@/lib/types";
import { describeBuilding, FootprintIndex, focusFor, parseBuildingsFile, type BuildingPick } from "./buildingIndex";
import type { BuildingHover, CleanPalette } from "./CityStudio";

/**
 * A district built offline in Blender (scripts/blender/build_district.py) and saved as
 * public/models/<slug>.glb. Its origin is the metro origin in its .json, in meters,
 * +x east / -z north / +y up, the same axes as the studio.
 */
export interface DistrictMeta {
  name: string;
  origin: { lat: number; lng: number };
  attribution: string;
}

export const DISTRICT_SLUG: Record<Area, string> = {
  Makati: "makati",
  BGC: "bgc",
  "Pasay MOA": "pasay-moa",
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

export default function DistrictModel({
  url,
  meta,
  center,
  windows,
  clean,
  onBuildingHover,
  onBuildingPick,
}: {
  url: string;
  meta: DistrictMeta;
  center: { lat: number; lng: number };
  windows: number;
  /** Clean look: swap the textured materials for the clay palette (originals are kept and restored). */
  clean: CleanPalette | null;
  onBuildingHover: BuildingHover;
  onBuildingPick: BuildingPick;
}) {
  const gltf = useGLTF(url, "/draco/");
  const scene = gltf.scene;
  const offset = useMemo(
    () => toLocal(center, meta.origin.lat, meta.origin.lng),
    [center, meta.origin.lat, meta.origin.lng],
  );

  // Building names for the hover tooltip (<slug>.buildings.json, written next to the .glb).
  const [index, setIndex] = useState<{ url: string; index: FootprintIndex } | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch(url.replace(/\.glb$/, ".buildings.json"))
      .then(async (res) => (res.ok ? ((await res.json()) as unknown) : null))
      .then((v) => !cancelled && setIndex({ url, index: new FootprintIndex(parseBuildingsFile(v)) }))
      .catch(() => !cancelled && setIndex(null));
    return () => {
      cancelled = true;
    };
  }, [url]);
  const names = index?.url === url ? index.index : null;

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
        if (m.name === "road_lined" || m.name === "road_plain" || m.name === "water" || m.name === "park") {
          m.polygonOffset = true;
          m.polygonOffsetFactor = m.name === "park" ? -1 : -2;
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
        // Dim the sky reflections at dusk and night so the city darkens with the light preset.
        m.envMapIntensity = windows > 1 ? 0.15 : windows > 0 ? 0.6 : 1;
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
    n.startsWith("facade_condo") || n.startsWith("facade_office") || n.startsWith("crown") || n === "roof_concrete" || n === "concrete"
      ? p.clay
      : n.startsWith("road")
        ? p.road
        : n === "ground"
          ? p.ground
          : n === "park" || n.startsWith("tree")
            ? p.green
            : n === "water"
              ? p.water
              : p.low;
  const offset = n.startsWith("road") || n === "water" ? -2 : n === "park" ? -1 : 0;
  const key = `${color}:${offset}`;
  let m = clayCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: 0.9, polygonOffset: offset !== 0, polygonOffsetFactor: offset, polygonOffsetUnits: offset });
    clayCache.set(key, m);
  }
  return m;
}
