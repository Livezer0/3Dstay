"use client";

import { TilesAttributionOverlay, TilesPlugin, TilesRenderer } from "3d-tiles-renderer/r3f";
import {
  GLTFExtensionsPlugin,
  GoogleCloudAuthPlugin,
  ReorientationPlugin,
  TileCompressionPlugin,
  TilesFadePlugin,
} from "3d-tiles-renderer/plugins";
import type { TilesRenderer as TilesRendererImpl } from "3d-tiles-renderer/three";
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";

/**
 * Google Photorealistic 3D Tiles inside the three.js scene: the real, textured buildings,
 * roads and terrain. Local frame matches the rest of the studio: origin at `center`,
 * +Y up, +X east, -Z north, ground at y = 0 (measured by raycasting once tiles load).
 */
const DEG = Math.PI / 180;

export default function GoogleTiles({
  apiKey,
  center,
  onError,
  onGround,
}: {
  apiKey: string;
  center: { lat: number; lng: number };
  onError: (message: string) => void;
  onGround?: () => void;
}) {
  const draco = useMemo(() => new DRACOLoader().setDecoderPath("/draco/"), []);
  const tilesRef = useRef<TilesRendererImpl>(null);
  const shiftRef = useRef<THREE.Group>(null);
  const settled = useRef(false);
  const raycaster = useMemo(() => new THREE.Raycaster(), []);

  // The ellipsoid surface is not the ground (geoid + terrain): find the ground under a few
  // sample points and shift the tiles so it sits at y = 0. The lowest hit is the street.
  const measureGround = () => {
    const tiles = tilesRef.current;
    const shift = shiftRef.current;
    if (!tiles || !shift) return;
    tiles.group.updateMatrixWorld(true);
    let lowest = Infinity;
    for (let x = -240; x <= 240; x += 120) {
      for (let z = -240; z <= 240; z += 120) {
        raycaster.set(new THREE.Vector3(x, 5000 + shift.position.y, z), new THREE.Vector3(0, -1, 0));
        const hit = raycaster.intersectObject(tiles.group, true)[0];
        if (hit) lowest = Math.min(lowest, hit.point.y - shift.position.y);
      }
    }
    if (Number.isFinite(lowest)) {
      shift.position.y = -lowest;
      if (!settled.current) {
        settled.current = true;
        onGround?.();
      }
    }
  };

  return (
    <group ref={shiftRef}>
      {/* The tiles' frame has +Z north and +X west; turn it to +X east, -Z north. */}
      <group rotation-y={Math.PI}>
        <TilesRenderer
          ref={tilesRef}
          errorTarget={8}
          onLoadError={(e) => {
            // A failing root tileset means the key/billing/referrer is not accepted.
            if (!e.tile || String(e.url).includes("root.json")) onError(e.error?.message ?? "Google 3D tiles failed to load");
          }}
          onTilesLoadEnd={measureGround}
        >
          <TilesPlugin plugin={GoogleCloudAuthPlugin} args={[{ apiToken: apiKey, autoRefreshToken: true }]} />
          <TilesPlugin plugin={GLTFExtensionsPlugin} args={[{ dracoLoader: draco }]} />
          <TilesPlugin plugin={TileCompressionPlugin} />
          <TilesPlugin plugin={TilesFadePlugin} />
          <TilesPlugin plugin={ReorientationPlugin} args={[{ lat: center.lat * DEG, lon: center.lng * DEG, height: 0 }]} />
          <TilesAttributionOverlay style={{ left: 8, bottom: 18, fontSize: 10, color: "#fff", textShadow: "0 1px 2px #000" }} />
        </TilesRenderer>
      </group>
    </group>
  );
}
