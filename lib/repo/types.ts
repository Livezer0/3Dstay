import type { IcalEvent } from "@/lib/ical";
import type { BookingAction } from "@/lib/payout";
import type { Area, BlockedDate, Booking, HostBooking, Inquiry, ListingType, SyncStatus, PendingRefund, Tower, Unit } from "@/lib/types";

export const GUEST_ACTIONS = ["pay", "check_in", "dispute", "cancel"] as const satisfies BookingAction[];
export type GuestAction = (typeof GUEST_ACTIONS)[number];
export const ADMIN_ACTIONS = ["release", "refund", "refund_sent"] as const satisfies BookingAction[];
export type AdminAction = (typeof ADMIN_ACTIONS)[number];

export type RepoErrorCode =
  | "not_found"
  | "not_bookable"
  | "invalid_dates"
  | "invalid_guest"
  | "dates_unavailable"
  | "too_many_guests"
  | "invalid_transition"
  | "forbidden"
  | "unauthenticated"
  | "storage_failed"
  | "rate_limited"
  | "payments_unavailable"
  | "db_error";

export class RepoError extends Error {
  constructor(
    public readonly code: RepoErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "RepoError";
  }
}

export const TOO_MANY_HOLDS = "You already have unpaid bookings, or others are paying for this unit right now. Pay or cancel one first, or try again in 30 minutes";

/** The database columns of a host's changes. */
export function unitRow(c: UnitChanges) {
  return {
    title: c.title,
    nightly_rate_php: c.nightlyRatePhp,
    cleaning_fee_php: c.cleaningFeePhp,
    monthly_rent_php: c.monthlyRentPhp,
    sale_price_php: c.salePricePhp,
    max_guests: c.maxGuests,
    bedrooms: c.bedrooms,
    unit_number: c.unitNumber,
  };
}

export interface NewBookingInput {
  unitId: string;
  guestName: string;
  guestEmail: string;
  guestPhone: string;
  guests: number;
  checkIn: string;
  checkOut: string;
  idDocumentPath: string | null;
}

export interface NewUnitInput {
  towerId: string;
  hostId: string;
  title: string;
  listingType: ListingType;
  floorNumber: number;
  viewOrientation: string;
  bedrooms: number;
  floorAreaSqm: number | null;
  nightlyRatePhp: number | null;
  cleaningFeePhp: number;
  monthlyRentPhp: number | null;
  salePricePhp: number | null;
  maxGuests: number;
  amenities: string[];
  airbnbIcalUrl: string | null;
  unitNumber: string | null;
}

/** What a host may change about a unit later. */
export type UnitChanges = Pick<NewUnitInput, "title" | "nightlyRatePhp" | "cleaningFeePhp" | "monthlyRentPhp" | "salePricePhp" | "maxGuests" | "bedrooms" | "unitNumber">;

/** A building of the map that gets its first listing. */
export interface NewTowerInput {
  /** Who lists there first. */
  hostId: string;
  id: string;
  name: string;
  area: Area;
  city: string;
  lat: number;
  lng: number;
  totalFloors: number;
}

export interface NewInquiryInput {
  unitId: string;
  name: string;
  email: string;
  phone: string;
  message: string;
  preferredViewingDate: string | null;
  /** The stay asked about; null for rentals and units for sale. */
  stay: { checkIn: string; checkOut: string; guests: number } | null;
}

export interface IcalSyncSummary {
  added: number;
  updated: number;
  removed: number;
  conflicts: string[];
}

export interface Repo {
  readonly mode: "mock" | "supabase";
  listTowers(): Promise<Tower[]>;
  getTower(id: string): Promise<Tower | null>;
  /** Units as every visitor may see them: airbnb_ical_url and sync_error are always null. */
  listUnits(): Promise<Unit[]>;
  getUnit(id: string): Promise<Unit | null>;
  listBlocks(unitIds?: string[]): Promise<BlockedDate[]>;

  uploadIdDocument(file: File): Promise<string>;
  createBooking(input: NewBookingInput): Promise<Booking>;
  getBookingsByTokens(tokens: string[]): Promise<Booking[]>;
  /** The signed-in guest's own bookings, from any device; none when signed out. */
  listMyBookings(): Promise<Booking[]>;
  /** Door numbers by booking id, for paid bookings with these tokens or of the signed-in guest. */
  listUnitNumbers(tokens: string[]): Promise<Map<string, string>>;
  /** Guest-initiated transition, authorised by access token. "pay" is a simulation that only demo mode has. */
  applyGuestAction(bookingId: string, token: string, action: GuestAction, reason?: string): Promise<Booking>;
  /** Bookings of these units, for their host. */
  listHostBookings(unitIds: string[]): Promise<HostBooking[]>;
  /** The unit's host reports that a paid guest never came. */
  reportNoShow(bookingId: string): Promise<void>;
  /** Disputes and refunds; admins only. */
  adminCases(): Promise<Booking[]>;
  adminSettle(bookingId: string, action: AdminAction, note?: string): Promise<Booking>;
  /** Payments that must go back to a guest and have not yet; admins only. */
  adminRefunds(): Promise<PendingRefund[]>;
  /** The admin sent this one back by hand. */
  adminRefundSent(provider: string, reference: string): Promise<void>;
  /** Trusted job: files overdue no-shows and releases every payout whose 24h hold has elapsed. */
  releaseDuePayouts(now: Date): Promise<Booking[]>;

  /** Inquiries about any unit. Insert-only for the public; hosts read their own. */
  createInquiry(input: NewInquiryInput): Promise<void>;
  listInquiries(unitIds: string[]): Promise<Inquiry[]>;

  currentHostId(): Promise<string | null>;
  /** The signed-in host's own units, with the private fields. */
  listUnitsByHost(hostId: string): Promise<Unit[]>;
  /** Trusted job: every staycation with an Airbnb calendar. */
  listUnitsToSync(): Promise<Unit[]>;
  /** Adds a building when it is not there yet; returns the row either way. */
  addTower(input: NewTowerInput): Promise<Tower>;
  createUnit(input: NewUnitInput): Promise<Unit>;
  updateUnit(unit: Unit, changes: UnitChanges): Promise<Unit>;
  /** Not possible once a unit has bookings. */
  deleteUnit(unit: Unit): Promise<void>;
  addUnitPhoto(unit: Unit, file: File): Promise<Unit>;
  removeUnitPhoto(unit: Unit, url: string): Promise<Unit>;
  addManualBlock(unitId: string, start: string, end: string, note: string | null): Promise<BlockedDate>;
  deleteManualBlock(unitId: string, blockId: string): Promise<void>;
  /** Upsert imported events strictly by UID and, if the whole feed was readable, remove UIDs no longer in it. */
  replaceIcalBlocks(unitId: string, events: IcalEvent[], removeMissing: boolean): Promise<IcalSyncSummary>;
  setUnitSync(unitId: string, status: SyncStatus, error: string | null): Promise<Unit>;
}
