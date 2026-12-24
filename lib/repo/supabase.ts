import "server-only";
import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import { rangesOverlap } from "@/lib/dates";
import { supabaseUrlProblem } from "@/lib/env";
import { getAdminSupabase, getPublicSupabase, getServerSupabase } from "@/lib/supabase/server";
import { noShowIsOverdue, transition, type BookingAction } from "@/lib/payout";
import type { BlockedDate, Booking, HostBooking, Inquiry, PendingRefund, Tower, Unit } from "@/lib/types";
import { RepoError, TOO_MANY_HOLDS, unitRow, type IcalSyncSummary, type Repo } from "./types";

/** The columns of units everyone may read (see the grants in supabase/schema.sql). */
const UNIT_COLUMNS =
  "id,tower_id,host_id,title,listing_type,floor_number,view_orientation,bedrooms,floor_area_sqm,nightly_rate_php,cleaning_fee_php,monthly_rent_php,sale_price_php,max_guests,amenities,photos,last_synced_at,sync_status";

/** What a host needs to know about who is coming; the rest of the booking stays with the guest. */
const HOST_BOOKING_COLUMNS = "id,unit_id,guest_name,guests,check_in,check_out,nights,total_php,payment_status,checked_in_at,no_show_at,expires_at";

function fail(error: PostgrestError | null, fallback = "Database error"): never {
  if (error?.code === "23P01" || error?.message.includes("dates_unavailable")) {
    throw new RepoError("dates_unavailable", "Those dates were just booked or blocked");
  }
  if (error?.message.includes("not_bookable")) throw new RepoError("not_bookable", "This unit can't be booked online; send an inquiry instead");
  if (error?.message.includes("too_many_guests")) throw new RepoError("too_many_guests", "Too many guests");
  if (error?.message.includes("too_many_holds")) throw new RepoError("rate_limited", TOO_MANY_HOLDS);
  if (error?.message.includes("invalid_guest")) throw new RepoError("invalid_guest", "Check the guest's name, email and mobile number");
  if (error?.message.includes("id_required")) throw new RepoError("invalid_guest", "Upload a valid government ID");
  if (error?.message.includes("invalid_dates")) throw new RepoError("invalid_dates", "Pick 1 to 30 nights, from today on");
  if (error?.message.includes("too_many_inquiries")) throw new RepoError("rate_limited", "Too many inquiries were sent just now. Please try again later");
  if (error?.message.includes("admins only")) throw new RepoError("forbidden", "Only a site admin can open this page");
  if (error?.message.includes("not_found")) throw new RepoError("not_found", "Not found");
  if (error?.code === "42501") throw new RepoError("forbidden", "Not allowed");
  if (error?.code === "P0001") throw new RepoError("invalid_transition", error.message);
  if (error?.message.includes("Invalid path specified")) {
    throw new RepoError(
      "db_error",
      "Supabase rejected the request URL. Set NEXT_PUBLIC_SUPABASE_URL to the bare Project URL (https://<ref>.supabase.co) and restart `npm run dev`.",
    );
  }
  if (error?.code === "PGRST202") {
    throw new RepoError("db_error", "The database is out of date. Run supabase/schema.sql again in the Supabase SQL Editor.");
  }
  if (error?.code === "PGRST205" || error?.code === "42P01") {
    throw new RepoError("db_error", "Supabase tables are missing. Run supabase/schema.sql in the Supabase SQL Editor.");
  }
  const urlProblem = supabaseUrlProblem();
  if (urlProblem) throw new RepoError("db_error", urlProblem);
  throw new RepoError("db_error", error?.message ?? fallback);
}

const PHOTOS = "unit-photos";

/** Path in the photo bucket of one of its public addresses. */
function photoPath(url: string): string | null {
  const at = url.indexOf(`/${PHOTOS}/`);
  return at < 0 ? null : decodeURIComponent(url.slice(at + PHOTOS.length + 2));
}

async function setPhotos(client: SupabaseClient, unitId: string, photos: string[]): Promise<Unit> {
  const { data, error } = await client.from("units").update({ photos }).eq("id", unitId).select(UNIT_COLUMNS).single();
  if (error) fail(error);
  return publicUnit(data);
}

/** Rows come back untyped (no generated Database types); narrow to our domain types here only. */
function rows<T>(data: unknown): T[] {
  return Array.isArray(data) ? (data as T[]) : [];
}
function row<T>(data: unknown): T {
  if (!data) throw new RepoError("not_found", "Not found");
  return data as T;
}

/** The changes lib/payout.ts allows for this step, or its reason why not. */
function step(booking: Parameters<typeof transition>[0], action: BookingAction, now = new Date(), note?: string) {
  const result = transition(booking, action, now, note);
  if (!result.ok) throw new RepoError("invalid_transition", result.error);
  return result.patch;
}

/** A unit as everyone may see it: the private columns are not readable, so they are always null here. */
function publicUnit(data: unknown): Unit {
  return { ...row<Omit<Unit, "airbnb_ical_url" | "sync_error" | "unit_number">>(data), airbnb_ical_url: null, sync_error: null, unit_number: null };
}

async function db(): Promise<SupabaseClient> {
  return getServerSupabase();
}

export const supabaseRepo: Repo = {
  mode: "supabase",

  async listTowers() {
    const { data, error } = await getPublicSupabase().from("towers").select("id,name,area,district,city,lat,lng,total_floors,nearby_pois").order("name");
    if (error) fail(error);
    return rows<Tower>(data);
  },
  async getTower(id) {
    const { data, error } = await getPublicSupabase().from("towers").select("id,name,area,district,city,lat,lng,total_floors,nearby_pois").eq("id", id).maybeSingle();
    if (error) fail(error);
    return (data as Tower | null) ?? null;
  },
  async listUnits() {
    const { data, error } = await getPublicSupabase().from("units").select(UNIT_COLUMNS).order("nightly_rate_php");
    if (error) fail(error);
    return rows<unknown>(data).map(publicUnit);
  },
  async getUnit(id) {
    const { data, error } = await getPublicSupabase().from("units").select(UNIT_COLUMNS).eq("id", id).maybeSingle();
    if (error?.code === "22P02") return null; // not a uuid, e.g. a demo unit's old link
    if (error) fail(error);
    return data ? publicUnit(data) : null;
  },
  async listBlocks(unitIds) {
    // an unpaid booking whose time is up no longer counts, even before the database has closed it
    let q = getPublicSupabase().from("blocked_dates").select("*").or(`hold_expires_at.is.null,hold_expires_at.gt.${new Date().toISOString()}`);
    if (unitIds) q = q.in("unit_id", unitIds);
    const { data, error } = await q;
    if (error) fail(error);
    return rows<BlockedDate>(data);
  },

  async uploadIdDocument(file) {
    const client = getAdminSupabase() ?? (await db());
    const ext = (file.name.split(".").pop() ?? "bin").replace(/[^\w]/g, "").slice(0, 5);
    const path = `${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}.${ext}`;
    const { error } = await client.storage.from("guest-ids").upload(path, file, { contentType: file.type, upsert: false });
    if (error) throw new RepoError("storage_failed", `ID upload failed: ${error.message}`);
    return `storage://guest-ids/${path}`;
  },

  async createBooking(input) {
    const { data, error } = await (await db()).rpc("create_booking", {
      p_unit_id: input.unitId,
      p_guest_name: input.guestName,
      p_guest_email: input.guestEmail,
      p_guest_phone: input.guestPhone,
      p_guests: input.guests,
      p_check_in: input.checkIn,
      p_check_out: input.checkOut,
      p_guest_id_doc_url: input.idDocumentPath,
    });
    if (error) fail(error);
    return row<Booking>(data);
  },

  async getBookingsByTokens(tokens) {
    if (tokens.length === 0) return [];
    const { data, error } = await (await db()).rpc("get_bookings_by_tokens", { p_tokens: tokens });
    if (error) fail(error);
    return rows<Booking>(data);
  },

  async listMyBookings() {
    const client = await db();
    const { data: auth } = await client.auth.getUser();
    if (!auth.user) return [];
    const { data, error } = await client.rpc("my_bookings");
    if (error) fail(error);
    return rows<Booking>(data);
  },

  async listUnitNumbers(tokens) {
    const { data, error } = await (await db()).rpc("guest_unit_numbers", { p_tokens: tokens });
    if (error) fail(error);
    return new Map(rows<{ booking_id: string; unit_number: string }>(data).map((r) => [r.booking_id, r.unit_number]));
  },

  async applyGuestAction(bookingId, token, action, reason) {
    if (action === "pay") {
      throw new RepoError("payments_unavailable", "Pay with the button on the trips page");
    }
    const booking = (await this.getBookingsByTokens([token])).find((b) => b.id === bookingId);
    if (!booking) throw new RepoError("not_found", "Booking not found");
    const { data, error } = await (await db()).rpc("update_booking_status", {
      p_id: bookingId,
      p_token: token,
      p_status: step(booking, action).payment_status,
      p_dispute_reason: reason ?? null,
    });
    if (error) fail(error);
    return row<Booking>(data);
  },

  async listHostBookings(unitIds) {
    if (unitIds.length === 0) return [];
    const { data, error } = await (await db()).from("bookings").select(HOST_BOOKING_COLUMNS).in("unit_id", unitIds).order("check_in");
    if (error) fail(error);
    return rows<HostBooking>(data);
  },
  async reportNoShow(bookingId) {
    const client = await db();
    const { data, error: readErr } = await client.from("bookings").select(HOST_BOOKING_COLUMNS).eq("id", bookingId).maybeSingle();
    if (readErr) fail(readErr);
    step(row<HostBooking>(data), "no_show");
    const { error } = await client.rpc("report_no_show", { p_id: bookingId });
    if (error) fail(error);
  },
  async adminCases() {
    const { data, error } = await (await db()).rpc("admin_cases");
    if (error) fail(error);
    return rows<Booking>(data);
  },
  async adminRefunds() {
    const { data, error } = await (await db()).rpc("admin_refunds");
    if (error) fail(error);
    return rows<PendingRefund>(data);
  },
  async adminRefundSent(provider, reference) {
    const { error } = await (await db()).rpc("admin_refund_sent", { p_provider: provider, p_reference: reference });
    if (error) fail(error);
  },
  async adminSettle(bookingId, action, note) {
    const booking = (await this.adminCases()).find((b) => b.id === bookingId);
    if (!booking) throw new RepoError("not_found", "Case not found");
    const { data, error } = await (await db()).rpc("admin_settle", {
      p_id: bookingId,
      p_status: step(booking, action, new Date(), note).payment_status,
      p_note: note ?? null,
    });
    if (error) fail(error);
    return row<Booking>(data);
  },

  async releaseDuePayouts(now) {
    const admin = getAdminSupabase();
    if (!admin) throw new RepoError("forbidden", "SUPABASE_SERVICE_ROLE_KEY is required to release payouts");
    const { data, error } = await admin.from("bookings").select("*").in("payment_status", ["paid_held_in_escrow", "checked_in", "no_show"]);
    if (error) fail(error);
    const released: Booking[] = [];
    for (const b of rows<Booking>(data)) {
      const action = noShowIsOverdue(b, now) ? "no_show" : "release"; // a no-show is released 24h later, by a next run
      const result = transition(b, action, now);
      if (!result.ok) continue;
      // only if it is still in the state we judged: a guest may just have reported a problem
      const { data: done, error: writeErr } = await admin.from("bookings").update(result.patch).eq("id", b.id).eq("payment_status", b.payment_status).select("*");
      if (writeErr) fail(writeErr);
      if (action === "release") released.push(...rows<Booking>(done));
    }
    return released;
  },

  async createInquiry(input) {
    // Insert without returning the row: the public may write inquiries but never read them.
    const { error } = await (await db()).from("inquiries").insert({
      unit_id: input.unitId,
      name: input.name,
      email: input.email,
      phone: input.phone,
      message: input.message,
      preferred_viewing_date: input.preferredViewingDate,
      check_in: input.stay?.checkIn ?? null,
      check_out: input.stay?.checkOut ?? null,
      guests: input.stay?.guests ?? null,
    });
    if (error) fail(error);
  },
  async listInquiries(unitIds) {
    if (unitIds.length === 0) return [];
    const { data, error } = await (await db()).from("inquiries").select("*").in("unit_id", unitIds).order("created_at", { ascending: false });
    if (error) fail(error);
    return rows<Inquiry>(data);
  },

  async currentHostId() {
    const { data } = await (await db()).auth.getUser();
    return data.user?.id ?? null;
  },
  async listUnitsByHost(hostId) {
    const { data, error } = await (await db()).rpc("my_units");
    if (error) fail(error);
    return rows<Unit>(data).filter((u) => u.host_id === hostId);
  },
  async listUnitsToSync() {
    const admin = getAdminSupabase();
    if (!admin) throw new RepoError("forbidden", "SUPABASE_SERVICE_ROLE_KEY is required for the scheduled sync");
    const { data, error } = await admin.from("units").select("*").eq("listing_type", "stay").not("airbnb_ical_url", "is", null);
    if (error) fail(error);
    return rows<Unit>(data);
  },
  async addTower(input) {
    const client = getAdminSupabase();
    if (!client) {
      throw new RepoError("db_error", "This building has no listings yet, and adding it needs SUPABASE_SERVICE_ROLE_KEY in the server's settings (.env.local)");
    }
    const { error } = await client.rpc("add_tower", {
      p_host: input.hostId,
      p_id: input.id,
      p_name: input.name,
      p_area: input.area,
      p_city: input.city,
      p_lat: input.lat,
      p_lng: input.lng,
      p_total_floors: input.totalFloors,
    });
    if (error?.message.includes("too_many_buildings")) throw new RepoError("forbidden", "You have added the most buildings one account can add");
    if (error) fail(error);
    const { data, error: readErr } = await client.from("towers").select("*").eq("id", input.id).single();
    if (readErr) fail(readErr);
    return row<Tower>(data);
  },
  async createUnit(input) {
    const { data, error } = await (await db())
      .from("units")
      .insert({
        tower_id: input.towerId,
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
      })
      .select(UNIT_COLUMNS)
      .single();
    if (error) fail(error);
    return { ...publicUnit(data), unit_number: input.unitNumber };
  },

  async updateUnit(unit, changes) {
    // the signed-in host's own client: the database lets nobody change another host's unit
    const { data, error } = await (await db()).from("units").update(unitRow(changes)).eq("id", unit.id).eq("host_id", unit.host_id).select(UNIT_COLUMNS).single();
    if (error) fail(error);
    return { ...publicUnit(data), unit_number: changes.unitNumber };
  },

  async deleteUnit(unit) {
    const client = await db();
    const { error } = await client.from("units").delete().eq("id", unit.id);
    if (error?.code === "23503") throw new RepoError("forbidden", "This unit has bookings, so it can't be removed");
    if (error) fail(error);
    const files = unit.photos.map(photoPath).filter((p): p is string => p !== null);
    if (files.length > 0) await client.storage.from(PHOTOS).remove(files); // a file left behind does no harm
  },

  async addUnitPhoto(unit, file) {
    const client = await db();
    const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
    const path = `${unit.host_id}/${unit.id}/${crypto.randomUUID()}.${ext}`;
    const { error } = await client.storage.from(PHOTOS).upload(path, file, { contentType: file.type, upsert: false });
    if (error) throw new RepoError("storage_failed", `Photo upload failed: ${error.message}`);
    const url = client.storage.from(PHOTOS).getPublicUrl(path).data.publicUrl;
    return setPhotos(client, unit.id, [...unit.photos, url]);
  },

  async removeUnitPhoto(unit, url) {
    const client = await db();
    const updated = await setPhotos(client, unit.id, unit.photos.filter((p) => p !== url));
    const path = photoPath(url);
    if (path) await client.storage.from(PHOTOS).remove([path]);
    return updated;
  },

  async addManualBlock(unitId, start, end, note) {
    const id = crypto.randomUUID();
    const { data, error } = await (await db())
      .from("blocked_dates")
      .insert({ id, unit_id: unitId, external_uid: id, start_date: start, end_date: end, source: "manual", note })
      .select("*")
      .single();
    if (error) fail(error);
    return row<BlockedDate>(data);
  },

  async deleteManualBlock(unitId, blockId) {
    const { data, error } = await (await db())
      .from("blocked_dates")
      .delete()
      .eq("id", blockId)
      .eq("unit_id", unitId)
      .eq("source", "manual")
      .select("id");
    if (error) fail(error);
    if (rows<{ id: string }>(data).length === 0) throw new RepoError("not_found", "Manual block not found");
  },

  async replaceIcalBlocks(unitId, events, removeMissing) {
    // Host session when called from the dashboard; service role when called by cron.
    const client = getAdminSupabase() ?? (await db());
    const { data: existingData, error: readErr } = await client
      .from("blocked_dates")
      .select("*")
      .eq("unit_id", unitId);
    if (readErr) fail(readErr);
    const existing = rows<BlockedDate>(existingData);
    const imported = new Map(existing.filter((b) => b.source === "airbnb_ical").map((b) => [b.external_uid, b]));
    const native = existing.filter((b) => b.source === "native");

    const summary: IcalSyncSummary = { added: 0, updated: 0, removed: 0, conflicts: [] };
    for (const ev of events) {
      const prev = imported.get(ev.uid);
      if (!prev) summary.added++;
      else if (prev.start_date !== ev.start || prev.end_date !== ev.end) summary.updated++;
      if (native.some((b) => rangesOverlap(ev.start, ev.end, b.start_date, b.end_date))) summary.conflicts.push(ev.uid);
    }

    if (events.length > 0) {
      // Upsert keyed strictly by (unit_id, source, external_uid) — the iCal UID.
      const { error } = await client.from("blocked_dates").upsert(
        events.map((ev) => ({
          unit_id: unitId,
          external_uid: ev.uid,
          start_date: ev.start,
          end_date: ev.end,
          source: "airbnb_ical",
          note: ev.summary,
          updated_at: new Date().toISOString(),
        })),
        { onConflict: "unit_id,source,external_uid" },
      );
      if (error) fail(error);
    }

    if (!removeMissing) return summary;
    const keep = new Set(events.map((e) => e.uid));
    const stale = [...imported.values()].filter((b) => !keep.has(b.external_uid)).map((b) => b.id);
    if (stale.length > 0) {
      const { error } = await client.from("blocked_dates").delete().in("id", stale);
      if (error) fail(error);
    }
    summary.removed = stale.length;
    return summary;
  },

  async setUnitSync(unitId, status, error) {
    const client = getAdminSupabase() ?? (await db());
    const patch: Record<string, string | null> = { sync_status: status, sync_error: error };
    if (status === "ok") patch.last_synced_at = new Date().toISOString();
    const { data, error: dbErr } = await client.from("units").update(patch).eq("id", unitId).select(UNIT_COLUMNS).single();
    if (dbErr) fail(dbErr);
    return publicUnit(data);
  },
};
