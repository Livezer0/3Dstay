import { handleError, jsonError, readJson, str } from "@/lib/api";
import { isIsoDate, manilaToday } from "@/lib/dates";
import { getRepo } from "@/lib/repo";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[+\d][\d\s()-]{6,19}$/;

/** POST { unitId, name, email, phone, message?, preferredViewingDate? } — rent/sale inquiry. */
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
    if (unit.listing_type === "stay") return jsonError("Staycations are booked, not inquired about", 422);
    await repo.createInquiry({
      unitId, name, email, phone, message,
      preferredViewingDate: isIsoDate(viewing) ? viewing : null,
    });
    return Response.json({ ok: true }, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
}
