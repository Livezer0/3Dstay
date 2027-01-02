"use client";

import { placeOf } from "@/lib/listing";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { presetAt } from "@/components/studio/timeOfDay";
import { BuildingSearch, type BuildingChoice } from "@/components/ui/BuildingSearch";
import { ResponsiveSheet } from "@/components/ui/ResponsiveSheet";
import { kindLabel, type Building } from "@/lib/buildings";
import { DEFAULT_FILTERS, filterTowers, type Filters } from "@/lib/filters";
import { onlineBooking } from "@/lib/mode";
import type { DiscoveryData } from "@/lib/types";
import { BuildingPanel } from "./BuildingPanel";
import { FallbackMap } from "./FallbackMap";
import { FilterBar } from "./FilterBar";
import { TimeBar } from "./TimeBar";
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

/** Dark glass UI (orange is the one accent). */
export const GLASS = "rounded-2xl bg-neutral-900/80 shadow-2xl ring-1 ring-white/10 backdrop-blur-xl";
const PILL = "rounded-full bg-neutral-900/80 shadow-lg ring-1 ring-white/10 backdrop-blur-xl";
const ACTIVE = "bg-orange-500 text-white";
const INACTIVE = "text-neutral-300 hover:bg-white/10";

export function Explorer({ data, googleMapsKey, mapboxToken, showDemoNotice }: { data: DiscoveryData; googleMapsKey: string | null; mapboxToken: string | null; showDemoNotice: boolean }) {
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [selectedTowerId, setSelectedTowerId] = useState<string | null>(null);
  /** A building of the 3D city without listings, clicked or searched for. Never together with a tower. */
  const [building, setBuilding] = useState<Building | null>(null);
  // Late afternoon by default: warm, low sun that shows the towers' shape best.
  const [hour, setHour] = useState(16.4);
  const [playing, setPlaying] = useState(false);
  const [homeSignal, setHomeSignal] = useState(0);
  const [selectedFloor, setSelectedFloor] = useState<number | null>(null);
  const [showLabels, setShowLabels] = useState(false);
  const [view, setView] = useState<"studio" | "map">("studio");
  const [googleError, setGoogleError] = useState<string | null>(null);
  const provider: "google" | "mapbox" | "fallback" = googleMapsKey && !googleError ? "google" : mapboxToken ? "mapbox" : "fallback";

  const results = useMemo(() => filterTowers(data, filters), [data, filters]);
  // An area nobody lists in yet, as opposed to filters that leave nothing.
  const noListings = useMemo(() => {
    const listed = new Set(data.listings.map((l) => l.unit.tower_id));
    return filters.area !== "All" && !data.towers.some((t) => t.area === filters.area && listed.has(t.id));
  }, [data, filters.area]);
  const selected = results.find((r) => r.tower.id === selectedTowerId) ?? null;
  const counts = useMemo(() => {
    const n = new Map<string, number>();
    for (const l of data.listings) n.set(l.unit.tower_id, (n.get(l.unit.tower_id) ?? 0) + 1);
    return n;
  }, [data]);
  const onSelectTower = useCallback((id: string) => {
    setSelectedTowerId(id);
    setSelectedFloor(null);
    setBuilding(null);
  }, []);
  const onSelectTowerNone = () => {
    setSelectedTowerId(null);
    setSelectedFloor(null);
    setBuilding(null);
  };
  const onBuilding = useCallback((b: Building | null) => {
    setBuilding(b);
    if (!b) return;
    setSelectedTowerId(null);
    setSelectedFloor(null);
    // stay in the district it stands in when the panel is closed again
    setFilters((f) => (f.area === b.area ? f : { ...f, area: b.area }));
  }, []);
  const onFound = (choice: BuildingChoice) => {
    if (choice.kind === "building") {
      setView("studio");
      onBuilding(choice.building);
      return;
    }
    // the tower may be hidden by the filters: what was asked for by name is always shown
    const { id, area } = choice.tower;
    if (counts.has(id)) {
      if (!results.some((r) => r.tower.id === id)) setFilters({ ...DEFAULT_FILTERS, area });
      onSelectTower(id);
      return;
    }
    setView("studio");
    onSelectTowerNone();
    setFilters((f) => ({ ...f, area }));
  };
  const onFilters = (next: Filters) => {
    if (next.area !== filters.area) setBuilding(null);
    setFilters(next);
  };
  const onSelectFloor = useCallback((floor: number) => setSelectedFloor((f) => (f === floor ? null : floor)), []);

  const studioArea = selected?.tower.area ?? filters.area;
  const hasControls = view === "studio" || provider !== "fallback";

  return (
    // --panel: the width the side drawer takes on desktop, so the bars use the whole view when it is closed.
    <div className="relative h-[100dvh] w-full overflow-hidden bg-neutral-950 text-white [--panel:400px] has-[[data-drawer=collapsed]]:[--panel:0px]">
      {view === "studio" ? (
        <CityStudio
          area={studioArea}
          googleMapsKey={googleMapsKey}
          allTowers={data.towers}
          results={results}
          selectedTowerId={selected?.tower.id ?? null}
          selectedFloor={selectedFloor}
          hour={hour}
          homeSignal={homeSignal}
          onSelectTower={onSelectTower}
          onSelectFloor={onSelectFloor}
          onSelectArea={(area) => setFilters((f) => ({ ...f, area }))}
          building={building}
          onBuilding={onBuilding}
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
          lightPreset={presetAt(hour)}
          homeSignal={homeSignal}
          selectedFloor={selectedFloor}
          onSelectTower={onSelectTower}
          onSelectFloor={onSelectFloor}
        />
      ) : (
        <FallbackMap results={results} selectedTowerId={selected?.tower.id ?? null} onSelectTower={onSelectTower} />
      )}

      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex flex-col items-center gap-2 p-3 transition-[right] duration-300 ease-out md:right-[var(--panel)] md:p-4">
        <div data-keep-clear className={`pointer-events-auto relative z-20 flex w-full max-w-4xl items-center justify-between gap-3 px-4 py-2 ${GLASS}`}>
          <Link href="/" className="shrink-0 font-semibold tracking-tight text-white">
            Manila<span className="text-orange-500">3D</span> Stays
          </Link>
          {/* on a phone the field takes the whole bar while typing */}
          <BuildingSearch dark towers={data.towers} counts={counts} onPick={onFound} className="min-w-0 flex-1 max-md:focus-within:absolute max-md:focus-within:inset-x-2 md:max-w-md" />
          <nav className="flex shrink-0 gap-4 text-sm font-medium text-neutral-400">
            {onlineBooking() && <Link href="/trips" className="hover:text-white">Trips</Link>}
            <Link href="/host" className="hover:text-white">Host</Link>
            <Link href="/contact" className="hover:text-white">Contact</Link>
          </nav>
        </div>
        <FilterBar filters={filters} onChange={onFilters} resultCount={results.length} />
        {showDemoNotice && (
          <span data-keep-clear className="pointer-events-auto rounded-full bg-amber-400/15 px-3 py-1 text-xs font-medium text-amber-300 ring-1 ring-amber-300/20 backdrop-blur">
            Demo data · add Supabase keys to go live
          </span>
        )}
        {googleError && (
          <span className="pointer-events-auto max-w-xl rounded-2xl bg-rose-500/15 px-3 py-1 text-center text-xs font-medium text-rose-300 ring-1 ring-rose-300/20 backdrop-blur">
            Google 3D unavailable: {googleError} {mapboxToken ? "Showing Mapbox instead." : ""}
          </span>
        )}
      </div>

      <div className="pointer-events-none absolute right-3 bottom-[10.5rem] z-10 flex flex-col gap-2 [&>*]:pointer-events-auto transition-[right] duration-300 ease-out md:right-[calc(var(--panel)+16px)] md:bottom-6">
        <div data-keep-clear className={`flex self-end overflow-hidden ${PILL}`} role="radiogroup" aria-label="View">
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
            <TimeBar hour={hour} onHour={setHour} playing={playing} onPlaying={setPlaying} className="w-[min(23rem,calc(100vw-1.5rem))] self-end" />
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
              data-keep-clear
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
        focusKey={selected?.tower.id ?? building?.id ?? null}
        onBack={selected || building ? () => onSelectTowerNone() : undefined}
        title={selected ? selected.tower.name : building ? (building.name ?? kindLabel(building.kind)) : `${results.length} tower${results.length === 1 ? "" : "s"} in ${filters.area === "All" ? "Metro Manila" : filters.area}`}
        subtitle={
          selected
            ? `${placeOf(selected.tower)} · ${selected.tower.total_floors} floors`
            : building
              ? `${building.city ?? building.area} · the camera circles this building`
              : noListings
              ? "Free to explore in 3D"
              : "Tap a price pill to fly to the building"
        }
      >
        {selected ? <TowerDetails result={selected} filters={filters} selectedFloor={selectedFloor} onSelectFloor={onSelectFloor} /> : building ? <BuildingPanel building={building} /> : <TowerList results={results} area={filters.area} empty={noListings} onSelect={onSelectTower} />}
      </ResponsiveSheet>
    </div>
  );
}
