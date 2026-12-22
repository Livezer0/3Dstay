"use client";

import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import type { LightPreset } from "@/components/map/camera";
import { toLocal } from "@/lib/city";
import { windowTexture } from "./cityGeometry";
import type { CleanPalette } from "./CityStudio";
import {
  cityCarpetTexture,
  cloudTexture,
  isSurroundingsData,
  ribbonGeometry,
  terrainGeometry,
  towersGeometry,
  waterGeometry,
  waterNormalTexture,
  type SurroundingsData,
} from "./surroundingsGeometry";

/** Where the district model or the OSM city already draws buildings (the far skyline leaves it out). */
export type SurroundingsHide =
  | { kind: "box"; south: number; west: number; north: number; east: number }
  | { kind: "circle"; lat: number; lng: number; radius: number };

interface Props {
  center: { lat: number; lng: number };
  preset: LightPreset;
  clean: CleanPalette | null;
  hide: SurroundingsHide;
  windows: number;
  onReady?: (ready: boolean) => void;
}

const URL = "/geo/metro-manila.json";
const GROUND_Y = -0.8; // just under the district models' own ground (y = 0)
const CLOUD_Y = 2000; // fair-weather cumulus over Manila sits around 1-2 km

const WATER = {
  day: { sea: "#3d5f6e", lake: "#4c6862", river: "#4d5f55", tint: "#ffffff" },
  dusk: { sea: "#4a4c58", lake: "#4f5052", river: "#4a4a46", tint: "#efd9c6" },
  night: { sea: "#0c1520", lake: "#0e1719", river: "#10181a", tint: "#3a404c" },
} as const;

/**
 * Metro Manila around the district: Manila Bay, Laguna de Bay, the Pasig and other rivers, real hills and
 * mountains on the horizon, the far skyline (BGC, Ortigas, Manila) and a cloud layer. Data:
 * public/geo/metro-manila.json, baked by scripts/surroundings/bake_surroundings.py.
 */
export default function Surroundings({ center, preset, clean, hide, windows, onReady }: Props) {
  const [data, setData] = useState<SurroundingsData | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch(URL)
      .then(async (res) => (res.ok ? ((await res.json()) as unknown) : null))
      .then((d) => {
        if (!cancelled && isSurroundingsData(d)) setData(d);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(() => onReady?.(data !== null), [data, onReady]);

  const offset = useMemo(() => (data ? toLocal(center, data.origin.lat, data.origin.lng) : ([0, 0] as const)), [center, data]);

  const geo = useMemo(() => {
    if (!data) return null;
    return {
      sea: waterGeometry(data.sea, -0.3),
      lakes: waterGeometry(data.lakes, -0.25),
      rivers: waterGeometry(data.rivers, -0.2),
      ribbons: ribbonGeometry(data.riverLines, -0.2),
    };
  }, [data]);

  // The zone the district model (or the OSM city) already covers, in metres from the data origin (x, north).
  const zone = useMemo(() => {
    if (!data) return null;
    const { lat, lng } = data.origin;
    const mLng = 111_320 * Math.cos((lat * Math.PI) / 180);
    if (hide.kind === "box") {
      const v = [(hide.west - lng) * mLng, (hide.east - lng) * mLng, (hide.south - lat) * 110_540, (hide.north - lat) * 110_540];
      return {
        kind: 0,
        v,
        test: (x: number, n: number) => x > v[0] && x < v[1] && n > v[2] && n < v[3],
        // metres outside the zone
        dist: (x: number, n: number) => Math.hypot(Math.max(v[0] - x, x - v[1], 0), Math.max(v[2] - n, n - v[3], 0)),
      };
    }
    const v = [(hide.lng - lng) * mLng, (hide.lat - lat) * 110_540, hide.radius, 0];
    return {
      kind: 1,
      v,
      test: (x: number, n: number) => Math.hypot(x - v[0], n - v[1]) < v[2],
      dist: (x: number, n: number) => Math.max(0, Math.hypot(x - v[0], n - v[1]) - v[2]),
    };
  }, [data, hide]);

  // Hills start a grid cell (500 m) outside the zone and reach their full height 4 km out.
  const terrain = useMemo(
    () => (data && zone ? terrainGeometry(data.terrain, GROUND_Y, (x, n) => THREE.MathUtils.smoothstep(zone.dist(x, n), 700, 4000)) : null),
    [data, zone],
  );
  useEffect(() => () => terrain?.dispose(), [terrain]);

  const towers = useMemo(() => (data && zone ? towersGeometry(data.towers, zone.test) : null), [data, zone]);

  useEffect(
    () => () => {
      if (geo) for (const g of Object.values(geo)) g?.dispose();
    },
    [geo],
  );
  useEffect(() => () => towers?.dispose(), [towers]);

  const tex = useMemo(
    () => ({ carpet: cityCarpetTexture(), water: waterNormalTexture(), clouds: cloudTexture(), wall: windowTexture(false), lit: windowTexture(true) }),
    [],
  );
  useEffect(
    () => () => {
      for (const t of Object.values(tex)) t.dispose();
    },
    [tex],
  );

  // Terrain: land-cover colours, with the city-roofs texture laid only where the land is urban.
  const terrainMat = useMemo(() => {
    const m = clean
      ? new THREE.MeshStandardMaterial({ color: clean.ground, roughness: 1 })
      : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, map: tex.carpet, color: WATER[preset].tint });
    // Inside the zone the model or the OSM city draws the real streets and buildings: plain ground there.
    const zoneColor = new THREE.Color(clean ? clean.ground : "#9c9d97");
    if (!clean) zoneColor.multiply(new THREE.Color(WATER[preset].tint));
    const uniforms = {
      uZoneKind: { value: zone?.kind ?? -1 },
      uZone: { value: new THREE.Vector4(...(zone?.v ?? [0, 0, 0, 0])) },
      uZoneColor: { value: zoneColor },
    };
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, uniforms);
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nattribute float urban;\nvarying float vUrban;\nvarying vec2 vPlan;")
        .replace("#include <uv_vertex>", "#include <uv_vertex>\nvUrban = urban;\nvPlan = vec2( position.x, -position.z );");
      sh.fragmentShader = sh.fragmentShader
        .replace(
          "#include <common>",
          "#include <common>\nvarying float vUrban;\nvarying vec2 vPlan;\nuniform float uZoneKind;\nuniform vec4 uZone;\nuniform vec3 uZoneColor;",
        )
        .replace(
          "#include <map_fragment>",
          [
            "#ifdef USE_MAP",
            "vec4 sampledDiffuseColor = texture2D( map, vMapUv );",
            "diffuseColor.rgb *= mix( vec3( 1.0 ), sampledDiffuseColor.rgb * 1.1, vUrban );",
            "#endif",
            "float inZone = uZoneKind < -0.5 ? 0.0 : uZoneKind < 0.5",
            "  ? step( uZone.x, vPlan.x ) * step( vPlan.x, uZone.y ) * step( uZone.z, vPlan.y ) * step( vPlan.y, uZone.w )",
            "  : step( length( vPlan - uZone.xy ), uZone.z );",
            "diffuseColor.rgb = mix( diffuseColor.rgb, uZoneColor, inZone );",
          ].join("\n"),
        );
    };
    m.customProgramCacheKey = () => "terrain-urban";
    return m;
  }, [clean, preset, tex.carpet, zone]);
  useEffect(() => () => terrainMat.dispose(), [terrainMat]);

  // far towers: windowed walls (lit at dusk and night) and flat roofs, or clay in the Clean look.
  // Their windows glow a little less than the district's own, in steps, so playing the time slider
  // rebuilds these materials only a few times.
  const farWindows = Math.round(windows * 4) / 10;
  const towerMats = useMemo(
    () =>
      clean
        ? [new THREE.MeshStandardMaterial({ color: clean.clay, roughness: 0.85 }), new THREE.MeshStandardMaterial({ color: clean.clay, roughness: 0.85 })]
        : [
            new THREE.MeshStandardMaterial({ map: tex.wall, emissiveMap: tex.lit, emissive: "#ffffff", emissiveIntensity: farWindows, roughness: 0.55, metalness: 0.15 }),
            new THREE.MeshStandardMaterial({ color: preset === "night" ? "#3b3f46" : "#a9a8a3", roughness: 0.9 }),
          ],
    [clean, preset, farWindows, tex.wall, tex.lit],
  );
  useEffect(() => () => towerMats.forEach((m) => m.dispose()), [towerMats]);

  const seaMat = useRef<THREE.MeshStandardMaterial>(null);
  const cloudMat = useRef<THREE.MeshBasicMaterial>(null);
  useFrame((state, dt) => {
    // the water materials share one normal map: drifting it moves the ripples everywhere
    const ripples = seaMat.current?.normalMap;
    if (ripples) {
      ripples.offset.x += dt * 0.0006;
      ripples.offset.y += dt * 0.00035;
    }
    const m = cloudMat.current;
    if (m) {
      // fade the cloud deck out as the camera climbs towards it, so it never hides the city
      const gap = CLOUD_Y - state.camera.position.y;
      m.opacity = (preset === "night" ? 0.35 : 0.9) * Math.min(1, Math.max(0, (gap - 500) / 600));
      m.visible = m.opacity > 0.01;
    }
  });

  if (!data || !geo || !terrain) return null;
  const w = WATER[preset];
  const waterProps = (color: string, offset: number) =>
    clean
      ? { color: clean.water, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: offset }
      : {
          color,
          roughness: preset === "night" ? 0.3 : 0.2,
          metalness: 0.05,
          envMapIntensity: 0.45,
          normalMap: tex.water,
          normalScale: new THREE.Vector2(0.45, 0.45),
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: offset,
        };

  return (
    <group position={[offset[0], 0, offset[1]]}>
      <mesh geometry={terrain} material={terrainMat} receiveShadow />
      {geo.sea && (
        <mesh geometry={geo.sea} receiveShadow>
          <meshStandardMaterial ref={seaMat} {...waterProps(w.sea, -6)} />
        </mesh>
      )}
      {geo.lakes && (
        <mesh geometry={geo.lakes} receiveShadow>
          <meshStandardMaterial {...waterProps(w.lake, -6)} />
        </mesh>
      )}
      {geo.rivers && (
        <mesh geometry={geo.rivers} receiveShadow>
          <meshStandardMaterial {...waterProps(w.river, -8)} />
        </mesh>
      )}
      {geo.ribbons && (
        <mesh geometry={geo.ribbons} receiveShadow>
          <meshStandardMaterial {...waterProps(w.river, -8)} />
        </mesh>
      )}
      {towers && <mesh geometry={towers} material={towerMats} castShadow receiveShadow />}
      {!clean && (
        <mesh position={[0, CLOUD_Y, 0]} rotation-x={-Math.PI / 2} renderOrder={-1}>
          <planeGeometry args={[90000, 90000]} />
          <meshBasicMaterial
            ref={cloudMat}
            map={tex.clouds}
            color={preset === "dusk" ? "#ffd2b4" : preset === "night" ? "#4a5163" : "#ffffff"}
            transparent
            depthWrite={false}
            fog={false}
            side={THREE.DoubleSide}
          />
        </mesh>
      )}
    </group>
  );
}
