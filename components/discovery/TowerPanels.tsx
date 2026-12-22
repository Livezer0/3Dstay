"use client";

import Image from "next/image";
import Link from "next/link";
import { useGroundHeight } from "@/components/ui/useGroundHeight";
import { floorHeightMeters, type Filters, type TowerResult } from "@/lib/filters";
import { vacantFloors } from "@/lib/floors";
import { LISTING_BADGE_DARK, LISTING_COLOR, LISTING_LABEL, unitPriceLabel } from "@/lib/listing";
import { formatPhp, quote } from "@/lib/pricing";
import { LISTING_TYPES } from "@/lib/types";
import type { NearbyPoi, StayListing } from "@/lib/types";

const POI_ICON: Record<NearbyPoi["kind"], string> = { mall: "🛍️", transit: "🚆", park: "🌳", landmark: "📍" };

export function PoiTags({ pois, dark = false }: { pois: NearbyPoi[]; dark?: boolean }) {
  return (
    <ul className="flex flex-wrap gap-1.5">
      {pois.map((p) => (
        <li key={p.name} className={`rounded-full px-2.5 py-1 text-xs font-medium ${dark ? "bg-white/5 text-neutral-300 ring-1 ring-white/10" : "bg-emerald-50 text-emerald-800"}`}>
          <span aria-hidden>{POI_ICON[p.kind]}</span> {p.name} · {p.minutes} min {p.mode === "walk" ? "walk" : "ride"}
        </li>
      ))}
    </ul>
  );
}

export function TowerList({ results, area, empty, onSelect }: { results: TowerResult[]; area: string; empty: boolean; onSelect: (id: string) => void }) {
  if (empty) {
    return <p className="py-8 text-center text-sm text-neutral-400">No listings in {area} yet. You can still explore the district in 3D.</p>;
  }
  if (results.length === 0) {
    return <p className="py-8 text-center text-sm text-neutral-400">No towers match. Try other dates, fewer guests or a higher price.</p>;
  }
  return (
    <ul className="divide-y divide-white/5">
      {results.map((r) => (
        <li key={r.tower.id}>
          <button type="button" onClick={() => onSelect(r.tower.id)} className="group flex w-full items-center justify-between gap-3 rounded-lg px-2 py-3 text-left hover:bg-white/5">
            <div className="min-w-0">
              <p className="truncate font-medium text-white">{r.tower.name}</p>
              <p className="text-sm text-neutral-400">
                {r.tower.area} · {r.listings.length} listing{r.listings.length === 1 ? "" : "s"} · {r.tower.total_floors} floors
              </p>
            </div>
            <span className="shrink-0 rounded-md bg-white/10 px-2.5 py-1 text-sm font-semibold text-white ring-1 ring-white/10 group-hover:bg-orange-500 group-hover:ring-orange-400">{r.pillLabel}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function unitHref(listing: StayListing, f: Filters): string {
  const q = new URLSearchParams();
  if (f.checkIn) q.set("checkIn", f.checkIn);
  if (f.checkOut) q.set("checkOut", f.checkOut);
  q.set("guests", String(f.guests));
  return `/units/${encodeURIComponent(listing.unit.id)}?${q.toString()}`;
}

/** Side-on diagram of the tower: one row per floor, green where units are available. */
export function FloorChart({
  totalFloors,
  listings,
  selectedFloor,
  onSelectFloor,
}: {
  totalFloors: number;
  listings: StayListing[];
  selectedFloor: number | null;
  onSelectFloor: (floor: number) => void;
}) {
  const vacancies = vacantFloors(listings);
  const byFloor = new Map(vacancies.map((v) => [v.floor, v]));
  const rowPx = Math.max(3, Math.min(8, Math.floor(220 / totalFloors)));
  return (
    <div className="flex gap-4 rounded-2xl bg-white/5 p-4 text-white ring-1 ring-white/10">
      <div className="flex flex-col-reverse gap-px rounded-md bg-black/30 p-1" aria-hidden>
        {Array.from({ length: totalFloors }, (_, i) => {
          const floor = i + 1;
          const v = byFloor.get(floor);
          return (
            <div
              key={floor}
              className={`w-14 rounded-[1px] ${floor === selectedFloor ? "bg-orange-500" : v ? "" : "bg-white/15"}`}
              style={{ height: rowPx, background: floor !== selectedFloor && v ? v.color : undefined }}
            />
          );
        })}
      </div>
      <div className="flex min-w-0 flex-1 flex-col justify-end gap-1.5">
        <p className="text-xs text-neutral-400">{totalFloors} floors · tap a floor to see its units</p>
        <ul className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-neutral-400" aria-label="Legend">
          {LISTING_TYPES.map((t) => (
            <li key={t} className="flex items-center gap-1"><span className="h-2 w-2 rounded-full" style={{ background: LISTING_COLOR[t] }} />{LISTING_LABEL[t]}</li>
          ))}
        </ul>
        {[...vacancies].reverse().map((v) => (
          <button
            key={v.floor}
            type="button"
            onClick={() => onSelectFloor(v.floor)}
            aria-pressed={v.floor === selectedFloor}
            className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-sm transition ${
              v.floor === selectedFloor ? "bg-orange-500 text-white" : "bg-white/5 hover:bg-white/10"
            }`}
          >
            <span className="flex items-center gap-2 font-medium">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: v.color }} aria-hidden />
              Floor {v.floor}
            </span>
            <span className="text-xs opacity-80">
              {v.units} unit{v.units === 1 ? "" : "s"} · {v.label}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function TowerDetails({
  result,
  filters,
  selectedFloor,
  onSelectFloor,
}: {
  result: TowerResult;
  filters: Filters;
  selectedFloor: number | null;
  onSelectFloor: (floor: number) => void;
}) {
  const { tower } = result;
  const ground = useGroundHeight(tower);
  // Units on the chosen floor first, then the rest by price.
  const listings = selectedFloor === null
    ? result.listings
    : [...result.listings].sort((a, b) => Number(b.unit.floor_number === selectedFloor) - Number(a.unit.floor_number === selectedFloor));
  const hasDates = Boolean(filters.checkIn && filters.checkOut && filters.checkOut > filters.checkIn);
  return (
    <div className="space-y-4">
      <FloorChart totalFloors={tower.total_floors} listings={result.listings} selectedFloor={selectedFloor} onSelectFloor={onSelectFloor} />
      {ground !== null && (
        <p className="text-sm text-neutral-300">
          ⛰️ Street level is <span className="font-semibold text-white">{Math.round(ground)} m above sea level</span>
          <span className="text-neutral-500"> (within about 3 m)</span>
        </p>
      )}
      <PoiTags pois={tower.nearby_pois} dark />
      <p className="text-sm text-neutral-400">
        {result.listings.length} listing{result.listings.length === 1 ? "" : "s"}
        {hasDates ? " (stays available for your dates)" : ""}, highest floor first{selectedFloor !== null ? ` (floor ${selectedFloor} first)` : ""}.
      </p>
      <ul className="space-y-3">
        {listings.map((listing) => {
          const { unit } = listing;
          const total = unit.listing_type === "stay" && unit.nightly_rate_php !== null && hasDates && filters.checkIn && filters.checkOut
            ? quote(unit.nightly_rate_php, unit.cleaning_fee_php, filters.checkIn, filters.checkOut)
            : null;
          return (
            <li key={unit.id}>
              <Link
                href={unitHref(listing, filters)}
                className={`group flex gap-3 rounded-2xl border p-2.5 transition hover:shadow-lg ${
                  unit.floor_number === selectedFloor ? "border-orange-500 bg-orange-500/10 ring-1 ring-orange-500/40" : "border-white/10 bg-white/[0.03] hover:border-white/20 hover:bg-white/5"
                }`}
              >
                <div className="relative h-24 w-28 shrink-0 overflow-hidden rounded-xl bg-white/5">
                  <Image src={unit.photos[0] ?? "/stays/living.svg"} alt="" fill sizes="112px" unoptimized className="object-cover transition group-hover:scale-105" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 text-sm font-semibold text-white">{unit.title}</p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${LISTING_BADGE_DARK[unit.listing_type]}`}>{LISTING_LABEL[unit.listing_type]}</span>
                    <span className="rounded-md bg-white/5 px-1.5 py-0.5 text-[11px] font-medium text-neutral-300">
                      {unit.floor_number}F · ~{floorHeightMeters(unit.floor_number)} m up{ground !== null ? ` · ${Math.round(ground + floorHeightMeters(unit.floor_number))} m above sea level` : ""}
                    </span>
                    <span className="rounded-md bg-white/5 px-1.5 py-0.5 text-[11px] font-medium text-neutral-300">🧭 {unit.view_orientation}</span>
                  </div>
                  <p className="mt-1.5 text-sm text-white">
                    <span className="font-semibold">{unitPriceLabel(unit)}</span>
                    <span className="text-neutral-400">
                      {unit.listing_type === "stay" ? ` · up to ${unit.max_guests}` : unit.floor_area_sqm ? ` · ${unit.floor_area_sqm} sqm` : ""}
                    </span>
                  </p>
                  {total && <p className="text-xs text-neutral-400">{formatPhp(total.total)} total · {total.nights} night{total.nights === 1 ? "" : "s"}</p>}
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
