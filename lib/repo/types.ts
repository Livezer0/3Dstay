import type { Booking, BlockedDate } from "@/lib/types";
import type { IcalEvent } from "@/lib/ical";
import type { BookingAction } from "@/lib/payout";
import type { Inquiry, ListingType, SyncStatus, Tower, Unit } from "@/lib/types";



export type RepoErrorCode =
  | "not_found"
  | "not_bookable"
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
  listUnits(): Promise<Unit[]>;
  getUnit(id: string): Promise<Unit | null>;
  listBlocks(unitIds?: string[]): Promise<BlockedDate[]>;

  uploadIdDocument(file: File): Promise<string>;
  createBooking(input: NewBookingInput): Promise<Booking>;
  getBookingsByTokens(tokens: string[]): Promise<Booking[]>;
  /** Guest-initiated transition (pay / check_in / dispute), authorised by access token. */
  applyGuestAction(bookingId: string, token: string, action: Exclude<BookingAction, "release">, reason?: string): Promise<Booking>;
  /** Trusted job: release every payout whose 24h hold has elapsed. */
  releaseDuePayouts(now: Date): Promise<Booking[]>;

  /** Rent/sale inquiries. Insert-only for the public; hosts read their own. */
  createInquiry(input: NewInquiryInput): Promise<void>;
  listInquiries(unitIds: string[]): Promise<Inquiry[]>;

  currentHostId(): Promise<string | null>;
  listUnitsByHost(hostId: string): Promise<Unit[]>;
  createUnit(input: NewUnitInput): Promise<Unit>;
  addManualBlock(unitId: string, start: string, end: string, note: string | null): Promise<BlockedDate>;
  deleteManualBlock(unitId: string, blockId: string): Promise<void>;
  /** Upsert imported events strictly by UID and remove UIDs no longer in the feed. */
  replaceIcalBlocks(unitId: string, events: IcalEvent[]): Promise<IcalSyncSummary>;
  setUnitSync(unitId: string, status: SyncStatus, error: string | null): Promise<Unit>;
}
