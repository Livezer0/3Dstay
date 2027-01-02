"use client";

import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import type { LightPreset } from "@/components/map/camera";
import { toLocal } from "@/lib/city";
import type { Area } from "@/lib/types";
import { atmosphere } from "./atmosphere";
import { farFacade, ownOf } from "./farTower";
import type { Ground } from "./ground";
import { flatHouse, gableHouse, houseMaterial, isPitched } from "./houses";
import { METRO_ORIGIN } from "./metro";
import { roofColour } from "./roofColours";
import { CITY_LIGHTS_GLSL } from "./Surroundings";
import Trees from "./Trees";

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

const HOUSES_M = 6000; // low houses are only drawn when the camera is this near to the district
const HOUSES_FETCH_M = 7000; // and fetched some way before that
const TREES_M = 2600; // trees are only fetched and drawn when they are this near
const TREES_WAIT_MS = 4000;
const SMALL_PX = 512; // width of the small picture

/** The low houses of a district: x, z, length, width, angle (0.01 rad), height, ... in decimetres. */
async function fetchHouses(slug: string): Promise<number[]> {
  const res = await fetch(`/models/${slug}.houses.json`);
  const v = res.ok ? ((await res.json()) as unknown) : null;
  return isNums(v) ? v : [];
}

/** The trees of a district, as in <slug>.scene.json (see Trees). */
async function fetchTrees(slug: string): Promise<number[]> {
  const res = await fetch(`/models/${slug}.scene.json`);
  const v = res.ok ? ((await res.json()) as { trees?: unknown }) : null;
  return isNums(v?.trees) ? v.trees : [];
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

export default function LiteDistricts({ districts, ground, center, preset, windows, hidden }: {
  districts: LiteDistrict[];
  ground: Ground;
  center: { lat: number; lng: number };
  preset: LightPreset;
  windows: number;
  /** Leaves out buildings of a light district that stand inside the open one (their edges overlap). */
  hidden: ((x: number, z: number) => boolean) | null;
}) {
  const offset = useMemo(() => toLocal(center, METRO_ORIGIN.lat, METRO_ORIGIN.lng), [center]);
  const glow = Math.round(windows * 4) / 4.5;
  const mats = useMemo(() => {
    const make = (glass: boolean) => farFacade(new THREE.MeshStandardMaterial({ vertexColors: true, emissive: "#ffffff", emissiveIntensity: glow }), glass);
    return { wall: make(false), glass: make(true) };
  }, [glow]);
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
        <One key={d.slug} d={d} land={ground} order={i} mats={mats} preset={preset} hidden={taken[i]} />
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

function One({ d, land, order, mats, preset, hidden }: { d: LiteDistrict; land: Ground; order: number; mats: { wall: THREE.Material; glass: THREE.Material }; preset: LightPreset; hidden: ((x: number, z: number) => boolean) | null }) {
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

  // Ground and tower roofs take their colour from the picture, looked up by position.
  const pic = useMemo(() => {
    // towards evening the light itself is warm already: a picture tinted as well turned the city brown
    const tint = preset === "night" ? "#59616f" : preset === "dusk" ? "#e6e7ea" : "#ffffff";
    const m = new THREE.MeshStandardMaterial({ color: plan ? tint : "#8e8d86", roughness: 0.95 });
    // grounds of overlapping districts lie on top of each other: the first one wins, without flicker
    Object.assign(m, { polygonOffset: true, polygonOffsetFactor: order, polygonOffsetUnits: order * 4 });
    if (!plan) return m;
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, { uPlan: { value: plan }, uBox: { value: new THREE.Vector4(box.x0, box.x1, box.z0, box.z1) }, uNight: atmosphere.uNight, uNoise: atmosphere.uNoise });
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nattribute float roof;\nvarying vec3 vAt;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvAt = vec3( transformed.x, roof, transformed.z );");
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", `#include <common>\nvarying vec3 vAt;\nuniform sampler2D uPlan;\nuniform vec4 uBox;\n${CITY_LIGHTS_GLSL}`)
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
          vec2 planUv = vec2( ( vAt.x - uBox.x ) / ( uBox.y - uBox.x ), 1.0 - ( vAt.z - uBox.z ) / ( uBox.w - uBox.z ) );
          vec3 fromPlan = texture2D( uPlan, planUv ).rgb;
          // the picture's paper is beige; streets and yards between the houses are a darker, neutral grey
          float grey = dot( fromPlan, vec3( 0.3, 0.5, 0.2 ) );
          fromPlan = mix( vec3( grey ) * vec3( 0.97, 1.0, 1.03 ), fromPlan, 0.62 ) * mix( 0.62, 1.0, step( 0.5, vAt.y ) );
          diffuseColor.rgb *= fromPlan * mix( 0.72, 1.0, texture2D( uNoise, vAt.xz / 70.0 ).r ) * mix( 0.8, 1.15, texture2D( uNoise, vAt.xz / 11.0 ).g );`,
        )
        .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += cityLights( vAt.xz, length( vViewPosition ) ) * step( vAt.y, 0.5 );");
    };
    m.customProgramCacheKey = () => "plan-picture";
    return m;
  }, [plan, box, preset, order]);
  useEffect(() => () => pic.dispose(), [pic]);

  const ground = useMemo(() => {
    const g = new THREE.PlaneGeometry(box.x1 - box.x0, box.z1 - box.z0);
    g.rotateX(-Math.PI / 2);
    g.translate((box.x0 + box.x1) / 2, -0.5, (box.z0 + box.z1) / 2);
    const laid = land.drape(g);
    g.dispose();
    return laid;
  }, [box, land]);
  useEffect(() => () => ground.dispose(), [ground]);

  // The low houses in the roof colours and shapes that the houses round the open district have.
  const houses = useMemo(() => {
    if (!low.length) return null;
    const material = houseMaterial();
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), c = new THREE.Color();
    const kinds: number[][] = [[], []];
    for (let i = 0; i + 5 < low.length; i += 6) if (!hidden?.(low[i] / 10, low[i + 1] / 10)) kinds[isPitched(i / 6, low[i + 3] / 10, low[i + 5] / 10) ? 1 : 0].push(i);
    const group = new THREE.Group();
    [flatHouse(), gableHouse()].forEach((geo, kind) => {
      const mesh = new THREE.InstancedMesh(geo, material, Math.max(1, kinds[kind].length));
      kinds[kind].forEach((i, n) => {
        const x = low[i] / 10, z = low[i + 1] / 10, own = ownOf(x, z);
        q.setFromAxisAngle(up, -low[i + 4] / 100);
        mesh.setMatrixAt(n, m.compose(p.set(x, land.height(x, z) - 1.6, z), q, s.set(low[i + 2] / 10, low[i + 5] / 10 + 1.6, low[i + 3] / 10)));
        mesh.setColorAt(n, c.copy(roofColour(own)).multiplyScalar(0.7 + ((own * 57.3) % 1) * 0.45));
      });
      mesh.count = kinds[kind].length;
      mesh.receiveShadow = true;
      mesh.raycast = () => {};
      mesh.computeBoundingSphere();
      group.add(mesh);
    });
    return { group, material };
  }, [low, hidden, land]);
  useEffect(
    () => () => {
      houses?.material.dispose();
      houses?.group.children.forEach((c) => {
        const mesh = c as THREE.InstancedMesh;
        mesh.geometry.dispose();
        mesh.dispose();
      });
    },
    [houses],
  );

  const [wantTrees, setWantTrees] = useState(false);
  const [trees, setTrees] = useState<number[]>([]);
  useEffect(() => {
    if (!wantTrees) return;
    let cancelled = false;
    // after the open district, which the visitor is waiting for
    const wait = setTimeout(() => {
      fetchTrees(d.slug)
        .then((t) => !cancelled && setTrees(t))
        .catch(() => undefined);
    }, TREES_WAIT_MS);
    return () => {
      cancelled = true;
      clearTimeout(wait);
    };
  }, [d.slug, wantTrees]);
  const shownTrees = useMemo(() => {
    if (!hidden) return trees;
    const out: number[] = [];
    for (let i = 0; i + 4 < trees.length; i += 5) if (!hidden(trees[i] / 10, trees[i + 1] / 10)) out.push(trees[i], trees[i + 1], trees[i + 2], trees[i + 3], trees[i + 4]);
    return out;
  }, [trees, hidden]);

  const root = useRef<THREE.Group>(null);
  const houseGroup = useRef<THREE.Group>(null);
  const at = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera, gl }) => {
    if (!root.current) return;
    root.current.worldToLocal(at.copy(camera.position));
    const away = Math.hypot(Math.max(box.x0 - at.x, at.x - box.x1, 0), Math.max(box.z0 - at.z, at.z - box.z1, 0), at.y);
    if (houseGroup.current) houseGroup.current.visible = away < HOUSES_M;
    if (!wantTrees && away < TREES_M) setWantTrees(true);
    if (!wantHouses && away < HOUSES_FETCH_M) setWantHouses(true);
    // the sharp picture as soon as the small one would be stretched on this screen
    if (!sharp && camera instanceof THREE.PerspectiveCamera) {
      const across = (Math.max(box.x1 - box.x0, box.z1 - box.z0) * camera.projectionMatrix.elements[5] * gl.domElement.height) / (2 * Math.max(1, away));
      if (across > SMALL_PX) setSharp(true);
    }
  });

  return (
    <group ref={root}>
      <mesh geometry={ground} material={pic} receiveShadow raycast={() => null} />
      {towers.wall && <mesh geometry={towers.wall} material={mats.wall} castShadow receiveShadow raycast={() => null} />}
      {towers.glass && <mesh geometry={towers.glass} material={mats.glass} castShadow receiveShadow raycast={() => null} />}
      {towers.roof && <mesh geometry={towers.roof} material={pic} castShadow receiveShadow raycast={() => null} />}
{houses && <primitive ref={houseGroup} object={houses.group} />}
      {shownTrees.length > 0 && <Trees trees={shownTrees} ground={land} detailed={false} reach={TREES_M} />}
    </group>
  );
}

function towerGeometry(d: LiteDistrict, land: Ground, hidden: ((x: number, z: number) => boolean) | null) {
  const part = () => ({ pos: [] as number[], uv: [] as number[], col: [] as number[], own: [] as number[] });
  const parts = { wall: part(), glass: part() };
  const roof: number[] = [];
  const colors = d.colors.map((c) => new THREE.Color(c));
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
    const p = t[2] % 2 ? parts.glass : parts.wall;
    const base = Math.floor(t[2] / 2) / 10; // a block that stands on another one (a tower on its podium)
    const c = colors[t[1]] ?? colors[0];
    const [cx, cz] = pts.reduce(([a, b], q) => [a + q.x / pts.length, b + q.y / pts.length], [0, 0]);
    const foot = land.height(cx, cz), low = foot + (base || -3), top = foot + h; // walls go into the slope
    const own = ownOf(cx, cz);
    let run = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[(i + 1) % pts.length], b = pts[i]; // (x, z) counter-clockwise is clockwise from above
      const len = a.distanceTo(b);
      p.pos.push(a.x, low, a.y, b.x, low, b.y, b.x, top, b.y, a.x, low, a.y, b.x, top, b.y, a.x, top, a.y);
      p.uv.push(run, low - foot, run + len, low - foot, run + len, h, run, low - foot, run + len, h, run, h);
      for (let k = 0; k < 6; k++) {
        p.col.push(c.r, c.g, c.b);
        p.own.push(own);
      }
      run += len;
    }
    try {
      for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(pts, [])) for (const q of [i, k, j]) roof.push(pts[q].x, top, pts[q].y);
    } catch {
      continue; // a footprint that crosses itself: walls only
    }
  }
  const build = ({ pos, uv, col, own }: { pos: number[]; uv?: number[]; col?: number[]; own?: number[] }) => {
    if (!pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    if (uv) g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    if (col) g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    if (own) g.setAttribute("own", new THREE.Float32BufferAttribute(own, 1));
    g.computeVertexNormals();
    return g;
  };
  const tops = build({ pos: roof });
  tops?.setAttribute("roof", new THREE.Float32BufferAttribute(new Array<number>(roof.length / 3).fill(10), 1)); // tells roofs from the ground, which has the same picture
  return { wall: build(parts.wall), glass: build(parts.glass), roof: tops };
}
