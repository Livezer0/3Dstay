"use client";

import { useEffect, useRef, useState } from "react";
import { addDays, manilaToday } from "@/lib/dates";
import type { Filters } from "@/lib/filters";
import { LISTING_COLOR, LISTING_LABEL, PRICE_RANGE, priceLabel } from "@/lib/listing";
import { AREAS, LISTING_TYPES, type ListingType } from "@/lib/types";

export interface FilterBarProps {
  filters: Filters;
  onChange: (next: Filters) => void;
  resultCount: number;
}

const AREA_OPTIONS = ["All", ...AREAS] as const;
const TYPE_OPTIONS: (ListingType | "all")[] = ["all", ...LISTING_TYPES];

export function FilterBar({ filters, onChange, resultCount }: FilterBarProps) {
  const [expanded, setExpanded] = useState(false);
  const today = manilaToday();
  const set = (patch: Partial<Filters>) => onChange({ ...filters, ...patch });
  const showStayFields = filters.type === "all" || filters.type === "stay";
  const range = filters.type === "all" ? null : PRICE_RANGE[filters.type];

  return (
    <div data-keep-clear className="pointer-events-auto w-full max-w-4xl rounded-2xl bg-neutral-900/80 p-2 text-white shadow-2xl ring-1 ring-white/10 backdrop-blur-xl [color-scheme:dark]">
      <AreaRow value={filters.area} onChange={(area) => set({ area })} />

      <div className="mt-1.5 flex items-center gap-2">
        <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto" role="radiogroup" aria-label="Listing type">
          {TYPE_OPTIONS.map((t) => (
            <button
              key={t}
              type="button"
              role="radio"
              aria-checked={filters.type === t}
              onClick={() => set({ type: t, maxPrice: null })}
              className={`flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-sm font-medium transition ${
                filters.type === t ? "border-white/30 bg-white/15 text-white" : "border-white/10 text-neutral-300 hover:bg-white/10"
              }`}
            >
              {t !== "all" && <span className="h-2.5 w-2.5 rounded-full" style={{ background: LISTING_COLOR[t] }} aria-hidden />}
              {t === "all" ? "All listings" : LISTING_LABEL[t]}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          className={`shrink-0 rounded-full border px-3 py-1.5 text-sm font-medium ${expanded ? "border-orange-500 text-orange-300" : "border-white/15 text-neutral-300 hover:bg-white/10"}`}
          aria-expanded={expanded}
          aria-controls="filter-details"
        >
          {expanded ? "Done" : <><span className="md:hidden">Filters</span><span className="hidden md:inline">Dates &amp; price</span></>}
        </button>
      </div>

      <div
        id="filter-details"
        className={`${expanded ? "grid" : "hidden"} mt-2 grid-cols-2 gap-2 border-t border-white/10 pt-2 md:mt-3 md:grid-cols-[1fr_1fr_auto_1.4fr] md:items-end md:gap-3 md:pt-3`}
      >
        {showStayFields && (<>
        <label className="flex flex-col text-xs font-medium text-neutral-400">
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
            className="mt-1 rounded-lg border border-white/10 bg-white/5 px-2 py-1.5 text-sm text-white"
          />
        </label>
        <label className="flex flex-col text-xs font-medium text-neutral-400">
          Check-out
          <input
            type="date"
            min={filters.checkIn ? addDays(filters.checkIn, 1) : addDays(today, 1)}
            value={filters.checkOut ?? ""}
            onChange={(e) => set({ checkOut: e.target.value || null })}
            className="mt-1 rounded-lg border border-white/10 bg-white/5 px-2 py-1.5 text-sm text-white"
          />
        </label>
        <div className="flex flex-col text-xs font-medium text-neutral-400">
          Guests
          <div className="mt-1 flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-2 py-1">
            <button type="button" aria-label="Fewer guests" onClick={() => set({ guests: Math.max(1, filters.guests - 1) })} className="h-6 w-6 rounded-full border border-white/20 text-neutral-200 disabled:opacity-40" disabled={filters.guests <= 1}>−</button>
            <span className="w-4 text-center text-sm text-white" aria-live="polite">{filters.guests}</span>
            <button type="button" aria-label="More guests" onClick={() => set({ guests: Math.min(8, filters.guests + 1) })} className="h-6 w-6 rounded-full border border-white/20 text-neutral-200 disabled:opacity-40" disabled={filters.guests >= 8}>+</button>
          </div>
        </div>
        </>)}
        {range && filters.type !== "all" ? (
          <label className={`flex flex-col text-xs font-medium text-neutral-400 ${showStayFields ? "" : "col-span-2 md:col-span-4"}`}>
            <span className="flex justify-between">
              <span>Max {filters.type === "stay" ? "nightly rate" : filters.type === "rent" ? "monthly rent" : "price"}</span>
              <span className="text-white">{filters.maxPrice === null ? "Any" : priceLabel(filters.type, filters.maxPrice, true)}</span>
            </span>
            <input
              type="range"
              min={range.min}
              max={range.max}
              step={range.step}
              value={filters.maxPrice ?? range.max}
              onChange={(e) => {
                const v = Number(e.target.value);
                set({ maxPrice: v >= range.max ? null : v });
              }}
              className="mt-2 accent-orange-500"
              aria-valuetext={filters.maxPrice === null ? "Any price" : priceLabel(filters.type, filters.maxPrice)}
            />
          </label>
        ) : (
          <p className="self-center text-xs text-neutral-400">Pick a listing type to filter by price.</p>
        )}
      </div>
      <p className="sr-only" aria-live="polite">{resultCount} towers match your filters</p>
    </div>
  );
}

/** The areas on one line: it scrolls sideways (arrows, wheel or finger) and keeps the chosen area in view. */
function AreaRow({ value, onChange }: { value: Filters["area"]; onChange: (area: Filters["area"]) => void }) {
  const row = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ left: false, right: false });
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const update = () => setMore({ left: el.scrollLeft > 4, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
    const wheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    const size = new ResizeObserver(update);
    size.observe(el);
    el.addEventListener("scroll", update, { passive: true });
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      size.disconnect();
      el.removeEventListener("scroll", update);
      el.removeEventListener("wheel", wheel);
    };
  }, []);
  useEffect(() => {
    const el = row.current;
    const chip = el?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (el && chip) el.scrollTo({ left: chip.offsetLeft - (el.clientWidth - chip.offsetWidth) / 2, behavior: "smooth" });
  }, [value]);
  const arrow = (dir: -1 | 1, shown: boolean) => (
    <button
      type="button"
      tabIndex={-1}
      aria-hidden
      onClick={() => row.current?.scrollBy({ left: dir * row.current.clientWidth * 0.7, behavior: "smooth" })}
      className={`absolute inset-y-0 z-10 hidden w-10 items-center text-lg text-neutral-200 hover:text-white md:flex ${dir < 0 ? "left-0 justify-start rounded-l-xl bg-gradient-to-r" : "right-0 justify-end rounded-r-xl bg-gradient-to-l"} from-neutral-900 from-50% to-transparent px-1.5 transition-opacity ${shown ? "opacity-100" : "pointer-events-none opacity-0"}`}
    >
      {dir < 0 ? "‹" : "›"}
    </button>
  );
  return (
    <div className="relative">
      {arrow(-1, more.left)}
      <div ref={row} className="relative flex gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="radiogroup" aria-label="Area">
        {AREA_OPTIONS.map((area) => (
          <button
            key={area}
            type="button"
            role="radio"
            aria-checked={value === area}
            onClick={() => onChange(area)}
            className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-medium whitespace-nowrap transition ${
              value === area ? "bg-orange-500 text-white" : "text-neutral-300 hover:bg-white/10"
            }`}
          >
            {area}
          </button>
        ))}
      </div>
      {arrow(1, more.right)}
    </div>
  );
}
