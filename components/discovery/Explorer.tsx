"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import type { LightPreset } from "@/components/map/camera";
import { ResponsiveSheet } from "@/components/ui/ResponsiveSheet";
import { DEFAULT_FILTERS, filterTowers, type Filters } from "@/lib/filters";
import type { DiscoveryData } from "@/lib/types";
import { FallbackMap } from "./FallbackMap";
import { FilterBar } from "./FilterBar";
import { TowerHero } from "./TowerHero";
import { TowerDetails, TowerList } from "./TowerPanels";

// mapbox-gl touches `window` on import: load it only in the browser.
const StayMap = dynamic(() => import("@/components/map/StayMap"), {
  ssr: false,
  loading: () => <div className="absolute inset-0 animate-pulse bg-neutral-900" />,
});

const GoogleStayMap = dynamic(() => import("@/components/map/GoogleStayMap"), {
  ssr: false,
  loading: () => <div className="absolute inset-0 animate-pulse bg-neutral-900" />,
});

// three.js scene: browser only.
const CityStudio = dynamic(() => import("@/components/studio/CityStudio"), {
  ssr: false,
  loading: () => <div className="absolute inset-0 animate-pulse bg-neutral-900" />,
});

/** Dark glass UI (matches the studio's Clean look; orange is the one accent). */
export const GLASS = "rounded-2xl bg-neutral-900/80 shadow-2xl ring-1 ring-white/10 backdrop-blur-xl";
const PILL = "rounded-full bg-neutral-900/80 shadow-lg ring-1 ring-white/10 backdrop-blur-xl";
const ACTIVE = "bg-orange-500 text-white";
const INACTIVE = "text-neutral-300 hover:bg-white/10";

const PRESETS: LightPreset[] = ["day", "dusk", "night"];
const PRESET_ICON: Record<LightPreset, string> = { day: "☀️", dusk: "🌇", night: "🌙" };

export function Explorer({ data, googleMapsKey, mapboxToken, dataMode }: { data: DiscoveryData; googleMapsKey: string | null; mapboxToken: string | null; dataMode: "mock" | "supabase" }) {
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [selectedTowerId, setSelectedTowerId] = useState<string | null>(null);
  const [lightPreset, setLightPreset] = useState<LightPreset>("day");
  const [homeSignal, setHomeSignal] = useState(0);
  const [selectedFloor, setSelectedFloor] = useState<number | null>(null);
  const [showLabels, setShowLabels] = useState(false);
  const [view, setView] = useState<"studio" | "map">("studio");
  const [googleError, setGoogleError] = useState<string | null>(null);
  const provider: "google" | "mapbox" | "fallback" = googleMapsKey && !googleError ? "google" : mapboxToken ? "mapbox" : "fallback";

  const results = useMemo(() => filterTowers(data, filters), [data, filters]);
  const selected = results.find((r) => r.tower.id === selectedTowerId) ?? null;
  const onSelectTower = useCallback((id: string) => {
    setSelectedTowerId(id);
    setSelectedFloor(null);
  }, []);
  const onSelectTowerNone = () => {
    setSelectedTowerId(null);
    setSelectedFloor(null);
  };
  const onSelectFloor = useCallback((floor: number) => setSelectedFloor((f) => (f === floor ? null : floor)), []);

  const studioArea = selected?.tower.area ?? (filters.area !== "All" ? filters.area : "Makati");
  const hasControls = view === "studio" || provider !== "fallback";

  return (
    <div className="relative h-[100dvh] w-full overflow-hidden bg-neutral-950 text-white">
      {view === "studio" ? (
        <CityStudio
          area={studioArea}
          googleMapsKey={googleMapsKey}
          allTowers={data.towers}
          results={results}
          selectedTowerId={selected?.tower.id ?? null}
          selectedFloor={selectedFloor}
          lightPreset={lightPreset}
          homeSignal={homeSignal}
          onSelectTower={onSelectTower}
          onSelectFloor={onSelectFloor}
        />
      ) : provider === "google" && googleMapsKey ? (
        <GoogleStayMap
          apiKey={googleMapsKey}
          results={results}
          selectedTowerId={selected?.tower.id ?? null}
          selectedFloor={selectedFloor}
          homeSignal={homeSignal}
          showLabels={showLabels}
          onSelectTower={onSelectTower}
          onSelectFloor={onSelectFloor}
          onError={setGoogleError}
        />
      ) : provider === "mapbox" && mapboxToken ? (
        <StayMap
          accessToken={mapboxToken}
          results={results}
          selectedTowerId={selected?.tower.id ?? null}
          lightPreset={lightPreset}
          homeSignal={homeSignal}
          selectedFloor={selectedFloor}
          onSelectTower={onSelectTower}
          onSelectFloor={onSelectFloor}
        />
      ) : (
        <FallbackMap results={results} selectedTowerId={selected?.tower.id ?? null} onSelectTower={onSelectTower} />
      )}

      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex flex-col items-center gap-2 p-3 md:right-[400px] md:p-4">
        <div className={`pointer-events-auto flex w-full max-w-3xl items-center justify-between px-4 py-2 ${GLASS}`}>
          <Link href="/" className="font-semibold tracking-tight text-white">
            Manila<span className="text-orange-500">3D</span> Stays
          </Link>
          <nav className="flex gap-4 text-sm font-medium text-neutral-400">
            <Link href="/trips" className="hover:text-white">Trips</Link>
            <Link href="/host" className="hover:text-white">Host</Link>
          </nav>
        </div>
        <FilterBar filters={filters} onChange={setFilters} resultCount={results.length} />
        {dataMode === "mock" && (
          <span className="pointer-events-auto rounded-full bg-amber-400/15 px-3 py-1 text-xs font-medium text-amber-300 ring-1 ring-amber-300/20 backdrop-blur">
            Demo data · add Supabase keys to go live
          </span>
        )}
        {googleError && (
          <span className="pointer-events-auto max-w-xl rounded-2xl bg-rose-500/15 px-3 py-1 text-center text-xs font-medium text-rose-300 ring-1 ring-rose-300/20 backdrop-blur">
            Google 3D unavailable: {googleError} {mapboxToken ? "Showing Mapbox instead." : ""}
          </span>
        )}
      </div>

      <div className="absolute right-3 bottom-[10.5rem] z-10 flex flex-col gap-2 md:right-[416px] md:bottom-6">
        <div className={`flex self-end overflow-hidden ${PILL}`} role="radiogroup" aria-label="View">
          {(["studio", "map"] as const).map((v) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={view === v}
              onClick={() => setView(v)}
              className={`px-3 py-2 text-sm font-medium ${view === v ? ACTIVE : INACTIVE}`}
            >
              {v === "studio" ? "3D Studio" : "Map"}
            </button>
          ))}
        </div>
        {hasControls && (
          <>
            {(view === "studio" || provider === "mapbox") && (
            <div className={`flex overflow-hidden ${PILL}`} role="radiogroup" aria-label="Lighting">
              {PRESETS.map((p) => (
                <button
                  key={p}
                  type="button"
                  role="radio"
                  aria-checked={lightPreset === p}
                  onClick={() => setLightPreset(p)}
                  className={`px-3 py-2 text-sm capitalize ${lightPreset === p ? ACTIVE : INACTIVE}`}
                  title={p}
                >
                  <span aria-hidden>{PRESET_ICON[p]}</span>
                  <span className="sr-only">{p}</span>
                </button>
              ))}
            </div>
            )}
            {view === "map" && provider === "google" && (
              <button
                type="button"
                aria-pressed={showLabels}
                onClick={() => setShowLabels((v) => !v)}
                className={`self-end px-3 py-2 text-sm font-medium text-neutral-300 hover:text-white ${PILL}`}
              >
                {showLabels ? "Hide street labels" : "Show street labels"}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onSelectTowerNone();
                setHomeSignal((n) => n + 1);
              }}
              className={`self-end px-3 py-2 text-sm font-medium text-neutral-300 hover:text-white ${PILL}`}
            >
              Reset view
            </button>
          </>
        )}
      </div>

      {selected && hasControls && <TowerHero result={selected} selectedFloor={selectedFloor} />}

      <ResponsiveSheet
        focusKey={selected?.tower.id ?? null}
        onBack={selected ? () => onSelectTowerNone() : undefined}
        title={selected ? selected.tower.name : `${results.length} tower${results.length === 1 ? "" : "s"} in Metro Manila`}
        subtitle={
          selected
            ? `${selected.tower.district}, ${selected.tower.city} · ${selected.tower.total_floors} floors`
            : "Tap a price pill to fly to the building"
        }
      >
        {selected ? <TowerDetails result={selected} filters={filters} selectedFloor={selectedFloor} onSelectFloor={onSelectFloor} /> : <TowerList results={results} onSelect={onSelectTower} />}
      </ResponsiveSheet>
    </div>
  );
}
