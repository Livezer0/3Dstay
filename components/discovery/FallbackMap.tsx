"use client";

import type { TowerResult } from "@/lib/filters";

/** Shown when NEXT_PUBLIC_MAPBOX_TOKEN is missing: a schematic map so the app still works. */
export function FallbackMap({
  results,
  selectedTowerId,
  onSelectTower,
}: {
  results: TowerResult[];
  selectedTowerId: string | null;
  onSelectTower: (id: string) => void;
}) {
  // Fit the listed towers, but never closer than about 4 km across.
  const lngs = results.map((r) => r.tower.lng), lats = results.map((r) => r.tower.lat);
  const fit = (v: number[], fallback: number, least: number) => {
    const lo = v.length ? Math.min(...v) : fallback, hi = v.length ? Math.max(...v) : fallback;
    const pad = Math.max(0, least - (hi - lo)) / 2;
    return [lo - pad, hi + pad] as const;
  };
  const [minLng, maxLng] = fit(lngs, 121.02, 0.04);
  const [minLat, maxLat] = fit(lats, 14.55, 0.04);
  return (
    <div className="absolute inset-0 overflow-hidden bg-gradient-to-br from-slate-800 via-slate-900 to-indigo-950">
      <div className="absolute inset-y-0 left-0 w-[12%] bg-gradient-to-r from-sky-700/60 to-transparent" aria-hidden />
      <div className="absolute inset-0 opacity-20 [background-image:linear-gradient(rgba(255,255,255,.15)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,.15)_1px,transparent_1px)] [background-size:48px_48px]" aria-hidden />
      <div className="absolute bottom-28 left-1/2 w-[90%] max-w-md -translate-x-1/2 rounded-xl bg-black/50 p-3 text-center text-xs text-white/80 md:bottom-6 md:left-6 md:translate-x-0">
        Schematic preview. Add <code className="text-white">NEXT_PUBLIC_MAPBOX_TOKEN</code> to <code className="text-white">.env.local</code> for the 3D map.
      </div>
      {/* Plot area kept clear of the filter bar, drawer (desktop) and bottom sheet (mobile). */}
      <div className="absolute top-[230px] right-8 bottom-[200px] left-8 md:top-[230px] md:right-[460px] md:bottom-24 md:left-16">
      {results.map((r) => {
        const x = ((r.tower.lng - minLng) / (maxLng - minLng)) * 100;
        const y = (1 - (r.tower.lat - minLat) / (maxLat - minLat)) * 100;
        const selected = r.tower.id === selectedTowerId;
        return (
          <button
            key={r.tower.id}
            type="button"
            onClick={() => onSelectTower(r.tower.id)}
            style={{ left: `${x}%`, top: `${y}%` }}
            className={`absolute -translate-x-1/2 -translate-y-full rounded-full px-3 py-1 text-sm font-semibold shadow-lg transition hover:scale-110 ${selected ? "z-10 bg-orange-500 text-white" : "bg-neutral-900/85 text-white ring-1 ring-white/15"}`}
            aria-label={`${r.tower.name}: ${r.pillLabel}`}
          >
            {r.pillLabel}
          </button>
        );
      })}
      </div>
    </div>
  );
}
