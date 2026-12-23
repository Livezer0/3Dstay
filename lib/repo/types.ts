import type { Booking, BlockedDate } from "@/lib/types";
import type { IcalEvent } from "@/lib/ical";
import type { BookingAction } from "@/lib/payout";
import type { Area, Inquiry, ListingType, SyncStatus, Tower, Unit } from "@/lib/types";



export type RepoErrorCode =
  | "not_found"
  | "not_bookable"
  | "invalid_dates"
  | "dates_unavailable"
  | "too_many_guests"
  | "invalid_transition"
  | "forbidden"
  | "unauthenticated"
  | "storage_failed"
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
}

/** A building of the map that gets its first listing. */
export interface NewTowerInput {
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
  /** Guest-initiated transition (pay / check_in / dispute), authorised by access token. */
  applyGuestAction(bookingId: string, token: string, action: Exclude<BookingAction, "release">, reason?: string): Promise<Booking>;
  /** Trusted job: release every payout whose 24h hold has elapsed. */
  releaseDuePayouts(now: Date): Promise<Booking[]>;

  /** Rent/sale inquiries. Insert-only for the public; hosts read their own. */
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
  /** Not possible once a unit has bookings. */
  deleteUnit(unit: Unit): Promise<void>;
  addUnitPhoto(unit: Unit, file: File): Promise<Unit>;
  removeUnitPhoto(unit: Unit, url: string): Promise<Unit>;
  addManualBlock(unitId: string, start: string, end: string, note: string | null): Promise<BlockedDate>;
  deleteManualBlock(unitId: string, blockId: string): Promise<void>;
  /** Upsert imported events strictly by UID and remove UIDs no longer in the feed. */
  replaceIcalBlocks(unitId: string, events: IcalEvent[]): Promise<IcalSyncSummary>;
  setUnitSync(unitId: string, status: SyncStatus, error: string | null): Promise<Unit>;
}
