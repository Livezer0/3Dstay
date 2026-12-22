"use client";

import Image from "next/image";
import { useState } from "react";
import { PoiTags } from "@/components/discovery/TowerPanels";
import { useGroundHeight } from "@/components/ui/useGroundHeight";
import { floorHeightMeters } from "@/lib/filters";
import { LISTING_BADGE, LISTING_LABEL, placeOf } from "@/lib/listing";
import type { Tower, Unit } from "@/lib/types";

/** Title + photo gallery shared by every listing type. */
export function UnitGallery({ unit, tower }: { unit: Unit; tower: Tower }) {
  const [photo, setPhoto] = useState(0);
  return (
    <>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <span className={`rounded-full px-3 py-1 text-xs font-semibold ${LISTING_BADGE[unit.listing_type]}`}>{LISTING_LABEL[unit.listing_type]}</span>
      </div>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight md:text-3xl">{unit.title}</h1>
      <p className="mt-1 text-neutral-600">
        {tower.name} · {placeOf(tower)}
      </p>
      <div className="mt-5 grid gap-2 md:grid-cols-[2fr_1fr]">
        <div className="relative aspect-[16/10] overflow-hidden rounded-3xl bg-neutral-200">
          <Image src={unit.photos[photo] ?? "/stays/living.svg"} alt={`${unit.title} photo ${photo + 1}`} fill priority sizes="(min-width: 768px) 66vw, 100vw" unoptimized className="object-cover" />
        </div>
        <div className="grid grid-cols-3 gap-2 md:grid-cols-1">
          {unit.photos.map((src, i) => (
            <button
              key={src + i}
              type="button"
              onClick={() => setPhoto(i)}
              className={`relative aspect-[16/10] overflow-hidden rounded-2xl ring-2 md:aspect-auto ${i === photo ? "ring-neutral-900" : "ring-transparent"}`}
              aria-label={`Show photo ${i + 1}`}
            >
              <Image src={src} alt="" fill sizes="200px" unoptimized className="object-cover" />
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

/** Floor/view badges, nearby places and amenities. */
export function UnitFacts({ unit, tower }: { unit: Unit; tower: Tower }) {
  const ground = useGroundHeight(tower);
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <span className="rounded-full bg-sky-100 px-3 py-1 text-sm font-medium text-sky-900">
          🏙️ Floor {unit.floor_number} of {tower.total_floors} · ~{floorHeightMeters(unit.floor_number)} m up{ground !== null ? ` · ~${Math.round(ground + floorHeightMeters(unit.floor_number))} m above sea level` : ""}
        </span>
        <span className="rounded-full bg-amber-100 px-3 py-1 text-sm font-medium text-amber-900">🧭 {unit.view_orientation}</span>
        <span className="rounded-full bg-neutral-100 px-3 py-1 text-sm font-medium text-neutral-800">
          {unit.bedrooms === 0 ? "Studio" : `${unit.bedrooms} bedroom${unit.bedrooms > 1 ? "s" : ""}`}
          {unit.floor_area_sqm ? ` · ${unit.floor_area_sqm} sqm` : ""}
          {unit.listing_type === "stay" ? ` · up to ${unit.max_guests} guests` : ""}
        </span>
      </div>
      {tower.nearby_pois.length > 0 && (
        <section>
          <h2 className="mb-3 text-lg font-semibold">Nearby</h2>
          <PoiTags pois={tower.nearby_pois} />
        </section>
      )}
      <section>
        <h2 className="mb-3 text-lg font-semibold">Amenities</h2>
        <ul className="grid grid-cols-2 gap-2 text-sm text-neutral-700 sm:grid-cols-3">
          {unit.amenities.map((a) => (
            <li key={a} className="flex items-center gap-2"><span className="text-emerald-600" aria-hidden>✓</span>{a}</li>
          ))}
        </ul>
      </section>
    </>
  );
}
