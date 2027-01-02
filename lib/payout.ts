import type { Booking, PaymentStatus } from "./types";

/**
 * Payout state machine (the database enforces the same steps, see enforce_payment_transition in schema.sql):
 *
 * pending_payment -> paid_held_in_escrow -> checked_in -> payout_released (24h after check-in)
 *        |                  |    \-> no_show -> payout_released (24h after it is reported)
 *        |                  \-> refund_pending (cancelled 48h or more before the check-in day)
 *        \-> cancelled / expired
 * paid, checked_in or no_show -> disputed -> payout_released or refund_pending (an admin decides)
 * refund_pending -> refunded (the money was sent back)
 */
export const PAYOUT_HOLD_MS = 24 * 60 * 60 * 1000;
/** How long an unpaid booking holds its dates. The same as in create_booking() in schema.sql. */
export const UNPAID_HOLD_MS = 30 * 60 * 1000;
/** Unpaid bookings at the same time, per visitor and per unit. The same as in create_booking() in schema.sql. */
export const MAX_HOLDS = { visitor: 2, unit: 3 } as const;
/** Paid bookings can be cancelled for a full refund until this long before the check-in day begins. */
export const FREE_CANCEL_MS = 48 * 60 * 60 * 1000;

export type BookingAction = "pay" | "check_in" | "dispute" | "release" | "cancel" | "expire" | "no_show" | "refund" | "refund_sent";

const TRANSITIONS: Record<PaymentStatus, Partial<Record<BookingAction, PaymentStatus>>> = {
  pending_payment: { pay: "paid_held_in_escrow", cancel: "cancelled", expire: "expired" },
  paid_held_in_escrow: { check_in: "checked_in", dispute: "disputed", cancel: "refund_pending", no_show: "no_show" },
  checked_in: { release: "payout_released", dispute: "disputed" },
  no_show: { release: "payout_released", dispute: "disputed" },
  disputed: { release: "payout_released", refund: "refund_pending" },
  refund_pending: { refund_sent: "refunded" },
  payout_released: {},
  cancelled: {},
  expired: {},
  refunded: {},
};

export const STATUS_LABELS: Record<PaymentStatus, string> = {
  pending_payment: "Awaiting payment",
  paid_held_in_escrow: "Paid · held in escrow",
  checked_in: "Checked in",
  payout_released: "Payout released to host",
  disputed: "Disputed · payout frozen",
  cancelled: "Cancelled",
  expired: "Expired · not paid in time",
  no_show: "Reported as no-show",
  refund_pending: "Refund on its way",
  refunded: "Refunded",
};

export const STATUS_ORDER: PaymentStatus[] = [
  "pending_payment",
  "paid_held_in_escrow",
  "checked_in",
  "payout_released",
];

/** Start of a calendar day in Manila. */
const manilaMidnight = (date: string): number => new Date(`${date}T00:00:00+08:00`).getTime();

/** Until when a paid booking can be cancelled for a full refund. */
export function freeCancelUntil(booking: Pick<Booking, "check_in">): Date {
  return new Date(manilaMidnight(booking.check_in) - FREE_CANCEL_MS);
}

/** The stay is off: its dates are free again. A refund during or after the stay leaves the calendar alone. */
export function opensDates(status: PaymentStatus, checkIn: string, now: Date = new Date()): boolean {
  return status === "cancelled" || status === "expired" || (status === "refund_pending" && now.getTime() < manilaMidnight(checkIn));
}

/** Without a no-show report from the host, the payout job files it once the stay is over. */
export function noShowIsOverdue(booking: Booking, now: Date): boolean {
  return booking.payment_status === "paid_held_in_escrow" && now.getTime() >= manilaMidnight(booking.check_out) + PAYOUT_HOLD_MS;
}

export function payoutReleaseAt(booking: Pick<Booking, "payment_status" | "checked_in_at" | "no_show_at">): Date | null {
  const from = booking.payment_status === "no_show" ? booking.no_show_at : booking.checked_in_at;
  return from ? new Date(new Date(from).getTime() + PAYOUT_HOLD_MS) : null;
}

type Movable = Pick<Booking, "payment_status" | "check_in" | "check_out" | "checked_in_at" | "no_show_at" | "expires_at">;

export function allowedActions(booking: Movable, now: Date = new Date()): BookingAction[] {
  return (Object.keys(TRANSITIONS[booking.payment_status]) as BookingAction[]).filter(
    (action) => transition(booking, action, now).ok,
  );
}

export type TransitionResult =
  | { ok: true; patch: Partial<Booking> }
  | { ok: false; error: string };

/** Returns the patch to apply for `action`, or an error. Pure: never writes. */
export function transition(
  booking: Movable,
  action: BookingAction,
  now: Date = new Date(),
  /** Why it is disputed, or how the dispute was decided. */
  note?: string,
): TransitionResult {
  const next = TRANSITIONS[booking.payment_status][action];
  if (!next) {
    return { ok: false, error: `Cannot ${action.replaceAll("_", " ")} a booking that is ${STATUS_LABELS[booking.payment_status].toLowerCase()}.` };
  }
  const ts = now.toISOString();
  switch (action) {
    case "pay":
      if (booking.expires_at && now >= new Date(booking.expires_at)) return { ok: false, error: "This booking ran out before it was paid. Please book again." };
      return { ok: true, patch: { payment_status: next, paid_at: ts, pmo_pass_generated: true, expires_at: null } };
    case "cancel":
      if (booking.payment_status === "paid_held_in_escrow" && now > freeCancelUntil(booking)) {
        return { ok: false, error: "Free cancellation ends 48 hours before the check-in day. Report a problem instead." };
      }
      return { ok: true, patch: { payment_status: next, cancelled_at: ts } };
    case "expire":
      if (!booking.expires_at || now < new Date(booking.expires_at)) return { ok: false, error: "This booking still has time to be paid." };
      return { ok: true, patch: { payment_status: next } };
    case "no_show":
      if (now.getTime() < manilaMidnight(booking.check_in) + PAYOUT_HOLD_MS) return { ok: false, error: "A no-show can be reported from the day after check-in." };
      return { ok: true, patch: { payment_status: next, no_show_at: ts } };
    case "refund":
      return { ok: true, patch: { payment_status: next, resolved_at: ts, resolution_note: note?.slice(0, 1000) || null } };
    case "refund_sent":
      return { ok: true, patch: { payment_status: next, refunded_at: ts } };
    case "check_in": {
      // Check-in opens from 00:00 Manila time on the check-in date.
      const opensAt = new Date(`${booking.check_in}T00:00:00+08:00`);
      if (now < opensAt) return { ok: false, error: "Check-in opens on your check-in date." };
      return { ok: true, patch: { payment_status: next, checked_in_at: ts } };
    }
    case "release": {
      if (booking.payment_status === "disputed") {
        return { ok: true, patch: { payment_status: next, payout_released_at: ts, resolved_at: ts, resolution_note: note?.slice(0, 1000) || null } };
      }
      const releaseAt = payoutReleaseAt(booking);
      if (!releaseAt || now < releaseAt) {
        return { ok: false, error: "Payout is held for 24 hours after check-in or a no-show report." };
      }
      return { ok: true, patch: { payment_status: next, payout_released_at: ts } };
    }
    case "dispute":
      return {
        ok: true,
        patch: { payment_status: next, disputed_at: ts, dispute_reason: note?.slice(0, 1000) || "No reason given" },
      };
  }
}
