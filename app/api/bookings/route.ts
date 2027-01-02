import { handleError, int, jsonError, str } from "@/lib/api";
import { isIsoDate, isRangeFree, manilaToday, nightsBetween } from "@/lib/dates";
import { genuineFile } from "@/lib/files";
import { onlineBooking } from "@/lib/mode";
import { getRepo } from "@/lib/repo";
import { payments } from "@/lib/repo/payments";
import type { BookingWithUnit } from "@/lib/types";

const MAX_ID_BYTES = 5 * 1024 * 1024;
const ID_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "application/pdf"]);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[+\d][\d\s()-]{6,19}$/;

/** POST multipart/form-data: create a booking and block its dates immediately. */
export async function POST(request: Request) {
  if (!onlineBooking()) return jsonError("Online booking is not open yet. Send the host an inquiry instead", 403);
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return jsonError("Expected multipart/form-data", 400);
  }

  const unitId = str(form.get("unitId"), 100);
  const checkIn = form.get("checkIn");
  const checkOut = form.get("checkOut");
  const guests = int(form.get("guests"), 1, 20);
  const guestName = str(form.get("guestName"), 120);
  const guestEmail = str(form.get("guestEmail"), 200);
  const guestPhone = str(form.get("guestPhone"), 30);
  const idDoc = form.get("idDocument");

  const errors: Record<string, string> = {};
  if (!unitId) errors.unitId = "Missing unit";
  if (!isIsoDate(checkIn)) errors.checkIn = "Pick a check-in date";
  if (!isIsoDate(checkOut)) errors.checkOut = "Pick a check-out date";
  if (isIsoDate(checkIn) && isIsoDate(checkOut)) {
    if (checkIn < manilaToday()) errors.checkIn = "Check-in can't be in the past";
    const nights = nightsBetween(checkIn, checkOut);
    if (nights < 1) errors.checkOut = "Check-out must be after check-in";
    if (nights > 30) errors.checkOut = "Staycations are limited to 30 nights";
  }
  if (!guests) errors.guests = "Guests must be between 1 and 20";
  if (!guestName) errors.guestName = "Enter the guest's full name";
  if (!guestEmail || !EMAIL_RE.test(guestEmail)) errors.guestEmail = "Enter a valid email";
  if (!guestPhone || !PHONE_RE.test(guestPhone)) errors.guestPhone = "Enter a valid mobile number";
  if (!(idDoc instanceof File) || idDoc.size === 0) errors.idDocument = "Upload a valid government ID";
  else if (idDoc.size > MAX_ID_BYTES) errors.idDocument = "ID file must be 5 MB or smaller";
  else if (!ID_TYPES.has(idDoc.type)) errors.idDocument = "ID must be a JPG, PNG, WEBP, HEIC or PDF";
  const idFile = idDoc instanceof File && !errors.idDocument ? await genuineFile(idDoc, ID_TYPES) : null;
  if (!idFile && !errors.idDocument) errors.idDocument = "This file is not a readable photo or PDF. Take a new photo of your ID";
  if (Object.keys(errors).length > 0 || !unitId || !isIsoDate(checkIn) || !isIsoDate(checkOut) || !guests || !guestName || !guestEmail || !guestPhone || !idFile) {
    return jsonError("Please fix the highlighted fields", 422, { fields: errors });
  }

  try {
    const repo = getRepo();
    const unit = await repo.getUnit(unitId);
    if (!unit) return jsonError("Unit not found", 404);
    if (unit.listing_type !== "stay") return jsonError("This unit can't be booked online; send an inquiry instead", 422);
    if (guests > unit.max_guests) return jsonError(`This unit sleeps up to ${unit.max_guests}`, 422, { fields: { guests: `Max ${unit.max_guests} guests` } });

    // Pre-check availability (the DB / store re-checks atomically on insert).
    const blocks = await repo.listBlocks([unitId]);
    if (!isRangeFree(checkIn, checkOut, blocks.map((b) => ({ start: b.start_date, end: b.end_date })))) {
      return jsonError("Those dates are no longer available", 409, { code: "dates_unavailable" });
    }

    const idDocumentPath = await repo.uploadIdDocument(idFile);
    const booking = await repo.createBooking({
      unitId, checkIn, checkOut, guests, guestName, guestEmail, guestPhone, idDocumentPath,
    });
    return Response.json({ booking }, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
}

/** GET ?tokens=a,b — this device's bookings (by their access tokens) and, when signed in, the guest's own. */
export async function GET(request: Request) {
  const tokens = (new URL(request.url).searchParams.get("tokens") ?? "")
    .split(",")
    .map((t) => t.trim())
    .filter((t) => /^[0-9a-f-]{36}$/i.test(t))
    .slice(0, 50);
  try {
    const repo = getRepo();
    const [byToken, mine] = await Promise.all([repo.getBookingsByTokens(tokens), repo.listMyBookings()]);
    const bookings = [...new Map([...byToken, ...mine].map((b) => [b.id, b])).values()];
    const [units, towers, numbers] = await Promise.all([repo.listUnits(), repo.listTowers(), bookings.length ? repo.listUnitNumbers(tokens) : new Map<string, string>()]);
    const trips: BookingWithUnit[] = [];
    for (const booking of bookings) {
      const unit = units.find((u) => u.id === booking.unit_id);
      const tower = unit && towers.find((t) => t.id === unit.tower_id);
      if (unit && tower) trips.push({ booking, unit, tower, unitNumber: numbers.get(booking.id) ?? null });
    }
    trips.sort((a, b) => a.booking.check_in.localeCompare(b.booking.check_in));
    // demo: one click marks it paid; test: PayMongo without real money; live: real money; none: not set up yet
    const pay = repo.mode === "mock" ? "demo" : (payments()?.test ?? null);
    return Response.json({ trips, pay: pay === "demo" ? "demo" : pay === null ? "none" : pay ? "test" : "live" });
  } catch (err) {
    return handleError(err);
  }
}
