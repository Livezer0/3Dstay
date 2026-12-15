import type { Booking, PaymentStatus } from "./types";

/**
 * Payout state machine:
 * pending_payment -> paid_held_in_escrow -> checked_in -> payout_released (24h after check-in)
 *                                       \-> disputed     \-> disputed
 */
export const PAYOUT_HOLD_MS = 24 * 60 * 60 * 1000;

export type BookingAction = "pay" | "check_in" | "dispute" | "release";

const TRANSITIONS: Record<PaymentStatus, Partial<Record<BookingAction, PaymentStatus>>> = {
  pending_payment: { pay: "paid_held_in_escrow" },
  paid_held_in_escrow: { check_in: "checked_in", dispute: "disputed" },
  checked_in: { release: "payout_released", dispute: "disputed" },
  payout_released: {},
  disputed: {},
};

export const STATUS_LABELS: Record<PaymentStatus, string> = {
  pending_payment: "Awaiting payment",
  paid_held_in_escrow: "Paid · held in escrow",
  checked_in: "Checked in",
  payout_released: "Payout released to host",
  disputed: "Disputed · payout frozen",
};

export const STATUS_ORDER: PaymentStatus[] = [
  "pending_payment",
  "paid_held_in_escrow",
  "checked_in",
  "payout_released",
];

export function payoutReleaseAt(booking: Pick<Booking, "checked_in_at">): Date | null {
  return booking.checked_in_at ? new Date(new Date(booking.checked_in_at).getTime() + PAYOUT_HOLD_MS) : null;
}

export function allowedActions(booking: Booking, now: Date = new Date()): BookingAction[] {
  return (Object.keys(TRANSITIONS[booking.payment_status]) as BookingAction[]).filter(
    (action) => transition(booking, action, now).ok,
  );
}

export type TransitionResult =
  | { ok: true; patch: Partial<Booking> }
  | { ok: false; error: string };

/** Returns the patch to apply for `action`, or an error. Pure: never writes. */
export function transition(
  booking: Booking,
  action: BookingAction,
  now: Date = new Date(),
  disputeReason?: string,
): TransitionResult {
  const next = TRANSITIONS[booking.payment_status][action];
  if (!next) {
    return { ok: false, error: `Cannot ${action.replace("_", " ")} a booking that is ${STATUS_LABELS[booking.payment_status].toLowerCase()}.` };
  }
  const ts = now.toISOString();
  switch (action) {
    case "pay":
      return { ok: true, patch: { payment_status: next, paid_at: ts, pmo_pass_generated: true } };
    case "check_in": {
      // Check-in opens from 00:00 Manila time on the check-in date.
      const opensAt = new Date(`${booking.check_in}T00:00:00+08:00`);
      if (now < opensAt) return { ok: false, error: "Check-in opens on your check-in date." };
      return { ok: true, patch: { payment_status: next, checked_in_at: ts } };
    }
    case "release": {
      const releaseAt = payoutReleaseAt(booking);
      if (!releaseAt || now < releaseAt) {
        return { ok: false, error: "Payout is held until 24 hours after check-in." };
      }
      return { ok: true, patch: { payment_status: next, payout_released_at: ts } };
    }
    case "dispute":
      return {
        ok: true,
        patch: { payment_status: next, disputed_at: ts, dispute_reason: disputeReason?.slice(0, 1000) || "No reason given" },
      };
  }
}
