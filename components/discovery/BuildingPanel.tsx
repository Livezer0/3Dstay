"use client";

import Link from "next/link";
import { useState } from "react";
import { useGroundHeight } from "@/components/ui/useGroundHeight";
import { floorsOf, kindLabel, type Building } from "@/lib/buildings";

/** What is known of a building nobody lists in yet: size, floors and heights above the sea. */
export function BuildingPanel({ building }: { building: Building }) {
  const ground = useGroundHeight(building);
  const { floors, known } = floorsOf(building);
  const perFloor = building.h / floors;
  const [picked, setPicked] = useState<{ id: string; floor: number } | null>(null);
  const floor = Math.min(floors, picked?.id === building.id ? picked.floor : Math.max(1, Math.round(floors / 2)));
  const up = (floor - 1) * perFloor;
  const sea = (m: number) => (ground === null ? "…" : `${Math.round(ground + m)} m`);
  const row = (label: string, value: string) => (
    <div className="flex items-baseline justify-between gap-4 py-2">
      <dt className="text-sm text-neutral-400">{label}</dt>
      <dd className="text-sm font-semibold text-white">{value}</dd>
    </div>
  );
  return (
    <div className="space-y-4">
      <dl className="divide-y divide-white/5 rounded-2xl bg-white/5 px-4 py-1 ring-1 ring-white/10">
        {row("Type", kindLabel(building.kind))}
        {row("Height", `${Math.round(building.h)} m · ${known ? "" : "about "}${floors} floor${floors === 1 ? "" : "s"}`)}
        {row("Ground above sea level", sea(0))}
        {row("Roof above sea level", sea(building.h))}
      </dl>
      {floors > 1 && (
        <div className="rounded-2xl bg-white/5 p-4 ring-1 ring-white/10">
          <label className="block text-sm text-neutral-300">
            <span className="flex items-baseline justify-between gap-3">
              Floor {floor}
              <span className="font-semibold text-white">{sea(up)} above sea level</span>
            </span>
            <input type="range" min={1} max={floors} value={floor} onChange={(e) => setPicked({ id: building.id, floor: Number(e.target.value) })} className="mt-3 w-full accent-orange-500" />
          </label>
          <p className="mt-1 text-xs text-neutral-400">{Math.round(up)} m above the street</p>
        </div>
      )}
      <p className="text-xs text-neutral-500">Ground heights come from satellite radar and are good to about 3 m. Floors marked “about” are worked out from the height.</p>
      <div className="rounded-2xl border border-dashed border-white/15 p-4 text-center">
        <p className="text-sm text-neutral-300">No listings here yet.</p>
        {building.name ? (
          <Link href={`/host?building=${encodeURIComponent(building.id)}`} className="mt-3 inline-block rounded-full bg-orange-500 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-400">
            List a unit in this building
          </Link>
        ) : (
          <p className="mt-1 text-xs text-neutral-500">This building has no name on OpenStreetMap yet, so units can’t be listed in it.</p>
        )}
      </div>
    </div>
  );
}
