import { handleError, jsonError, readJson, str } from "@/lib/api";
import { onlineBooking } from "@/lib/mode";
import { openCheckout, settleOpen } from "@/lib/payments";
import { PaymongoError } from "@/lib/paymongo";
import { getRepo } from "@/lib/repo";
import { payments } from "@/lib/repo/payments";

/** The site's own address as the guest's browser sees it (behind a proxy the server doesn't know it). */
function siteOrigin(v: unknown): string | null {
  if (typeof v !== "string") return null;
  try {
    const url = new URL(v);
    return url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "localhost") ? url.origin : null;
  } catch {
    return null;
  }
}

/**
 * POST { token, action: "open", origin }: the address of the payment page for an unpaid booking.
 * POST { token, action: "check" }: ask the provider now whether it is paid (after coming back from that page).
 */
export async function POST(request: Request, ctx: RouteContext<"/api/bookings/[bookingId]/pay">) {
  const { bookingId } = await ctx.params;
  const body = await readJson(request);
  const token = str(body?.token, 64);
  const origin = siteOrigin(body?.origin);
  if (!token || (body?.action !== "check" && !(body?.action === "open" && origin))) return jsonError("token and a valid action are required", 400);
  if (body.action === "open" && !onlineBooking()) return jsonError("Online payment is not open yet. No money was taken", 403);
  try {
    const repo = getRepo();
    const booking = (await repo.getBookingsByTokens([token])).find((b) => b.id === bookingId);
    if (!booking) return jsonError("Booking not found", 404);
    const pay = payments();
    if (!pay) return jsonError("Online payment is not open yet. No money was taken", 503);
    if (body.action === "check" || !origin) {
      const { failed } = await settleOpen(pay.store, pay.gateway, bookingId);
      return Response.json({ ok: failed === 0 });
    }
    const unit = await repo.getUnit(booking.unit_id);
    const url = await openCheckout(pay.store, pay.gateway, booking, unit?.title ?? "Stay", origin);
    return url ? Response.json({ url }) : jsonError("This booking is already paid or has run out", 409);
  } catch (err) {
    if (err instanceof PaymongoError) {
      console.error("[paymongo]", err.status, err.message);
      return jsonError(err.status === 401 ? "PayMongo refused the site's key" : `The payment page could not be opened: ${err.message}`, 502);
    }
    if (err instanceof Error && ["TimeoutError", "TypeError"].includes(err.name)) return jsonError("PayMongo can't be reached. No money was taken, try again", 502);
    return handleError(err);
  }
}
