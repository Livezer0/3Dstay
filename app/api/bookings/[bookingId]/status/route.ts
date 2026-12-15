import { handleError, jsonError, readJson, str } from "@/lib/api";
import { getRepo } from "@/lib/repo";

const GUEST_ACTIONS = ["pay", "check_in", "dispute"] as const;
type GuestAction = (typeof GUEST_ACTIONS)[number];

function isGuestAction(v: unknown): v is GuestAction {
  return typeof v === "string" && (GUEST_ACTIONS as readonly string[]).includes(v);
}

/**
 * POST { token, action: "pay" | "check_in" | "dispute", reason? }
 * "pay" simulates the payment provider confirming funds into escrow (MVP: no real gateway yet).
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
    return Response.json({ booking });
  } catch (err) {
    return handleError(err);
  }
}
