"use client";

import { CameraControls, Environment, GizmoHelper, GizmoViewport, Lightformer, Stars, useGLTF } from "@react-three/drei";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { Component, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import * as THREE from "three";
import type { LightPreset } from "@/components/map/camera";
import { AREA_CENTER, areaBounds, centroid, pointInPolygon, polygonArea, toLocal, type CityData, type Pt } from "@/lib/city";
import { loadBuildings } from "@/components/ui/BuildingSearch";
import { towerIdFor, type Building } from "@/lib/buildings";
import { FLOOR_HEIGHT_M, type TowerResult } from "@/lib/filters";
import { vacantFloors, type FloorVacancy } from "@/lib/floors";
import { AREA_HEIGHT } from "@/lib/elevation";
import { AREAS, type Area, type Tower } from "@/lib/types";
import AutoExposure from "./AutoExposure";
import { atmosphere, setAtmosphere } from "./atmosphere";
import { clearSide, describeBuilding, FootprintIndex, focusFor, matchBuilding, parseBuildingsFile, withBoundsTree, type BuildingPick, type Focus, type HoverInfo, type NamedFootprint } from "./buildingIndex";
import { buildAreas, buildCity, buildRoads, extrudeFootprint, windowTexture } from "./cityGeometry";
import DistrictModel, { DISTRICT_SLUG, isDistrictMeta, type DistrictMeta } from "./DistrictModel";
import Effects from "./Effects";
import HeightLegend from "./HeightLegend";
import GoogleTiles from "./GoogleTiles";
import { loadGround, type Ground } from "./ground";
import { frameMetro } from "./metroView";
import LiteDistricts, { parseLite, type LiteDistrict } from "./LiteDistricts";
import { METRO_ORIGIN } from "./metro";
import { placeAll, type Rect, type Shift } from "./labelLayout";
import { shadowsStale } from "./nearInstances";
import ModelStatus from "./ModelStatus";
import Outskirts from "./Outskirts";
import SkyDome from "./SkyDome";
import StreetDetails, { hasOwnLamps } from "./StreetDetails";
import StreetLife from "./StreetLife";
import { parseFacts, treesOffRoads, withPalms, type StreetFacts } from "./streetPaint";
import Streets from "./Streets";
import { parseStreets, type Street } from "./streetData";
import Surroundings, { type Zone } from "./Surroundings";
import type { SurroundingsData } from "./surroundingsGeometry";
import { lightAt, presetAt } from "./timeOfDay";
import Traffic, { type SceneRoad } from "./Traffic";
import Trees from "./Trees";

/**
 * 3D Studio: a real 3D scene (not map imagery). Context buildings and roads come from
 * OpenStreetMap; listed towers are modelled floor by floor and are fully interactive.
 * Orbit with the mouse (left = rotate, right = pan, wheel = zoom), axis gizmo top-left.
 * Click any building to make it the centre the camera rotates around.
 *
 * The city stands on its real ground: a height of 0 in the scene is the ground at the middle of the open
 * district (`datum`, metres above mean sea level), so the bay lies that much lower and hills rise from it.
 */
export interface CityStudioProps {
  /** One district in full detail, or "All": every district at once, as light versions. */
  area: Area | "All";
  /** When set, the studio shows Google's photorealistic (real, textured) buildings. */
  googleMapsKey: string | null;
  allTowers: Tower[];
  results: TowerResult[];
  selectedTowerId: string | null;
  selectedFloor: number | null;
  /** Local time of day, 0–24 h: drives the sun, sky, haze and lit windows. */
  hour: number;
  homeSignal: number;
  onSelectTower: (towerId: string) => void;
  onSelectFloor: (floor: number) => void;
  /** All: a district's label was clicked. */
  onSelectArea: (area: Area) => void;
  /** The building looked at (clicked, or found by the search): the camera circles it. */
  building: Building | null;
  onBuilding: (b: Building | null) => void;
}

/** All: what the camera circles, and the size of the view (metres). */
const METRO_VIEW = { center: { lat: 14.5945, lng: 121.024 }, radius: 7000 };

type Load = { status: "loading" } | { status: "ready"; city: CityData } | { status: "error"; message: string };

const SLAB_M = 0.45;
const GLASS_M = FLOOR_HEIGHT_M - SLAB_M;
const LIFT_M = 9; // gap opened above the selected floor (cutaway)

/** Bare ground of the procedural city per time of day. */
const GROUND: Record<LightPreset, string> = { day: "#9aa093", dusk: "#7d7a72", night: "#1d2126" };

export const ACCENT = "#f97316";
/**
 * Most pixels the studio renders per frame (about 2560 × 1640). Sharp at up to 2x on ordinary screens,
 * but a large high-density window does not get frame buffers so big (with 4x MSAA and the effects)
 * that the browser runs out of graphics memory and drops the 3D view.
 */
const PIXEL_BUDGET = 4_200_000;
const subscribeResize = (cb: () => void) => {
  window.addEventListener("resize", cb);
  return () => window.removeEventListener("resize", cb);
};
const windowPixels = () => window.innerWidth * window.innerHeight;
/** After this many lost graphics contexts in a row the studio stops retrying and asks for a reload. */
const MAX_GPU_RESETS = 3;

/**
 * Keeps a failed district model download (a dropped connection, a dev-server restart) from taking the
 * page down: shows the fallback city instead and retries a few times, sooner first.
 */
class ModelBoundary extends Component<{ url: string; fallback: ReactNode; children: ReactNode }, { failed: boolean; tries: number }> {
  state = { failed: false, tries: 0 };
  private timer: ReturnType<typeof setTimeout> | undefined;
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.warn(`3D model unavailable, showing the basic city instead: ${error instanceof Error ? error.message : String(error)}`);
    if (this.state.tries >= 3) return;
    this.timer = setTimeout(() => {
      useGLTF.clear(this.props.url);
      this.setState((st) => ({ failed: false, tries: st.tries + 1 }));
    }, 3000 * (this.state.tries + 1));
  }
  componentWillUnmount() {
    clearTimeout(this.timer);
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export default function CityStudio(props: CityStudioProps) {
  const { area, allTowers, googleMapsKey } = props;
  // Graphics memory: render size from the pixel budget, and a fresh canvas (in a lighter mode) if the
  // browser drops the WebGL context.
  const pixels = useSyncExternalStore(subscribeResize, windowPixels, () => 0);
  const [gpuResets, setGpuResets] = useState(0);
  const [gpuLost, setGpuLost] = useState(false);
  const lowGpu = gpuResets > 0;
  const maxDpr = lowGpu ? 1 : pixels > 0 ? Math.max(1, Math.min(2, Math.sqrt(PIXEL_BUDGET / pixels))) : 1;
  useEffect(() => {
    if (!gpuLost || gpuResets >= MAX_GPU_RESETS) return;
    const t = setTimeout(() => {
      setGpuResets((n) => n + 1);
      setGpuLost(false);
    }, 1200);
    return () => clearTimeout(t);
  }, [gpuLost, gpuResets]);
  const [realistic, setRealistic] = useState(false);
  const [heights, setHeights] = useState(false);
  const [streetNames, setStreetNames] = useState(true);
  const [tilesError, setTilesError] = useState<string | null>(null);
  const [googleAttribution, setGoogleAttribution] = useState("");
  const look: Look = realistic && googleMapsKey && !tilesError ? "real" : "model";
  const [loaded, setLoaded] = useState<{ area: Area | "All"; load: Load } | null>(null);
  const showHeights = heights && look !== "real";
  const load: Load = loaded?.area === area ? loaded.load : { status: "loading" };

  // A Blender-built district (public/models/<slug>.glb), when one has been generated.
  const [districtState, setDistrictState] = useState<{ area: Area | "All"; meta: DistrictMeta | null } | null>(null);
  const district = districtState?.area === area ? districtState.meta : null;
  useEffect(() => {
    if (area === "All") return;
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

  // The plain city from OpenStreetMap is only for areas without a built model: its servers are slow and often busy.
  const needsCity = districtState?.area === area && districtState.meta === null;
  useEffect(() => {
    if (area === "All" || !needsCity) return;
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
  }, [area, needsCity]);

  const fallbackCenter = useMemo(() => {
    if (area === "All") return METRO_VIEW;
    const b = areaBounds(allTowers, area);
    return { center: b.center, radius: b.radius };
  }, [allTowers, area]);
  const city = load.status === "ready" ? load.city : null;
  const center = city?.center ?? fallbackCenter.center;
  const radius = city?.radius ?? fallbackCenter.radius;
  const light = useMemo(() => lightAt(props.hour), [props.hour]);
  const { results, selectedTowerId, selectedFloor, onSelectTower, building, onBuilding } = props;

  const [ground, setGround] = useState<Ground | null>(null);
  useEffect(() => {
    let cancelled = false;
    void loadGround().then((g) => !cancelled && setGround(g));
    return () => {
      cancelled = true;
    };
  }, []);
  const terrain = useMemo<Terrain>(() => {
    const [ox, oz] = toLocal(METRO_ORIGIN, center.lat, center.lng);
    if (!ground) return { ground, datum: 0, at: () => 0 };
    const datum = area === "All" ? 0 : ground.height(ox, oz);
    return { ground, datum, at: (x, z) => ground.height(x + ox, z + oz) - datum };
  }, [ground, center, area]);

  // Light versions of the built districts: all of them for All, the others around an open district. They
  // are small, and start loading once the open district's own files are on their way.
  const [lite, setLite] = useState<LiteDistrict[]>([]);
  const wantLite = area === "All" || district !== null;
  useEffect(() => {
    if (!wantLite) return;
    let cancelled = false;
    void Promise.all(
      AREAS.map((a) =>
        fetch(`/models/${DISTRICT_SLUG[a]}.lite.json`)
          .then(async (res) => (res.ok ? parseLite((await res.json()) as unknown, a, DISTRICT_SLUG[a]) : null))
          .catch(() => null),
      ),
    ).then((list) => !cancelled && setLite(list.filter((d): d is LiteDistrict => d !== null)));
    return () => {
      cancelled = true;
    };
  }, [wantLite]);
  // The open district's own light version stands in for the detailed model until that has arrived.
  const [standIn, setStandIn] = useState<LiteDistrict | null>(null);
  useEffect(() => {
    if (area === "All") return;
    let cancelled = false;
    fetch(`/models/${DISTRICT_SLUG[area]}.lite.json`)
      .then(async (res) => (res.ok ? parseLite((await res.json()) as unknown, area, DISTRICT_SLUG[area]) : null))
      .then((d) => !cancelled && setStandIn(d))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [area]);
  const [modelTry, setModelTry] = useState(0);
  const modelUrl = district && area !== "All" ? `/models/${DISTRICT_SLUG[area]}.glb${modelTry ? `?try=${modelTry}` : ""}` : null;
  const [readyUrl, setReadyUrl] = useState<string | null>(null);
  const modelReady = modelUrl !== null && readyUrl === modelUrl;
  const waiting = look !== "real" && area !== "All" && modelUrl !== null && !modelReady;
  const own = !modelReady && district && standIn?.area === area ? standIn : null;
  const around = useMemo(() => lite.filter((d) => d.area !== area), [lite, area]);

  // Trees and traffic lanes of the open district (<slug>.scene.json).
  const sceneUrl = district && area !== "All" ? `/models/${DISTRICT_SLUG[area]}.scene.json` : null;
  const [sceneState, setSceneState] = useState<{ url: string; extras: SceneExtras | null } | null>(null);
  useEffect(() => {
    if (!sceneUrl) return;
    let cancelled = false;
    fetch(sceneUrl)
      .then(async (res) => (res.ok ? ((await res.json()) as unknown) : null))
      .then((v) => !cancelled && setSceneState({ url: sceneUrl, extras: parseScene(v) }))
      .catch(() => !cancelled && setSceneState({ url: sceneUrl, extras: null }));
    return () => {
      cancelled = true;
    };
  }, [sceneUrl]);
  const extras = sceneState && sceneState.url === sceneUrl ? sceneState.extras : null;

  // What lies and stands on its streets (<slug>.details.json).
  const factsUrl = district && area !== "All" && !lowGpu ? `/models/${DISTRICT_SLUG[area]}.details.json` : null;
  const [factsState, setFactsState] = useState<{ url: string; facts: StreetFacts | null } | null>(null);
  useEffect(() => {
    if (!factsUrl) return;
    let cancelled = false;
    fetch(factsUrl)
      .then(async (res) => (res.ok ? ((await res.json()) as unknown) : null))
      .then((v) => !cancelled && setFactsState({ url: factsUrl, facts: parseFacts(v) }))
      .catch(() => !cancelled && setFactsState({ url: factsUrl, facts: null }));
    return () => {
      cancelled = true;
    };
  }, [factsUrl]);
  const facts = factsState && factsState.url === factsUrl ? factsState.facts : null;
  const trees = useMemo(() => (extras && facts ? withPalms(extras.trees, facts) : (extras?.trees ?? NO_TREES)), [extras, facts]);

  // Names of its streets (<slug>.streets.json), and the street that was clicked or tapped.
  const streetsUrl = district && area !== "All" ? `/models/${DISTRICT_SLUG[area]}.streets.json` : null;
  const [streetsState, setStreetsState] = useState<{ url: string; streets: Street[] } | null>(null);
  useEffect(() => {
    if (!streetsUrl) return;
    let cancelled = false;
    fetch(streetsUrl)
      .then(async (res) => (res.ok ? ((await res.json()) as unknown) : null))
      .then((v) => !cancelled && setStreetsState({ url: streetsUrl, streets: parseStreets(v) }))
      .catch(() => !cancelled && setStreetsState({ url: streetsUrl, streets: [] }));
    return () => {
      cancelled = true;
    };
  }, [streetsUrl]);
  const streets = streetsState && streetsState.url === streetsUrl ? streetsState.streets : null;
  const [streetPick, setStreetPick] = useState<Street | null>(null);
  const pickedStreet = streetPick && streets?.includes(streetPick) && look !== "real" ? streetPick : null;
  const streetLayer = useRef<HTMLDivElement>(null);

  // Building outlines of the Blender district (<slug>.buildings.json): hover names, clicks and tower placement.
  const namesUrl = district && area !== "All" ? `/models/${DISTRICT_SLUG[area]}.buildings.json` : null;
  const [namesState, setNamesState] = useState<{ url: string; items: NamedFootprint[] } | null>(null);
  useEffect(() => {
    if (!namesUrl) return;
    let cancelled = false;
    // the search knows names that these files lack
    Promise.all([fetch(namesUrl).then(async (res) => (res.ok ? ((await res.json()) as unknown) : null)), loadBuildings()])
      .then(([v, known]) => {
        if (cancelled) return;
        const byId = new Map(known.map((b) => [b.id, b.name]));
        setNamesState({ url: namesUrl, items: parseBuildingsFile(v).map((b) => (b.name || !b.osm || !byId.has(b.osm) ? b : { ...b, name: byId.get(b.osm) })) });
      })
      .catch(() => !cancelled && setNamesState({ url: namesUrl, items: [] }));
    return () => {
      cancelled = true;
    };
  }, [namesUrl]);
  const districtItems = namesState && namesState.url === namesUrl ? namesState.items : null;
  const districtIndex = useMemo(() => (districtItems ? new FootprintIndex(districtItems) : null), [districtItems]);
  // The same outlines in studio coordinates (the model is placed at this offset).
  const districtWorld = useMemo(() => {
    if (!districtItems || !district) return null;
    const [ox, oz] = toLocal(center, district.origin.lat, district.origin.lng);
    return districtItems.map((b) => ({ ...b, pts: b.pts.map(([x, z]): Pt => [x + ox, z + oz]) }));
  }, [districtItems, district, center]);

  // Listed towers in this area, placed on their real building. Over a Blender district or Google's
  // buildings the floors are spread over the real building's height, so the top floor meets its roof.
  const { towers, skip } = useMemo(() => {
    const skipIds = new Set<number>();
    const placed: PlacedTower[] = results
      .filter((r) => r.tower.area === area)
      .map((r) => {
        const pin = toLocal(center, r.tower.lat, r.tower.lng);
        const floors = r.tower.total_floors;
        const real = districtWorld ? (districtWorld.find((b) => b.osm && towerIdFor({ id: b.osm }) === r.tower.id) ?? matchBuilding(districtWorld, pin, r.tower.name, floors)) : null;
        if (real) {
          const fh = real.h / floors;
          const at = centroid(real.pts);
          return { result: r, pos: at, base: terrain.at(...at), footprint: real.pts, fh, height: real.h, onReal: true, osm: real.osm };
        }
        const pos = pin;
        let footprint = defaultFootprint(pos);
        let fh = FLOOR_HEIGHT_M;
        const named = city ? matchBuilding(city.buildings, pin, r.tower.name, floors) : null;
        if (named) {
          footprint = named.pts;
          skipIds.add(named.id);
          if (look === "real") fh = named.h / floors;
        } else if (city) {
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
        const at = centroid(footprint);
        return { result: r, pos: at, base: city ? 0 : terrain.at(...at), footprint, fh, height: floors * fh, onReal: false };
      });
    return { towers: placed, skip: skipIds };
  }, [results, area, center, city, districtWorld, look, terrain]);

  // Orbit focus: click any building (or find it by name) and the camera rotates around it. In a built district
  // the page holds the choice; in a plain OpenStreetMap city it is kept here, and holds while the view it was
  // picked in lasts (same area, tower, floor and reset count).
  const [focusPick, setFocusPick] = useState<(Focus & { key: string }) | null>(null);
  const focusKey = `${area}|${selectedTowerId ?? ""}|${selectedFloor ?? ""}|${props.homeSignal}`;
  const chosen = useMemo(() => {
    const b = building && building.area === area ? districtWorld?.find((x) => x.osm === building.id) : undefined;
    return b ? focusFor(b, b.pts) : null;
  }, [building, area, districtWorld]);
  const focus = chosen ?? (focusPick?.key === focusKey ? focusPick : null);
  const onFocus = useCallback(
    (f: Focus) => {
      const b = f.osm && area !== "All" ? districtWorld?.find((x) => x.osm === f.osm) : undefined;
      if (!b?.osm || area === "All") {
        setFocusPick({ ...f, key: focusKey });
        return;
      }
      const listed = towers.find((t) => t.osm === b.osm);
      if (listed) {
        onSelectTower(listed.result.tower.id);
        return;
      }
      const at = toPlace(center, f.x, f.z);
      onBuilding({ id: b.osm, area, h: b.h, ...at, ...(b.name ? { name: b.name } : {}), ...(b.kind ? { kind: b.kind } : {}), ...(b.levels ? { levels: b.levels } : {}) });
    },
    [focusKey, area, districtWorld, towers, center, onSelectTower, onBuilding],
  );
  const clearFocus = () => {
    setFocusPick(null);
    onBuilding(null);
  };

  // Building-name tooltip under the mouse. Written straight to the DOM so hovering never re-renders the scene.
  const tipRef = useRef<HTMLDivElement>(null);
  const onBuildingHover = useCallback<BuildingHover>((info, clientX, clientY) => {
    const el = tipRef.current;
    if (!el) return;
    if (!info) {
      el.style.display = "none";
      return;
    }
    const box = el.parentElement?.getBoundingClientRect();
    const x = clientX - (box?.left ?? 0);
    const y = clientY - (box?.top ?? 0);
    const [title, detail, design, hint] = Array.from(el.children);
    if (title) title.textContent = info.title;
    if (detail) detail.textContent = info.detail;
    if (design) design.textContent = info.design ?? "";
    if (hint) hint.textContent = info.hint;
    el.style.display = "block";
    // to the left of the mouse on the right half, so that the side panel does not cover it
    const left = x > (box?.width ?? Infinity) / 2 ? x - el.offsetWidth - 12 : x + 16;
    el.style.transform = `translate(${left}px, ${y + 18}px)`;
  }, []);

  // Screen-space labels (projected from 3D each frame by <LabelProjector/>).
  const [hover, setHover] = useState<Hover | null>(null);
  const labelEls = useRef(new Map<string, HTMLDivElement>());
  const messageEl = useRef<HTMLSpanElement>(null);
  const labels: Label[] = [];
  if (area === "All") {
    for (const d of lite) {
      const [x, z] = toLocal(center, (d.bounds.south + d.bounds.north) / 2, (d.bounds.west + d.bounds.east) / 2);
      const n = results.filter((r) => r.tower.area === d.area).length;
      labels.push({
        key: `area:${d.area}`,
        at: [x, terrain.at(x, z) + 420, z],
        interactive: true,
        node: (
          <button
            type="button"
            onClick={() => props.onSelectArea(d.area)}
            className="flex items-baseline gap-1.5 rounded-lg bg-neutral-900/85 px-1.5 py-0.5 whitespace-nowrap md:px-2.5 md:py-1 text-white shadow-lg ring-1 ring-white/15 backdrop-blur hover:bg-orange-500 focus-visible:bg-orange-500"
          >
            <span className="text-xs font-semibold md:text-sm">{d.area}</span>
            <span className="hidden text-[11px] text-white/80 md:inline" title={`Ground height above sea level: about ${AREA_HEIGHT[d.area].typical} m, mostly ${AREA_HEIGHT[d.area].low} to ${AREA_HEIGHT[d.area].high} m`}>
              {AREA_HEIGHT[d.area].typical} m
            </span>
            {n > 0 && <span className="rounded-full bg-white/20 px-1.5 text-[10px] font-semibold" title={`${n} tower${n === 1 ? "" : "s"} with listings`}>{n}</span>}
          </button>
        ),
      });
    }
  }
  for (const t of towers) {
    const isSel = t.result.tower.id === selectedTowerId;
    const towerLift = isSel && selectedFloor !== null ? lift : 0;
    labels.push({
      key: `tower:${t.result.tower.id}`,
      at: [t.pos[0], t.base + t.height + towerLift + 18, t.pos[1]],
      interactive: true,
      node: (
        <button
          type="button"
          onClick={() => onSelectTower(t.result.tower.id)}
          className={`rounded-md px-2.5 py-1 text-xs font-semibold whitespace-nowrap shadow-lg ring-1 ${isSel ? "bg-orange-500 text-white ring-orange-300/60" : "bg-neutral-900/85 text-white ring-white/15 backdrop-blur hover:bg-neutral-800"}`}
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
          at: [t.pos[0], t.base + (selectedFloor - 1) * t.fh + lift / 2 + (lift ? 2 : 6), t.pos[1]],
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
        at: [t.pos[0], t.base + (hover.floor - 1) * t.fh + 1.5, t.pos[1]],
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
      <Canvas
        key={gpuResets}
        shadows
        // full screen resolution (up to 2x on high-density screens, within the pixel budget)
        dpr={[1, maxDpr]}
        onCreated={({ gl }) => {
          gl.domElement.addEventListener("webglcontextlost", (e) => {
            e.preventDefault();
            setGpuLost(true);
          });
        }}
        // the effect composer does the anti-aliasing (MSAA), so the canvas itself needs none
        gl={{ antialias: false, stencil: false, powerPreference: "high-performance" }}
        camera={{ fov: 45, near: 5, far: 90000, position: area === "All" ? [-radius * 2, radius * 2, radius * 2] : [radius * 0.6, radius * 0.5, radius * 0.8] }}
      >
        <Scene {...props} streets={streets} streetNames={streetNames} pickedStreet={pickedStreet} streetLayer={streetLayer} onPickStreet={setStreetPick} terrain={terrain} city={city} center={center} radius={radius} towers={towers} skip={skip} hover={hover} onHover={setHover} labels={labels} labelEls={labelEls} messageEl={messageEl} onBuildingHover={onBuildingHover} focus={focus} onFocus={onFocus} lite={around} extras={extras} facts={facts} trees={trees} standIn={own} modelUrl={modelUrl} onModelReady={setReadyUrl} districtIndex={districtIndex} districtItems={districtItems} buildings={districtWorld} look={look} heights={showHeights} lift={lift} district={district} lowGpu={lowGpu} onTilesError={setTilesError} onGoogleAttribution={setGoogleAttribution} />
      </Canvas>
      {gpuLost && (
        <div className="absolute inset-0 z-30 grid place-items-center bg-neutral-950/70 backdrop-blur-sm">
          <div className="max-w-sm rounded-2xl bg-neutral-900/95 px-5 py-4 text-center text-sm text-neutral-200 shadow-2xl ring-1 ring-white/10">
            {gpuResets >= MAX_GPU_RESETS ? (
              <>
                <p className="font-semibold text-white">The 3D view stopped</p>
                <p className="mt-1 text-neutral-400">Your graphics card ran out of memory. Close other heavy tabs, then reload.</p>
                <button type="button" onClick={() => window.location.reload()} className="mt-3 rounded-full bg-orange-500 px-4 py-1.5 font-medium text-white hover:bg-orange-400">
                  Reload
                </button>
              </>
            ) : (
              <p>Graphics memory ran out — restarting the 3D view in a lighter mode…</p>
            )}
          </div>
        </div>
      )}
      <div ref={streetLayer} aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden" />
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
      <div ref={tipRef} className="pointer-events-none absolute top-0 left-0 z-20 max-w-xs rounded-lg bg-neutral-900/90 px-3 py-2 shadow-2xl ring-1 ring-white/15 backdrop-blur" style={{ display: "none" }}>
        <p className="text-sm font-semibold text-white" />
        <p className="text-xs text-neutral-300" />
        <p className="text-xs text-neutral-400" />
        <p className="mt-1 text-[11px] text-orange-300" />
      </div>
      {showHeights && (
        <div data-keep-clear className={`pointer-events-none absolute right-3 bottom-[23.75rem] z-10 rounded-2xl bg-neutral-900/85 px-3 py-1.5 text-xs text-neutral-300 shadow-lg ring-1 ring-white/10 backdrop-blur transition-[right] duration-300 ease-out md:right-[calc(var(--panel,400px)+16px)] md:bottom-[15.25rem] ${waiting ? "max-md:hidden" : ""}`}>
          <HeightLegend />
          {area === "All" ? (
            <span className="hidden md:inline">⛰️ Metres next to each name: ground above sea level</span>
          ) : (
            <>
              ⛰️ {area}: ground about <span className="font-semibold text-white">{AREA_HEIGHT[area].typical} m above sea level</span>
              <span className="hidden md:inline"> · mostly {AREA_HEIGHT[area].low}–{AREA_HEIGHT[area].high} m</span>
            </>
          )}
        </div>
      )}
      {focus && !chosen && (
        <div className="pointer-events-none absolute inset-x-0 bottom-44 z-10 flex justify-center md:bottom-24">
          <span className="pointer-events-auto flex items-center gap-2 rounded-full bg-neutral-900/90 py-1.5 pr-1.5 pl-4 text-sm text-white shadow-xl ring-1 ring-orange-400/50 backdrop-blur">
            <span className="h-2 w-2 rounded-full bg-orange-500" />
            Rotating around <span className="max-w-[14rem] truncate font-semibold">{focus.name}</span>
            <button type="button" onClick={clearFocus} className="rounded-full px-2 py-0.5 text-neutral-300 hover:bg-white/10 hover:text-white" aria-label="Stop rotating around this building">
              ✕
            </button>
          </span>
        </div>
      )}
      {pickedStreet && (
        <div className="pointer-events-none absolute inset-x-0 top-[11rem] z-10 flex justify-center px-3 md:right-[var(--panel,400px)]">
          <span data-keep-clear className="pointer-events-auto flex max-w-full items-center gap-2 rounded-2xl bg-neutral-900/90 py-1.5 pr-1.5 pl-4 text-sm text-white shadow-xl ring-1 ring-orange-400/50 backdrop-blur" role="status">
            <span className="h-2 w-2 shrink-0 rounded-full bg-orange-500" />
            <span className="min-w-0">
              <span className="block truncate font-semibold">{pickedStreet.name}</span>
              {(pickedStreet.also ?? pickedStreet.formerly) && (
                <span className="block truncate text-xs text-neutral-300">{pickedStreet.also ? `Also called ${pickedStreet.also}` : `Formerly ${pickedStreet.formerly}`}</span>
              )}
            </span>
            <button type="button" onClick={() => setStreetPick(null)} className="rounded-full px-2 py-0.5 text-neutral-300 hover:bg-white/10 hover:text-white" aria-label="Stop lighting up this street">
              ✕
            </button>
          </span>
        </div>
      )}
      <div className="pointer-events-none absolute right-3 bottom-[20.5rem] z-10 flex gap-2 [&>*]:pointer-events-auto transition-[right] duration-300 ease-out md:right-[calc(var(--panel,400px)+16px)] md:bottom-[12rem]">
        {look !== "real" && area !== "All" && (
          <button
            type="button"
            data-keep-clear
            aria-pressed={streetNames}
            onClick={() => setStreetNames((on) => !on)}
            title="Write the names on the streets"
            className={`rounded-full px-3 py-2 text-sm font-medium shadow-lg ring-1 ring-white/10 backdrop-blur ${streetNames ? "bg-orange-500 text-white" : "bg-neutral-900/85 text-neutral-300 hover:bg-neutral-800"}`}
          >
            Street names
          </button>
        )}
        {look !== "real" && (
          <button
            type="button"
            data-keep-clear
            aria-pressed={heights}
            onClick={() => setHeights((on) => !on)}
            title="Colour the ground by its height above the sea"
            className={`rounded-full px-3 py-2 text-sm font-medium shadow-lg ring-1 ring-white/10 backdrop-blur ${heights ? "bg-orange-500 text-white" : "bg-neutral-900/85 text-neutral-300 hover:bg-neutral-800"}`}
          >
            Heights
          </button>
        )}
        {googleMapsKey && (
          <button
            type="button"
            data-keep-clear
            aria-pressed={look === "real"}
            disabled={tilesError !== null}
            onClick={() => setRealistic((on) => !on)}
            title="Google's 3D imagery"
            className={`rounded-full px-3 py-2 text-sm font-medium shadow-lg ring-1 ring-white/10 backdrop-blur disabled:opacity-40 ${look === "real" ? "bg-orange-500 text-white" : "bg-neutral-900/85 text-neutral-300 hover:bg-neutral-800"}`}
          >
            Realistic
          </button>
        )}
      </div>
      {tilesError && (
        <div className="pointer-events-none absolute inset-x-0 top-64 flex justify-center">
          <span className="max-w-xl rounded-2xl bg-neutral-900/85 px-4 py-2 text-center text-sm text-rose-300 ring-1 ring-rose-400/30 backdrop-blur-xl">Realistic buildings unavailable ({tilesError}). Check that Map Tiles API is enabled for your Google key. Showing the model city.</span>
        </div>
      )}
      {waiting && <ModelStatus key={modelUrl} pill={messageEl} url={modelUrl} area={area} onRetry={() => setModelTry((n) => n + 1)} />}
      {look !== "real" && area !== "All" && load.status === "loading" && !district && (
        <div className="pointer-events-none absolute inset-x-0 bottom-28 flex justify-center md:bottom-10">
          <span className="rounded-full bg-neutral-900/85 px-4 py-2 text-sm text-neutral-200 ring-1 ring-white/10 backdrop-blur-xl">Building the 3D city from OpenStreetMap… the first load of an area can take up to a minute.</span>
        </div>
      )}
      {load.status === "error" && !district && (
        <div className="pointer-events-none absolute inset-x-0 bottom-28 flex justify-center md:bottom-10">
          <span className="max-w-xl rounded-2xl bg-neutral-900/85 px-4 py-2 text-center text-sm text-rose-300 ring-1 ring-rose-400/30 backdrop-blur-xl">{load.message}. Showing your towers only.</span>
        </div>
      )}
      <p data-credits className="pointer-events-none absolute bottom-1 left-2 max-w-[60%] text-[10px] text-white/80 drop-shadow">
        {look === "real" ? `3D imagery © Google${googleAttribution ? ` · ${googleAttribution}` : ""} · Footprints © OpenStreetMap contributors` : "Buildings & streets © OpenStreetMap contributors · Some building heights: Google Open Buildings (CC BY 4.0) · Bay, rivers & skyline: Overture Maps Foundation, ESA WorldCover · Land from above & open ground: modified Copernicus Sentinel data 2026 · Ground heights: Copernicus DEM © DLR/Airbus, provided by the EU and ESA"}
      </p>
    </div>
  );
}

/** The site's own detailed city, or Google's 3D imagery (only offered with a key). */
type Look = "real" | "model";

/** Shows (or hides, with null) the building-name tooltip at a pointer position. */
export type BuildingHover = (info: HoverInfo | null, clientX: number, clientY: number) => void;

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

/** What the site draws and moves itself in a district: trees (flat list, see Trees) and roads for the traffic. */
interface SceneExtras {
  trees: number[];
  roads: SceneRoad[];
}

const NO_TREES: number[] = [];

function parseScene(v: unknown): SceneExtras | null {
  if (typeof v !== "object" || v === null) return null;
  const { trees, roads } = v as { trees?: unknown; roads?: unknown };
  if (!Array.isArray(trees) || !Array.isArray(roads)) return null;
  const isRoad = (r: unknown): r is SceneRoad =>
    typeof r === "object" && r !== null && typeof (r as SceneRoad).w === "number" && typeof (r as SceneRoad).o === "number" && Array.isArray((r as SceneRoad).p);
  const real = roads.filter(isRoad);
  return { trees: treesOffRoads(trees as number[], real), roads: real };
}

/** The real ground in studio coordinates: height of the scene's own 0 above the sea, and the ground at a point. */
interface Terrain {
  ground: Ground | null;
  datum: number;
  at: (x: number, z: number) => number;
}

/** Latitude and longitude of a point in metres from the centre (the inverse of toLocal). */
function toPlace(center: { lat: number; lng: number }, x: number, z: number): { lat: number; lng: number } {
  return { lat: center.lat - z / 110_540, lng: center.lng + x / (111_320 * Math.cos((center.lat * Math.PI) / 180)) };
}

interface SceneProps extends CityStudioProps {
  terrain: Terrain;
  /** Light versions of the districts that are not open. */
  lite: LiteDistrict[];
  /** The open district's light version, while its detailed model is on its way. */
  standIn: LiteDistrict | null;
  modelUrl: string | null;
  onModelReady: (url: string) => void;
  extras: SceneExtras | null;
  facts: StreetFacts | null;
  trees: number[];
  /** The named streets of the open district (null while loading). */
  streets: Street[] | null;
  streetNames: boolean;
  pickedStreet: Street | null;
  streetLayer: RefObject<HTMLDivElement | null>;
  onPickStreet: (s: Street) => void;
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
  /** The loading message, which the labels keep clear of. */
  messageEl: RefObject<HTMLSpanElement | null>;
  onBuildingHover: BuildingHover;
  focus: Focus | null;
  onFocus: BuildingPick;
  /** Hover/click lookup for the Blender district's buildings (model coordinates). */
  districtIndex: FootprintIndex | null;
  districtItems: NamedFootprint[] | null;
  /** Footprints of the open district in studio coordinates. */
  buildings: NamedFootprint[] | null;
  look: Look;
  /** Colour the ground by its height above the sea. */
  heights: boolean;
  lift: number;
  onTilesError: (message: string) => void;
  onGoogleAttribution: (text: string) => void;
  /** The WebGL context was lost before: lighter effects. */
  lowGpu: boolean;
}

/**
 * The city does not move, so its shadow map (a 4096² render of every building) is redrawn only when
 * something changes: the sun, the look, a selection (for a second, while the cutaway animates), or
 * the scene's content (a model or tile set finishing loading), instead of on every frame.
 */
function StaticShadows({ version }: { version: string }) {
  const pending = useRef(0);
  const meshes = useRef(-1);
  const tick = useRef(0);
  useEffect(() => {
    pending.current = 75;
  }, [version]);
  useFrame(({ gl, scene }) => {
    gl.shadowMap.autoUpdate = false;
    // twice a second, a cheap check for meshes added or removed
    if (tick.current++ % 30 === 0) {
      let n = 0;
      scene.traverseVisible((o) => {
        if ((o as THREE.Mesh).isMesh) n++;
      });
      if (n !== meshes.current) {
        meshes.current = n;
        pending.current = Math.max(pending.current, 2);
      }
    }
    if (shadowsStale.value && tick.current % 10 === 0) {
      shadowsStale.value = false;
      pending.current = Math.max(pending.current, 1);
    }
    if (pending.current > 0) {
      pending.current--;
      gl.shadowMap.needsUpdate = true;
    }
  });
  return null;
}

/**
 * Runs the clock of everything that moves in the shaders (water, clouds, leaves, traffic), and keeps the
 * near plane as far out as the camera's height allows: it gives the distance its depth precision, so
 * water, terrain and district pictures kilometres away do not flicker through each other.
 */
function Clock() {
  useFrame(({ camera }, dt) => {
    atmosphere.uTime.value += Math.min(dt, 0.1);
    const near = THREE.MathUtils.clamp(camera.position.y * 0.05, 2, 150);
    if (camera instanceof THREE.PerspectiveCamera && Math.abs(near - camera.near) > camera.near * 0.1) {
      camera.near = near;
      camera.updateProjectionMatrix();
    }
  });
  return null;
}

const LOW_HAZE = 1.7; // Manila's air near the ground: towers 5 km away are already blue-grey
const HIGH_HAZE = 0.6; // from above the city one looks through less of it

/** Among the buildings the air is thick; it clears as the camera climbs above the city. */
function LowHaze({ density }: { density: number }) {
  useFrame(({ scene, camera }) => {
    if (scene.fog instanceof THREE.FogExp2) scene.fog.density = density * THREE.MathUtils.lerp(LOW_HAZE, HIGH_HAZE, THREE.MathUtils.smoothstep(camera.position.y, 200, 1200));
  });
  return null;
}

/** Thins the haze as the camera climbs, so that the whole metro stays clear from far above. */
function HighHaze({ density }: { density: number }) {
  useFrame(({ scene, camera }) => {
    if (scene.fog instanceof THREE.FogExp2) scene.fog.density = density * Math.min(1, 7500 / Math.max(1, camera.position.y)) ** 0.8;
  });
  return null;
}

/** Keeps the camera out of the hills. */
function OverGround({ at }: { at: Terrain["at"] }) {
  useFrame(({ camera }) => {
    const least = at(camera.position.x, camera.position.z) + 2;
    if (camera.position.y < least) camera.position.y = least;
  });
  return null;
}

/** Space kept between area names, in pixels. */
const LABEL_GAP = 4;
/** An area name goes at most this far (px) from its place to find a free spot; beyond that it is left out. */
const LABEL_REACH = 190;
/** How often (ms) the bars, buttons and panel that area names keep clear of are measured. */
const LABEL_MEASURE_MS = 250;

/** Moves the HTML labels to where their 3D anchor points are on screen. `apart`: names keep clear of each other and of everything marked `data-keep-clear` (bars, buttons, the panel), each in the free spot nearest to its place. While the loading message shows, labels under it move to just below it. */
function LabelProjector({ labels, labelEls, messageEl, apart }: { labels: Label[]; labelEls: RefObject<Map<string, HTMLDivElement>>; messageEl: RefObject<HTMLSpanElement | null>; apart: boolean }) {
  const camera = useThree((st) => st.camera);
  const size = useThree((st) => st.size);
  const v = useMemo(() => new THREE.Vector3(), []);
  const sizes = useRef(new WeakMap<HTMLElement, { w: number; h: number }>());
  const bars = useRef<{ at: number; rects: Rect[] }>({ at: -Infinity, rects: [] });
  const shifts = useRef(new WeakMap<HTMLElement, { to: Shift; at: Shift }>());
  const solved = useRef<{ view: string; tidy: boolean; spots: { el: HTMLElement; x: number; y: number }[] }>({ view: "", tidy: false, spots: [] });
  useFrame(({ gl }, dt) => {
    const message = messageEl.current;
    const now = performance.now();
    const measure = apart && now - bars.current.at > LABEL_MEASURE_MS;
    const spots: { el: HTMLDivElement; x: number; y: number; w: number; h: number; shown: boolean }[] = [];
    for (const l of labels) {
      const el = labelEls.current.get(l.key);
      if (!el) continue;
      v.set(l.at[0], l.at[1], l.at[2]).project(camera);
      let box = sizes.current.get(el);
      if (message || measure || (apart && !box)) {
        box = { w: el.offsetWidth, h: el.offsetHeight }; // again and again: texts may change
        sizes.current.set(el, box);
      }
      spots.push({ el, x: ((v.x + 1) / 2) * size.width, y: ((1 - v.y) / 2) * size.height, w: box?.w ?? 0, h: box?.h ?? 0, shown: v.z <= 1 && v.z >= -1 });
    }
    if (apart) {
      if (measure) {
        const view = gl.domElement.getBoundingClientRect();
        bars.current = {
          at: now,
          rects: [...document.querySelectorAll("[data-keep-clear]")].map((el) => {
            const r = el.getBoundingClientRect();
            return { left: r.left - view.left, right: r.right - view.left, top: r.top - view.top, bottom: r.bottom - view.top };
          }).filter((r) => r.right > r.left && r.bottom > r.top),
        };
      }
      // names of places out of view stay out
      for (const s of spots) if (s.x < 0 || s.x > size.width || s.y < 0 || s.y > size.height) s.shown = false;
      const seen = spots.filter((s) => s.shown);
      // Worked out again when the bars and names are measured, and when names come into view or leave it: only
      // roughly while the view moves (names travel with the map in between), properly once it rests.
      const before = solved.current;
      const changed = seen.length !== before.spots.length || seen.some((s, i) => s.el !== before.spots[i].el);
      if (changed || measure) {
        const view = JSON.stringify([size.width, size.height, bars.current.rects, seen.map((s) => [Math.round(s.w), Math.round(s.h)])]);
        const rests = !changed && view === before.view && seen.every((s, i) => Math.abs(s.x - before.spots[i].x) < 1 && Math.abs(s.y - before.spots[i].y) < 1);
        if (!rests || !before.tidy) {
          const last = seen.map((s) => shifts.current.get(s.el)?.to);
          placeAll(seen, bars.current.rects, size, LABEL_GAP, LABEL_REACH, last, rests).forEach((to, i) => {
            const { el } = seen[i];
            if (!to) shifts.current.delete(el);
            else shifts.current.set(el, { to, at: shifts.current.get(el)?.at ?? to });
          });
        }
        solved.current = { view, tidy: rests, spots: seen.map((s) => ({ el: s.el, x: s.x, y: s.y })) };
      }
      const blend = 1 - Math.exp(-dt * 10);
      for (const s of seen) {
        const shift = shifts.current.get(s.el);
        if (!shift) {
          s.shown = false;
          continue;
        }
        // glide to a new spot instead of jumping
        const { to, at } = shift;
        shift.at = Math.hypot(to[0] - at[0], to[1] - at[1]) < 0.5 ? to : [at[0] + (to[0] - at[0]) * blend, at[1] + (to[1] - at[1]) * blend];
        s.x += shift.at[0];
        s.y += shift.at[1];
      }
    }
    if (message) {
      const view = gl.domElement.getBoundingClientRect(), m = message.getBoundingClientRect();
      const left = m.left - view.left, right = m.right - view.left, top = m.top - view.top, bottom = m.bottom - view.top;
      const seen = spots.filter((s) => s.shown).sort((a, b) => a.y - b.y);
      for (const s of seen) {
        if (s.x + s.w / 2 <= left || s.x - s.w / 2 >= right || s.y + s.h / 2 <= top || s.y - s.h / 2 >= bottom) continue;
        s.y = bottom + s.h / 2 + LABEL_GAP;
        // and below any label that is there already
        for (const o of seen.filter((l) => l !== s).sort((a, b) => a.y - b.y)) {
          const need = (s.h + o.h) / 2 + LABEL_GAP;
          if (Math.abs(s.x - o.x) < (s.w + o.w) / 2 + LABEL_GAP && Math.abs(s.y - o.y) < need) s.y = o.y + need;
        }
      }
    }
    for (const { el, x, y, shown } of spots) {
      // write to the DOM only when a label moves, so a still camera costs no style recalculation
      const next = shown ? `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)` : "hidden";
      if (el.dataset.at === next) continue;
      el.dataset.at = next;
      if (next === "hidden") {
        el.style.visibility = "hidden";
        continue;
      }
      el.style.transform = next;
      el.style.visibility = "visible";
    }
  });
  return null;
}

interface PlacedTower {
  result: TowerResult;
  pos: Pt;
  /** Height of its ground in the scene. */
  base: number;
  /** The building of the district it stands in. */
  osm?: string;
  footprint: Pt[];
  /** Height of one floor in meters: the standard 3.1 m, or the real building's height / its floors. */
  fh: number;
  height: number;
  /** Stands on a building of the Blender district, so only floor bands are drawn around it. */
  onReal: boolean;
}

function defaultFootprint([x, z]: Pt): Pt[] {
  const s = 17;
  return [[x - s, z - s], [x + s, z - s], [x + s, z + s], [x - s, z + s]];
}

function Scene({ area, terrain, lite, standIn, modelUrl, onModelReady, extras, facts, trees, streets, streetNames, pickedStreet, streetLayer, onPickStreet, city, center, radius, towers, skip, hover, onHover, labels, labelEls, messageEl, onBuildingHover, focus, onFocus, districtIndex, districtItems, buildings, look, heights, lift, district, lowGpu, onTilesError, onGoogleAttribution, googleMapsKey, selectedTowerId, selectedFloor, hour, homeSignal, onSelectTower, onSelectFloor }: SceneProps) {
  const controls = useRef<CameraControls>(null);
  const lightPreset = presetAt(hour);
  const light = lightAt(hour);
  // Bay, rivers, hills and the far skyline around the district (not under Google's own 3D tiles).
  const [surroundings, setSurroundings] = useState<SurroundingsData | null>(null);
  const showSurroundings = look !== "real";
  const hasGround = showSurroundings && surroundings !== null;
  const isAll = area === "All";
  const size = useThree((st) => st.size);
  const mainZone = useMemo<Zone | null>(
    () => (isAll ? null : district?.bounds ? { kind: "box", ...district.bounds } : { kind: "circle", lat: center.lat, lng: center.lng, radius: radius * 1.05 }),
    [isAll, district, center.lat, center.lng, radius],
  );
  const liteZones = useMemo(() => lite.map((d): Zone => ({ kind: "box", ...d.bounds })), [lite]);
  // Neighbouring districts overlap a little (Makati and BGC): the open one wins.
  const inMain = useMemo(() => {
    const b = isAll ? null : district?.bounds;
    if (!b) return null;
    const [x0, z1] = toLocal(METRO_ORIGIN, b.south, b.west);
    const [x1, z0] = toLocal(METRO_ORIGIN, b.north, b.east);
    return (x: number, z: number) => x > x0 && x < x1 && z > z0 && z < z1;
  }, [isAll, district]);
  setAtmosphere(light);
  const districtAt = useMemo<[number, number, number]>(() => {
    const [x, z] = toLocal(center, METRO_ORIGIN.lat, METRO_ORIGIN.lng);
    return [x, -terrain.datum, z];
  }, [center, terrain.datum]);
  const { ground } = terrain;
  const heightsOn = useMemo(() => (heights && ground ? { ground, center, datum: terrain.datum } : null), [heights, ground, center, terrain.datum]);

  const cityGeo = useMemo(() => (city ? withBoundsTree(buildCity(city.buildings.filter((b) => !skip.has(b.id)))) : null), [city, skip]);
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

  // Hover: name the OpenStreetMap building under the mouse.
  const cityIndex = useMemo(() => (city ? new FootprintIndex(city.buildings.filter((b) => !skip.has(b.id))) : null), [city, skip]);
  const hoverCity = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    const b = cityIndex?.find(e.point.x, e.point.z);
    onBuildingHover(b ? describeBuilding(b) : null, e.nativeEvent.clientX, e.nativeEvent.clientY);
  };
  const leaveCity = (e: ThreeEvent<PointerEvent>) => onBuildingHover(null, e.nativeEvent.clientX, e.nativeEvent.clientY);
  const pickCity = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > CLICK_PX) return; // that was a drag to rotate, not a click
    const b = cityIndex?.find(e.point.x, e.point.z);
    if (!b) return;
    e.stopPropagation();
    onFocus(focusFor(b, b.pts));
  };

  const wallMaps = useMemo(() => ({ day: windowTexture(false), lit: windowTexture(true) }), []);
  useEffect(() => () => {
    wallMaps.day.dispose();
    wallMaps.lit.dispose();
  }, [wallMaps]);

  // Camera: overview of the area, or a close orbit around the selected tower.
  const selected = towers.find((t) => t.result.tower.id === selectedTowerId) ?? null;
  const selectedKey = selected ? `${selected.result.tower.id}:${selected.pos.join(",")}:${selected.base.toFixed(1)}` : null;
  useEffect(() => {
    const c = controls.current;
    if (!c) return;
    if (selected) {
      const [x, z] = selected.pos;
      const h = selected.height;
      // Aim at the selected floor (or the tower's upper half) from a 3/4 view.
      const fy = selectedFloor !== null ? (selectedFloor - 1) * selected.fh + lift / 2 : h * 0.62;
      const d = selectedFloor !== null ? 150 : h * 1.15 + 120;
      const reach = d * Math.SQRT2;
      const eye = fy + d * (selectedFloor !== null ? 0.35 : 0.22);
      const side = buildings ? clearSide(buildings, selected.footprint, [x, z], fy, reach, eye) : Math.PI / 4;
      void c.setLookAt(x + Math.cos(side) * reach, selected.base + eye, z + Math.sin(side) * reach, x, selected.base + fy, z, true);
    } else if (isAll) {
      const { position, target } = frameMetro(AREAS.map((a) => toLocal(center, AREA_CENTER[a].lat, AREA_CENTER[a].lng)), size.width, size.height, 45);
      void c.setLookAt(...position, ...target, true);
    } else {
      void c.setLookAt(radius * 0.6, radius * 0.5, radius * 0.8, 0, 0, 0, true);
    }
    // selectedKey captures the tower identity and position.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey, selectedFloor, homeSignal, radius, area]);

  // The chosen building becomes the orbit centre: keep the current viewing angle (or the nearest one from
  // which nothing hides it), fly the target to its middle and pull the camera in or out to frame it.
  const focusBase = focus && !city ? terrain.at(focus.x, focus.z) : 0;
  const focusId = focus ? `${focus.x.toFixed(1)},${focus.z.toFixed(1)},${focusBase.toFixed(1)}` : null;
  useEffect(() => {
    const c = controls.current;
    if (!c || !focus) return;
    const pos = c.getPosition(new THREE.Vector3());
    const off = pos.sub(c.getTarget(new THREE.Vector3()));
    const len = off.length() || 1;
    const d = Math.min(Math.max(len, focus.h + 70), focus.h * 1.6 + 320);
    off.multiplyScalar(d / len);
    const ty = focus.h * 0.5;
    // high enough to look over the roofs beside a low building
    const up = Math.max(off.y, focus.h < 40 ? d * 0.45 : 0);
    const reach = Math.hypot(off.x, off.z) || 1;
    const now = Math.atan2(off.z, off.x);
    const side = buildings ? clearSide(buildings, focus.pts, [focus.x, focus.z], ty, reach, ty + up, now) : now;
    void c.setLookAt(focus.x + Math.cos(side) * reach, focusBase + ty + up, focus.z + Math.sin(side) * reach, focus.x, focusBase + ty, focus.z, true);
    // focusId captures the building.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId]);
  const focusGeo = useMemo(() => (focus ? outlineGeometry(focus.pts, focus.h) : null), [focus]);
  useEffect(() => () => focusGeo?.dispose(), [focusGeo]);

  const procedural = (
    <>
      {/* hidden, not unmounted, once the surroundings' terrain takes over (unmounting upsets textures) */}
      <mesh rotation-x={-Math.PI / 2} receiveShadow visible={!hasGround}>
        <planeGeometry args={[radius * 6, radius * 6]} />
        <meshStandardMaterial color={GROUND[lightPreset]} roughness={1} />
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
        <group onPointerMove={hoverCity} onPointerOut={leaveCity} onClick={pickCity}>
          <mesh geometry={cityGeo.walls} castShadow receiveShadow>
            <meshStandardMaterial map={wallMaps.day} emissiveMap={wallMaps.lit} emissive="#ffffff" emissiveIntensity={light.windows} roughness={0.55} metalness={0.15} />
          </mesh>
          <mesh geometry={cityGeo.roofs} castShadow receiveShadow>
            <meshStandardMaterial color={lightPreset === "night" ? "#3b3f46" : "#bdb7ad"} roughness={0.9} />
          </mesh>
        </group>
      )}
      {!city && !hasGround && <gridHelper args={[radius * 4, 80, "#64748b", "#334155"]} position={[0, 0.2, 0]} />}
    </>
  );

  return (
    <>
      {hasGround ? (
        // Manila haze: the city stays crisp, the bay and the mountains fade into the sky
        <fogExp2 attach="fog" args={[light.fog, isAll ? light.haze * 0.24 : light.haze]} />
      ) : (
        <fog attach="fog" args={[light.fog, radius * 1.2, radius * 4]} />
      )}
      {isAll && hasGround && <HighHaze density={light.haze * 0.24} />}
      {!isAll && hasGround && <LowHaze density={light.haze} />}
      <SkyDome radius={60000} />
      {light.stars > 0.05 && <Stars radius={30000} depth={8000} count={320} factor={380} saturation={0} fade speed={0.3} />}
      {/* heights above the sea, lowered to the scene's own zero */}
      <group position-y={-terrain.datum}>
        {showSurroundings && ground && <Surroundings ground={ground} center={center} preset={lightPreset} main={mainZone} others={liteZones} windows={light.windows} onReady={setSurroundings} />}
        {showSurroundings && ground && lite.length > 0 && <LiteDistricts districts={lite} ground={ground} center={center} preset={lightPreset} windows={light.windows} hidden={inMain} />}
        {showSurroundings && ground && standIn && <LiteDistricts key={standIn.slug} districts={[standIn]} ground={ground} center={center} preset={lightPreset} windows={light.windows} hidden={null} />}
        {showSurroundings && ground && surroundings && mainZone && area !== "All" && <Outskirts data={surroundings} ground={ground} center={center} main={mainZone} others={liteZones} slug={DISTRICT_SLUG[area]} />}
      </group>
      <hemisphereLight args={[light.hemiColor, "#4a4540", light.hemi]} />
      <directionalLight
        key={radius}
        position={isAll ? [light.sun[0] * 8, light.sun[1] * 8, light.sun[2] * 8] : light.sun}
        color={light.sunColor}
        intensity={light.sunI}
        castShadow
        shadow-mapSize={[4096, 4096]}
        shadow-bias={isAll ? -0.0008 : -0.0004}
        shadow-camera-left={-radius * 1.2}
        shadow-camera-right={radius * 1.2}
        shadow-camera-top={radius * 1.2}
        shadow-camera-bottom={-radius * 1.2}
        shadow-camera-far={isAll ? 40000 : 6000}
      />
      {/* Reflections for the glass towers: the same sky (and a soft city glow), rendered locally, no downloads.
          Re-rendered each quarter hour as the time changes. */}
      <Environment key={Math.round(hour * 2)} resolution={128} frames={1} environmentIntensity={light.sky ? 0.42 : 0.5}>
        <SkyDome radius={450} follow={false} />
        <Lightformer intensity={light.sky ? 0.6 : 0.25} position={[0, -20, -60]} scale={[300, 30, 1]} color={light.fog} />
        <Lightformer intensity={light.sky ? 0.5 : 0.15} rotation-x={Math.PI / 2} position={[0, 80, 0]} scale={[300, 300, 1]} color={light.sky ? "#9fb7d6" : "#2a3350"} />
      </Environment>

      {look === "real" && googleMapsKey ? (
        <GoogleTiles key={`${center.lat},${center.lng}`} apiKey={googleMapsKey} center={center} groundAt={terrain.at} tint={light.tint} onError={onTilesError} onAttribution={onGoogleAttribution} />
      ) : isAll ? null : district && modelUrl ? (
        <ModelBoundary key={modelUrl} url={modelUrl} fallback={procedural}>
          <Suspense fallback={procedural}>
            {ground && (
              <group position-y={-terrain.datum}>
                <DistrictModel key={modelUrl} url={modelUrl} onReady={onModelReady} meta={district} ground={ground} buildings={districtItems} center={center} windows={light.windows} lightKey={Math.round(hour * 2)} names={districtIndex} ownLamps={facts !== null && hasOwnLamps(area)} onBuildingHover={onBuildingHover} onBuildingPick={onFocus} />
              </group>
            )}
            {extras && ground && (
              <group position={districtAt}>
                <Trees trees={trees} ground={ground} />
                <Traffic roads={extras.roads} ground={ground} />
                {districtItems && !lowGpu && <StreetLife roads={extras.roads} buildings={districtItems} ground={ground} />}
                {districtItems && facts && <StreetDetails area={area} facts={facts} roads={extras.roads} buildings={districtItems} ground={ground} />}
              </group>
            )}
          </Suspense>
        </ModelBoundary>
      ) : (
        procedural
      )}
      {look !== "real" && !isAll && streets && districtItems && ground && (
        <group position={districtAt}>
          <Streets streets={streets} ground={ground} buildings={districtItems} names={streetNames} picked={pickedStreet} layer={streetLayer} labelEls={labelEls} onHover={onBuildingHover} onPick={onPickStreet} />
        </group>
      )}

      {towers.map((t) => (
        <TowerModel
          key={t.result.tower.id}
          tower={t}
          selected={t.result.tower.id === selectedTowerId}
          selectedFloor={t.result.tower.id === selectedTowerId ? selectedFloor : null}
          night={lightPreset === "night"}
          overlay={look !== "model" || t.onReal}
          lift={lift}
          hover={hover?.towerId === t.result.tower.id ? hover.floor : null}
          onHover={(floor) => onHover(floor === null ? null : { towerId: t.result.tower.id, floor })}
          onSelectTower={onSelectTower}
          onSelectFloor={onSelectFloor}
        />
      ))}

      {focusGeo && (
        <lineSegments geometry={focusGeo} position-y={focusBase} renderOrder={2}>
          <lineBasicMaterial color={ACCENT} transparent opacity={0.95} depthTest={false} />
        </lineSegments>
      )}

      <StaticShadows version={`${light.sun.map((c) => Math.round(c)).join()}|${look}|${selectedTowerId ?? ""}|${selectedFloor ?? ""}`} />
      <Effects windows={light.windows} saturation={light.saturation} lowGpu={lowGpu} heights={heightsOn} />
      <LabelProjector labels={labels} labelEls={labelEls} messageEl={messageEl} apart={isAll} />
      <Clock />
      {look !== "real" && !isAll && <AutoExposure />}
      <OverGround at={terrain.at} />
      <CameraControls ref={controls} makeDefault minDistance={isAll ? 900 : 40} maxDistance={isAll ? 60000 : Math.max(radius * 4, 9000)} maxPolarAngle={Math.PI / 2 - 0.03} dollySpeed={0.6} />
      {/* priority 2: draw the gizmo over the effect composer's frame. At the default (1) the gizmo's HUD
          renders the whole city a second time, without the effects, on top of the composed frame. */}
      <GizmoHelper alignment="top-left" margin={[80, 330]} renderPriority={2}>
        <GizmoViewport axisColors={["#ef4444", "#22c55e", "#3b82f6"]} labelColor="#ffffff" />
      </GizmoHelper>
    </>
  );
}

/** Pointer travel (px) between press and release above which a click counts as a drag. */
const CLICK_PX = 5;

/** Orange box outline of a focused building: base, roof and corners. */
function outlineGeometry(pts: Pt[], h: number): THREE.BufferGeometry {
  const pos: number[] = [];
  for (const y of [0.3, h]) {
    for (let i = 0; i < pts.length; i++) {
      const [ax, az] = pts[i];
      const [bx, bz] = pts[(i + 1) % pts.length];
      pos.push(ax, y, az, bx, y, bz);
    }
  }
  for (const [x, z] of pts) pos.push(x, 0.3, z, x, h, z);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  return g;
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
  const { result, footprint, pos, base, height, fh } = tower;
  const floors = result.tower.total_floors;
  const geos = useMemo(
    () => ({
      glass: extrudeFootprint(scaleAbout(footprint, pos, 0.97), GLASS_M),
      slab: extrudeFootprint(footprint, SLAB_M),
      core: extrudeFootprint(scaleAbout(footprint, pos, 0.6), height),
      band: extrudeFootprint(scaleAbout(footprint, pos, 1.07), fh * 0.8),
    }),
    [footprint, pos, height, fh],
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
      const target = i * fh + (selectedFloor !== null && floor > selectedFloor ? lift : 0);
      g.position.y += (target - g.position.y) * k;
    });
  });

  const pick = (floor: number) => (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (!selected) onSelectTower(result.tower.id);
    else if (vacancy.has(floor)) onSelectFloor(floor);
  };

  return (
    <group position-y={base}>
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
          <group key={floor} ref={(g) => { floorRefs.current[i] = g; }} position={[0, i * fh, 0]}>
            {!overlay && <mesh geometry={geos.slab} material={slabMat} castShadow receiveShadow />}
            <mesh
              geometry={overlay ? geos.band : geos.glass}
              material={mat}
              position={[0, overlay ? fh * 0.1 : SLAB_M, 0]}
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
