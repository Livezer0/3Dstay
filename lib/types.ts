export const AREAS = ["BGC", "Makati", "Pasay MOA", "Ortigas", "Quezon City", "Cubao", "Malate", "Binondo", "Alabang",
  "Mandaluyong", "San Juan", "Pasig", "Marikina", "Caloocan", "Malabon", "Navotas", "Valenzuela", "Parañaque", "Las Piñas", "Pateros"] as const;
export type Area = (typeof AREAS)[number];

export type PoiKind = "mall" | "transit" | "park" | "landmark";

export interface NearbyPoi {
  name: string;
  kind: PoiKind;
  minutes: number;
  mode: "walk" | "ride";
}

export interface Tower {
  id: string;
  name: string;
  area: Area;
  district: string;
  city: string;
  lat: number;
  lng: number;
  total_floors: number;
  nearby_pois: NearbyPoi[];
}

export type SyncStatus = "never" | "ok" | "error";

/** stay = nightly staycation (bookable online); rent = long-term monthly; sale = unit for sale. */
export const LISTING_TYPES = ["stay", "rent", "sale"] as const;
export type ListingType = (typeof LISTING_TYPES)[number];

export interface Unit {
  id: string;
  tower_id: string;
  host_id: string;
  title: string;
  listing_type: ListingType;
  floor_number: number;
  view_orientation: string;
  bedrooms: number;
  floor_area_sqm: number | null;
  /** Set for stays only. */
  nightly_rate_php: number | null;
  cleaning_fee_php: number;
  /** Set for long-term rentals only. */
  monthly_rent_php: number | null;
  /** Set for units for sale only. */
  sale_price_php: number | null;
  max_guests: number;
  amenities: string[];
  photos: string[];
  airbnb_ical_url: string | null;
  /** The door number. Private like airbnb_ical_url: only the host and paid guests get it. */
  unit_number: string | null;
  last_synced_at: string | null;
  sync_status: SyncStatus;
  sync_error: string | null;
}

export type BlockSource = "native" | "airbnb_ical" | "manual";

/** start_date inclusive, end_date exclusive (YYYY-MM-DD). */
export interface BlockedDate {
  id: string;
  unit_id: string;
  external_uid: string;
  start_date: string;
  end_date: string;
  source: BlockSource;
  booking_id: string | null;
  note: string | null;
}

/** Public, date-only view of a block (no source/notes leaked to guests). */
export interface DateRange {
  start: string;
  end: string;
}

export type PaymentStatus =
  | "pending_payment"
  | "paid_held_in_escrow"
  | "checked_in"
  | "payout_released"
  | "disputed"
  | "cancelled"
  | "expired"
  | "no_show"
  | "refund_pending"
  | "refunded";

export interface Booking {
  id: string;
  unit_id: string;
  guest_id: string | null;
  guest_name: string;
  guest_email: string;
  guest_phone: string;
  guests: number;
  check_in: string;
  check_out: string;
  nights: number;
  nightly_rate_php: number;
  cleaning_fee_php: number;
  platform_fee_php: number;
  total_php: number;
  payment_status: PaymentStatus;
  guest_id_doc_url: string | null;
  pmo_pass_generated: boolean;
  access_token: string;
  paid_at: string | null;
  checked_in_at: string | null;
  payout_released_at: string | null;
  disputed_at: string | null;
  dispute_reason: string | null;
  created_at: string;
  /** An unpaid booking holds its dates until then. */
  expires_at: string | null;
  cancelled_at: string | null;
  no_show_at: string | null;
  /** When and why an admin decided a dispute. */
  resolved_at: string | null;
  resolution_note: string | null;
  refunded_at: string | null;
  /** Who took the payment; null while unpaid and in demo mode. */
  payment_provider: string | null;
  payment_reference: string | null;
  /** Money came that could not pay for this booking (too late, twice, wrong amount), and when it was sent back. */
  late_payment_at: string | null;
  late_refunded_at: string | null;
}

/** What a host may see of a booking of their unit. */
export type HostBooking = Pick<Booking, "id" | "unit_id" | "guest_name" | "guests" | "check_in" | "check_out" | "nights" | "total_php" | "payment_status" | "checked_in_at" | "no_show_at" | "expires_at">;

/** A dispute or refund for an admin to handle. */
export interface AdminCase {
  booking: Omit<Booking, "access_token">;
  unitTitle: string;
  towerName: string;
}

/** A payment that has to go back to the guest. */
export interface PendingRefund {
  provider: string;
  payment_reference: string;
  booking_id: string;
  amount_centavos: number;
  reason: "late" | "duplicate" | "wrong_amount" | "booking";
  status: "due" | "sending" | "failed";
  error: string | null;
  created_at: string;
  guest_name: string;
  guest_email: string;
  guest_phone: string;
}

/** A unit as shown in discovery: unit + its tower + public availability. */
export interface StayListing {
  unit: Unit;
  blocked: DateRange[];
}

export interface DiscoveryData {
  towers: Tower[];
  listings: StayListing[];
}

export interface Inquiry {
  id: string;
  unit_id: string;
  name: string;
  email: string;
  phone: string;
  message: string;
  preferred_viewing_date: string | null;
  /** The stay asked about; null for rentals and units for sale. */
  check_in: string | null;
  check_out: string | null;
  guests: number | null;
  created_at: string;
}

export interface BookingWithUnit {
  booking: Booking;
  /** The door number, once the stay is paid. */
  unitNumber: string | null;
  unit: Unit;
  tower: Tower;
}
