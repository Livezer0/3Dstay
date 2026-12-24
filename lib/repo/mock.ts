import "server-only";
import { DEMO_HOST_ID, MOCK_TOWERS, MOCK_UNITS, mockBlockedDates } from "@/data/mock-stays";
import { isRangeFree, nightsBetween, rangesOverlap } from "@/lib/dates";
import { MAX_HOLDS, noShowIsOverdue, opensDates, transition, UNPAID_HOLD_MS, type BookingAction } from "@/lib/payout";
import { quote } from "@/lib/pricing";
import type { BlockedDate, Booking, Inquiry, Tower, Unit } from "@/lib/types";
import { RepoError, TOO_MANY_HOLDS, type IcalSyncSummary, type NewBookingInput, type NewInquiryInput, type NewTowerInput, type NewUnitInput, unitRow, type Repo } from "./types";

interface MockState {
  towers: Tower[];
  units: Unit[];
  blocks: BlockedDate[];
  bookings: Booking[];
  inquiries: Inquiry[];
}

// Persist across dev hot reloads / route module instances.
const g = globalThis as typeof globalThis & { __manila3dMock?: MockState };

function state(): MockState {
  g.__manila3dMock ??= {
    towers: structuredClone(MOCK_TOWERS),
    units: structuredClone(MOCK_UNITS),
    blocks: mockBlockedDates(),
    bookings: [],
    inquiries: [],
  };
  return g.__manila3dMock;
}

const clone = <T,>(v: T): T => structuredClone(v);

/** What visitors may see: the host's private calendar address stays here. */
const publicUnit = (u: Unit): Unit => ({ ...clone(u), airbnb_ical_url: null, sync_error: null, unit_number: null });

/** Every change of a booking's status goes through here: lib/payout.ts decides, then the dates follow. */
function move(b: Booking, action: BookingAction, now: Date, note?: string): void {
  const result = transition(b, action, now, note);
  if (!result.ok) throw new RepoError("invalid_transition", result.error);
  Object.assign(b, result.patch);
  if (opensDates(b.payment_status, b.check_in, now)) state().blocks = state().blocks.filter((x) => x.booking_id !== b.id);
}

/** Unpaid bookings whose time is up give their dates back (the database does this every minute). */
function expireUnpaid(): void {
  const now = new Date();
  for (const b of state().bookings) {
    if (b.payment_status === "pending_payment" && transition(b, "expire", now).ok) move(b, "expire", now);
  }
}

function mustUnit(id: string): Unit {
  const unit = state().units.find((u) => u.id === id);
  if (!unit) throw new RepoError("not_found", "Unit not found");
  return unit;
}

export const mockRepo: Repo = {
  mode: "mock",

  async listTowers() {
    return clone(state().towers);
  },
  async getTower(id) {
    return clone(state().towers.find((t) => t.id === id) ?? null);
  },
  async listUnits() {
    return state().units.map(publicUnit);
  },
  async getUnit(id) {
    const unit = state().units.find((u) => u.id === id);
    return unit ? publicUnit(unit) : null;
  },
  async listBlocks(unitIds) {
    expireUnpaid();
    const all = state().blocks;
    return clone(unitIds ? all.filter((b) => unitIds.includes(b.unit_id)) : all);
  },

  async uploadIdDocument(file) {
    // Mock mode keeps only metadata; the file itself is discarded.
    return `mock://guest-ids/${crypto.randomUUID()}-${file.name.replace(/[^\w.-]/g, "_")}`;
  },

  async createBooking(input: NewBookingInput) {
    expireUnpaid();
    const s = state();
    const unit = mustUnit(input.unitId);
    if (unit.listing_type !== "stay" || unit.nightly_rate_php === null) {
      throw new RepoError("not_bookable", "This unit is not a staycation; send an inquiry instead");
    }
    const nightlyRate = unit.nightly_rate_php;
    if (!input.guestName.trim()) throw new RepoError("invalid_guest", "Enter the guest's full name");
    if (!input.idDocumentPath) throw new RepoError("invalid_guest", "Upload a valid government ID");
    const phone = (p: string) => p.replace(/\D/g, "").slice(-10);
    const email = (e: string) => e.trim().toLowerCase().replace(/\+[^@]*@/, "@");
    const holds = s.bookings.filter((b) => b.payment_status === "pending_payment");
    if (
      holds.filter((b) => email(b.guest_email) === email(input.guestEmail) || phone(b.guest_phone) === phone(input.guestPhone)).length >= MAX_HOLDS.visitor ||
      holds.filter((b) => b.unit_id === unit.id).length >= MAX_HOLDS.unit
    ) {
      throw new RepoError("rate_limited", TOO_MANY_HOLDS);
    }
    if (input.guests > unit.max_guests) throw new RepoError("too_many_guests", `Max ${unit.max_guests} guests`);
    const blocked = s.blocks
      .filter((b) => b.unit_id === unit.id)
      .map((b) => ({ start: b.start_date, end: b.end_date }));
    if (!isRangeFree(input.checkIn, input.checkOut, blocked)) {
      throw new RepoError("dates_unavailable", "Those dates were just booked or blocked");
    }
    const q = quote(nightlyRate, unit.cleaning_fee_php, input.checkIn, input.checkOut);
    const booking: Booking = {
      id: crypto.randomUUID(),
      unit_id: unit.id,
      guest_id: null,
      guest_name: input.guestName,
      guest_email: input.guestEmail,
      guest_phone: input.guestPhone,
      guests: input.guests,
      check_in: input.checkIn,
      check_out: input.checkOut,
      nights: nightsBetween(input.checkIn, input.checkOut),
      nightly_rate_php: nightlyRate,
      cleaning_fee_php: unit.cleaning_fee_php,
      platform_fee_php: q.platformFee,
      total_php: q.total,
      payment_status: "pending_payment",
      guest_id_doc_url: input.idDocumentPath,
      pmo_pass_generated: false,
      access_token: crypto.randomUUID(),
      paid_at: null,
      checked_in_at: null,
      payout_released_at: null,
      disputed_at: null,
      dispute_reason: null,
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + UNPAID_HOLD_MS).toISOString(),
      cancelled_at: null,
      no_show_at: null,
      resolved_at: null,
      resolution_note: null,
      refunded_at: null,
      payment_provider: null,
      payment_reference: null,
      late_payment_at: null,
      late_refunded_at: null,
    };
    // Synchronous section: check + insert happen without an await in between.
    s.bookings.push(booking);
    s.blocks.push({
      id: crypto.randomUUID(),
      unit_id: unit.id,
      external_uid: booking.id,
      start_date: booking.check_in,
      end_date: booking.check_out,
      source: "native",
      booking_id: booking.id,
      note: "Manila3D Stays booking",
    });
    return clone(booking);
  },

  async getBookingsByTokens(tokens) {
    expireUnpaid();
    return clone(state().bookings.filter((b) => tokens.includes(b.access_token)));
  },

  async listUnitNumbers(tokens) {
    const paid = state().bookings.filter((b) => tokens.includes(b.access_token) && ["paid_held_in_escrow", "checked_in", "payout_released", "disputed"].includes(b.payment_status));
    return new Map(paid.flatMap((b) => { const n = mustUnit(b.unit_id).unit_number; return n ? [[b.id, n] as const] : []; }));
  },
  async adminRefunds() {
    return []; // no real money in demo mode
  },
  async adminRefundSent() {},

  async listMyBookings() {
    return []; // no guest accounts in demo mode: trips come from this device's tokens
  },

  async applyGuestAction(bookingId, token, action, reason) {
    const booking = state().bookings.find((b) => b.id === bookingId && b.access_token === token);
    if (!booking) throw new RepoError("not_found", "Booking not found");
    move(booking, action, new Date(), reason);
    return clone(booking);
  },

  async listHostBookings(unitIds) {
    expireUnpaid();
    return clone(state().bookings.filter((b) => unitIds.includes(b.unit_id))).map(
      ({ id, unit_id, guest_name, guests, check_in, check_out, nights, total_php, payment_status, checked_in_at, no_show_at, expires_at }) =>
        ({ id, unit_id, guest_name, guests, check_in, check_out, nights, total_php, payment_status, checked_in_at, no_show_at, expires_at }),
    );
  },
  async reportNoShow(bookingId) {
    const booking = state().bookings.find((b) => b.id === bookingId);
    if (!booking || mustUnit(booking.unit_id).host_id !== DEMO_HOST_ID) throw new RepoError("not_found", "Booking not found");
    move(booking, "no_show", new Date());
  },
  async adminCases() {
    return clone(state().bookings.filter((b) => b.payment_status === "disputed" || b.payment_status === "refund_pending"));
  },
  async adminSettle(bookingId, action, note) {
    const booking = state().bookings.find((b) => b.id === bookingId);
    if (!booking || !["disputed", "refund_pending"].includes(booking.payment_status)) throw new RepoError("not_found", "Case not found");
    move(booking, action, new Date(), note);
    return clone(booking);
  },

  async releaseDuePayouts(now) {
    const released: Booking[] = [];
    for (const b of state().bookings) {
      if (noShowIsOverdue(b, now)) move(b, "no_show", now);
      if (b.payment_status === "disputed" || !transition(b, "release", now).ok) continue; // a dispute waits for an admin
      move(b, "release", now);
      released.push(clone(b));
    }
    return released;
  },

  async createInquiry(input: NewInquiryInput) {
    const unit = mustUnit(input.unitId);
    if ((unit.listing_type === "stay") !== (input.stay !== null)) throw new RepoError("not_bookable", "Add dates and guests for a staycation, and only then");
    const since = (ms: number) => new Date(Date.now() - ms).toISOString();
    const recent = state().inquiries;
    if (
      recent.filter((q) => q.unit_id === unit.id && q.created_at > since(3_600_000)).length >= 10 ||
      recent.filter((q) => q.email.toLowerCase() === input.email.toLowerCase() && q.created_at > since(86_400_000)).length >= 5
    ) {
      throw new RepoError("rate_limited", "Too many inquiries were sent just now. Please try again later");
    }
    state().inquiries.push({
      id: crypto.randomUUID(),
      unit_id: unit.id,
      name: input.name,
      email: input.email,
      phone: input.phone,
      message: input.message,
      preferred_viewing_date: input.preferredViewingDate,
      check_in: input.stay?.checkIn ?? null,
      check_out: input.stay?.checkOut ?? null,
      guests: input.stay?.guests ?? null,
      created_at: new Date().toISOString(),
    });
  },
  async listInquiries(unitIds) {
    return clone(
      state().inquiries.filter((q) => unitIds.includes(q.unit_id)).sort((a, b) => b.created_at.localeCompare(a.created_at)),
    );
  },

  async currentHostId() {
    return DEMO_HOST_ID;
  },
  async listUnitsByHost(hostId) {
    return clone(state().units.filter((u) => u.host_id === hostId));
  },
  async listUnitsToSync() {
    return clone(state().units.filter((u) => u.listing_type === "stay" && u.airbnb_ical_url));
  },
  async addTower(input: NewTowerInput) {
    const s = state();
    const known = s.towers.find((t) => t.id === input.id);
    if (known) return clone(known);
    const tower: Tower = { id: input.id, name: input.name, area: input.area, district: input.area, city: input.city, lat: input.lat, lng: input.lng, total_floors: input.totalFloors, nearby_pois: [] };
    s.towers.push(tower);
    return clone(tower);
  },
  async createUnit(input: NewUnitInput) {
    const s = state();
    const tower = s.towers.find((t) => t.id === input.towerId);
    if (!tower) throw new RepoError("not_found", "Tower not found");
    if (input.floorNumber > tower.total_floors) throw new RepoError("forbidden", `${tower.name} has ${tower.total_floors} floors`);
    const unit: Unit = {
      id: `${tower.id}-${crypto.randomUUID().slice(0, 8)}`,
      tower_id: tower.id,
      host_id: input.hostId,
      title: input.title,
      listing_type: input.listingType,
      floor_number: input.floorNumber,
      view_orientation: input.viewOrientation,
      bedrooms: input.bedrooms,
      floor_area_sqm: input.floorAreaSqm,
      nightly_rate_php: input.nightlyRatePhp,
      cleaning_fee_php: input.cleaningFeePhp,
      monthly_rent_php: input.monthlyRentPhp,
      sale_price_php: input.salePricePhp,
      max_guests: input.maxGuests,
      amenities: input.amenities,
      photos: [],
      airbnb_ical_url: input.airbnbIcalUrl,
      unit_number: input.unitNumber,
      last_synced_at: null,
      sync_status: "never",
      sync_error: null,
    };
    s.units.push(unit);
    return clone(unit);
  },

  async updateUnit(unit, c) {
    const own = mustUnit(unit.id);
    Object.assign(own, unitRow(c));
    return clone(own);
  },

  async deleteUnit(unit) {
    const s = state();
    if (s.bookings.some((b) => b.unit_id === unit.id)) throw new RepoError("forbidden", "This unit has bookings, so it can't be removed");
    s.units = s.units.filter((u) => u.id !== unit.id);
    s.blocks = s.blocks.filter((b) => b.unit_id !== unit.id);
    s.inquiries = s.inquiries.filter((q) => q.unit_id !== unit.id);
  },
  async addUnitPhoto(unit, file) {
    const own = mustUnit(unit.id);
    own.photos.push(`data:${file.type};base64,${Buffer.from(await file.arrayBuffer()).toString("base64")}`);
    return clone(own);
  },
  async removeUnitPhoto(unit, url) {
    const own = mustUnit(unit.id);
    const at = own.photos.indexOf(url);
    if (at >= 0) own.photos.splice(at, 1);
    return clone(own);
  },

  async addManualBlock(unitId, start, end, note) {
    expireUnpaid();
    const s = state();
    mustUnit(unitId);
    // Same rule as the DB exclusion constraint: platform-owned blocks never overlap.
    const clash = s.blocks.find(
      (b) => b.unit_id === unitId && b.source !== "airbnb_ical" && rangesOverlap(start, end, b.start_date, b.end_date),
    );
    if (clash) throw new RepoError("dates_unavailable", "Overlaps an existing booking or block");
    const id = crypto.randomUUID();
    const block: BlockedDate = {
      id, unit_id: unitId, external_uid: id, start_date: start, end_date: end, source: "manual", booking_id: null, note,
    };
    s.blocks.push(block);
    return clone(block);
  },

  async deleteManualBlock(unitId, blockId) {
    const s = state();
    const idx = s.blocks.findIndex((b) => b.id === blockId && b.unit_id === unitId);
    if (idx < 0) throw new RepoError("not_found", "Block not found");
    if (s.blocks[idx].source !== "manual") {
      throw new RepoError("forbidden", "Only manual blocks can be removed here");
    }
    s.blocks.splice(idx, 1);
  },

  async replaceIcalBlocks(unitId, events, removeMissing) {
    const s = state();
    mustUnit(unitId);
    const summary: IcalSyncSummary = { added: 0, updated: 0, removed: 0, conflicts: [] };
    const seen = new Set<string>();
    for (const ev of events) {
      seen.add(ev.uid);
      const existing = s.blocks.find(
        (b) => b.unit_id === unitId && b.source === "airbnb_ical" && b.external_uid === ev.uid,
      );
      if (existing) {
        if (existing.start_date !== ev.start || existing.end_date !== ev.end) summary.updated++;
        existing.start_date = ev.start;
        existing.end_date = ev.end;
        existing.note = ev.summary;
      } else {
        s.blocks.push({
          id: crypto.randomUUID(), unit_id: unitId, external_uid: ev.uid, start_date: ev.start, end_date: ev.end,
          source: "airbnb_ical", booking_id: null, note: ev.summary,
        });
        summary.added++;
      }
      const native = s.blocks.find(
        (b) => b.unit_id === unitId && b.source === "native" && rangesOverlap(ev.start, ev.end, b.start_date, b.end_date),
      );
      if (native) summary.conflicts.push(ev.uid);
    }
    if (!removeMissing) return summary;
    const before = s.blocks.length;
    s.blocks = s.blocks.filter((b) => !(b.unit_id === unitId && b.source === "airbnb_ical" && !seen.has(b.external_uid)));
    summary.removed = before - s.blocks.length;
    return summary;
  },

  async setUnitSync(unitId, status, error) {
    const unit = mustUnit(unitId);
    unit.sync_status = status;
    unit.sync_error = error;
    if (status === "ok") unit.last_synced_at = new Date().toISOString();
    return clone(unit);
  },
};
