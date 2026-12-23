import { handleError, jsonError, readJson, str } from "@/lib/api";
import { settleOpen } from "@/lib/payments";
import { getRepo, GUEST_ACTIONS, type GuestAction } from "@/lib/repo";
import { payments } from "@/lib/repo/payments";

function isGuestAction(v: unknown): v is GuestAction {
  return typeof v === "string" && (GUEST_ACTIONS as readonly string[]).includes(v);
}

/**
 * POST { token, action: "pay" | "check_in" | "dispute" | "cancel", reason? }
 * "pay" works in demo mode only: a real booking becomes paid through confirm_payment() in the database,
 * which the server calls after the payment provider has confirmed the money.
 * Payout release happens only in GET /api/payouts/release (trusted job).
 */
export async function POST(request: Request, ctx: RouteContext<"/api/bookings/[bookingId]/status">) {
  const { bookingId } = await ctx.params;
  const body = await readJson(request);
  const token = str(body?.token, 64);
  const action = body?.action;
  if (!token || !isGuestAction(action)) return jsonError("token and a valid action are required", 400);
  try {
    const booking = await getRepo().applyGuestAction(bookingId, token, action, str(body?.reason, 1000) ?? undefined);
    // nobody should still be able to pay for it; if PayMongo can't be reached now, the every-minute check does it
    const pay = action === "cancel" ? payments() : null;
    if (pay) await settleOpen(pay.store, pay.gateway, bookingId).catch(() => undefined);
    return Response.json({ booking });
  } catch (err) {
    return handleError(err);
  }
}
