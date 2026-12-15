"use client";

import { useGLTF } from "@react-three/drei";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { toLocal } from "@/lib/city";
import type { Area } from "@/lib/types";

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
}: {
  url: string;
  meta: DistrictMeta;
  center: { lat: number; lng: number };
  windows: number;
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
  }, [scene, windows]);

  return <primitive object={scene} position={[offset[0], 0, offset[1]]} />;
}

function materialsOf(mesh: THREE.Mesh): THREE.MeshStandardMaterial[] {
  const list: THREE.Material[] = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  return list.filter((m): m is THREE.MeshStandardMaterial => m instanceof THREE.MeshStandardMaterial);
}
