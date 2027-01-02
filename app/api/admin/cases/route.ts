import { handleError, jsonError, readJson, str } from "@/lib/api";
import { requireHost } from "@/lib/host";
import { sendRefund } from "@/lib/payments";
import { ADMIN_ACTIONS, getRepo, type AdminAction } from "@/lib/repo";
import { payments, queueBookingRefund } from "@/lib/repo/payments";
import type { AdminCase } from "@/lib/types";

function isAdminAction(v: unknown): v is AdminAction {
  return typeof v === "string" && (ADMIN_ACTIONS as readonly string[]).includes(v);
}

/** Disputes to decide and refunds to send. The database lets only admins read them. */
export async function GET() {
  try {
    const repo = getRepo();
    await requireHost(repo); // signed in at all
    const [bookings, refunds, units, towers] = await Promise.all([repo.adminCases(), repo.adminRefunds(), repo.listUnits(), repo.listTowers()]);
    const cases = bookings.map((b): AdminCase => {
      const { access_token, ...booking } = b; // with the token an admin could act as the guest
      void access_token;
      const unit = units.find((u) => u.id === b.unit_id);
      return { booking, unitTitle: unit?.title ?? "Removed unit", towerName: towers.find((t) => t.id === unit?.tower_id)?.name ?? "" };
    });
    return Response.json({ cases, refunds });
  } catch (err) {
    return handleError(err);
  }
}

/**
 * POST { bookingId, action: "release" | "refund" | "refund_sent", note? }: decide a dispute, or note a refund sent by hand.
 * POST { bookingId, action: "send_refund" }: let the payment provider send a cancelled or decided booking's money back.
 * POST { payment, action: "send_refund" | "refund_sent" }: the same for a payment that could not be used.
 */
export async function POST(request: Request) {
  const body = await readJson(request);
  const bookingId = str(body?.bookingId, 64);
  const payment = str(body?.payment, 100);
  const action = body?.action;
  const send = action === "send_refund";
  if ((!bookingId && !payment) || (!send && !isAdminAction(action))) return jsonError("bookingId or payment, and a valid action are required", 400);
  try {
    const repo = getRepo();
    await requireHost(repo);
    const refunds = await repo.adminRefunds(); // refuses everyone but admins
    if (payment || send) {
      const pay = payments();
      let reference = payment;
      if (!payment) {
        const booking = (await repo.adminCases()).find((b) => b.id === bookingId && b.payment_status === "refund_pending");
        if (!booking?.payment_reference || booking.payment_provider !== pay?.gateway.provider) return jsonError("This booking was not paid through the payment provider. Send the money by hand", 409);
        await queueBookingRefund(booking.id);
        reference = booking.payment_reference;
      } else if (!refunds.some((r) => r.payment_reference === payment)) {
        return jsonError("Refund not found", 404);
      }
      if (!send) {
        const row = refunds.find((r) => r.payment_reference === payment);
        if (action !== "refund_sent" || !row) return jsonError("A valid action is required", 400);
        await repo.adminRefundSent(row.provider, row.payment_reference);
        return Response.json({ ok: true });
      }
      if (!pay || !reference) return jsonError("Payments are not set up", 503);
      const result = await sendRefund(pay.store, pay.gateway, reference);
      return result.ok ? Response.json({ ok: true }) : jsonError(`The refund was not sent: ${result.error}`, 502);
    }
    if (!bookingId || !isAdminAction(action)) return jsonError("A valid action is required", 400);
    await repo.adminSettle(bookingId, action, str(body?.note, 1000) ?? undefined);
    return Response.json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
}
