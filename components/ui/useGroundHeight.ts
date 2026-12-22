"use client";

import { useEffect, useState } from "react";
import { elevationAt, loadElevation, type Grid } from "@/lib/elevation";

/** Metres above mean sea level of the ground at a place; null while loading or outside Metro Manila. */
export function useGroundHeight(at: { lat: number; lng: number } | null): number | null {
  const [grid, setGrid] = useState<Grid | null>(null);
  useEffect(() => {
    let cancelled = false;
    void loadElevation().then((g) => !cancelled && setGrid(g));
    return () => {
      cancelled = true;
    };
  }, []);
  return grid && at ? elevationAt(grid, at.lat, at.lng) : null;
}
