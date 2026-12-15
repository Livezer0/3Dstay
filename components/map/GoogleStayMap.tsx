"use client";

import { useEffect, useRef, useState } from "react";
import { floorHeightMeters, FLOOR_HEIGHT_M, type TowerResult } from "@/lib/filters";
import { MIXED_COLOR, vacantFloors } from "@/lib/floors";
import { LISTING_COLOR } from "@/lib/listing";
import { DEFAULT_CAMERA } from "./camera";

/**
 * Google photorealistic 3D map (Map Tiles: real buildings, roads and highways).
 * Tower pins fly the camera to the building and start a slow orbit; floor pins hang at the
 * real floor height and select that floor. Any load or key problem calls onError so the
 * page can fall back to Mapbox.
 */
export interface GoogleStayMapProps {
  apiKey: string;
  results: TowerResult[];
  selectedTowerId: string | null;
  selectedFloor: number | null;
  /** Increment to fly the camera back to the default Makati/BGC view. */
  homeSignal: number;
  /** false = clean photoreal view (no street/place labels), true = labels on top. */
  showLabels: boolean;
  onSelectTower: (towerId: string) => void;
  onSelectFloor: (floor: number) => void;
  onError: (message: string) => void;
}

declare global {
  interface Window {
    __manila3dGoogleReady?: () => void;
    gm_authFailure?: () => void;
  }
}

let loader: Promise<void> | null = null;
const WATCHDOG_MS = 15_000;

function loadGoogleMaps(apiKey: string): Promise<void> {
  if (typeof google !== "undefined" && typeof google.maps?.importLibrary === "function") return Promise.resolve();
  if (loader) return loader;
  loader = new Promise<void>((resolve, reject) => {
    window.__manila3dGoogleReady = () => resolve();
    const s = document.createElement("script");
    const params = new URLSearchParams({ key: apiKey, v: "weekly", loading: "async", callback: "__manila3dGoogleReady" });
    s.src = `https://maps.googleapis.com/maps/api/js?${params.toString()}`;
    s.async = true;
    s.onerror = () => {
      loader = null;
      reject(new Error("Could not load Google Maps (network or blocked script)."));
    };
    document.head.appendChild(s);
  });
  return loader;
}

/** Mapbox zoom → Google camera range in meters (approximation at Manila's latitude). */
function zoomToRange(zoom: number): number {
  return Math.round(35_000_000 / 2 ** zoom);
}

const HOME_CAMERA: google.maps.maps3d.CameraOptions = {
  center: { lat: DEFAULT_CAMERA.center[1], lng: DEFAULT_CAMERA.center[0], altitude: 0 },
  range: zoomToRange(DEFAULT_CAMERA.zoom),
  tilt: DEFAULT_CAMERA.pitch,
  heading: DEFAULT_CAMERA.bearing,
};

/** Square ring (about 44 m across) around a tower, at a given height above ground. */
function ring(lat: number, lng: number, altitude: number): google.maps.LatLngAltitudeLiteral[] {
  const dLat = 0.0002;
  const dLng = dLat / Math.cos((lat * Math.PI) / 180);
  return [
    { lat: lat - dLat, lng: lng - dLng, altitude },
    { lat: lat - dLat, lng: lng + dLng, altitude },
    { lat: lat + dLat, lng: lng + dLng, altitude },
    { lat: lat + dLat, lng: lng - dLng, altitude },
    { lat: lat - dLat, lng: lng - dLng, altitude },
  ];
}

interface Libs {
  maps3d: google.maps.Maps3DLibrary;
  marker: google.maps.MarkerLibrary;
}

/** "#a855f7" + 0.4 → "rgba(168, 85, 247, 0.4)" */
function rgba(hex: string, alpha: number): string {
  const v = parseInt(hex.slice(1), 16);
  return `rgba(${(v >> 16) & 255}, ${(v >> 8) & 255}, ${v & 255}, ${alpha})`;
}

/** Square footprint around a tower (half-size in degrees of latitude), at a height above ground. */
function square(lat: number, lng: number, altitude: number, half: number): google.maps.LatLngAltitudeLiteral[] {
  const dLng = half / Math.cos((lat * Math.PI) / 180);
  return [
    { lat: lat - half, lng: lng - dLng, altitude },
    { lat: lat - half, lng: lng + dLng, altitude },
    { lat: lat + half, lng: lng + dLng, altitude },
    { lat: lat + half, lng: lng - dLng, altitude },
  ];
}

const INTRO_CAMERA: google.maps.maps3d.CameraOptions = {
  center: HOME_CAMERA.center,
  range: 9000,
  tilt: 35,
  heading: DEFAULT_CAMERA.bearing - 60,
};

function towerColor(r: TowerResult): string {
  const types = new Set(r.listings.map((l) => l.unit.listing_type));
  if (types.size !== 1) return MIXED_COLOR;
  const [only] = types;
  return LISTING_COLOR[only];
}

export default function GoogleStayMap({ apiKey, results, selectedTowerId, selectedFloor, homeSignal, showLabels, onSelectTower, onSelectFloor, onError }: GoogleStayMapProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<google.maps.maps3d.Map3DElement | null>(null);
  const [libs, setLibs] = useState<Libs | null>(null);
  const towerLayer = useRef<HTMLElement[]>([]);
  const floorLayer = useRef<HTMLElement[]>([]);
  const callbacks = useRef({ onSelectTower, onSelectFloor, onError });

  useEffect(() => {
    callbacks.current = { onSelectTower, onSelectFloor, onError };
  }, [onSelectTower, onSelectFloor, onError]);

  // Load the API and create the map once.
  useEffect(() => {
    let cancelled = false;
    let stopWatchdog = () => {};
    const host = hostRef.current;
    if (!host) return;
    const fail = (message: string) => {
      if (!cancelled) callbacks.current.onError(message);
    };
    // Google calls this global when the key is invalid or not allowed for this site.
    window.gm_authFailure = () => fail("Google rejected the API key (check the key, billing and allowed websites).");

    (async () => {
      try {
        await loadGoogleMaps(apiKey);
        const [maps3d, marker] = await Promise.all([
          google.maps.importLibrary("maps3d") as Promise<google.maps.Maps3DLibrary>,
          google.maps.importLibrary("marker") as Promise<google.maps.MarkerLibrary>,
        ]);
        if (cancelled) return;
        // Start high and swing in, like a drone shot, then settle on the default view.
        const map = new maps3d.Map3DElement({
          ...INTRO_CAMERA,
          mode: maps3d.MapMode.SATELLITE,
          defaultUIHidden: true,
          gestureHandling: "GREEDY",
        });
        map.style.width = "100%";
        map.style.height = "100%";
        map.addEventListener("gmp-error", () => fail("Google 3D map failed to start (Map Tiles API may be off for this key)."));
        // An invalid key or a disabled Map Tiles API does not always raise an event: if the
        // scene never finishes rendering, treat Google as unavailable.
        const watchdog = window.setTimeout(
          () => fail("the 3D scene did not load (check the key, billing, Map Tiles API and allowed websites)."),
          WATCHDOG_MS,
        );
        stopWatchdog = () => window.clearTimeout(watchdog);
        map.addEventListener("gmp-steadychange", (e) => {
          if (e.isSteady) stopWatchdog();
        });
        host.appendChild(map);
        map.flyCameraTo({ endCamera: HOME_CAMERA, durationMillis: 5000 });
        mapRef.current = map;
        setLibs({ maps3d, marker });
      } catch (e) {
        fail(e instanceof Error ? e.message : "Google Maps failed to load.");
      }
    })();

    return () => {
      cancelled = true;
      stopWatchdog();
      window.gm_authFailure = undefined;
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, [apiKey]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !libs) return;
    map.mode = showLabels ? libs.maps3d.MapMode.HYBRID : libs.maps3d.MapMode.SATELLITE;
  }, [libs, showLabels]);

  // Tower pins: one per tower with matching listings, hovering above the roof.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !libs) return;
    const { Marker3DInteractiveElement } = libs.maps3d;
    const { PinElement } = libs.marker;
    for (const el of towerLayer.current) el.remove();
    towerLayer.current = results.map((r) => {
      const selected = r.tower.id === selectedTowerId;
      const pin = new PinElement({
        background: selected ? "#f59e0b" : towerColor(r),
        borderColor: "#ffffff",
        glyphColor: "#ffffff",
        glyphText: String(r.listings.length),
        scale: selected ? 1.3 : 1.1,
      });
      const m = new Marker3DInteractiveElement({
        position: { lat: r.tower.lat, lng: r.tower.lng, altitude: r.tower.total_floors * FLOOR_HEIGHT_M + 25 },
        altitudeMode: "RELATIVE_TO_GROUND",
        extruded: true,
        drawsWhenOccluded: true,
        label: `${r.tower.name} · ${r.pillLabel}`,
        zIndex: selected ? 10 : 1,
      });
      m.append(pin);
      m.addEventListener("gmp-click", () => callbacks.current.onSelectTower(r.tower.id));
      map.append(m);
      return m;
    });
  }, [libs, results, selectedTowerId]);

  // Floor pins and rings on the selected tower: one per floor with a vacant unit.
  const selected = results.find((r) => r.tower.id === selectedTowerId) ?? null;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !libs) return;
    const { Marker3DInteractiveElement, Polyline3DElement, Polygon3DElement } = libs.maps3d;
    const { PinElement } = libs.marker;
    for (const el of floorLayer.current) el.remove();
    floorLayer.current = [];
    if (!selected) return;
    const { lat, lng } = selected.tower;
    const roof = selected.tower.total_floors * FLOOR_HEIGHT_M;

    // Glass column around the whole tower so it stands out from the city.
    const glass = new Polygon3DElement({
      outerCoordinates: square(lat, lng, roof + 4, 0.00021),
      altitudeMode: "RELATIVE_TO_GROUND",
      extruded: true,
      fillColor: "rgba(255, 255, 255, 0.10)",
      strokeColor: "rgba(255, 255, 255, 0.75)",
      strokeWidth: 1.5,
      drawsOccludedSegments: false,
    });
    map.append(glass);
    floorLayer.current.push(glass);

    for (const v of vacantFloors(selected.listings)) {
      const isSel = v.floor === selectedFloor;
      const altitude = floorHeightMeters(v.floor);
      const color = isSel ? "#f59e0b" : v.color;
      // Colored glowing plate at the vacant floor, with a bright outline.
      const plate = new Polygon3DElement({
        outerCoordinates: square(lat, lng, altitude, 0.00023),
        altitudeMode: "RELATIVE_TO_GROUND",
        fillColor: rgba(color, isSel ? 0.75 : 0.5),
        strokeColor: color,
        strokeWidth: 2,
        drawsOccludedSegments: true,
      });
      const line = new Polyline3DElement({
        path: ring(lat, lng, altitude),
        altitudeMode: "RELATIVE_TO_GROUND",
        strokeColor: color,
        strokeWidth: isSel ? 10 : 6,
        outerColor: "#ffffff",
        outerWidth: 0.3,
        drawsOccludedSegments: true,
      });
      const pin = new PinElement({ background: color, borderColor: "#ffffff", glyphColor: "#ffffff", glyphText: String(v.floor), scale: isSel ? 1.2 : 0.9 });
      const m = new Marker3DInteractiveElement({
        // Offset to the ring's corner so the pin sits on the facade, not inside the roof.
        position: { lat: lat - 0.0002, lng: lng + 0.0002 / Math.cos((lat * Math.PI) / 180), altitude },
        altitudeMode: "RELATIVE_TO_GROUND",
        drawsWhenOccluded: true,
        label: `Floor ${v.floor} · ${v.label}`,
        zIndex: isSel ? 20 : 5,
      });
      m.append(pin);
      m.addEventListener("gmp-click", () => callbacks.current.onSelectFloor(v.floor));
      map.append(plate, line, m);
      floorLayer.current.push(plate, line, m);
    }
  }, [libs, selected, selectedFloor]);

  // Fly to the selected tower, then orbit it slowly; or back home.
  const selectedId = selected?.tower.id ?? null;
  const selectedRef = useRef(selected);
  useEffect(() => {
    selectedRef.current = selected;
  }, [selected]);
  useEffect(() => {
    const map = mapRef.current;
    const target = selectedRef.current;
    if (!map || !libs || !target) return;
    const camera: google.maps.maps3d.CameraOptions = {
      center: { lat: target.tower.lat, lng: target.tower.lng, altitude: (target.tower.total_floors * FLOOR_HEIGHT_M) / 2 },
      range: Math.max(320, target.tower.total_floors * FLOOR_HEIGHT_M * 2.1),
      tilt: 72,
      heading: map.heading ?? DEFAULT_CAMERA.bearing,
    };
    map.stopCameraAnimation();
    map.flyCameraTo({ endCamera: camera, durationMillis: 3200 });
    const orbit = () => map.flyCameraAround({ camera, durationMillis: 120_000, rounds: 1 });
    map.addEventListener("gmp-animationend", orbit, { once: true });
    return () => map.removeEventListener("gmp-animationend", orbit);
  }, [libs, selectedId]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !libs || homeSignal === 0) return;
    map.stopCameraAnimation();
    map.flyCameraTo({ endCamera: HOME_CAMERA, durationMillis: 1800 });
  }, [libs, homeSignal]);

  return (
    <div className="absolute inset-0">
      <div ref={hostRef} className="h-full w-full" />
      {!libs && <div className="absolute inset-0 animate-pulse bg-slate-800" aria-label="Loading 3D map" />}
    </div>
  );
}
