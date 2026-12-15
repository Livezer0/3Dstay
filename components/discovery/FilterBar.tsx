"use client";

import { useState } from "react";
import { addDays, manilaToday } from "@/lib/dates";
import { PRICE_CEILING, type Filters } from "@/lib/filters";
import { formatPhp } from "@/lib/pricing";
import { AREAS } from "@/lib/types";

export interface FilterBarProps {
  filters: Filters;
  onChange: (next: Filters) => void;
  resultCount: number;
}

const AREA_OPTIONS = ["All", ...AREAS] as const;

export function FilterBar({ filters, onChange, resultCount }: FilterBarProps) {
  const [expanded, setExpanded] = useState(false);
  const today = manilaToday();
  const set = (patch: Partial<Filters>) => onChange({ ...filters, ...patch });

  return (
    <div className="pointer-events-auto w-full max-w-3xl rounded-2xl bg-white/95 p-2 shadow-xl ring-1 ring-black/5 backdrop-blur md:p-3">
      <div className="flex items-center gap-2">
        <div className="flex flex-1 gap-1 overflow-x-auto" role="radiogroup" aria-label="Area">
          {AREA_OPTIONS.map((area) => (
            <button
              key={area}
              type="button"
              role="radio"
              aria-checked={filters.area === area}
              onClick={() => set({ area })}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium transition ${
                filters.area === area ? "bg-neutral-900 text-white" : "text-neutral-700 hover:bg-neutral-100"
              }`}
            >
              {area}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          className="shrink-0 rounded-full border border-neutral-200 px-3 py-1.5 text-sm font-medium text-neutral-700 md:hidden"
          aria-expanded={expanded}
          aria-controls="filter-details"
        >
          {expanded ? "Done" : "Filters"}
        </button>
      </div>

      <div
        id="filter-details"
        className={`${expanded ? "grid" : "hidden"} mt-2 grid-cols-2 gap-2 md:mt-3 md:grid md:grid-cols-[1fr_1fr_auto_1.4fr] md:items-end md:gap-3`}
      >
        <label className="flex flex-col text-xs font-medium text-neutral-500">
          Check-in
          <input
            type="date"
            min={today}
            value={filters.checkIn ?? ""}
            onChange={(e) => {
              const checkIn = e.target.value || null;
              const checkOut = checkIn && (!filters.checkOut || filters.checkOut <= checkIn) ? addDays(checkIn, 1) : filters.checkOut;
              set({ checkIn, checkOut });
            }}
            className="mt-1 rounded-lg border border-neutral-200 px-2 py-1.5 text-sm text-neutral-900"
          />
        </label>
        <label className="flex flex-col text-xs font-medium text-neutral-500">
          Check-out
          <input
            type="date"
            min={filters.checkIn ? addDays(filters.checkIn, 1) : addDays(today, 1)}
            value={filters.checkOut ?? ""}
            onChange={(e) => set({ checkOut: e.target.value || null })}
            className="mt-1 rounded-lg border border-neutral-200 px-2 py-1.5 text-sm text-neutral-900"
          />
        </label>
        <div className="flex flex-col text-xs font-medium text-neutral-500">
          Guests
          <div className="mt-1 flex items-center gap-2 rounded-lg border border-neutral-200 px-2 py-1">
            <button type="button" aria-label="Fewer guests" onClick={() => set({ guests: Math.max(1, filters.guests - 1) })} className="h-6 w-6 rounded-full border border-neutral-300 text-neutral-700 disabled:opacity-40" disabled={filters.guests <= 1}>−</button>
            <span className="w-4 text-center text-sm text-neutral-900" aria-live="polite">{filters.guests}</span>
            <button type="button" aria-label="More guests" onClick={() => set({ guests: Math.min(8, filters.guests + 1) })} className="h-6 w-6 rounded-full border border-neutral-300 text-neutral-700 disabled:opacity-40" disabled={filters.guests >= 8}>+</button>
          </div>
        </div>
        <label className="flex flex-col text-xs font-medium text-neutral-500">
          <span className="flex justify-between">
            <span>Max nightly price</span>
            <span className="text-neutral-900">{filters.maxPrice >= PRICE_CEILING ? "Any" : formatPhp(filters.maxPrice)}</span>
          </span>
          <input
            type="range"
            min={1500}
            max={PRICE_CEILING}
            step={100}
            value={filters.maxPrice}
            onChange={(e) => set({ maxPrice: Number(e.target.value) })}
            className="mt-2 accent-rose-500"
            aria-valuetext={filters.maxPrice >= PRICE_CEILING ? "Any price" : formatPhp(filters.maxPrice)}
          />
        </label>
      </div>
      <p className="sr-only" aria-live="polite">{resultCount} towers match your filters</p>
    </div>
  );
}
