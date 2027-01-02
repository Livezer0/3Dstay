import { handleError, int, jsonError, readJson, str } from "@/lib/api";
import { isIsoDate, isRangeFree, manilaToday, nightsBetween } from "@/lib/dates";
import { onlineBooking } from "@/lib/mode";
import { getRepo } from "@/lib/repo";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[+\d][\d\s()-]{6,19}$/;

/** POST { unitId, name, email, phone, message?, preferredViewingDate? } or, for a staycation, { ..., checkIn, checkOut, guests }. */
export async function POST(request: Request) {
  const body = await readJson(request);
  if (!body) return jsonError("Invalid JSON body", 400);
  const unitId = str(body.unitId, 100);
  const name = str(body.name, 120);
  const email = str(body.email, 200);
  const phone = str(body.phone, 30);
  const message = typeof body.message === "string" ? body.message.trim().slice(0, 2000) : "";
  const viewing = body.preferredViewingDate;

  const fields: Record<string, string> = {};
  if (!unitId) fields.unitId = "Missing unit";
  if (!name) fields.name = "Enter your name";
  if (!email || !EMAIL_RE.test(email)) fields.email = "Enter a valid email";
  if (!phone || !PHONE_RE.test(phone)) fields.phone = "Enter a valid mobile number";
  if (viewing !== undefined && viewing !== null && viewing !== "" && (!isIsoDate(viewing) || viewing < manilaToday())) {
    fields.preferredViewingDate = "Pick a viewing date from today on";
  }
  if (Object.keys(fields).length > 0 || !unitId || !name || !email || !phone) {
    return jsonError("Please fix the highlighted fields", 422, { fields });
  }

  try {
    const repo = getRepo();
    const unit = await repo.getUnit(unitId);
    if (!unit) return jsonError("Unit not found", 404);
    let stay: { checkIn: string; checkOut: string; guests: number } | null = null;
    if (unit.listing_type === "stay") {
      if (onlineBooking()) return jsonError("Staycations are booked, not inquired about", 422);
      const { checkIn, checkOut } = body;
      const guests = int(body.guests, 1, unit.max_guests);
      const wrong: Record<string, string> = {};
      if (!isIsoDate(checkIn) || checkIn < manilaToday()) wrong.checkIn = "Pick a check-in date from today on";
      if (!isIsoDate(checkOut)) wrong.checkOut = "Pick a check-out date";
      else if (isIsoDate(checkIn) && checkOut <= checkIn) wrong.checkOut = "Check-out must be after check-in";
      else if (isIsoDate(checkIn) && nightsBetween(checkIn, checkOut) > 30) wrong.checkOut = "Staycations are limited to 30 nights";
      if (!guests) wrong.guests = `Guests must be between 1 and ${unit.max_guests}`;
      if (Object.keys(wrong).length > 0 || !isIsoDate(checkIn) || !isIsoDate(checkOut) || !guests) {
        return jsonError("Please fix the highlighted fields", 422, { fields: wrong });
      }
      const blocks = await repo.listBlocks([unitId]);
      if (!isRangeFree(checkIn, checkOut, blocks.map((b) => ({ start: b.start_date, end: b.end_date })))) {
        return jsonError("Those dates are no longer available", 409, { code: "dates_unavailable" });
      }
      stay = { checkIn, checkOut, guests };
    }
    await repo.createInquiry({
      unitId, name, email, phone, message,
      preferredViewingDate: !stay && isIsoDate(viewing) ? viewing : null,
      stay,
    });
    return Response.json({ ok: true }, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
}
