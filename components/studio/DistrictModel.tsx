"use client";

import { useGLTF } from "@react-three/drei";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { toLocal } from "@/lib/city";
import type { Area } from "@/lib/types";
import type { CleanPalette } from "./CityStudio";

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
}: {
  url: string;
  meta: DistrictMeta;
  center: { lat: number; lng: number };
  windows: number;
  /** Clean look: swap the textured materials for the clay palette (originals are kept and restored). */
  clean: CleanPalette | null;
}) {
  const gltf = useGLTF(url, "/draco/");
  const scene = gltf.scene;
  const offset = useMemo(
    () => toLocal(center, meta.origin.lat, meta.origin.lng),
    [center, meta.origin.lat, meta.origin.lng],
  );

  // One-time setup: shadows, and flat ground layers pushed back so nothing flickers.
  useEffect(() => {
    scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const name = o.name.toLowerCase();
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

  return <primitive object={scene} position={[offset[0], 0, offset[1]]} />;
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
