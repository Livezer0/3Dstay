import { isRangeFree } from "./dates";
import type { Area, DiscoveryData, StayListing, Tower } from "./types";

export const PRICE_CEILING = 10_000;

export interface Filters {
  area: Area | "All";
  checkIn: string | null;
  checkOut: string | null;
  guests: number;
  maxPrice: number;
}

export const DEFAULT_FILTERS: Filters = {
  area: "All",
  checkIn: null,
  checkOut: null,
  guests: 2,
  maxPrice: PRICE_CEILING,
};

export interface TowerResult {
  tower: Tower;
  listings: StayListing[];
  minRate: number;
}

export function listingMatches(listing: StayListing, f: Filters): boolean {
  const { unit } = listing;
  if (unit.max_guests < f.guests) return false;
  if (f.maxPrice < PRICE_CEILING && unit.nightly_rate_php > f.maxPrice) return false;
  if (f.checkIn && f.checkOut && f.checkOut > f.checkIn && !isRangeFree(f.checkIn, f.checkOut, listing.blocked)) {
    return false;
  }
  return true;
}

export function filterTowers(data: DiscoveryData, f: Filters): TowerResult[] {
  const out: TowerResult[] = [];
  for (const tower of data.towers) {
    if (f.area !== "All" && tower.area !== f.area) continue;
    const listings = data.listings
      .filter((l) => l.unit.tower_id === tower.id && listingMatches(l, f))
      .sort((a, b) => a.unit.nightly_rate_php - b.unit.nightly_rate_php);
    if (listings.length === 0) continue;
    out.push({ tower, listings, minRate: listings[0].unit.nightly_rate_php });
  }
  return out;
}

/** Rough storey height for Metro Manila residential towers (meters per floor). */
export const FLOOR_HEIGHT_M = 3.1;

export function floorHeightMeters(floor: number): number {
  return Math.round(floor * FLOOR_HEIGHT_M);
}
