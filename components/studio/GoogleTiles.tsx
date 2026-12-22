"use client";

import { TilesPlugin, TilesRenderer } from "3d-tiles-renderer/r3f";
import {
  GLTFExtensionsPlugin,
  GoogleCloudAuthPlugin,
  ReorientationPlugin,
  TileCompressionPlugin,
  TilesFadePlugin,
} from "3d-tiles-renderer/plugins";
import type { TilesRenderer as TilesRendererImpl } from "3d-tiles-renderer/three";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";

/**
 * Google Photorealistic 3D Tiles inside the three.js scene: the real, textured buildings,
 * roads and terrain. Local frame matches the rest of the studio: origin at `center`,
 * +Y up, +X east, -Z north, on the studio's own ground (measured by raycasting once tiles load).
 */
const DEG = Math.PI / 180;

/**
 * Google's auth helper parses every response as JSON until it holds a session token. A tile
 * (.glb) requested before then fails with "Unexpected token 'g', "glTF..." is not valid JSON".
 * Make sure the session exists first; if it still cannot be read, fetch the tile directly.
 */
interface GoogleAuthInternals {
  apiToken: string;
  sessionToken: string | null;
  refreshToken(options: RequestInit): Promise<unknown>;
  fetch(url: string, options: RequestInit): Promise<unknown>;
}

class SessionFirstGoogleAuthPlugin extends GoogleCloudAuthPlugin {
  // Same signature as the library's (undeclared in its typings) fetchData hook.
  async fetchData(url: string, options: RequestInit): Promise<unknown> {
    const auth = (this as unknown as { auth: GoogleAuthInternals }).auth;
    const isTileset = /\.json($|[?#])/.test(url);
    if (!isTileset && auth.sessionToken === null) {
      try {
        await auth.refreshToken(options);
      } catch {
        // fall through: the direct fetch below reports the real HTTP error
      }
      if (auth.sessionToken === null) {
        const direct = new URL(url);
        direct.searchParams.set("key", auth.apiToken);
        return fetch(direct, options);
      }
    }
    return auth.fetch(url, options);
  }
}

function attributionText(tiles: TilesRendererImpl): string {
  return tiles
    .getAttributions()
    .filter((a) => a.type === "string" && typeof a.value === "string")
    .map((a) => String(a.value))
    .join(" ")
    .trim();
}

export default function GoogleTiles({
  apiKey,
  center,
  groundAt,
  onError,
  onGround,
  onAttribution,
  tint = "#ffffff",
}: {
  apiKey: string;
  center: { lat: number; lng: number };
  /** The ground's height in the studio. */
  groundAt: (x: number, z: number) => number;
  onError: (message: string) => void;
  onGround?: () => void;
  /** Data providers to credit (Google's per-tile copyright line). */
  onAttribution?: (text: string) => void;
  /** Time-of-day colour for the photo textures (their daylight is baked in): warm at golden hour, dark blue at night. */
  tint?: string;
}) {
  const draco = useMemo(() => new DRACOLoader().setDecoderPath("/draco/"), []);
  // TilesPlugin re-creates a plugin whenever an `args` entry changes identity, and a fresh auth
  // plugin has no session yet. Keep every args array stable across renders.
  const authArgs = useMemo(() => [{ apiToken: apiKey, autoRefreshToken: true }], [apiKey]);
  const gltfArgs = useMemo(() => [{ dracoLoader: draco }], [draco]);
  const frameArgs = useMemo(() => [{ lat: center.lat * DEG, lon: center.lng * DEG, height: 0 }], [center.lat, center.lng]);
  const lastAttribution = useRef("");
  const reportAttribution = () => {
    const tiles = tilesRef.current;
    if (!tiles || !onAttribution) return;
    const text = attributionText(tiles);
    if (text !== lastAttribution.current) {
      lastAttribution.current = text;
      onAttribution(text);
    }
  };
  const tilesRef = useRef<TilesRendererImpl>(null);
  // Tile materials seen so far, so a new time of day can recolour them all.
  const tileMaterials = useRef(new Set<THREE.MeshBasicMaterial | THREE.MeshStandardMaterial>());
  const tintColor = useMemo(() => new THREE.Color(tint), [tint]);
  const tintRef = useRef(tintColor);
  useEffect(() => {
    tintRef.current = tintColor;
    for (const m of tileMaterials.current) m.color.copy(tintColor);
  }, [tintColor]);
  const onLoadModel = (e: { scene: THREE.Object3D }) => {
    e.scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        if (m instanceof THREE.MeshBasicMaterial || m instanceof THREE.MeshStandardMaterial) {
          m.color.copy(tintRef.current);
          tileMaterials.current.add(m);
          m.addEventListener("dispose", () => tileMaterials.current.delete(m));
        }
      }
    });
  };
  const shiftRef = useRef<THREE.Group>(null);
  const settled = useRef(false);
  const raycaster = useMemo(() => new THREE.Raycaster(), []);

  // The ellipsoid surface is not the ground (geoid + terrain): find the ground under a few
  // sample points and shift the tiles so it meets the studio's. The lowest hit over that is a street.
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
        if (hit) lowest = Math.min(lowest, hit.point.y - shift.position.y - groundAt(x, z));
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
          onLoadModel={onLoadModel}
          onTilesLoadEnd={() => {
            measureGround();
            reportAttribution();
          }}
        >
          <TilesPlugin plugin={SessionFirstGoogleAuthPlugin} args={authArgs} />
          <TilesPlugin plugin={GLTFExtensionsPlugin} args={gltfArgs} />
          <TilesPlugin plugin={TileCompressionPlugin} />
          <TilesPlugin plugin={TilesFadePlugin} />
          <TilesPlugin plugin={ReorientationPlugin} args={frameArgs} />
        </TilesRenderer>
      </group>
    </group>
  );
}
