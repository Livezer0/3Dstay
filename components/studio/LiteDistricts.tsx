"use client";

import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import type { LightPreset } from "@/components/map/camera";
import { toLocal } from "@/lib/city";
import type { Area } from "@/lib/types";
import { atmosphere } from "./atmosphere";
import { windowTexture } from "./cityGeometry";
import type { CleanPalette } from "./CityStudio";
import type { Ground } from "./ground";
import { METRO_ORIGIN } from "./metro";
import { CITY_LIGHTS_GLSL } from "./Surroundings";

/**
 * A light version of a built district, for when another one (or All) is open: its real buildings as plain
 * blocks in their own wall colours, standing on a picture of the district from above.
 * Data: public/models/<slug>.lite.json (scripts/blender/lite.py) and public/geo/plan/small/<slug>.webp. The
 * sharp picture (plan/<slug>.webp) and the low houses (<slug>.houses.json) are only fetched for districts the
 * camera is near enough to, which keeps the first load small.
 */
export interface LiteDistrict {
  area: Area;
  slug: string;
  /** Degrees. */
  bounds: { south: number; west: number; north: number; east: number };
  colors: string[];
  /** [height, colour, glass, x, z, dx, dz, ...] in decimetres. */
  towers: number[][];
}

const isNums = (v: unknown): v is number[] => Array.isArray(v) && (v.length === 0 || typeof v[0] === "number");

export function parseLite(v: unknown, area: Area, slug: string): LiteDistrict | null {
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;
  if (!isNums(o.bounds) || o.bounds.length !== 4 || !Array.isArray(o.towers) || !Array.isArray(o.colors)) return null;
  const [south, west, north, east] = o.bounds;
  return {
    area,
    slug,
    bounds: { south, west, north, east },
    colors: o.colors.filter((c): c is string => typeof c === "string"),
    towers: o.towers.filter(isNums),
  };
}

const HOUSES_M = 4200; // low houses are only drawn when the camera is this near to the district
const HOUSES_FETCH_M = 7000; // and fetched some way before that
const SMALL_PX = 512; // width of the small picture

/** The low houses of a district: x, z, length, width, angle (0.01 rad), height, ... in decimetres. */
async function fetchHouses(slug: string): Promise<number[]> {
  const res = await fetch(`/models/${slug}.houses.json`);
  const v = res.ok ? ((await res.json()) as unknown) : null;
  return isNums(v) ? v : [];
}

/** The picture of a district from above: the small one, and once `sharp` the full one in its place. */
function usePlan(slug: string, sharp: boolean): THREE.Texture | null {
  const [plan, setPlan] = useState<THREE.Texture | null>(null);
  useEffect(() => {
    let cancelled = false;
    new THREE.TextureLoader()
      .loadAsync(`/geo/plan/${sharp ? "" : "small/"}${slug}.webp`)
      .then((t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 8;
        if (cancelled) t.dispose();
        else setPlan(t);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [slug, sharp]);
  // the small picture stays until the sharp one takes over
  useEffect(() => () => plan?.dispose(), [plan]);
  return plan;
}

export default function LiteDistricts({ districts, ground, center, preset, clean, windows, hidden }: {
  districts: LiteDistrict[];
  ground: Ground;
  center: { lat: number; lng: number };
  preset: LightPreset;
  clean: CleanPalette | null;
  windows: number;
  /** Leaves out buildings of a light district that stand inside the open one (their edges overlap). */
  hidden: ((x: number, z: number) => boolean) | null;
}) {
  const offset = useMemo(() => toLocal(center, METRO_ORIGIN.lat, METRO_ORIGIN.lng), [center]);
  const tex = useMemo(() => ({ wall: windowTexture(false), lit: windowTexture(true) }), []);
  useEffect(
    () => () => {
      tex.wall.dispose();
      tex.lit.dispose();
    },
    [tex],
  );
  const glow = Math.round(windows * 4) / 4.5;
  const mats = useMemo(() => {
    if (clean) {
      const clay = new THREE.MeshStandardMaterial({ color: clean.clay, roughness: 0.85 });
      return { wall: clay, glass: clay };
    }
    const base = { vertexColors: true, map: tex.wall, emissiveMap: tex.lit, emissive: "#ffffff", emissiveIntensity: glow };
    return {
      wall: litUnevenly(new THREE.MeshStandardMaterial({ ...base, roughness: 0.75 })),
      glass: litUnevenly(new THREE.MeshStandardMaterial({ ...base, roughness: 0.22, metalness: 0.35 })),
    };
  }, [clean, tex, glow]);
  useEffect(
    () => () => {
      mats.wall.dispose();
      mats.glass.dispose();
    },
    [mats],
  );
  // Where two districts overlap, the first in the list draws the buildings.
  const taken = useMemo(() => {
    const boxes = districts.map((d) => boxOf(d.bounds));
    return boxes.map((_, i) => {
      const before = boxes.slice(0, i).filter((b) => overlaps(b, boxes[i]));
      return before.length ? (x: number, z: number) => Boolean(hidden?.(x, z)) || before.some((b) => x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1) : hidden;
    });
  }, [districts, hidden]);
  return (
    <group position={[offset[0], 0, offset[1]]}>
      {districts.map((d, i) => (
        <One key={d.slug} d={d} land={ground} order={i} mats={mats} preset={preset} clean={clean} hidden={taken[i]} />
      ))}
    </group>
  );
}

interface Box {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

/** A district's rectangle in metres from the metro origin. */
function boxOf(b: LiteDistrict["bounds"]): Box {
  const [x0, z1] = toLocal(METRO_ORIGIN, b.south, b.west);
  const [x1, z0] = toLocal(METRO_ORIGIN, b.north, b.east);
  return { x0, x1, z0, z1 };
}

const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.z0 < b.z1 && b.z0 < a.z1;

function One({ d, land, order, mats, preset, clean, hidden }: { d: LiteDistrict; land: Ground; order: number; mats: { wall: THREE.Material; glass: THREE.Material }; preset: LightPreset; clean: CleanPalette | null; hidden: ((x: number, z: number) => boolean) | null }) {
  const box = useMemo(() => boxOf(d.bounds), [d.bounds]);

  const [sharp, setSharp] = useState(false);
  const plan = usePlan(d.slug, sharp);
  const [wantHouses, setWantHouses] = useState(false);
  const [low, setLow] = useState<number[]>([]);
  useEffect(() => {
    if (!wantHouses) return;
    let cancelled = false;
    fetchHouses(d.slug)
      .then((h) => !cancelled && setLow(h))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [d.slug, wantHouses]);

  const towers = useMemo(() => towerGeometry(d, land, hidden), [d, land, hidden]);
  useEffect(
    () => () => {
      towers.wall?.dispose();
      towers.glass?.dispose();
      towers.roof?.dispose();
    },
    [towers],
  );

  // Ground, roofs and houses all take their colour from the picture, looked up by position.
  const pic = useMemo(() => {
    const make = (house: boolean) => {
      const tint = preset === "night" ? "#59616f" : preset === "dusk" ? "#f3dfd0" : "#ffffff";
      const m = new THREE.MeshStandardMaterial({ color: clean ? (house ? clean.low : clean.ground) : plan ? tint : "#8e8d86", roughness: 0.95 });
      // grounds of overlapping districts lie on top of each other: the first one wins, without flicker
      if (!house) Object.assign(m, { polygonOffset: true, polygonOffsetFactor: order, polygonOffsetUnits: order * 4 });
      if (clean || !plan) return m;
      m.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, { uPlan: { value: plan }, uBox: { value: new THREE.Vector4(box.x0, box.x1, box.z0, box.z1) }, uNight: atmosphere.uNight, uNoise: atmosphere.uNoise });
        sh.vertexShader = sh.vertexShader
          .replace("#include <common>", "#include <common>\nattribute float roof;\nvarying vec3 vAt;\nvarying vec3 vSeed;")
          .replace(
            "#include <begin_vertex>",
            `#include <begin_vertex>
            #ifdef USE_INSTANCING
              vAt = ( instanceMatrix * vec4( transformed, 1.0 ) ).xyz;
              vAt.y = transformed.y * length( instanceMatrix[ 1 ].xyz ) - 1.0; // over the street
              vSeed = vec3( instanceMatrix[ 3 ].xz, step( 0.5, normal.y ) );
            #else
              vAt = vec3( transformed.x, roof, transformed.z );
              vSeed = vec3( 0.0, 0.0, 1.0 );
            #endif`,
          );
        sh.fragmentShader = sh.fragmentShader
          .replace("#include <common>", `#include <common>\nvarying vec3 vAt;\nvarying vec3 vSeed;\nuniform sampler2D uPlan;\nuniform vec4 uBox;\n${CITY_LIGHTS_GLSL}`)
          .replace(
            "#include <color_fragment>",
            `#include <color_fragment>
            vec2 planUv = vec2( ( vAt.x - uBox.x ) / ( uBox.y - uBox.x ), 1.0 - ( vAt.z - uBox.z ) / ( uBox.w - uBox.z ) );
            vec3 fromPlan = texture2D( uPlan, planUv ).rgb;
            float h = fract( sin( dot( vSeed.xy, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
            vec3 wall = mix( vec3( 0.46, 0.44, 0.4 ), vec3( 0.66, 0.62, 0.55 ), h );
            wall = mix( wall, vec3( 0.55, 0.47, 0.33 ), step( 0.86, h ) ) * mix( 0.7, 1.0, smoothstep( 0.0, 5.0, vAt.y ) );
            diffuseColor.rgb *= mix( wall, fromPlan * mix( 0.72, 1.0, texture2D( uNoise, vAt.xz / 70.0 ).r ), vSeed.z );`,
          )
          .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += cityLights( vAt.xz, length( vViewPosition ) ) * step( vAt.y, 0.5 );");
      };
      m.customProgramCacheKey = () => "plan-picture";
      return m;
    };
    return { ground: make(false), house: make(true) };
  }, [plan, box, clean, preset, order]);
  useEffect(
    () => () => {
      pic.ground.dispose();
      pic.house.dispose();
    },
    [pic],
  );

  const ground = useMemo(() => {
    const g = new THREE.PlaneGeometry(box.x1 - box.x0, box.z1 - box.z0);
    g.rotateX(-Math.PI / 2);
    g.translate((box.x0 + box.x1) / 2, -0.5, (box.z0 + box.z1) / 2);
    const laid = land.drape(g);
    g.dispose();
    return laid;
  }, [box, land]);
  useEffect(() => () => ground.dispose(), [ground]);

  const houses = useRef<THREE.InstancedMesh>(null);
  const geo = useMemo(() => {
    const g = new THREE.BoxGeometry(1, 1, 1);
    g.translate(0, 0.5, 0);
    // no floor: drop the -y face (third of the box's six groups of six indices is +y, fourth is -y)
    const idx = Array.from(g.index?.array ?? []);
    idx.splice(18, 6);
    g.setIndex(idx);
    g.clearGroups();
    return g;
  }, []);
  useEffect(() => () => geo.dispose(), [geo]);
  const count = low.length / 6;
  useEffect(() => {
    const mesh = houses.current;
    if (!mesh) return;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    let n = 0;
    for (let i = 0; i + 5 < low.length; i += 6) {
      const x = low[i] / 10, z = low[i + 1] / 10;
      if (hidden?.(x, z)) continue;
      q.setFromAxisAngle(up, -low[i + 4] / 100);
      mesh.setMatrixAt(n++, m.compose(p.set(x, land.height(x, z) - 1, z), q, s.set(low[i + 2] / 10, low[i + 5] / 10 + 1, low[i + 3] / 10)));
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [low, hidden, land]);

  const root = useRef<THREE.Group>(null);
  const at = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera, gl }) => {
    if (!houses.current || !root.current) return;
    root.current.worldToLocal(at.copy(camera.position));
    const away = Math.hypot(Math.max(box.x0 - at.x, at.x - box.x1, 0), Math.max(box.z0 - at.z, at.z - box.z1, 0), at.y);
    houses.current.visible = away < HOUSES_M;
    if (!wantHouses && away < HOUSES_FETCH_M) setWantHouses(true);
    // the sharp picture as soon as the small one would be stretched on this screen
    if (!sharp && camera instanceof THREE.PerspectiveCamera) {
      const across = (Math.max(box.x1 - box.x0, box.z1 - box.z0) * camera.projectionMatrix.elements[5] * gl.domElement.height) / (2 * Math.max(1, away));
      if (across > SMALL_PX) setSharp(true);
    }
  });

  return (
    <group ref={root}>
      <mesh geometry={ground} material={pic.ground} receiveShadow raycast={() => null} />
      {towers.wall && <mesh geometry={towers.wall} material={mats.wall} castShadow receiveShadow raycast={() => null} />}
      {towers.glass && <mesh geometry={towers.glass} material={mats.glass} castShadow receiveShadow raycast={() => null} />}
      {towers.roof && <mesh geometry={towers.roof} material={clean ? mats.wall : pic.ground} castShadow receiveShadow raycast={() => null} />}
      <instancedMesh ref={houses} args={[geo, undefined, Math.max(1, count)]} material={pic.house} receiveShadow raycast={() => null} />
    </group>
  );
}

/** At night some floors are dark and some buildings busier than others, instead of one even glow. */
function litUnevenly(m: THREE.MeshStandardMaterial) {
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vAt;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvAt = transformed;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vAt;\nfloat litHash( vec3 p ) { return fract( sin( dot( p, vec3( 12.9898, 78.233, 37.719 ) ) ) * 43758.5453 ); }")
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        float busy = litHash( vec3( floor( vAt.xz / 55.0 ), 1.0 ) );
        float lit = step( 0.5, litHash( floor( vAt / vec3( 7.0, 6.4, 7.0 ) ) ) );
        totalEmissiveRadiance *= mix( lit * 1.3, 1.1, smoothstep( 1500.0, 5000.0, length( vViewPosition ) ) ) * mix( 0.22, 1.0, busy * busy );`,
      );
  };
  m.customProgramCacheKey = () => "lite-tower";
  return m;
}

function towerGeometry(d: LiteDistrict, land: Ground, hidden: ((x: number, z: number) => boolean) | null) {
  const parts = { wall: { pos: [] as number[], uv: [] as number[], col: [] as number[] }, glass: { pos: [] as number[], uv: [] as number[], col: [] as number[] } };
  const roof: number[] = [];
  // the window texture is a light wall with grey-blue panes: scale so that the wall gets the listed colour
  const colors = d.colors.map((c) => new THREE.Color(c).multiplyScalar(1.35));
  for (const t of d.towers) {
    const h = t[0] / 10;
    const pts: THREE.Vector2[] = [];
    let x = 0, z = 0;
    for (let i = 3; i + 1 < t.length; i += 2) {
      x += t[i] / 10;
      z += t[i + 1] / 10;
      pts.push(new THREE.Vector2(x, z));
    }
    if (pts.length < 3 || hidden?.(pts[0].x, pts[0].y)) continue;
    if (THREE.ShapeUtils.isClockWise(pts)) pts.reverse();
    const p = t[2] ? parts.glass : parts.wall;
    const c = colors[t[1]] ?? colors[0];
    const [cx, cz] = pts.reduce(([a, b], q) => [a + q.x / pts.length, b + q.y / pts.length], [0, 0]);
    const foot = land.height(cx, cz), low = foot - 3, top = foot + h; // walls go into the slope
    let run = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[(i + 1) % pts.length], b = pts[i]; // (x, z) counter-clockwise is clockwise from above
      const len = a.distanceTo(b);
      p.pos.push(a.x, low, a.y, b.x, low, b.y, b.x, top, b.y, a.x, low, a.y, b.x, top, b.y, a.x, top, a.y);
      p.uv.push(run, -3, run + len, -3, run + len, h, run, -3, run + len, h, run, h);
      for (let k = 0; k < 6; k++) p.col.push(c.r, c.g, c.b);
      run += len;
    }
    try {
      for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(pts, [])) for (const q of [i, k, j]) roof.push(pts[q].x, top, pts[q].y);
    } catch {
      continue; // a footprint that crosses itself: walls only
    }
  }
  const build = (pos: number[], uv?: number[], col?: number[]) => {
    if (!pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    if (uv) g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    if (col) g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    return g;
  };
  const tops = build(roof);
  tops?.setAttribute("roof", new THREE.Float32BufferAttribute(new Array<number>(roof.length / 3).fill(10), 1)); // tells roofs from the ground, which has the same picture
  return { wall: build(parts.wall.pos, parts.wall.uv, parts.wall.col), glass: build(parts.glass.pos, parts.glass.uv, parts.glass.col), roof: tops };
}
