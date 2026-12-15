import { isRangeFree } from "./dates";
import { headlinePrice, priceLabel } from "./listing";
import type { Area, DiscoveryData, ListingType, StayListing, Tower } from "./types";

export interface Filters {
  area: Area | "All";
  type: ListingType | "all";
  /** Dates and guests apply to staycations only. */
  checkIn: string | null;
  checkOut: string | null;
  guests: number;
  /** Max headline price for the selected type; null = any. Ignored when type is "all". */
  maxPrice: number | null;
}

export const DEFAULT_FILTERS: Filters = {
  area: "All",
  type: "all",
  checkIn: null,
  checkOut: null,
  guests: 1,
  maxPrice: null,
};

export interface TowerResult {
  tower: Tower;
  listings: StayListing[];
  /** Text for the tower's map marker, e.g. "₱3,200/night" or "4 listings". */
  pillLabel: string;
}

export function listingMatches(listing: StayListing, f: Filters): boolean {
  const { unit } = listing;
  if (f.type !== "all" && unit.listing_type !== f.type) return false;
  if (f.type !== "all" && f.maxPrice !== null && headlinePrice(unit) > f.maxPrice) return false;
  if (unit.listing_type === "stay") {
    if (unit.max_guests < f.guests) return false;
    if (f.checkIn && f.checkOut && f.checkOut > f.checkIn && !isRangeFree(f.checkIn, f.checkOut, listing.blocked)) {
      return false;
    }
  }
  return true;
}

function pillLabel(listings: StayListing[]): string {
  const types = new Set(listings.map((l) => l.unit.listing_type));
  if (types.size === 1) {
    const [type] = [...types];
    return priceLabel(type, Math.min(...listings.map((l) => headlinePrice(l.unit))), true);
  }
  return `${listings.length} listings`;
}

export function filterTowers(data: DiscoveryData, f: Filters): TowerResult[] {
  const out: TowerResult[] = [];
  for (const tower of data.towers) {
    if (f.area !== "All" && tower.area !== f.area) continue;
    const listings = data.listings
      .filter((l) => l.unit.tower_id === tower.id && listingMatches(l, f))
      .sort((a, b) => b.unit.floor_number - a.unit.floor_number);
    if (listings.length === 0) continue;
    out.push({ tower, listings, pillLabel: pillLabel(listings) });
  }
  return out;
}

/** Rough storey height for Metro Manila residential towers (meters per floor). */
export const FLOOR_HEIGHT_M = 3.1;

export function floorHeightMeters(floor: number): number {
  return Math.round(floor * FLOOR_HEIGHT_M);
}
