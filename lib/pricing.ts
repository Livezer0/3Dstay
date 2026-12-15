import { nightsBetween } from "./dates";

/** Launch promo: 0% platform fee. */
export const PLATFORM_FEE_RATE = 0;

export interface PriceQuote {
  nights: number;
  nightlyRate: number;
  subtotal: number;
  cleaningFee: number;
  platformFee: number;
  total: number;
}

export function quote(nightlyRate: number, cleaningFee: number, checkIn: string, checkOut: string): PriceQuote {
  const nights = Math.max(0, nightsBetween(checkIn, checkOut));
  const subtotal = nightlyRate * nights;
  const platformFee = Math.round(subtotal * PLATFORM_FEE_RATE);
  return {
    nights,
    nightlyRate,
    subtotal,
    cleaningFee,
    platformFee,
    total: subtotal + cleaningFee + platformFee,
  };
}

const php = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", maximumFractionDigits: 0 });

export function formatPhp(amount: number): string {
  return php.format(amount);
}
