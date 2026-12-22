"use client";

import { useEffect, useMemo, useState } from "react";
import * as THREE from "three";
import type { LightPreset } from "@/components/map/camera";
import { toLocal } from "@/lib/city";
import { atmosphere } from "./atmosphere";
import { windowTexture } from "./cityGeometry";
import type { CleanPalette } from "./CityStudio";
import type { Ground } from "./ground";
import {
  BED,
  cityCarpetTexture,
  isSurroundingsData,
  ribbonGeometry,
  terrainGeometries,
  tiles,
  towersGeometry,
  waterGeometry,
  type SurroundingsData,
} from "./surroundingsGeometry";
import { makeWater, type WaterKind } from "./surfaces";

/** Ground covered by something else: the open district's own streets, or a light district's picture. */
export type Zone =
  | { kind: "box"; south: number; west: number; north: number; east: number }
  | { kind: "circle"; lat: number; lng: number; radius: number };

interface Props {
  ground: Ground;
  center: { lat: number; lng: number };
  preset: LightPreset;
  clean: CleanPalette | null;
  /** The district (or OSM city) that is open: plain ground there, and nothing of the surroundings on it. */
  main: Zone | null;
  /** Light districts around it: they bring their own ground and buildings. */
  others: Zone[];
  windows: number;
  onReady?: (data: SurroundingsData | null) => void;
}

const URL = "/geo/metro-manila.json";
const UNDER = 0.8; // how far the land lies under the district models' own ground
const WATER_M = 25; // smaller pieces of a river's surface follow the ground at their corners only
const PICTURE = "/geo/metro-manila.webp"; // satellite view, 36 x 36 km round the origin
const PICTURE_HALF = 18000;

const TINT: Record<LightPreset, string> = { day: "#ffffff", dusk: "#f3dfd0", night: "#59616f" };

/**
 * Reads the haze, position and colour of a pixel from inside its triangle. The land is seen almost edge-on
 * at the horizon, where the default (the pixel's centre, often outside the triangle) gives stray bright dots.
 */
const insideOnly = (shader: string) =>
  shader
    .replace("#include <fog_pars_vertex>", THREE.ShaderChunk.fog_pars_vertex)
    .replace("#include <fog_pars_fragment>", THREE.ShaderChunk.fog_pars_fragment)
    .replace(/^(\s*)varying /gm, "$1centroid varying ");

/**
 * Metro Manila around the district: Manila Bay, Laguna de Bay, the Pasig and other rivers, real hills and
 * mountains on the horizon, the skyline between the districts, and the land itself in a satellite picture. Data:
 * public/geo/metro-manila.json and .webp, baked by the scripts in scripts/surroundings.
 */
export default function Surroundings({ ground, center, preset, clean, main, others, windows, onReady }: Props) {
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
  useEffect(() => onReady?.(data), [data, onReady]);

  const offset = useMemo(() => (data ? toLocal(center, data.origin.lat, data.origin.lng) : ([0, 0] as const)), [center, data]);

  // Metro Manila's ground and the land round it; the bay at 0 m, rivers and lakes at their own level.
  const land = useMemo(() => (data ? ground.withLand(data.terrain) : null), [data, ground]);
  const geo = useMemo(() => {
    if (!data || !land) return null;
    const lay = (g: THREE.BufferGeometry | null) => {
      if (!g) return [];
      const laid = land.drape(g, { small: WATER_M });
      g.dispose();
      return tiles(laid, 14000);
    };
    return {
      sea: lay(waterGeometry(data.sea, -0.3)),
      lakes: lay(waterGeometry(data.lakes, -0.25)),
      rivers: lay(waterGeometry(data.rivers, -0.2)),
      ribbons: lay(ribbonGeometry(data.riverLines, -0.2)),
    };
  }, [data, land]);

  // The zones, in metres from the data origin (x, north).
  const zones = useMemo(() => {
    if (!data) return null;
    const mainShape = main ? zoneShape(main, data.origin) : null;
    return { main: mainShape, others: others.map((o) => zoneShape(o, data.origin)) };
  }, [data, main, others]);

  // The land lies just under the open district's own streets (which follow the same ground), and well below
  // a light district's picture and the open sea. A plain OpenStreetMap city (a circle) is flat: so is the
  // land under it.
  const terrain = useMemo(() => {
    if (!data || !zones || !land) return null;
    const flat = zones.main?.kind === 1 ? zones.main : null;
    const base = flat ? land.height(flat.v[0], -flat.v[1]) : 0;
    const height = (x: number, n: number) => {
      const h = land.height(x, -n);
      return flat ? THREE.MathUtils.lerp(base, h, THREE.MathUtils.smoothstep(flat.dist(x, n), 60, 1500)) : h;
    };
    return terrainGeometries(data.terrain, land, height, (x, n, level) => {
      if (zones.main?.test(x, n)) return UNDER;
      if (zones.others.some((z) => z.test(x, n))) return 12;
      // Only open water is exactly level this far to all sides.
      const R = 160;
      return height(x - R, n) === level && height(x + R, n) === level && height(x, n - R) === level && height(x, n + R) === level ? BED : UNDER;
    });
  }, [data, zones, land]);
  useEffect(() => () => terrain?.forEach((g) => g.dispose()), [terrain]);

  const towers = useMemo(() => (data && zones ? towersGeometry(data.towers, ground, (x, n) => Boolean(zones.main?.test(x, n)) || zones.others.some((z) => z.test(x, n))) : null), [data, zones, ground]);

  useEffect(
    () => () => {
      if (geo) for (const g of Object.values(geo).flat()) g.dispose();
    },
    [geo],
  );
  useEffect(() => () => towers?.dispose(), [towers]);

  const tex = useMemo(
    () => ({ carpet: cityCarpetTexture(), wall: windowTexture(false), lit: windowTexture(true) }),
    [],
  );
  useEffect(
    () => () => {
      for (const t of Object.values(tex)) t.dispose();
    },
    [tex],
  );

  const [picture, setPicture] = useState<THREE.Texture | null>(null);
  useEffect(() => {
    let cancelled = false;
    let loaded: THREE.Texture | null = null;
    new THREE.TextureLoader()
      .loadAsync(PICTURE)
      .then((t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 8;
        loaded = t;
        if (cancelled) t.dispose();
        else setPicture(t);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      loaded?.dispose();
    };
  }, []);

  // Terrain: the satellite picture, sharpened near by with roofs and streets where the land is urban;
  // land-cover colours beyond the picture's edge. At night the streets light up.
  const terrainMat = useMemo(() => {
    const m = clean
      ? new THREE.MeshStandardMaterial({ color: clean.ground, roughness: 1 })
      : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, map: tex.carpet, color: TINT[preset] });
    // Inside the zone the model or the OSM city draws the real streets and buildings: plain ground there.
    const zoneColor = new THREE.Color(clean ? clean.ground : "#8e8d86");
    if (!clean) zoneColor.multiply(new THREE.Color(TINT[preset]));
    const zone = zones?.main ?? null;
    const uniforms = {
      uZoneKind: { value: zone?.kind ?? -1 },
      uZone: { value: new THREE.Vector4(...(zone?.v ?? [0, 0, 0, 0])) },
      uZoneColor: { value: zoneColor },
      uPicture: { value: picture },
      uHasPicture: { value: picture ? 1 : 0 },
      uNoise: atmosphere.uNoise,
      uNight: atmosphere.uNight,
    };
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, uniforms);
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nattribute float urban;\nvarying float vUrban;\nvarying vec2 vPlan;")
        .replace("#include <uv_vertex>", "#include <uv_vertex>\nvUrban = urban;\nvPlan = vec2( position.x, -position.z );");
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", `#include <common>\nvarying float vUrban;\nvarying vec2 vPlan;\nuniform float uZoneKind;\nuniform vec4 uZone;\nuniform vec3 uZoneColor;\nuniform sampler2D uPicture;\nuniform float uHasPicture;\n${CITY_LIGHTS_GLSL}`)
        .replace(
          "#include <map_fragment>",
          `#ifdef USE_MAP
          vec3 roofs = texture2D( map, vMapUv ).rgb;
          vec2 picUv = vPlan / ${(PICTURE_HALF * 2).toFixed(1)} + 0.5;
          vec3 pic = texture2D( uPicture, picUv ).rgb;
          float inPic = uHasPicture * smoothstep( 0.0, 0.03, min( min( picUv.x, 1.0 - picUv.x ), min( picUv.y, 1.0 - picUv.y ) ) );
          float green = smoothstep( 0.0, 0.03, pic.g - max( pic.r, pic.b ) );
          // the picture's pixels are 14 m wide: near the camera, roofs and streets give it detail
          float away = length( vViewPosition );
          float close = 1.0 - smoothstep( 500.0, 3500.0, away );
          // the picture is newer than the map: dark water where the map has land gets the bay's colour
          float open_ = ( 1.0 - smoothstep( 0.012, 0.04, dot( pic, vec3( 0.333 ) ) ) ) * step( pic.r, pic.b + 0.004 );
          pic = mix( pic, vec3( 0.045, 0.125, 0.18 ), open_ );
          pic = pow( pic, vec3( 0.82 ) ) * 1.18; // lift the picture to the brightness of the model's own ground
          float built = vUrban * ( 1.0 - green ) * ( 1.0 - open_ );
          vec3 detail = mix( vec3( 1.0 ), roofs / 0.36, built * mix( 0.45, 1.0, 1.0 - smoothstep( 1500.0, 9000.0, away ) ) );
          detail *= mix( 1.0, mix( 0.75, 1.25, texture2D( uNoise, vPlan / 60.0 ).g ), close );
          vec3 plain = diffuseColor.rgb * mix( vec3( 1.0 ), roofs * 1.1, vUrban );
          diffuseColor.rgb = mix( plain, pic * detail * ( TINT_ ), inPic );
          #endif
          float inZone = uZoneKind < -0.5 ? 0.0 : uZoneKind < 0.5
            ? step( uZone.x, vPlan.x ) * step( vPlan.x, uZone.y ) * step( uZone.z, vPlan.y ) * step( vPlan.y, uZone.w )
            : step( length( vPlan - uZone.xy ), uZone.z );
          diffuseColor.rgb = mix( diffuseColor.rgb, uZoneColor, inZone );`.replace("TINT_", "diffuse"),
        )
        .replace(
          "#include <emissivemap_fragment>",
          `#include <emissivemap_fragment>
          #ifdef USE_MAP
          totalEmissiveRadiance += cityLights( vPlan, length( vViewPosition ) ) * vUrban * ( 1.0 - inZone ) * ( 1.0 - green * inPic );
          #endif`,
        );
      sh.vertexShader = insideOnly(sh.vertexShader);
      sh.fragmentShader = insideOnly(sh.fragmentShader);
    };
    m.customProgramCacheKey = () => "terrain-picture";
    return m;
  }, [clean, preset, tex.carpet, zones, picture]);
  useEffect(() => () => terrainMat.dispose(), [terrainMat]);

  // One material per kind of water, shared by its meshes.
  const waterMats = useMemo(() => {
    const make = (kind: WaterKind, units: number) => {
      const m = new THREE.MeshStandardMaterial({ color: clean?.water ?? "#ffffff", roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: units });
      if (!clean) makeWater(m, kind);
      return m;
    };
    return { sea: make("sea", -6), lake: make("lake", -6), river: make("river", -8) };
  }, [clean]);
  useEffect(() => () => Object.values(waterMats).forEach((m) => m.dispose()), [waterMats]);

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

  if (!data || !geo || !terrain) return null;
  return (
    <group position={[offset[0], 0, offset[1]]}>
      {terrain.map((g, i) => (
        <mesh key={i} geometry={g} material={terrainMat} receiveShadow />
      ))}
      {([["sea", waterMats.sea], ["lakes", waterMats.lake], ["rivers", waterMats.river], ["ribbons", waterMats.river]] as const).map(([kind, material]) =>
        geo[kind].map((g, i) => <mesh key={`${kind}${i}`} geometry={g} material={material} receiveShadow />),
      )}
      {towers && <mesh geometry={towers} material={towerMats} castShadow receiveShadow />}
    </group>
  );
}

export interface ZoneShape {
  kind: 0 | 1;
  v: [number, number, number, number];
  test: (x: number, n: number) => boolean;
  /** Metres outside the zone. */
  dist: (x: number, n: number) => number;
}

export function zoneShape(zone: Zone, origin: { lat: number; lng: number }): ZoneShape {
  const mLng = 111_320 * Math.cos((origin.lat * Math.PI) / 180);
  if (zone.kind === "box") {
    const v: ZoneShape["v"] = [(zone.west - origin.lng) * mLng, (zone.east - origin.lng) * mLng, (zone.south - origin.lat) * 110_540, (zone.north - origin.lat) * 110_540];
    return {
      kind: 0,
      v,
      test: (x, n) => x > v[0] && x < v[1] && n > v[2] && n < v[3],
      dist: (x, n) => Math.hypot(Math.max(v[0] - x, x - v[1], 0), Math.max(v[2] - n, n - v[3], 0)),
    };
  }
  const v: ZoneShape["v"] = [(zone.lng - origin.lng) * mLng, (zone.lat - origin.lat) * 110_540, zone.radius, 0];
  return {
    kind: 1,
    v,
    test: (x, n) => Math.hypot(x - v[0], n - v[1]) < v[2],
    dist: (x, n) => Math.max(0, Math.hypot(x - v[0], n - v[1]) - v[2]),
  };
}

/** Street lamps and lit doorways seen from the air: warm points along a street grid, with darker quarters. */
export const CITY_LIGHTS_GLSL = /* glsl */ `
uniform float uNight;
uniform sampler2D uNoise;
float lampHash( vec2 p ) {
  vec3 q = fract( vec3( p.xyx ) * 0.1031 );
  q += dot( q, q.yzx + 33.33 );
  return fract( ( q.x + q.y ) * q.z );
}
vec3 cityLights( vec2 p, float dist ) {
  if ( uNight < 0.02 ) return vec3( 0.0 );
  vec3 sum = vec3( 0.0 );
  vec2 cell = floor( p / 26.0 );
  vec2 f = fract( p / 26.0 ) - 0.5;
  float h = lampHash( cell );
  vec2 off = vec2( h, fract( h * 57.3 ) ) * 0.6 - 0.3;
  float d = length( f - off ) * 26.0;
  float size = 2.2 + dist * 0.0011; // never smaller than about a pixel
  float lamp = exp( - d * d / ( size * size ) ) * step( 0.62, h ) * 6.0 / ( 1.0 + dist * 0.0006 );
  vec3 tint = fract( h * 13.7 ) > 0.75 ? vec3( 0.85, 0.92, 1.0 ) : vec3( 1.0, 0.66, 0.32 );
  // bright districts and dark quarters
  float quarter = smoothstep( 0.3, 0.75, texture2D( uNoise, p / 5200.0 ).r );
  sum = tint * ( lamp * 0.45 * mix( 0.4, 1.2, quarter ) + 0.02 + 0.045 * quarter );
  return sum * uNight;
}`;
