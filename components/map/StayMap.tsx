"use client";

import { useEffect, useRef } from "react";
import mapboxgl, { type GeoJSONSource, type Map as MapboxMap, type Marker } from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import type { TowerResult } from "@/lib/filters";
import { formatPhp } from "@/lib/pricing";
import type { Tower } from "@/lib/types";
import { DEFAULT_CAMERA, type LightPreset } from "./camera";

export interface StayMapProps {
  accessToken: string;
  results: TowerResult[];
  selectedTowerId: string | null;
  lightPreset: LightPreset;
  /** Increment to fly the camera back to the default Makati/BGC view. */
  homeSignal: number;
  onSelectTower: (towerId: string) => void;
}

const HIGHLIGHT_SOURCE = "tower-highlight";
const HIGHLIGHT_LAYER = "tower-highlight-extrusion";
const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

/** A ~36 m square footprint around the tower, extruded to its real height. */
function towerFootprint(tower: Tower): GeoJSON.FeatureCollection {
  const dLat = 0.00017;
  const dLng = dLat / Math.cos((tower.lat * Math.PI) / 180);
  const { lat, lng } = tower;
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { height: tower.total_floors * 3.1 },
        geometry: {
          type: "Polygon",
          coordinates: [[
            [lng - dLng, lat - dLat], [lng + dLng, lat - dLat], [lng + dLng, lat + dLat], [lng - dLng, lat + dLat], [lng - dLng, lat - dLat],
          ]],
        },
      },
    ],
  };
}

function pillElement(onClick: () => void): HTMLButtonElement {
  const el = document.createElement("button");
  el.type = "button";
  el.className =
    "price-pill rounded-full border border-white/70 bg-white px-3 py-1 text-sm font-semibold text-neutral-900 shadow-lg shadow-black/20 transition-transform hover:scale-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500";
  el.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick();
  });
  return el;
}

export default function StayMap({ accessToken, results, selectedTowerId, lightPreset, homeSignal, onSelectTower }: StayMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapboxMap | null>(null);
  const styleReady = useRef(false);
  const markers = useRef(new Map<string, { marker: Marker; el: HTMLButtonElement }>());
  const onSelectRef = useRef(onSelectTower);
  const presetRef = useRef(lightPreset);

  useEffect(() => {
    onSelectRef.current = onSelectTower;
  }, [onSelectTower]);

  // Create the map once.
  useEffect(() => {
    if (!containerRef.current) return;
    mapboxgl.accessToken = accessToken;
    const markerStore = markers.current;
    const map = new mapboxgl.Map({
      container: containerRef.current,
      style: "mapbox://styles/mapbox/standard",
      ...DEFAULT_CAMERA,
      antialias: true,
      config: {
        basemap: { lightPreset: presetRef.current, show3dObjects: true, showPointOfInterestLabels: false },
      },
    });
    map.addControl(new mapboxgl.NavigationControl({ visualizePitch: true }), "bottom-left");
    map.on("style.load", () => {
      styleReady.current = true;
      map.addSource(HIGHLIGHT_SOURCE, { type: "geojson", data: EMPTY });
      map.addLayer({
        id: HIGHLIGHT_LAYER,
        type: "fill-extrusion",
        source: HIGHLIGHT_SOURCE,
        slot: "middle",
        paint: {
          "fill-extrusion-color": "#f43f5e",
          "fill-extrusion-height": ["get", "height"],
          "fill-extrusion-opacity": 0.55,
          "fill-extrusion-emissive-strength": 0.9,
        },
      });
      map.setConfigProperty("basemap", "lightPreset", presetRef.current);
    });
    mapRef.current = map;
    return () => {
      markerStore.forEach(({ marker }) => marker.remove());
      markerStore.clear();
      styleReady.current = false;
      map.remove();
      mapRef.current = null;
    };
  }, [accessToken]);

  // Sync price pills with filtered results.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const store = markers.current;
    const keep = new Set(results.map((r) => r.tower.id));
    for (const [id, { marker }] of store) {
      if (!keep.has(id)) {
        marker.remove();
        store.delete(id);
      }
    }
    for (const r of results) {
      let entry = store.get(r.tower.id);
      if (!entry) {
        const el = pillElement(() => onSelectRef.current(r.tower.id));
        const marker = new mapboxgl.Marker({ element: el, anchor: "bottom", offset: [0, -8] })
          .setLngLat([r.tower.lng, r.tower.lat])
          .addTo(map);
        entry = { marker, el };
        store.set(r.tower.id, entry);
      }
      entry.el.textContent = formatPhp(r.minRate);
      entry.el.setAttribute("aria-label", `${r.tower.name}, from ${formatPhp(r.minRate)} per night`);
      const selected = r.tower.id === selectedTowerId;
      entry.el.classList.toggle("is-selected", selected);
      entry.el.style.zIndex = selected ? "10" : "1";
    }
  }, [results, selectedTowerId]);

  // Fly to + highlight the selected tower.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const tower = results.find((r) => r.tower.id === selectedTowerId)?.tower;
    const apply = () => {
      const src = map.getSource<GeoJSONSource>(HIGHLIGHT_SOURCE);
      src?.setData(tower ? towerFootprint(tower) : EMPTY);
    };
    if (styleReady.current) apply();
    else map.once("style.load", apply);
    if (tower) {
      const desktop = window.matchMedia("(min-width: 768px)").matches;
      map.flyTo({
        center: [tower.lng, tower.lat],
        zoom: 16.6,
        pitch: 62,
        bearing: map.getBearing(),
        duration: 2200,
        essential: true,
        // Keep the building visible beside the drawer (desktop) or above the sheet (mobile).
        padding: desktop ? { top: 80, bottom: 40, left: 40, right: 420 } : { top: 120, bottom: 320, left: 20, right: 20 },
      });
    }
  }, [selectedTowerId, results]);

  // Lighting preset toggle.
  useEffect(() => {
    presetRef.current = lightPreset;
    const map = mapRef.current;
    if (map && styleReady.current) map.setConfigProperty("basemap", "lightPreset", lightPreset);
  }, [lightPreset]);

  useEffect(() => {
    if (homeSignal > 0) mapRef.current?.flyTo({ ...DEFAULT_CAMERA, duration: 1800, essential: true });
  }, [homeSignal]);

  // mapbox-gl.css gives the container `position: relative`, which would cancel `absolute inset-0`
  // and collapse it. Position a wrapper instead and let the map container fill it.
  return (
    <div className="absolute inset-0">
      <div ref={containerRef} className="h-full w-full" aria-label="3D map of Metro Manila stays" />
    </div>
  );
}
