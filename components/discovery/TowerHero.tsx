"use client";

import type { TowerResult } from "@/lib/filters";
import { headlinePrice, LISTING_COLOR, LISTING_LABEL, priceLabel, placeOf } from "@/lib/listing";
import { LISTING_TYPES } from "@/lib/types";

/**
 * Large cinematic title card over the map for the selected tower (desktop only; on mobile the
 * bottom sheet already carries the details).
 */
export function TowerHero({ result, selectedFloor }: { result: TowerResult; selectedFloor: number | null }) {
  const { tower, listings } = result;
  const byType = LISTING_TYPES.map((t) => {
    const list = listings.filter((l) => l.unit.listing_type === t);
    return { type: t, count: list.length, from: list.length ? Math.min(...list.map((l) => headlinePrice(l.unit))) : null };
  }).filter((x) => x.count > 0);

  return (
    <div className="pointer-events-none absolute bottom-10 left-16 z-10 hidden max-w-md md:block">
      <p className="text-xs font-semibold tracking-[0.3em] text-orange-400 uppercase drop-shadow">
        {placeOf(tower, " · ")}
      </p>
      <h2 className="mt-1 text-5xl leading-none font-extrabold tracking-tight text-white uppercase drop-shadow-[0_4px_16px_rgba(0,0,0,0.6)]">
        {tower.name}
      </h2>
      <div className="mt-4 rounded-2xl bg-neutral-900/80 p-4 text-white shadow-2xl ring-1 ring-white/10 backdrop-blur-xl">
        <div className="flex items-baseline justify-between text-sm text-white/80">
          <span>{tower.total_floors} floors</span>
          {selectedFloor !== null && <span className="font-semibold text-orange-400">Floor {selectedFloor} selected</span>}
        </div>
        <ul className="mt-3 space-y-2">
          {byType.map((x) => (
            <li key={x.type} className="flex items-center justify-between gap-6">
              <span className="flex items-center gap-2 text-sm">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: LISTING_COLOR[x.type] }} aria-hidden />
                {LISTING_LABEL[x.type]} · {x.count} unit{x.count === 1 ? "" : "s"}
              </span>
              {x.from !== null && <span className="text-base font-semibold">from {priceLabel(x.type, x.from, true)}</span>}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
