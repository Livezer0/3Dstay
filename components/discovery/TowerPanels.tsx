"use client";

import Image from "next/image";
import Link from "next/link";
import { floorHeightMeters, type Filters, type TowerResult } from "@/lib/filters";
import { formatPhp, quote } from "@/lib/pricing";
import type { NearbyPoi, StayListing } from "@/lib/types";

const POI_ICON: Record<NearbyPoi["kind"], string> = { mall: "🛍️", transit: "🚆", park: "🌳", landmark: "📍" };

export function PoiTags({ pois }: { pois: NearbyPoi[] }) {
  return (
    <ul className="flex flex-wrap gap-1.5">
      {pois.map((p) => (
        <li key={p.name} className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800">
          <span aria-hidden>{POI_ICON[p.kind]}</span> {p.name} · {p.minutes} min {p.mode === "walk" ? "walk" : "ride"}
        </li>
      ))}
    </ul>
  );
}

export function TowerList({ results, onSelect }: { results: TowerResult[]; onSelect: (id: string) => void }) {
  if (results.length === 0) {
    return <p className="py-8 text-center text-sm text-neutral-500">No towers match. Try other dates, fewer guests or a higher price.</p>;
  }
  return (
    <ul className="divide-y divide-neutral-100">
      {results.map((r) => (
        <li key={r.tower.id}>
          <button type="button" onClick={() => onSelect(r.tower.id)} className="flex w-full items-center justify-between gap-3 py-3 text-left hover:bg-neutral-50">
            <div className="min-w-0">
              <p className="truncate font-medium text-neutral-900">{r.tower.name}</p>
              <p className="text-sm text-neutral-500">
                {r.tower.area} · {r.listings.length} unit{r.listings.length === 1 ? "" : "s"} · {r.tower.total_floors} floors
              </p>
            </div>
            <span className="shrink-0 rounded-full bg-neutral-900 px-3 py-1 text-sm font-semibold text-white">{formatPhp(r.minRate)}</span>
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

export function TowerDetails({ result, filters }: { result: TowerResult; filters: Filters }) {
  const { tower, listings } = result;
  const hasDates = Boolean(filters.checkIn && filters.checkOut && filters.checkOut > filters.checkIn);
  return (
    <div className="space-y-4">
      <PoiTags pois={tower.nearby_pois} />
      <p className="text-sm text-neutral-600">
        {listings.length} available unit{listings.length === 1 ? "" : "s"}
        {hasDates ? " for your dates" : ""}, sorted by price.
      </p>
      <ul className="space-y-3">
        {listings.map((listing) => {
          const { unit } = listing;
          const total = hasDates && filters.checkIn && filters.checkOut
            ? quote(unit.nightly_rate_php, unit.cleaning_fee_php, filters.checkIn, filters.checkOut)
            : null;
          return (
            <li key={unit.id}>
              <Link href={unitHref(listing, filters)} className="group flex gap-3 rounded-2xl border border-neutral-200 p-2.5 transition hover:border-neutral-300 hover:shadow-md">
                <div className="relative h-24 w-28 shrink-0 overflow-hidden rounded-xl bg-neutral-100">
                  <Image src={unit.photos[0] ?? "/stays/living.svg"} alt="" fill sizes="112px" unoptimized className="object-cover transition group-hover:scale-105" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 text-sm font-semibold text-neutral-900">{unit.title}</p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    <span className="rounded-md bg-sky-50 px-1.5 py-0.5 text-[11px] font-medium text-sky-800">
                      {unit.floor_number}F · ~{floorHeightMeters(unit.floor_number)} m up
                    </span>
                    <span className="rounded-md bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">🧭 {unit.view_orientation}</span>
                  </div>
                  <p className="mt-1.5 text-sm text-neutral-900">
                    <span className="font-semibold">{formatPhp(unit.nightly_rate_php)}</span>
                    <span className="text-neutral-500"> / night · up to {unit.max_guests}</span>
                  </p>
                  {total && <p className="text-xs text-neutral-500">{formatPhp(total.total)} total · {total.nights} night{total.nights === 1 ? "" : "s"}</p>}
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
