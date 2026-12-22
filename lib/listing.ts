import { formatPhp } from "./pricing";
import type { ListingType, Tower, Unit } from "./types";

export const LISTING_LABEL: Record<ListingType, string> = {
  stay: "Staycation",
  rent: "For rent",
  sale: "For sale",
};

/** Where a tower is: "Century City, Makati", or just "Makati" when no closer name is known. */
export function placeOf(t: Pick<Tower, "district" | "city" | "area">, between = ", "): string {
  return t.district === t.area || t.district === t.city ? t.city : `${t.district}${between}${t.city}`;
}

export const MAX_PHOTOS = 12;

/** What a host can tick for a unit. */
export const AMENITIES = ["Fast Wi-Fi", "Air conditioning", "Smart TV", "Hot shower", "Kitchen", "Washing machine", "Balcony", "Pool access", "Gym access", "Parking", "Self check-in", "Pets allowed"];

/** Colors used everywhere a listing type is shown (map floors, badges, legend). */
export const LISTING_COLOR: Record<ListingType, string> = {
  stay: "#22c55e",
  rent: "#a855f7",
  sale: "#3b82f6",
};

/** Badges on the dark discovery UI. */
export const LISTING_BADGE_DARK: Record<ListingType, string> = {
  stay: "bg-emerald-400/15 text-emerald-300",
  rent: "bg-purple-400/15 text-purple-300",
  sale: "bg-blue-400/15 text-blue-300",
};

export const LISTING_BADGE: Record<ListingType, string> = {
  stay: "bg-emerald-100 text-emerald-900",
  rent: "bg-purple-100 text-purple-900",
  sale: "bg-blue-100 text-blue-900",
};

/** The one price that matters for a listing, used for sorting and the price filter. */
export function headlinePrice(unit: Unit): number {
  switch (unit.listing_type) {
    case "stay":
      return unit.nightly_rate_php ?? 0;
    case "rent":
      return unit.monthly_rent_php ?? 0;
    case "sale":
      return unit.sale_price_php ?? 0;
  }
}

/** ₱12.5M, ₱850K, ₱3,200 */
export function formatPhpCompact(amount: number): string {
  if (amount >= 1_000_000) return `₱${(amount / 1_000_000).toFixed(amount >= 10_000_000 ? 1 : 2).replace(/\.?0+$/, "")}M`;
  if (amount >= 100_000) return `₱${Math.round(amount / 1000)}K`;
  return formatPhp(amount);
}

export function priceLabel(type: ListingType, amount: number, compact = false): string {
  const p = compact ? formatPhpCompact(amount) : formatPhp(amount);
  return type === "stay" ? `${p}/night` : type === "rent" ? `${p}/mo` : p;
}

export function unitPriceLabel(unit: Unit, compact = false): string {
  return priceLabel(unit.listing_type, headlinePrice(unit), compact);
}

/** Per-type price filter ranges (slider min/max/step). */
export const PRICE_RANGE: Record<ListingType, { min: number; max: number; step: number }> = {
  stay: { min: 1500, max: 10_000, step: 100 },
  rent: { min: 15_000, max: 200_000, step: 5_000 },
  sale: { min: 3_000_000, max: 60_000_000, step: 500_000 },
};
