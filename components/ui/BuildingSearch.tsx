"use client";

import { useId, useMemo, useRef, useState } from "react";
import { BUILDINGS_URL, floorsOf, kindLabel, parseBuildingIndex, plain, searchBuildings, towerIdFor, type NamedBuilding } from "@/lib/buildings";
import { placeOf } from "@/lib/listing";
import type { Tower } from "@/lib/types";

export type BuildingChoice = { kind: "tower"; tower: Tower } | { kind: "building"; building: NamedBuilding };

type Entry = { key: string; name: string; also?: string; place: string; h: number; detail: string; tag: string | null; choice: BuildingChoice };

let pending: Promise<NamedBuilding[]> | null = null;
/** The index of named buildings, downloaded when someone first searches. */
export function loadBuildings(): Promise<NamedBuilding[]> {
  pending ??= fetch(BUILDINGS_URL)
    .then(async (res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return parseBuildingIndex((await res.json()) as unknown);
    })
    .catch(() => {
      pending = null; // try again next time
      return [];
    });
  return pending;
}

/** Is this building one of the listed towers (which have their own entry)? */
function isListed(b: NamedBuilding, towers: Tower[]): boolean {
  return towers.some((t) => t.id === towerIdFor(b) || (Math.abs(t.lat - b.lat) < 0.0015 && Math.abs(t.lng - b.lng) < 0.0015 && plain(t.name) === plain(b.name)));
}

/** Finds any named building of the 3D districts, listed towers first. */
export function BuildingSearch({
  towers,
  counts,
  onPick,
  dark = false,
  placeholder = "Search a building",
  className = "",
}: {
  towers: Tower[];
  /** Listings per tower, to show beside the name. */
  counts?: Map<string, number>;
  onPick: (choice: BuildingChoice) => void;
  dark?: boolean;
  placeholder?: string;
  className?: string;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [buildings, setBuildings] = useState<NamedBuilding[] | null>(null);
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);

  const entries = useMemo<Entry[]>(() => {
    const own = towers.map((t): Entry => {
      const n = counts?.get(t.id) ?? 0;
      return {
        key: t.id,
        name: t.name,
        place: `${t.area} ${t.city} ${t.district}`,
        h: 300 + n, // before other buildings that match as well
        detail: `${placeOf(t)} · ${t.total_floors} floors`,
        tag: n > 0 ? `${n} listing${n === 1 ? "" : "s"}` : null,
        choice: { kind: "tower", tower: t },
      };
    });
    const rest = (buildings ?? []).filter((b) => !isListed(b, towers)).map((b): Entry => {
      const { floors, known } = floorsOf(b);
      return {
        key: b.id,
        name: b.name,
        also: b.compound,
        place: `${b.area} ${b.city}`,
        h: b.h,
        detail: `${b.compound ?? kindLabel(b.kind)} · ${b.city} · ${known ? "" : "~"}${floors} floor${floors === 1 ? "" : "s"}`,
        tag: null,
        choice: { kind: "building", building: b },
      };
    });
    // towers of one compound that share a name and a size: one line will do, the others are a click away in 3D
    const seen = new Set<string>();
    return [...own, ...rest.filter((e) => {
      const key = `${e.name}|${e.detail}`;
      return !seen.has(key) && Boolean(seen.add(key));
    })];
  }, [towers, counts, buildings]);
  const found = useMemo(() => (open ? searchBuildings(entries, query) : []), [entries, query, open]);
  const typed = plain(query).length >= 2;

  const pick = (e: Entry) => {
    setQuery("");
    setOpen(false);
    input.current?.blur();
    onPick(e.choice);
  };

  const look = dark
    ? { field: "border-white/10 bg-white/5 text-white placeholder:text-neutral-400 focus:border-orange-400 focus:bg-neutral-800", panel: "bg-neutral-900 text-white ring-white/15", row: "bg-orange-500", detail: "text-neutral-400", on: "text-white/85", tag: "bg-white/10 text-orange-200" }
    : { field: "border-neutral-300 bg-white text-neutral-900 placeholder:text-neutral-500 focus:border-neutral-900", panel: "bg-white text-neutral-900 ring-black/10", row: "bg-neutral-900 text-white", detail: "text-neutral-500", on: "text-white/75", tag: "bg-emerald-100 text-emerald-900" };

  return (
    <div className={`relative ${className}`}>
      <input
        ref={input}
        type="search"
        role="combobox"
        aria-expanded={open && typed}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={found[active] ? `${listId}-${active}` : undefined}
        aria-label={placeholder}
        placeholder={placeholder}
        autoComplete="off"
        value={query}
        onFocus={() => {
          setOpen(true);
          void loadBuildings().then(setBuildings);
        }}
        onBlur={() => setOpen(false)}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (found.length) setActive((a) => (a + (e.key === "ArrowDown" ? 1 : found.length - 1)) % found.length);
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (found[active]) pick(found[active]);
          } else if (e.key === "Escape") {
            setQuery("");
            setOpen(false);
          }
        }}
        className={`w-full rounded-full border px-4 py-1.5 text-base outline-none transition md:text-sm [&::-webkit-search-cancel-button]:appearance-none ${look.field}`}
      />
      {open && typed && (
        // onMouseDown keeps the field focused, so a click on a row is not lost to its blur
        <ul id={listId} role="listbox" aria-label="Buildings" onMouseDown={(e) => e.preventDefault()} className={`absolute inset-x-0 top-full z-50 mt-2 max-h-[min(26rem,60dvh)] overflow-y-auto rounded-2xl p-1.5 shadow-2xl ring-1 ${look.panel}`}>
          {found.map((e, i) => (
            <li
              key={e.key}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(e)}
              className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2 ${i === active ? look.row : ""}`}
            >
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{e.name}</span>
                <span className={`block truncate text-xs ${i === active ? look.on : look.detail}`}>{e.detail}</span>
              </span>
              {e.tag && <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${i === active ? "bg-black/20 text-white" : look.tag}`}>{e.tag}</span>}
            </li>
          ))}
          {found.length === 0 && (
            <li role="option" aria-selected={false} aria-disabled className={`px-3 py-3 text-sm ${look.detail}`}>
              {buildings === null ? "Loading buildings…" : `No building called “${query.trim()}” in the 3D districts.`}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
