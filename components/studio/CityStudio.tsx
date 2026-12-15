"use client";

import { CameraControls, Environment, GizmoHelper, GizmoViewport, Lightformer, Sky } from "@react-three/drei";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { Suspense, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import * as THREE from "three";
import type { LightPreset } from "@/components/map/camera";
import { areaBounds, centroid, pointInPolygon, polygonArea, toLocal, type CityData, type Pt } from "@/lib/city";
import { FLOOR_HEIGHT_M, type TowerResult } from "@/lib/filters";
import { vacantFloors, type FloorVacancy } from "@/lib/floors";
import type { Area, Tower } from "@/lib/types";
import { buildAreas, buildCity, buildRoads, extrudeFootprint, windowTexture } from "./cityGeometry";
import DistrictModel, { DISTRICT_SLUG, isDistrictMeta, type DistrictMeta } from "./DistrictModel";
import GoogleTiles from "./GoogleTiles";

/**
 * 3D Studio: a real 3D scene (not map imagery). Context buildings and roads come from
 * OpenStreetMap; listed towers are modelled floor by floor and are fully interactive.
 * Orbit with the mouse (left = rotate, right = pan, wheel = zoom), axis gizmo top-left.
 */
export interface CityStudioProps {
  area: Area;
  /** When set, the studio shows Google's photorealistic (real, textured) buildings. */
  googleMapsKey: string | null;
  allTowers: Tower[];
  results: TowerResult[];
  selectedTowerId: string | null;
  selectedFloor: number | null;
  lightPreset: LightPreset;
  homeSignal: number;
  onSelectTower: (towerId: string) => void;
  onSelectFloor: (floor: number) => void;
}

type Load = { status: "loading" } | { status: "ready"; city: CityData } | { status: "error"; message: string };

const SLAB_M = 0.45;
const GLASS_M = FLOOR_HEIGHT_M - SLAB_M;
const LIFT_M = 9; // gap opened above the selected floor (cutaway)

const LIGHT: Record<LightPreset, { sun: [number, number, number]; sunColor: string; sunI: number; hemi: number; fog: string; ground: string; windows: number; sky: boolean }> = {
  day: { sun: [900, 1400, 500], sunColor: "#ffffff", sunI: 3.2, hemi: 1.1, fog: "#c9d6e3", ground: "#9aa093", windows: 0, sky: true },
  dusk: { sun: [-1400, 260, -500], sunColor: "#ffb068", sunI: 2.6, hemi: 0.55, fog: "#d9a88a", ground: "#7d7a72", windows: 0.45, sky: true },
  night: { sun: [500, 900, -700], sunColor: "#9fb4ff", sunI: 0.35, hemi: 0.18, fog: "#0b1020", ground: "#1d2126", windows: 1.3, sky: false },
};

export default function CityStudio(props: CityStudioProps) {
  const { area, allTowers, googleMapsKey } = props;
  const [lookPref, setLookPref] = useState<Look>("real");
  const [tilesError, setTilesError] = useState<string | null>(null);
  const [googleAttribution, setGoogleAttribution] = useState("");
  const look: Look = googleMapsKey && !tilesError && lookPref === "real" ? "real" : "model";
  const [loaded, setLoaded] = useState<{ area: Area; load: Load } | null>(null);
  const load: Load = loaded?.area === area ? loaded.load : { status: "loading" };

  // A Blender-built district (public/models/<slug>.glb), when one has been generated.
  const [districtState, setDistrictState] = useState<{ area: Area; meta: DistrictMeta | null } | null>(null);
  const district = districtState?.area === area ? districtState.meta : null;
  useEffect(() => {
    let cancelled = false;
    fetch(`/models/${DISTRICT_SLUG[area]}.json`)
      .then(async (res) => (res.ok ? ((await res.json()) as unknown) : null))
      .then((m) => !cancelled && setDistrictState({ area, meta: isDistrictMeta(m) ? m : null }))
      .catch(() => !cancelled && setDistrictState({ area, meta: null }));
    return () => {
      cancelled = true;
    };
  }, [area]);

  // The cutaway gap only works on our own tower models; scanned or Blender-built buildings cannot be split,
  // so there the listed floors are drawn as glowing bands around the real building.
  const lift = look === "model" && !district ? LIFT_M : 0;

  useEffect(() => {
    let cancelled = false;
    const setLoad = (l: Load) => setLoaded({ area, load: l });
    fetch(`/api/city/${encodeURIComponent(area)}`)
      .then(async (res) => {
        const body: unknown = await res.json();
        if (!res.ok) throw new Error(typeof body === "object" && body && "error" in body ? String((body as { error: unknown }).error) : `HTTP ${res.status}`);
        return body as CityData;
      })
      .then((city) => !cancelled && setLoad({ status: "ready", city }))
      .catch((e: unknown) => !cancelled && setLoad({ status: "error", message: e instanceof Error ? e.message : "Could not load the city" }));
    return () => {
      cancelled = true;
    };
  }, [area]);

  const fallbackCenter = useMemo(() => {
    const b = areaBounds(allTowers, area);
    return { center: b.center, radius: b.radius };
  }, [allTowers, area]);
  const city = load.status === "ready" ? load.city : null;
  const center = city?.center ?? fallbackCenter.center;
  const radius = city?.radius ?? fallbackCenter.radius;
  const light = LIGHT[props.lightPreset];
  const { results, selectedTowerId, selectedFloor, onSelectTower } = props;

  // Listed towers in this area; reuse the real OSM footprint under each tower when there is one.
  const { towers, skip } = useMemo(() => {
    const skipIds = new Set<number>();
    const placed: PlacedTower[] = results
      .filter((r) => r.tower.area === area)
      .map((r) => {
        const pos = toLocal(center, r.tower.lat, r.tower.lng);
        let footprint = defaultFootprint(pos);
        if (city) {
          let best: { id: number; pts: Pt[]; d: number } | null = null;
          for (const b of city.buildings) {
            const a = polygonArea(b.pts);
            if (a < 250 || a > 9000) continue;
            const inside = pointInPolygon(pos, b.pts);
            const c = centroid(b.pts);
            const d = inside ? 0 : Math.hypot(c[0] - pos[0], c[1] - pos[1]);
            if (d < 45 && (!best || d < best.d)) best = { id: b.id, pts: b.pts, d };
          }
          if (best) {
            footprint = best.pts;
            skipIds.add(best.id);
          }
        }
        return { result: r, pos: centroid(footprint), footprint, height: r.tower.total_floors * FLOOR_HEIGHT_M };
      });
    return { towers: placed, skip: skipIds };
  }, [results, area, center, city]);

  // Screen-space labels (projected from 3D each frame by <LabelProjector/>).
  const [hover, setHover] = useState<Hover | null>(null);
  const labelEls = useRef(new Map<string, HTMLDivElement>());
  const labels: Label[] = [];
  for (const t of towers) {
    const isSel = t.result.tower.id === selectedTowerId;
    const towerLift = isSel && selectedFloor !== null ? lift : 0;
    labels.push({
      key: `tower:${t.result.tower.id}`,
      at: [t.pos[0], t.height + towerLift + 18, t.pos[1]],
      interactive: true,
      node: (
        <button
          type="button"
          onClick={() => onSelectTower(t.result.tower.id)}
          className={`rounded-full px-3 py-1 text-sm font-semibold whitespace-nowrap shadow-lg ${isSel ? "bg-amber-400 text-neutral-900" : "bg-white text-neutral-900 hover:scale-105"}`}
        >
          {t.result.tower.name} · {t.result.pillLabel}
        </button>
      ),
    });
    if (isSel && selectedFloor !== null) {
      const v = vacantFloors(t.result.listings).find((x) => x.floor === selectedFloor);
      if (v) {
        labels.push({
          key: `floor:${t.result.tower.id}`,
          at: [t.pos[0], (selectedFloor - 1) * FLOOR_HEIGHT_M + lift / 2 + (lift ? 2 : 6), t.pos[1]],
          interactive: false,
          node: (
            <div className="rounded-xl border border-amber-300/70 bg-black/75 px-3 py-2 text-center whitespace-nowrap text-white shadow-2xl backdrop-blur">
              <p className="text-xs tracking-widest text-amber-300 uppercase">Floor {selectedFloor}</p>
              <p className="text-sm font-semibold">
                {v.units} unit{v.units === 1 ? "" : "s"} · {v.label}
              </p>
            </div>
          ),
        });
      }
    }
    if (hover && hover.towerId === t.result.tower.id && hover.floor !== (isSel ? selectedFloor : null)) {
      const v = vacantFloors(t.result.listings).find((x) => x.floor === hover.floor);
      labels.push({
        key: `hover:${t.result.tower.id}`,
        at: [t.pos[0], (hover.floor - 1) * FLOOR_HEIGHT_M + 1.5, t.pos[1]],
        interactive: false,
        node: (
          <span className="rounded-md bg-black/75 px-2 py-0.5 text-xs whitespace-nowrap text-white">
            Floor {hover.floor}
            {v ? ` · ${v.label}` : " · no listing"}
          </span>
        ),
      });
    }
  }

  return (
    <div className="absolute inset-0" style={{ background: light.fog }}>
      <Canvas shadows dpr={[1, 2]} camera={{ fov: 45, near: 5, far: 30000, position: [radius * 0.6, radius * 0.5, radius * 0.8] }}>
        <Scene {...props} city={city} center={center} radius={radius} towers={towers} skip={skip} hover={hover} onHover={setHover} labels={labels} labelEls={labelEls} look={look} lift={lift} district={district} onTilesError={setTilesError} onGoogleAttribution={setGoogleAttribution} />
      </Canvas>
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        {labels.map((l) => (
          <div
            key={l.key}
            ref={(el) => {
              if (el) labelEls.current.set(l.key, el);
              else labelEls.current.delete(l.key);
            }}
            className="absolute top-0 left-0"
            style={{ visibility: "hidden" }}
          >
            <div className={`-translate-x-1/2 -translate-y-1/2 ${l.interactive ? "pointer-events-auto" : ""}`}>{l.node}</div>
          </div>
        ))}
      </div>
      {googleMapsKey && (
        <div className="absolute right-3 bottom-[20.5rem] z-10 flex overflow-hidden rounded-full bg-white shadow-lg md:right-[416px] md:bottom-[12rem]" role="radiogroup" aria-label="Building look">
          {(["real", "model"] as const).map((l) => (
            <button
              key={l}
              type="button"
              role="radio"
              aria-checked={look === l}
              disabled={l === "real" && tilesError !== null}
              onClick={() => setLookPref(l)}
              className={`px-3 py-2 text-sm font-medium disabled:opacity-40 ${look === l ? "bg-neutral-900 text-white" : "text-neutral-700 hover:bg-neutral-100"}`}
            >
              {l === "real" ? "Realistic" : "Model"}
            </button>
          ))}
        </div>
      )}
      {tilesError && (
        <div className="pointer-events-none absolute inset-x-0 top-64 flex justify-center">
          <span className="max-w-xl rounded-2xl bg-rose-100/95 px-4 py-2 text-center text-sm text-rose-900">Realistic buildings unavailable ({tilesError}). Check that Map Tiles API is enabled for your Google key. Showing the model city.</span>
        </div>
      )}
      {look === "model" && load.status === "loading" && (
        <div className="pointer-events-none absolute inset-x-0 bottom-28 flex justify-center md:bottom-10">
          <span className="rounded-full bg-black/60 px-4 py-2 text-sm text-white backdrop-blur">Building the 3D city from OpenStreetMap… the first load of an area can take up to a minute.</span>
        </div>
      )}
      {load.status === "error" && !district && (
        <div className="pointer-events-none absolute inset-x-0 bottom-28 flex justify-center md:bottom-10">
          <span className="max-w-xl rounded-2xl bg-rose-100/95 px-4 py-2 text-center text-sm text-rose-900">{load.message}. Showing your towers only.</span>
        </div>
      )}
      <p className="pointer-events-none absolute bottom-1 left-2 max-w-[60%] text-[10px] text-white/80 drop-shadow">
        {look === "real" ? `3D imagery © Google${googleAttribution ? ` · ${googleAttribution}` : ""} · Footprints © OpenStreetMap contributors` : "Buildings © OpenStreetMap contributors"}
      </p>
    </div>
  );
}

type Look = "real" | "model";

interface Hover {
  towerId: string;
  floor: number;
}

interface Label {
  key: string;
  at: [number, number, number];
  interactive: boolean;
  node: ReactNode;
}

interface SceneProps extends CityStudioProps {
  city: CityData | null;
  center: { lat: number; lng: number };
  radius: number;
  district: DistrictMeta | null;
  towers: PlacedTower[];
  skip: Set<number>;
  hover: Hover | null;
  onHover: (h: Hover | null) => void;
  labels: Label[];
  labelEls: RefObject<Map<string, HTMLDivElement>>;
  look: Look;
  lift: number;
  onTilesError: (message: string) => void;
  onGoogleAttribution: (text: string) => void;
}

/** Moves the HTML labels to where their 3D anchor points are on screen. */
function LabelProjector({ labels, labelEls }: { labels: Label[]; labelEls: RefObject<Map<string, HTMLDivElement>> }) {
  const camera = useThree((st) => st.camera);
  const size = useThree((st) => st.size);
  const v = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    for (const l of labels) {
      const el = labelEls.current.get(l.key);
      if (!el) continue;
      v.set(l.at[0], l.at[1], l.at[2]).project(camera);
      if (v.z > 1 || v.z < -1) {
        el.style.visibility = "hidden";
        continue;
      }
      const x = ((v.x + 1) / 2) * size.width;
      const y = ((1 - v.y) / 2) * size.height;
      el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
      el.style.visibility = "visible";
    }
  });
  return null;
}

interface PlacedTower {
  result: TowerResult;
  pos: Pt;
  footprint: Pt[];
  height: number;
}

function defaultFootprint([x, z]: Pt): Pt[] {
  const s = 17;
  return [[x - s, z - s], [x + s, z - s], [x + s, z + s], [x - s, z + s]];
}

function Scene({ area, city, center, radius, towers, skip, hover, onHover, labels, labelEls, look, lift, district, onTilesError, onGoogleAttribution, googleMapsKey, selectedTowerId, selectedFloor, lightPreset, homeSignal, onSelectTower, onSelectFloor }: SceneProps) {
  const controls = useRef<CameraControls>(null);
  const light = LIGHT[lightPreset];


  const cityGeo = useMemo(() => (city ? buildCity(city.buildings.filter((b) => !skip.has(b.id))) : null), [city, skip]);
  const roadGeo = useMemo(() => (city ? buildRoads(city.roads, 0.8) : null), [city]);
  useEffect(() => () => {
    cityGeo?.roofs.dispose();
    cityGeo?.walls.dispose();
  }, [cityGeo]);
  useEffect(() => () => roadGeo?.dispose(), [roadGeo]);
  const greenGeo = useMemo(() => (city?.areas ? buildAreas(city.areas.filter((a) => a.kind === "green"), 0.3) : null), [city]);
  const waterGeo = useMemo(() => (city?.areas ? buildAreas(city.areas.filter((a) => a.kind === "water"), 0.5) : null), [city]);
  useEffect(() => () => {
    greenGeo?.dispose();
    waterGeo?.dispose();
  }, [greenGeo, waterGeo]);

  const wallMaps = useMemo(() => ({ day: windowTexture(false), lit: windowTexture(true) }), []);
  useEffect(() => () => {
    wallMaps.day.dispose();
    wallMaps.lit.dispose();
  }, [wallMaps]);

  // Camera: overview of the area, or a close orbit around the selected tower.
  const selected = towers.find((t) => t.result.tower.id === selectedTowerId) ?? null;
  const selectedKey = selected ? `${selected.result.tower.id}:${selected.pos.join(",")}` : null;
  useEffect(() => {
    const c = controls.current;
    if (!c) return;
    if (selected) {
      const [x, z] = selected.pos;
      const h = selected.height;
      // Aim at the selected floor (or the tower's upper half) from a 3/4 view.
      const fy = selectedFloor !== null ? (selectedFloor - 1) * FLOOR_HEIGHT_M + lift / 2 : h * 0.62;
      const d = selectedFloor !== null ? 150 : h * 1.15 + 120;
      void c.setLookAt(x + d, fy + d * (selectedFloor !== null ? 0.35 : 0.22), z + d, x, fy, z, true);
    } else {
      void c.setLookAt(radius * 0.6, radius * 0.5, radius * 0.8, 0, 0, 0, true);
    }
    // selectedKey captures the tower identity and position.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey, selectedFloor, homeSignal, radius]);

  const procedural = (
    <>
      <mesh rotation-x={-Math.PI / 2} receiveShadow>
        <planeGeometry args={[radius * 6, radius * 6]} />
        <meshStandardMaterial color={light.ground} roughness={1} />
      </mesh>
      {greenGeo && (
        <mesh geometry={greenGeo} receiveShadow>
          <meshStandardMaterial color={lightPreset === "night" ? "#1f3324" : "#6f9a5b"} roughness={1} polygonOffset polygonOffsetFactor={-1} polygonOffsetUnits={-1} />
        </mesh>
      )}
      {waterGeo && (
        <mesh geometry={waterGeo} receiveShadow>
          <meshStandardMaterial color={lightPreset === "night" ? "#132233" : "#3d6e92"} roughness={0.15} metalness={0.3} polygonOffset polygonOffsetFactor={-2} polygonOffsetUnits={-2} />
        </mesh>
      )}
      {roadGeo && (
        <mesh geometry={roadGeo} receiveShadow>
          <meshStandardMaterial color={lightPreset === "night" ? "#2a2d33" : "#43464c"} roughness={0.95} polygonOffset polygonOffsetFactor={-4} polygonOffsetUnits={-4} />
        </mesh>
      )}
      {cityGeo && (
        <>
          <mesh geometry={cityGeo.walls} castShadow receiveShadow>
            <meshStandardMaterial map={wallMaps.day} emissiveMap={wallMaps.lit} emissive="#ffffff" emissiveIntensity={light.windows} roughness={0.55} metalness={0.15} />
          </mesh>
          <mesh geometry={cityGeo.roofs} castShadow receiveShadow>
            <meshStandardMaterial color={lightPreset === "night" ? "#3b3f46" : "#bdb7ad"} roughness={0.9} />
          </mesh>
        </>
      )}
      {!city && <gridHelper args={[radius * 4, 80, "#64748b", "#334155"]} position={[0, 0.2, 0]} />}
    </>
  );

  return (
    <>
      <fog attach="fog" args={[light.fog, radius * 1.2, radius * 4]} />
      {light.sky ? (
        <Sky distance={20000} sunPosition={light.sun} turbidity={lightPreset === "dusk" ? 9 : 5} rayleigh={lightPreset === "dusk" ? 2.8 : 1.2} mieCoefficient={0.006} />
      ) : (
        <color attach="background" args={[light.fog]} />
      )}
      <hemisphereLight args={["#dfe8ff", "#4a4540", light.hemi]} />
      <directionalLight
        position={light.sun}
        color={light.sunColor}
        intensity={light.sunI}
        castShadow
        shadow-mapSize={[4096, 4096]}
        shadow-bias={-0.0004}
        shadow-camera-left={-radius * 1.2}
        shadow-camera-right={radius * 1.2}
        shadow-camera-top={radius * 1.2}
        shadow-camera-bottom={-radius * 1.2}
        shadow-camera-far={6000}
      />
      {/* Reflections for the glass towers, generated locally (no downloads). */}
      <Environment resolution={256}>
        <Lightformer intensity={2} position={[0, 30, -60]} scale={[200, 40, 1]} color="#ffffff" />
        <Lightformer intensity={1} position={[-80, 10, 40]} scale={[60, 60, 1]} color={light.sunColor} />
        <Lightformer intensity={0.6} rotation-x={Math.PI / 2} position={[0, 80, 0]} scale={[300, 300, 1]} color="#9fb7d6" />
      </Environment>

      {look === "real" && googleMapsKey ? (
        <GoogleTiles key={`${center.lat},${center.lng}`} apiKey={googleMapsKey} center={center} onError={onTilesError} onAttribution={onGoogleAttribution} />
      ) : district ? (
        <Suspense fallback={procedural}>
          <DistrictModel url={`/models/${DISTRICT_SLUG[area]}.glb`} meta={district} center={center} windows={light.windows} />
        </Suspense>
      ) : (
        procedural
      )}

      {towers.map((t) => (
        <TowerModel
          key={t.result.tower.id}
          tower={t}
          selected={t.result.tower.id === selectedTowerId}
          selectedFloor={t.result.tower.id === selectedTowerId ? selectedFloor : null}
          night={lightPreset === "night"}
          overlay={look === "real" || district !== null}
          lift={lift}
          hover={hover?.towerId === t.result.tower.id ? hover.floor : null}
          onHover={(floor) => onHover(floor === null ? null : { towerId: t.result.tower.id, floor })}
          onSelectTower={onSelectTower}
          onSelectFloor={onSelectFloor}
        />
      ))}

      <LabelProjector labels={labels} labelEls={labelEls} />
      <CameraControls ref={controls} makeDefault minDistance={40} maxDistance={radius * 4} maxPolarAngle={Math.PI / 2 - 0.03} dollySpeed={0.6} />
      <GizmoHelper alignment="top-left" margin={[80, 330]}>
        <GizmoViewport axisColors={["#ef4444", "#22c55e", "#3b82f6"]} labelColor="#ffffff" />
      </GizmoHelper>
    </>
  );
}

const glassMat = new THREE.MeshStandardMaterial({ color: "#7d9cbc", metalness: 0.85, roughness: 0.12, envMapIntensity: 1.4 });
const slabMat = new THREE.MeshStandardMaterial({ color: "#e7e2da", roughness: 0.7 });
const hoverMat = new THREE.MeshStandardMaterial({ color: "#ffffff", emissive: "#ffffff", emissiveIntensity: 0.35, metalness: 0.3, roughness: 0.3 });
const vacantMats = new Map<string, THREE.MeshStandardMaterial>();
function vacantMat(color: string, strong: boolean): THREE.MeshStandardMaterial {
  const key = `${color}:${strong}`;
  let m = vacantMats.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: strong ? 1.4 : 0.8, metalness: 0.4, roughness: 0.25 });
    vacantMats.set(key, m);
  }
  return m;
}

// Invisible floor volumes (still clickable/hoverable) around a real building.
const pickMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
const bandMats = new Map<string, THREE.MeshBasicMaterial>();
function bandMat(color: string, opacity: number): THREE.MeshBasicMaterial {
  const key = `${color}:${opacity}`;
  let m = bandMats.get(key);
  if (!m) {
    m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide });
    bandMats.set(key, m);
  }
  return m;
}

function scaleAbout(pts: Pt[], c: Pt, k: number): Pt[] {
  return pts.map(([x, z]) => [c[0] + (x - c[0]) * k, c[1] + (z - c[1]) * k]);
}

function TowerModel({
  tower,
  selected,
  selectedFloor,
  night,
  overlay,
  lift,
  hover,
  onHover,
  onSelectTower,
  onSelectFloor,
}: {
  tower: PlacedTower;
  selected: boolean;
  selectedFloor: number | null;
  night: boolean;
  /** Realistic look: draw see-through floor bands around the real building instead of a model. */
  overlay: boolean;
  lift: number;
  hover: number | null;
  onHover: (floor: number | null) => void;
  onSelectTower: (id: string) => void;
  onSelectFloor: (floor: number) => void;
}) {
  const { result, footprint, pos, height } = tower;
  const floors = result.tower.total_floors;
  const geos = useMemo(
    () => ({
      glass: extrudeFootprint(scaleAbout(footprint, pos, 0.97), GLASS_M),
      slab: extrudeFootprint(footprint, SLAB_M),
      core: extrudeFootprint(scaleAbout(footprint, pos, 0.6), height),
      band: extrudeFootprint(scaleAbout(footprint, pos, 1.07), FLOOR_HEIGHT_M * 0.8),
    }),
    [footprint, pos, height],
  );
  useEffect(() => () => Object.values(geos).forEach((g) => g.dispose()), [geos]);

  const vacancy = useMemo(() => new Map<number, FloorVacancy>(vacantFloors(result.listings).map((v) => [v.floor, v])), [result.listings]);
  const floorRefs = useRef<(THREE.Group | null)[]>([]);

  // Animate the cutaway: floors above the selected one lift to open a gap.
  useFrame((_, dt) => {
    const k = 1 - Math.exp(-dt * 8);
    floorRefs.current.forEach((g, i) => {
      if (!g) return;
      const floor = i + 1;
      const target = i * FLOOR_HEIGHT_M + (selectedFloor !== null && floor > selectedFloor ? lift : 0);
      g.position.y += (target - g.position.y) * k;
    });
  });

  const pick = (floor: number) => (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (!selected) onSelectTower(result.tower.id);
    else if (vacancy.has(floor)) onSelectFloor(floor);
  };

  return (
    <group>
      {!overlay && (
        <mesh geometry={geos.core}>
          <meshStandardMaterial color={night ? "#20242b" : "#3b4350"} roughness={0.8} />
        </mesh>
      )}
      {Array.from({ length: floors }, (_, i) => {
        const floor = i + 1;
        const v = vacancy.get(floor);
        const isSel = floor === selectedFloor;
        const mat = overlay
          ? isSel
            ? bandMat("#f59e0b", 0.85)
            : v
              ? bandMat(v.color, selected ? 0.7 : 0.5)
              : hover === floor
                ? bandMat("#ffffff", 0.45)
                : pickMat
          : isSel
            ? vacantMat("#f59e0b", true)
            : v
              ? vacantMat(v.color, selected)
              : hover === floor
                ? hoverMat
                : glassMat;
        return (
          <group key={floor} ref={(g) => { floorRefs.current[i] = g; }} position={[0, i * FLOOR_HEIGHT_M, 0]}>
            {!overlay && <mesh geometry={geos.slab} material={slabMat} castShadow receiveShadow />}
            <mesh
              geometry={overlay ? geos.band : geos.glass}
              material={mat}
              position={[0, overlay ? FLOOR_HEIGHT_M * 0.1 : SLAB_M, 0]}
              castShadow={!overlay}
              onClick={pick(floor)}
              onPointerOver={(e) => {
                e.stopPropagation();
                onHover(floor);
                document.body.style.cursor = "pointer";
              }}
              onPointerOut={() => {
                if (hover === floor) onHover(null);
                document.body.style.cursor = "";
              }}
            />
          </group>
        );
      })}

    </group>
  );
}
