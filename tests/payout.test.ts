import { describe, expect, it } from "vitest";
import { allowedActions, transition, type BookingAction } from "@/lib/payout";
import type { PaymentStatus } from "@/lib/types";

const booking = (payment_status: PaymentStatus, more: object = {}) => ({
  payment_status, check_in: "2030-03-10", check_out: "2030-03-12", checked_in_at: null, no_show_at: null, expires_at: null, ...more,
});
const at = (iso: string) => new Date(iso);
const go = (b: ReturnType<typeof booking>, action: BookingAction, when: string) => {
  const r = transition(b, action, at(when));
  return r.ok ? r.patch.payment_status : null;
};

describe("payout steps", () => {
  it("pays the host 24 hours after check-in, not before", () => {
    const b = booking("checked_in", { checked_in_at: "2030-03-10T06:00:00Z" });
    expect(go(b, "release", "2030-03-11T05:59:59Z")).toBeNull();
    expect(go(b, "release", "2030-03-11T06:00:00Z")).toBe("payout_released");
  });

  it("opens check-in on the day itself, Manila time", () => {
    expect(go(booking("paid_held_in_escrow"), "check_in", "2030-03-09T15:59:00Z")).toBeNull();
    expect(go(booking("paid_held_in_escrow"), "check_in", "2030-03-09T16:00:00Z")).toBe("checked_in");
  });

  it("gives a full refund until 48 hours before the check-in day", () => {
    expect(go(booking("paid_held_in_escrow"), "cancel", "2030-03-07T16:00:00Z")).toBe("refund_pending");
    expect(go(booking("paid_held_in_escrow"), "cancel", "2030-03-07T16:00:01Z")).toBeNull();
  });

  it("takes no payment after the 30 minutes", () => {
    const b = booking("pending_payment", { expires_at: "2030-03-01T00:30:00Z" });
    expect(go(b, "pay", "2030-03-01T00:29:59Z")).toBe("paid_held_in_escrow");
    expect(go(b, "pay", "2030-03-01T00:30:00Z")).toBeNull();
    expect(go(b, "expire", "2030-03-01T00:30:00Z")).toBe("expired");
  });

  it("freezes a disputed payout until someone decides", () => {
    expect(go(booking("checked_in", { checked_in_at: "2030-03-10T06:00:00Z" }), "dispute", "2030-03-10T07:00:00Z")).toBe("disputed");
    expect(go(booking("disputed"), "refund", "2030-03-20T00:00:00Z")).toBe("refund_pending");
    expect(go(booking("disputed"), "release", "2030-03-20T00:00:00Z")).toBe("payout_released");
  });

  it("has no way out of the final states", () => {
    for (const s of ["payout_released", "cancelled", "expired", "refunded"] as const) expect(allowedActions(booking(s))).toEqual([]);
  });
});
